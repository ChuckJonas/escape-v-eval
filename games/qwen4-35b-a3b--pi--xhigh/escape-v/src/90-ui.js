// ============================================================================
// ESCAPE-V :: 90-ui.js
// Full-screen overlays: title, pause/settings/help, navigation map, station
// services, story dialogs and the run-end screen.
// ============================================================================

const ui = {
  overlays: {},
  current: null,
  mapCanvas: null,
  mapCtx: null,
};

function button(label, cls, onclick) {
  const b = el('button', 'btn ' + (cls || ''), null, label);
  b.addEventListener('click', (e) => { e.stopPropagation(); audio.init(); audio.play('click'); onclick(e); });
  return b;
}

function section(title) {
  const s = el('div', 'ui-section');
  el('div', 'ui-section-title', s, title);
  return s;
}

function infoRow(parent, lab, val) {
  const r = el('div', 'ui-row', parent);
  el('span', 'ui-lab', r, lab);
  const v = el('span', 'ui-val', r, val);
  return v;
}

// ---------------------------------------------------------------------------
// Overlay plumbing
// ---------------------------------------------------------------------------
function makeOverlay(id, cls) {
  const d = el('div', 'overlay ' + (cls || ''), document.getElementById('overlays'));
  d.style.display = 'none';
  ui.overlays[id] = d;
  return d;
}

function openOverlay(id) {
  for (const k in ui.overlays) ui.overlays[k].style.display = (k === id) ? '' : 'none';
  ui.current = id;
  document.body.classList.toggle('overlay-open', id !== null);
}
function closeOverlay() {
  for (const k in ui.overlays) ui.overlays[k].style.display = 'none';
  ui.current = null;
  document.body.classList.remove('overlay-open');
  // Queued story text appears once the player is back in the cockpit.
  if (game.state === 'playing' && game.story && game.dialogQueue.length) showDialogNow();
}

function initUI() {
  buildTitle();
  buildPause();
  buildMap();
  buildStation();
  buildRunEnd();
  buildDialog();
}

// ---------------------------------------------------------------------------
// Title
// ---------------------------------------------------------------------------
function buildTitle() {
  const o = makeOverlay('title', 'ov-title');
  const box = el('div', 'title-box', o);
  el('div', 'title-name', box, 'ESCAPE-V');
  el('div', 'title-tag', box, 'a 2D space roguelike');
  el('div', 'title-blurb', box,
    'Your ship is all that is left of a survey that went wrong. Fly out through an endless chain of star systems, take what pays, and keep the hull in one piece. Every run ends when the ship is lost.');
  const best = el('div', 'title-best', box, '');
  ui.titleBest = best;
  const row = el('div', 'title-buttons', box);
  row.appendChild(button('BEGIN RUN', 'btn-big', () => { closeOverlay(); game.startRun(); }));
  el('div', 'title-hint', box, 'Arrow keys fly · Space burns · W warps · T map · Esc menu');
  o.addEventListener('click', (e) => { if (e.target === o) { closeOverlay(); game.startRun(); } });
}

