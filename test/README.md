# Tests

Four headless-Chromium harnesses + one probe, each proving one link of the
chain from "the game animates" to "the script makes it instant" — plus the
omni-queue harness. All output JSON on stdout.

| Harness | Proves | Needs game fixtures? |
|---|---|---|
| `run-test.cjs` | Page-world path: against the **real** `fx.js`/`dom.js`, every chain form (panelscript-style delay+transition, fadeIn/Out, slideUp/Down, fadeTo, toggle/show, object-form and props-carried durations, queues) lands instantly with end styles + callbacks intact; the **control page still animates** (causality); late injection (fx.js loaded *before* the userscript) also gets patched | yes |
| `run-frame-test.cjs` | Frame search: userscript in the parent, `fx` in a same-origin child iframe → `findFxWindow()` locates and patches the child's fx; the child's 5000 ms transition lands instantly with its callback fired | yes |
| `run-ext-test.cjs` | Cross-world mechanism: a **real MV3 extension** (content script = isolated world) sees the page's WAAPI animation via `getAnimations()`, `finish()` jumps it to the end state, and the page-world `onfinish` fires | no |
| `run-sweep-test.cjs` | The sweep path (the CSP/content-script scenario): animations created via the `Animation` constructor — which **bypasses** the userscript's `Element.prototype.animate` hook, so they genuinely run — are ended by `document.getAnimations()`+`finish()`; baseline poll and interaction burst both work; `animationsFinished` climbs | no |
| `cascade-probe.cjs` | Empirical basis for the CSS-nuke choice: CSS `!important` overrides a running WAAPI animation; inline-style forcing does not | no |
| `run-omniq-test.cjs` | OMNI-QUEUE: window renders 10 slots; normal quick clicks still fire handlers without registering; long-press drags of `<button>` / `[role=button]` / `cursor:pointer` divs register FIFO (drop aimed at slot 7 lands in slot 2); `×` removes and compacts; lock blocks header-drag, unlock allows it; tick replays slots 1→N in order via clicks; `clear` empties; footer countdown decrements in real time and resets to 60 s on tick; queue + position persist across reload. **Size (v2.11.1):** ~70% default footprint (compact `QUEUE` title, one-line footer hint), native `resize: both` corner grip — a user resize persists across reload and minimize still collapses to the header row with a saved size (step 10d). **No slot numbers (v2.11.2):** zero `.omniq-num` spans and no slot row starts with a digit — the queue reads as one whole, execution order stays internal (step 10e). **Labels:** drop-probe captures the button's server call (`POST /api/facilities/upgrade` + body) with the api client provably restored and zero probe calls reaching the network; inline-`onclick` attribute fallback; location-descriptive labels (`homeworld › speed up › COLLECT`) for call-less buttons. **Tooltips:** custom `#omniq-tip` div only (zero native `title` attrs on slot rows); hidden right after a drop, through the probe's re-render, and on mouseleave — cannot stick; no "why no call" warning strings anywhere visible; source button's native title blanked during drag+probe and restored after. **Item labels:** terse action buttons get the item named by the nearby panel (`Development Station Level 2 › UPGRADE` / `› N/A` / `› RESEARCH`); no ghost pill exists mid-drag or after drop (`ghostCheck`), window highlight is the feedback. **Minimize:** `–` collapses the window to just the header row (slots/footer hidden), `▢` restores; the state persists across reload. **Outcome detection (v2.8.0):** the fake api does real `/api/*` fetches (200, or 400 for `fail` paths) + a fake `.new_feedback_container` error box; a tick classifies every clicked item ~1.3 s later via tiled per-click Resource-Timing windows + the error-box observer — success (2xx) → auto-removed (`tickOutcomes` {removed:1,failed:0,unknown:1}: the API-backed item goes, the navigation item stays), client-side error box / HTTP 400 → kept red, no call + no error → kept amber; the 8f block proves all four paths incl. an error box leaking into a neighbouring step's window being ignored when that step has its own 2xx call. **Tick-interval slider (v2.9.0):** bottom row `tick every [0..10]m`; 0 pauses (yellow border `rgb(163,134,62)`, footer "paused", value "off", no countdown), >0 re-arms (green border `rgb(77,134,89)`, countdown adapts — 5 → "tick in 5m"); the interval + tickrow-hidden-when-minimized persist across reload  **Reload resolution (v2.9.1):** fingerprint gains the nearest ancestor id (panel context); the phase-2 fixture has two identical id-less buttons with a decoy panel FIRST in DOM — after reload the tick must fire the RIGHT one (aidTickOrder), and with `aid` stripped the old first-match search fires the decoy (noAidTickOrder); a reloaded item activates on the next tick (step-10 tickOrder) and 8f records per-item results via state().lastItems. **Drag-registration toggle (v2.11.0):** the header's `drag on`/`drag off` button disables the long-press capture — while off, a 600 ms press+drag arms nothing (no droptarget highlight, no page-wide selectoff, no slot registered) while quick clicks and the tick keep working; the state persists across reload (step 10c) | no |
| `run-prodrepick-test.cjs` | Selection auto re-pick (v2.9.2 production, generalized v2.10.0): the fixture mirrors the game's four order-panel lifecycles (lists rendered on load; each panel's button armed ONLY by an item click; the selection resets to 0 every load → buttons dead after refresh). Per panel — production, research, development, facility: select item → drag its order button → captured `repPick` {kind, name (suffix stripped: " wing" / " Lvl 1"), icon} → reload (dead again) → tick: the re-pick re-clicks the item entry, the button fires with EXACTLY ONE api call (the re-pick itself makes none), the item auto-removes, `lastItems[0]` = {outcome removed, repick ok, repickName}. Plus: insufficient resources after reload → re-pick ok but button stays dead → no call, item kept (unknown); item missing (name+icon edited) → repick not-found, kept; a LEGACY v2.9.2 `{ship: …}` payload migrates to `name` on load and re-picks via the alt fallback (icon-less); a non-production control item carries no repick fields. Exits non-zero unless every check passes | no |

