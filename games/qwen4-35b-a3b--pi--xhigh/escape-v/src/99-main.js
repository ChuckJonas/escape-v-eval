// ============================================================================
// ESCAPE-V :: 99-main.js
// Game state, the frame loop, missions, economy, upgrades, story and bootstrap.
// ============================================================================

const game = {
  state: 'title',        // title | playing | paused | dead
  time: 0,               // simulated seconds
  wallTime: 0,           // real seconds
  warp: 1,
  money: 0,
  score: 0,
  best: 0,
  upgrades: {},
  missions: [],
  currentMissionIndex: 0,
  targetBody: null,
  messages: [],
  particles: [],
  events: [],
  dialogQueue: [],
  stats: { systems: 0, missions: 0, debris: 0, maxDepth: 0, distance: 0 },
  stabilizer: true,
  story: true,
  ghostDirty: false,
  forceVersion: 0,
  shake: 0,
  adrift: 0,
  hullFlash: 0,
  seed: 0,
  rng: null,
  missionId: 1,
  storySeen: {},
  lastPos: { x: 0, y: 0 },
};

// ---------------------------------------------------------------------------
// Upgrades
// ---------------------------------------------------------------------------
const UPGRADES = [
  { key: 'engine', name: 'ENGINE', max: 5, base: 380, desc: '+25% thrust per level' },
  { key: 'tank', name: 'FUEL TANK', max: 5, base: 320, desc: '+30% fuel per level' },
  { key: 'hull', name: 'HULL PLATING', max: 5, base: 320, desc: '+30% hull per level' },
  { key: 'rcs', name: 'RCS THRUSTERS', max: 3, base: 280, desc: '+22% turn rate per level' },
  { key: 'heatShield', name: 'HEAT SHIELD', max: 3, base: 420, desc: '-30% heat damage per level' },
  { key: 'radShield', name: 'RAD SHIELD', max: 3, base: 420, desc: '-34% radiation damage per level' },
  { key: 'sensors', name: 'SENSOR ARRAY', max: 3, base: 360, desc: 'sees further on the map' },
  { key: 'tractor', name: 'TRACTOR BEAM', max: 2, base: 480, desc: 'collects debris at range' },
  { key: 'autopilot', name: 'AUTOPILOT', max: 1, base: 850, desc: 'flies to your target (A)' },
];

function upgradeCost(up, lvl, depth) {
  return Math.round(up.base * Math.pow(1.75, lvl) * (1 + 0.15 * depth));
}

function buyUpgrade(up, depth) {
  const lvl = game.upgrades[up.key] || 0;
  if (lvl >= up.max) return false;
  const cost = upgradeCost(up, lvl, depth);
  if (game.money < cost) return false;
  game.money -= cost;
  game.upgrades[up.key] = lvl + 1;
  refreshShipStats();
  message(up.name + ' → Lv ' + (lvl + 1), 'good');
  if (up.key === 'autopilot') message('Autopilot installed. Press A to engage.', 'good');
  return true;
}

function sellUpgrade(up) {
  const lvl = game.upgrades[up.key] || 0;
  if (lvl <= 0) return;
  const refund = Math.floor(upgradeCost(up, lvl - 1, universe.current ? universe.current.depth : 0) * 0.5);
  game.money += refund;
  game.upgrades[up.key] = lvl - 1;
  refreshShipStats();
  message(up.name + ' → Lv ' + (lvl - 1) + ' (+' + fmtMoney(refund) + ')', 'sys');
}

// ---------------------------------------------------------------------------
// Economy
// ---------------------------------------------------------------------------
function priceMod() {
  const sys = universe.current;
  const depth = sys ? sys.depth : 0;
  return 1 + CONFIG.DEPTH_PRICE * depth;
}

function buyFuel(amount) {
  amount = Math.min(amount, shipStats.fuelMax - ship.fuel);
  if (amount <= 0.01) { message('Tank is full', 'sys'); return; }
  const cost = Math.ceil(amount * CONFIG.FUEL_PRICE * priceMod());
  if (game.money < cost) { message('Not enough credits', 'warn'); audio.play('deny'); return; }
  game.money -= cost;
  ship.fuel = Math.min(shipStats.fuelMax, ship.fuel + amount);
  message('+' + Math.ceil(amount) + ' fuel  (-' + fmtMoney(cost) + ')', 'sys');
  audio.play('buy');
}