// ---------------------------------------------------------------------------
// Pause / settings / help
// ---------------------------------------------------------------------------
function buildPause() {
  const o = makeOverlay('pause', 'ov-pause');
  const box = el('div', 'pause-box', o);
  el('div', 'pause-title', box, 'PAUSED');
  const row = el('div', 'pause-buttons', box);
  row.appendChild(button('RESUME', 'btn-big', () => ui.escKey()));
  row.appendChild(button('CONTROLS', '', () => { ui.showHelp(true); }));
  row.appendChild(button('ABANDON RUN', 'btn-danger', () => { closeOverlay(); game.endRun('abandoned'); }));

  const set = section('SETTINGS');
  box.appendChild(set);
  const soundRow = el('div', 'ui-row', set);
  el('span', 'ui-lab', soundRow, 'SOUND');
  const soundBtn = el('button', 'btn btn-toggle', soundRow, '');
  soundBtn.addEventListener('click', () => { audio.setEnabled(!audio.enabled); soundBtn.textContent = audio.enabled ? 'ON' : 'OFF'; });
  ui.soundBtn = soundBtn;
  soundBtn.textContent = audio.enabled ? 'ON' : 'OFF';

  const storyRow = el('div', 'ui-row', set);
  el('span', 'ui-lab', storyRow, 'STORY TEXT');
  const storyBtn = el('button', 'btn btn-toggle', storyRow, '');
  storyBtn.addEventListener('click', () => { game.story = !game.story; saveSettings(); storyBtn.textContent = game.story ? 'ON' : 'OFF'; });
  ui.storyBtn = storyBtn;
  storyBtn.textContent = game.story ? 'ON' : 'OFF';

  const touchRow = el('div', 'ui-row', set);
  el('span', 'ui-lab', touchRow, 'TOUCH CONTROLS');
  const touchBtn2 = el('button', 'btn btn-toggle', touchRow, '');
  touchBtn2.addEventListener('click', () => {
    if (touchActive) { touchActive = false; document.body.classList.remove('touch'); document.getElementById('touch').textContent = ''; }
    else enableTouch();
    touchBtn2.textContent = touchActive ? 'ON' : 'OFF';
  });
  ui.touchBtn = touchBtn2;
  touchBtn2.textContent = touchActive ? 'ON' : 'OFF';

  const help = section('CONTROLS');
  help.id = 'help-section';
  box.appendChild(help);
  const controls = [
    ['← →', 'Turn left / right'],
    ['↑ ↓', 'Point prograde / retrograde'],
    ['Space', 'Main engine'],
    ['S', 'Stabiliser on / off'],
    ['W', 'Time warp (hold)'],
    ['− =', 'Zoom out / in (or wheel)'],
    ['Tab', 'Next mission target'],
    ['T', 'Targets map'],
    ['V', 'Show the star system (hold)'],
    ['Enter', 'Open station when landed'],
    ['Esc', 'Pause / settings / help'],
  ];
  for (const [k, d] of controls) {
    const r = el('div', 'ui-row', help);
    el('span', 'ui-key', r, k);
    el('span', 'ui-desc', r, d);
  }
  el('div', 'ui-note', help, 'Flight aids (autopilot, nav computer) are bought at stations. They fly the ship with the real physics — the flame you see is the burn that moves you.');
}

// ---------------------------------------------------------------------------
// Navigation map (T)
// ---------------------------------------------------------------------------
function buildMap() {
  const o = makeOverlay('map', 'ov-map');
  const box = el('div', 'map-box', o);
  const head = el('div', 'map-head', box);
  el('div', 'map-title', head, 'NAVIGATION');
  head.appendChild(button('CLOSE', 'btn-small', () => ui.toggleMap()));
  const body = el('div', 'map-body', box);
  ui.mapCanvas = el('canvas', 'map-canvas', body);
  ui.mapCtx = ui.mapCanvas.getContext('2d');
  const side = el('div', 'map-side', body);
  el('div', 'map-side-title', side, 'PLACES');
  ui.mapPlaces = el('div', 'map-list', side);
  el('div', 'map-side-title', side, 'MISSIONS');
  ui.mapMissions = el('div', 'map-list', side);
  o.addEventListener('click', (e) => { if (e.target === o) ui.toggleMap(); });
}

