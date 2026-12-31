# AD2460 liteUI

A userscript that **completely disables every UI animation** on
[AD2460](https://www.ad2460.com) (the browser game), making panels, slides,
fades and scrolls appear instantly. Built and verified 2026-12-31; the final
version (v2.3.0) is confirmed working in Firefox + Violentmonkey on the live
site — "all animation is cut and it's very snappy".

```bash
# install: drop ad2460-no-anim.user.js into Violentmonkey (or Tampermonkey)
# then reload https://www.ad2460.com/game
```

## Why it needs three mechanisms

AD2460 animates through four channels, and the site's
`Content-Security-Policy: script-src 'self'` decides which of them a userscript
can reach:

1. **CSS nuke** — a `<style>` injected at document-start zeroes transition /
   animation durations and forces `scroll-behavior: auto`. Lands everywhere
   (the DOM is shared even from an isolated content-script world).
2. **Page-world hooks + `fx` patch** — when the script *can* reach the page's
   JS (Chrome, Tampermonkey, non-CSP contexts): zeroes the game's animation
   chain module (`fx.js`), rewrites smooth-scroll requests to instant, fakes
   `prefers-reduced-motion: reduce`, and forces WAAPI durations to 0.
3. **Content-script animation sweep** — the CSP fix. ad2460.com's CSP makes
   Firefox + Violentmonkey run the script in the *isolated content-script
   world*, where page globals like `fx` are invisible. The sweep polls
   `document.getAnimations()` (reachable through the shared DOM) and
   `finish()`es every running animation — an interaction burst at ~60 Hz for
   ~1.2 s after any input, plus a 250 ms baseline poll. `finish()` lands the
   exact end state the game intended and still fires `onfinish`, so game logic
   (e.g. panel hide callbacks) runs untouched.

Full story, version history (v1 → v2.3) and the empirical probes behind each
fix: **[docs/animation-system.md](docs/animation-system.md)**.

## Diagnostics

The script prints a flat-JSON auto-diag to the console at 3 s and 8 s after
load, and `window.__noAnimDiag()` can be called anytime. Key fields:

- `mode` — `fx-patched` (page-world access) or `sweep-only` (isolated world;
  expected on Firefox + Violentmonkey with this site's CSP)
- `animationsFinished` — live counter; **climbing when you click = the sweep
  is working**
- `fxSource` / `fxPresent` / `hooks` / `nukeStylePresent` — per-mechanism state

## OMNI-QUEUE (v2.4.0)

A floating 10-slot action queue, for putting recurring UI actions on a timer:

- **Add:** hold any interface button in the game for ~½ s and drag it onto the
  window (the window highlights as drop feedback — there is no drag ghost or
  tooltip pill; an earlier version's ghost pill could survive the drop and
  stick on screen, so it was removed). Items are
  FIFO — they always land in the next free slot, no matter where you drop them.
  `<button>`, `<a>`, `[role=button]` and `cursor:pointer` elements are all
  pickable.
- **Labels:** each slot is labelled with the most descriptive thing about the
  button:
  - its **real server call**, when discoverable — e.g. `POST /api/facilities/upgrade`.
    On drop the script *probes* the button: it patches the game's global `api`
    client, clicks once, intercepts the first request with a never-resolving
    promise (the handler's callbacks never run on probe data and nothing
    reaches the network), and restores the client after 400 ms. Buttons whose
    inline `onclick` attribute exposes an api call are read statically instead.
  - else the **item it acts on**, when a name panel is near — the game names
    items in `id`/`class` containing "name" (e.g.
    `#facility_selected_item_stat_facilityname` = "Development Station Level 2")
    right beside their terse action buttons ("UPGRADE", "N/A", "ORDER"), so
    the label reads `Development Station Level 2 › UPGRADE`. Closest visible,
    meaningful candidate within ~12 DOM hops wins; placeholders ("N/A",
    "Completed") and the button's own text are filtered out.
  - else a **location description** built from the DOM — "section › panel ›
    button", e.g. `homeworld › speed up › COLLECT` — from generic heuristics
    (identifying containers by tag/id/class, nearest heading), so it works even
    when no call can be captured.
  The hover tooltip is a **custom div** (`#omniq-tip`) — never a native
  `title=` attribute, whose anchor can be destroyed by the probe's re-render
  and then stick on screen until page refresh. It shows button + item/location
  context + the captured call when there is one; internal reasons for a missing
  call are never displayed (no warning strings on labels or tooltips). The
  tooltip is hidden the moment an item is added (and for 700 ms after,
  covering the probe render), on mouseleave, and on every slot re-render — it
  cannot stick.
  The source button's own native `title` is blanked for the drag+probe and
  restored afterwards.
  Caveats: the drop probe runs the handler's synchronous pre-call steps (a
  confirm dialog may open; the intercepted call itself never executes), and in
  the isolated content-script world (Firefox + Violentmonkey under the site's
  CSP) the probe can't reach the game's `api` — labels fall back to the
  location description there.
- **Drag-registration toggle (v2.11.0):** the header's first button —
  `drag on` / `drag off`, amber when off — disables the long-press capture
  entirely. The capture is a document-level pointerdown listener, so it can
  interfere with the game's **own** drags (e.g. dragging ships in the fleet
  interface: the capture disabled text selection page-wide, preventDefaulted
  the pointer moves and suppressed the trailing click). While it is off,
  `onDown` stops arming, any press/drag in flight is cancelled, and the
  native dragstart/selectstart/click handlers go inert — the queue's tick,
  replay and persistence keep running, and normal clicks are untouched. The
  state persists across reloads; `state().dragOff` exposes it.