function repairHull(amount) {
  amount = Math.min(amount, shipStats.hullMax - ship.hull);
  if (amount <= 0.01) { message('Hull is intact', 'sys'); return; }
  const cost = Math.ceil(amount * CONFIG.REPAIR_PRICE * priceMod());
  if (game.money < cost) { message('Not enough credits', 'warn'); audio.play('deny'); return; }
  game.money -= cost;
  ship.hull = Math.min(shipStats.hullMax, ship.hull + amount);
  message('Hull repaired  (-' + fmtMoney(cost) + ')', 'sys');
  audio.play('buy');
}

game.earn = function (amount, source) {
  amount = Math.round(amount);
  if (amount <= 0) return;
  game.money += amount;
  game.score += amount;
  if (game.score > game.best) { game.best = game.score; saveBest(); }
  if (source === 'mission') message('+' + fmtMoney(amount) + ' credits', 'good');
};

// ---------------------------------------------------------------------------
// Missions
// ---------------------------------------------------------------------------
function pickMissionSystem() {
  const cur = universe.current;
  if (!cur) return null;
  // Mostly the current system, sometimes a neighbour.
  if (game.rng.chance(0.7)) return cur;
  const others = universe.systems.filter(s => s !== cur);
  return others.length ? game.rng.pick(others) : cur;
}

function pickMissionTarget(sys, rng, type) {
  // Target selection depends on the job: deliveries and races must be at a
  // body you can actually dock with; salvage wants debris/rocks; survey is
  // happy with anything.
  let cands;
  if (type === 'deliver' || type === 'race') {
    cands = sys.bodies.filter(b => b.settlement || b.kind === B_STATION ||
      (b.kind === B_MOON && b.radius > 14));
  } else if (type === 'salvage') {
    cands = sys.bodies.filter(b => b.kind === B_DEBRIS || b.kind === B_ROCK);
  } else {
    cands = sys.bodies.filter(b =>
      b.settlement || b.kind === B_STATION || b.kind === B_ANOMALY ||
      (b.kind === B_MOON && b.radius > 14) || (b.kind === B_ROCK && rng.chance(0.3)));
  }
  if (!cands.length) return null;
  // Prefer nearer targets for low depths, farther for variety.
  cands.sort((a, b) => bodyDistance(ship.x, ship.y, a) - bodyDistance(ship.x, ship.y, b));
  const idx = Math.floor(Math.pow(rng(), 1.5) * cands.length);
  return cands[Math.min(idx, cands.length - 1)];
}

function generateMission() {
  const rng = game.rng;
  // Try a few (system, type) combinations before giving up, so that one
  // empty system can never wipe out the whole job board.
  const types = ['deliver', 'survey', 'race', 'salvage'];
  for (let attempt = 0; attempt < 4; attempt++) {
    const sys = pickMissionSystem();
    if (!sys) continue;
    // Deeper systems favour riskier jobs.
    let type = types[rng.int(0, types.length - 1)];
    if (sys.depth >= 3 && rng.chance(0.3)) type = 'race';
    const target = pickMissionTarget(sys, rng, type);
    if (!target) continue;
    return buildMission(sys, type, target);
  }
  return null;
}

function buildMission(sys, type, target) {
  const rng = game.rng;
  const dist = bodyDistance(ship.x, ship.y, target);
  const depthF = 1 + 0.35 * sys.depth;
  const distF = 1 + dist / 1600;
  const riskF = 1 + target.hazard * 0.5 + sys.danger * 0.4;
  let typeF = 1;
  let deadline;
  switch (type) {
    case 'deliver': typeF = 1.0; break;
    case 'survey': typeF = 1.25; break;
    case 'race': typeF = 1.6; break;
    case 'salvage': typeF = 0.85; break;
  }
  const reward = Math.round(CONFIG.MISSION_BASE * distF * depthF * riskF * typeF);
  const m = {
    id: game.missionId++,
    type, title: missionTitle(type, target, sys),
    desc: missionDesc(type, target, sys),
    targetBody: target,
    targetSystem: sys,
    reward,
    deadline: undefined,
    progress: undefined,
    surveyTime: 0,
    collected: 0,
  };
  if (type === 'race') {
    const speed = 55;
    m.deadline = game.time + Math.max(45, dist / speed * 1.8 + 40);
  }
  if (type === 'survey') m.need = 18;
  if (type === 'salvage') m.need = 6 + Math.floor(sys.depth * 1.5);
  return m;
}

