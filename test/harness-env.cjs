#!/usr/bin/env node
// Shared harness environment: locates playwright-core and a Chromium binary.
//
// The harnesses in this directory were built inside the OpenChamber sandbox,
// where playwright-core lives in /home/openchamber/browser-sim/node_modules and
// the Chromium binary comes from the Playwright browser cache. Those locations
// are the defaults below, but every one can be overridden with environment
// variables so the harnesses run on any machine:
//
//   BROWSER_SIM_BASE  directory whose node_modules/ contains playwright-core
//                     (default: /home/openchamber/browser-sim)
//   PLAYWRIGHT_CACHE  directory containing chromium-<n>/chrome-linux64/chrome
//                     (default: /home/openchamber/.cache/ms-playwright)
//   CHROME_PATH       explicit Chromium/Chrome executable — skips the cache search
//
// The libdeps/fonts.conf entries are sandbox-only shared-library workarounds;
// they are applied only when present and are harmless elsewhere.
const path = require('path');
const fs = require('fs');

const BASE = process.env.BROWSER_SIM_BASE || '/home/openchamber/browser-sim';
const CACHE = process.env.PLAYWRIGHT_CACHE || '/home/openchamber/.cache/ms-playwright';

const LIBDIR = path.join(BASE, 'libdeps', 'usr', 'lib', 'x86_64-linux-gnu');
const FONT_CONF = path.join(BASE, 'etc', 'fonts.conf');
process.env.LD_LIBRARY_PATH = LIBDIR + (process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : '');
if (fs.existsSync(FONT_CONF)) process.env.FONTCONFIG_FILE = FONT_CONF;

function findChrome() {
	if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) { return process.env.CHROME_PATH; }
	let builds = [];
	try { builds = fs.readdirSync(CACHE).filter(d => /^chromium-\d+$/.test(d)).sort().reverse(); } catch {}
	for (const b of builds) {
		const p = path.join(CACHE, b, 'chrome-linux64', 'chrome');
		if (fs.existsSync(p)) return p;
	}
	return null;
}

const { chromium } = require(path.join(BASE, 'node_modules', 'playwright-core'));

module.exports = { chromium, findChrome, BASE, CACHE };