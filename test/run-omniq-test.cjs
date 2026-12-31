#!/usr/bin/env node
// Omni-queue test: the floating 10-slot window, long-press drag registration
// from arbitrary interface buttons, FIFO insertion, per-slot remove, clear
// all, lock/unlock window dragging, the 1→N tick replay, and localStorage
// persistence across reload. Uses a fake "game" page: <button>, [role=button]
// and a cursor:pointer <div>, each counting clicks in window.__order.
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
<div id="homeworld_content" style="margin:10px;padding:8px;border:1px dashed #345">
  <div class="settings_header">Facilities</div>
  <div class="speed_up_dialog">
    <button id="btn-ctx" class="fakebtn">COLLECT</button>
    <button id="btn-ctx-empty" class="fakebtn"></button>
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
  document.getElementById('ptr-div').onclick = function () { window.__fire('UPGRADE'); };
  document.getElementById('btn-nav').onclick = function () { window.__fire('MISSIONS'); };
  // fake stand-in for the game's global api client (same shape: get/post/put/del)
  window.__apiCalls = [];
  window.api = {
    get: function (p) { window.__apiCalls.push('GET ' + p); return Promise.resolve({ data: {} }); },
    post: function (p, b) { window.__apiCalls.push('POST ' + p); return Promise.resolve({ data: {} }); },
    put: function (p, b) { window.__apiCalls.push('PUT ' + p); return Promise.resolve({ data: {} }); },
    del: function (p) { window.__apiCalls.push('DELETE ' + p); return Promise.resolve({ data: {} }); }
  };
  document.getElementById('btn-upg').onclick = function () { window.__fire('UPG FACILITY'); window.api.post('/facilities/upgrade', { id: 3 }); };
  // the property handler OVERRIDES the inline attribute, so the probe captures
  // nothing and the attribute fallback must still name the call
  document.getElementById('btn-attr').onclick = function () { window.__dialogOpened = (window.__dialogOpened || 0) + 1; };
  document.getElementById('btn-navonly').onclick = function () { window.__fire('NAV ONLY'); };
  document.getElementById('btn-ctx').onclick = function () { window.__fire('CTX'); };
  document.getElementById('btn-ctx-empty').onclick = function () { window.__fire('CTX EMPTY'); };
</script>
</body></html>`;

const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(PAGE); });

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

(async () => {
	await new Promise(r => server.listen(0, '127.0.0.1', r));
	const port = server.address().port;
	const chrome = findChrome();
	const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
	const out = {};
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
		await p.waitForTimeout(60);
		out.afterRemove = { rows: (await slotRows(p)).filter(r => r.filled).map(r => r.name), state: await p.evaluate(() => window.__omniq.state().slots) };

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

		// 8) tick: replays slots 1→N in order via el.click()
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

		// 8b) server-call detail: probe capture / attribute fallback / no-call
		async function dragAndWait(sel, ms) {
			const ww = await p.locator('#omniq-win').boundingBox();
			await longPressDrag(p, sel, ww.x + ww.width / 2, ww.y + ww.height / 2);
			await p.waitForTimeout(ms || 800); // probe window is 400 ms + render
		}
		await dragAndWait('#btn-upg');       // property handler calls api.post -> probe capture
		await dragAndWait('#btn-attr');      // attribute has api.post, property overrides it -> attr fallback
		await dragAndWait('#btn-navonly');   // no api call at all -> label stays
		out.callDetail = {
			rows: await p.evaluate(() => Array.from(document.querySelectorAll('#omniq-slots .omniq-slot.filled')).map(r => ({
				name: r.querySelector('.omniq-name').textContent,
				title: r.querySelector('.omniq-name').title
			}))),
			apiCallsDuringProbes: await p.evaluate(() => window.__apiCalls.slice()),
			dialogOpened: await p.evaluate(() => window.__dialogOpened || 0)
		};
		// probe restoration: the fixture's own api still records calls afterwards
		await p.evaluate(() => { window.api.post('/restore-check'); });
		out.callDetail.afterRestore = await p.evaluate(() => window.__apiCalls.slice());

		// 8c) location-descriptive labels: buttons in a titled panel inside a
		//     section container, with NO server call -> "section › panel › button"
		await dragAndWait('#btn-ctx');
		await dragAndWait('#btn-ctx-empty');
		out.locationLabels = await p.evaluate(() => Array.from(document.querySelectorAll('#omniq-slots .omniq-slot.filled')).slice(-2).map(r => ({
			name: r.querySelector('.omniq-name').textContent,
			title: r.querySelector('.omniq-name').title
		})));

		// 9) clear all
		await p.click('#omniq-clear');
		await p.waitForTimeout(60);
		out.afterClearAll = { filled: (await slotRows(p)).filter(r => r.filled).length, state: await p.evaluate(() => window.__omniq.state().slots) };

		// 10) persistence: queue one item, reload, it must come back
		const w4 = await p.locator('#omniq-win').boundingBox();
		await longPressDrag(p, '#btn-nav', w4.x + w4.width / 2, w4.y + w4.height / 2);
		out.beforeReload = (await slotRows(p)).filter(r => r.filled).map(r => r.name);
		await p.reload();
		await p.waitForSelector('#omniq-win', { timeout: 5000 });
		await p.waitForTimeout(200);
		out.afterReload = { rows: (await slotRows(p)).filter(r => r.filled).map(r => r.name), diagOmniq: await p.evaluate(() => (window.__noAnimDiag && window.__noAnimDiag().omniq) || null) };

		out.pageErrors = errs;
	} finally {
		await browser.close();
		server.close();
	}
	console.log(JSON.stringify(out, null, 2));
})().catch(e => { console.log(JSON.stringify({ fatal: String(e) })); server.close(); process.exit(1); });