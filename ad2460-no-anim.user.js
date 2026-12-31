// ==UserScript==
// @name         AD2460 — Disable UI animations
// @namespace    https://www.ad2460.com/
// @version      2.11.2
// @description  Kills every AD2460 UI animation (panels/slides/fades appear instantly) + adds the OMNI-QUEUE: a floating window with 10 slots — drag any interface button into it and the queued actions are replayed on your chosen interval (slider 0–10 min; 0 pauses), with a live countdown, descriptive slot labels, and automatic removal of items whose tick activation succeeded. Production/research/development/facility ORDER buttons re-pick their selected item automatically after a page refresh. A header toggle disables drag registration when the game's own drags (fleet ship dragging) conflict with it.
// @author       a3dess
// @match        https://www.ad2460.com/*
// @match        https://ad2460.com/*
// @match        https://dev.ad2460.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

/*
 * AD2460 animates through fx.js (the global `fx`), CSS transitions/animations, the
 * scroll APIs, and the Web Animations API (WAAPI — what fx uses internally for
 * transform/opacity). This script zeroes every one of them so UI steps complete
 * instantly.
 *
 * v2.3.0 — the CSP root cause + the content-script fix.
 *
 *   ad2460.com serves `Content-Security-Policy: script-src 'self'` (no
 *   'unsafe-inline'). Violentmonkey's default `@inject-into: auto` means "try the
 *   page context; if CSP blocks it, inject as a content script". On Firefox,
 *   page-mode injection uses a <script> element that Firefox CSP-blocks even for
 *   extensions — so on this site the manager silently runs the userscript in the
 *   ISOLATED CONTENT-SCRIPT world. There the DOM is shared (the CSS nuke lands)
 *   but page globals like `fx` are invisible and `unsafeWindow` is just the
 *   content-script global. That is exactly the v2.2 diag: fxSource "none",
 *   fxPresent false, while the page console still reads fx.SPEEDS.
 *
 *   No metadata change can force page-world access on a CSP site in Firefox, so
 *   v2.3 works from the content-script context too. Verified empirically (real MV3
 *   extension probe): an isolated content script SEES the page's WAAPI animations
 *   via element.getAnimations(), and finish() jumps them to the exact end state fx
 *   intended AND fires onfinish (so game callbacks like closeSlide's dom.hide run).
 *
 *   Two complementary mechanisms:
 *    1. PAGE-WORLD fx PATCH (kept): when the script CAN reach the page's JS
 *       (page-mode injection — Chrome, non-CSP contexts, or Tampermonkey which
 *       rewrites CSP), patch fx so every chain completes at total=0. This also
 *       covers fx's raw-rAF numeric tweens (width/height/left/top), which are not
 *       WAAPI and so are invisible to the sweep.
 *    2. CONTENT-SCRIPT ANIMATION SWEEP (new): poll document.getAnimations() and
 *       finish() every running/pending animation. Works with zero page-global
 *       access. Triggered by an interaction burst (pointerdown/keydown/touchstart →
 *       immediate sweep + a 16 ms interval for ~1.2 s) plus a 250 ms baseline poll,
 *       so it stays cheap when idle. fx slides/fades start off-screen / opacity 0,
 *       so finishing them within ~16 ms of creation is visually instant.
 *
 *   Instant completion keeps every callback and end style — the UI just skips the
 *   movement. Nothing else changes.
 *
 * v2.9.2 — production auto re-pick (queued ORDER buttons survive a refresh).
 *
 *   The game attaches the production ORDER button's onclick only inside
 *   productionItemClick (a ship-list click), and the selected-ship state resets
 *   to 0 on every page load — so after a refresh the ORDER button is dead and a
 *   queued production item can never fire (the tick clicks, nothing happens, the
 *   item is correctly kept). Fix: at drag time capture WHICH ship was selected
 *   (the selected-ship panel name, de-suffixed, plus its list icon src); at tick
 *   time click that ship's list entry FIRST (the game rebuilds the list on load)
 *   — that synchronously re-activates ORDER — then click ORDER as usual.
 *   productionItemClick makes no server calls, so tick attribution is
 *   unaffected. Pure DOM, so it works in the isolated content-script world.
 *   Production only for now; research/development/facility can follow the same
 *   pattern. Items queued before 2.9.2 carry no capture — re-add them once.
 *
 * v2.9.3 — hardening pass (second-opinion security review).
 *
 *   Resolution is stricter so a tick can never click a WRONG button: the
 *   fingerprint's panel context (aid) is REQUIRED when present (no cross-panel
 *   first-match-in-DOM fallback), text matching is exact (the old prefix match
 *   let "SELL" resolve to "SELL ALL"), visible candidates win within a panel,
 *   and fp.tag is validated to a plain tag name before it reaches
 *   querySelectorAll. Malformed saved entries are dropped on load, and an item
 *   that throws can no longer stall the tick chain. Also: the drop probe no
 *   longer stores request bodies (they landed in localStorage in plain text),
 *   the fx patch poll stops once patched (it re-ran ~66x/s forever), the
 *   matchMedia fake answers false to prefers-reduced-motion:no-preference
 *   (answering yes to both is self-contradictory), and the auto-diag logs
 *   origin+pathname only (a URL query can carry tokens).
 *
 * v2.10.0 — re-pick for research / development / facility.
 *
 *   The other three order panels use the same select-to-arm pattern
 *   (#rescost / #devcost / #faccost: the onclick is attached only when the
 *   item is clicked, and the selection resets on load), so the v2.9.2
 *   production re-pick is generalized: captureRepPick records
 *   {kind, name, icon} for all four panels (names de-suffixed — " drone"/
 *   " wing" for production, " Lvl N" for facilities), and each tick re-clicks
 *   the captured item's list entry before clicking the order button. The
 *   v2.9.2 payload field `ship` migrates to `name` on load; lastItems now
 *   reports `repickName`. Items queued before 2.10.0 in the non-production
 *   panels carry no capture — re-add them once.
 *
 * v2.11.0 — drag-registration toggle.
 *
 *   The queue's long-press capture is a document-level pointerdown listener:
 *   it can interfere with the game's OWN drags (e.g. dragging ships in the
 *   fleet interface — the capture disables text selection page-wide,
 *   preventDefaults the pointer moves and suppresses the trailing click). The
 *   header's first button ("drag on" / "drag off", amber when off) turns the
 *   registration off entirely: onDown stops arming, any press/drag in flight
 *   is cancelled, and the native dragstart/selectstart/click handlers go
 *   inert. The queue itself (tick, replay, persistence) keeps running; the
 *   state persists in localStorage.
 *
 * v2.11.2 — slot numbering removed.
 *
 *   The per-slot number (1..10) is gone: the queue is one whole thing, the
 *   execution order is a minor concern and should not read as a blocking,
 *   step-by-step sequence. Removing the number column also frees ~17px of
 *   width per row. FIFO placement and tick order are unchanged.
 *
 * v2.11.1 — smaller default footprint + resizable window.
 *
 *   The window is scaled to ~70% of its 2.11.0 size (width 312 -> 224px,
 *   body font 12 -> 10px, paddings trimmed; the title ellipsizes instead of
 *   overflowing when narrow) and gains the native CSS `resize: both` corner
 *   grip: drag it to resize freely (min 176x112). The user's size persists
 *   in localStorage via a ResizeObserver (the auto size is never persisted,
 *   and the collapsed minimized size never is either); minimized still
 *   collapses to the header row regardless of a saved height.
 */