- **Tick:** the queue walks slots 1→10 on every tick and clicks each registered
  element — which executes whatever that button does, a navigation switch or
  its server call (the game's handlers funnel into `api.get/post/put/del`).
  **Tick interval (v2.9.0):** the slider at the window bottom sets it from 0 to
  10 minutes in 1-minute steps; `0` pauses the automatic tick altogether (the
  footer shows "paused"). The window border is a muted **green while the tick
  is armed, yellow while paused**; the live countdown ("tick in Ns", or
  "tick in Xm Ys" above 99 s) adapts to the interval immediately and resets on
  every tick. Manual tick from the console: `__omniq.tick()` — runs once even
  while paused, without resuming the automatic tick.
- **Outcome detection (v2.8.0):** after each tick the queue works out what
  every clicked button achieved, from signals readable in either injection
  world — **Resource Timing** entries for the tick's `/api/` requests
  (`responseStatus`: 2xx = success, non-2xx/network error = failure) and the
  game's own **error boxes** (`.new_feedback_container` without `.ok`, watched
  with a MutationObserver). Attribution windows are tiled per click
  (`[tᵢ, tᵢ₊₁)`, 120 ms apart) so the game's background polling can't easily
  steal another item's success. ~1.3 s after the tick:
  - **success** → green flash, then the item is **removed from the queue
    automatically** (no manual cleanup);
  - **failure** (non-2xx, or an error box with no server call — the action
    reported a failure itself, e.g. a client-side check) → red flash, item
    stays;
  - **unknown** (no call and no error — navigation, dialog-gated) → amber
    flash, item stays;
  - the footer flashes a summary (`tick: 1 removed · 2 failed · 1 unknown`);
    `__omniq.state().lastOutcomes` exposes the counts, and
    `__omniq.state().lastItems` a per-item list (`[{name, outcome}]` —
    `removed`/`failed`/`unknown`, or `miss`/`err` when the element could not be
    clicked at all; populated even without Resource Timing). Without Resource
    Timing the tick keeps the old keep-everything behaviour. Residual risks:
    a poll call landing inside a 120 ms window can flip an otherwise-unknown
    item to success (low probability), and `quiet:true` failures are only
    visible on browsers with `responseStatus` (Firefox 129+/Chrome 109+).
- **Manage:** `×` removes one item (queue compacts), `clear` empties it.
  Attempts are made without discrimination — an element that can't be found is
  marked (amber flash) and stays in the queue for you to remove; succeeded
  items remove themselves (above); the tick summary shows fired/missed/errored
  counts.
