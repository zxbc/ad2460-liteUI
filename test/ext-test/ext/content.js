// Runs in the ISOLATED content-script world (MV3 default).
// Can we see + finish WAAPI animations created by the PAGE world?
(function () {
	function report(R) { try { document.documentElement.setAttribute('data-report', JSON.stringify(R)); } catch (e) {} }
	function run() {
		if (document.documentElement.hasAttribute('data-report')) { return; }
		var R = { ran: true, readyState: document.readyState, hasBox: false, nAnims: -1, getAnimsErr: null, finishErr: null, transformBefore: null, transformAfter: null };
		var box = document.getElementById('box');
		R.hasBox = !!box;
		if (!box) { report(R); return; }
		var anims = [];
		try { anims = box.getAnimations(); } catch (e) { R.getAnimsErr = String(e); }
		R.nAnims = anims.length;
		R.transformBefore = getComputedStyle(box).transform;
		if (anims.length) { try { anims.forEach(function (a) { a.finish(); }); } catch (e) { R.finishErr = String(e); } }
		setTimeout(function () {
			R.transformAfter = getComputedStyle(box).transform;
			report(R);
		}, 60);
	}
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', run);
		setTimeout(function () { if (!document.documentElement.hasAttribute('data-report')) { run(); } }, 1000);
	} else { run(); }
})();