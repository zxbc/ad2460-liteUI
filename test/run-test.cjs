#!/usr/bin/env node
// Integration test for ad2460-no-anim.user.js against the REAL game modules
// (dom.js + fx.js from the 2026-12-30 cache), in headless Chromium via
// playwright-core (same pipeline as browser-sim/shot.cjs).
//
// page-patched.html  = userscript loaded first (document-start simulation),
//                      then dom.js, then fx.js  -> everything must be instant.
// page-control.html  = dom.js + fx.js only     -> animations must still run,
//                      proving the userscript is what makes them instant.

const path = require('path');
const fs = require('fs');
const { chromium, findChrome } = require('./harness-env.cjs');

// Fixtures: the page-*.html files reference the userscript and the game's own
// client modules (fx.js, dom.js) by relative path. The userscript is copied
// from the repo root on every run; fx.js/dom.js are NOT redistributed (they
// belong to the game) — fetch them with `node test/fetch-fixtures.cjs`.
const ROOT = path.join(__dirname, '..');
fs.copyFileSync(path.join(ROOT, 'ad2460-no-anim.user.js'), path.join(__dirname, 'ad2460-no-anim.user.js'));
for (const m of ['fx.js', 'dom.js']) {
	if (!fs.existsSync(path.join(__dirname, m))) {
		console.log(JSON.stringify({ error: 'missing fixture ' + m + ' — run: node test/fetch-fixtures.cjs' }));
		process.exit(1);
	}
}

