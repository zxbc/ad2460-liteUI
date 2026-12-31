// ==UserScript==
// @name         AD2460 — Disable UI animations
// @namespace    https://www.ad2460.com/
// @version      2.3.0
// @description  Kills every AD2460 UI animation. Patches the game's fx module when the script can reach the page's JS, and — for CSP-isolated contexts (Firefox + Violentmonkey on ad2460.com) — finishes every running Web-Animations API animation through the shared DOM, so slides/panels/dissolves appear instantly. Auto-prints a flat console diagnostic.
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
 */

(function () {
	'use strict';

	var VERSION = '2.3.0';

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
						return {
							matches: true, media: query, onchange: null,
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
		if (!done && ticks > 4000) {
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
			href: safe(function () { return W.location ? W.location.href : 'n/a'; }, 'n/a'),
			isTop: safe(function () { return W === W.top; }, 'cross-origin'),
			frames: safe(function () { return W.frames ? W.frames.length : 0; }, 'n/a'),
			layout: layout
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