(function () {
	'use strict';

	var VERSION = '2.11.2';

	/* ---------- 0. target window + load diagnostics ---------- */

	// W = the window we can script against. With @grant none most managers run us
	// in the page's own world; if `unsafeWindow` is exposed and differs, prefer it
	// (unwrap Firefox Xray wrappers). The frame search below still runs, so a
	// side-frame injection is fine, and the animation sweep works regardless.
	var W = window;
	try {
		if (typeof unsafeWindow !== 'undefined' && unsafeWindow) {
			var uw = unsafeWindow;
			try { if (uw.wrappedJSObject) { uw = uw.wrappedJSObject; } } catch (e) {}
			if (uw) { W = uw; }
		}
	} catch (e) { /* unsafeWindow not exposed here */ }
	var unsafeWindowAvailable = (function () { try { return typeof unsafeWindow !== 'undefined' && !!unsafeWindow; } catch (e) { return false; } })();

	window.__noAnimScriptLoaded = true;
	window.__noAnimVersion = VERSION;
	try { W.__noAnimScriptLoaded = true; W.__noAnimVersion = VERSION; } catch (e) {}
	try {
		console.info('%c[AD2460 no-anim] v' + VERSION + ' script loaded', 'color:#2a2;font-weight:bold');
	} catch (e) { /* no console */ }

	/* ---------- 1. CSS nuke ---------- */

	var CSS = [
		'*, *::before, *::after {',
		'\ttransition-duration: 0s !important;',
		'\ttransition-delay: 0s !important;',
		'\tanimation-duration: 0.001s !important;',
		'\tanimation-delay: 0s !important;',
		'\tanimation-iteration-count: 1 !important;',
		'\tscroll-behavior: auto !important;',
		'}'
	].join('\n');

	function injectNuke(win) {
		try {
			var doc = (win && win.document) ? win.document : document;
			var host = doc.head || doc.documentElement;
			if (!host) { return false; }
			if (doc.getElementById && doc.getElementById('ad2460-no-anim')) { return true; }
			var style = doc.createElement('style');
			style.id = 'ad2460-no-anim';
			style.textContent = CSS;
			host.appendChild(style);
			return true;
		} catch (e) { return false; }
	}
	injectNuke(W);
	// Safety: at document-start the <head> may not exist yet; re-try once the DOM is ready.
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', function () { injectNuke(W); });
	} else {
		setTimeout(function () { injectNuke(W); }, 0);
	}

	/* ---------- 2. scroll / matchMedia / WAAPI hooks (per-window) ---------- */

	function instantizeOptions(a) {
		if (!a || typeof a !== 'object' || Array.isArray(a) || a.behavior !== 'smooth') { return null; }
		var o = {};
		for (var k in a) { if (a.hasOwnProperty(k)) { o[k] = a[k]; } }
		o.behavior = 'instant';
		return o;
	}

	function installHooks(win) {
		var hooks = { scroll: false, matchMedia: false, waapi: false };
		try { if (win.__noAnimHooksObj) { return win.__noAnimHooksObj; } } catch (e) {}
		try {
			try { win.__noAnimHooksObj = hooks; } catch (e) {}
			if (win.__noAnimHooksInstalled) { return hooks; }
			win.__noAnimHooksInstalled = true;

			function wrapScrollMethod(target, name) {
				var orig = target[name];
				if (typeof orig !== 'function') { return; }
				target[name] = function (a, b, c) {
					var o = instantizeOptions(a);
					if (o) { return orig.call(this, o); }
					return orig.call(this, a, b, c);
				};
				hooks.scroll = true;
			}
			wrapScrollMethod(win, 'scrollTo');
			wrapScrollMethod(win, 'scrollBy');
			if (win.Element && win.Element.prototype) {
				wrapScrollMethod(win.Element.prototype, 'scrollTo');
				wrapScrollMethod(win.Element.prototype, 'scrollBy');
				var origSIV = win.Element.prototype.scrollIntoView;
				if (typeof origSIV === 'function') {
					win.Element.prototype.scrollIntoView = function (arg) {
						var o = instantizeOptions(arg);
						if (o) { return origSIV.call(this, o); }
						return origSIV.call(this, arg);
					};
				}
			}

			var origMatchMedia = win.matchMedia;
			if (typeof origMatchMedia === 'function') {
				win.matchMedia = function (query) {
					var mql = origMatchMedia.call(win, query);
					if (typeof query === 'string' && query.indexOf('prefers-reduced-motion') !== -1) {
						// v2.9.3: only "reduce" fakes true — "no-preference" must
						// stay false (answering yes to both is self-contradictory).
						return {
							matches: query.indexOf('no-preference') === -1, media: query, onchange: null,
							addListener: function () {}, removeListener: function () {},
							addEventListener: function () {}, removeEventListener: function () {},
							dispatchEvent: function () { return false; }
						};
					}
					return mql;
				};
				hooks.matchMedia = true;
			}

			if (win.Element && win.Element.prototype && typeof win.Element.prototype.animate === 'function') {
				var origAnimate = win.Element.prototype.animate;
				win.Element.prototype.animate = function (keyframes, options) {
					if (options && typeof options === 'object') {
						var o = {};
						for (var k in options) { if (options.hasOwnProperty(k)) { o[k] = options[k]; } }
						o.duration = 0;
						o.delay = 0;
						if (o.iterations === Infinity) { o.iterations = 1; }
						return origAnimate.call(this, keyframes, o);
					}
					return origAnimate.call(this, keyframes, options);
				};
				hooks.waapi = true;
			}
		} catch (e) { /* partial install is fine */ }
		return hooks;
	}

	window.__noAnimHooks = installHooks(W);

	/* ---------- 3. fx patch (page-world path) ---------- */

	function zeroSpeed(a, b, c) {
		if (a && typeof a === 'object' && !Array.isArray(a)) {
			var o = {};
			for (var k in a) { if (a.hasOwnProperty(k)) { o[k] = a[k]; } }
			o.duration = 0;
			o.delay = 0;
			return [o, b, c];
		}
		if (typeof a === 'function') { return [0, a]; }
		return [0, b, c];
	}

	function patchChain(proto) {
		if (proto.__noAnimPatched) { return true; }
		proto.__noAnimPatched = true;

		var orig = {};
		['animate', 'transition', 'fadeIn', 'fadeOut', 'fadeToggle',
			'slideUp', 'slideDown', 'slideToggle', 'fadeTo', 'show', 'hide',
			'toggle', 'delay'].forEach(function (m) { orig[m] = proto[m]; });

		['fadeIn', 'fadeOut', 'fadeToggle', 'slideUp', 'slideDown', 'slideToggle'].forEach(function (m) {
			proto[m] = function (a, b, c) {
				var s = zeroSpeed(a, b, c);
				return orig[m].apply(this, s);
			};
		});

		proto.animate = function (props, a, b, c) {
			var s = zeroSpeed(a, b, c);
			return orig.animate.call(this, props, s[0], s[1], s[2]);
		};

		proto.transition = function (props, dur, ease, complete) {
			var p = props;
			if (p && (p.duration !== undefined || p.delay !== undefined)) {
				p = {};
				for (var k in props) { if (props.hasOwnProperty(k)) { p[k] = props[k]; } }
				if (p.duration !== undefined) { p.duration = 0; }
				if (p.delay !== undefined) { p.delay = 0; }
			}
			if (typeof dur === 'function') {
				return orig.transition.call(this, p, 0, undefined, dur);
			}
			if (dur && typeof dur === 'object' && !Array.isArray(dur)) {
				var o = {};
				for (var k2 in dur) { if (dur.hasOwnProperty(k2)) { o[k2] = dur[k2]; } }
				o.duration = 0;
				o.delay = 0;
				return orig.transition.call(this, p, o, ease, complete);
			}
			return orig.transition.call(this, p, 0, ease, complete);
		};

		proto.fadeTo = function (dur, opacity, ease, complete) {
			return orig.fadeTo.call(this, 0, opacity, ease, complete);
		};

		['show', 'hide', 'toggle'].forEach(function (m) {
			proto[m] = function (a, b, c) {
				if (a == null || typeof a === 'boolean') {
					return orig[m].call(this, a, b, c);
				}
				var s = zeroSpeed(a, b, c);
				return orig[m].apply(this, s);
			};
		});

		proto.delay = function () {
			return orig.delay.call(this, 0);
		};

		return true;
	}

	/* ---------- 4. frame search: find the window that actually holds fx ---------- */

	var fxWindow = null;
	var patchLogged = false;

	function winHasFx(w) {
		try {
			return !!w && typeof w.fx === 'function' && !!w.dom && typeof w.dom.els === 'function';
		} catch (e) { return false; }
	}

	function searchTree(root, seen, depth) {
		if (!root || depth > 3 || seen.indexOf(root) !== -1) { return null; }
		seen.push(root);
		if (winHasFx(root)) { return root; }
		var frames;
		try { frames = root.frames; } catch (e) { return null; }
		if (!frames || !frames.length) { return null; }
		for (var i = 0; i < frames.length; i++) {
			var sub;
			try { sub = frames[i]; } catch (e) { continue; }
			var found = searchTree(sub, seen, depth + 1);
			if (found) { return found; }
		}
		return null;
	}

	function findFxWindow() {
		var seen = [];
		var found = searchTree(W, seen, 0);
		if (found) { return found; }
		try {
			if (W.top && W.top !== W) { found = searchTree(W.top, seen, 0); if (found) { return found; } }
		} catch (e) {}
		return null;
	}

	function patchFxIn(win) {
		var fx = win.fx;
		if (typeof fx !== 'function' || !win.dom || typeof win.dom.els !== 'function') { return false; }
		var proto;
		try {
			var doc = (win.document && win.document.createElement) ? win.document : document;
			proto = Object.getPrototypeOf(fx(doc.createElement('i')));
		} catch (e) { return false; }
		if (!proto || typeof proto.animate !== 'function' || typeof proto.transition !== 'function') { return false; }

		patchChain(proto);
		if (fx.SPEEDS) { fx.SPEEDS.slow = 0; fx.SPEEDS.fast = 0; fx.SPEEDS._default = 0; }
		fx.revealLetters = function () {};

		fxWindow = win;
		var wh = installHooks(win);
		injectNuke(win);

		window.__noAnimPatched = true;
		wh.fx = true;
		window.__noAnimHooks = wh;
		try { win.__noAnimPatched = true; } catch (e) {}

		if (!patchLogged) {
			patchLogged = true;
			try { console.info('%c[AD2460 no-anim] fx animation module patched — animations disabled', 'color:#2a2;font-weight:bold'); } catch (e) {}
		}
		return true;
	}

	function patchIfReady() {
		if (fxWindow) { return patchFxIn(fxWindow); }
		var win = findFxWindow();
		if (!win) { return false; }
		return patchFxIn(win);
	}

	var ticks = 0;
	var poll = setInterval(function () {
		ticks++;
		var done = patchIfReady();
		if (done) {
			// v2.9.3: stop — this used to keep re-running (and re-patching)
			// at 15 ms (~66x/s) forever even after fx was patched.
			clearInterval(poll);
			return;
		}
		if (ticks > 4000) {
			clearInterval(poll);
			poll = setInterval(patchIfReady, 500);
		}
	}, 15);

	/* ---------- 5. content-script animation sweep (the CSP fix) ---------- */

	// document.getAnimations() is reachable from the isolated content-script world
	// (shared DOM). finish() jumps a running animation to the exact end state fx
	// intended and fires onfinish, so game callbacks still run. This needs no access
	// to the page's `fx` at all — it is what kills the slides when VM isolates us.
	var finishedCount = 0;
	var getAnimationsAvailable = (function () { try { return typeof document.getAnimations === 'function'; } catch (e) { return false; } })();

	function stopAnimation(a) {
		try {
			var iters = Infinity;
			try { if (a.effect && typeof a.effect.getTiming === 'function') { iters = a.effect.getTiming().iterations; } } catch (e) {}
			if (iters === Infinity) { a.cancel(); } else { a.finish(); }
			finishedCount++;
		} catch (e) {
			try { a.cancel(); finishedCount++; } catch (e2) {}
		}
	}

	function sweepAnimations() {
		if (!getAnimationsAvailable) { return; }
		var anims;
		try { anims = document.getAnimations(); } catch (e) { return; }
		if (!anims || !anims.length) { return; }
		for (var i = 0; i < anims.length; i++) {
			var a = anims[i];
			try {
				var st = a.playState;
				if (st === 'running' || st === 'pending' || st === undefined) { stopAnimation(a); }
			} catch (e) { /* skip this one */ }
		}
	}

	// Interaction burst: the animations the user reported are all triggered by clicks.
	// Sweep immediately on input, then at ~60 Hz for a moment so an animation is ended
	// within ~16 ms of being created (before it is perceptible), then relax.
	var fastTimer = null;
	var fastUntil = 0;
	function onInteract() {
		sweepAnimations();
		fastUntil = Date.now() + 1200;
		if (!fastTimer) {
			fastTimer = setInterval(function () {
				sweepAnimations();
				if (Date.now() > fastUntil) { clearInterval(fastTimer); fastTimer = null; }
			}, 16);
		}
	}
	try {
		document.addEventListener('pointerdown', onInteract, true);
		document.addEventListener('mousedown', onInteract, true);
		document.addEventListener('keydown', onInteract, true);
		document.addEventListener('touchstart', onInteract, true);
	} catch (e) {}

	// Baseline poll for animations not tied to a direct input (timers, refreshes).
	setInterval(sweepAnimations, 250);
	// A few sweeps right after load, in case anything animates during startup.
	setTimeout(sweepAnimations, 300);
	setTimeout(sweepAnimations, 1200);

	/* ---------- 6. diagnostic accessor ---------- */

	function safe(fn, dflt) { try { return fn(); } catch (e) { return dflt; } }

	function diag() {
		var win = fxWindow || W;
		var fx = win.fx;
		var protoOk = false, speeds = null;
		try {
			if (typeof fx === 'function') {
				var doc = (win.document && win.document.createElement) ? win.document : document;
				var p = Object.getPrototypeOf(fx(doc.createElement('i')));
			protoOk = !!(p && p.__noAnimPatched);
				if (fx.SPEEDS) { speeds = { slow: fx.SPEEDS.slow, fast: fx.SPEEDS.fast, def: fx.SPEEDS._default }; }
			}
		} catch (e) {}
		var layout = 'unknown';
		try {
			if (win.gameLayout && typeof win.gameLayout.isCompact === 'function') {
				layout = win.gameLayout.isCompact() ? 'compact' : 'canvas';
			}
		} catch (e) {}
		var fxPatched = window.__noAnimPatched === true;
		return {
			version: VERSION,
			mode: fxPatched ? 'fx-patched' : (getAnimationsAvailable ? 'sweep-only' : 'css-only'),
			unsafeWindowAvailable: unsafeWindowAvailable,
			scriptLoaded: !!window.__noAnimScriptLoaded,
			fxPatched: fxPatched,
			fxSource: fxWindow ? (fxWindow === W ? 'self' : 'other-frame') : 'none',
			fxPresent: typeof fx === 'function',
			chainProtoPatched: protoOk,
			speeds: speeds,
			hooks: window.__noAnimHooks,
			sweepActive: getAnimationsAvailable,
			animationsFinished: finishedCount,
			getAnimationsAvailable: getAnimationsAvailable,
			reducedMotionFaked: safe(function () { return W.matchMedia('(prefers-reduced-motion: reduce)').matches === true; }, false),
			nukeStylePresent: safe(function () { return !!(W.document && W.document.getElementById && W.document.getElementById('ad2460-no-anim')); }, false),
			href: safe(function () {
				// v2.9.3: origin+pathname only — the auto-diag gets pasted into
				// chats/issue trackers, and a URL query can carry tokens.
				return W.location ? (W.location.origin + W.location.pathname) : 'n/a';
			}, 'n/a'),
			isTop: safe(function () { return W === W.top; }, 'cross-origin'),
			frames: safe(function () { return W.frames ? W.frames.length : 0; }, 'n/a'),
			layout: layout,
			omniq: (function () { try { return (window.__omniq && window.__omniq.state) ? window.__omniq.state() : null; } catch (e) { return null; } })()
		};
	}

	window.__noAnimDiag = diag;
	try { W.__noAnimDiag = diag; } catch (e) {}

	// Flat one-line prints so nothing collapses when pasted from the console.
	function autoDiag(when) {
		try {
			console.info('%c[AD2460 no-anim] auto-diag @' + when + ': ' + JSON.stringify(diag()), 'color:#2a2;font-weight:bold');
		} catch (e) { try { console.warn('[AD2460 no-anim] auto-diag @' + when + ' failed:', e); } catch (e2) {} }
	}
	setTimeout(function () { autoDiag('3s'); }, 3000);
	setTimeout(function () { autoDiag('8s'); }, 8000);

	setTimeout(function () {
		if (!patchLogged && !getAnimationsAvailable) {
			try {
				console.warn('%c[AD2460 no-anim] WARNING: neither the fx module nor document.getAnimations() is reachable — only the CSS nuke is active. Run __noAnimDiag() and check href/isTop/frames/fxSource.', 'color:#c33;font-weight:bold');
			} catch (e) {}
		}
	}, 6000);
})();

