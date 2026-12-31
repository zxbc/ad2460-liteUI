# OMNI-QUEUE — design and implementation

The floating 10-slot action queue added in script v2.4.0. This doc is the
design/implementation reference; the user-facing guide lives in the
[README](../README.md#usage).

Ground rule: the queue is **pure shared-DOM code** — it never needs page
globals — so it works identically from the page world and from the isolated
content-script world (Firefox + Violentmonkey under ad2460.com's CSP). The
one exception is the drop-time call probe (§3), which degrades gracefully
without page-world access.

## 1. Adding items: the long-press capture

- `LONG_PRESS_MS = 450`: a document-level capture-phase `pointerdown` arms a
  timer; if the pointer hasn't moved more than `MOVE_CANCEL_PX = 10` when it
  fires, a "drag" starts. Moving before the timer cancels it — a normal click.
- What is pickable (`interactiveAncestor`, ≤8 hops up): `<button>`, `<a>`,
  `[role=button]`, elements with an `onclick` attribute; fallback (≤5 hops):
  `cursor: pointer`. Big containers are never grabbed. Elements inside the
  queue window itself are excluded (`inOmniq`).
- During a drag the window highlights (`omniq-droptarget`, green
  `omniq-over` when over) — that is the only feedback (an earlier ghost pill
  could survive the drop and stick on screen; removed in 2.7.0). Text
  selection is disabled page-wide while dragging (`omniq-selectoff`),
  `dragstart`/`selectstart` are preventDefaulted, and the trailing click is
  suppressed for 300 ms so the drag doesn't also fire the button.
- On drop over the window: `addItem` — **FIFO**, the item always lands in the
  next free slot regardless of where it was dropped. Full queue → red flash,
  item refused.
- The capture is a document-level listener, so it can interfere with the
  game's **own** drags (e.g. dragging ships in the fleet interface). The
  `drag on`/`drag off` header toggle (§7) turns it off entirely.

## 2. The tick engine

The queue walks slots 1→10 on every tick and clicks each registered element —
which executes whatever that button does, a navigation switch or its server
call (the game's handlers funnel into `api.get/post/put/del`). Clicks are
staggered 120 ms apart (`STAGGER_MS`; the reason shows up in §6 — per-step
attribution windows), and a per-item try/catch keeps one throwing item from
stalling the chain.

- **Interval:** the slider at the window bottom sets it, 0–10 minutes in
  1-minute steps; `0` pauses the automatic tick altogether (footer "tick
  paused", slider value "off"). The interval persists in localStorage
  (`tickMin`) and is re-armed on load; the countdown re-arms from there.
- **State display:** the window border is green while armed
  (`omniq-ticking`), yellow while paused (`omniq-paused`); the footer shows a
  live countdown ("tick in Nm", "tick in Nm Ms" above a minute) that adapts
  immediately to interval changes and resets on every tick.
- **Manual tick:** `__omniq.tick()` fires once even while paused, without
  resuming the automatic tick.

## 3. Labels: what a slot says

Each slot gets the most descriptive available label, in this order:

1. **The button's server call** — e.g. `POST /api/facilities/upgrade`. On
   drop the script *probes* the button: it patches the game's global `api`
   client (`get/post/put/del`), clicks once, intercepts the first request
   with a never-resolving promise (the handler's callbacks never run on
   probe data and nothing reaches the network), and restores the client after
   400 ms. Buttons whose inline `onclick` **attribute** exposes an api call
   are read statically instead (the attribute route works even in the
   isolated world; a property handler overrides the attribute, so the probe
   still runs there). Since v2.9.3 the probe stores method + path only — no
   request bodies.
   Caveats: the probe runs the handler's synchronous pre-call steps (a
   confirm dialog may open; the intercepted call itself never executes); in
   the isolated content-script world the probe can't reach the game's `api`
   and falls through to 2/3.
2. **The item it acts on** — the game names items in
   `id`/`class` containing "name" (e.g.
   `#facility_selected_item_stat_facilityname` = "Development Station
   Level 2") right beside their terse action buttons ("UPGRADE", "N/A",
   "ORDER"), so the label reads `Development Station Level 2 › UPGRADE`.
   Closest visible, meaningful candidate within ~12 DOM hops wins;
   placeholders ("N/A", "Completed") and the button's own text are filtered
   out.
3. **A location description** — "section › panel › button", e.g.
   `homeworld › speed up › COLLECT`, from generic heuristics (identifying
   containers by tag/id/class, nearest heading).

**Tooltip:** a custom div (`#omniq-tip`), never a native `title=` attribute —
a native tooltip whose anchor is destroyed by the probe's re-render sticks on
screen until page refresh (Firefox). The div is hidden the moment an item is
added (and for 700 ms after, covering the probe render), on mouseleave, and
on every slot re-render — it cannot stick. It shows button + item/location
context + the captured call; internal reasons for a missing call are never
displayed. The source button's own native `title` is blanked for the
drag+probe and restored once the probe settles.

## 4. Element identity: the fingerprint

A tick replays slots by re-finding each button in the live DOM. Identity is a
fingerprint captured at drag time: **tag + id + first class + text + the
nearest ancestor id** (the button's *panel context*, `aid`, v2.9.1).

- After a page reload the live element reference is gone, so resolution falls
  back to a DOM search that **prefers candidates from the same panel
  context** — identically-named buttons in different panels (e.g. `#devcost`
  vs `#rescost` vs `#faccost`, all holding `.costbutton`/`.buttontext` with
  the same text) can't be confused. The old first-match-in-DOM search could
  click the wrong one or miss.
- **v2.9.3 hardening:** the panel context is *required* when present (no
  cross-panel fallback — a miss keeps the item, a wrong click would act);
  text matching is exact ("SELL" can no longer resolve to "SELL ALL");
  visible candidates win within the panel (a closed panel's button still
  resolves and fires — `display: none` is never alone a rejection reason);
  `fp.tag` is validated to a plain tag name before it reaches
  `querySelectorAll`; malformed saved entries are dropped on load; an item
  that throws can no longer stall the tick chain (per-item try/catch).
- **Limitations:** buttons inside same-page iframes aren't reachable, and
  replay is a plain `el.click()` — a button needing a mousedown-first gesture
  or a confirmation dialog will just be attempted/opened, not completed.

## 5. Selection auto re-pick (v2.9.2, generalized v2.10.0)

The game arms each order panel's button only when its item is clicked
(`productionItemClick` / `researchItemClick` / `developmentItemClick` /
`facilityItemClick` via `facilityContainerClick`), and the selection state
resets to 0 on every page load — after a refresh the button is dead
(research/dev/facility pop an error box instead) and a queued item can never
fire. Verified in the game source: all four item-click handlers make **no
server calls**, so the re-pick never pollutes tick attribution.

- At drag time the queue captures **which item** was selected:
  `{kind, name, icon}` — the panel's selected-item name, de-suffixed (" drone"
  / " wing" for production ids 402/404/406 and Fighter/Corvette classes;
  " Lvl N" for facilities), plus the matched list entry's icon src (contains
  the item id).
- At tick time the queue ALWAYS re-clicks that item's list entry first (the
  game rebuilds lists on load) — idempotent, synchronously re-arming the
  button — then clicks the order button.
- Entry lookup: captured icon src → `alt` → first line of `title`.
  Production/research/development carry those on their `<img>`; facility
  entries carry title/alt on the entry div itself (its bg img has neither),
  so both sources are checked.
- Panels (`REPICK_PANELS`): production (`#production_list_container
  .selectionitem`, `#prodcostbutton*`), research (`#research_list_container
  .selectionitem`, `#rescost`), development (`#development_list_container
  .selectionitem`, `#devcost`), facility (`#facility_list_container
  .facility_item`, `#faccost`). The onclick lives on the container itself for
  research/dev/facility, on the `#prodcostbutton*` children for production.
- Diagnostics: `state().lastItems` carries per-item `repick`
  (`ok` / `not-found` / `err`) and `repickName`.
- Game-specific and markup-sensitive — it keys off the four list containers,
  the selected-item name elements and the order-button id families above.

## 6. Outcome detection (v2.8.0)

After each tick the queue works out what every clicked button achieved, from
signals readable in either injection world:

1. **Resource Timing** — every game server call is `fetch('/api'+path)`, so
   each lands in `performance.getEntriesByType('resource')` with its
   `startTime` and (Firefox 129+/Chrome 109+) `responseStatus`. 2xx = the
   server accepted it; non-2xx or 0 (network error) = it failed.
2. **Error boxes** — the game reports failures with `systemFeedback()`,
   appending a `.new_feedback_container` (WITH `.ok` only for successes); a
   MutationObserver logs every addition. An error box with no server call in
   the step's window means the action reported a failure itself (a
   client-side check).