## Prerequisites

- **Node.js 18+** (the harnesses use global `fetch` in `fetch-fixtures.cjs`).
- **A Chromium binary.** The harnesses were built in the OpenChamber sandbox,
  where `playwright-core` lives in `/home/openchamber/browser-sim/node_modules`
  and Chromium in `/home/openchamber/.cache/ms-playwright`. Those are the
  defaults; override with environment variables (see `harness-env.cjs`):
  - `BROWSER_SIM_BASE` — directory whose `node_modules/` contains
    `playwright-core` (e.g. a local `npm i playwright-core` folder)
  - `PLAYWRIGHT_CACHE` — directory containing `chromium-<n>/chrome-linux64/chrome`
  - `CHROME_PATH` — explicit executable; skips the cache search
- `run-ext-test.cjs` needs Chromium extension support (headless new does).

## Fixtures

`run-test.cjs` and `run-frame-test.cjs` run against the game's **real**
`fx.js`/`dom.js`. Those modules belong to ad2460.com and are not committed
(see `NOTICE.md`); fetch them once:

```bash
node test/fetch-fixtures.cjs        # writes test/{fx,dom}.js + test/frame/{fx,dom}.js
```

The userscript copies the fixtures reference are copied from the repo root
automatically at harness start (gitignored).

## Running