- **Selection auto re-pick (v2.9.2, generalized v2.10.0):** the game arms each
  order panel's button only when its item is clicked (`productionItemClick` /
  `researchItemClick` / `developmentItemClick` / `facilityItemClick`), and the
  selection state resets to 0 on every page load — so after a refresh the
  button is dead (research/dev/facility pop an error box instead) and a queued
  item can never fire. The queue captures **which item** was selected at drag
  time (the panel's selected-item name, de-suffixed — " drone"/" wing" for
  production, " Lvl N" for facilities — plus its list icon); on every tick it
  re-clicks that item's list entry first — which synchronously re-arms the
  button — then clicks the button. The re-pick makes no server calls (verified
  in the game source for all four handlers), so outcome attribution is
  unaffected; `state().lastItems` carries the per-item `repick` outcome
  (`ok` / `not-found` / `err`) and `repickName` for diagnostics. Pure
  shared-DOM code — works in the isolated world. Caveats: game-specific and
  markup-sensitive (keys off the four list containers, the selected-item name
  elements and the `#prodcostbutton*` / `#rescost` / `#devcost` / `#faccost`
  families); v2.10.0 renamed the payload field `ship` → `name` and migrates
  saved v2.9.2 production items automatically — but items queued **before
  v2.9.2** (no capture at all) or **before v2.10.0 in the non-production
  panels** carry no capture — re-add them once after updating.
- **Window:** drag it anywhere by the header; the `unlocked/locked` button
  freezes the position (defaults to unlocked); the `–` button minimizes the
  window to just its top (header) row — slots, footer and the tick slider hide,
  the tick keeps running while it is collapsed, and `▢` restores it. Slots,
  position, lock, minimized state and the tick interval persist across reloads
  (localStorage). **Size (v2.11.1):** the window is ~70% of its previous
  footprint (≈226×280px, compact `QUEUE` title, one-line footer hint) and
  **resizable** — drag the native corner grip (bottom-right) to any size
  (min 176×112); your size persists across reloads. Minimized still collapses
  to the header row regardless of a saved size.

Element identity survives the game's re-renders via a fingerprint (tag + id +
first class + text + the nearest ancestor id — the button's panel context),
re-resolved on every tick. After a page reload the resolution prefers a
candidate from the **same panel context**, so identically-named buttons in
different panels (e.g. `#devcost` vs `#rescost` vs `#faccost`, all holding
`.costbutton`/`.buttontext` with the same text) can't be confused — the old
first-match-in-DOM search could click the wrong one or miss. Works from either
injection world (page or content-script) — it's pure shared-DOM code. Note:
items saved **before v2.9.1** have no panel context and resolve the old way —
re-add them once after updating. **v2.9.3 hardening:** the panel context is
*required* when present (no cross-panel fallback — a miss keeps the item, a
wrong click would act), text matching is exact ("SELL" can no longer resolve to
"SELL ALL"), visible candidates win within the panel, `fp.tag` is validated to
a plain tag name before it reaches `querySelectorAll`, malformed saved entries
are dropped on load, and an item that throws can no longer stall the tick
chain. Limitations: buttons inside same-page iframes
aren't reachable, and replay is a plain `el.click()` (a button needing a
mousedown-first gesture or a confirmation dialog will just be attempted/opened,
not completed).

## Repo layout

```
ad2460-no-anim.user.js   the userscript (v2.11.0) — install this
docs/animation-system.md how the game animates + the full fix history
test/                    six headless-Chromium harnesses + probes
  └── README.md          what each harness proves, how to run them
```

## Tests

The script was verified against the game's **real** `fx.js`/`dom.js` modules
(fetched from the live site, not redistributed — see `test/NOTICE.md`), a real
MV3 extension proving the cross-world finish mechanism, and causality controls
(unpatched pages still animate). Run `node test/fetch-fixtures.cjs` once, then
the harnesses in `test/README.md`.

## Notes

- Personal-use tool for ad2460.com; not affiliated with the game. Contains no
  game assets — the script only manipulates the live DOM/animations.
- Known limit (documented in docs/animation-system.md §"Limits"): in
  sweep-only mode, fx's raw-rAF *numeric* tweens (width/height/left/top) are
  not Web Animations and can't be finished by the sweep; every animation the
  game actually shows on click (nav slides, panel dissolves, button reveals)
  is transform/opacity WAAPI and is covered.