/* ---------------- assertions that run INSIDE the patched page ---------------- */
const PATCHED_ASSERTIONS = async () => {
	const R = {};
	const sleep = (ms) => new Promise(r => setTimeout(r, ms));
	R.marker = window.__noAnimPatched === true;
	R.speeds = { slow: fx.SPEEDS.slow, fast: fx.SPEEDS.fast, def: fx.SPEEDS._default };

	// 1. panelscript-style chain: delay + transition + animate, complete callbacks
	window.__t = { d1: false, d2: false };
	const box = document.getElementById('box');
	fx('#box').delay(300).transition({ x: 100 }, 500, function () { window.__t.d1 = true; })
		.animate({ opacity: 0.5 }, 400, function () { window.__t.d2 = true; });
	await sleep(150);
	R.chain = { d1: window.__t.d1, d2: window.__t.d2, transform: box.style.transform, opacity: box.style.opacity };

	// 2. fadeIn on a hidden element
	window.__t.fd = false;
	const f = document.getElementById('f');
	fx('#f').fadeIn(300, function () { window.__t.fd = true; });
	await sleep(100);
	R.fadeIn = { done: window.__t.fd, display: getComputedStyle(f).display, opacity: getComputedStyle(f).opacity };

	// 3. fadeOut on a visible element
	window.__t.gd = false;
	const g = document.getElementById('g');
	fx('#g').fadeOut(200, function () { window.__t.gd = true; });
	await sleep(100);
	R.fadeOut = { done: window.__t.gd, display: getComputedStyle(g).display };

	// 4. slideUp
	window.__t.sd = false;
	const s = document.getElementById('s');
	fx('#s').slideUp(250, function () { window.__t.sd = true; });
	await sleep(100);
	R.slideUp = { done: window.__t.sd, height: s.style.height, display: getComputedStyle(s).display };

	// 5. hide() then slideDown()
	window.__t.sdd = false;
	const st = document.getElementById('st');
	fx('#st').hide();
	fx('#st').slideDown(200, function () { window.__t.sdd = true; });
	await sleep(100);
	R.slideDown = { done: window.__t.sdd, height: st.style.height, display: getComputedStyle(st).display };

	// 6. fadeTo(400, 0.25)
	window.__t.ftd = false;
	const ft = document.getElementById('ft');
	fx('#ft').fadeTo(400, 0.25, function () { window.__t.ftd = true; });
	await sleep(100);
	R.fadeTo = { done: window.__t.ftd, opacity: ft.style.opacity };

	// 7. toggle(300) then show(300)
	window.__t.tgd = false;
	const tg = document.getElementById('tg');
	fx('#tg').toggle(300, function () { window.__t.tgd = true; });
	await sleep(100);
	const afterToggle = getComputedStyle(tg).display;
	fx('#tg').show(300);
	await sleep(60);
	R.toggle = { done: window.__t.tgd, afterToggle: afterToggle, afterShow: getComputedStyle(tg).display };

	// 8. revealLetters no-op
	const lt = document.getElementById('lt');
	fx.revealLetters('#lt');
	R.reveal = { text: lt.textContent.trim(), spans: lt.querySelectorAll('span').length };

	// 9. CSS nuke
	const cs = getComputedStyle(document.getElementById('cssbox'));
	const as = getComputedStyle(document.getElementById('animbox'));
	R.css = {
		transitionDuration: cs.transitionDuration,
		animationDuration: as.animationDuration,
		animationIterationCount: as.animationIterationCount,
		nukeStylePresent: !!document.getElementById('ad2460-no-anim')
	};

	// 10. object-form speed: animate(props, {duration, complete})
	window.__t.qd = false;
	const q = document.getElementById('q');
	fx('#q').animate({ opacity: 0 }, { duration: 500, complete: function () { window.__t.qd = true; } });
	await sleep(100);
	R.objForm = { done: window.__t.qd, opacity: q.style.opacity };

	// 11. transition with duration/delay/complete carried in props
	window.__t.pd = false;
	const p = document.getElementById('p');
	fx('#p').transition({ x: 50, duration: 400, delay: 100, complete: function () { window.__t.pd = true; } });
	await sleep(100);
	R.propsForm = { done: window.__t.pd, transform: p.style.transform };

	// 12. queue of two animates
	window.__t.q2d = 0;
	const pd = document.getElementById('pd');
	fx('#pd').animate({ opacity: 0.2 }, 300, function () { window.__t.q2d++; })
		.animate({ opacity: 0.8 }, 300, function () { window.__t.q2d++; });
	await sleep(120);
	R.queue = { callbacks: window.__t.q2d, opacity: pd.style.opacity };

	// 13. instant paths untouched: show()/hide() with no args
	const inst = document.getElementById('g'); // hidden by fadeOut above
	fx('#g').show();
	R.instantShow = getComputedStyle(inst).display !== 'none';
	fx('#g').hide();
	R.instantHide = getComputedStyle(inst).display === 'none';

	// 14. scrollTo({behavior:'smooth'}) forced to instant (v2 scroll hook)
	const host = document.getElementById('scrollhost');
	host.scrollTop = 0;
	host.scrollTo({ top: 300, behavior: 'smooth' });
	R.scrollApi = { syncScrollTop: host.scrollTop }; // patched: 300 (instant)

	// 15. scrollIntoView({behavior:'smooth'}) forced to instant (v2 scroll hook)
	const tgt = document.getElementById('scrolltarget');
	host.scrollTop = 0;
	tgt.scrollIntoView({ block: 'start', behavior: 'smooth' });
	R.scrollSiv = { syncScrollTop: host.scrollTop, targetOffset: tgt.offsetTop }; // patched: >0

	// 16. WAAPI el.animate duration/delay zeroed (v2 hook)
	const w = document.getElementById('waapi');
	const anim = w.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: 100 });
	const timing = anim.effect.getTiming();
	R.waapi = { duration: timing.duration, delay: timing.delay }; // patched: 0 / 0

	// 17. prefers-reduced-motion faked true; layout query delegated (v2)
	R.mm = {
		reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches, // patched: true
		wide: window.matchMedia('(min-width: 99999px)').matches // patched: false (delegated)
	};

	// 18. showSection's exact fx calls: nav slide + scale morph instant (v1 path, game-verbatim)
	const sec = document.getElementById('sec');
	fx('#sec').show().css({ x: 0, opacity: 1 }).transition({ x: 1400 }, 750, 'cubic-bezier(.29,.57,.4,1)');
	R.navSlide = sec.style.transform; // patched: translate(1400px, 0px)
	const nb = document.getElementById('navbtn');
	fx('#navbtn').transition({ scale: 1.2 }, 200);
	R.navMorph = nb.style.transform; // patched: scale(1.2,1.2)

	// 19. hook flags + diagnostic accessor
	R.hooks = window.__noAnimHooks;
	R.diag = (typeof window.__noAnimDiag === 'function') ? window.__noAnimDiag() : null;

	return R;
};