```bash
node test/run-test.cjs          # expect: patched.marker true, mode "fx-patched",
                                #         control.chainStillRunning true, zero pageErrors
node test/run-frame-test.cjs    # expect: patchedMarkerWait true, fxSource "other-frame",
                                #         childDone.callbackRan true, transform translate(100px)
node test/run-ext-test.cjs      # expect: nAnims 1, finishErr null,
                                #         transform 0 -> 200, pageWorld.pageFinished true
node test/run-sweep-test.cjs    # expect: runningAtStart.playState "running",
                                #         baseline+click finished, animationsFinished 1 then 2
node test/cascade-probe.cjs     # expect: midAnimation.pinTransform "none" (CSS !important
                                #         beats a running WAAPI anim) while animTransform is
                                #         mid-flight; inlineForced.transform stays mid-flight
                                #         (inline styles do NOT beat WAAPI)
node test/run-omniq-test.cjs    # expect: slotsRendered 10; countdown "tick in 60s"→"58s";
                                #         quickClick counter 1 + 0 slots filled; drags fill
                                #         FIFO; afterRemove ['CIRCLE PANEL',
                                #         'POST /api/facilities/upgrade'] (probe settled);
                                #         lockedMoveDx 0 / unlockedMoveDx 40; tick order
                                #         = slot order; tickOutcomes: detection true,
                                #         {removed:1, failed:0, unknown:1}, slots 1, rows
                                #         ['CIRCLE PANEL'] — the API-backed UPGRADE item
                                #         (200) auto-removed, the navigation item kept;
                                #         probe label "POST /api/facilities/upgrade"
                                #         (v2.9.3: no request body is captured or
                                #         stored — method+path only), attr fallback "POST /api/attr-fallback",
                                #         apiCallsRecorded ['POST /facilities/upgrade'] (only
                                #         the tick's call — probes add zero) + restore-check
                                #         proves the api client was restored; location labels
                                #         "homeworld › speed up › COLLECT"; countdownAfterTick
                                #         "tick in 60s";
                                #         nativeTitlesInSlots [] (tooltips are the custom
                                #         #omniq-tip div); warningFree.clean true (no "no page-
                                #         world access" / "no server call captured" / "probe
                                #         skipped" text anywhere visible); tipAfterDrop null +
                                #         tipAfterRender "none" + hiddenAfterLeave "none" (the
                                #         tooltip can't stick); titleBlankedDuringProbe true +
                                #         titleRestored "Fixture tooltip"; item labels "Development
                                #         Station Level 2 › UPGRADE / N/A / RESEARCH"; ghostCheck
                                #         all false + droptarget/overWindow true (no ghost pill,
                                #         highlight is the feedback); detection block (8f):
                                #         outcomes {removed:1, failed:2, unknown:1},
                                #         lastItems [{POST /api/ok-thing: removed},
                                #         {FAIL BOX: failed}, {POST /api/fail-thing:
                                #         failed}, {MISSIONS: unknown}], slots 3,
                                #         rows ['FAIL BOX', 'POST /api/fail-thing', 'MISSIONS']
                                #         — 200 → removed, error box w/o server call → kept,
                                #         HTTP 400 (responseStatus) → kept, navigation → kept;
                                #         footHint "tick: 1 removed · 2 failed · 1 unknown";
                                #         aid reload (9b, v2.9.1): phase-2 page has two
                                #         identical id-less .btnX/.btntext "UPGRADE"
                                #         buttons, decoy panel FIRST in DOM; the dragged
                                #         fp is {tag SPAN, cls0 btntext, aid target_panel};
                                #         after reload the tick fires the RIGHT button
                                #         (aidTickOrder ['RIGHT UPGRADE']); with aid
                                #         stripped the OLD first-match behaviour clicks
                                #         the decoy (noAidTickOrder ['DECOY UPGRADE']);
                                #         slider: min 0 / max 10 / step 1 / value 1, green
                                #         border rgb(77,134,89), val "1m"; at 0: yellow
                                #         rgb(163,134,62), foot "paused", val "off",
                                #         nextTickIn null; at 5: "tick in 5m", nextTickIn 300;
                                #         minimized: head only
                                #         (slots/foot/tickrow hidden), height collapses
                                #         (386.5→30), ▢
                                #         restores; minimized state persists across reload;
                                #         afterReload keeps the queued item AND the slider
                                #         (value 3, tickMin 3, ticking) AND the reloaded
                                #         item activates on a manual tick (tickOrder
                                #         ['MISSIONS'] — the reported-bug regression);
                                #         minimizedPersisted
                                #         tickRowVisible false; dragToggle
                                #         (v2.11.0): clicking #omniq-drag ->
                                #         state().dragOff true, label "drag
                                #         off", amber class, foot "drag off
                                #         · tick 3m" (v2.11.1 compacted
                                #         hint);
                                #         a manual 600ms press+drag while OFF
                                #         arms NOTHING (mid-press droptarget
                                #         false + selectoff false) and the
                                #         drop registers no slot (slots stay
                                #         1); quick clicks still fire
                                #         (normalClickOff ['MISSIONS']) and
                                #         the manual tick still replays the
                                #         queued item (tickOrderOff
                                #         ['MISSIONS']); the off state
                                #         persists across reload (queue
                                #         intact); clicking again -> "drag
                                #         on", and a long-press drag registers
                                #         again (rows ['MISSIONS', 'COLLECT
                                #         ALL']); size (v2.11.1): default
                                #         window ~226x280 (~70% of the 2.11.0
                                #         footprint), computed resize "both",
                                #         overflow auto, header fits with the
                                #         compact "QUEUE" title (not truncated);
                                #         a simulated user resize (280x340)
                                #         persists across reload (sizeResized
                                #         284x344 incl. borders); minimize
                                #         with a saved height still collapses
                                #         to the header row (sizeMinimized
                                #         height ~23, slots hidden) and
                                #         restore brings the saved height
                                #         back (sizeRestored 344); noNumbers
                                #         (v2.11.2): zero .omniq-num spans,
                                #         no slot row starts with a digit,
                                #         filled rows have exactly 2 children
                                #         (name + x); pageErrors []
node test/run-prodrepick-test.cjs # expect: pass true (exits non-zero on any
                                #         failed check); initialDeadButtons
                                #         true (3 ships + research/dev/facility
                                #         lists rendered, all four order
                                #         buttons dead + hidden, zero picks);
                                #         selectArmsOrder true ("Storm
                                #         Fighter wing", handler live);
                                #         capture: repPick {kind production,
                                #         name "Storm Fighter", icon ending
                                #         /images/icons/production/401.jpg};
                                #         reloadDeadButton true (dead again,
                                #         repPick persisted); repickTick:
                                #         order ['PROD ORDER Storm Fighter
                                #         x1'], apiCalls exactly ['POST
                                #         /production-queue'] (the re-pick
                                #         added none), pickCount 1, shipname
                                #         re-armed, lastItems[0] {outcome
                                #         removed, repick ok, repickName
                                #         Storm Fighter}, slots 0; poorTick
                                #         (resources drained after reload):
                                #         zero calls, orderDead, slots 1 kept,
                                #         repick ok / unknown; missingTick
                                #         (item name+icon edited to nonexistent):
                                #         repick not-found, pickCount 0,
                                #         slots 1; researchRepick /
                                #         developmentRepick / facilityRepick
                                #         (v2.10.0): each captures {kind,
                                #         name, icon} at drag (facility name
                                #         "Lvl 1" stripped), reload kills the
                                #         button, tick re-picks → one api call
                                #         (POST /research-queue,
                                #         /development-queue,
                                #         /facilities/build), one selection,
                                #         item removed, repick ok + repickName;
                                #         legacyMigrated: a v2.9.2 {ship: …}
                                #         payload migrates to name, re-picks
                                #         via the alt fallback (icon null),
                                #         removed; controlTick (MISSIONS):
                                #         fires, lastItems[0] outcome unknown
                                #         with NO repick/repickName fields;
                                #         pageErrors []
```

Every harness exits non-zero with a JSON `{error: …}` when its prerequisites
are missing (no Chromium, no fixtures) rather than crashing.