**Attribution:** each tick step owns `[tᵢ, tᵢ₊₁)` — marks taken right before
each `el.click()` (120 ms stagger) — so the game's background polling
(poll.js, ~15 API tasks) can't easily steal another item's success. The
error-box window per step is wider (1.5 s — boxes appear after the response),
but boxes are only decisive when the step made no call of its own. ~1.3 s
after the tick every item is classified:

- **success** → green flash, item **removed automatically**;
- **failure** (non-2xx, or an error box without a server call) → red flash,
  item stays;
- **unknown** (no call and no error — navigation, dialog-gated) → amber
  flash, item stays;
- the footer flashes a summary (`tick: 1 removed · 2 failed · 1 unknown`).

`state().lastOutcomes` exposes the counts; `state().lastItems` a per-item
list (`[{name, outcome}]` — `removed`/`failed`/`unknown`, or `miss`/`err`
when the element could not be clicked at all; populated even without Resource
Timing). Without Resource Timing the tick keeps the old keep-everything
behaviour.

**Residual risks:** a poll call landing inside a 120 ms window can flip an
otherwise-unknown item to success (low probability, and only ever removes
items that made no call of their own); `quiet:true` failures are only visible
on browsers with `responseStatus`.

## 7. Drag-registration toggle (v2.11.0)

