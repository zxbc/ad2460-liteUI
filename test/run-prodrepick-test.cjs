#!/usr/bin/env node
// v2.9.2/v2.10.0 selection auto re-pick test. The fixture mirrors the REAL
// game's four order-panel lifecycles (verified against the cached game
// source):
//   - lists are rendered ON LOAD, but the selection state resets to 0 every
//     load — so the order buttons are DEAD after a refresh;
//   - production: onclick lives on #prodcostbutton[5|10], armed by
//     productionItemClick (ship click), deactivated to onclick=null;
//   - research/development/facility: onclick lives on #rescost / #devcost /
//     #faccost themselves, armed by researchItemClick / developmentItemClick /
//     facilityItemClick (via facilityContainerClick(rootId, buildingId)),
//     deactivated to an error-box handler;
//   - none of the item-click handlers makes a server call (verified), so the
//     re-pick never pollutes tick attribution.
// The fix: at drag time capture WHICH item was selected ({kind, name, icon});
// at tick time re-click that item's list entry (synchronously re-arming the
// button), then click the button.
// Flow per panel: select -> drag -> assert captured repPick -> reload (dead
// again) -> tick -> the re-pick wakes the button, the call fires, the item
// auto-removes, lastItems carries repick:'ok' + repickName. Plus: insufficient
// resources (kept), ship-not-found (kept, not-found), a LEGACY v2.9.2 payload
// ({ship:...}) migrated on load, and a non-production control item (no repick
// fields at all). Exits non-zero unless every check passes.
const path = require('path');
const fs = require('fs');
const http = require('http');
const { chromium, findChrome } = require('./harness-env.cjs');

