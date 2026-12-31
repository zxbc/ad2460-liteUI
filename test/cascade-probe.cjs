#!/usr/bin/env node
// Probe: (1) does CSS !important override a running WAAPI animation?
// (2) does el.getAnimations() see + cancel WAAPI animations?
// (3) does forcing inline style beat a running WAAPI animation?
const path = require('path');
const fs = require('fs');
const { chromium, findChrome } = require('./harness-env.cjs');

(async () => {
	const chrome = findChrome();
	const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
	const p = await browser.newPage();
	await p.setContent(`<!doctype html><html><head><style>
		#pin { transform: none !important; opacity: 1 !important; }
	</style></head><body>
		<div id="anim" style="position:absolute;left:0;top:0;width:50px;height:50px;background:red;"></div>
		<div id="pin"  style="position:absolute;left:0;top:100px;width:50px;height:50px;background:blue;"></div>
	</body></html>`);

	const out = await p.evaluate(async () => {
		const R = {};
		const anim = document.getElementById('anim');
		const pin = document.getElementById('pin');

		// Start a long WAAPI animation on both (transform + opacity).
		const kf = [{ transform: 'translateX(0px)', opacity: '1' }, { transform: 'translateX(200px)', opacity: '0' }];
		const opts = { duration: 5000, fill: 'forwards', easing: 'linear' };
		anim.animate(kf, opts);
		pin.animate(kf, opts);

		const wait = (ms) => new Promise(r => setTimeout(r, ms));
		await wait(500); // let both get ~10% through

		// (1) computed transform/opacity mid-animation
		const csAnim = getComputedStyle(anim);
		const csPin = getComputedStyle(pin);
		R.midAnimation = {
			animTransform: csAnim.transform, animOpacity: csAnim.opacity,
			pinTransform: csPin.transform, pinOpacity: csPin.opacity
		};

		// (2) getAnimations() visibility + cancel
		R.animGetAnimations = anim.getAnimations().length;
		R.pinGetAnimations = pin.getAnimations().length;
		try { anim.getAnimations().forEach(a => a.cancel()); } catch (e) { R.cancelError = String(e); }
		await wait(50);
		const csAnimAfterCancel = getComputedStyle(anim);
		R.afterCancel = { animTransform: csAnimAfterCancel.transform, animOpacity: csAnimAfterCancel.opacity };

		// (3) does forcing inline style beat a running WAAPI animation? start a new one
		const anim2 = document.getElementById('anim');
		anim2.animate(kf, opts);
		await wait(50);
		anim2.style.transform = 'translateX(0px)';
		anim2.style.opacity = '1';
		await wait(400);
		const csInline = getComputedStyle(anim2);
		R.inlineForced = { transform: csInline.transform, opacity: csInline.opacity };

		return R;
	});
	console.log(JSON.stringify(out, null, 2));
	await browser.close();
})().catch(e => { console.log(JSON.stringify({ fatal: String(e) })); process.exit(1); });