/* ---------------- assertions that run INSIDE the control page ---------------- */
const CONTROL_ASSERTIONS = async () => {
	const R = {};
	const sleep = (ms) => new Promise(r => setTimeout(r, ms));
	R.marker = window.__noAnimPatched === true;
	R.speeds = { slow: fx.SPEEDS.slow, fast: fx.SPEEDS.fast, def: fx.SPEEDS._default };
	window.__t = { d1: false };
	const box = document.getElementById('box');
	fx('#box').transition({ x: 100 }, 5000, function () { window.__t.d1 = true; });
	await sleep(250);
	R.chainStillRunning = window.__t.d1 === false;   // 5s transition NOT done after 250ms
	R.isAnimating = fx.isAnimating('#box');
	R.transformAfter250ms = box.style.transform;     // no end style applied yet
	R.cssTransition = getComputedStyle(document.getElementById('cssbox')).transitionDuration;
	R.nukeStylePresent = !!document.getElementById('ad2460-no-anim');

	// v2 causality: the same calls must NOT be forced instant on the control page
	const host = document.getElementById('scrollhost');
	host.scrollTop = 0;
	host.scrollTo({ top: 300, behavior: 'smooth' });
	R.scrollApi = { syncScrollTop: host.scrollTop };
	const tgt = document.getElementById('scrolltarget');
	host.scrollTop = 0;
	tgt.scrollIntoView({ block: 'start', behavior: 'smooth' });
	R.scrollSiv = { syncScrollTop: host.scrollTop, targetOffset: tgt.offsetTop };
	const w = document.getElementById('waapi');
	const anim = w.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: 100 });
	const timing = anim.effect.getTiming();
	R.waapi = { duration: timing.duration, delay: timing.delay }; // control: 500 / 100
	R.mm = {
		reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
		wide: window.matchMedia('(min-width: 99999px)').matches
	};
	return R;
};

/* ---------------- assertions for the LATE-INJECTION page ---------------- */
const LATE_ASSERTIONS = async () => {
	const R = {};
	const sleep = (ms) => new Promise(r => setTimeout(r, ms));
	// The dangerous case: fx.js ran BEFORE the userscript. fx must NOT be shadowed.
	R.fxPresent = typeof window.fx === 'function';
	R.marker = window.__noAnimPatched === true;
	R.fxCallable = false;
	try {
		const box = document.getElementById('box');
		fx('#box').transition({ x: 100 }, 500, function () { R.fxCallable = true; });
		await sleep(60);
		R.fxCallable = R.fxCallable && box.style.transform === 'translate(100px, 0px)';
	} catch (e) { R.fxError = String(e); }
	// scroll hook still active on a late-injected page
	const host = document.getElementById('scrollhost');
	host.scrollTop = 0;
	host.scrollTo({ top: 250, behavior: 'smooth' });
	R.scrollApi = { syncScrollTop: host.scrollTop };
	R.hooks = window.__noAnimHooks;
	return R;
};

/* ---------------- runner ---------------- */
(async () => {
	const chrome = findChrome();
	if (!chrome) { console.log(JSON.stringify({ error: 'no chromium found' })); process.exit(1); }
	const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
	const out = {};
	try {
		const p1 = await browser.newPage();
		const errs1 = [];
		p1.on('pageerror', e => errs1.push(String(e)));
		await p1.goto('file://' + path.join(__dirname, 'page-patched.html'));
		let patchedOk = true;
		try { await p1.waitForFunction('window.__noAnimPatched === true', null, { timeout: 5000 }); }
		catch (e) { patchedOk = false; }
		out.patchedMarkerWait = patchedOk;
		out.patched = patchedOk ? await p1.evaluate(PATCHED_ASSERTIONS) : { error: 'patch never applied' };
		out.patchedPageErrors = errs1;

		const p2 = await browser.newPage();
		const errs2 = [];
		p2.on('pageerror', e => errs2.push(String(e)));
		await p2.goto('file://' + path.join(__dirname, 'page-control.html'));
		await p2.waitForTimeout(300);
		out.control = await p2.evaluate(CONTROL_ASSERTIONS);
		out.controlPageErrors = errs2;

		const p3 = await browser.newPage();
		const errs3 = [];
		p3.on('pageerror', e => errs3.push(String(e)));
		await p3.goto('file://' + path.join(__dirname, 'page-late.html'));
		await p3.waitForTimeout(300);
		out.late = await p3.evaluate(LATE_ASSERTIONS);
		out.latePageErrors = errs3;
	} finally {
		await browser.close();
	}
	console.log(JSON.stringify(out, null, 2));
})().catch(e => { console.log(JSON.stringify({ fatal: String(e) })); process.exit(1); });