/* =====================================================================
 * 7. OMNI-QUEUE (v2.4.0) — a floating action queue.
 *
 * A small draggable window with 10 slots. Hold any interface button in the
 * game for ~½s and drag it onto the window: the button is registered (FIFO —
 * it always lands in the next free slot, no matter where you drop it) and
 * replayed by the queue. On every tick — interval user-set with the slider at
 * the window bottom (0–10 min; 0 pauses the automatic tick; the window border
 * is green while ticking, yellow while paused) — the queue walks slots 1→10
 * and clicks each
 * registered element, which executes whatever the button does — a navigation
 * switch or its server call (the game's buttons carry .onclick / onclick=
 * handlers that funnel into api.get/post/put/del). Attempts are made without
 * discrimination: found elements are clicked, missing ones are marked; items
 * whose tick activation SUCCEEDED are removed automatically (v2.8.0), the
 * rest stay in place for the user to remove (× per slot, or "clear all").
 *
 * Works from either injection world (page or isolated content-script): it is
 * pure shared-DOM code. Element identity survives re-renders via a
 * fingerprint (tag + id + first class + text + the nearest ancestor id —
 * the panel context, v2.9.1), re-resolved on every tick; after a page reload
 * the resolution prefers a candidate from the SAME panel context, so
 * identically-named buttons in different panels can't be confused. Queue
 * contents, window position, lock state and the tick interval persist in
 * localStorage. A header button toggles drag registration off (v2.11.0,
 * "drag on"/"drag off", amber when off) — for when the game's own drags
 * (fleet ship dragging) conflict with the long-press capture; the queue's
 * tick and replay keep running while it is off.
 *
 * Slot labels carry the button's SERVER CALL when it can be discovered. Every
 * game server call funnels through the global `api` client (get/post/put/del
 * -> fetch('/api'+path)), so on drop the script PROBES the button: patch the
 * api methods, click once, record the first request, return a never-resolving
 * promise (the handler's callbacks never run on probe data, nothing reaches
 * the network), restore after 400 ms — the slot is then labelled
 * `METHOD /api/path`. Buttons with an inline onclick attribute exposing an
 * api call are read statically instead (attribute route works even from the
 * isolated content-script world).
 *
 * When there is no capturable call (navigation buttons, dialog-gated actions,
 * or no page-world access at all — Firefox + Violentmonkey under the site's
 * CSP), the slot instead gets a DESCRIPTIVE LABEL built from what the button
 * acts on: the item named by a nearby panel ("Development Station Level 2 ›
 * UPGRADE" — the game puts item names in id/class="*name*" elements beside
 * their action buttons), else the button's page context ("section › panel ›
 * button") from generic DOM heuristics. Both routes work from either
 * injection world. The tooltip is a custom div (#omniq-tip) —
 * never a native title= attribute, which can stick on screen when its anchor
 * is re-rendered away — and shows button + context + the captured call when
 * there is one. Internal reasons for a missing call are never displayed.
 * Dragging has no ghost/tooltip pill: the window highlight is the feedback
 * (an earlier ghost pill could survive the drop and stick on screen).
 *
 * Tick outcomes are DETECTED (v2.8.0), from signals readable in either
 * injection world: Resource Timing entries for the requests the tick made
 * (every game call is fetch('/api'+path); responseStatus 2xx = success,
 * non-2xx/network-error = failure) plus the game's own error boxes
 * (`.new_feedback_container` without the `.ok` class, watched with a
 * MutationObserver). Attribution windows are tiled per click — step i owns
 * [t_i, t_{i+1}) — so the game's background polling (poll.js, ~15 API tasks)
 * cannot easily steal another item's success. After the tick the queue
 * classifies every clicked item ~1.3 s later: success → green flash, then
 * the item is REMOVED from the queue; failure (non-2xx, or an error box with
 * no server call — the action reported a failure itself) → red flash, item
 * stays; no call and no error (navigation, dialog-gated) → amber flash,
 * item stays. Without Resource Timing the tick falls back to the old
 * keep-everything behaviour.
 *
 * Limitations (by design, for now):
 *  - buttons inside same-page iframes are not reachable (no cross-frame drag);
 *  - replay is el.click() — buttons that need a mousedown-first gesture or
 *    confirmation dialog will just open the dialog (attempted, not completed);
 *  - the drop probe runs the handler's synchronous pre-call steps (a confirm
 *    dialog may open); the intercepted call itself never reaches the network;
 *  - the automatic tick interval is user-set (slider, 0–10 min, step 1; 0
 *    pauses it — green border = ticking, yellow = paused); a manual
 *    __omniq.tick() runs once even while paused;
 *  - detection: a background poll call landing inside a 120 ms attribution
 *    window can flip an otherwise-unknown item to "succeeded" (low
 *    probability); a failure silenced by quiet:true is only visible on
 *    browsers with responseStatus (Firefox 129+/Chrome 109+ — older browsers
 *    fall back to the error-box signal);
 *  - without Resource Timing there is no outcome detection (keep-everything).
 * ===================================================================== */
