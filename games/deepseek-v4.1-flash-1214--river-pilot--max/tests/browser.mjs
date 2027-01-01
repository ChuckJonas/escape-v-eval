// Browser QA for Escape-V (Playwright + headless Chrome).
//
// Drives the built index.html through the whole loop at the two target sizes:
//   desktop 1920x1080  — title, flight, dock, station, jump, shipyard
//                        buy/sell/repair, side contract, Tab, chart, system
//                        view, pause, tug rescue, warp hold, run-end + NEW RUN,
//                        HUD overlap audit, WebAudio health.
//   phone 390x844 DPR3 — touch controls (engine, turn, stabilizer, warp, map,
//                        target, station, pause/sound), HUD audit, station fit.
//
// Skips cleanly (exit 0) when Playwright or Chrome is not installed.
// Pass --shots to save screenshots into .scratch/qa/.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGE_URL = 'file://' + path.join(ROOT, 'index.html');
const SHOT_DIR = process.argv.includes('--shots') ? path.join(ROOT, '.scratch', 'qa') : null;
if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });
const shot = async (page, name) => {
  if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, name + '.png') });
};

// --- resolve Playwright (local package or the common global install) -------
let chromium = null;
for (const candidate of ['playwright', 'playwright-core', '/usr/local/lib/node_modules/playwright/index.js']) {
  try {
    const mod = await import(candidate);
    chromium = (mod.default || mod).chromium;
    if (chromium) break;
  } catch { /* try the next location */ }
}
if (!chromium) {
  console.log('browser tests skipped: Playwright is not installed');
  process.exit(0);
}

const chromePath = [
  process.env.CHROME_PATH,
  '/usr/local/bin/google-chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean).find((p) => existsSync(p));

let browser;
try {
  browser = await chromium.launch({
    headless: true,
    ...(chromePath ? { executablePath: chromePath } : {}),
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
} catch (err) {
  console.log('browser tests skipped: could not launch Chrome (' + String(err.message || err).split('\n')[0] + ')');
  process.exit(0);
}

// --- tiny report -------------------------------------------------------------
let failures = 0;
let checks = 0;
function section(title) { console.log('--- ' + title); }
function check(name, cond, extra) {
  checks++;
  if (cond) { console.log('  ok  ' + name); return; }
  failures++;
  console.log('  FAIL ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : ''));
}

// --- shared page helpers -----------------------------------------------------
function attachDiagnostics(page) {
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  return errs;
}

async function newPage(opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errs = attachDiagnostics(page);
  // Count oscillators so a runaway scheduler or a dead audio engine shows up.
  await page.addInitScript(() => {
    try {
      const proto = window.AudioContext || window.webkitAudioContext;
      if (!proto) return;
      const orig = proto.prototype.createOscillator;
      proto.prototype.createOscillator = function patched() {
        window.__oscN = (window.__oscN || 0) + 1;
        return orig.call(this);
      };
    } catch { /* ignore */ }
  });
  return { ctx, page, errs };
}

const state = (page) => page.evaluate(() => {
  const g = window.__escapev.game;
  return {
    mode: g.mode, sysIndex: g.sysIndex, sysName: g.sys.name,
    landed: g.ship.landed, docked: g.ship.docked, on: g.ship.landedOn,
    alive: g.ship.alive, hull: g.ship.hull, fuel: g.ship.fuel,
    maxHull: g.stats.hullMax, maxFuel: g.stats.fuelMax,
    power: g.ship.power, stabilizer: g.ship.stabilizer, angVel: g.ship.angVel,
    credits: g.credits, score: g.score, t: g.t,
    mainTitle: g.curMain ? g.curMain.title : null,
    mainFin: g.curMain ? !!g.curMain.finished : false,
    target: g.targetId, source: g.targetSource,
    sideTitle: g.activeSide ? g.activeSide.title : null,
    warping: g.warping, showSystem: g.showSystem, zoomOffset: g.zoomOffset,
    tugAvailable: g.tugAvailable, tugs: g.runStats.tugs,
    upgrades: { ...g.ship.upgrades },
  };
});

const dialogueState = (page) => page.evaluate(() => {
  const d = window.__escapev.game.dialogue;
  return { cur: d.cur, queued: d.queue.length };
});

// Visible HUD leaves as viewport rectangles (overlays excluded).
const hudRects = (page) => page.evaluate(() => {
  const ids = ['flightCard', 'refPanel', 'objectiveCard', 'utility', 'condition',
    'landedPrompt', 'cHint', 'toasts', 'tugBox', 'dialogue'];
  const out = [];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (!el) continue;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (cs.display === 'none' || cs.visibility === 'hidden' || r.width < 2 || r.height < 2) continue;
    out.push({ id, x: r.x, y: r.y, w: r.width, h: r.height });
  }
  return out;
});

async function auditHud(page, label) {
  const rects = await hudRects(page);
  const vw = await page.evaluate(() => innerWidth);
  const vh = await page.evaluate(() => innerHeight);
  const outOfView = rects.filter((r) => r.x < -1 || r.y < -1 || r.x + r.w > vw + 1 || r.y + r.h > vh + 1);
  check(label + ': HUD panels inside viewport', outOfView.length === 0, { vw, vh, outOfView });
  const overlaps = [];
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > 3 && oy > 3) overlaps.push({ a: a.id, b: b.id, ox: Math.round(ox), oy: Math.round(oy) });
    }
  }
  check(label + ': no HUD panels overlap', overlaps.length === 0, overlaps);
  return rects;
}

