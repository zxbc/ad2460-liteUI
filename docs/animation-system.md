# The AD2460 animation system — and how liteUI disables it

Mapped 2026-12-31 against the live site. This document explains what actually
animates the game's desktop UI, why disabling it took four attempts, and what
v2.3.0 does about it.

## 1. What animates the UI

The ~1 s animation on every interface click (desktop panel open/close) is
**not CSS** — it is JS-driven, and everything funnels through one module:

- **`javascript/fx.js`** declares the global `fx` (classic script). It replaced
  jQuery's `.animate/.delay/.stop/.fade*` + the easing plugin + jquery.transit
  (internally: WAAPI + rAF). `Chain.prototype` methods: `stop delay queue
  animate transition fadeIn fadeOut fadeToggle slideUp slideDown slideToggle
  fadeTo show hide toggle css each`. Every one funnels into
  `runAnimation(el, spec, done)`; a step with `total = spec.delay + spec.duration
  <= 0` **finishes instantly** (end inline styles applied, complete callbacks
  run, `done()` → next queue step; no timer, no WAAPI object). Durations:
  numbers pass through; strings look up `SPEEDS {slow:600, fast:200,
  _default:400}`; `undefined` → `_default`. `transition(props,…)` also extracts
  `duration/delay/complete/queue/easing` carried **in props**.
  `fadeTo(duration, opacity, easing, complete)` — duration is the FIRST arg.
- **`javascript/panelscript.js`** = the desktop panel open/close chains
  (`fx().delay(110–400).transition({…}, 60–500)`) — the visible ~1 s click
  animation. Nav slides, missions/starmap dissolves and the circular-button
  panels are all fx chains too.
- No `transitionend`/`animationend` listeners anywhere; the only
  `requestAnimationFrame` uses outside fx.js are one-shot layout flushes.
  `scroll.js`, `tableexpander.js`, `steam.js`, `combat_ui.js` all animate via
  fx chains.
- **Smooth scrolling**: three compact-layout call sites use
  `scrollIntoView({block:'start', behavior: matchMedia('(prefers-reduced-motion:
  reduce)').matches ? 'instant' : 'smooth'})` (compact_shell.js `foldRow`,
  section_alliance.js, section_missions.js). An explicit `behavior:'smooth'`
  **overrides** any CSS `scroll-behavior` — CSS alone cannot stop it.

## 2. The CSP wall (root cause of the whole saga)

ad2460.com serves `Content-Security-Policy: script-src 'self'` (no
`unsafe-inline`, verified via HEAD on `/` and `/game`). Violentmonkey's
`@inject-into` default is `auto` = "try the page context; **if blocked by CSP,
inject as a content script**", and on Firefox page-mode injection uses a
`<script>` element that Firefox CSP-blocks even for extensions. So on this
site, Firefox + Violentmonkey silently runs the userscript in the **isolated
content-script world**:

- the DOM is shared → the CSS nuke lands, *some* effects die;
- page globals (`fx`, `dom`) are invisible → every fx chain survives;
- `unsafeWindow` is just the content-script global.

No userscript metadata (`@grant`, `@unwrap`, `@inject-into`) can force
page-world access on a CSP site in Firefox. The fix must work from the
content-script context — which is what v2.3.0 does.

## 3. Version history

### v1.0 — CSS nuke + fx chain patch

Inject a CSS nuke at document-start (`transition-duration:0s`,
`animation-duration:0.001s` — deliberately not `none`, so fill-forwards
reveals still apply — `animation-iteration-count:1`, `animation-delay:0s`,
`scroll-behavior:auto`), capture `fx` by polling, rewrite `Chain.prototype` so
every duration/delay is 0 (all jQuery.speed arg forms, incl. props-carried
durations and function-as-last-arg), zero `fx.SPEEDS`, no-op
`fx.revealLetters`. Verified against the real modules in headless Chromium:
19 assertion groups instant with end styles + callbacks intact; control page
(no script) still animates.

