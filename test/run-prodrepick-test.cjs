#!/usr/bin/env node
// v2.9.2 production auto re-pick test. The fixture mirrors the REAL game's
// production panel lifecycle (verified against the cached game source):
//   - the ship list (#production_list_container .selectionitem > img with
//     alt/title = definitionName, src = images/icons/production/<id>.jpg) is
//     rendered ON LOAD, but the selected-ship state resets to 0 every load;
//   - the ORDER button's onclick is attached ONLY by productionItemClick (a
//     ship click) via activateProductionOrderButton, and only when the ship is
//     available AND resources suffice — otherwise the handler is nulled and the
//     cost buttons hidden (deactivateProductionOrderButton);
//   - so after a refresh the ORDER button is DEAD and a queued production item
//     can never fire. The fix: at drag time capture the selected ship; at tick
//     time re-click the ship's list entry (synchronously re-activating ORDER,
//     no server calls), then click ORDER.
// Flow: select ship -> drag ORDER into the queue -> assert the captured repPick
// -> reload (button dead again) -> tick -> the re-pick must wake ORDER, the
// call must fire, the item auto-removes, and lastItems must carry
// repick:'ok'. Plus: insufficient resources after reload (re-pick ok but ORDER
// stays dead -> item kept), ship-not-found (repick:'not-found'), and a
// non-production control item (no repick fields at all).
const path = require('path');
const fs = require('fs');
const http = require('http');
const { chromium, findChrome } = require('./harness-env.cjs');

