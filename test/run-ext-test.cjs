#!/usr/bin/env node
// Load a real MV3 extension (content script = isolated world) and check whether
// the content script can see + finish WAAPI animations created by the page world.
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const { chromium, findChrome } = require('./harness-env.cjs');

const DIR = path.join(__dirname, 'ext-test');
const server = http.createServer((req, res) => {
	let u = req.url.split('?')[0]; if (u === '/') u = '/page.html';
	const fp = path.join(DIR, u);
	fs.readFile(fp, (err, data) => {
		if (err) { res.writeHead(404); res.end('nf'); return; }
		res.writeHead(200, { 'Content-Type': 'text/html' });
		res.end(data);
	});
});

(async () => {
	await new Promise(r => server.listen(0, '127.0.0.1', r));
	const port = server.address().port;
	const chrome = findChrome();
	const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad2460-ext-profile-'));
	// Extensions need a persistent context; use new headless which supports them.
	const ctx = await chromium.launchPersistentContext(userDataDir, {
		executablePath: chrome,
		headless: true,
		args: [
			'--no-sandbox', '--disable-dev-shm-usage',
			'--disable-extensions-except=' + path.join(DIR, 'ext'),
			'--load-extension=' + path.join(DIR, 'ext'),
		],
	});
	const out = {};
	try {
		const p = await ctx.newPage();
		await p.goto(`http://127.0.0.1:${port}/page.html`);
		// wait for the content script to write its report
		let report = null;
		try {
			await p.waitForFunction(() => document.documentElement.hasAttribute('data-report'), null, { timeout: 6000 });
			report = await p.evaluate(() => JSON.parse(document.documentElement.getAttribute('data-report')));
		} catch (e) { report = { error: 'no report: ' + String(e) }; }
		out.contentScriptReport = report;
		// page-world view: did the animation exist, and did onfinish fire?
		out.pageWorld = await p.evaluate(() => ({
			pageAnimCount: window.__pageAnimCount,
			pageFinished: window.__pageFinished,
			currentTransform: getComputedStyle(document.getElementById('box')).transform,
		}));
	} finally {
		await ctx.close();
		server.close();
		try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
	}
	console.log(JSON.stringify(out, null, 2));
})().catch(e => { console.log(JSON.stringify({ fatal: String(e) })); server.close(); process.exit(1); });