function missionTitle(type, target, sys) {
  switch (type) {
    case 'deliver': return 'DELIVERY → ' + target.name;
    case 'survey': return 'SURVEY ' + target.name;
    case 'race': return 'TIME TRIAL → ' + target.name;
    case 'salvage': return 'SALVAGE IN ' + sys.name;
  }
  return 'JOB';
}

function missionDesc(type, target, sys) {
  switch (type) {
    case 'deliver': return 'Dock at ' + target.name + ' and hand over the manifest.';
    case 'survey': return 'Hold station near ' + target.name + ' and scan it.';
    case 'race': return 'Reach ' + target.name + ' before the clock runs out.';
    case 'salvage': return 'Recover fragments in the ' + sys.name + ' belts.';
  }
  return '';
}

game.currentMission = function () {
  return game.missions[game.currentMissionIndex] || null;
};

game.cycleTarget = function () {
  if (!game.missions.length) return;
  game.currentMissionIndex = (game.currentMissionIndex + 1) % game.missions.length;
  const m = game.currentMission();
  game.targetBody = m ? m.targetBody : null;
  message('Target: ' + (m ? m.title : '—'), 'sys');
  audio.play('click');
};

game.setTargetBody = function (b) {
  game.targetBody = b;
  game.currentMissionIndex = -1;
  message('Target: ' + b.name, 'sys');
};

function checkMissions() {
  for (let i = game.missions.length - 1; i >= 0; i--) {
    const m = game.missions[i];
    let done = false;
    switch (m.type) {
      case 'deliver':
        done = ship.docked === m.targetBody;
        break;
      case 'survey': {
        const near = ship.docked === m.targetBody ||
          (m.targetBody && bodyDistance(ship.x, ship.y, m.targetBody) < m.targetBody.radius * 8 + 300);
        if (near) { m.surveyTime += CONFIG.DT * Math.max(1, game.warp); m.progress = clamp(m.surveyTime / m.need, 0, 1); }
        done = m.surveyTime >= m.need;
        break;
      }
      case 'race':
        done = (m.targetBody && bodyDistance(ship.x, ship.y, m.targetBody) < m.targetBody.radius * 4 + 120);
        if (!done && m.deadline !== undefined && game.time > m.deadline) {
          // failed
          game.missions.splice(i, 1);
          if (i === game.currentMissionIndex) game.currentMissionIndex = 0;
          message('Mission failed: ' + m.title, 'warn');
          game.missions.push(generateMission());
          continue;
        }
        break;
      case 'salvage':
        m.progress = clamp(m.collected / m.need, 0, 1);
        done = m.collected >= m.need;
        break;
    }
    if (done) {
      game.earn(m.reward, 'mission');
      game.stats.missions++;
      message('Mission complete: ' + m.title + '  +' + fmtMoney(m.reward), 'good');
      audio.play('mission');
      game.missions.splice(i, 1);
      if (game.currentMissionIndex >= game.missions.length) game.currentMissionIndex = 0;
      const nm = generateMission();
      if (nm) game.missions.push(nm);
      if (i === game.currentMissionIndex || game.currentMissionIndex < 0) {
        game.currentMissionIndex = clamp(game.currentMissionIndex, 0, Math.max(0, game.missions.length - 1));
        const cm = game.currentMission();
        game.targetBody = cm ? cm.targetBody : null;
      }
    }
  }
  // Keep the target in sync with the current mission when the player is not
  // free-flying (a map pick pins a free target until the next Tab or completion).
  const cm = game.currentMission();
  if (cm && game.currentMissionIndex >= 0 && game.targetBody !== cm.targetBody) {
    game.targetBody = cm.targetBody;
  }
}

