#!/usr/bin/env node
// Frame-search test: userscript in the PARENT, fx.js in a same-origin CHILD iframe.
// Proves findFxWindow() locates and patches fx in the frame that actually holds it.
const path = require('path');
const fs = require('fs');
const http = require('http');
const { chromium, findChrome } = require('./harness-env.cjs');

// Fixtures: parent.html/child.html reference the userscript and the game's own
// modules by relative path. Userscript is copied from the repo root on every
// run; fx.js/dom.js are NOT redistributed — fetch them with
// `node test/fetch-fixtures.cjs` (writes into test/ and test/frame/).
const FRAME_DIR = path.join(__dirname, 'frame');
fs.copyFileSync(path.join(__dirname, '..', 'ad2460-no-anim.user.js'), path.join(FRAME_DIR, 'ad2460-no-anim.user.js'));
for (const m of ['fx.js', 'dom.js']) {
	if (!fs.existsSync(path.join(FRAME_DIR, m))) {
		console.log(JSON.stringify({ error: 'missing fixture ' + m + ' — run: node test/fetch-fixtures.cjs' }));
		process.exit(1);
	}
}

const DIR = FRAME_DIR;
const MIME = { '.html': 'text/html', '.js': 'text/javascript' };
const server = http.createServer((req, res) => {
	let u = req.url.split('?')[0]; if (u === '/') u = '/parent.html';
	const fp = path.join(DIR, u);
	fs.readFile(fp, (err, data) => {
		if (err) { res.writeHead(404); res.end('nf'); return; }
		res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
		res.end(data);
	});
});

(async () => {
	await new Promise(r => server.listen(0, '127.0.0.1', r));
	const port = server.address().port;
	const chrome = findChrome();
	if (!chrome) { console.log(JSON.stringify({ error: 'no chromium' })); process.exit(1); }
	const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
	const out = {};
	try {
		const p = await browser.newPage();
		const errs = [];
		p.on('pageerror', e => errs.push(String(e)));
		await p.goto(`http://127.0.0.1:${port}/parent.html`);
		// Wait for the PARENT to detect + patch fx in the child.
		let ok = true;
		try { await p.waitForFunction('window.__noAnimPatched === true', null, { timeout: 8000 }); }
		catch (e) { ok = false; }
		out.patchedMarkerWait = ok;
		out.diag = await p.evaluate(() => (typeof window.__noAnimDiag === 'function') ? window.__noAnimDiag() : null);
		// Now verify the CHILD's fx is really patched and instant.
		out.child = await p.evaluate(() => {
			const R = {};
			const kid = document.getElementById('kid');
			let w;
			try { w = kid.contentWindow; } catch (e) { return { error: 'cross-origin: ' + e }; }
			R.fxPresent = typeof w.fx === 'function';
			R.speeds = R.fxPresent ? { slow: w.fx.SPEEDS.slow, fast: w.fx.SPEEDS.fast, def: w.fx.SPEEDS._default } : null;
			R.chainPatched = false;
			if (R.fxPresent) {
				try { const proto = Object.getPrototypeOf(w.fx(w.document.createElement('i'))); R.chainPatched = !!(proto && proto.__noAnimPatched); } catch (e) {}
				// drive a real animation in the child and confirm it lands instantly
				try {
					w.__t = false;
					w.fx('#box').transition({ x: 100 }, 5000, function () { w.__t = true; });
				} catch (e) { R.fxDriveError = String(e); }
			}
			return R;
		});
		await p.waitForTimeout(200);
		out.childDone = await p.evaluate(() => {
			try {
				const w = document.getElementById('kid').contentWindow;
				return { callbackRan: w.__t === true, transform: w.document.getElementById('box').style.transform };
			} catch (e) { return { error: String(e) }; }
		});
		out.pageErrors = errs;
	} finally {
		await browser.close();
		server.close();
	}
	console.log(JSON.stringify(out, null, 2));
})().catch(e => { console.log(JSON.stringify({ fatal: String(e) })); server.close(); process.exit(1); });