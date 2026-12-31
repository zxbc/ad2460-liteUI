# AD2460 liteUI

A userscript for [AD2460](https://www.ad2460.com) that does two things:

1. **Kills every UI animation** — panels, nav slides, fades and scrolls appear
   instantly.
2. **OMNI-QUEUE** — a floating 10-slot action window: drag any game button onto
   it, and the queue replays those buttons on a timer you choose, with outcome
   detection and automatic cleanup.

Verified on the live site with Firefox + Violentmonkey. Current release:
[0.2](https://github.com/zxbc/ad2460-liteUI/releases/tag/v0.2) (script
v2.11.1).

## Install

1. Download `ad2460-no-anim.user.js` — either from the
   [releases page](https://github.com/zxbc/ad2460-liteUI/releases) (asset on
   the latest release) or from the repo file (button **Raw** → let the manager
   install it).
2. Drop it into **Violentmonkey** or **Tampermonkey**.
3. Reload the game (`https://www.ad2460.com/game`). The QUEUE window appears
   automatically.

## How it works

**Animation killer.** The site's CSP (`script-src 'self'`) decides which
hooks a userscript can reach, so the script uses three mechanisms and lets
each one cover what the others can't: a CSS nuke injected at document-start,
page-world patches of the game's animation module where the page's JS is
reachable (Chrome/Tampermonkey), and — the path Firefox + Violentmonkey
actually runs on this site — a content-script sweep that finishes every running
Web Animation through the shared DOM, keeping the intended end-states and
callbacks so game logic is untouched.

**OMNI-QUEUE.** Registration is a long-press + drag onto the window; replay is
a plain click on the re-found element (identity survives re-renders and page
refreshes via a fingerprint); outcomes are read from Resource Timing entries
and the game's own error boxes, so successes remove themselves. It is pure
shared-DOM code and needs no page globals.

Design and implementation details:
[`docs/animation-system.md`](docs/animation-system.md) and
[`docs/omni-queue.md`](docs/omni-queue.md).

## Usage

### Animation killer

Nothing to configure — install and it's done. To check it's working, the
console gets a JSON diagnostic 3 s and 8 s after load (`animationsFinished`
climbing when you click = the sweep is working).

### OMNI-QUEUE

- **Add an action:** hold any game button for ~½ s and drag it onto the window
  (the window highlights as drop feedback). Items land in the next free slot;
  the queue holds 10.
- **If the capture interferes with the game's own drags** (e.g. dragging ships
  in the fleet interface): click the header's first button — `drag on` /
  `drag off`, amber when off — to disable long-press capture entirely. The
  queue keeps ticking either way.
- **Run it:** the slider at the window bottom sets the tick interval, 0–10
  minutes; `0` pauses. The border is green while armed, yellow while paused,
  with a live countdown. `__omniq.tick()` (console) fires one tick manually,
  even while paused.
- **Outcomes:** after each tick, items whose activation succeeded flash green
  and are **removed automatically**; failed or unknown ones flash red/amber and
  stay for you to review; the footer shows the summary.
- **Order buttons keep working after a refresh:** queued production / research /
  development / facility ORDER buttons re-select their item automatically
  before firing (the game resets selection state on page load).
- **Manage:** `×` removes one item, `clear` empties the queue.
- **Window:** drag it anywhere by the header; `unlocked/locked` freezes the
  position; `–` minimizes to the header row (`▢` restores); drag the
  bottom-right corner grip to resize. Slots, position, lock, minimized state,
  size and interval all persist across reloads.
- **Diagnostics:** `__omniq.state()` returns the full queue state; field lists
  are in [`docs/omni-queue.md`](docs/omni-queue.md).

## Repo layout

```
ad2460-no-anim.user.js   the userscript (v2.11.2) — install this
docs/animation-system.md animation design + fix history
docs/omni-queue.md       OMNI-QUEUE design + implementation reference
test/                    headless-Chromium harnesses + probes
  └── README.md          what each harness proves, how to run them
```

## Notes

- Personal-use tool for ad2460.com; not affiliated with the game. Contains no
  game assets — the script only manipulates the live DOM/animations.