const USERSCRIPT = fs.readFileSync(path.join(__dirname, '..', 'ad2460-no-anim.user.js'), 'utf8');

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>repick fixture</title>
<style>body{font-family:system-ui;margin:0;background:#101418;color:#ccc}
.fakebtn{display:inline-block;margin:10px;padding:8px 14px;background:#1d2f3d;border:1px solid #2c3e50;color:#dce8f0;cursor:pointer}
.selectionitem,.facility_item{display:inline-block;margin:4px;cursor:pointer}
.costbutton,.costbutton5,.costbutton10,.disablebutton{display:inline-block;margin:6px;padding:8px 14px;background:#1d2f3d;border:1px solid #2c3e50;color:#dce8f0;cursor:pointer}
.panel{margin:10px;padding:8px;border:1px dashed #345}</style></head><body>
<button id="btn-nav" class="fakebtn">MISSIONS</button>

<div id="prod_panel" class="panel">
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

<div id="research_panel" class="panel">
  <div id="research_selected_item_stat_researchname"></div>
  <div id="research_list_container"></div>
  <div id="rescost" style="display:none">
    <div class="costbutton" style="display:none"><span class="buttontext">RESEARCH</span></div>
    <div class="disablebutton" style="display:none"><span class="buttontext">N/A</span></div>
  </div>
</div>

<div id="development_panel" class="panel">
  <div id="development_selected_item_stat_developmentname"></div>
  <div id="development_list_container"></div>
  <div id="devcost" style="display:none">
    <div class="costbutton" style="display:none"><span class="buttontext">UPGRADE</span></div>
    <div class="disablebutton" style="display:none"><span class="buttontext">N/A</span></div>
  </div>
</div>

<div id="facility_panel" class="panel">
  <div id="facility_selected_item_stat_facilityname"></div>
  <div id="facility_list_container"></div>
  <div id="faccost" style="display:none">
    <div class="costbutton" style="display:none"><span class="buttontext" id="faccost-text">Upgrade</span></div>
    <div class="disablebutton" style="display:none"><span class="buttontext">N/A</span></div>
  </div>
</div>

<script>
  window.__order = [];
  window.__apiCalls = [];
  window.__counters = {};
  window.__pickCount = 0;   // production selections
  window.__pickR = 0;       // research selections
  window.__pickD = 0;       // development selections
  window.__pickF = 0;       // facility selections
  window.__fire = function (name) {
    window.__counters[name] = (window.__counters[name] || 0) + 1;
    window.__order.push(name);
  };
  window.__resources = { h: 500, n: 500, s: 500, i: 500 };
  // the game's runtime-only selection state — resets to 0 on EVERY load
  window.game = { homeworldSelectedItems: { production: 0, research: 0, development: 0, facility_id: 0, building_id: 0 } };
  window.SHIPS = [
    { id: 401, name: 'Storm Fighter', cls: 'Fighter',  vtype: 'Normal', available: true,  cost: { h: 20, n: 30, s: 10, i: 0 } },
    { id: 402, name: 'Interceptor',   cls: 'Frigate',  vtype: 'Normal', available: true,  cost: { h: 40, n: 40, s: 20, i: 5 } },
    { id: 403, name: 'Colony Ship',   cls: 'Freighter', vtype: 'Normal', available: false, cost: { h: 10, n: 10, s: 10, i: 10 } }
  ];
  window.RESEARCHES = [
    { id: 101, name: 'Quantum Scanning', available: true, cost: { h: 10, n: 10, s: 10, i: 0 } },
    { id: 102, name: 'Laser Technology', available: true, cost: { h: 20, n: 20, s: 5,  i: 0 } }
  ];
  window.DEVELOPMENTS = [
    { id: 201, name: 'Weapons Lab', available: true, cost: { h: 15, n: 15, s: 15, i: 5 } }
  ];
  window.FACILITIES = [
    { root: 301, id: 901, name: 'Metal Store', shortname: 'Metal', level: 1, building: 3011, available: true, cost: { h: 25, n: 25, s: 10, i: 0 } }
  ];
  function $(id) { return document.getElementById(id); }
  function show(el) { if (el) { el.style.display = ''; } }
  function hide(el) { if (el) { el.style.display = 'none'; } }
  function enough(item) {
    var r = window.__resources;
    return r.h >= item.cost.h && r.n >= item.cost.n && r.s >= item.cost.s && r.i >= item.cost.i;
  }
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
  // the game's error box: what a DEACTIVATED research/dev/facility button
  // fires (systemFeedback('Error', ...)); production's deactivate nulls instead
  window.__fakeErrorBox = function () {
    var d = document.createElement('div');
    d.className = 'new_feedback_container';
    d.textContent = 'Fixture error';
    document.body.appendChild(d);
  };

  /* ---------- production (game_homeworld.js productionItemClick) ---------- */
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
    if (item.available && enough(item)) {
      [['prodcostbutton', 1], ['prodcostbutton5', item.cls === 'Fighter' || item.cls === 'Corvette' ? 10 : 5], ['prodcostbutton10', item.cls === 'Fighter' || item.cls === 'Corvette' ? 25 : 10]].forEach(function (pair) {
        var b = $(pair[0]);
        b.onclick = function () {
          window.__fire('PROD ORDER ' + item.name + ' x' + pair[1]);
          window.api.post('/production-queue', { id: item.id, count: pair[1] });
        };
      });
      show($('prodcost')); show($('prodcostbutton')); show($('prodcostbutton5')); show($('prodcostbutton10'));
      hide($('prod_disablebutton'));
    } else {
      $('prodcostbutton').onclick = null; $('prodcostbutton5').onclick = null; $('prodcostbutton10').onclick = null;
      show($('prodcost'));
      hide($('prodcostbutton')); hide($('prodcostbutton5')); hide($('prodcostbutton10'));
      show($('prod_disablebutton'));
      $('prod_disablebutton').querySelector('.buttontext').textContent = item.available ? 'Insufficient resources' : 'Requirements not met.';
    }
  };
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

  /* ---------- research (researchItemClick; onclick on #rescost itself) ---------- */
  window.researchItemClick = function (id) {
    var item = null;
    for (var i = 0; i < window.RESEARCHES.length; i++) { if (window.RESEARCHES[i].id === id) { item = window.RESEARCHES[i]; break; } }
    if (!item) { return; }
    window.__pickR++;
    window.game.homeworldSelectedItems.research = id;
    $('research_selected_item_stat_researchname').textContent = item.name;
    var btn = $('rescost');
    if (item.available && enough(item)) {
      btn.onclick = function () {
        window.__fire('RESEARCH ' + item.name);
        window.api.post('/research-queue', { id: item.id });
      };
      show(btn); show(btn.querySelector('.costbutton')); hide(btn.querySelector('.disablebutton'));
    } else {
      btn.onclick = function () { window.__fakeErrorBox(); };
      show(btn); hide(btn.querySelector('.costbutton')); show(btn.querySelector('.disablebutton'));
      btn.querySelector('.disablebutton .buttontext').textContent = 'N/A';
    }
  };
  window.renderResearchitems = function () {
    var c = $('research_list_container');
    c.innerHTML = '';
    window.RESEARCHES.forEach(function (item) {
      var e = document.createElement('div');
      e.className = 'selectionitem';
      e.id = 'research_' + item.id;
      e.onclick = window.researchItemClick.bind(null, item.id);
      var img = document.createElement('img');
      img.src = 'images/icons/research/' + item.id + '.jpg';
      img.title = item.name;
      img.alt = item.name;
      img.width = 40; img.height = 40;
      e.appendChild(img);
      c.appendChild(e);
    });
  };

  /* ---------- development (developmentItemClick; onclick on #devcost) ---------- */
  window.developmentItemClick = function (id) {
    var item = null;
    for (var i = 0; i < window.DEVELOPMENTS.length; i++) { if (window.DEVELOPMENTS[i].id === id) { item = window.DEVELOPMENTS[i]; break; } }
    if (!item) { return; }
    window.__pickD++;
    window.game.homeworldSelectedItems.development = id;
    $('development_selected_item_stat_developmentname').textContent = item.name;
    var btn = $('devcost');
    if (item.available && enough(item)) {
      btn.onclick = function () {
        window.__fire('DEVELOP ' + item.name);
        window.api.post('/development-queue', { id: item.id });
      };
      show(btn); show(btn.querySelector('.costbutton')); hide(btn.querySelector('.disablebutton'));
    } else {
      btn.onclick = function () { window.__fakeErrorBox(); };
      show(btn); hide(btn.querySelector('.costbutton')); show(btn.querySelector('.disablebutton'));
      btn.querySelector('.disablebutton .buttontext').textContent = 'N/A';
    }
  };
  window.renderDevelopments = function () {
    var c = $('development_list_container');
    c.innerHTML = '';
    window.DEVELOPMENTS.forEach(function (item) {
      var e = document.createElement('div');
      e.className = 'selectionitem';
      e.id = 'development_' + item.id;
      e.onclick = window.developmentItemClick.bind(null, item.id);
      var img = document.createElement('img');
      img.src = 'images/icons/development/' + item.id + '.jpg';
      img.title = item.name;
      img.alt = item.name;
      img.width = 40; img.height = 40;
      e.appendChild(img);
      c.appendChild(e);
    });
  };

  /* ---------- facility (facilityContainerClick(rootId, buildingId);
       onclick on #faccost; name = definitionName + ' Lvl N') ---------- */
  window.facilityContainerClick = function (rootId, buildingId) {
    var item = null;
    for (var i = 0; i < window.FACILITIES.length; i++) { if (window.FACILITIES[i].root === rootId) { item = window.FACILITIES[i]; break; } }
    var btn = $('faccost');
    if (!item) { btn.onclick = null; hide(btn); return; }
    window.__pickF++;
    window.game.homeworldSelectedItems.facility_id = rootId;
    window.game.homeworldSelectedItems.building_id = buildingId;
    $('facility_selected_item_stat_facilityname').textContent = item.name + ' Lvl ' + item.level;
    if (item.available && enough(item)) {
      $('faccost-text').textContent = item.level > 0 ? 'Upgrade' : 'Build';
      btn.onclick = function () {
        window.__fire('FACILITY ' + item.name);
        window.api.post('/facilities/build', { id: item.id });
      };
      show(btn); show(btn.querySelector('.costbutton')); hide(btn.querySelector('.disablebutton'));
    } else {
      btn.onclick = function () { window.__fakeErrorBox(); };
      show(btn); hide(btn.querySelector('.costbutton')); show(btn.querySelector('.disablebutton'));
    }
  };
  window.renderFacilities = function () {
    var c = $('facility_list_container');
    c.innerHTML = '';
    window.FACILITIES.forEach(function (item) {
      var e = document.createElement('div');
      e.className = 'facility_item';
      e.id = 'facility_item_' + item.root;
      e.onclick = window.facilityContainerClick.bind(null, item.root, item.building);
      e.setAttribute('title', item.name);
      e.setAttribute('alt', item.name);
      var img = document.createElement('img');
      img.className = 'facility_item_bg_img';
      img.src = 'images/icons/facility/' + item.root + '.jpg';
      img.width = 40; img.height = 40;
      e.appendChild(img);
      var nf = document.createElement('div'); nf.className = 'facility_item_name_field';
      var nm = document.createElement('div'); nm.className = 'facility_item_name'; nm.textContent = item.shortname;
      nf.appendChild(nm); e.appendChild(nf);
      c.appendChild(e);
    });
  };

  // like the game's updateResources(): re-check the production selection
  window.__setResources = function (r) {
    window.__resources = r;
    if (window.game.homeworldSelectedItems.production > 0) {
      window.productionItemClick(window.game.homeworldSelectedItems.production);
    }
  };

  document.getElementById('btn-nav').onclick = function () { window.__fire('MISSIONS'); };
  // boot: render all four lists, then the game's load-time reselects — which
  // match NOTHING (selections are 0) so every order button stays dead. This
  // is the bug the re-pick targets.
  window.renderProductionitems();
  window.renderResearchitems();
  window.renderDevelopments();
  window.renderFacilities();
  window.productionItemClick(window.game.homeworldSelectedItems.production);
  window.researchItemClick(window.game.homeworldSelectedItems.research);
  window.developmentItemClick(window.game.homeworldSelectedItems.development);
  window.facilityContainerClick(window.game.homeworldSelectedItems.facility_id, window.game.homeworldSelectedItems.building_id);
</script>
</body></html>`;

// 1x1 transparent GIF so the list icons load (their src is the re-pick's primary match key)
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

const server = http.createServer((req, res) => {
  if (req.url.indexOf('/api/') === 0) {
    const fail = req.url.indexOf('fail') !== -1;
    res.writeHead(fail ? 400 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: fail ? { error: 'fixture failure' } : {} }));
    return;
  }
  if (req.url.indexOf('/images/') === 0) {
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

async function dragToWin(p, sel, waitMs) {
  const w = await p.locator('#omniq-win').boundingBox();
  await longPressDrag(p, sel, w.x + w.width / 2, w.y + w.height / 2);
  await p.waitForTimeout(waitMs || 800); // drop probe settles
}

async function reloadPage(p) {
  await p.reload();
  await p.waitForSelector('#omniq-win', { timeout: 5000 });
  await p.waitForTimeout(150);
}

async function tickAndWait(p, ms) {
  await p.evaluate(() => { window.__order.length = 0; window.__apiCalls.length = 0; });
  await p.evaluate(() => window.__omniq.tick());
  await p.waitForTimeout(ms); // removal cases: step (120) + classify (1300) + flash (700)
}

async function slotRows(p) {
  return p.evaluate(() => Array.from(document.querySelectorAll('#omniq-slots .omniq-slot')).map(r => ({
    filled: r.classList.contains('filled'),
    name: r.querySelector('.omniq-name').textContent
  })));
}

const STORE_KEY = 'ad2460-liteUI.omniq.v1';

async function savedSlot(p, idx) {
  return p.evaluate(([k, i]) => {
    const s = JSON.parse(localStorage.getItem(k));
    return s.slots[i] || null;
  }, [STORE_KEY, idx === undefined ? 0 : idx]);
}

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

    // 1) fresh load: all four lists rendered, all order buttons dead + hidden
    out.initial = await p.evaluate(() => ({
      ships: document.querySelectorAll('#production_list_container .selectionitem').length,
      orderDead: document.getElementById('prodcostbutton').onclick === null,
      prodcostHidden: document.getElementById('prodcost').style.display === 'none',
      resDead: document.getElementById('rescost').onclick === null,
      resHidden: document.getElementById('rescost').style.display === 'none',
      devDead: document.getElementById('devcost').onclick === null,
      facDead: document.getElementById('faccost').onclick === null,
      facHidden: document.getElementById('faccost').style.display === 'none',
      picks: [window.__pickCount, window.__pickR, window.__pickD, window.__pickF]
    }));
    checks.initialDeadButtons = out.initial.ships === 3 && out.initial.orderDead && out.initial.prodcostHidden &&
      out.initial.resDead && out.initial.resHidden && out.initial.devDead && out.initial.facDead && out.initial.facHidden &&
      out.initial.picks.every(n => n === 0);

    /* ===== production (v2.9.2 flow, kept as the regression core) ===== */

    // 2) select Storm Fighter (real click; the Fighter class gets the " wing"
    //    suffix in the panel, which the capture must strip)
    await p.click('#production_list_container .selectionitem');
    out.afterSelect = await p.evaluate(() => ({
      shipname: document.getElementById('production_selected_ship_stat_shipname').textContent,
      orderLive: typeof document.getElementById('prodcostbutton').onclick === 'function',
      prodcostVisible: document.getElementById('prodcost').style.display !== 'none',
      pickCount: window.__pickCount
    }));
    checks.selectArmsOrder = out.afterSelect.shipname === 'Storm Fighter wing' && out.afterSelect.orderLive && out.afterSelect.prodcostVisible;

    // 3) drag the ORDER button -> repPick captured {kind, name, icon}
    await dragToWin(p, '#prodcostbutton .buttontext');
    const rp3 = await savedSlot(p);
    out.afterDrag = { rows: (await slotRows(p)).filter(r => r.filled).map(r => r.name), repPick: rp3 ? rp3.repPick : null };
    checks.capture = out.afterDrag.rows.length === 1 && out.afterDrag.repPick &&
      out.afterDrag.repPick.kind === 'production' && out.afterDrag.repPick.name === 'Storm Fighter' &&
      /images\/icons\/production\/401\.jpg$/.test(out.afterDrag.repPick.icon || '');

    // 4) reload: selection resets, list re-renders, ORDER dead again
    await reloadPage(p);
    out.afterReload = await p.evaluate(() => ({
      orderDead: document.getElementById('prodcostbutton').onclick === null,
      shipname: document.getElementById('production_selected_ship_stat_shipname').textContent,
      pickCount: window.__pickCount
    }));
    checks.reloadDeadButton = out.afterReload.orderDead && out.afterReload.shipname === '' && out.afterReload.pickCount === 0;

    // 5) tick: re-pick re-arms ORDER, the call fires, item auto-removes.
    //    EXACTLY ONE api call — the re-pick itself makes none.
    await tickAndWait(p, 2900);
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
      out.repickTick.lastItems[0].repickName === 'Storm Fighter';

    // 6) insufficient resources after reload: drag again, reload, drain, tick
    //    -> re-pick ok but ORDER stays dead -> no call, item KEPT (unknown).
    await p.click('#production_list_container .selectionitem');
    await dragToWin(p, '#prodcostbutton .buttontext');
    await reloadPage(p);
    await p.evaluate(() => { window.__setResources({ h: 0, n: 0, s: 0, i: 0 }); });
    await tickAndWait(p, 2400);
    out.poorTick = {
      order: await p.evaluate(() => window.__order.slice()),
      apiCalls: await p.evaluate(() => window.__apiCalls.slice()),
      pickCount: await p.evaluate(() => window.__pickCount),
      orderDead: await p.evaluate(() => document.getElementById('prodcostbutton').onclick === null),
      lastItems: await p.evaluate(() => window.__omniq.state().lastItems),
      slots: await p.evaluate(() => window.__omniq.state().slots)
    };
    checks.poorKeptItem = out.poorTick.order.length === 0 && out.poorTick.apiCalls.length === 0 &&
      out.poorTick.pickCount === 1 && out.poorTick.orderDead && out.poorTick.slots === 1 &&
      out.poorTick.lastItems.length === 1 &&
      out.poorTick.lastItems[0].outcome === 'unknown' &&
      out.poorTick.lastItems[0].repick === 'ok' &&
      out.poorTick.lastItems[0].repickName === 'Storm Fighter';

    // 7) item not found (renamed/filtered out): edit the stored repPick — BOTH
    //    name and icon must miss (a real not-found means the entry is gone).
    await p.evaluate((k) => {
      const s = JSON.parse(localStorage.getItem(k));
      if (s.slots[0] && s.slots[0].repPick) { s.slots[0].repPick.name = 'Ghost Ship'; s.slots[0].repPick.icon = null; }
      localStorage.setItem(k, JSON.stringify(s));
    }, STORE_KEY);
    await reloadPage(p);
    await tickAndWait(p, 2400);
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
      out.missingTick.lastItems[0].repickName === 'Ghost Ship';

    /* ===== research (v2.10.0) ===== */
    await p.click('#omniq-clear');
    await p.waitForTimeout(60);
    await p.click('#research_list_container .selectionitem'); // Quantum Scanning
    out.resSelect = await p.evaluate(() => ({
      name: document.getElementById('research_selected_item_stat_researchname').textContent,
      live: typeof document.getElementById('rescost').onclick === 'function',
      pickR: window.__pickR
    }));
    checks.resArms = out.resSelect.name === 'Quantum Scanning' && out.resSelect.live && out.resSelect.pickR === 1;
    await dragToWin(p, '#rescost .costbutton .buttontext');
    const rpRes = await savedSlot(p);
    out.resCapture = rpRes ? rpRes.repPick : null;
    checks.resCaptureOk = out.resCapture && out.resCapture.kind === 'research' &&
      out.resCapture.name === 'Quantum Scanning' &&
      /images\/icons\/research\/101\.jpg$/.test(out.resCapture.icon || '');
    await reloadPage(p);
    out.resReloadDead = await p.evaluate(() => document.getElementById('rescost').onclick === null);
    await tickAndWait(p, 2900);
    out.resTick = {
      order: await p.evaluate(() => window.__order.slice()),
      apiCalls: await p.evaluate(() => window.__apiCalls.slice()),
      pickR: await p.evaluate(() => window.__pickR),
      lastItems: await p.evaluate(() => window.__omniq.state().lastItems),
      slots: await p.evaluate(() => window.__omniq.state().slots)
    };
    checks.researchRepick = out.resReloadDead === true &&
      out.resTick.order.length === 1 && out.resTick.order[0] === 'RESEARCH Quantum Scanning' &&
      out.resTick.apiCalls.length === 1 && out.resTick.apiCalls[0] === 'POST /research-queue' &&
      out.resTick.pickR === 1 && out.resTick.slots === 0 &&
      out.resTick.lastItems.length === 1 &&
      out.resTick.lastItems[0].outcome === 'removed' &&
      out.resTick.lastItems[0].repick === 'ok' &&
      out.resTick.lastItems[0].repickName === 'Quantum Scanning';

    /* ===== development (v2.10.0) ===== */
    await p.click('#omniq-clear');
    await p.waitForTimeout(60);
    await p.click('#development_list_container .selectionitem'); // Weapons Lab
    out.devSelect = await p.evaluate(() => ({
      name: document.getElementById('development_selected_item_stat_developmentname').textContent,
      live: typeof document.getElementById('devcost').onclick === 'function',
      pickD: window.__pickD
    }));
    checks.devArms = out.devSelect.name === 'Weapons Lab' && out.devSelect.live && out.devSelect.pickD === 1;
    await dragToWin(p, '#devcost .costbutton .buttontext');
    const rpDev = await savedSlot(p);
    out.devCapture = rpDev ? rpDev.repPick : null;
    checks.devCaptureOk = out.devCapture && out.devCapture.kind === 'development' &&
      out.devCapture.name === 'Weapons Lab' &&
      /images\/icons\/development\/201\.jpg$/.test(out.devCapture.icon || '');
    await reloadPage(p);
    out.devReloadDead = await p.evaluate(() => document.getElementById('devcost').onclick === null);
    await tickAndWait(p, 2900);
    out.devTick = {
      order: await p.evaluate(() => window.__order.slice()),
      apiCalls: await p.evaluate(() => window.__apiCalls.slice()),
      pickD: await p.evaluate(() => window.__pickD),
      lastItems: await p.evaluate(() => window.__omniq.state().lastItems),
      slots: await p.evaluate(() => window.__omniq.state().slots)
    };
    checks.developmentRepick = out.devReloadDead === true &&
      out.devTick.order.length === 1 && out.devTick.order[0] === 'DEVELOP Weapons Lab' &&
      out.devTick.apiCalls.length === 1 && out.devTick.apiCalls[0] === 'POST /development-queue' &&
      out.devTick.pickD === 1 && out.devTick.slots === 0 &&
      out.devTick.lastItems.length === 1 &&
      out.devTick.lastItems[0].outcome === 'removed' &&
      out.devTick.lastItems[0].repick === 'ok' &&
      out.devTick.lastItems[0].repickName === 'Weapons Lab';

    /* ===== facility (v2.10.0): name carries a ' Lvl N' suffix to strip ===== */
    await p.click('#omniq-clear');
    await p.waitForTimeout(60);
    await p.click('#facility_list_container .facility_item'); // Metal Store
    out.facSelect = await p.evaluate(() => ({
      name: document.getElementById('facility_selected_item_stat_facilityname').textContent,
      live: typeof document.getElementById('faccost').onclick === 'function',
      text: document.getElementById('faccost-text').textContent,
      pickF: window.__pickF
    }));
    checks.facArms = out.facSelect.name === 'Metal Store Lvl 1' && out.facSelect.live &&
      out.facSelect.text === 'Upgrade' && out.facSelect.pickF === 1;
    await dragToWin(p, '#faccost .costbutton .buttontext');
    const rpFac = await savedSlot(p);
    out.facCapture = rpFac ? rpFac.repPick : null;
    checks.facCaptureOk = out.facCapture && out.facCapture.kind === 'facility' &&
      out.facCapture.name === 'Metal Store' && // ' Lvl 1' stripped
      /images\/icons\/facility\/301\.jpg$/.test(out.facCapture.icon || '');
    await reloadPage(p);
    out.facReloadDead = await p.evaluate(() => document.getElementById('faccost').onclick === null);
    await tickAndWait(p, 2900);
    out.facTick = {
      order: await p.evaluate(() => window.__order.slice()),
      apiCalls: await p.evaluate(() => window.__apiCalls.slice()),
      pickF: await p.evaluate(() => window.__pickF),
      nameEl: await p.evaluate(() => document.getElementById('facility_selected_item_stat_facilityname').textContent),
      lastItems: await p.evaluate(() => window.__omniq.state().lastItems),
      slots: await p.evaluate(() => window.__omniq.state().slots)
    };
    checks.facilityRepick = out.facReloadDead === true &&
      out.facTick.order.length === 1 && out.facTick.order[0] === 'FACILITY Metal Store' &&
      out.facTick.apiCalls.length === 1 && out.facTick.apiCalls[0] === 'POST /facilities/build' &&
      out.facTick.pickF === 1 && out.facTick.nameEl === 'Metal Store Lvl 1' && out.facTick.slots === 0 &&
      out.facTick.lastItems.length === 1 &&
      out.facTick.lastItems[0].outcome === 'removed' &&
      out.facTick.lastItems[0].repick === 'ok' &&
      out.facTick.lastItems[0].repickName === 'Metal Store';

    /* ===== legacy v2.9.2 payload migration (ship -> name, icon-less) ===== */
    await p.click('#omniq-clear');
    await p.waitForTimeout(60);
    await p.evaluate((k) => {
      const s = JSON.parse(localStorage.getItem(k));
      s.slots = [{
        name: 'LEGACY ORDER', label: 'ORDER', context: null,
        fp: { tag: 'SPAN', id: null, cls0: 'buttontext', aid: 'prodcostbutton', text: 'ORDER' },
        call: null, noCall: null,
        repPick: { kind: 'production', ship: 'Storm Fighter', icon: null } // v2.9.2 shape
      }];
      localStorage.setItem(k, JSON.stringify(s));
    }, STORE_KEY);
    await reloadPage(p);
    await tickAndWait(p, 2900);
    out.legacyTick = {
      order: await p.evaluate(() => window.__order.slice()),
      apiCalls: await p.evaluate(() => window.__apiCalls.slice()),
      pickCount: await p.evaluate(() => window.__pickCount),
      lastItems: await p.evaluate(() => window.__omniq.state().lastItems),
      slots: await p.evaluate(() => window.__omniq.state().slots)
    };
    // icon null -> the name (alt) fallback must find the ship; the migration
    // must turn `ship` into `name` so the re-pick happens at all
    checks.legacyMigrated = out.legacyTick.order.length === 1 &&
      /^PROD ORDER Storm Fighter x1$/.test(out.legacyTick.order[0]) &&
      out.legacyTick.apiCalls.length === 1 && out.legacyTick.pickCount === 1 &&
      out.legacyTick.slots === 0 &&
      out.legacyTick.lastItems.length === 1 &&
      out.legacyTick.lastItems[0].outcome === 'removed' &&
      out.legacyTick.lastItems[0].repick === 'ok' &&
      out.legacyTick.lastItems[0].repickName === 'Storm Fighter';

    /* ===== control: a NON-order item carries no repPick ===== */
    await p.click('#omniq-clear');
    await p.waitForTimeout(60);
    await dragToWin(p, '#btn-nav', 500);
    await reloadPage(p);
    await p.evaluate(() => { window.__order.length = 0; });
    await p.evaluate(() => window.__omniq.tick());
    await p.waitForTimeout(2000); // classify: no call -> unknown, kept
    out.controlTick = {
      order: await p.evaluate(() => window.__order.slice()),
      lastItems: await p.evaluate(() => window.__omniq.state().lastItems),
      slots: await p.evaluate(() => window.__omniq.state().slots)
    };
    checks.controlUnaffected = out.controlTick.order.length === 1 && out.controlTick.order[0] === 'MISSIONS' &&
      out.controlTick.lastItems.length === 1 && out.controlTick.lastItems[0].outcome === 'unknown' &&
      !('repick' in out.controlTick.lastItems[0]) && !('repickName' in out.controlTick.lastItems[0]) &&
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