**Gap found in the real browser:** nav-click scroll + button morph remained —
the smooth `scrollIntoView` calls (CSS can't override explicit `behavior`).

### v2.0 — scroll/matchMedia/WAAPI hooks

(a) scroll hooks: `Element/window` `scrollIntoView/scrollTo/scrollBy` rewrite
a requested `behavior:'smooth'` to `'instant'`; (b) a `matchMedia` fake so
`(prefers-reduced-motion: reduce)` reports `matches:true` (the game's own
no-motion branch), other queries delegated untouched; (c) a WAAPI
`Element.animate` duration/delay-zeroing hook as insurance; (d) hardened fx
capture; (e) diagnostics (`window.__noAnimDiag()`) + console confirmation.

### v2.1 — Firefox field report

Real-browser console showed `__noAnimDiag is not defined` and no "fx patched"
confirmation. Fixes: (a) log the patch confirmation on **first success**, not
just the first poll tick (the game loads ~60 scripts, so the patch normally
lands later — the old condition was a false negative); (b) target the window
that can actually patch the game (`unsafeWindow` when present); (c) **auto-diag**:
print the full diagnostic at 3 s and 8 s so it's visible without typing
anything, regardless of the selected DevTools eval context.

### v2.2 — the frame fix

The user's v2.1 auto-diag showed the contradiction: the script saw
`fxPresent:false` while the page console read `fx.SPEEDS` unpatched, and the
diag printed twice (multiple frames). The script's `window` simply wasn't the
window holding the game's `fx`. Fixes: dropped the `window.fx` accessor trap
(it can mask the real module and was never needed — the game declares `var fx`
once); added **frame search** `findFxWindow()` — walks self → descendants
(`frames[i]`, same-origin-guarded, depth ≤ 3) → ancestors (`top`/`parent`),
looking for a window with `typeof fx === 'function'` and `dom.els`, and patches
*that* window. Diagnostics gained `href`/`isTop`/`frames`/`fxSource`.

The diag then showed `fxSource:"none"` everywhere → led to the CSP discovery
(§2).

### v2.3.0 — the content-script sweep (the actual fix)

Empirical probes first (`test/cascade-probe.cjs`, `test/run-ext-test.cjs`):

- CSS `!important` **overrides a running WAAPI animation** (pinned element
  stayed `transform:none/opacity:1` mid-flight); inline-style forcing does
  **not**.
- A **real MV3 extension** proved the decisive fact: an isolated content
  script *sees* the page's WAAPI animations via `document.getAnimations()` and
  `finish()` jumps them to the exact end state (`matrix(…0,0)` →
  `matrix(…200,0)`) **and fires `onfinish`** — so game callbacks like
  `closeSlide`'s `dom.hide` still run.

v2.3.0 therefore keeps the page-world fx patch + frame search (works under
page-mode injection: Chrome, non-CSP contexts, Tampermonkey which rewrites
CSP) and **adds the animation sweep**: poll `document.getAnimations()` and
`finish()` every `running`/`pending` animation (`cancel()` for `Infinity`
iterations). Triggered by an interaction burst (pointerdown/keydown/touchstart
→ immediate sweep + 16 ms interval for ~1.2 s) plus a 250 ms baseline poll, so
it stays cheap when idle. fx slides/fades start off-screen / opacity 0, so
finishing them within ~16 ms of creation is visually instant.

Diagnostics print **flat JSON** and report `mode` (`fx-patched` vs
`sweep-only`), `animationsFinished` (live counter — climbing when you click =
the sweep working), `getAnimationsAvailable`, `unsafeWindowAvailable`.

## 4. Limits (sweep-only mode)

fx's raw-rAF *numeric* tweens (width/height/left/top — not transform/opacity)
are not Web Animations, so the sweep can't end them; the page-world fx patch
does (duration 0). Every animation the game shows on click (nav slides, panel
dissolves, circular-button panels) is transform/opacity WAAPI, so the sweep
covers all of them in practice. If a future game update introduces a numeric
tween on a visible interaction, the page-world patch (Chrome/Tampermonkey) or
a manager setting that allows page-world injection would be the route.