// ---------------------------------------------------------------------------
// Story
// ---------------------------------------------------------------------------
const STORY = [
  { depth: 1, text: 'Survey log 001: The chain of systems goes further than the charts said. Something arranged these stars in a line, and the line does not end.' },
  { depth: 2, text: 'Survey log 014: We found a beacon older than any star here. It is still broadcasting. It is counting down to something.' },
  { depth: 4, text: 'Survey log 033: The debris fields are not debris. They are what is left of a fleet that tried to leave before the countdown finished.' },
  { depth: 6, text: 'Survey log 051: The systems out here are older, heavier, stranger. I think we are walking down a corridor built by something that wanted to be found.' },
  { depth: 9, text: 'Survey log 077: I have stopped naming the bodies. The catalogue gives them numbers now, and the numbers go up forever.' },
  { depth: 13, text: 'Survey log ????: If you are reading this, the line has reached you too. Keep flying. Whoever built the corridor wanted it walked. Walk it well.' },
];

function checkStory() {
  if (!game.story) return;
  const d = game.stats.maxDepth;
  for (const s of STORY) {
    if (d >= s.depth && !game.storySeen[s.depth]) {
      game.storySeen[s.depth] = true;
      showDialog(s.text);
    }
  }
}

// ---------------------------------------------------------------------------
// Autopilot: turns with the RCS and fires the main engine. Real physics only.
// ---------------------------------------------------------------------------
function autopilotStep(dt, t) {
  const S = ship;
  S.auto.thrust = false;
  S.auto.angAcc = 0;
  if (S.docked) { S.auto.thrust = true; return; }
  const tgt = game.targetBody;
  if (!tgt) return;
  const dx = tgt.x - S.x, dy = tgt.y - S.y;
  const dist = Math.hypot(dx, dy);
  const desired = Math.atan2(dy, dx);
  const dAng = angleDelta(S.ang, desired);
  S.auto.angAcc = clamp(dAng * 5, -shipStats.turnAccel, shipStats.turnAccel);

  const willHit = ghost.impact && ghost.impact.body === tgt;
  const close = dist < tgt.radius * 6 + 400;
  if (!willHit && !close) {
    S.auto.thrust = true;
  } else if (close) {
    // Match the target's velocity: burn against relative motion.
    const rvx = S.vx - tgt.vx, rvy = S.vy - tgt.vy;
    const rel = Math.hypot(rvx, rvy);
    if (rel > 3) {
      const retro = Math.atan2(-rvy, -rvx);
      const dd = angleDelta(S.ang, retro);
      S.auto.angAcc = clamp(dd * 5, -shipStats.turnAccel, shipStats.turnAccel);
      S.auto.thrust = rel > 1.5;
    }
  }
}

// ---------------------------------------------------------------------------
// Run lifecycle
// ---------------------------------------------------------------------------
game.startRun = function () {
  game.seed = (Math.random() * 0x7fffffff) | 0;
  universeReset(game.seed);
  game.rng = makeRNG(game.seed ^ 0x9e3779b9);
  game.upgrades = { engine: 0, tank: 0, hull: 0, rcs: 0, heatShield: 0, radShield: 0, sensors: 0, tractor: 0, autopilot: 0 };
  refreshShipStats();
  ship.hull = shipStats.hullMax;
  ship.fuel = shipStats.fuelMax;
  ship.dead = false;
  ship.deadCause = '';
  ship.throttle = 0;
  ship.angVel = 0;
  ship.autopilot = false;
  ship.auto = { thrust: false, angAcc: 0 };
  game.money = 0;
  game.score = 0;
  game.missions = [];
  game.currentMissionIndex = 0;
  game.targetBody = null;
  game.messages = [];
  game.particles = [];
  game.events = [];
  game.dialogQueue = [];
  game.storySeen = {};
  game.stats = { systems: 1, missions: 0, debris: 0, maxDepth: 0, distance: 0 };
  game.time = 0;
  game.warp = 1;
  game.adrift = 0;
  game.stabilizer = true;
  game.forceVersion++;
  game.ghostDirty = true;

  // Start docked at a station in the first system: safe, and never alone.
  const sys = universe.systems[0];
  const station = sys.bodies.find(b => b.kind === B_STATION) || sys.bodies[0];
  ship.docked = station;
  ship.dockAngle = Math.PI;
  ship.ang = 0;
  ship.x = station.x + Math.cos(ship.dockAngle) * (station.radius + CONFIG.SHIP_RADIUS + 1);
  ship.y = station.y + Math.sin(ship.dockAngle) * (station.radius + CONFIG.SHIP_RADIUS + 1);
  ship.vx = station.vx; ship.vy = station.vy;
  cam.x = ship.x; cam.y = ship.y;
  cam.zoom = cam.zoomT = 0.02;

  // First objectives.
  for (let i = 0; i < 3; i++) {
    const m = generateMission();
    if (m) game.missions.push(m);
  }
  game.currentMissionIndex = 0;
  const cm = game.currentMission();
  game.targetBody = cm ? cm.targetBody : null;

  game.state = 'playing';
  closeOverlay();
  message('Welcome back, pilot. Dock with a station to trade. T opens the map.', 'sys');
  message('First objective: ' + (cm ? cm.title : '—'), 'good');
};

