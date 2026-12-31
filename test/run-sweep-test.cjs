#!/usr/bin/env node
// Sweep-path test (faithful): animations are created via the Animation constructor,
// which BYPASSES the userscript's Element.prototype.animate WAAPI hook — so they
// genuinely run (60s) and only document.getAnimations()+finish() can end them.
// This exercises the sweep code the same way the content-script world does.
const path = require('path');
const fs = require('fs');
const http = require('http');
const { chromium, findChrome } = require('./harness-env.cjs');

const USERSCRIPT = fs.readFileSync(path.join(__dirname, '..', 'ad2460-no-anim.user.js'), 'utf8');
const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<div id="box" style="position:absolute;left:0;top:0;width:50px;height:50px;background:red;"></div>
<button id="btn" style="position:absolute;left:0;top:100px;">go</button>
<script>
  // Build a 60s animation via the constructor (NOT el.animate) so the userscript's
  // WAAPI hook cannot zero it. Only the sweep can finish it.
  window.__mk = function (tag) {
    var kf = [ { transform: 'translateX(0px)', opacity: '1' }, { transform: 'translateX(300px)', opacity: '0' } ];
    var effect = new KeyframeEffect(document.getElementById('box'), kf, { duration: 60000, fill: 'forwards', easing: 'linear' });
    var a = new Animation(effect, document.timeline);
    a.onfinish = function () { window['__' + tag + 'Finished'] = true; };
    a.play();
    return a;
  };
  window.__first = window.__mk('first');
  document.getElementById('btn').addEventListener('click', function () { window.__clicked = window.__mk('clicked'); });
</script>
</body></html>`;

const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(PAGE); });

(async () => {
	await new Promise(r => server.listen(0, '127.0.0.1', r));
	const port = server.address().port;
	const chrome = findChrome();
	const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
	const out = {};
	try {
		const p = await browser.newPage();
		const errs = [];
		p.on('pageerror', e => errs.push(String(e)));
		await p.addInitScript({ content: USERSCRIPT });
		await p.goto(`http://127.0.0.1:${port}/`);

		// sanity: the constructor animation is genuinely RUNNING (hook did not zero it)
		out.runningAtStart = await p.evaluate(() => ({
			playState: window.__first.playState,
			nAnims: document.getAnimations().length
		}));

		// 1) baseline sweep (250ms poll) should end the load-time animation.
		await p.waitForTimeout(600);
		out.afterBaseline = await p.evaluate(() => ({
			transform: getComputedStyle(document.getElementById('box')).transform,
			opacity: getComputedStyle(document.getElementById('box')).opacity,
			firstFinished: window.__firstFinished === true,
			diag: window.__noAnimDiag ? window.__noAnimDiag() : null
		}));

		// 2) interaction burst: click -> new constructor animation -> burst finishes it fast.
		await p.click('#btn');
		await p.waitForTimeout(120);
		out.afterClick = await p.evaluate(() => ({
			clickedTransform: getComputedStyle(document.getElementById('box')).transform,
			clickedFinished: window.__clickedFinished === true,
			clickedPlayState: window.__clicked ? window.__clicked.playState : 'n/a',
			animationsFinished: window.__noAnimDiag ? window.__noAnimDiag().animationsFinished : -1
		}));

		out.pageErrors = errs;
	} finally {
		await browser.close();
		server.close();
	}
	console.log(JSON.stringify(out, null, 2));
})().catch(e => { console.log(JSON.stringify({ fatal: String(e) })); server.close(); process.exit(1); });