The header's first button — `drag on` / `drag off`, amber when off — disables
the long-press capture entirely (see §1 for what it does). While off:

- `onDown` stops arming (no press, no timer);
- any press/drag in flight is cancelled (`onCancel`);
- the native `dragstart`/`selectstart`/click-suppression handlers go inert
  (they only act on press/drag).

The queue's tick, replay and persistence keep running; normal clicks are
untouched. The state persists in localStorage (`dragOff`) and is exposed via
`state().dragOff`.

## 8. Window size, resize and slot rows (v2.11.1–v2.11.2)

- Default footprint ~70% of the pre-2.11.1 window: width 224px (measured
  ~230×284 vs the old ~314×401), body font 10px, trimmed paddings, 19px slot
  rows, one-line footer hint (nowrap + ellipsis), compact `QUEUE` title
  (full brand in the hover attribute; ellipsizes instead of overflowing),
  `clear` (was `clear all`).
- **Resizable** via the native CSS `resize: both` corner grip
  (`overflow: auto`, min 176×112).
- **Size persistence:** a `ResizeObserver` on the window saves the user's
  size (`winW`/`winH` in localStorage, debounced 250 ms). The FIRST observer
  fire reports the auto size and is never persisted; the collapsed minimized
  size never is either; `applySize()` re-applies the saved size on load.
- **Minimize interplay:** `.omniq-min` forces `height: auto !important` +
  `min-height: 0` (collapses to the header row regardless of a saved size;
  the inline height returns on restore) and `resize: none` — at header-row
  height the corner grip would sit exactly on the header's rightmost button
  and intercept its clicks (harness-proven).
- **No slot numbers (v2.11.2):** the per-slot number (1..10) was removed —
  the queue should read as one whole thing, not a blocking step-by-step
  sequence; execution order (§2) stays internal and FIFO placement is
  unchanged. Removing the column also frees ~17px of width per row.

## 9. Diagnostics

- **Auto-diag:** a flat-JSON object is logged to the console at 3 s and 8 s
  after load; `window.__noAnimDiag()` returns it anytime. Key fields:
  - `mode` — `fx-patched` (page-world access) or `sweep-only` (isolated
    world; expected on Firefox + Violentmonkey with this site's CSP);
  - `animationsFinished` — live counter; climbing when you click = the sweep
    is working;
  - `fxSource` / `fxPresent` / `hooks` / `nukeStylePresent` — per-mechanism
    state;
  - `omniq` — the queue summary below.
- **`__omniq.state()`** — `slots`, `names`, `locked`, `minimized`, `dragOff`,
  `lastTick`, `nextTickIn`, `tickMs`, `tickMin`, `lastCounts`
  (`{ok, miss, err}`), `lastOutcomes`, `lastItems` (per-item, with `repick` /
  `repickName` when a re-pick was attempted), `detection` (Resource Timing
  available).
- **`__omniq.tick()`** — one manual tick; runs even while paused, without
  resuming the automatic tick.

## 10. Version migration notes

Items saved by older versions lack later capture fields and must be re-added
once (the scripts migrate what they can automatically):

- **before v2.9.1** — no panel context (`aid`) in the fingerprint; resolves
  the old (first-match) way.
- **before v2.9.2** — no `repPick` capture at all (order buttons can't
  re-pick after a refresh).
- **before v2.10.0 in the non-production panels** — no capture; v2.10.0
  renamed the payload field `ship` → `name` and migrates saved v2.9.2
  production items automatically.