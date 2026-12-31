#!/usr/bin/env node
// Fetches the two AD2460 client modules the fx-path harnesses need (fx.js,
// dom.js) from the live site into test/ and test/frame/.
//
// These files belong to the game (ad2460.com) and are intentionally NOT
// committed to this repo — see test/NOTICE.md. Run this script once before
// executing run-test.cjs / run-frame-test.cjs; the downloaded copies are
// gitignored.
//
//   node test/fetch-fixtures.cjs
//
// Override the source with AD2460_BASE_URL if the site moves (default:
// https://www.ad2460.com).
const fs = require('fs');
const path = require('path');

const BASE_URL = process.env.AD2460_BASE_URL || 'https://www.ad2460.com';
const MODULES = ['fx.js', 'dom.js'];
const TARGETS = [__dirname, path.join(__dirname, 'frame')];

(async () => {
	for (const m of MODULES) {
		const url = BASE_URL.replace(/\/$/, '') + '/javascript/' + m;
		const r = await fetch(url);
		if (!r.ok) { throw new Error(url + ' -> HTTP ' + r.status); }
		const buf = Buffer.from(await r.arrayBuffer());
		if (buf.length < 1000) { throw new Error(url + ' -> suspiciously small response (' + buf.length + ' bytes)'); }
		for (const t of TARGETS) { fs.writeFileSync(path.join(t, m), buf); }
		console.log(m + ': ' + buf.length + ' bytes -> ' + TARGETS.length + ' locations');
	}
	console.log('fixtures ready — run the harnesses: node test/run-test.cjs');
})().catch(e => { console.error('fetch-fixtures failed:', (e && e.message) || e); process.exit(1); });