async function panelFit(page, selector) {
  return page.evaluate((sel) => {
    const p = document.querySelector(sel);
    if (!p) return null;
    const r = p.getBoundingClientRect();
    return {
      visible: !p.classList.contains('hidden') && getComputedStyle(p).visibility !== 'hidden',
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      vw: innerWidth, vh: innerHeight,
    };
  }, selector);
}

// ============================================================================
// DESKTOP 1920x1080
// ============================================================================
{
  const { ctx, page, errs } = await newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.goto(PAGE_URL);
  await page.waitForTimeout(500);

  section('desktop: title and first flight');
  let s = await state(page);
  const titleVis = await page.evaluate(() => !document.getElementById('title').classList.contains('hidden'));
  const touchHidden = await page.evaluate(() => {
    const cs = getComputedStyle(document.getElementById('touch'));
    return cs.display === 'none' || cs.visibility === 'hidden';
  });
  check('boots to the title screen', s.mode === 'title' && titleVis, s);
  check('touch pad hidden on desktop', touchHidden);
  await page.click('#btnBegin');
  await page.waitForTimeout(350);
  s = await state(page);
  check('BEGIN FLIGHT starts a run on Haven',
    s.mode === 'flight' && s.landed && s.on === 'haven' && s.alive
    && s.hull === 100 && s.fuel === 100 && s.credits === 0 && s.score === 0, s);
  check('starts with stabilizer on and a main target',
    s.stabilizer === true && s.source === 'main' && s.mainTitle === 'Shakedown: Helios Relay' && !!s.target, s);
  for (let i = 0; i < 4; i++) await page.keyboard.press('KeyX');
  await page.waitForTimeout(200);
  let d = await dialogueState(page);
  check('X skips dialogue', d.cur === null && d.queued === 0, d);

  section('desktop: mission chain, dock, station, jump');
  await page.evaluate(() => window.__escapev.game.debugLandAt('relay', true));
  await page.waitForTimeout(500);
  s = await state(page);
  check('docking at Helios Relay completes Shakedown and pays',
    s.landed && s.docked && s.on === 'relay' && s.credits === 85 && s.score === 85, s);
  check('next main job becomes the target',
    s.mainTitle === 'Touchdown: Mica' && s.target === 'mica' && s.source === 'main', s);
  await shot(page, 'desktop-docked-relay');
  await auditHud(page, 'desktop docked');

  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  s = await state(page);
  const stFit = await panelFit(page, '.stationPanel');
  const jumpBtn = await page.$('[data-st="jump"]');
  const stScroll = await page.evaluate(() => {
    const b = document.getElementById('stContent');
    return { scrollH: b.scrollHeight, clientH: b.clientHeight };
  });
  check('Enter opens the station console', s.mode === 'station' && stFit && stFit.visible, { mode: s.mode, stFit });
  check('station panel fits the viewport', stFit && stFit.x >= 0 && stFit.y >= 0 && stFit.x + stFit.w <= stFit.vw && stFit.y + stFit.h <= stFit.vh, stFit);
  check('gate console offers jump and scrolls if needed', !!jumpBtn && stScroll.scrollH >= stScroll.clientH, { jumpBtn: !!jumpBtn, stScroll });
  await shot(page, 'desktop-station-gate');

  await page.click('[data-st="jump"]');
  await page.waitForTimeout(800);
  s = await state(page);
  const onGate = await page.evaluate(() => {
    const g = window.__escapev.game;
    const pl = g.sys.placeById.get(g.ship.landedOn);
    return !!(pl && pl.gate);
  });
  check('ENGAGE JUMP moves to the next system', s.mode === 'flight' && s.sysIndex === 1 && s.sysName !== 'The Cradle', s);
  check('arrival is docked at the new gate', s.landed && s.docked && onGate, s);
  check('new system starts a new main chain',
    s.mainFin === false && s.mainTitle !== 'Touchdown: Mica' && !!s.mainTitle && s.source === 'main', s);
  await shot(page, 'desktop-arrived');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  const gateStation = await page.evaluate(() => window.__escapev.game.mode);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  s = await state(page);
  check('Enter/Esc toggle the arrival gate console', gateStation === 'station' && s.mode === 'flight', { gateStation, mode: s.mode });

  section('desktop: pause menu');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const pMod = await page.evaluate(() => ({ mode: window.__escapev.game.mode, pauseShown: !document.getElementById('pause').classList.contains('hidden'), helpRows: document.getElementById('helpTable').children.length }));
  const tPause0 = await page.evaluate(() => window.__escapev.game.t);
  await page.waitForTimeout(350);
  const tPause1 = await page.evaluate(() => window.__escapev.game.t);
  check('Esc opens pause and freezes simulation time', pMod.mode === 'pause' && pMod.pauseShown && Math.abs(tPause1 - tPause0) < 0.02, { pMod, dt: tPause1 - tPause0 });
  check('controls help table is populated', pMod.helpRows > 5, pMod);
  await page.click('#btnSound');
  await page.waitForTimeout(150);
  const sndOff = await page.evaluate(() => window.__escapev.game.settings.sound);
  await page.click('#btnSound');
  await page.waitForTimeout(150);
  const sndOn = await page.evaluate(() => window.__escapev.game.settings.sound);
  check('pause sound toggle works', sndOff === false && sndOn === true, { sndOff, sndOn });
  await page.click('#btnDialogue');
  await page.waitForTimeout(120);
  const dlgOff = await page.evaluate(() => window.__escapev.game.settings.dialogue);
  await page.click('#btnDialogue');
  await page.waitForTimeout(120);
  const dlgOn = await page.evaluate(() => window.__escapev.game.settings.dialogue);
  check('pause dialogue toggle works', dlgOff === false && dlgOn === true, { dlgOff, dlgOn });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  check('Esc resumes flight', (await state(page)).mode === 'flight');

  section('desktop: shipyard economy, contracts, targeting, chart');
  await page.evaluate(() => window.__escapev.game.startNewRun(20260317));
  await page.waitForTimeout(300);
  s = await state(page);
  check('fixed-seed run starts fresh', s.mode === 'flight' && s.sysIndex === 0 && s.landed && s.credits === 0 && s.score === 0, s);
  await page.evaluate(() => {
    const g = window.__escapev.game;
    g.credits = 2000;
    g.debugLandAt('haven', false);
  });
  await page.waitForTimeout(350);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  s = await state(page);
  check('Haven opens the shipyard console', s.mode === 'station', s);
  const yardInfo = await page.evaluate(() => ({
    buys: document.querySelectorAll('[data-st^="upgBuy:"]').length,
    sells: document.querySelectorAll('[data-st^="upgSell:"]').length,
    contracts: document.querySelectorAll('[data-st^="acceptSide:"]').length,
    name: document.getElementById('stName').textContent,
  }));
  check('yard lists upgrades and a side contract', yardInfo.buys >= 10 && yardInfo.contracts >= 1 && yardInfo.sells === 0, yardInfo);

  for (const sel of ['[data-st="upgBuy:engine"]', '[data-st="upgBuy:tank"]', '[data-st="upgBuy:tank"]', '[data-st="fuel:25"]', '[data-st="upgBuy:hull"]']) {
    const el = await page.$(sel);
    const disabled = el ? await el.isDisabled() : true;
    if (!disabled) { await el.click(); await page.waitForTimeout(140); }
    else check('buy button enabled: ' + sel, false, { sel });
  }
  s = await state(page);
  check('purchases charge the listed prices',
    s.credits === 1155 && s.upgrades.engine === 1 && s.upgrades.tank === 2 && s.upgrades.hull === 1, s);
  check('upgrades change capacity and install hull/fuel',
    s.maxFuel === 180 && s.fuel === 125 && s.maxHull === 135 && s.hull === 135, s);
  const sellBtn = await page.$('[data-st="upgSell:engine"]');
  check('owned upgrades show a sell button', !!sellBtn);

  await page.evaluate(() => { const g = window.__escapev.game; g.ship.hull = 40; g.ship.fuel = 30; });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(350);
  const repAll = await page.$('[data-st="repair:full"]');
  if (repAll && !(await repAll.isDisabled())) { await repAll.click(); await page.waitForTimeout(200); }
  const fuelAll = await page.$('[data-st="fuel:full"]');
  if (fuelAll && !(await fuelAll.isDisabled())) { await fuelAll.click(); await page.waitForTimeout(200); }
  s = await state(page);
  check('repair and fuel fill at 1.5/hp and 1/unit',
    s.hull === 135 && s.fuel === 180 && s.credits === 862, s);

  await page.click('[data-st="upgSell:engine"]');
  await page.waitForTimeout(200);
  s = await state(page);
  check('selling returns 60% of the level price', s.credits === 994 && s.upgrades.engine === 0, s);
  await shot(page, 'desktop-shipyard');

  const acc = await page.$('[data-st^="acceptSide:"]');
  if (acc) { await acc.click(); await page.waitForTimeout(250); }
  s = await state(page);
  check('accepting a side contract targets its place',
    !!s.sideTitle && s.source === 'side' && s.target === 'vesper', s);

  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  check('closing the station returns to flight', (await state(page)).mode === 'flight');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(250);
  s = await state(page);
  check('Tab cycles from the side job back to the main job', s.source === 'main' && s.target === 'relay', s);

  await page.keyboard.press('KeyT');
  await page.waitForTimeout(350);
  const mapInfo = await page.evaluate(() => ({
    mode: window.__escapev.game.mode,
    rows: document.querySelectorAll('#mapList .placeRow').length,
    sel: window.__escapev.game.mapSel,
  }));
  check('T opens Targets & Chart with a place list', mapInfo.mode === 'map' && mapInfo.rows >= 6, mapInfo);
  const mapFit = await panelFit(page, '.mapPanel');
  check('map panel fits the desktop viewport', mapFit && mapFit.x >= 0 && mapFit.y >= 0 && mapFit.x + mapFit.w <= mapFit.vw && mapFit.y + mapFit.h <= mapFit.vh, mapFit);
  await page.click('#mapList .placeRow[data-place="mica"]');
  await page.waitForTimeout(200);
  const selInfo = await page.evaluate(() => ({ sel: window.__escapev.game.mapSel, info: document.getElementById('mapInfo').innerText.replace(/\s+/g, ' ') }));
  check('clicking a place previews it', selInfo.sel === 'mica' && /Mica/i.test(selInfo.info), selInfo);
  await shot(page, 'desktop-map');
  await page.click('#mapSetBtn');
  await page.waitForTimeout(300);
  s = await state(page);
  check('SET TARGET locks a place target and returns to flight', s.mode === 'flight' && s.target === 'mica' && s.source === 'place', s);
  await page.keyboard.press('KeyT');
  await page.waitForTimeout(300);
  await page.click('#mapMainBtn');
  await page.waitForTimeout(300);
  s = await state(page);
  check('MAIN JOB returns the target to the main mission', s.mode === 'flight' && s.source === 'main' && s.target === 'relay', s);

  await page.keyboard.down('KeyV');
  await page.waitForTimeout(450);
  const sysOn = await page.evaluate(() => window.__escapev.game.showSystem);
  await page.keyboard.up('KeyV');
  await page.waitForTimeout(300);
  const sysOff = await page.evaluate(() => window.__escapev.game.showSystem);
  check('holding V shows the whole system, releasing restores the view', sysOn === true && sysOff === false, { sysOn, sysOff });
  await shot(page, 'desktop-system');

  section('desktop: tug rescue, warp hold, audio');
  // Lift off from Haven with the main engine before going dry.
  const fuelBeforeLiftoff = (await state(page)).fuel;
  await page.keyboard.down('Space');
  await page.waitForTimeout(1700);
  await page.keyboard.up('Space');
  await page.waitForTimeout(200);
  s = await state(page);
  check('holding engine lifts off; releasing cuts power and burns fuel',
    s.landed === false && s.power === 0 && s.fuel < fuelBeforeLiftoff - 5, { fuelBeforeLiftoff, fuel: s.fuel, landed: s.landed, power: s.power });
  const oscBefore = await page.evaluate(() => window.__oscN || 0);
  await page.evaluate(() => { const g = window.__escapev.game; g.credits = 200; g.ship.fuel = 0; });
  await page.waitForTimeout(600);
  const tugEarly = await page.evaluate(() => window.__escapev.game.tugAvailable);
  await page.waitForTimeout(3100);
  const tug = await page.evaluate(() => ({
    avail: window.__escapev.game.tugAvailable,
    shown: !document.getElementById('tugBox').classList.contains('hidden'),
  }));
  check('out of fuel is not a run end; tug offer appears after 3 s', tugEarly === false && tug.avail && tug.shown && (await state(page)).alive, { tugEarly, tug });
  await shot(page, 'desktop-tug');
  await page.keyboard.press('KeyR');
  await page.waitForTimeout(500);
  s = await state(page);
  check('calling the tug takes 35% of credits and drops 20 fuel',
    s.credits === 130 && s.fuel === 20 && s.alive && s.tugs === 1 && s.tugAvailable === false && s.landed && s.mode === 'flight', s);

  for (let i = 0; i < 4; i++) await page.keyboard.press('KeyX');
  await page.waitForTimeout(150);
  await page.keyboard.down('Space');
  await page.waitForTimeout(1700);
  await page.keyboard.up('Space');
  await page.waitForTimeout(250);
  const t0 = await page.evaluate(() => window.__escapev.game.t);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(500);
  const warpMid = await page.evaluate(() => window.__escapev.game.warping);
  await page.waitForTimeout(500);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(130);
  const afterWarp = await page.evaluate(() => ({ warping: window.__escapev.game.warping, t: window.__escapev.game.t }));
  await page.waitForTimeout(120);
  const restA = await page.evaluate(() => window.__escapev.game.t);
  await page.waitForTimeout(520);
  const restB = await page.evaluate(() => window.__escapev.game.t);
  const warpDt = afterWarp.t - t0;
  const restDt = restB - restA;
  check('time warp speeds the sim only while W is held',
    warpMid === true && afterWarp.warping === false && warpDt > 1.8 && restDt < 0.95, { warpMid, warpDt: +warpDt.toFixed(2), restDt: +restDt.toFixed(2) });

  const audio = await page.evaluate(() => {
    const g = window.__escapev.game;
    let state = 'none';
    try { state = g.sound.ctx ? g.sound.ctx.state : 'none'; } catch { state = 'error'; }
    return { osc: window.__oscN || 0, state, hasCtx: !!g.sound.ctx };
  });
  check('WebAudio is running with a sane oscillator count',
    audio.hasCtx && audio.state === 'running' && audio.osc > oscBefore && audio.osc < 400, audio);
  check('desktop console stays clean', errs.length === 0, errs);

  section('desktop: run end and NEW RUN');
  await page.evaluate(() => {
    const g = window.__escapev.game;
    g.score = 275;
    g.credits = 50;
    g.handleRunEnd({ reason: 'heat' });
  });
  await page.waitForTimeout(400);
  const end = await page.evaluate(() => ({
    mode: window.__escapev.game.mode,
    shown: !document.getElementById('end').classList.contains('hidden'),
    title: document.getElementById('endTitle').textContent,
    cause: document.getElementById('endCause').textContent,
    score: document.getElementById('endScore').textContent,
    tiles: document.querySelectorAll('#endStats > *').length,
    newRunShown: getComputedStyle(document.getElementById('btnNewRun')).display !== 'none',
  }));
  check('hull loss shows the run-end screen with cause, score and tiles',
    end.mode === 'end' && end.shown && end.title === 'Kestrel Lost' && /heat/i.test(end.cause)
    && end.score === '275' && end.tiles === 6 && end.newRunShown, end);
  await shot(page, 'desktop-run-end');
  for (const k of ['Space', 'Enter', 'KeyR', 'KeyT']) { await page.keyboard.press(k); await page.waitForTimeout(70); }
  check('no key restarts from the run-end screen', (await state(page)).mode === 'end');
  const bestSaved = await page.evaluate(() => Number(localStorage.getItem('escape-v:best')));
  check('best score is persisted', bestSaved >= 275, bestSaved);
  await page.click('#btnNewRun');
  await page.waitForTimeout(400);
  s = await state(page);
  check('NEW RUN button starts a fresh run',
    s.mode === 'flight' && s.landed && s.on === 'haven' && s.alive
    && s.hull === 100 && s.fuel === 100 && s.credits === 0 && s.score === 0 && s.mainTitle === 'Shakedown: Helios Relay', s);
  await shot(page, 'desktop-new-run');
  check('desktop console stays clean through the whole loop', errs.length === 0, errs);

  await ctx.close();
}

