// ============================================================================
// ESCAPE-V :: 60-hud.js
// The heads-up display: flight data, objective, ship condition, messages,
// secondary guidance. Built as DOM elements so text stays crisp at any DPI and
// the layout can adapt to phone and desktop with CSS.
// ============================================================================

const hud = {};

function el(tag, cls, parent, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

function initHUD() {
  const root = document.getElementById('hud');

  // --- top left: flight data ------------------------------------------------
  hud.flight = el('div', 'panel panel-tl', root);
  hud.flightRows = {};
  const rows = [
    ['spd', 'SPEED'], ['alt', 'ALTITUDE'], ['near', 'NEAREST'],
    ['warp', 'WARP'], ['zoom', 'ZOOM'], ['stab', 'STABILISER'], ['auto', 'AUTOPILOT'],
  ];
  for (const [key, lab] of rows) {
    const row = el('div', 'row', hud.flight);
    el('span', 'lab', row, lab);
    hud.flightRows[key] = el('span', 'val', row, '—');
  }

  // --- top centre: objective --------------------------------------------------
  hud.objective = el('div', 'panel panel-tc', root);
  hud.objTitle = el('div', 'obj-title', hud.objective, 'NO OBJECTIVE');
  hud.objSub = el('div', 'obj-sub', hud.objective, '');
  hud.objProg = el('div', 'obj-prog', hud.objective);
  hud.objProgBar = el('div', 'bar', hud.objProg);
  hud.objProgFill = el('div', 'bar-fill', hud.objProgBar);

  // --- bottom left: ship condition ------------------------------------------------
  hud.shipPanel = el('div', 'panel panel-bl', root);
  hud.hullBar = makeBar(hud.shipPanel, 'HULL');
  hud.fuelBar = makeBar(hud.shipPanel, 'FUEL');
  hud.powBar = makeBar(hud.shipPanel, 'POWER');
  hud.moneyRow = el('div', 'row money-row', hud.shipPanel);
  el('span', 'lab', hud.moneyRow, 'CREDITS');
  hud.moneyVal = el('span', 'val', hud.moneyRow, '0');
  el('span', 'lab gap', hud.moneyRow, 'SCORE');
  hud.scoreVal = el('span', 'val', hud.moneyRow, '0');
  el('span', 'lab gap', hud.moneyRow, 'BEST');
  hud.bestVal = el('span', 'val dim', hud.moneyRow, '0');

  // --- right: secondary guidance ---------------------------------------------------
  hud.sec = el('div', 'panel panel-sec', root);
  hud.secTitle = el('div', 'sec-title', hud.sec, 'RELATIVE ORBIT');
  hud.secCanvas = el('canvas', 'sec-canvas', hud.sec);
  hud.secCtx = hud.secCanvas.getContext('2d');
  hud.secRows = {};
  for (const [key, lab] of [['body', 'BODY'], ['alt', 'ALTITUDE'], ['vel', 'REL VEL'],
    ['peri', 'PERIAPSIS'], ['apo', 'APOAPSIS'], ['ecc', 'ECC'], ['per', 'PERIOD'], ['state', 'STATE']]) {
    const row = el('div', 'row', hud.sec);
    el('span', 'lab', row, lab);
    hud.secRows[key] = el('span', 'val', row, '—');
  }
  hud.secToggle = el('button', 'sec-toggle', root, 'ORB');
  hud.secToggle.addEventListener('click', () => {
    document.body.classList.toggle('sec-open');
  });

  // --- messages ------------------------------------------------------------------------
  hud.msgBox = el('div', 'messages', root);

  // --- centre alerts -------------------------------------------------------------------------
  hud.alert = el('div', 'alert', root);

  sizeSecCanvas();
  window.addEventListener('resize', sizeSecCanvas);
}

function makeBar(parent, lab) {
  const row = el('div', 'row bar-row', parent);
  el('span', 'lab', row, lab);
  const bar = el('div', 'bar', row);
  const fill = el('div', 'bar-fill', bar);
  const val = el('span', 'val small', row, '');
  return { row, bar, fill, val, lab };
}

function sizeSecCanvas() {
  if (!hud.secCanvas) return;
  const w = hud.secCanvas.clientWidth || 170;
  const h = hud.secCanvas.clientHeight || 120;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  hud.secCanvas.width = Math.round(w * dpr);
  hud.secCanvas.height = Math.round(h * dpr);
  hud.secCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// ---------------------------------------------------------------------------
// Per-frame update
// ---------------------------------------------------------------------------
const _prev = {};
function setRow(store, key, text) {
  if (_prev[key] !== text) { _prev[key] = text; store[key].textContent = text; }
}

function updateHUD() {
  const S = ship;
  const near = nearestBody(S.x, S.y);
  const nearDist = near ? bodyDistance(S.x, S.y, near) : 0;
  const nearRel = near ? Math.hypot(S.vx - near.vx, S.vy - near.vy) : 0;

  setRow(hud.flightRows, 'spd', fmtSpeed(nearRel) + ' u/s');
  setRow(hud.flightRows, 'alt', near ? fmtDist(nearDist) : '—');
  setRow(hud.flightRows, 'near', near ? near.name + '  μ' + fmtMass(near.mu) : '—');
  setRow(hud.flightRows, 'warp', '×' + game.warp.toFixed(1));
  setRow(hud.flightRows, 'zoom', '×' + (cam.zoom / 0.02).toFixed(2));
  setRow(hud.flightRows, 'stab', game.stabilizer ? 'ON' : 'OFF');
  setRow(hud.flightRows, 'auto', ship.autopilot ? (ship.auto.thrust ? 'ENGAGED' : 'READY') : '—');

  // objective
  const m = game.currentMission();
  if (m) {
    if (_prev.objTitle !== m.title) { _prev.objTitle = m.title; hud.objTitle.textContent = m.title; }
    const dist = m.targetBody ? fmtDist(bodyDistance(S.x, S.y, m.targetBody)) : '';
    let sub = m.desc + (dist ? '   ' + dist : '');
    if (m.deadline !== undefined) sub += '   T-' + fmtTime(Math.max(0, m.deadline - game.time));
    if (_prev.objSub !== sub) { _prev.objSub = sub; hud.objSub.textContent = sub; }
    const prog = m.progress !== undefined ? clamp(m.progress, 0, 1) : -1;
    hud.objProg.style.display = prog >= 0 ? '' : 'none';
    if (prog >= 0) hud.objProgFill.style.width = (prog * 100).toFixed(1) + '%';
  } else {
    if (_prev.objTitle !== '') { _prev.objTitle = ''; hud.objTitle.textContent = 'NO OBJECTIVE'; hud.objSub.textContent = ''; }
    hud.objProg.style.display = 'none';
  }

  // ship condition
  setBar(hud.hullBar, S.hull / shipStats.hullMax, S.hull <= shipStats.hullMax * 0.25 ? 'bad' : '');
  setBar(hud.fuelBar, S.fuel / shipStats.fuelMax, S.fuel <= shipStats.fuelMax * 0.15 ? 'bad' : '');
  setBar(hud.powBar, S.throttle, '');
  hud.hullBar.val.textContent = Math.ceil(S.hull) + '/' + Math.round(shipStats.hullMax);
  hud.fuelBar.val.textContent = Math.ceil(S.fuel) + '/' + Math.round(shipStats.fuelMax);
  hud.powBar.val.textContent = Math.round(S.throttle * 100) + '%';
  hud.moneyVal.textContent = fmtMoney(game.money);
  hud.scoreVal.textContent = fmtMoney(game.score);
  hud.bestVal.textContent = fmtMoney(game.best);

  updateSecondary();
  updateMessages();
}

function setBar(bar, frac, cls) {
  frac = clamp(frac, 0, 1);
  bar.fill.style.width = (frac * 100).toFixed(1) + '%';
  bar.fill.className = 'bar-fill' + (cls ? ' ' + cls : '');
}

function fmtMass(mu) {
  if (mu <= 0) return '0';
  if (mu < 1000) return mu.toFixed(0);
  if (mu < 1e6) return (mu / 1000).toFixed(1) + 'k';
  return (mu / 1e6).toFixed(2) + 'M';
}

// ---------------------------------------------------------------------------
// Secondary guidance: the ship's orbit relative to the dominant body.
// ---------------------------------------------------------------------------
function updateSecondary() {
  const S = ship;
  const dom = dominantBody(S.x, S.y);
  if (!dom) {
    for (const k in hud.secRows) hud.secRows[k].textContent = '—';
    return;
  }
  const rx = S.x - dom.x, ry = S.y - dom.y;
  const vx = S.vx - dom.vx, vy = S.vy - dom.vy;
  const orb = orbitElements(rx, ry, vx, vy, dom.mu);
  const alt = Math.max(0, orb.r - dom.radius);
  setRow(hud.secRows, 'body', dom.name);
  setRow(hud.secRows, 'alt', fmtDist(alt));
  setRow(hud.secRows, 'vel', fmtSpeed(orb.v));
  setRow(hud.secRows, 'peri', fmtDist(orb.peri - dom.radius));
  setRow(hud.secRows, 'apo', orb.bound ? fmtDist(orb.apo - dom.radius) : 'ESCAPE');
  setRow(hud.secRows, 'ecc', orb.e.toFixed(3));
  setRow(hud.secRows, 'per', orb.bound ? fmtTime(orb.period) : '—');
  const state = !orb.bound ? 'ESCAPING' : orb.e > 0.9 ? 'IMPACT' : orb.e > 0.02 ? 'ORBIT' : 'CIRCULAR';
  setRow(hud.secRows, 'state', state);
  hud.secRows.state.className = 'val ' + (!orb.bound ? 'warn' : orb.e > 0.9 ? 'bad' : 'good');

  drawSecPlot(dom, orb);
}

function drawSecPlot(dom, orb) {
  const c = hud.secCtx;
  const w = hud.secCanvas.clientWidth, h = hud.secCanvas.clientHeight;
  if (!w || !h) return;
  c.clearRect(0, 0, w, h);
  c.fillStyle = 'rgba(6,10,20,0.6)';
  c.fillRect(0, 0, w, h);

  // Collect the relative path from the ghost buffer (decimated).
  const n = ghost.pts.length / 2;
  const i0 = clamp(ghostShipIndex(), 0, Math.max(0, n - 1));
  const iEnd = ghost.impact ? Math.min(n - 1, Math.round((ghost.impact.t - ghost.t0) / CONFIG.DT)) : n - 1;
  const K = 160;
  const pts = [];
  const tmp = { x: 0, y: 0 };
  for (let k = 0; k <= K; k++) {
    const i = i0 + Math.round((iEnd - i0) * (k / K));
    if (i >= n) break;
    const t = ghost.t0 + i * CONFIG.DT;
    // body position at t
    let bx = dom.system.cx, by = dom.system.cy;
    for (const o of dom.orbits) { orbitPos(o, t, tmp); bx += tmp.x; by += tmp.y; }
    pts.push(ghost.pts[i * 2] - bx, ghost.pts[i * 2 + 1] - by);
  }
  // current position
  pts.push(ship.x - dom.x, ship.y - dom.y);

  // fit
  let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    minx = Math.min(minx, pts[i]); maxx = Math.max(maxx, pts[i]);
    miny = Math.min(miny, pts[i + 1]); maxy = Math.max(maxy, pts[i + 1]);
  }
  if (!isFinite(minx)) return;
  const cxw = (minx + maxx) / 2, cyw = (miny + maxy) / 2;
  const span = Math.max(maxx - minx, maxy - miny, 1) * 1.35;
  const scale = Math.min(w, h) / span;
  const ox = w / 2 - cxw * scale, oy = h / 2 - cyw * scale;

  // body disk (the body sits at relative position (0,0))
  const br = Math.max(dom.radius * scale, 1.5);
  c.fillStyle = 'rgba(120,150,190,0.25)';
  c.beginPath(); c.arc(ox, oy, br, 0, TAU); c.fill();

  // path
  c.strokeStyle = 'rgba(110,231,255,0.8)';
  c.lineWidth = 1.2;
  c.beginPath();
  for (let i = 0; i < pts.length; i += 2) {
    const x = ox + pts[i] * scale, y = oy + pts[i + 1] * scale;
    if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
  }
  c.stroke();

  // ship dot (actual current position, which may differ from the ghost while
  // the engine is firing)
  c.fillStyle = '#7dffa8';
  c.beginPath();
  c.arc(ox + (ship.x - dom.x) * scale, oy + (ship.y - dom.y) * scale, 2.5, 0, TAU);
  c.fill();
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------
function updateMessages() {
  const now = game.wallTime;
  const box = hud.msgBox;
  // prune
  while (game.messages.length && now - game.messages[0].t > 6) game.messages.shift();
  // rebuild only when the set changes
  const key = game.messages.map(m => m.text).join('|');
  if (_prev.msgKey === key) return;
  _prev.msgKey = key;
  box.textContent = '';
  for (const m of game.messages.slice(-4)) {
    const d = el('div', 'msg' + (m.cls ? ' ' + m.cls : ''), box, m.text);
    d.style.opacity = clamp(1 - (now - m.t) / 6, 0, 1);
  }
}

function message(text, cls) {
  game.messages.push({ text, cls: cls || '', t: game.wallTime });
  if (game.messages.length > 12) game.messages.shift();
}