#!/usr/bin/env node
// Omni-queue test: the floating 10-slot window, long-press drag registration
// from arbitrary interface buttons, FIFO insertion, per-slot remove, clear
// all, lock/unlock window dragging, the 1→N tick replay, v2.8.0 tick-outcome
// detection (success auto-removes; error-box / HTTP failure / unknown kept),
// and localStorage persistence across reload. Uses a fake "game" page:
// <button>, [role=button] and a cursor:pointer <div>, each counting clicks in
// window.__order; the fake api does REAL fetches to /api/* so Resource Timing
// sees the requests (200 by default, 400 for paths containing 'fail').
const path = require('path');
const fs = require('fs');
const http = require('http');
const { chromium, findChrome } = require('./harness-env.cjs');

const USERSCRIPT = fs.readFileSync(path.join(__dirname, '..', 'ad2460-no-anim.user.js'), 'utf8');

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>omniq fixture</title>
<style>body{font-family:system-ui;margin:0;background:#101418;color:#ccc}
.fakebtn{display:inline-block;margin:10px;padding:8px 14px;background:#1d2f3d;border:1px solid #2c3e50;color:#dce8f0;cursor:pointer}
#role-btn{cursor:pointer}</style></head><body>
<button id="btn-collect" class="fakebtn">COLLECT ALL</button>
<div id="role-btn" class="fakebtn" role="button" tabindex="0">CIRCLE PANEL</div>
<div id="ptr-div" class="fakebtn" style="cursor:pointer">UPGRADE</div>
<button id="btn-nav" class="fakebtn">MISSIONS</button>
<button id="btn-upg" class="fakebtn">UPG FACILITY</button>
<button id="btn-attr" class="fakebtn" onclick="api.post('/attr-fallback')">ATTR CALL</button>
<button id="btn-navonly" class="fakebtn">NAV ONLY</button>
<button id="btn-titled" class="fakebtn" title="Fixture tooltip">TITLED</button>
<button id="btn-ok" class="fakebtn">OK THING</button>
<button id="btn-failbox" class="fakebtn">FAIL BOX</button>
<button id="btn-failhttp" class="fakebtn">FAIL HTTP</button>
<div id="homeworld_content" style="margin:10px;padding:8px;border:1px dashed #345">
  <div class="settings_header">Facilities</div>
  <div class="speed_up_dialog">
    <button id="btn-ctx" class="fakebtn">COLLECT</button>
    <button id="btn-ctx-empty" class="fakebtn"></button>
  </div>
</div>
<div id="build_panel_wrap" style="display:flex;gap:12px;margin:10px;padding:8px;border:1px dashed #345">
  <div id="facility_sidepanel">
    <div id="facility_selected_item_stat_facilityname">Development Station Level 2</div>
    <div id="facility_selected_item_stat_facilitydescription">Production bonus description text</div>
  </div>
  <div id="devcost" style="cursor:pointer">
    <div class="costbutton" style="cursor:pointer"><span class="buttontext">UPGRADE</span></div>
    <div class="disablebutton" style="cursor:pointer"><span class="buttontext">N/A</span></div>
  </div>
  <div id="rescost" style="cursor:pointer">
    <div class="costbutton" style="cursor:pointer"><span class="buttontext">RESEARCH</span></div>
    <div class="disablebutton" style="cursor:pointer"><span class="buttontext">N/A</span></div>
  </div>
  <div id="prodcost" style="cursor:pointer">
    <div class="costbutton" style="cursor:pointer"><span class="buttontext" id="prod-btn-text">ORDER</span></div>
  </div>
</div>
<script>
  window.__counters = {};
  window.__order = [];
  window.__fire = function (name) {
    window.__counters[name] = (window.__counters[name] || 0) + 1;
    window.__order.push(name);
  };
  document.getElementById('btn-collect').onclick = function () { window.__fire('COLLECT ALL'); };
  document.getElementById('role-btn').onclick = function () { window.__fire('CIRCLE PANEL'); };
  // UPGRADE acts on the server: the tick must see a real /api/ call for it
  // (v2.8.0 outcome detection -> this item auto-removes after a success)
  document.getElementById('ptr-div').onclick = function () { window.__fire('UPGRADE'); window.api.post('/facilities/upgrade', { id: 3 }); };
  document.getElementById('btn-nav').onclick = function () { window.__fire('MISSIONS'); };
  // fake stand-in for the game's global api client (same shape: get/post/put/del).
  // v2.8.0: it does a REAL fetch to /api/* so the page's Resource Timing sees
  // the requests (the harness server answers 200, or 400 for paths containing
  // 'fail'). The drop-probe still patches these methods away, so probes record
  // nothing here and send nothing to the network.
  window.__apiCalls = [];
  function __apiCall(method, p) {
    window.__apiCalls.push(method + ' ' + p);
    try { return fetch('/api' + p, { method: method }); } catch (e) { return Promise.resolve({ data: {} }); }
  }
  window.api = {
    get: function (p) { return __apiCall('GET', p); },
    post: function (p, b) { return __apiCall('POST', p); },
    put: function (p, b) { return __apiCall('PUT', p); },
    del: function (p) { return __apiCall('DELETE', p); }
  };
  // the game's error box: .new_feedback_container WITHOUT .ok (game2460.js
  // systemFeedback adds ' ok' only for imageId != 1; API errors use imageId 1)
  window.__fakeErrorBox = function () {
    var d = document.createElement('div');
    d.className = 'new_feedback_container';
    d.textContent = 'Fixture error';
    document.body.appendChild(d);
  };
  document.getElementById('btn-upg').onclick = function () { window.__fire('UPG FACILITY'); window.api.post('/facilities/upgrade', { id: 3 }); };
  // the property handler OVERRIDES the inline attribute, so the probe captures
  // nothing and the attribute fallback must still name the call
  document.getElementById('btn-attr').onclick = function () { window.__dialogOpened = (window.__dialogOpened || 0) + 1; };
  document.getElementById('btn-navonly').onclick = function () { window.__fire('NAV ONLY'); };
  document.getElementById('btn-titled').onclick = function () { window.__fire('TITLED'); };
  // v2.8.0 detection fixtures: success / client-side error box / HTTP failure
  document.getElementById('btn-ok').onclick = function () { window.__fire('OK THING'); window.api.post('/ok-thing'); };
  document.getElementById('btn-failbox').onclick = function () { window.__fire('FAIL BOX'); window.__fakeErrorBox(); };
  document.getElementById('btn-failhttp').onclick = function () { window.__fire('FAIL HTTP'); window.api.post('/fail-thing'); };
  // game-like action buttons: onclick set as PROPERTY (not attribute), terse
  // labels; the item they act on is named by the side panel beside them
  document.querySelector('#devcost .costbutton').onclick = function () { window.__fire('DEV UPGRADE'); };
  document.querySelector('#devcost .disablebutton').onclick = function () { window.__fire('DEV NA'); };
  document.querySelector('#rescost .costbutton').onclick = function () { window.__fire('RES RESEARCH'); };
  document.querySelector('#rescost .disablebutton').onclick = function () { window.__fire('RES NA'); };
  document.querySelector('#prodcost .costbutton').onclick = function () { window.__fire('PROD ORDER'); };
  document.getElementById('btn-ctx').onclick = function () { window.__fire('CTX'); };
  document.getElementById('btn-ctx-empty').onclick = function () { window.__fire('CTX EMPTY'); };
</script>
</body></html>`;

// Phase-2 page (v2.9.1 reload test): two IDENTICAL buttons in different
// panels — the decoy first in DOM order. After a refresh a queued item's
// live element reference is gone, so resolution must pick the right button
// from the fingerprint's panel context (nearest ancestor id), not
// first-match-in-DOM.
const PAGE2 = `<!doctype html><html><head><meta charset="utf-8"><title>omniq phase2</title></head><body>
<div id="decoy_panel" style="margin:10px;padding:8px;border:1px dashed #345">
  <div class="btnX" style="cursor:pointer"><span class="btntext">UPGRADE</span></div>
</div>
<div id="target_panel" style="margin:10px;padding:8px;border:1px dashed #345">
  <div class="btnX" style="cursor:pointer"><span class="btntext">UPGRADE</span></div>
</div>
<script>
  window.__counters = {};
  window.__order = [];
  window.__fire = function (name) {
    window.__counters[name] = (window.__counters[name] || 0) + 1;
    window.__order.push(name);
  };
  document.querySelector('#decoy_panel .btnX').onclick = function () { window.__fire('DECOY UPGRADE'); };
  document.querySelector('#target_panel .btnX').onclick = function () { window.__fire('RIGHT UPGRADE'); };
</script>
</body></html>`;

// /api/* routes: 200 {data:{}} by default, 400 for paths containing 'fail'
// (the fixture api does real fetches there so Resource Timing sees them)
let phase = 1;
const server = http.createServer((req, res) => {
	if (req.url.indexOf('/api/') === 0) {
		const fail = req.url.indexOf('fail') !== -1;
		res.writeHead(fail ? 400 : 200, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({ data: fail ? { error: 'fixture failure' } : {} }));
		return;
	}
	res.writeHead(200, { 'Content-Type': 'text/html' });
	res.end(phase === 2 ? PAGE2 : PAGE);
});

async function longPressDrag(p, srcSel, dropX, dropY) {
	const b = await p.locator(srcSel).boundingBox();
	await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
	await p.mouse.down();
	await p.waitForTimeout(600); // longer than LONG_PRESS_MS (450) -> drag mode
	await p.mouse.move(dropX, dropY, { steps: 10 });
	await p.mouse.up();
	await p.waitForTimeout(80);
}

async function dragHeader(p, dx, dy) {
	const w = await p.locator('#omniq-win').boundingBox();
	await p.mouse.move(w.x + 20, w.y + 12); // title area (not a header button)
	await p.mouse.down();
	await p.mouse.move(w.x + 20 + dx, w.y + 12 + dy, { steps: 6 });
	await p.mouse.up();
	await p.waitForTimeout(60);
}

async function slotRows(p) {
	return p.evaluate(() => Array.from(document.querySelectorAll('#omniq-slots .omniq-slot')).map(r => ({
		filled: r.classList.contains('filled'),
		name: r.querySelector('.omniq-name').textContent
	})));
}

let out = {}; // module-scoped so the fatal-error catch can dump partial progress
(async () => {
	await new Promise(r => server.listen(0, '127.0.0.1', r));
	const port = server.address().port;
	const chrome = findChrome();
	const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
	out = {};
	try {
		const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		const errs = [];
		p.on('pageerror', e => errs.push(String(e)));
		await p.addInitScript({ content: USERSCRIPT });
		await p.goto(`http://127.0.0.1:${port}/`);
		await p.waitForSelector('#omniq-win', { timeout: 5000 });

		// 1) window renders with exactly 10 slots
		out.slotsRendered = (await slotRows(p)).length;

		// 1b) footer countdown: "tick in Ns", decrements in real time
		const cdNum = s => { const m = /(\d+)s/.exec(s || ''); return m ? parseInt(m[1]) : NaN; };
		const cd0 = await p.locator('#omniq-last').textContent();
		await p.waitForTimeout(2100);
		const cd1 = await p.locator('#omniq-last').textContent();
		out.countdown = { initial: cd0, after2s: cd1, decreased: cdNum(cd1) < cdNum(cd0) };

		// 2) a NORMAL quick click still works and does not register anything
		await p.click('#btn-collect');
		out.quickClick = await p.evaluate(() => ({ counters: window.__counters, order: window.__order.slice(), ghost: !!document.getElementById('omniq-ghost') }));
		out.quickClickSlots = (await slotRows(p)).filter(r => r.filled).length;

		// 3) long-press drag a <button> onto the window -> slot 1, no click fired
		const w = await p.locator('#omniq-win').boundingBox();
		await longPressDrag(p, '#btn-collect', w.x + w.width / 2, w.y + w.height * 0.75);
		out.afterDragButton = { rows: (await slotRows(p)).filter(r => r.filled).map(r => r.name), counters: await p.evaluate(() => window.__counters) };

		// 4) drag a [role=button] div aiming at the slot-7 area -> FIFO puts it in slot 2
		const w2 = await p.locator('#omniq-win').boundingBox();
		const slot7Y = w2.y + 30 + 6 * 26 + 8; // header + 6 rows + padding
		await longPressDrag(p, '#role-btn', w2.x + w2.width / 2, Math.min(slot7Y, w2.y + w2.height - 8));
		out.afterDragRole = (await slotRows(p)).filter(r => r.filled).map(r => r.name);

		// 5) drag a cursor:pointer div (no semantic tag) -> slot 3
		const w3 = await p.locator('#omniq-win').boundingBox();
		await longPressDrag(p, '#ptr-div', w3.x + w3.width / 2, w3.y + w3.height / 2);
		out.afterDragPointerDiv = (await slotRows(p)).filter(r => r.filled).map(r => r.name);

		// 6) remove slot 1 via its × -> queue compacts (FIFO list semantics)
		await p.locator('#omniq-slots .omniq-slot.filled').first().locator('.omniq-x').click();
		await p.waitForTimeout(450); // let the drop probe (400 ms) settle -> deterministic label
		out.afterRemove = { rows: (await slotRows(p)).filter(r => r.filled).map(r => r.name), state: await p.evaluate(() => window.__omniq.state().slots) };

		// park the window away from the right edge BEFORE the lock/minimize
		// phases: the harness drags it +40px right there, and at the default
		// right-edge position the header buttons would end up (fully) outside
		// the 1280px viewport — later phases resize the window wider too.
		await dragHeader(p, -700, 0);

		// 7) lock: header drag must NOT move the window; unlock: it must
		await p.click('#omniq-lock');
		out.lockLabel = await p.locator('#omniq-lock').textContent();
		const before = await p.locator('#omniq-win').boundingBox();
		await dragHeader(p, 120, 60);
		const afterLocked = await p.locator('#omniq-win').boundingBox();
		out.lockedMoveDx = Math.round(afterLocked.x - before.x);
		await p.click('#omniq-lock');
		out.unlockLabel = await p.locator('#omniq-lock').textContent();
		await dragHeader(p, 40, 20);
		const afterUnlocked = await p.locator('#omniq-win').boundingBox();
		out.unlockedMoveDx = Math.round(afterUnlocked.x - before.x);

		// 7b) minimize: collapse to just the top (header) row; restore brings it back
		const hFull = afterUnlocked.height;
		await p.click('#omniq-min');
		await p.waitForTimeout(60);
		const hMin = (await p.locator('#omniq-win').boundingBox()).height;
		out.minimized = {
			headVisible: await p.locator('#omniq-head').isVisible(),
			slotsVisible: await p.locator('#omniq-slots').isVisible(),
			footVisible: await p.locator('#omniq-foot').isVisible(),
			tickRowHidden: !(await p.locator('#omniq-tickrow').isVisible()),
			fullHeight: hFull,
			minHeight: hMin,
			collapsed: hMin < hFull,
			btnLabel: await p.locator('#omniq-min').textContent()
		};
		await p.click('#omniq-min'); // restore
		await p.waitForTimeout(60);
		out.minimized.restoredSlotsVisible = await p.locator('#omniq-slots').isVisible();
		out.minimized.restoredFootVisible = await p.locator('#omniq-foot').isVisible();
		out.minimized.restoredTickRowVisible = await p.locator('#omniq-tickrow').isVisible();
		out.minimized.restoredHeight = (await p.locator('#omniq-win').boundingBox()).height;

		// 7c) tick-interval slider (v2.9.0): 0–10 min, step 1; 0 pauses the
		//     automatic tick (yellow border, footer "paused", no countdown);
		//     >0 re-arms it (green border) and the countdown adapts at once.
		async function setSlider(v) {
			await p.evaluate((val) => {
				const s = document.getElementById('omniq-tickslider');
				s.value = String(val);
				s.dispatchEvent(new Event('input', { bubbles: true }));
			}, v);
			await p.waitForTimeout(60);
		}
		out.slider = await p.evaluate(() => {
			const s = document.getElementById('omniq-tickslider');
			const w = document.getElementById('omniq-win');
			return {
				exists: !!s, min: s.min, max: s.max, step: s.step, value: s.value,
				ticking: w.classList.contains('omniq-ticking'), paused: w.classList.contains('omniq-paused'),
				border: getComputedStyle(w).borderTopColor,
				val: document.getElementById('omniq-tickval').textContent
			};
		});
		await setSlider(0);
		out.sliderPaused = await p.evaluate(() => ({
			tickMin: window.__omniq.state().tickMin, nextTickIn: window.__omniq.state().nextTickIn,
			paused: document.getElementById('omniq-win').classList.contains('omniq-paused'),
			ticking: document.getElementById('omniq-win').classList.contains('omniq-ticking'),
			border: getComputedStyle(document.getElementById('omniq-win')).borderTopColor,
			foot: document.getElementById('omniq-last').textContent,
			val: document.getElementById('omniq-tickval').textContent,
			hint: document.getElementById('omniq-hint').textContent
		}));
		await setSlider(5);
		out.sliderResumed = await p.evaluate(() => ({
			tickMin: window.__omniq.state().tickMin, nextTickIn: window.__omniq.state().nextTickIn,
			ticking: document.getElementById('omniq-win').classList.contains('omniq-ticking'),
			border: getComputedStyle(document.getElementById('omniq-win')).borderTopColor,
			foot: document.getElementById('omniq-last').textContent
		}));
		await setSlider(1); // back to the default so later steps see the 60 s behaviour

		// 8) tick: replays slots 1→N in order via el.click(). v2.8.0: the
		//    API-backed item (UPGRADE -> POST /facilities/upgrade) is
		//    classified SUCCESS and auto-removed; the navigation item stays.
		await p.evaluate(() => { window.__order.length = 0; });
		await p.evaluate(() => window.__omniq.tick());
		await p.waitForTimeout(900);
		out.tick = {
			order: await p.evaluate(() => window.__order.slice()),
			counters: await p.evaluate(() => window.__counters),
			lastCounts: await p.evaluate(() => window.__omniq.state().lastCounts),
			countdownAfterTick: await p.locator('#omniq-last').textContent(),
			nextTickIn: await p.evaluate(() => window.__omniq.state().nextTickIn)
		};
		// v2.8.0: classification lands ~1.3 s after the tick ends, removals
		// 700 ms after that (green flash first)
		await p.waitForTimeout(1700);
		out.tickOutcomes = {
			detection: await p.evaluate(() => window.__omniq.state().detection),
			outcomes: await p.evaluate(() => window.__omniq.state().lastOutcomes),
			slots: await p.evaluate(() => window.__omniq.state().slots),
			rows: (await slotRows(p)).filter(r => r.filled).map(r => r.name)
		};

		// 8b) server-call detail: probe capture / attribute fallback / no-call.
		//     Queue = CIRCLE PANEL (survivor of the step-8 tick) + 3 new items
		//     = 4 rows. Tooltips are the custom #omniq-tip div (hover a row to
		//     read it); native title= on slot rows is forbidden (it can stick).
		const BAD_WARN = /no page-world access|no server call captured|probe skipped|unavailable here|dialog-gated/i;
		async function dragAndWait(sel, ms) {
			const ww = await p.locator('#omniq-win').boundingBox();
			await longPressDrag(p, sel, ww.x + ww.width / 2, ww.y + ww.height / 2);
			await p.waitForTimeout(ms || 800); // probe window is 400 ms + render
		}
		async function hoverTip(filledIdx) {
			await p.locator('#omniq-slots .omniq-slot.filled').nth(filledIdx).hover();
			const txt = await p.evaluate(() => {
				const t = document.getElementById('omniq-tip');
				return t && t.style.display !== 'none' ? t.textContent : null;
			});
			await p.locator('#omniq-head').hover(); // move away -> tooltip must hide
			await p.waitForTimeout(40);
			return txt;
		}
		await dragAndWait('#btn-upg');       // property handler calls api.post -> probe capture
		await dragAndWait('#btn-attr');      // attribute has api.post, property overrides it -> attr fallback
		await dragAndWait('#btn-navonly');   // no api call at all -> label stays, NO warning shown
		const filledNames8b = await p.evaluate(() => Array.from(document.querySelectorAll('#omniq-slots .omniq-slot.filled .omniq-name')).map(n => n.textContent));
		const tips8b = [];
		for (let i = 0; i < filledNames8b.length; i++) { tips8b.push(await hoverTip(i)); }
		out.callDetail = {
			rows: filledNames8b.map((n, i) => ({ name: n, tip: tips8b[i] })),
			nativeTitlesInSlots: await p.evaluate(() => Array.from(document.querySelectorAll('#omniq-slots [title]')).map(e => e.getAttribute('title'))),
			// only the step-8 tick's call is recorded — the three drop probes
			// intercept api.post and send nothing to the network
			apiCallsRecorded: await p.evaluate(() => window.__apiCalls.slice()),
			dialogOpened: await p.evaluate(() => window.__dialogOpened || 0)
		};
		// probe restoration: the fixture's own api still records calls afterwards
		await p.evaluate(() => { window.api.post('/restore-check'); });
		out.callDetail.afterRestore = await p.evaluate(() => window.__apiCalls.slice());

		// 8c) location-descriptive labels: buttons in a titled panel inside a
		//     section container, with NO server call -> "section › panel › button"
		await dragAndWait('#btn-ctx');
		await dragAndWait('#btn-ctx-empty');
		const filledCount8c = await p.evaluate(() => document.querySelectorAll('#omniq-slots .omniq-slot.filled').length);
		const locNames = await p.evaluate(() => Array.from(document.querySelectorAll('#omniq-slots .omniq-slot.filled .omniq-name')).map(n => n.textContent).slice(-2));
		const locTips = [];
		for (let i = filledCount8c - 2; i < filledCount8c; i++) { locTips.push(await hoverTip(i)); }
		out.locationLabels = locNames.map((n, i) => ({ name: n, tip: locTips[i] }));

		// 8c-bis) WARNING-FREE: no "why no call" string anywhere visible —
		//     slot DOM, native titles, footer, or any hover tooltip
		const allTips = tips8b.concat(locTips);
		out.warningFree = await p.evaluate((badSrc) => {
			const bad = new RegExp(badSrc, 'i');
			const hits = [];
			const win = document.getElementById('omniq-win');
			if (win) {
				const walk = document.createTreeWalker(win, NodeFilter.SHOW_TEXT);
				let n;
				while ((n = walk.nextNode())) { if (bad.test(n.textContent)) { hits.push('dom:' + n.textContent.trim().slice(0, 60)); } }
				win.querySelectorAll('[title]').forEach(e => { if (bad.test(e.getAttribute('title'))) { hits.push('title:' + e.getAttribute('title')); } });
			}
			return { domHits: hits };
		}, BAD_WARN.source);
		out.warningFree.tipHits = allTips.filter(t => t && BAD_WARN.test(t));
		out.warningFree.clean = out.warningFree.domHits.length === 0 && out.warningFree.tipHits.length === 0;

		// 8d) item-context labels: terse action buttons ("UPGRADE", "N/A",
		//     "ORDER") get the item named by the nearby panel ("Development
		//     Station Level 2"). Also 2.7.0: no ghost pill is spawned during
		//     the drag at all — the window highlight is the feedback.
		await p.click('#omniq-clear');
		await p.waitForTimeout(60);
		await dragAndWait('#devcost .costbutton .buttontext');
		await dragAndWait('#devcost .disablebutton .buttontext');
		await dragAndWait('#rescost .costbutton .buttontext');
		out.itemLabels = await p.evaluate(() => Array.from(document.querySelectorAll('#omniq-slots .omniq-slot.filled .omniq-name')).map(n => n.textContent));
		// inline drag: ghost must not exist mid-drag or after the drop
		const bG = await p.locator('#prod-btn-text').boundingBox();
		await p.mouse.move(bG.x + bG.width / 2, bG.y + bG.height / 2);
		await p.mouse.down();
		await p.waitForTimeout(600); // long-press fired -> drag active
		out.ghostCheck = await p.evaluate(() => ({
			ghostDuringDrag: !!document.getElementById('omniq-ghost'),
			droptarget: document.getElementById('omniq-win').classList.contains('omniq-droptarget')
		}));
		const wG = await p.locator('#omniq-win').boundingBox();
		await p.mouse.move(wG.x + wG.width / 2, wG.y + wG.height / 2, { steps: 5 });
		out.ghostCheck.overWindow = await p.evaluate(() => document.getElementById('omniq-win').classList.contains('omniq-over'));
		await p.mouse.up();
		await p.waitForTimeout(120);
		out.ghostCheck.ghostAfterDrop = await p.evaluate(() => !!document.getElementById('omniq-ghost'));
		out.ghostCheck.filledAfter = (await slotRows(p)).filter(r => r.filled).length;

		// 8e) tooltip behaviour (the stuck-tooltip regression): the custom tip
		//     shows on hover, hides on leave, and is force-hidden by every
		//     renderSlots() — a native title= whose anchor was destroyed by the
		//     probe's re-render used to stick on screen until refresh. Also:
		//     the source button's native title is blanked during drag+probe and
		//     restored once the probe settles.
		await p.click('#omniq-clear');
		await p.waitForTimeout(60);
		const wTip = await p.locator('#omniq-win').boundingBox();
		await longPressDrag(p, '#btn-titled', wTip.x + wTip.width / 2, wTip.y + wTip.height / 2);
		await p.locator('#omniq-slots .omniq-slot.filled').first().hover(); // probe still pending (~400 ms)
		// hovering right after the drop must show NOTHING — the tooltip is gone
		// once the item is added (and stays gone through the probe's re-render)
		out.tipAfterDrop = await p.evaluate(() => {
			const t = document.getElementById('omniq-tip');
			return t && t.style.display !== 'none' ? t.textContent : null;
		});
		out.titleBlankedDuringProbe = await p.evaluate(() => !document.getElementById('btn-titled').hasAttribute('title'));
		await p.waitForTimeout(900); // probe settles -> renderSlots -> tip must be hidden
		out.tipAfterRender = await p.evaluate(() => {
			const t = document.getElementById('omniq-tip');
			return t ? t.style.display : null;
		});
		await p.locator('#omniq-head').hover(); // move away first (re-entry generates real mouse movement)
		await p.waitForTimeout(40);
		await p.locator('#omniq-slots .omniq-slot.filled').first().hover(); // after the 700 ms suppression window
		const tipShownAgain = await p.evaluate(() => document.getElementById('omniq-tip').style.display);
		await p.locator('#omniq-head').hover();
		await p.waitForTimeout(40);
		const tipHiddenAfterLeave = await p.evaluate(() => document.getElementById('omniq-tip').style.display);
		out.tipBehavior = { shownAgain: tipShownAgain, hiddenAfterLeave: tipHiddenAfterLeave };
		out.titleRestored = await p.evaluate(() => document.getElementById('btn-titled').getAttribute('title'));

		// 8f) v2.8.0 tick-outcome detection — four items covering every path:
		//     OK THING   -> POST /api/ok-thing  -> 200   -> SUCCESS, auto-removed
		//     FAIL BOX   -> error box, no server call    -> FAILURE (client-side)
		//     FAIL HTTP  -> POST /api/fail-thing -> 400  -> FAILURE (responseStatus)
		//     MISSIONS   -> navigation, no call, no box  -> UNKNOWN, kept
		await p.click('#omniq-clear');
		await p.waitForTimeout(60);
		await dragAndWait('#btn-ok');
		await dragAndWait('#btn-failbox');
		await dragAndWait('#btn-failhttp');
		await dragAndWait('#btn-nav');
		await p.evaluate(() => { window.__order.length = 0; });
		await p.evaluate(() => window.__omniq.tick());
		await p.waitForTimeout(2900); // 4 steps (480 ms) + classify (1300 ms) + removal flash (700 ms)
		out.detection = {
			outcomes: await p.evaluate(() => window.__omniq.state().lastOutcomes),
			lastItems: await p.evaluate(() => window.__omniq.state().lastItems),
			slots: await p.evaluate(() => window.__omniq.state().slots),
			rows: (await slotRows(p)).filter(r => r.filled).map(r => r.name),
			order: await p.evaluate(() => window.__order.slice()),
			footHint: await p.locator('#omniq-hint').textContent()
		};

		// 9) clear all
		await p.click('#omniq-clear');
		await p.waitForTimeout(60);
		out.afterClearAll = { filled: (await slotRows(p)).filter(r => r.filled).length, state: await p.evaluate(() => window.__omniq.state().slots) };

		// 9b) v2.9.1 reload resolution: two IDENTICAL id-less buttons in
		//     different panels (PAGE2: #decoy_panel FIRST in DOM, #target_panel
		//     second; both .btnX > span.btntext "UPGRADE"). After a reload the
		//     live element ref is gone, so the fingerprint's ancestor id (aid)
		//     must pick the RIGHT button — the old first-match-in-DOM search
		//     would click the decoy. Also documents the old behaviour with aid
		//     stripped, proving why the field matters.
		phase = 2;
		await p.reload();
		await p.waitForSelector('#target_panel .btnX', { timeout: 5000 });
		await p.waitForTimeout(150);
		const wP2 = await p.locator('#omniq-win').boundingBox();
		await longPressDrag(p, '#target_panel .btnX .btntext', wP2.x + wP2.width / 2, wP2.y + wP2.height / 2);
		await p.waitForTimeout(500); // drop probe settles (no page api here -> fallback label)
		out.aidFp = await p.evaluate(() => {
			const s = JSON.parse(localStorage.getItem('ad2460-liteUI.omniq.v1'));
			return s.slots[0] ? s.slots[0].fp : null;
		});
		// reload WITH aid -> the tick must click the target, not the decoy
		await p.reload();
		await p.waitForSelector('#target_panel .btnX', { timeout: 5000 });
		await p.waitForTimeout(150);
		await p.evaluate(() => { window.__order.length = 0; });
		await p.evaluate(() => window.__omniq.tick());
		await p.waitForTimeout(400);
		out.aidTickOrder = await p.evaluate(() => window.__order.slice());
		// strip aid (simulates a pre-v2.9.1 saved item) -> old first-match
		// behaviour: the decoy panel comes first in DOM, so the DECOY fires
		await p.evaluate(() => {
			const k = 'ad2460-liteUI.omniq.v1';
			const s = JSON.parse(localStorage.getItem(k));
			if (s.slots[0] && s.slots[0].fp) { delete s.slots[0].fp.aid; }
			localStorage.setItem(k, JSON.stringify(s));
		});
		await p.reload();
		await p.waitForSelector('#target_panel .btnX', { timeout: 5000 });
		await p.waitForTimeout(150);
		await p.evaluate(() => { window.__order.length = 0; });
		await p.evaluate(() => window.__omniq.tick());
		await p.waitForTimeout(400);
		out.noAidTickOrder = await p.evaluate(() => window.__order.slice());
		// clean up: empty queue, back to phase 1
		await p.click('#omniq-clear');
		await p.waitForTimeout(60);
		phase = 1;
		await p.reload();
		await p.waitForSelector('#omniq-win', { timeout: 5000 });

		// 10) persistence: queue one item, reload, it must come back.
		//     v2.9.0: the slider interval persists too (set to 3 min here).
		const w4 = await p.locator('#omniq-win').boundingBox();
		await longPressDrag(p, '#btn-nav', w4.x + w4.width / 2, w4.y + w4.height / 2);
		await setSlider(3);
		out.beforeReload = (await slotRows(p)).filter(r => r.filled).map(r => r.name);
		await p.reload();
		await p.waitForSelector('#omniq-win', { timeout: 5000 });
		await p.waitForTimeout(200);
		out.afterReload = {
			rows: (await slotRows(p)).filter(r => r.filled).map(r => r.name),
			sliderValue: await p.evaluate(() => document.getElementById('omniq-tickslider').value),
			tickMin: await p.evaluate(() => window.__omniq.state().tickMin),
			ticking: await p.evaluate(() => document.getElementById('omniq-win').classList.contains('omniq-ticking')),
			diagOmniq: await p.evaluate(() => (window.__noAnimDiag && window.__noAnimDiag().omniq) || null)
		};
		// v2.9.1 regression: the RELOADED item must actually activate on the
		// next tick — the reported bug was "labels come back but the item
		// doesn't fire". Manual tick, single item -> fires immediately.
		await p.evaluate(() => { window.__order.length = 0; });
		await p.evaluate(() => window.__omniq.tick());
		await p.waitForTimeout(350);
		out.afterReload.tickOrder = await p.evaluate(() => window.__order.slice());

		// 10b) minimized state persists across reload too
		await p.click('#omniq-min');
		await p.reload();
		await p.waitForSelector('#omniq-win', { timeout: 5000 });
		await p.waitForTimeout(200);
		out.minimizedPersisted = {
			slotsVisible: await p.locator('#omniq-slots').isVisible(),
			headVisible: await p.locator('#omniq-head').isVisible(),
			tickRowVisible: await p.locator('#omniq-tickrow').isVisible(),
			btnLabel: await p.locator('#omniq-min').textContent(),
			stateMinimized: await p.evaluate(() => window.__omniq.state().minimized),
			queueSurvived: await p.evaluate(() => window.__omniq.state().slots)
		};
		await p.click('#omniq-min'); // restore

		// 10c) v2.11.0 drag-registration toggle: "drag on"/"drag off" disables
		//      the long-press capture (which can interfere with the game's OWN
		//      drags, e.g. fleet ship dragging). While OFF: no press/drag ever
		//      arms (no droptarget highlight, no page-wide selectoff), normal
		//      clicks and the tick keep working, the state persists; while ON
		//      again: drags register as before.
		out.dragToggle = {};
		await p.click('#omniq-drag');
		await p.waitForTimeout(2400); // let the flashFoot message settle to the persistent hint
		out.dragToggle.offState = await p.evaluate(() => ({
			dragOff: window.__omniq.state().dragOff,
			btnLabel: document.getElementById('omniq-drag').textContent,
			btnClass: document.getElementById('omniq-drag').classList.contains('omniq-dragoff'),
			foot: document.getElementById('omniq-hint').textContent
		}));
		// manual long-press drag while OFF — mid-press the window must show NO
		// droptarget highlight and the page NO selectoff (the interference the
		// toggle exists for), and the drop must NOT register
		const w5 = await p.locator('#omniq-win').boundingBox();
		const b5 = await p.locator('#btn-nav').boundingBox();
		await p.mouse.move(b5.x + b5.width / 2, b5.y + b5.height / 2);
		await p.mouse.down();
		await p.waitForTimeout(600); // past LONG_PRESS_MS — with registration OFF nothing arms
		out.dragToggle.midPressInert = await p.evaluate(() => ({
			droptarget: document.getElementById('omniq-win').classList.contains('omniq-droptarget'),
			selectoff: document.documentElement.classList.contains('omniq-selectoff')
		}));
		await p.mouse.move(w5.x + w5.width / 2, w5.y + w5.height / 2, { steps: 8 });
		await p.mouse.up();
		await p.waitForTimeout(80);
		out.dragToggle.slotsAfterOffDrag = await p.evaluate(() => window.__omniq.state().slots);
		// normal quick clicks still fire handlers while registration is off
		await p.evaluate(() => { window.__order.length = 0; });
		await p.click('#btn-nav');
		out.dragToggle.normalClickOff = await p.evaluate(() => window.__order.slice());
		// the tick keeps working while registration is off (the queued MISSIONS
		// item from phase 10 is still there)
		await p.evaluate(() => { window.__order.length = 0; });
		await p.evaluate(() => window.__omniq.tick());
		await p.waitForTimeout(350);
		out.dragToggle.tickOrderOff = await p.evaluate(() => window.__order.slice());
		// the off state persists across reload
		await p.reload();
		await p.waitForSelector('#omniq-win', { timeout: 5000 });
		await p.waitForTimeout(200);
		out.dragToggle.persisted = await p.evaluate(() => ({
			dragOff: window.__omniq.state().dragOff,
			btnLabel: document.getElementById('omniq-drag').textContent,
			queueSurvived: window.__omniq.state().slots
		}));
		// back ON: label/class/foot restored, and drags register again
		await p.click('#omniq-drag');
		await p.waitForTimeout(2400); // flashFoot settles
		const w6 = await p.locator('#omniq-win').boundingBox();
		await longPressDrag(p, '#btn-collect', w6.x + w6.width / 2, w6.y + w6.height / 2);
		await p.waitForTimeout(600); // drop probe settles
		out.dragToggle.onAgain = await p.evaluate(() => ({
			dragOff: window.__omniq.state().dragOff,
			btnLabel: document.getElementById('omniq-drag').textContent,
			btnClass: document.getElementById('omniq-drag').classList.contains('omniq-dragoff'),
			foot: document.getElementById('omniq-hint').textContent,
			rows: Array.from(document.querySelectorAll('#omniq-slots .omniq-slot.filled .omniq-name')).map(r => r.textContent)
		}));

		// 10d) v2.11.1: ~70% default footprint + native resizable window.
		//      The header must FIT at the new default width (no overflow), and
		//      a user resize must persist across reload while minimize still
		//      collapses to the header row.
		out.size = await p.evaluate(() => {
			const w = document.getElementById('omniq-win');
			const head = document.getElementById('omniq-head');
			const t = document.getElementById('omniq-title');
			const cs = getComputedStyle(w);
			return {
				width: Math.round(w.getBoundingClientRect().width),
				height: Math.round(w.getBoundingClientRect().height),
				resize: cs.resize,
				overflow: cs.overflowY,
				headFits: head.scrollWidth <= head.clientWidth + 1,
				titleTruncated: t.scrollWidth > t.clientWidth + 1,
				titleText: t.textContent
			};
		});
		// simulate a user resize (the CSS grip does exactly this) -> persists
		await p.evaluate(() => {
			const w = document.getElementById('omniq-win');
			w.style.width = '280px';
			w.style.height = '340px';
		});
		await p.waitForTimeout(600); // ResizeObserver debounce
		await p.reload();
		await p.waitForSelector('#omniq-win', { timeout: 5000 });
		await p.waitForTimeout(300);
		out.sizeResized = await p.evaluate(() => ({
			width: Math.round(document.getElementById('omniq-win').getBoundingClientRect().width),
			height: Math.round(document.getElementById('omniq-win').getBoundingClientRect().height)
		}));
		// minimize with a saved height: must still collapse to the header row
		await p.click('#omniq-min');
		await p.waitForTimeout(150);
		out.sizeMinimized = await p.evaluate(() => {
			const w = document.getElementById('omniq-win');
			return {
				height: Math.round(w.getBoundingClientRect().height),
				slotsVisible: document.getElementById('omniq-slots').offsetParent !== null
			};
		});
		await p.click('#omniq-min'); // restore
		await p.waitForTimeout(150);
		out.sizeRestored = await p.evaluate(() => Math.round(document.getElementById('omniq-win').getBoundingClientRect().height));

		// 10e) v2.11.2: slot numbering removed — the queue reads as one whole
		//      thing; no per-slot numbers, order stays internal (FIFO placement
		//      and tick order unchanged).
		out.noNumbers = await p.evaluate(() => {
			const rows = Array.from(document.querySelectorAll('#omniq-slots .omniq-slot'));
			return {
				numSpans: document.querySelectorAll('.omniq-num').length,
				anyRowStartsWithDigit: rows.some(r => /^\d/.test(r.textContent.trim())),
				childCounts: rows.map(r => r.children.length), // 1 = empty (name), 2 = filled (name + x)
				filledRows: rows.filter(r => r.classList.contains('filled')).length
			};
		});

		out.pageErrors = errs;
	} finally {
		await browser.close();
		server.close();
	}
	console.log(JSON.stringify(out, null, 2));
})().catch(e => { out.fatal = String(e); out.pageErrors = out.pageErrors || []; console.log(JSON.stringify(out, null, 2)); server.close(); process.exit(1); });