function drawMap() {
  const c = ui.mapCtx;
  const cv = ui.mapCanvas;
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = '#05080f';
  c.fillRect(0, 0, w, h);

  // Fit the neighbourhood of the current system.
  const sys = universe.current;
  let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
  for (const s of universe.systems) {
    minx = Math.min(minx, s.cx - s.radius); maxx = Math.max(maxx, s.cx + s.radius);
    miny = Math.min(miny, s.cy - s.radius); maxy = Math.max(maxy, s.cy + s.radius);
  }
  minx = Math.min(minx, ship.x); maxx = Math.max(maxx, ship.x);
  miny = Math.min(miny, ship.y); maxy = Math.max(maxy, ship.y);
  const span = Math.max(maxx - minx, maxy - miny) * 1.15 + 1;
  const scale = Math.min(w, h) / span;
  const ox = w / 2 - (minx + maxx) / 2 * scale;
  const oy = h / 2 - (miny + maxy) / 2 * scale;
  const mx = (x) => ox + x * scale, my = (y) => oy + y * scale;

  // system rings
  for (const s of universe.systems) {
    c.strokeStyle = s === sys ? 'rgba(110,231,255,0.35)' : 'rgba(110,140,180,0.16)';
    c.lineWidth = 1;
    c.beginPath(); c.arc(mx(s.cx), my(s.cy), s.radius * scale, 0, TAU); c.stroke();
    c.fillStyle = 'rgba(140,170,210,0.6)';
    c.font = '10px ui-monospace, monospace';
    c.textAlign = 'center';
    c.fillText('SYS ' + s.depth, mx(s.cx), my(s.cy) - s.radius * scale - 5);
  }

  // bodies
  for (const s of universe.systems) {
    for (const b of s.bodies) {
      const x = mx(b.x), y = my(b.y);
      const r = Math.max(b.radius * scale, 1.2);
      c.fillStyle = b.kind === B_STAR ? '#ffd27a' : b.settlement ? '#7dffa8' : b.kind === B_BLACKHOLE ? '#c48aff' : 'rgba(150,175,205,0.8)';
      c.beginPath(); c.arc(x, y, Math.min(r, 6), 0, TAU); c.fill();
      if (b.settlement || b.kind === B_ANOMALY) {
        c.strokeStyle = 'rgba(125,255,168,0.5)';
        c.beginPath(); c.arc(x, y, Math.min(r, 6) + 3, 0, TAU); c.stroke();
      }
    }
  }

  // target
  if (game.target && game.target.body) {
    const b = game.target.body;
    c.strokeStyle = '#6ee7ff';
    c.lineWidth = 1.5;
    const x = mx(b.x), y = my(b.y);
    c.strokeRect(x - 7, y - 7, 14, 14);
  }

  // ship
  c.fillStyle = '#7dffa8';
  c.beginPath();
  const sx = mx(ship.x), sy = my(ship.y);
  c.moveTo(sx + Math.cos(ship.ang) * 6, sy + Math.sin(ship.ang) * 6);
  c.lineTo(sx + Math.cos(ship.ang + 2.5) * 5, sy + Math.sin(ship.ang + 2.5) * 5);
  c.lineTo(sx + Math.cos(ship.ang - 2.5) * 5, sy + Math.sin(ship.ang - 2.5) * 5);
  c.closePath(); c.fill();
}

function refreshMapLists() {
  const places = ui.mapPlaces;
  places.textContent = '';
  const list = [];
  for (const s of universe.systems) {
    for (const b of s.bodies) {
      if (b.settlement || b.kind === B_ANOMALY || b.kind === B_BLACKHOLE) list.push(b);
    }
  }
  list.sort((a, b) => bodyDistance(ship.x, ship.y, a) - bodyDistance(ship.x, ship.y, b));
  for (const b of list.slice(0, 40)) {
    const row = el('div', 'map-item', places);
    const dist = bodyDistance(ship.x, ship.y, b);
    el('span', 'map-name', row, b.name);
    el('span', 'map-meta', row, kindLabel(b) + ' · ' + fmtDist(dist) + (b.services ? ' · ' + servicesLabel(b) : ''));
    row.addEventListener('click', () => { game.setTargetBody(b); audio.play('click'); refreshMapLists(); });
  }

  const ml = ui.mapMissions;
  ml.textContent = '';
  for (let i = 0; i < game.missions.length; i++) {
    const m = game.missions[i];
    const row = el('div', 'map-item' + (i === game.currentMissionIndex ? ' current' : ''), ml);
    el('span', 'map-name', row, m.title);
    const dist = m.targetBody ? fmtDist(bodyDistance(ship.x, ship.y, m.targetBody)) : '—';
    el('span', 'map-meta', row, dist + ' · ' + fmtMoney(m.reward) + ' cr');
    row.addEventListener('click', () => { game.currentMissionIndex = i; audio.play('click'); refreshMapLists(); });
  }
}

function kindLabel(b) {
  switch (b.kind) {
    case B_STAR: return 'STAR';
    case B_PLANET: return b.settlement ? 'COLONY' : 'PLANET';
    case B_MOON: return b.settlement ? 'OUTPOST' : 'MOON';
    case B_STATION: return 'STATION';
    case B_ANOMALY: return 'SIGNAL';
    case B_BLACKHOLE: return 'SINGULARITY';
    default: return 'BODY';
  }
}
function servicesLabel(b) {
  if (!b.services) return '';
  const s = [];
  if (b.services.fuel) s.push('FUEL');
  if (b.services.repair) s.push('REPAIR');
  if (b.services.upgrades) s.push('UPGRADES');
  if (b.services.missions) s.push('JOBS');
  return s.join('/');
}