// ============================================================================
// PHONE 390x844 DPR 3 (touch)
// ============================================================================
{
  const { ctx, page, errs } = await newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
  });
  await page.goto(PAGE_URL);
  await page.waitForTimeout(500);

  const hold = async (sel, ms, pointerId = 71) => {
    await page.evaluate(({ s, id }) => {
      const el = document.querySelector(s);
      el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: id, pointerType: 'touch', bubbles: true, cancelable: true }));
    }, { s: sel, id: pointerId });
    await page.waitForTimeout(ms);
    await page.evaluate(({ s, id }) => {
      const el = document.querySelector(s);
      el.dispatchEvent(new PointerEvent('pointerup', { pointerId: id, pointerType: 'touch', bubbles: true, cancelable: true }));
    }, { s: sel, id: pointerId });
  };
  const tap = async (sel) => {
    await page.evaluate((s) => {
      const el = document.querySelector(s);
      el.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 72, pointerType: 'touch', bubbles: true, cancelable: true }));
    }, sel);
    await page.waitForTimeout(60);
  };

  section('phone: title and touch layout');
  const touchOnTitle = await page.evaluate(() => {
    const cs = getComputedStyle(document.getElementById('touch'));
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  });
  check('touch pad hidden on the title screen', !touchOnTitle);
  await page.tap('#btnBegin');
  await page.waitForTimeout(450);
  let s = await state(page);
  const touchInFlight = await page.evaluate(() => {
    const cs = getComputedStyle(document.getElementById('touch'));
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  });
  check('touch pad appears in flight', s.mode === 'flight' && touchInFlight, { mode: s.mode, touchInFlight });
  check('starts landed with stabilizer on', s.landed && s.stabilizer === true, s);
  await page.tap('#dlgSkip');
  await page.waitForTimeout(250);

  section('phone: touch flight controls');
  await hold('.tEngine', 2000);
  await page.waitForTimeout(300);
  s = await state(page);
  check('holding ENGINE lifts off and stops on release', s.landed === false && s.power === 0, s);

  await tap('#tStab');
  await page.waitForTimeout(120);
  const stabOff = await page.evaluate(() => window.__escapev.game.ship.stabilizer);
  await tap('#tStab');
  await page.waitForTimeout(120);
  const stabOn = await page.evaluate(() => window.__escapev.game.ship.stabilizer);
  check('STAB toggles the stabilizer and back', stabOff === false && stabOn === true, { stabOff, stabOn });

  const a0 = await page.evaluate(() => window.__escapev.game.ship.angle);
  await hold('.tTurn[data-hold="turnLeft"]', 500);
  await page.waitForTimeout(150);
  const turn = await page.evaluate(() => ({ a: window.__escapev.game.ship.angle, w: window.__escapev.game.ship.angVel }));
  check('holding a turn pad rotates the ship', Math.abs(turn.a - a0) > 0.2, { d: +(turn.a - a0).toFixed(2), w: +turn.w.toFixed(2) });

  await hold('[data-hold="warp"]', 400);
  await page.waitForTimeout(150);
  check('warp stops when the pad is released', (await state(page)).warping === false);

  await page.tap('#uMap');
  await page.waitForTimeout(350);
  const mapMode = await page.evaluate(() => ({
    mode: window.__escapev.game.mode,
    rows: document.querySelectorAll('#mapList .placeRow').length,
    shown: !document.getElementById('map').classList.contains('hidden'),
  }));
  check('MAP opens the chart', mapMode.mode === 'map' && mapMode.shown && mapMode.rows >= 6, mapMode);
  const mapFit = await panelFit(page, '.mapPanel');
  check('map panel fits the phone viewport', mapFit && mapFit.x >= 0 && mapFit.y >= 0 && mapFit.x + mapFit.w <= mapFit.vw && mapFit.y + mapFit.h <= mapFit.vh, mapFit);
  await shot(page, 'phone-map');
  await page.tap('#map .btn[data-act="closeOverlay"]');
  await page.waitForTimeout(300);
  check('chart CLOSE returns to flight', (await state(page)).mode === 'flight');

  await page.evaluate(() => window.__escapev.game.setTarget('vesper', 'place', { silent: true }));
  await page.waitForTimeout(150);
  const tgt0 = await page.evaluate(() => window.__escapev.game.targetId);
  await page.tap('#uTarget');
  await page.waitForTimeout(200);
  s = await state(page);
  check('TARGET returns to the mission target', tgt0 === 'vesper' && s.target === 'relay' && s.source === 'main', { tgt0, target: s.target, source: s.source });

  section('phone: docked HUD, station and pause');
  await page.evaluate(() => window.__escapev.game.debugLandAt('relay', true));
  await page.waitForTimeout(500);
  await auditHud(page, 'phone docked');
  await shot(page, 'phone-docked');

  await page.tap('#tStation');
  await page.waitForTimeout(400);
  const st = await page.evaluate(() => ({
    mode: window.__escapev.game.mode,
    shown: !document.getElementById('station').classList.contains('hidden'),
  }));
  const stFit = await panelFit(page, '.stationPanel');
  const stScroll = await page.evaluate(() => {
    const b = document.getElementById('stContent');
    return { scrollH: b.scrollHeight, clientH: b.clientHeight, overflowY: getComputedStyle(b).overflowY };
  });
  check('STATION opens the station console', st.mode === 'station' && st.shown, st);
  check('station panel fits the phone viewport', stFit && stFit.x >= 0 && stFit.y >= 0 && stFit.x + stFit.w <= stFit.vw && stFit.y + stFit.h <= stFit.vh, stFit);
  check('station body is a scrollable area', stScroll.overflowY === 'auto' && stScroll.scrollH >= stScroll.clientH, stScroll);
  await shot(page, 'phone-station');
  await page.tap('#station .btn[data-act="closeOverlay"]');
  await page.waitForTimeout(300);
  check('station CLOSE tap returns to flight', (await state(page)).mode === 'flight');

  await page.tap('#uMenu');
  await page.waitForTimeout(300);
  const pMod = await page.evaluate(() => window.__escapev.game.mode);
  await page.tap('#btnSound');
  await page.waitForTimeout(150);
  const soundOff = await page.evaluate(() => window.__escapev.game.settings.sound);
  await page.tap('#btnSound');
  await page.waitForTimeout(150);
  const soundOn = await page.evaluate(() => window.__escapev.game.settings.sound);
  check('MENU opens pause and sound toggles', pMod === 'pause' && soundOff === false && soundOn === true, { pMod, soundOff, soundOn });
  await shot(page, 'phone-pause');
  await page.tap('#pause .btn[data-act="pause"]');
  await page.waitForTimeout(300);
  check('RESUME tap returns to flight', (await state(page)).mode === 'flight');
  check('phone console stays clean', errs.length === 0, errs);

  await ctx.close();
}

await browser.close();
console.log(failures ? `\n${failures} of ${checks} browser checks FAILED` : `\nall ${checks} browser checks passed`);
process.exitCode = failures ? 1 : 0;