const USERSCRIPT = fs.readFileSync(path.join(__dirname, '..', 'ad2460-no-anim.user.js'), 'utf8');

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>prodrepick fixture</title>
<style>body{font-family:system-ui;margin:0;background:#101418;color:#ccc}
.fakebtn{display:inline-block;margin:10px;padding:8px 14px;background:#1d2f3d;border:1px solid #2c3e50;color:#dce8f0;cursor:pointer}
.selectionitem{display:inline-block;margin:4px;cursor:pointer}
.costbutton,.costbutton5,.costbutton10,.disablebutton{display:inline-block;margin:6px;padding:8px 14px;background:#1d2f3d;border:1px solid #2c3e50;color:#dce8f0;cursor:pointer}</style></head><body>
<button id="btn-nav" class="fakebtn">MISSIONS</button>
<div id="prod_panel" style="margin:10px;padding:8px;border:1px dashed #345">
  <div id="production_sidepanel">
    <div id="production_selected_ship_stat_shipname"></div>
  </div>
  <div id="production_list_container"></div>
  <div id="prodcost" style="display:none">
    <div id="prodcostbutton" class="costbutton" style="display:none"><span class="buttontext">ORDER</span></div>
    <div id="prodcostbutton5" class="costbutton5" style="display:none"><span class="buttontext">ORDER X5</span></div>
    <div id="prodcostbutton10" class="costbutton10" style="display:none"><span class="buttontext">ORDER X10</span></div>
    <div id="prod_disablebutton" class="disablebutton" style="display:none"><span class="buttontext">N/A</span></div>
  </div>
</div>
<script>
  window.__order = [];
  window.__apiCalls = [];
  window.__counters = {};
  window.__pickCount = 0;
  window.__fire = function (name) {
    window.__counters[name] = (window.__counters[name] || 0) + 1;
    window.__order.push(name);
  };
  window.__resources = { h: 500, n: 500, s: 500, i: 500 };
  // the game's runtime-only selection state — resets to 0 on EVERY load
  window.game = { homeworldSelectedItems: { production: 0 } };
  window.SHIPS = [
    { id: 401, name: 'Storm Fighter', cls: 'Fighter',  vtype: 'Normal', available: true,  cost: { h: 20, n: 30, s: 10, i: 0 } },
    { id: 402, name: 'Interceptor',   cls: 'Frigate',  vtype: 'Normal', available: true,  cost: { h: 40, n: 40, s: 20, i: 5 } },
    { id: 403, name: 'Colony Ship',   cls: 'Freighter', vtype: 'Normal', available: false, cost: { h: 10, n: 10, s: 10, i: 10 } }
  ];
  function $(id) { return document.getElementById(id); }
  function show(el) { if (el) { el.style.display = ''; } }
  function hide(el) { if (el) { el.style.display = 'none'; } }
  // fake game api: REAL fetches to /api/* so Resource Timing sees them
  // (200 by default, 400 for paths containing 'fail')
  window.api = {
    get: function (p) { return __apiCall('GET', p); },
    post: function (p, b) { return __apiCall('POST', p); },
    put: function (p, b) { return __apiCall('PUT', p); },
    del: function (p) { return __apiCall('DELETE', p); }
  };
  function __apiCall(method, p) {
    window.__apiCalls.push(method + ' ' + p);
    try { return fetch('/api' + p, { method: method }); } catch (e) { return Promise.resolve({ data: {} }); }
  }
  // game_homeworld.js productionItemClick: selects the ship, fills the panel,
  // and arms/disarms the ORDER buttons. NO server calls (verified in source).
  window.productionItemClick = function (id) {
    var item = null;
    for (var i = 0; i < window.SHIPS.length; i++) { if (window.SHIPS[i].id === id) { item = window.SHIPS[i]; break; } }
    if (!item) { return; } // the real loop matches nothing -> nothing happens
    window.__pickCount++;
    window.game.homeworldSelectedItems.production = id;
    var label = item.name;
    if (item.id === 402 || item.id === 404 || item.id === 406) { label += ' drone'; }
    else if (item.vtype === 'Normal' && (item.cls === 'Fighter' || item.cls === 'Corvette')) { label += ' wing'; }
    $('production_selected_ship_stat_shipname').textContent = label;
    var r = window.__resources;
    var enough = r.h >= item.cost.h && r.n >= item.cost.n && r.s >= item.cost.s && r.i >= item.cost.i;
    if (item.available && enough) { window.activateProductionOrderButton(item); }
    else { window.deactivateProductionOrderButton(item.available ? 'Insufficient resources' : 'Requirements not met.'); }
  };
  window.activateProductionOrderButton = function (item) {
    var minor = item.cls === 'Fighter' || item.cls === 'Corvette';
    [['prodcostbutton', 1], ['prodcostbutton5', minor ? 10 : 5], ['prodcostbutton10', minor ? 25 : 10]].forEach(function (pair) {
      var b = $(pair[0]);
      b.onclick = function () {
        window.__fire('PROD ORDER ' + item.name + ' x' + pair[1]);
        window.api.post('/production-queue', { id: item.id, count: pair[1] });
      };
    });
    show($('prodcost')); show($('prodcostbutton')); show($('prodcostbutton5')); show($('prodcostbutton10'));
    hide($('prod_disablebutton'));
  };
  window.deactivateProductionOrderButton = function (msg) {
    $('prodcostbutton').onclick = null;
    $('prodcostbutton5').onclick = null;
    $('prodcostbutton10').onclick = null;
    show($('prodcost'));
    hide($('prodcostbutton')); hide($('prodcostbutton5')); hide($('prodcostbutton10'));
    show($('prod_disablebutton'));
    var t = $('prod_disablebutton').querySelector('.buttontext');
    if (t) { t.textContent = msg; }
  };
  // the list is rendered ON LOAD (rebuilt every refresh), entries are
  // .selectionitem divs whose onclick is productionItemClick(id)
  window.renderProductionitems = function () {
    var c = $('production_list_container');
    c.innerHTML = '';
    window.SHIPS.forEach(function (item) {
      var e = document.createElement('div');
      e.className = 'selectionitem';
      e.onclick = window.productionItemClick.bind(null, item.id);
      var img = document.createElement('img');
      img.className = 'selectionitem_img';
      img.src = 'images/icons/production/' + item.id + '.jpg';
      img.title = item.name + '\\nRight-click to open unit info window.\\nCTRL+Rightclick to open second unit info window for comparison.';
      img.alt = item.name;
      img.width = 40; img.height = 40;
      e.appendChild(img);
      c.appendChild(e);
    });
  };
  // like the game's updateResources(): re-check the current selection
  window.__setResources = function (r) {
    window.__resources = r;
    if (window.game.homeworldSelectedItems.production > 0) {
      window.productionItemClick(window.game.homeworldSelectedItems.production);
    }
  };
  document.getElementById('btn-nav').onclick = function () { window.__fire('MISSIONS'); };
  // boot: render the list, then the game's load-time reselect — which matches
  // NOTHING (selection is 0) so ORDER stays dead. This is the bug the fix targets.
  window.renderProductionitems();
  window.productionItemClick(window.game.homeworldSelectedItems.production);
</script>
</body></html>`;

// 1x1 transparent GIF so the ship icons load (their src is the re-pick's primary match key)
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

const server = http.createServer((req, res) => {
  if (req.url.indexOf('/api/') === 0) {
    const fail = req.url.indexOf('fail') !== -1;
    res.writeHead(fail ? 400 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: fail ? { error: 'fixture failure' } : {} }));
    return;
  }
  if (req.url.indexOf('/images/icons/production/') === 0) {
    res.writeHead(200, { 'Content-Type': 'image/gif' });
    res.end(GIF);
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(PAGE);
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

async function slotRows(p) {
  return p.evaluate(() => Array.from(document.querySelectorAll('#omniq-slots .omniq-slot')).map(r => ({
    filled: r.classList.contains('filled'),
    name: r.querySelector('.omniq-name').textContent
  })));
}

const STORE_KEY = 'ad2460-liteUI.omniq.v1';

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const chrome = findChrome();
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const out = {};
  const checks = {};
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errs = [];
    p.on('pageerror', e => errs.push(String(e)));
    await p.addInitScript({ content: USERSCRIPT });
    await p.goto(`http://127.0.0.1:${port}/`);
    await p.waitForSelector('#omniq-win', { timeout: 5000 });
    await p.waitForSelector('#production_list_container .selectionitem', { timeout: 5000 });

    // pause the automatic tick so only manual ticks run (deterministic)
    await p.evaluate(() => {
      const s = document.getElementById('omniq-tickslider');
      s.value = '0';
      s.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await p.waitForTimeout(60);

    // 1) fresh load: list rendered, selection 0, ORDER dead + hidden
    out.initial = await p.evaluate(() => ({
      ships: document.querySelectorAll('#production_list_container .selectionitem').length,
      orderDead: document.getElementById('prodcostbutton').onclick === null,
      prodcostHidden: document.getElementById('prodcost').style.display === 'none',
      shipname: document.getElementById('production_selected_ship_stat_shipname').textContent,
      pickCount: window.__pickCount
    }));
    checks.initialDeadButton = out.initial.ships === 3 && out.initial.orderDead && out.initial.prodcostHidden && out.initial.pickCount === 0;

    // 2) select Storm Fighter (real click on the list entry — the Fighter class
    //    gets the " wing" suffix in the panel, which the capture must strip)
    await p.click('#production_list_container .selectionitem');
    out.afterSelect = await p.evaluate(() => ({
      shipname: document.getElementById('production_selected_ship_stat_shipname').textContent,
      orderLive: typeof document.getElementById('prodcostbutton').onclick === 'function',
      prodcostVisible: document.getElementById('prodcost').style.display !== 'none',
      pickCount: window.__pickCount
    }));
    checks.selectArmsOrder = out.afterSelect.shipname === 'Storm Fighter wing' && out.afterSelect.orderLive && out.afterSelect.prodcostVisible;

    // 3) drag the ORDER button into the queue -> repPick captured
    const w = await p.locator('#omniq-win').boundingBox();
    await longPressDrag(p, '#prodcostbutton .buttontext', w.x + w.width / 2, w.y + w.height / 2);
    await p.waitForTimeout(800); // drop probe settles
    out.afterDrag = {
      rows: (await slotRows(p)).filter(r => r.filled).map(r => r.name),
      repPick: await p.evaluate((k) => {
        const s = JSON.parse(localStorage.getItem(k));
        return s.slots[0] ? s.slots[0].repPick : null;
      }, STORE_KEY)
    };
    checks.capture = out.afterDrag.rows.length === 1 &&
      out.afterDrag.repPick && out.afterDrag.repPick.kind === 'production' &&
      out.afterDrag.repPick.ship === 'Storm Fighter' &&
      /images\/icons\/production\/401\.jpg$/.test(out.afterDrag.repPick.icon || '');

    // 4) reload: the game resets the selection and re-renders the list — the
    //    ORDER button is DEAD again. This is the state the old version couldn't survive.
    await p.reload();
    await p.waitForSelector('#omniq-win', { timeout: 5000 });
    await p.waitForSelector('#production_list_container .selectionitem', { timeout: 5000 });
    await p.waitForTimeout(150);
    out.afterReload = await p.evaluate((k) => {
      const s = JSON.parse(localStorage.getItem(k));
      return {
        ships: document.querySelectorAll('#production_list_container .selectionitem').length,
        orderDead: document.getElementById('prodcostbutton').onclick === null,
        shipname: document.getElementById('production_selected_ship_stat_shipname').textContent,
        pickCount: window.__pickCount,
        repPickPersisted: s.slots[0] ? s.slots[0].repPick : null
      };
    }, STORE_KEY);
    checks.reloadDeadButton = out.afterReload.orderDead && out.afterReload.shipname === '' &&
      out.afterReload.pickCount === 0 && out.afterReload.repPickPersisted &&
      out.afterReload.repPickPersisted.ship === 'Storm Fighter';

    // 5) the tick: re-pick clicks the ship (re-arming ORDER), then ORDER fires.
    //    Exactly ONE api call — the re-pick itself must not pollute attribution.
    await p.evaluate(() => { window.__order.length = 0; window.__apiCalls.length = 0; });
    await p.evaluate(() => window.__omniq.tick());
    await p.waitForTimeout(2900); // 1 step (480) + classify (1300) + removal flash (700)
    out.repickTick = {
      order: await p.evaluate(() => window.__order.slice()),
      apiCalls: await p.evaluate(() => window.__apiCalls.slice()),
      pickCount: await p.evaluate(() => window.__pickCount),
      shipname: await p.evaluate(() => document.getElementById('production_selected_ship_stat_shipname').textContent),
      lastItems: await p.evaluate(() => window.__omniq.state().lastItems),
      slots: await p.evaluate(() => window.__omniq.state().slots),
      rows: (await slotRows(p)).filter(r => r.filled).map(r => r.name)
    };
    checks.repickFires = out.repickTick.order.length === 1 &&
      /^PROD ORDER Storm Fighter x1$/.test(out.repickTick.order[0]) &&
      out.repickTick.apiCalls.length === 1 && out.repickTick.apiCalls[0] === 'POST /production-queue' &&
      out.repickTick.pickCount === 1 && out.repickTick.shipname === 'Storm Fighter wing';
    checks.repickAutoRemoves = out.repickTick.slots === 0 && out.repickTick.rows.length === 0 &&
      out.repickTick.lastItems.length === 1 &&
      out.repickTick.lastItems[0].outcome === 'removed' &&
      out.repickTick.lastItems[0].repick === 'ok' &&
      out.repickTick.lastItems[0].repickShip === 'Storm Fighter';

    // 6) insufficient resources after reload: drag again (ORDER live), reload,
    //    drain resources, tick -> the re-pick clicks the ship but ORDER stays
    //    DEAD (not enough resources) -> no call, item KEPT, repick 'ok'.
    await p.click('#production_list_container .selectionitem'); // re-arm (ship still selected)
    const w2 = await p.locator('#omniq-win').boundingBox();
    await longPressDrag(p, '#prodcostbutton .buttontext', w2.x + w2.width / 2, w2.y + w2.height / 2);
    await p.waitForTimeout(800);
    await p.reload();
    await p.waitForSelector('#omniq-win', { timeout: 5000 });
    await p.waitForTimeout(150);
    await p.evaluate(() => { window.__setResources({ h: 0, n: 0, s: 0, i: 0 }); window.__order.length = 0; window.__apiCalls.length = 0; });
    await p.evaluate(() => window.__omniq.tick());
    await p.waitForTimeout(2400); // no removal: 1 step + classify only
    out.poorTick = {
      order: await p.evaluate(() => window.__order.slice()),
      apiCalls: await p.evaluate(() => window.__apiCalls.slice()),
      pickCount: await p.evaluate(() => window.__pickCount),
      orderDead: await p.evaluate(() => document.getElementById('prodcostbutton').onclick === null),
      lastItems: await p.evaluate(() => window.__omniq.state().lastItems),
      slots: await p.evaluate(() => window.__omniq.state().slots),
      rows: (await slotRows(p)).filter(r => r.filled).map(r => r.name)
    };
    checks.poorKeptItem = out.poorTick.order.length === 0 && out.poorTick.apiCalls.length === 0 &&
      out.poorTick.pickCount === 1 && out.poorTick.orderDead && out.poorTick.slots === 1 &&
      out.poorTick.lastItems.length === 1 &&
      out.poorTick.lastItems[0].outcome === 'unknown' &&
      out.poorTick.lastItems[0].repick === 'ok' &&
      out.poorTick.lastItems[0].repickShip === 'Storm Fighter';

    // 7) ship not found (renamed/filtered out of the list): repick 'not-found',
    //    item kept, no calls. Simulated by editing the stored repPick — BOTH
    //    the name and the icon must miss (icon is the primary match key, and a
    //    real not-found means the entry is gone from the list entirely).
    await p.evaluate((k) => {
      const s = JSON.parse(localStorage.getItem(k));
      if (s.slots[0] && s.slots[0].repPick) { s.slots[0].repPick.ship = 'Ghost Ship'; s.slots[0].repPick.icon = null; }
      localStorage.setItem(k, JSON.stringify(s));
    }, STORE_KEY);
    await p.reload();
    await p.waitForSelector('#omniq-win', { timeout: 5000 });
    await p.waitForTimeout(150);
    await p.evaluate(() => { window.__order.length = 0; window.__apiCalls.length = 0; });
    await p.evaluate(() => window.__omniq.tick());
    await p.waitForTimeout(2400);
    out.missingTick = {
      order: await p.evaluate(() => window.__order.slice()),
      pickCount: await p.evaluate(() => window.__pickCount),
      lastItems: await p.evaluate(() => window.__omniq.state().lastItems),
      slots: await p.evaluate(() => window.__omniq.state().slots)
    };
    checks.missingKeptItem = out.missingTick.order.length === 0 && out.missingTick.pickCount === 0 &&
      out.missingTick.slots === 1 && out.missingTick.lastItems.length === 1 &&
      out.missingTick.lastItems[0].outcome === 'unknown' &&
      out.missingTick.lastItems[0].repick === 'not-found' &&
      out.missingTick.lastItems[0].repickShip === 'Ghost Ship';

    // 8) control: a NON-production item carries no repPick and ticks as before
    //    (fires via its own handler, no repick fields in lastItems).
    await p.click('#omniq-clear');
    await p.waitForTimeout(60);
    const w3 = await p.locator('#omniq-win').boundingBox();
    await longPressDrag(p, '#btn-nav', w3.x + w3.width / 2, w3.y + w3.height / 2);
    await p.waitForTimeout(500);
    await p.reload();
    await p.waitForSelector('#omniq-win', { timeout: 5000 });
    await p.waitForTimeout(150);
    await p.evaluate(() => { window.__order.length = 0; });
    await p.evaluate(() => window.__omniq.tick());
    await p.waitForTimeout(2000); // step (120) + classify (1300) — MISSIONS has no call -> 'unknown', kept
    out.controlTick = {
      order: await p.evaluate(() => window.__order.slice()),
      lastItems: await p.evaluate(() => window.__omniq.state().lastItems),
      slots: await p.evaluate(() => window.__omniq.state().slots)
    };
    checks.controlUnaffected = out.controlTick.order.length === 1 && out.controlTick.order[0] === 'MISSIONS' &&
      out.controlTick.lastItems.length === 1 && out.controlTick.lastItems[0].outcome === 'unknown' &&
      !('repick' in out.controlTick.lastItems[0]) && !('repickShip' in out.controlTick.lastItems[0]) &&
      out.controlTick.slots === 1;

    out.checks = checks;
    out.pass = Object.keys(checks).every(k => checks[k]) && errs.length === 0;
    out.pageErrors = errs;
  } finally {
    await browser.close();
    server.close();
  }
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.pass ? 0 : 1);
})().catch(e => { console.log(JSON.stringify({ fatal: String(e) })); server.close(); process.exit(1); });