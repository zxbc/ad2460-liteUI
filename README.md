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

## Repo layout

```
ad2460-no-anim.user.js   the userscript (v2.3.0) — install this
docs/animation-system.md how the game animates + the full fix history
test/                    four headless-Chromium harnesses + probes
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