// ---------------------------------------------------------------------------
// Station services
// ---------------------------------------------------------------------------
function buildStation() {
  const o = makeOverlay('station', 'ov-station');
  const box = el('div', 'station-box', o);
  ui.stationBox = box;
  o.addEventListener('click', (e) => { if (e.target === o) closeOverlay(); });
}

function openStation(b) {
  const box = ui.stationBox;
  box.textContent = '';
  const head = el('div', 'station-head', box);
  el('div', 'station-title', head, b.name);
  head.appendChild(button('LEAVE', 'btn-small', () => closeOverlay()));
  el('div', 'station-sub', head, kindLabel(b) + ' · mass ' + fmtMass(b.mu) + ' · depth ' + b.system.depth);

  const svc = b.services || { fuel: false, repair: false, upgrades: false, missions: false };
  const depth = b.system.depth;
  const priceMod = (svc.priceMod || 1) * (1 + CONFIG.DEPTH_PRICE * depth);

  if (svc.fuel) {
    const s = section('FUEL');
    box.appendChild(s);
    const price = CONFIG.FUEL_PRICE * priceMod;
    infoRow(s, 'PRICE', fmtMoney(price) + ' / unit');
    infoRow(s, 'TANK', Math.ceil(ship.fuel) + ' / ' + Math.round(shipStats.fuelMax));
    const row = el('div', 'ui-row', s);
    row.appendChild(button('+10', '', () => buyFuel(10)));
    row.appendChild(button('+25', '', () => buyFuel(25)));
    row.appendChild(button('FILL', '', () => buyFuel(shipStats.fuelMax - ship.fuel)));
  }
  if (svc.repair) {
    const s = section('HULL');
    box.appendChild(s);
    const price = CONFIG.REPAIR_PRICE * priceMod;
    infoRow(s, 'HULL', Math.ceil(ship.hull) + ' / ' + Math.round(shipStats.hullMax));
    infoRow(s, 'PRICE', fmtMoney(price) + ' / point');
    const row = el('div', 'ui-row', s);
    row.appendChild(button('+10', '', () => repairHull(10)));
    row.appendChild(button('+25', '', () => repairHull(25)));
    row.appendChild(button('FULL', '', () => repairHull(shipStats.hullMax - ship.hull)));
  }
  if (svc.upgrades) {
    const s = section('UPGRADES');
    box.appendChild(s);
    for (const up of UPGRADES) {
      const lvl = game.upgrades[up.key] || 0;
      const maxed = lvl >= up.max;
      const row = el('div', 'ui-row upgrade-row', s);
      el('span', 'ui-lab', row, up.name);
      el('span', 'ui-val', row, 'Lv ' + lvl + '/' + up.max);
      el('span', 'ui-desc small', row, up.desc);
      const btns = el('span', 'ui-btns', row);
      if (!maxed) {
        const cost = upgradeCost(up, lvl, depth);
        const b2 = button('BUY ' + fmtMoney(cost), 'btn-small', () => {
          if (buyUpgrade(up, depth)) { audio.play('buy'); openStation(b); }
          else { audio.play('deny'); message('Not enough credits', 'warn'); }
        });
        btns.appendChild(b2);
      }
      if (lvl > 0) {
        const refund = Math.floor(upgradeCost(up, lvl - 1, depth) * 0.5);
        btns.appendChild(button('SELL +' + fmtMoney(refund), 'btn-small btn-ghost', () => {
          sellUpgrade(up); audio.play('buy'); openStation(b);
        }));
      }
    }
  }
  if (svc.missions) {
    const s = section('JOB BOARD');
    box.appendChild(s);
    for (let i = 0; i < game.missions.length; i++) {
      const m = game.missions[i];
      const row = el('div', 'ui-row', s);
      el('span', 'ui-lab', row, m.title);
      el('span', 'ui-desc small', row, m.desc);
      const dist = m.targetBody ? fmtDist(bodyDistance(ship.x, ship.y, m.targetBody)) : '—';
      el('span', 'ui-val', row, dist + ' · ' + fmtMoney(m.reward));
      const b2 = button(i === game.currentMissionIndex ? 'ACTIVE' : 'TARGET', 'btn-small', () => {
        game.currentMissionIndex = i; audio.play('click');
      });
      row.appendChild(b2);
    }
  }
  openOverlay('station');
}