game.endRun = function (cause) {
  if (game.state === 'dead') return;
  game.state = 'dead';
  ship.dead = true;
  if (game.score > game.best) { game.best = game.score; }
  saveBest();
  showRunEnd(cause);
  audio.play('alarm');
};

// ---------------------------------------------------------------------------
// Settings & saves
// ---------------------------------------------------------------------------
function saveSettings() {
  try {
    localStorage.setItem('escapev.settings', JSON.stringify({ sound: audio.enabled, story: game.story }));
  } catch (e) { /* private mode */ }
}
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem('escapev.settings') || '{}');
    if (s.sound === false) audio.enabled = false;
    if (s.story === false) game.story = false;
  } catch (e) { /* ignore */ }
}
function saveBest() {
  try { localStorage.setItem('escapev.best', '' + game.best); } catch (e) { /* ignore */ }
}
function loadBest() {
  try { game.best = parseInt(localStorage.getItem('escapev.best') || '0', 10) || 0; } catch (e) { game.best = 0; }
}

// ---------------------------------------------------------------------------
// Frame loop
// ---------------------------------------------------------------------------
let lastNow = 0;
let accumulator = 0;

function frame(now) {
  requestAnimationFrame(frame);
  if (!lastNow) lastNow = now;
  let dtReal = (now - lastNow) / 1000;
  lastNow = now;
  if (dtReal > 0.25) dtReal = 0.25;   // tab was hidden etc.
  game.wallTime += dtReal;

  // The simulation runs during play (unless an overlay is open) and behind the
  // title / run-end screens so the universe keeps moving as a backdrop.
  const simActive = (game.state === 'playing' ? !ui.current : true) && !window.__pauseLoop;
  if (simActive) stepSim(dtReal);
  else updateCamera(dtReal);

  render(game.wallTime);
  updateHUD();
  audio.update(dtReal);
  if (game.hullFlash > 0) game.hullFlash = Math.max(0, game.hullFlash - dtReal * 1.5);
}

function stepSim(dtReal) {
  // --- time warp ---------------------------------------------------------
  if (input.warp) game.warp = Math.min(CONFIG.WARP_MAX, game.warp + dtReal * 14);
  else game.warp = Math.max(1, game.warp - dtReal * 40);

  // --- player zoom ---------------------------------------------------------
  if (input.zoomIn || input.zoomOut) {
    const f = Math.exp((input.zoomIn ? 1 : -1) * dtReal * 1.4);
    const lim = zoomLimits();
    cam.zoomT = clamp(cam.zoomT * f, lim.min, lim.max);
  }

  // --- fixed timestep ------------------------------------------------------------
  const dtSim = dtReal * game.warp;
  accumulator += dtSim;
  let steps = Math.floor(accumulator / CONFIG.DT);
  if (steps > CONFIG.MAX_STEPS_PER_FRAME) { steps = CONFIG.MAX_STEPS_PER_FRAME; accumulator = 0; }
  else accumulator -= steps * CONFIG.DT;

  const t0 = game.time;
  game.time = t0 + steps * CONFIG.DT;

  updateShipControls(steps * CONFIG.DT, game.time);
  for (let i = 0; i < steps; i++) {
    stepShipPhysics(CONFIG.DT, t0 + i * CONFIG.DT);
  }

  // --- world ----------------------------------------------------------------
  const px = ship.lastPos.x, py = ship.lastPos.y;
  game.stats.distance += Math.hypot(ship.x - px, ship.y - py);
  ship.lastPos.x = ship.x; ship.lastPos.y = ship.y;

  ensureSystemsAhead(ship.x, ship.y);
  cullSystems(ship.x, ship.y);
  const sys = universe.current;
  if (sys && !sys.discovered) {
    sys.discovered = true;
    game.stats.systems++;
    game.stats.maxDepth = Math.max(game.stats.maxDepth, sys.depth);
    message('Entering ' + sys.name + '  ·  danger ' + Math.round(sys.danger * 100) + '%', 'sys');
    checkStory();
  }
  if (universe.systems.length > 6) game.forceVersion++;

  refreshBodies(game.time);
  updatePrediction();
  checkMissions();
  updateCamera(dtReal);
  updateParticles(dtReal);
  processEvents();
}