(function omniQueue() {
	'use strict';
	try {
		if (window.__omniqLoaded) { return; }
		window.__omniqLoaded = true;

		var SLOT_COUNT = 10;
		var STAGGER_MS = 120;
		var LONG_PRESS_MS = 450;
		var MOVE_CANCEL_PX = 10;
		var STORE_KEY = 'ad2460-liteUI.omniq.v1';
		/* tick-outcome detection (v2.8.0) */
		var CLASSIFY_DELAY_MS = 1300;  // wait for responses + error boxes to land
		var ERRBOX_WINDOW_MS = 1500;  // error-box attribution window per step
		var LAST_STEP_WIN_MS = 120;   // last step has no next mark: give it one stagger
		var REMOVE_FLASH_MS = 700;    // green flash before a succeeded item is removed
		var FEEDBACK_CAP = 50;        // feedback-log ring buffer size

		/* the window we can script against (mirrors the main section's logic,
		   so the page console can reach __omniq even in page-mode injection) */
		var W = window;
		try {
			if (typeof unsafeWindow !== 'undefined' && unsafeWindow) {
				var uw = unsafeWindow;
				try { if (uw.wrappedJSObject) { uw = uw.wrappedJSObject; } } catch (e) {}
				if (uw) { W = uw; }
			}
		} catch (e) {}

		/* ---------- state ---------- */
		var slots = [];       // {name, label, call, noCall, fp:{tag,id,cls0,text}, el:(live ref, memory only)}
		var locked = false;
		var minimized = false; // collapsed to the top (header) row; the tick keeps running
		var dragOff = false;   // v2.11.0: long-press drag registration disabled (header toggle)
		var winW = 0, winH = 0; // v2.11.1: user-set window size via the resize grip; 0 = CSS auto
		var pos = null;       // {x,y} in css px; null = default CSS position (right side)
		var lastTickAt = 0;
		var lastCounts = { ok: 0, miss: 0, err: 0 };
		var lastOutcomes = null; // {removed, failed, unknown} after the last classified tick
		var lastItems = [];     // [{name, outcome}] per queued item after the last tick
		var ticking = false;
		var tickMin = 1;         // tick interval in minutes (v2.9.0): 0 = paused, 1..10
		var nextTickAt = 0;      // ts of the next tick fire; 0 = paused; the footer counts down to it
		var tickTimer = null;
		var tickRun = null;      // marks/results/items of the tick in flight (detection)
		var feedbackLog = [];   // {t, ok} — .new_feedback_container additions (capped ring)
		var hasTiming = false;  // Resource Timing available -> outcome detection on

		var win = null, slotsHost = null, footHint = null, footLast = null, lockBtn = null, minBtn = null, dragBtn = null, tip = null;
		var tickSlider = null, tickVal = null;

		function loadState() {
			try {
				var raw = localStorage.getItem(STORE_KEY);
				if (!raw) { return; }
				var s = JSON.parse(raw);
				if (s && Array.isArray(s.slots)) {
					// v2.9.3: trust only well-formed saved entries — fp.tag is
					// used as a CSS selector and repPick drives DOM clicks, so
					// anything malformed is dropped (or defused) rather than run.
					slots = s.slots.filter(function (it) {
						if (!it || typeof it !== 'object') { return false; }
						if (!it.fp || typeof it.fp !== 'object' || typeof it.fp.tag !== 'string' || !/^[a-z]+$/i.test(it.fp.tag)) { return false; }
						if (it.repPick != null) {
							// v2.9.2 items stored the item under `ship`; v2.10.0
							// renamed it to `name` — migrate rather than lose them.
							if (typeof it.repPick.ship === 'string' && !it.repPick.name) { it.repPick.name = it.repPick.ship; }
							var okRep = !!(it.repPick.kind && REPICK_PANELS[it.repPick.kind] &&
								typeof it.repPick.name === 'string' && it.repPick.name.length > 0);
							if (!okRep) { it.repPick = null; }
							else if (it.repPick.icon != null && typeof it.repPick.icon !== 'string') { it.repPick.icon = null; }
						}
						if (it.call != null && (typeof it.call !== 'object' || typeof it.call.path !== 'string')) { it.call = null; }
						return true;
					}).slice(0, SLOT_COUNT);
				}
				if (s && typeof s.locked === 'boolean') { locked = s.locked; }
				if (s && typeof s.minimized === 'boolean') { minimized = s.minimized; }
				if (s && typeof s.dragOff === 'boolean') { dragOff = s.dragOff; }
				if (s && typeof s.winW === 'number' && s.winW > 0) { winW = s.winW; }
				if (s && typeof s.winH === 'number' && s.winH > 0) { winH = s.winH; }
				if (s && typeof s.tickMin === 'number' && s.tickMin >= 0 && s.tickMin <= 10) { tickMin = Math.round(s.tickMin); }
				if (s && s.pos && typeof s.pos.x === 'number' && typeof s.pos.y === 'number') { pos = { x: s.pos.x, y: s.pos.y }; }
			} catch (e) { /* corrupted store -> fresh start */ }
		}
		function saveState() {
			try {
				localStorage.setItem(STORE_KEY, JSON.stringify({
					slots: slots.map(function (it) { return { name: it.name, label: it.label || null, context: it.context || null, fp: it.fp, call: it.call || null, noCall: it.noCall || null, repPick: it.repPick || null }; }),
					locked: locked,
					minimized: minimized,
					dragOff: dragOff,
					tickMin: tickMin,
					pos: pos,
					winW: winW,
					winH: winH
				}));
			} catch (e) { /* storage blocked/full */ }
		}

		/* ---------- labels + fingerprints ---------- */
		function normText(t) { return (t || '').replace(/\s+/g, ' ').trim(); }

		function labelFor(el) {
			var t = normText(el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '');
			if (!t) { return ''; }
			return t.length > 28 ? t.slice(0, 27) + '…' : t;
		}

		/* nearest ancestor with an id (within 8 hops) — the button's panel
		   context. Captured into the fingerprint (v2.9.1) so that AFTER A PAGE
		   RELOAD — when the live element reference is gone and resolution falls
		   back to a DOM search — identical buttons in different panels
		   (#devcost vs #rescost vs #faccost …) can be told apart. The old
		   search was first-match-in-DOM over tag+text+first-class, which could
		   click the WRONG button (or miss) when several matched. */
		function ancestorId(el) {
			var n = el.parentElement, d = 0;
			while (n && n !== document.body && n !== document.documentElement && d < 8) {
				if (n.id) { return n.id; }
				n = n.parentElement;
				d++;
			}
			return null;
		}

		function fpFor(el) {
			var cls = (typeof el.className === 'string' ? el.className.trim() : '') || '';
			return {
				tag: el.tagName,
				id: el.id || null,
				cls0: cls ? cls.split(/\s+/)[0] : null,
				aid: ancestorId(el),
				text: normText(el.textContent || '').slice(0, 60) || null
			};
		}

		function looksLike(el, fp, strict) {
			if (fp.text) {
				var t = normText(el.textContent || '').slice(0, 60);
				// v2.9.3: EXACT match — the old prefix match let "SELL" resolve
				// to "SELL ALL". Captures truncated at 60 chars still work:
				// both sides are sliced to 60, so a longer live text that starts
				// with the capture compares equal.
				if (t !== fp.text) { return false; }
			}
			if (strict && fp.cls0) {
				var cls = ' ' + ((typeof el.className === 'string' ? el.className : '') || '') + ' ';
				if (cls.indexOf(' ' + fp.cls0 + ' ') === -1) { return false; }
			}
			return true;
		}

		// v2.9.3: visibility — display:none (on the element or an ancestor)
		// yields no client rects. Used to prefer on-screen candidates within
		// the correct panel; never alone a rejection reason (a closed panel's
		// button still fires when clicked, and must not be "missed").
		function isVisible(el) {
			try {
				if (!el.isConnected) { return false; }
				return el.getClientRects().length > 0;
			} catch (e) { return true; }
		}

		function resolveFp(fp, liveEl) {
			if (liveEl && liveEl.isConnected && looksLike(liveEl, fp, true)) { return liveEl; }
			if (fp.id) {
				try {
					var byId = document.getElementById(fp.id);
					if (byId && looksLike(byId, fp, false)) { return byId; }
				} catch (e) {}
			}
			// v2.9.3: fp.tag must be a plain tag name — stored entries are
			// data, not code; an arbitrary string never reaches querySelectorAll.
			if (typeof fp.tag !== 'string' || !/^[a-z]+$/i.test(fp.tag)) { return null; }
			var cands = [];
			try { cands = document.querySelectorAll(fp.tag.toLowerCase()); } catch (e) {}
			// v2.9.1: prefer a strict match from the SAME panel context (the
			// ancestor id captured at drag time). v2.9.3: when `aid` is present
			// it is REQUIRED — there is no first-match-in-DOM fallback into
			// other panels (a wrong click is an ACTION; a miss only keeps the
			// item). Within the panel, a visible candidate wins; a hidden one
			// (closed panel) still resolves — its handler fires on click.
			if (fp.aid) {
				var hidden = null;
				for (var a = 0; a < cands.length; a++) {
					if (ancestorId(cands[a]) === fp.aid && looksLike(cands[a], fp, true)) {
						if (isVisible(cands[a])) { return cands[a]; }
						if (!hidden) { hidden = cands[a]; }
					}
				}
				return hidden;
			}
			// no panel context (pre-v2.9.1 items): the old generic search
			for (var pass = 0; pass < 2; pass++) {
				for (var i = 0; i < cands.length; i++) {
					if (looksLike(cands[i], fp, pass === 0)) { return cands[i]; }
				}
			}
			return null;
		}

		/* ---------- v2.9.2 / v2.10.0: selection auto re-pick ----------
		 * The game arms these order buttons only when the corresponding item
		 * is clicked (productionItemClick / researchItemClick /
		 * developmentItemClick / facilityItemClick via facilityContainerClick),
		 * and the selection state resets to 0 on every load — after a refresh
		 * the buttons are dead (research/dev/facility pop an error box instead)
		 * and queued items for those panels can never fire. At drag time we
		 * capture WHICH item was selected (the selected-item panel name,
		 * de-suffixed, plus the list icon src); at tick time we re-click that
		 * item's list entry FIRST (the game rebuilds lists on load), which
		 * synchronously re-arms the button — then click the button as usual.
		 * The item-click handlers make NO server calls (verified in the game
		 * source), so tick attribution is unaffected. Pure DOM — safe in the
		 * isolated world. Production shipped in 2.9.2; research/development/
		 * facility were generalized in 2.10.0 (payload field `ship` -> `name`,
		 * migrated on load). */

		var REPICK_PANELS = {
			production:  { nameEl: 'production_selected_ship_stat_shipname',        suffix: /\s+(drone|wing)$/i, list: '#production_list_container .selectionitem' },
			research:    { nameEl: 'research_selected_item_stat_researchname',      suffix: null,                list: '#research_list_container .selectionitem' },
			development: { nameEl: 'development_selected_item_stat_developmentname', suffix: null,               list: '#development_list_container .selectionitem' },
			facility:    { nameEl: 'facility_selected_item_stat_facilityname',      suffix: /\s+Lvl\s+\d+$/i,    list: '#facility_list_container .facility_item' }
		};

		// which order panel (if any) does the dragged node belong to?
		// production: #prodcostbutton[5|10] inside #prodcost (onclick lives on
		// the children); research/dev/facility: onclick lives on the container
		// itself (#rescost / #devcost / #faccost, with .costbutton >
		// .buttontext children).
		function orderPanelKind(el) {
			var n = el, d = 0;
			while (n && n !== document.body && d < 8) {
				if (n.id) {
					if (n.id === 'prodcost' || /^prodcostbutton/.test(n.id)) { return 'production'; }
					if (n.id === 'rescost') { return 'research'; }
					if (n.id === 'devcost') { return 'development'; }
					if (n.id === 'faccost') { return 'facility'; }
				}
				n = n.parentElement;
				d++;
			}
			return null;
		}

		// the item currently shown in the panel's selected-item area,
		// de-suffixed (production appends " drone"/" wing", facility appends
		// " Lvl N"; research/development are bare definitionNames).
		function selectedRepickName(kind) {
			var cfg = REPICK_PANELS[kind];
			if (!cfg) { return null; }
			try {
				var el = document.getElementById(cfg.nameEl);
				var name = normText(el ? el.textContent : '');
				if (!name) { return null; }
				if (cfg.suffix) { name = name.replace(cfg.suffix, ''); }
				return name || null;
			} catch (e) { return null; }
		}

		// find an item's entry in the (rebuilt-on-load) list. Primary: the
		// captured icon src (contains the item id). Fallbacks: alt, then the
		// first line of title — the bare definitionName, unique per item.
		// Production/research/development carry those on their <img>; facility
		// entries carry title/alt on the entry div itself (its bg img has
		// neither), so both sources are checked.
		function findRepickEntry(kind, name, iconSrc) {
			var cfg = REPICK_PANELS[kind];
			if (!cfg) { return null; }
			var items;
			try { items = document.querySelectorAll(cfg.list); }
			catch (e) { items = []; }
			var i, img, v;
			if (iconSrc) {
				for (i = 0; i < items.length; i++) {
					img = items[i].querySelector('img');
					if (img && img.src === iconSrc) { return items[i]; }
				}
			}
			for (var pass = 0; pass < 2; pass++) {
				for (i = 0; i < items.length; i++) {
					img = items[i].querySelector('img');
					v = (img ? img.getAttribute(pass === 0 ? 'alt' : 'title') : null) || items[i].getAttribute(pass === 0 ? 'alt' : 'title');
					if (name && v && normText(v.split('\n')[0]) === name) { return items[i]; }
				}
			}
			return null;
		}

		// capture at drag time: only for the four order-panel families, only
		// when an item is actually selected. Returns null otherwise.
		function captureRepPick(el) {
			var kind = orderPanelKind(el);
			if (!kind) { return null; }
			var name = selectedRepickName(kind);
			if (!name) { return null; }
			var icon = null;
			var entry = findRepickEntry(kind, name, null);
			if (entry) {
				var img = entry.querySelector('img');
				if (img && img.src) { icon = img.src; }
			}
			return { kind: kind, name: name, icon: icon };
		}

		// tick time: re-click the captured item's entry so the game re-arms the
		// order button. Idempotent — safe even when the button is already live.
		// Never throws.
		function repickItem(rp) {
			var kind = (rp && rp.kind) || null;
			var name = (rp && rp.name) || null;
			var entry = null;
			try { entry = findRepickEntry(kind, name, rp && rp.icon); } catch (e) { entry = null; }
			if (!entry) { return { kind: kind, name: name, found: false }; }
			try { entry.click(); return { kind: kind, name: name, found: true }; }
			catch (e) { return { kind: kind, name: name, found: true, err: true }; }
		}

		/* ---------- location context: describe WHERE a button sits ----------
		 * Generic DOM heuristics (work from either injection world — the DOM is
		 * shared): walk up from the button collecting identifying containers
		 * (sections/panels/dialogs by tag, id or class), take the innermost
		 * container's heading (or id words), and prefix the outermost section-
		 * like container's identity. No container -> nearest preceding
		 * heading-like element. Used to build descriptive labels when the
		 * button's server call is not (or cannot be) captured.
		 */
		var HEADING_SEL = 'h1,h2,h3,h4,h5,h6,[class*="title" i],[class*="header" i],[class*="heading" i],[class*="caption" i]';

		function containerIdentity(n) {
			var tag = n.tagName;
			if (tag === 'SECTION' || tag === 'ARTICLE' || tag === 'FIELDSET' || tag === 'DIALOG') { return true; }
			var idc = n.id || '';
			var clsc = (typeof n.className === 'string' ? n.className : '') || '';
			if (/content|section|slide|panel|dialog|popup|modal|shell|overlay|box/i.test(idc)) { return true; }
			if (/content|section|slide|panel|dialog|popup|modal|shell|overlay|box/i.test(clsc)) { return true; }
			return false;
		}

		function containerWords(n) {
			var src = n.id || (typeof n.className === 'string' ? n.className.trim().split(/\s+/)[0] : '') || '';
			var words = src.split(/[_\-\s]+/).filter(function (w) {
				return w && !/^(content|section|slide|panel|dialog|popup|modal|shell|overlay|box|wrapper|container|wrap)$/i.test(w);
			}).join(' ');
			return words ? words.slice(0, 30) : null;
		}

		function headingIn(container, excludeEl) {
			var els;
			try { els = container.querySelectorAll(HEADING_SEL); } catch (e) { return null; }
			for (var i = 0; i < els.length; i++) {
				var e2 = els[i];
				if (excludeEl && (e2 === excludeEl || e2.contains(excludeEl))) { continue; }
				var t = normText(e2.textContent || '');
				if (t && t.length <= 60) { return t.slice(0, 40); }
			}
			return null;
		}

		function headingPreceded(container, el) {
			var els;
			try { els = container.querySelectorAll(HEADING_SEL); } catch (e) { return null; }
			for (var i = 0; i < els.length; i++) {
				var e2 = els[i];
				if (e2 === el || e2.contains(el)) { continue; }
				if (el.compareDocumentPosition(e2) & Node.DOCUMENT_POSITION_PRECEDING) {
					var t = normText(e2.textContent || '');
					if (t && t.length <= 60) { return t.slice(0, 40); }
				}
			}
			return null;
		}

		function nearestPrecedingHeading(el) {
			var n = el.parentElement, depth = 0;
			while (n && n !== document.body && n !== document.documentElement && depth < 6) {
				var t = headingPreceded(n, el);
				if (t) { return t; }
				n = n.parentElement;
				depth++;
			}
			return null;
		}

		function describeLocation(el) {
			var chain = []; // identifying containers, innermost first
			var n = el.parentElement;
			var depth = 0;
			while (n && n !== document.body && n !== document.documentElement && depth < 14) {
				if (inOmniq(n)) { break; }
				if (containerIdentity(n)) { chain.push(n); }
				n = n.parentElement;
				depth++;
			}
			if (!chain.length) {
				return nearestPrecedingHeading(el);
			}
			var parts = [];
			var inner = chain[0];
			var ht = headingIn(inner, el) || containerWords(inner);
			if (ht) { parts.push(ht); }
			if (chain.length > 1) {
				var outer = chain[chain.length - 1];
				var ot = null;
				if (outer.id && /content|section|slide/i.test(outer.id)) { ot = containerWords(outer); }
				if (!ot) { ot = headingIn(outer, el); }
				if (!ot) { ot = containerWords(outer); }
				if (ot && parts.indexOf(ot) === -1) { parts.unshift(ot); }
			}
			return parts.length ? parts.join(' › ') : null;
		}

		/* ---------- item context: WHAT the button acts on ----------
		 * The game's action buttons are terse ("UPGRADE", "N/A", "ORDER"); the
		 * item they act on is named by a nearby panel element — e.g.
		 * "Development Station Level 2" (#facility_selected_item_stat_facility-
		 * name) sits beside the development/research cost buttons (#devcost /
		 * #rescost). Generic rule: the closest VISIBLE element whose id/class
		 * contains "name", within ~12 DOM hops, with meaningful text (not the
		 * button itself, its ancestors/descendants, "N/A"-style placeholders,
		 * or the button's own label) wins. Used before the generic location
		 * description so labels read "Development Station Level 2 › UPGRADE".
		 */
		var ITEM_NAME_SEL = '[id*="name" i],[class*="name" i]';
		var MEANINGLESS_TEXT = /^(n\/a|na|completed|done|—|--?|\d+|…)$/i;

		function domDistance(a, b) {
			var ca = [], cb = [], x;
			x = a; while (x && x !== document.body) { ca.unshift(x); x = x.parentElement; }
			x = b; while (x && x !== document.body) { cb.unshift(x); x = x.parentElement; }
			var k = 0;
			while (k < ca.length && k < cb.length && ca[k] === cb[k]) { k++; }
			return (ca.length - k) + (cb.length - k);
		}

		function itemNameNear(el) {
			var label = normText(el.textContent || '');
			var best = null, bestDist = 13; // strictly closer than the cap
			var n = el.parentElement, depth = 0;
			while (n && n !== document.body && n !== document.documentElement && depth < 12) {
				var cands;
				try { cands = n.querySelectorAll(ITEM_NAME_SEL); } catch (e) { cands = []; }
				for (var i = 0; i < cands.length; i++) {
					var c = cands[i];
					if (c === el || el.contains(c) || c.contains(el)) { continue; }
					if (inOmniq(c)) { continue; }
					if (!(c.offsetWidth || c.offsetHeight || c.getClientRects().length)) { continue; } // hidden panel
					var t = normText(c.textContent || '');
					if (t.length < 3 || t.length > 60) { continue; }
					if (MEANINGLESS_TEXT.test(t)) { continue; }
					if (label && t.toLowerCase() === label.toLowerCase()) { continue; }
					var d = domDistance(el, c);
					if (d < bestDist) { bestDist = d; best = t; }
				}
				n = n.parentElement;
				depth++;
			}
			return best;
		}

		function buildDropLabel(label, context) {
			if (context && label) {
				var combined = context + ' › ' + label;
				return combined.length > 44 ? combined.slice(0, 43) + '…' : combined;
			}
			if (context) { return context; }
			if (label) { return label; }
			return '(unnamed button)';
		}

		/* ---------- styles (no animations — the nuke would zero them anyway) ----------
		 * v2.11.1: the whole window is scaled to ~70% of its 2.11.0 footprint
		 * (width 312 -> 224px, body font 12 -> 10px, paddings/fonts trimmed)
		 * and is RESIZABLE via the native CSS `resize: both` corner grip —
		 * the user's size persists (ResizeObserver + localStorage, see init).
		 * The title truncates with an ellipsis instead of overflowing when the
		 * window is narrow. */
		var CSS = [
			'#omniq-win { position: fixed; z-index: 2147483000; right: 14px; top: 90px; width: 224px;',
			'  background: rgba(8,12,16,0.93); border: 1px solid #2c3e50; border-radius: 6px;',
			'  color: #c8d4dc; font: 10px/1.4 system-ui, "Segoe UI", sans-serif;',
			'  box-shadow: 0 4px 18px rgba(0,0,0,0.45);',
			'  resize: both; overflow: auto; min-width: 176px; min-height: 112px; }',
			'#omniq-win.omniq-dragging-win { opacity: 0.92; }',
			/* tick-state border (v2.9.0): green = automatic tick armed,
			   yellow = paused (slider at 0). Placed before the droptarget/
			   over/full rules so transient drag states still win. */
			'#omniq-win.omniq-ticking { border-color: #4d8659; }',
			'#omniq-win.omniq-paused { border-color: #a3863e; }',
			'#omniq-head { display: flex; align-items: center; gap: 3px; padding: 3px 5px;',
			'  cursor: grab; border-bottom: 1px solid #22303c; user-select: none; -webkit-user-select: none; }',
			'#omniq-win.omniq-locked #omniq-head { cursor: default; }',
			'#omniq-win.omniq-min #omniq-slots, #omniq-win.omniq-min #omniq-foot, #omniq-win.omniq-min #omniq-tickrow { display: none; }',
			/* minimized collapses to the header row regardless of a saved
			   (resize-grip) height; the inline height returns on restore.
			   resize:none while minimized — at header-row height the corner
			   grip would sit exactly on the header's rightmost button and
			   intercept its clicks. */
			'#omniq-win.omniq-min { min-height: 0; height: auto !important; resize: none; }',
			'#omniq-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;',
			'  font-weight: 600; font-size: 10px; letter-spacing: 0.06em; color: #8fb8d0; }',
			'#omniq-head button { background: #16222c; color: #9fb4c2; border: 1px solid #2c3e50; border-radius: 3px;',
			'  font-size: 9px; padding: 1px 5px; cursor: pointer; font-family: inherit; white-space: nowrap; }',
			'#omniq-head button:hover { background: #1d2f3d; color: #dce8f0; }',
			/* v2.11.0: drag-registration toggle — amber when OFF (registration
			   disabled), so the state is legible at a glance. */
			'#omniq-head button.omniq-dragoff { color: #a3863e; border-color: #57492c; }',
			'#omniq-head button.omniq-dragoff:hover { background: #2c2718; color: #c9ae62; }',
			'#omniq-slots { padding: 3px; display: flex; flex-direction: column; gap: 2px; }',
			'.omniq-slot { display: flex; align-items: center; gap: 5px; min-height: 15px; padding: 1px 5px;',
			'  border-radius: 3px; background: rgba(255,255,255,0.02); border: 1px solid transparent; }',
			'.omniq-slot.filled { background: rgba(70,110,140,0.12); border-color: #24384a; }',
			'.omniq-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
			'.omniq-slot:not(.filled) .omniq-name { color: #41525f; }',
			'.omniq-x { flex: none; background: none; border: none; color: #7a93a5; font-size: 11px; line-height: 1;',
			'  cursor: pointer; padding: 0 2px; font-family: inherit; }',
			'.omniq-x:hover { color: #e08080; }',
			'.omniq-slot.omniq-ok { border-color: #3f7a4f; background: rgba(60,140,80,0.18); }',
			'.omniq-slot.omniq-miss { border-color: #7a5f3f; background: rgba(140,100,50,0.15); }',
			'.omniq-slot.omniq-err { border-color: #7a3f3f; background: rgba(140,50,50,0.15); }',
			'#omniq-foot { display: flex; justify-content: space-between; gap: 5px; padding: 3px 6px;',
			'  border-top: 1px solid #22303c; color: #5a7386; font-size: 9px; }',
			/* the hint truncates instead of wrapping — the footer stays one line */
			'#omniq-hint { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
			'#omniq-last { flex: none; }',
			/* tick-interval slider row (v2.9.0), at the very bottom */
			'#omniq-tickrow { display: flex; align-items: center; gap: 5px; padding: 3px 6px;',
			'  border-top: 1px solid #22303c; color: #5a7386; font-size: 9px; color-scheme: dark; }',
			'#omniq-tickrow #omniq-tickslider { flex: 1; min-width: 0; height: 12px; cursor: pointer;',
			'  accent-color: #4f86ad; }',
			'#omniq-win.omniq-ticking #omniq-tickslider { accent-color: #4d8659; }',
			'#omniq-win.omniq-paused #omniq-tickslider { accent-color: #a3863e; }',
			'#omniq-tickrow #omniq-tickval { flex: none; width: 26px; text-align: right; color: #8fb8d0; }',
			'#omniq-win.omniq-droptarget { border-color: #4f86ad; }',
			'#omniq-win.omniq-over { border-color: #6fae6f; box-shadow: 0 0 0 2px rgba(111,174,111,0.4), 0 4px 18px rgba(0,0,0,0.45); }',
			'#omniq-win.omniq-full { border-color: #ae6f6f; }',
			'#omniq-tip { position: fixed; z-index: 2147483002; display: none; pointer-events: none;',
			'  max-width: 240px; background: #101c26; color: #c8dce8; border: 1px solid #3a5568;',
			'  border-radius: 4px; padding: 3px 7px; font: 10px/1.4 system-ui, sans-serif;',
			'  box-shadow: 0 2px 10px rgba(0,0,0,0.5); }',
			'html.omniq-selectoff, html.omniq-selectoff * { user-select: none !important; -webkit-user-select: none !important; }'
		].join('\n');

		/* ---------- rendering ----------
		 * Slot tooltips are OUR OWN div (#omniq-tip), never native title=
		 * attributes: renderSlots() rebuilds every row, and a native tooltip
		 * whose anchor element is destroyed mid-show sticks on screen until
		 * page refresh (Firefox). A div we own is hidden on every render and
		 * on mouseleave, so it can never stick.
		 */
		var tipSuppressUntil = 0; // after a drop, keep the tooltip away until the probe render settles
		function showTip(text, rect) {
			if (!tip || !text || !rect) { return; }
			// never during an active drag, and not in the 700 ms after a drop —
			// the item is added, the tooltip stays away
			if (drag || Date.now() < tipSuppressUntil) { return; }
			tip.textContent = text;
			tip.style.display = 'block';
			var tw = tip.offsetWidth, th = tip.offsetHeight;
			var vw = window.innerWidth || 1200, vh = window.innerHeight || 800;
			var x = Math.max(4, Math.min(vw - tw - 4, rect.left));
			var y = rect.top - th - 6;
			if (y < 4) { y = Math.min(vh - th - 4, rect.bottom + 6); }
			tip.style.left = x + 'px';
			tip.style.top = y + 'px';
		}
		function hideTip() {
			if (tip) { tip.style.display = 'none'; }
		}

		function renderSlots() {
			if (!slotsHost) { return; }
			hideTip(); // rows are about to be rebuilt — drop any visible tooltip
			slotsHost.textContent = '';
			for (var i = 0; i < SLOT_COUNT; i++) {
				var row = document.createElement('div');
				row.className = 'omniq-slot' + (slots[i] ? ' filled' : '');
				row.setAttribute('data-idx', String(i));
				var name = document.createElement('span');
				name.className = 'omniq-name';
				name.textContent = slots[i] ? slots[i].name : '—';
				row.appendChild(name);
				if (slots[i]) {
					var it = slots[i];
					var x = document.createElement('button');
					x.type = 'button';
					x.className = 'omniq-x';
					x.textContent = '×';
					(function (item, rowEl, xEl) {
						rowEl.addEventListener('mousemove', function (ev) {
							if (xEl.contains(ev.target) || ev.target === xEl) { showTip('Remove from queue', xEl.getBoundingClientRect()); }
							else { showTip(slotTooltip(item), rowEl.getBoundingClientRect()); }
						});
						rowEl.addEventListener('mouseleave', hideTip);
					})(it, row, x);
					(function (idx) {
						x.addEventListener('click', function (ev) { ev.stopPropagation(); removeAt(idx); });
					})(i);
					row.appendChild(x);
				}
				slotsHost.appendChild(row);
			}
		}

		function updateFoot() {
			if (!footHint) { return; }
			// compact one-line hint (v2.11.1): the footer truncates, never wraps
			var tick = tickMin > 0 ? 'tick ' + tickMin + 'm' : 'tick paused';
			footHint.textContent = dragOff
				? 'drag off · ' + tick
				: 'hold ≈½s → drag · ' + tick;
		}

		/* ---------- tick interval (v2.9.0) ----------
		 * User-set with the slider at the window bottom: 0–10 minutes, step
		 * 1. 0 pauses the automatic tick entirely (no timer, footer shows
		 * "paused", window border yellow); >0 re-arms it (border green) and
		 * the countdown adapts to the new interval immediately. The interval
		 * persists in localStorage. A manual __omniq.tick() runs once even
		 * while paused, without resuming the automatic tick. */
		function tickIntervalMs() { return tickMin > 0 ? tickMin * 60000 : 0; }

		function updateTickVal() {
			if (tickVal) { tickVal.textContent = tickMin > 0 ? tickMin + 'm' : 'off'; }
		}

		function updateTickState() {
			if (!win) { return; }
			var paused = tickMin <= 0;
			win.classList.toggle('omniq-paused', paused);
			win.classList.toggle('omniq-ticking', !paused);
		}

		function rescheduleTick() {
			var interval = tickIntervalMs();
			if (tickTimer) { clearTimeout(tickTimer); tickTimer = null; }
			if (interval > 0) {
				nextTickAt = Date.now() + interval;
				tickTimer = setTimeout(function () { tickAll(false); }, interval);
			} else {
				nextTickAt = 0; // paused
			}
			updateTickState();
			tickClock();
		}

		function onTickSlider() {
			var v = parseInt(tickSlider.value, 10);
			tickMin = (v >= 0 && v <= 10) ? v : 1;
			updateTickVal();
			rescheduleTick();
			updateFoot();
			saveState();
		}

		function tickClock() {
			if (!footLast) { return; }
			var title = lastTickAt
				? ('last tick ' + new Date(lastTickAt).toTimeString().slice(0, 8) + ' · ' + lastCounts.ok + '✓ ' + lastCounts.miss + '✗ ' + lastCounts.err + '!')
				: 'no tick yet';
			if (!nextTickAt) {
				footLast.textContent = 'paused';
				footLast.title = title + ' · tick paused — set the interval above 0 to resume';
				return;
			}
			var rem = Math.max(0, Math.ceil((nextTickAt - Date.now()) / 1000));
			if (rem >= 100) {
				var m = Math.floor(rem / 60), s = rem % 60;
				footLast.textContent = 'tick in ' + (s ? m + 'm ' + s + 's' : m + 'm');
			} else {
				footLast.textContent = 'tick in ' + rem + 's';
			}
			footLast.title = title;
		}

		function flashFoot(msg, ms) {
			if (!footHint) { return; }
			footHint.textContent = msg;
			if (footHint._t) { clearTimeout(footHint._t); }
			footHint._t = setTimeout(function () { updateFoot(); }, ms || 2500);
		}

		function flashWin(cls, ms) {
			if (!win) { return; }
			win.classList.add(cls);
			setTimeout(function () { win.classList.remove(cls); }, ms || 900);
		}

		function updateLockBtn() {
			if (!lockBtn) { return; }
			lockBtn.textContent = locked ? 'locked' : 'unlocked';
			lockBtn.title = locked ? 'Window position locked — click to unlock' : 'Window unlocked — click to lock the position';
			if (win) { win.classList.toggle('omniq-locked', locked); }
		}

		function updateMinBtn() {
			if (!minBtn) { return; }
			minBtn.textContent = minimized ? '▢' : '–';
			minBtn.title = minimized ? 'Restore the queue window' : 'Minimize — collapse the queue to the top row';
			if (win) { win.classList.toggle('omniq-min', minimized); }
		}

		function applyPos() {
			if (!win || !pos) { return; }
			var x = Math.max(4, Math.min((window.innerWidth || 1200) - 80, pos.x));
			var y = Math.max(4, Math.min((window.innerHeight || 800) - 60, pos.y));
			win.style.left = x + 'px';
			win.style.top = y + 'px';
			win.style.right = 'auto';
			pos = { x: x, y: y };
		}

		/* v2.11.1: re-apply a user-set size (resize grip) saved in localStorage;
		   0/absent = the CSS auto size. */
		function applySize() {
			if (!win) { return; }
			if (winW > 0) { win.style.width = winW + 'px'; }
			if (winH > 0) { win.style.height = winH + 'px'; }
		}

		function buildUI() {
			var head = document.head || document.documentElement;
			if (!document.getElementById('omniq-style')) {
				var st = document.createElement('style');
				st.id = 'omniq-style';
				st.textContent = CSS;
				head.appendChild(st);
			}
			if (win && win.isConnected) { return; }
			win = document.createElement('div');
			win.id = 'omniq-win';

			var hd = document.createElement('div');
			hd.id = 'omniq-head';
			var title = document.createElement('span');
			title.id = 'omniq-title';
			title.textContent = 'QUEUE'; // compact (v2.11.1); full brand in the hover attribute
			title.title = 'OMNI-QUEUE';
			hd.appendChild(title);
			var clearBtn = document.createElement('button');
			clearBtn.id = 'omniq-clear';
			clearBtn.type = 'button';
			clearBtn.textContent = 'clear'; // was "clear all" — compacted in v2.11.1
			clearBtn.title = 'Remove all queued items';
			lockBtn = document.createElement('button');
			lockBtn.id = 'omniq-lock';
			lockBtn.type = 'button';
			minBtn = document.createElement('button');
			minBtn.id = 'omniq-min';
			minBtn.type = 'button';
			// v2.11.0: drag-registration toggle — first button in the header
			dragBtn = document.createElement('button');
			dragBtn.id = 'omniq-drag';
			dragBtn.type = 'button';
			hd.appendChild(dragBtn);
			hd.appendChild(clearBtn);
			hd.appendChild(lockBtn);
			hd.appendChild(minBtn);

			slotsHost = document.createElement('div');
			slotsHost.id = 'omniq-slots';

			var ft = document.createElement('div');
			ft.id = 'omniq-foot';
			footHint = document.createElement('span');
			footHint.id = 'omniq-hint';
			footLast = document.createElement('span');
			footLast.id = 'omniq-last';
			ft.appendChild(footHint);
			ft.appendChild(footLast);

			// tick-interval slider row (v2.9.0) — at the very bottom
			var tickRow = document.createElement('div');
			tickRow.id = 'omniq-tickrow';
			var tickLabel = document.createElement('span');
			tickLabel.id = 'omniq-ticklabel';
			tickLabel.textContent = 'tick every';
			tickSlider = document.createElement('input');
			tickSlider.type = 'range';
			tickSlider.id = 'omniq-tickslider';
			tickSlider.min = '0';
			tickSlider.max = '10';
			tickSlider.step = '1';
			tickSlider.value = String(tickMin);
			tickSlider.title = 'Tick interval — 0 pauses the queue';
			tickVal = document.createElement('span');
			tickVal.id = 'omniq-tickval';
			tickRow.appendChild(tickLabel);
			tickRow.appendChild(tickSlider);
			tickRow.appendChild(tickVal);
			tickSlider.addEventListener('input', onTickSlider);
			updateTickVal();

			win.appendChild(hd);
			win.appendChild(slotsHost);
			win.appendChild(ft);
			win.appendChild(tickRow);
			(document.body || head).appendChild(win);

			if (!tip) {
				tip = document.createElement('div');
				tip.id = 'omniq-tip';
				(document.body || head).appendChild(tip);
			}

			hd.addEventListener('pointerdown', onHeadDown);
			dragBtn.addEventListener('click', function (ev) { ev.stopPropagation(); toggleDrag(); });
			clearBtn.addEventListener('click', function (ev) { ev.stopPropagation(); clearAll(); });
			lockBtn.addEventListener('click', function (ev) { ev.stopPropagation(); toggleLock(); });
			minBtn.addEventListener('click', function (ev) { ev.stopPropagation(); toggleMinimize(); });
		}

		/* ---------- queue mutations ---------- */
		function removeAt(i) {
			if (i < 0 || i >= slots.length) { return; }
			slots.splice(i, 1);
			renderSlots();
			saveState();
		}
		/* removal by REFERENCE — used by tick-outcome detection, which holds
		   the item objects from tick time. Returns false if the item already
		   left the queue (user removed it, or it was re-added elsewhere). */
		function removeItemRef(item) {
			var i = slots.indexOf(item);
			if (i === -1) { return false; }
			slots.splice(i, 1);
			renderSlots();
			saveState();
			return true;
		}
		function clearAll() {
			if (!slots.length) { return; }
			slots = [];
			renderSlots();
			saveState();
			updateFoot();
			flashFoot('queue cleared', 1800);
		}
		function toggleLock() {
			locked = !locked;
			updateLockBtn();
			saveState();
			flashFoot(locked ? 'window locked' : 'window unlocked', 1500);
		}
		function toggleMinimize() {
			minimized = !minimized;
			updateMinBtn();
			saveState();
		}
		/* v2.11.0: drag-registration toggle. The queue's long-press capture is a
		   document-level pointerdown listener: it can interfere with the game's
		   OWN drags (e.g. dragging ships in the fleet interface — the capture
		   adds omniq-selectoff, preventDefaults the moves and suppresses the
		   trailing click). This button turns the registration off entirely:
		   onDown stops arming, any press/drag in flight is cancelled, and the
		   native dragstart/selectstart/click handlers go inert (they only act
		   on press/drag). The queue itself (tick, replay, persistence) keeps
		   running. State persists in localStorage. */
		function toggleDrag() {
			dragOff = !dragOff;
			if (dragOff) { onCancel(); }
			updateDragBtn();
			updateFoot();
			saveState();
			flashFoot(dragOff ? 'drag registration off' : 'drag registration on', 2200);
		}
		function updateDragBtn() {
			if (!dragBtn) { return; }
			dragBtn.textContent = dragOff ? 'drag off' : 'drag on';
			dragBtn.title = dragOff
				? 'Queue drag registration is OFF — long-press drags are left to the game (fleet ship dragging unaffected). Click to turn it back on.'
				: 'Queue drag registration is ON — hold a button ≈½s and drag it onto the window to queue it. Click to turn it off (e.g. while using the fleet interface).';
			dragBtn.classList.toggle('omniq-dragoff', dragOff);
		}
		function addItem(el, fp, name) {
			if (slots.length >= SLOT_COUNT) {
				flashFoot('queue full (' + SLOT_COUNT + '/' + SLOT_COUNT + ')');
				flashWin('omniq-full');
				return;
			}
			// FIFO: always append to the next free slot, wherever it was dropped.
			// The provisional label is descriptive: the item the button acts on
			// ("Development Station Level 2 › UPGRADE") when a name panel is
			// near, else the button's location context, else the button text;
			// a captured server call replaces it when the probe finds one.
			var context = itemNameNear(el) || describeLocation(el);
			var item = {
				name: buildDropLabel(name, context),
				label: name || '(unnamed button)',
				context: context || null,
				fp: fp,
				el: el,
				repPick: captureRepPick(el) // v2.9.2: production ORDER -> remember the ship
			};
			slots.push(item);
			renderSlots();
			saveState();
			// the item is added: no tooltip may linger from the drop (the probe's
			// re-render ~400 ms later would otherwise pop one up under a stationary
			// cursor). Suppressed briefly; normal hovering works again after.
			hideTip();
			tipSuppressUntil = Date.now() + 700;
			flashFoot('queued: ' + item.name, 1800);
			enrichItem(item, el); // async: fill in the server-call detail when discoverable
		}

		/* ---------- server-call detail (what the button actually does) ----------
		 * 1. PROBE (needs page-world access — W.api visible): patch the api
		 *    methods, click the button once, record the first call, return a
		 *    NEVER-resolving promise so the handler's .then/.catch never run on
		 *    probe data and nothing reaches the network; restore after 400 ms.
		 * 2. ATTRIBUTE fallback (both worlds): an inline onclick="...api.x('..
		 *    '..." attribute is plain DOM data, readable even from the isolated
		 *    content-script world.
		 * Neither works -> the slot keeps its descriptive location label. The
		 * reason is kept internally (item.noCall) but NEVER displayed — no
		 * warning strings on labels or tooltips.
		 */
		var VERBS = { get: 'GET', post: 'POST', put: 'PUT', del: 'DELETE' };

		function pageApi() {
			try {
				var a = W.api;
				if (a && typeof a.get === 'function' && typeof a.post === 'function' &&
					typeof a.put === 'function' && typeof a.del === 'function') { return a; }
			} catch (e) {}
			return null;
		}

		function wirePath(p) { return /^\/api\//.test(p) ? p : '/api' + p; }

		function attrCallInfo(el) {
			var src = null;
			try { src = el.getAttribute && el.getAttribute('onclick'); } catch (e) {}
			if (!src) { return null; }
			var m = /api\.(get|post|put|del)\s*\(\s*['"`]([^'"`]+)['"`]/.exec(src);
			if (!m) { return null; }
			return { method: VERBS[m[1]], path: m[2], body: null, via: 'attr' };
		}

		function probeCall(el, apiObj, done) {
			var captured = null;
			var originals = {};
			Object.keys(VERBS).forEach(function (k) {
				if (typeof apiObj[k] === 'function') {
					originals[k] = apiObj[k];
					apiObj[k] = function (a, b) {
						if (!captured) {
							captured = {
								method: VERBS[k],
								path: String(a == null ? '' : a),
								// v2.9.3: the request BODY is never captured or
								// stored — it landed in localStorage in plain text
								// (and labels only need method + path).
								body: null,
								via: 'probe'
							};
						}
						// never resolves -> the handler's callbacks never run on probe data
						return new Promise(function () {});
					};
				}
			});
			probing = true;
			var settled = false;
			function finish() {
				if (settled) { return; }
				settled = true;
				Object.keys(originals).forEach(function (k) {
					try { apiObj[k] = originals[k]; } catch (e) {}
				});
				probing = false;
				done(captured);
			}
			try { el.click(); } catch (e) { /* handler threw — still restore */ }
			setTimeout(finish, 400);
		}

		function setCallDetail(item, info) {
			item.call = info;
			item.noCall = null;
			item.name = info.method + ' ' + wirePath(info.path);
			if (slots.indexOf(item) !== -1) { renderSlots(); saveState(); }
		}

		function setNoCallDetail(item, reason) {
			item.call = null;
			item.noCall = reason;
			if (slots.indexOf(item) !== -1) { renderSlots(); saveState(); }
		}

		function enrichItem(item, el) {
			var attrInfo = attrCallInfo(el);
			var apiObj = pageApi();
			if (!apiObj) {
				// isolated content-script world: the game's api client is not reachable
				if (attrInfo) { setCallDetail(item, attrInfo); }
				else { setNoCallDetail(item, 'no page-world access — call detail unavailable here'); }
				return;
			}
			if (probing) {
				if (attrInfo) { setCallDetail(item, attrInfo); }
				else { setNoCallDetail(item, 'probe skipped — another probe is running'); }
				return;
			}
			probeCall(el, apiObj, function (captured) {
				if (captured) { setCallDetail(item, captured); }
				else if (attrInfo) { setCallDetail(item, attrInfo); }
				else { setNoCallDetail(item, 'no server call captured (navigation-only or dialog-gated)'); }
			});
		}

		/* The tooltip shows ONLY what is known and useful: the button, its
		 * location, and the captured server call when there is one. Internal
		 * "why no call was found" reasons (noCall) are never part of any
		 * label or tooltip — the user asked for no warnings on display. */
		function slotTooltip(it) {
			var t = 'button: ' + (it.label || it.name);
			if (it.context) { t += ' · ' + it.context; }
			if (it.call) {
				t += ' · ' + it.call.method + ' ' + wirePath(it.call.path) + ' · via ' + it.call.via;
			}
			return t;
		}

		/* ---------- window dragging (header) ---------- */
		function onHeadDown(ev) {
			if (ev.target && ev.target.closest && ev.target.closest('button')) { return; }
			if (locked) { flashFoot('window locked — click "locked" to move it', 1800); return; }
			if (ev.pointerType === 'mouse' && ev.button !== 0) { return; }
			ev.preventDefault();
			var r = win.getBoundingClientRect();
			var ox = ev.clientX - r.left;
			var oy = ev.clientY - r.top;
			win.classList.add('omniq-dragging-win');
			function mv(e2) {
				var x = Math.max(4, Math.min((window.innerWidth || 1200) - 60, e2.clientX - ox));
				var y = Math.max(4, Math.min((window.innerHeight || 800) - 40, e2.clientY - oy));
				win.style.left = x + 'px';
				win.style.top = y + 'px';
				win.style.right = 'auto';
			}
			function up() {
				window.removeEventListener('pointermove', mv, true);
				window.removeEventListener('pointerup', up, true);
				window.removeEventListener('pointercancel', up, true);
				win.classList.remove('omniq-dragging-win');
				var r2 = win.getBoundingClientRect();
				pos = { x: r2.left, y: r2.top };
				saveState();
			}
			window.addEventListener('pointermove', mv, true);
			window.addEventListener('pointerup', up, true);
			window.addEventListener('pointercancel', up, true);
		}

		/* ---------- long-press drag: any interface button -> queue ---------- */
		var press = null;    // {startX,startY,lastX,lastY,el,timer}
		var drag = null;     // {el,fp,name,prevTitle,hadTitle}
		var dragOver = false;
		var justDragged = 0;
		var probing = false;   // a drop-time server-call probe is running

		function inOmniq(node) {
			try { return !!(node && node.closest && node.closest('[id^="omniq-"]')); } catch (e) { return false; }
		}

		function interactiveAncestor(node) {
			var n = node, d = 0;
			while (n && n !== document.body && n !== document.documentElement && d < 8) {
				if (inOmniq(n)) { return null; }
				var tag = n.tagName;
				if (tag === 'BUTTON' || tag === 'A' ||
					(n.getAttribute && (n.getAttribute('role') === 'button' || n.hasAttribute('onclick')))) {
					return n;
				}
				n = n.parentElement;
				d++;
			}
			// fallback: cursor:pointer, shallower depth so we never grab big containers
			n = node; d = 0;
			while (n && n !== document.body && d < 5) {
				if (inOmniq(n)) { return null; }
				var cp = false;
				try { cp = getComputedStyle(n).cursor === 'pointer'; } catch (e) {}
				if (cp) { return n; }
				n = n.parentElement;
				d++;
			}
			return null;
		}

		function onDown(ev) {
			if (dragOff) { return; } // v2.11.0: registration disabled — the pointer belongs to the game
			if (drag || press) { return; }
			if (ev.pointerType === 'mouse' && ev.button !== 0) { return; }
			var el = interactiveAncestor(ev.target);
			if (!el) { return; }
			press = { startX: ev.clientX, startY: ev.clientY, lastX: ev.clientX, lastY: ev.clientY, el: el, timer: null };
			press.timer = setTimeout(function () {
				if (press) { startDrag(press.el, press.lastX, press.lastY); }
			}, LONG_PRESS_MS);
		}

		function onMove(ev) {
			if (press && !drag) {
				press.lastX = ev.clientX;
				press.lastY = ev.clientY;
				var dx = ev.clientX - press.startX;
				var dy = ev.clientY - press.startY;
				if (dx * dx + dy * dy > MOVE_CANCEL_PX * MOVE_CANCEL_PX) {
					clearTimeout(press.timer);
					press = null; // moved before the long-press fired -> normal interaction
				}
				return;
			}
			if (!drag) { return; }
			ev.preventDefault();
			var over = isOverWindow(ev.clientX, ev.clientY);
			if (over !== dragOver) {
				dragOver = over;
				if (win) { win.classList.toggle('omniq-over', over); }
			}
		}

		function endDragVisuals() {
			// pure class cleanup — no ghost element exists anymore (2.7.0), so
			// this can no longer depend on the `drag` global (which onUp nulls
			// before calling this — that ordering once stranded the ghost pill).
			if (win) { win.classList.remove('omniq-over'); win.classList.remove('omniq-droptarget'); }
			document.documentElement.classList.remove('omniq-selectoff');
			dragOver = false;
		}

		function onUp(ev) {
			if (press) { clearTimeout(press.timer); press = null; }
			if (!drag) { return; }
			var dropped = isOverWindow(ev.clientX, ev.clientY);
			var d = drag;
			drag = null;
			endDragVisuals();
			justDragged = Date.now();
			if (dropped) {
				addItem(d.el, d.fp, d.name);
				// the drop probe runs ~400 ms; restore the title after it settles
				setTimeout(function () { restoreDragTitle(d); }, 700);
			} else {
				restoreDragTitle(d);
			}
		}

		function onCancel() {
			if (press) { clearTimeout(press.timer); press = null; }
			if (drag) { var d = drag; drag = null; endDragVisuals(); restoreDragTitle(d); }
		}

		function startDrag(el, x, y) {
			var name = labelFor(el);
			var fp = fpFor(el);
			// no drag ghost/tooltip: the window highlight (droptarget/over) is
			// the feedback. (An earlier version's ghost pill could survive the
			// drop and stick on screen — removed entirely in 2.7.0; clean up any
			// orphan left by an older version in this page load.)
			var orphan = document.getElementById('omniq-ghost');
			if (orphan && orphan.parentNode) { orphan.parentNode.removeChild(orphan); }
			press = null;
			// blank the source button's NATIVE title tooltip for the duration of
			// drag+probe: the probe's click can re-render (and destroy) the
			// button, and a native tooltip whose anchor disappears sticks on
			// screen until page refresh. Restored once the probe settles.
			var prevTitle = null, hadTitle = false;
			try {
				prevTitle = el.getAttribute('title');
				if (prevTitle !== null) { hadTitle = true; el.removeAttribute('title'); }
			} catch (e) {}
			drag = { el: el, fp: fp, name: name, prevTitle: prevTitle, hadTitle: hadTitle };
			if (win) { win.classList.add('omniq-droptarget'); }
			document.documentElement.classList.add('omniq-selectoff');
		}

		function restoreDragTitle(d) {
			if (!d || !d.hadTitle) { return; }
			try { d.el.setAttribute('title', d.prevTitle); } catch (e) {}
		}

		function isOverWindow(x, y) {
			if (!win) { return false; }
			var r = win.getBoundingClientRect();
			return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
		}

		/* ---------- tick-outcome detection (v2.8.0) ----------
		 * Did each clicked button actually DO something? Two signals are
		 * readable from any injection world (unlike the page's api client):
		 *
		 *  1. RESOURCE TIMING — every game server call is fetch('/api'+path),
		 *     so each one lands in performance.getEntriesByType('resource')
		 *     with its startTime (request initiation) and — on Firefox 129+/
		 *     Chrome 109+ — responseStatus. 2xx = the server accepted it;
		 *     non-2xx or 0 (network error) = it failed.
		 *  2. ERROR BOXES — the game reports failures with systemFeedback(),
		 *     which appends a `.new_feedback_container` (WITH the `.ok` class
		 *     only for successes). A MutationObserver logs every addition; an
		 *     error box with NO server call in the step's window means the
		 *     action reported a failure itself (e.g. a client-side check).
		 *
		 * Attribution: each tick step owns [t_i, t_{i+1}) — the marks are
		 * taken right before each el.click(), so the handler's synchronous
		 * fetch falls inside its own step's window; the last step gets one
		 * stagger. Tiling keeps poll.js's background calls out of the windows
		 * almost always (residual risk: one landing inside a 120 ms window
		 * can flip an otherwise-unknown item to "succeeded" — low probability,
		 * and only ever removes items that made no call of their own).
		 *
		 * The error-box window per step is wider (1.5 s — boxes appear after
		 * the response), but boxes are ONLY decisive when the step made no
		 * server call: with responseStatus available, a step's own non-2xx is
		 * caught precisely, and a box that leaked in from a neighbouring step
		 * is ignored (otherwise one failure would flag every following step).
		 * Without responseStatus (old browser) the box is the failure signal.
		 *
		 * Classification runs ~1.3 s after the tick ends. Success → green
		 * flash → removed after 700 ms (by reference, guarded against the
		 * item having left the queue meanwhile). Failure → red flash, kept.
		 * No call, no error → amber flash, kept (navigation / dialog-gated).
		 * No Resource Timing at all → nothing is classified: old
		 * keep-everything behaviour.
		 */
		function nowMs() {
			try { if (performance && performance.now) { return performance.now(); } } catch (e) {}
			return Date.now();
		}

		function startFeedbackObserver() {
			if (!window.MutationObserver) { return; }
			try {
				var obs = new MutationObserver(function (muts) {
					for (var i = 0; i < muts.length; i++) {
						var added = muts[i].addedNodes;
						for (var j = 0; j < added.length; j++) {
							var n = added[j];
							if (!n || n.nodeType !== 1 || inOmniq(n)) { continue; }
							var box = null;
							try {
								if (n.classList && n.classList.contains('new_feedback_container')) { box = n; }
								else if (n.querySelector) { box = n.querySelector('.new_feedback_container'); }
							} catch (e) {}
							if (box) {
								var ok = false;
								try { ok = !!(box.classList && box.classList.contains('ok')); } catch (e2) {}
								feedbackLog.push({ t: nowMs(), ok: ok });
								while (feedbackLog.length > FEEDBACK_CAP) { feedbackLog.shift(); }
							}
						}
					}
				});
				obs.observe(document.body || document.documentElement, { childList: true, subtree: true });
			} catch (e) { /* observer unavailable -> error-box signal off */ }
		}

		function errorBoxIn(t0, t1) {
			for (var i = 0; i < feedbackLog.length; i++) {
				var f = feedbackLog[i];
				if (!f.ok && f.t >= t0 && f.t < t1) { return true; }
			}
			return false;
		}

		// per-item lastItems record, folded with the re-pick outcome when this
		// tick attempted one: repick 'ok' (item re-clicked, button re-armed),
		// 'not-found' (item not in the list — panel closed/filtered/renamed) or
		// 'err'. Items without a capture (pre-2.9.2, non-order buttons) are
		// unchanged.
		function itemWithRepick(it, i2, outcome, run) {
			var rec = { name: it.name, outcome: outcome };
			var rp = run && run.repick && run.repick[i2];
			if (rp) {
				rec.repick = rp.err ? 'err' : (rp.found ? 'ok' : 'not-found');
				rec.repickName = rp.name || null;
			}
			return rec;
		}
		function classifyTick(run) {
			if (!run || run.classified) { return; }
			if (tickRun && tickRun !== run) { return; } // a newer tick superseded this one
			run.classified = true;
			// per-item record for __omniq.state().lastItems: what each queued
			// item did this tick — 'miss'/'err' from the click, then the
			// classified outcome ('removed'/'failed'/'unknown') when detection
			// runs; plain 'ok' when it does not (no Resource Timing)
			var outcomes = [];
			for (var q = 0; q < run.items.length; q++) { outcomes[q] = run.results[q] || 'ok'; }
			if (!hasTiming) {
				lastItems = run.items.map(function (it, i2) { return itemWithRepick(it, i2, outcomes[i2], run); });
				return; // blind: keep everything (old behaviour)
			}

			var entries = [];
			try { entries = performance.getEntriesByType('resource') || []; } catch (e) { entries = []; }
			var apiEntries = [];
			var statusMode = false; // any /api/ entry with a numeric responseStatus?
			for (var i = 0; i < entries.length; i++) {
				var e = entries[i];
				if (!e.name || e.name.indexOf('/api/') === -1) { continue; }
				apiEntries.push(e);
				if (typeof e.responseStatus === 'number') { statusMode = true; }
			}

			var summary = { removed: 0, failed: 0, unknown: 0 };
			var toRemove = [];
			for (var s = 0; s < run.items.length; s++) {
				if (run.results[s] !== 'ok') { continue; } // miss/err: already marked, kept
				var item = run.items[s];
				var idx = slots.indexOf(item);
				if (idx === -1) { continue; } // removed/re-added since the tick
				var t0 = run.marks[s];
				var t1 = (s + 1 < run.marks.length && typeof run.marks[s + 1] === 'number')
					? run.marks[s + 1]
					: t0 + LAST_STEP_WIN_MS;
				var win = [];
				for (var j = 0; j < apiEntries.length; j++) {
					if (apiEntries[j].startTime >= t0 && apiEntries[j].startTime < t1) { win.push(apiEntries[j]); }
				}
				var box = errorBoxIn(t0, t0 + ERRBOX_WINDOW_MS);
				var bad = false;
				if (statusMode) {
					for (var k = 0; k < win.length; k++) {
						var rs = win[k].responseStatus;
						if (typeof rs === 'number' && (rs === 0 || rs < 200 || rs >= 300)) { bad = true; }
					}
				}
				if (bad) {
					summary.failed++;
					outcomes[s] = 'failed';
					markRow(slotRow(idx), 'omniq-err');
				} else if (win.length) {
					if (!statusMode && box) {
						// old browser, no responseStatus: the error box is the signal
						summary.failed++;
						outcomes[s] = 'failed';
						markRow(slotRow(idx), 'omniq-err');
					} else {
						summary.removed++;
						outcomes[s] = 'removed';
						markRow(slotRow(idx), 'omniq-ok');
						toRemove.push(item);
					}
				} else if (box) {
					// no server call, but an error box landed in this step's window:
					// the action reported a failure itself (client-side check)
					summary.failed++;
					outcomes[s] = 'failed';
					markRow(slotRow(idx), 'omniq-err');
				} else {
					summary.unknown++;
					outcomes[s] = 'unknown';
					markRow(slotRow(idx), 'omniq-miss');
				}
			}
			lastOutcomes = summary;
			lastItems = run.items.map(function (it, i2) { return itemWithRepick(it, i2, outcomes[i2], run); });
			if (summary.removed + summary.failed + summary.unknown > 0) {
				flashFoot('tick: ' + summary.removed + ' removed · ' + summary.failed + ' failed · ' + summary.unknown + ' unknown', 4000);
			}
			if (toRemove.length) {
				setTimeout(function () {
					for (var r = 0; r < toRemove.length; r++) { removeItemRef(toRemove[r]); }
				}, REMOVE_FLASH_MS);
			}
		}

		/* ---------- the tick ---------- */
		function slotRow(i) {
			if (!slotsHost || !slotsHost.children) { return null; }
			return slotsHost.children[i] || null;
		}
		function markRow(row, cls) {
			if (!row) { return; }
			row.classList.add(cls);
			setTimeout(function () { row.classList.remove(cls); }, 1300);
		}
		function tickItem(list, i) {
			var item = list[i];
			// v2.9.2/v2.10.0: selection auto re-pick — re-select the captured
			// item so the game re-arms the order button (dead after a page
			// refresh). Runs BEFORE the attribution mark; the item-click
			// handlers make no server calls, so the window stays clean.
			// Idempotent when already selected; not-found is not an error —
			// the item is simply kept.
			if (item.repPick && item.repPick.kind && REPICK_PANELS[item.repPick.kind]) {
				var rp = repickItem(item.repPick);
				if (tickRun) { tickRun.repick[i] = rp; }
			}
			var el = resolveFp(item.fp, item.el);
			var row = slotRow(i);
			if (tickRun) {
				// mark BEFORE the click: the handler's fetch starts synchronously,
				// and the next step's mark closes this step's attribution window
				tickRun.marks[i] = nowMs();
				tickRun.items[i] = item;
			}
			if (!el) {
				lastCounts.miss++;
				markRow(row, 'omniq-miss');
				if (tickRun) { tickRun.results[i] = 'miss'; }
			} else {
				item.el = el;
				try { el.click(); lastCounts.ok++; markRow(row, 'omniq-ok'); if (tickRun) { tickRun.results[i] = 'ok'; } }
				catch (e) { lastCounts.err++; markRow(row, 'omniq-err'); if (tickRun) { tickRun.results[i] = 'err'; } }
			}
		}
		function tickStep(list, i, manual) {
			if (i >= list.length) {
				lastTickAt = Date.now();
				ticking = false;
				tickClock();
				if (manual) { flashFoot('tick now: ' + lastCounts.ok + ' fired · ' + lastCounts.miss + ' missed · ' + lastCounts.err + ' errored', 4000); }
				if (hasTiming && tickRun) {
					// classify once responses + error boxes have had time to land
					var run = tickRun;
					setTimeout(function () { classifyTick(run); }, CLASSIFY_DELAY_MS);
				}
				return;
			}
			// v2.9.3: one bad item must never stall the chain — a throw is
			// counted as an error for that item and the tick moves on.
			try { tickItem(list, i); }
			catch (e) {
				lastCounts.err++;
				markRow(slotRow(i), 'omniq-err');
				if (tickRun) { tickRun.results[i] = 'err'; }
			}
			setTimeout(function () { tickStep(list, i + 1, manual); }, STAGGER_MS);
		}
		function tickAll(manual) {
			if (ticking) { return; }
			ticking = true;
			// reschedule from this tick's start: the countdown always reflects the
			// next fire, and a manual tick resets the interval window too. While
			// paused (interval 0) a manual tick runs once and stays paused.
			var interval = tickIntervalMs();
			nextTickAt = interval > 0 ? Date.now() + interval : 0;
			if (tickTimer) { clearTimeout(tickTimer); tickTimer = null; }
			if (interval > 0) { tickTimer = setTimeout(function () { tickAll(false); }, interval); }
			lastCounts = { ok: 0, miss: 0, err: 0 };
			// fresh Resource-Timing slate: only THIS tick's requests are visible
			// to the classifier (and the 250-entry buffer cannot fill up over a
			// long session). The game never reads resource timing itself.
			if (hasTiming) { try { performance.clearResourceTimings(); } catch (e) {} }
			tickRun = { marks: [], results: [], items: [], repick: [], manual: !!manual, classified: false };
			tickStep(slots.slice(), 0, !!manual);
		}

		/* ---------- public api (console + harnesses) ---------- */
		var api = {
			tick: function () { tickAll(true); },
			state: function () {
				return {
					slots: slots.length,
					names: slots.map(function (it) { return it.name; }),
					locked: locked,
					minimized: minimized,
					dragOff: dragOff,
					lastTick: lastTickAt || null,
					nextTickIn: nextTickAt ? Math.max(0, Math.ceil((nextTickAt - Date.now()) / 1000)) : null,
					tickMs: tickIntervalMs(),
					tickMin: tickMin,
					lastCounts: lastCounts,
					lastOutcomes: lastOutcomes,
					lastItems: lastItems,
					detection: hasTiming
				};
			}
		};
		window.__omniq = api;
		try { W.__omniq = api; } catch (e) {}

		/* ---------- global listeners ---------- */
		document.addEventListener('pointerdown', onDown, true);
		document.addEventListener('pointermove', onMove, true);
		document.addEventListener('pointerup', onUp, true);
		document.addEventListener('pointercancel', onCancel, true);
		// a long-press drag must not also fire the button's own click
		document.addEventListener('click', function (ev) {
			if (probing) { return; } // the probe's own programmatic click must reach the handler
			if (Date.now() - justDragged < 300) {
				ev.stopPropagation();
				ev.preventDefault();
				justDragged = 0;
			}
		}, true);
		// native HTML5 drag (links/images) would steal the pointer mid-gesture
		document.addEventListener('dragstart', function (ev) {
			if (press || drag) { ev.preventDefault(); }
		}, true);
		document.addEventListener('selectstart', function (ev) {
			if (drag) { ev.preventDefault(); }
		}, true);

		/* v2.11.1: persist the user's resize (native CSS `resize: both` grip on
		   the window). The FIRST observer fire reports the auto size — that is
		   never persisted; only a subsequent change (a real user resize) is,
		   debounced so a drag-resize writes once. Without ResizeObserver the
		   window still resizes, it just won't survive a reload. */
		function watchWindowSize() {
			try {
				if (!win || typeof ResizeObserver !== 'function') { return; }
				var seen = false, timer = null;
				var ro = new ResizeObserver(function () {
					if (!seen) { seen = true; return; }
					var r = win.getBoundingClientRect();
					var w = Math.round(r.width), h = Math.round(r.height);
					if (timer) { clearTimeout(timer); }
					timer = setTimeout(function () {
						// never persist the collapsed (minimized) size — that
						// would strand a short height on restore
						if (!win || !win.isConnected || win.classList.contains('omniq-min')) { return; }
						winW = w; winH = h;
						saveState();
					}, 250);
				});
				ro.observe(win);
			} catch (e) { /* no RO -> resizing simply won't persist */ }
		}

		/* ---------- init ---------- */
		function init() {
			loadState();
			try {
				hasTiming = !!(performance && typeof performance.getEntriesByType === 'function');
			} catch (e) { hasTiming = false; }
			startFeedbackObserver();
			buildUI();
			renderSlots();
			applyPos();
			applySize();
			watchWindowSize();
			updateLockBtn();
			updateMinBtn();
			updateDragBtn();
			updateFoot();
			rescheduleTick(); // arm the timer (or stay paused) from the loaded interval
			setInterval(tickClock, 1000);
			tickClock();
		}
		if (document.readyState === 'loading') {
			document.addEventListener('DOMContentLoaded', init);
		} else {
			init();
		}
	} catch (e) {
		try { console.warn('[AD2460 no-anim] omni-queue failed to start:', e); } catch (e2) {}
	}
})();