// ---------------------------------------------------------------------------
// Run end
// ---------------------------------------------------------------------------
function buildRunEnd() {
  const o = makeOverlay('runend', 'ov-runend');
  const box = el('div', 'runend-box', o);
  ui.runendBox = box;
}

function showRunEnd(cause) {
  const box = ui.runendBox;
  box.textContent = '';
  el('div', 'runend-title', box, 'SHIP LOST');
  el('div', 'runend-cause', box, causeLabel(cause));
  const stats = el('div', 'runend-stats', box);
  infoRow(stats, 'SCORE', fmtMoney(game.score));
  infoRow(stats, 'BEST', fmtMoney(game.best));
  infoRow(stats, 'SYSTEMS', '' + game.stats.systems);
  infoRow(stats, 'MISSIONS', '' + game.stats.missions);
  infoRow(stats, 'DEPTH', '' + game.stats.maxDepth);
  infoRow(stats, 'SALVAGE', '' + game.stats.debris);
  infoRow(stats, 'FLIGHT TIME', fmtTime(game.time));
  const row = el('div', 'runend-buttons', box);
  // The new run starts from this button. It has no key.
  row.appendChild(button('NEW RUN', 'btn-big', () => { closeOverlay(); game.startRun(); }));
  openOverlay('runend');
}

function causeLabel(cause) {
  switch (cause) {
    case 'impact': return 'The hull failed on impact.';
    case 'hull': return 'Hazards wore the hull away.';
    case 'blackhole': return 'Crossed the event horizon. Nothing comes back.';
    case 'adrift': return 'Lost in the void, tank dry, no one to hear you.';
    case 'abandoned': return 'You flew away from all of it.';
    default: return 'The ship is lost.';
  }
}

// ---------------------------------------------------------------------------
// Story dialog (skippable at any time)
// ---------------------------------------------------------------------------
function buildDialog() {
  const o = makeOverlay('dialog', 'ov-dialog');
  const box = el('div', 'dialog-box', o);
  ui.dialogBox = box;
  o.addEventListener('click', nextDialog);
}

function nextDialog() {
  if (game.dialogQueue.length) showDialogNow();
  else closeOverlay();
}

function showDialog(text) {
  if (!game.story) return;
  game.dialogQueue.push(text);
  if (!ui.current) showDialogNow();
}

function showDialogNow() {
  if (!game.dialogQueue.length) { closeOverlay(); return; }
  const text = game.dialogQueue.shift();
  ui.dialogBox.textContent = '';
  el('div', 'dialog-text', ui.dialogBox, text);
  el('div', 'dialog-hint', ui.dialogBox, 'click / Esc to continue');
  openOverlay('dialog');
}

// ---------------------------------------------------------------------------
// Key handling from the input module
// ---------------------------------------------------------------------------
ui.toggleMap = function () {
  if (game.state !== 'playing') return;
  if (ui.current === 'map') { closeOverlay(); }
  else { openOverlay('map'); refreshMapLists(); drawMap(); }
  audio.play('click');
};

ui.enterKey = function () {
  if (game.state !== 'playing') return;
  if (ship.docked) { openStation(ship.docked); }
  else if (ui.current) { closeOverlay(); }
  else { message('Dock with a station or colony to use its services', 'sys'); }
};

ui.escKey = function () {
  if (game.state === 'playing') {
    if (ui.current) { closeOverlay(); }
    else { openOverlay('pause'); syncSettings(); }
  } else if (game.state === 'paused') {
    closeOverlay();
  }
};

ui.showHelp = function (show) {
  const h = document.getElementById('help-section');
  if (h) h.style.display = show ? '' : 'none';
};

function syncSettings() {
  if (ui.soundBtn) ui.soundBtn.textContent = audio.enabled ? 'ON' : 'OFF';
  if (ui.storyBtn) ui.storyBtn.textContent = game.story ? 'ON' : 'OFF';
  if (ui.touchBtn) ui.touchBtn.textContent = touchActive ? 'ON' : 'OFF';
}