function processEvents() {
  for (const ev of game.events) {
    switch (ev.type) {
      case 'collect': {
        // salvage missions count debris
        for (const m of game.missions) if (m.type === 'salvage') m.collected++;
        break;
      }
      case 'dock': {
        message('Docked at ' + ev.body.name + '. Enter for services.', 'sys');
        break;
      }
      case 'landed': {
        if (ev.safe) message('Safe touchdown on ' + ev.body.name, 'good');
        else message('Rough landing on ' + ev.body.name + ' — hull damage', 'warn');
        break;
      }
    }
  }
  game.events.length = 0;
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
function boot() {
  initRenderer();
  initHUD();
  initUI();
  initInput();
  loadSettings();
  loadBest();
  if (ui.titleBest) ui.titleBest.textContent = 'Best score: ' + fmtMoney(game.best);

  // A live universe behind the title screen.
  universeReset((Math.random() * 0x7fffffff) | 0);
  game.rng = makeRNG(12345);
  game.upgrades = { engine: 0, tank: 0, hull: 0, rcs: 0, heatShield: 0, radShield: 0, sensors: 0, tractor: 0, autopilot: 0 };
  refreshShipStats();
  ship.hull = shipStats.hullMax;
  ship.fuel = shipStats.fuelMax;
  ship.auto = { thrust: false, angAcc: 0 };
  const sys0 = universe.systems[0];
  const st0 = sys0.bodies.find(b => b.kind === B_STATION) || sys0.bodies[0];
  ship.docked = st0;
  ship.dockAngle = Math.PI;
  ship.x = st0.x; ship.y = st0.y;
  refreshBodies(0);
  ship.x = st0.x + Math.cos(ship.dockAngle) * (st0.radius + CONFIG.SHIP_RADIUS + 1);
  ship.y = st0.y + Math.sin(ship.dockAngle) * (st0.radius + CONFIG.SHIP_RADIUS + 1);
  cam.x = ship.x; cam.y = ship.y;
  cam.zoom = cam.zoomT = 0.02;
  openOverlay('title');

  requestAnimationFrame(frame);
}

// Deterministic stepping used by the test harness (and handy for debugging).
function advanceSim(seconds) {
  const n = Math.round(seconds / CONFIG.DT);
  const t0 = game.time;
  game.time = t0 + n * CONFIG.DT;
  updateShipControls(n * CONFIG.DT, game.time);
  for (let i = 0; i < n; i++) stepShipPhysics(CONFIG.DT, t0 + i * CONFIG.DT);
  ensureSystemsAhead(ship.x, ship.y);
  cullSystems(ship.x, ship.y);
  refreshBodies(game.time);
  updatePrediction();
  checkMissions();
}
window.__pauseLoop = false;

// Debug handle: lets tests (and curious players) inspect the simulation.
window.ESCAPEV = {
  game, ship, universe, cam, input, ghost, CONFIG, shipStats,
  advance: advanceSim, refreshBodies, nearestBody, bodyDistance,
  orbitElements, dominantBody, gravityAt, orbitPos, bodyHitAt,
  generateSystem, universeReset, makeRNG,
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();