/* ==========================================================================
 * ESCAPE-V — main.js
 * Game state, fixed-timestep loop, run lifecycle, jumps and shared helpers.
 * ========================================================================== */

let game = null;
let accumulator = 0;
let lastFrameMs = 0;
let realNowMs = 0;

function defaultUpgrades() {
  return { engine: 0, tank: 0, hull: 0, thermal: 0, rad: 0, warp: 0, lander: 0, scanner: 0 };
}

function makeShip() {
  return {
    x: 0, y: 0, vx: 0, vy: 0,
    heading: 0, angVel: 0,
    throttle: 0, thrustAccel: 0, thrustPower: 0,
    fuel: BASE_FUEL, hull: BASE_HULL,
    upgrades: defaultUpgrades(),
    landedBodyId: null, landAngle: 0,
    dominantId: null,
    stab: true, stabTimer: STAB_DELAY,
    rcsActive: false, rcsDir: 0, rcsTorque: 0,
    assistOn: false, assist: { armed: false, engaged: false },
    launchGuard: null,
    heat: 0, rad: 0, heatIn: 0, radIn: 0,
    trail: [],
    lastDamageAt: 0,
  };
}

function freshStats() {
  return {
    missions: 0, mainDone: 0, sideDone: 0, failed: 0, landings: 0, launches: 0,
    jumps: 0, salvage: 0, towed: 0, earned: 0, startedAt: 0, flightTime: 0,
  };
}

function createGame() {
  const settings = Object.assign({ sound: true, story: true, touch: 'auto' }, Store.get('settings', {}));
  const g = {
    phase: 'title',
    seed: 1, tick: 0,
    systems: new Map(),
    sysIndex: 0, sys: null, maxIndexReached: 0,
    ship: makeShip(),
    money: 0, score: 0, best: Number(Store.get('best', 0)) || 0,
    missions: { main: null, sides: [] },
    missionSeq: 0, cycleIdx: 0, target: null, targetChangedAt: 0,
    claimedSignals: {},
    input: { left: false, right: false, prograde: false, retrograde: false, engine: false, warp: false, vHold: false },
    inputOverride: null,
    stats: freshStats(),
    settings,
    overlay: null, overlayReturn: null,
    mapPreview: null,
    cam: {
      x: 0, y: 0, zoom: 1, logZoom: 0, userBias: 0, shake: 0, ready: false,
      mode: 'auto', fitZoom: 1, anchorX: 0, anchorY: 0, focusX: 0, focusY: 0,
      closeAlpha: 0, screenW: 0, screenH: 0, rect: null,
    },
    prediction: null, predBuiltReal: -1e9, predDirty: true, predSys: -1, predTargetKey: '',
    comms: { queue: [], current: null, currentStart: 0, shown: 0, skipNext: false },
    toast: { text: '', kind: 'info', until: 0, at: 0 },
    particles: [],
    fx: { jumpAt: -1e9, hitAt: 0, hudPulseAt: -1e9, envSfxAt: -1e9, warnAt: -1e9, lastGateHintAt: -1e9 },
    flags: {},
    storySeen: {},
    jumpCooldownUntilTick: 0,
    warpActive: 1,
    over: null,
    title: { cam: { x: 0, y: 0, zoom: 1, ready: false }, sys: null, t0: 0 },
    debug: { frameCount: 0 },
  };
  return g;
}

/* ==========================================================================
 * Shared helpers used by physics/missions/audio
 * ========================================================================== */

function playSfx(name) {
  Sound.play(name);
}

function showToast(text, kind, duration) {
  game.toast.text = text;
  game.toast.kind = kind || 'info';
  game.toast.at = realNowMs;
  game.toast.until = realNowMs + (duration || 2000);
  if (typeof renderToast === 'function') renderToast();
}

function queueDialogue(speaker, text, opts) {
  opts = opts || {};
  if (typeof commsQueue === 'function') commsQueue(speaker, text, opts);
}

function onDominantChanged(newBody, oldBody) {
  if (game.phase !== 'playing') return;
  game.domChangedAt = realNowMs;
  game.predDirty = true;
  game.forcePred = true;
  if (typeof flashSecondaryConsole === 'function') flashSecondaryConsole();
  // A subtle, non-spammy notification that the secondary guidance reference moved.
  if (game.playReal > 2) {
    showToast(`INFLUENCE · ${newBody.name.toUpperCase()}`, 'info', 1500);
  }
}

function onFatalImpact(body, cls) {
  const ship = game.ship;
  ship.hull = 0;
  let cause;
  if (body.kind === 'star') {
    if (body.star && body.star.blackhole) cause = `Crossed the event horizon of ${body.name}`;
    else cause = `Charred in the corona of ${body.name}`;
  } else if (!body.landable) {
    cause = `Crushed in the clouds of ${body.name}`;
  } else if (body.surfaceHazard && !hazardRequirementMet(ship, body)) {
    cause = body.surfaceHazard.type === 'heat'
      ? `Hull melted on ${body.name} — Thermal Plating ${roman(body.surfaceHazard.level)} required`
      : `Hull failed on ${body.name} — Rad Shielding ${roman(body.surfaceHazard.level)} required`;
  } else {
    const extra = cls.reasons && cls.reasons.length ? ' (' + cls.reasons.join(', ').toLowerCase() + ')' : '';
    cause = `Hard landing on ${body.name}${extra}`;
  }
  game.overridingCause = cause;
  endRun(cause, { impact: true });
}

function onTouchdown(body, cls) {
  if (game.phase !== 'playing') return;
  const safe = cls.safety === 'safe';
  if (safe) {
    playSfx('land');
    game.cam.shake = Math.max(game.cam.shake, 2.2);
  } else {
    playSfx('thud');
    game.cam.shake = Math.max(game.cam.shake, 7);
  }
  spawnDustFx(body);
  game.predDirty = true;
  game.forcePred = true;

  if (!game.flags.firstLanding) {
    game.flags.firstLanding = true;
    queueDialogue(STORY.firstLanding[0][0], STORY.firstLanding[0][1], { delay: 1.2 });
    queueTip(STORY.tips.station, 7.5);
  } else if (body.surfaceHazard) {
    showToast(`TOUCHDOWN · ${body.name}`, 'success', 1900);
  } else {
    showToast(`TOUCHDOWN · ${body.name}${safe ? '' : ' · ROUGH'}`, safe ? 'success' : 'warn', 1800);
  }
  if (typeof closeStationIfWrongBody === 'function') closeStationIfWrongBody();
  // Missions first (may generate the next contract and change target).
  missionsOnTouchdown(body);
  if (game.phase !== 'playing') return;
  autoAdvanceFreeTarget(body);
  // Autosave-ish hint for station availability
  game.dockedBodyId = body.id;
  if (typeof refreshTouchButtons === 'function') refreshTouchButtons();
}

function onLiftoff(body) {
  if (game.phase !== 'playing') return;
  game.dockedBodyId = null;
  playSfx('thrustIgnite');
  if (!game.flags.firstLiftoff) {
    game.flags.firstLiftoff = true;
    queueTip(STORY.tips.prograde, 7);
  }
  spawnDustFx(body);
  if (typeof refreshTouchButtons === 'function') refreshTouchButtons();
  game.predDirty = true;
}

function applyHullDamage(amount, cause, opts) {
  if (game.phase !== 'playing' || amount <= 0) return;
  opts = opts || {};
  const ship = game.ship;
  ship.hull = Math.max(0, ship.hull - amount);
  game.lastDamageReal = realNowMs;
  if (!opts.silent) {
    game.cam.shake = Math.max(game.cam.shake, Math.min(14, 3 + amount * 0.35));
    if (cause.indexOf('rough landing') >= 0) {
      playSfx('thud');
      showToast(`${cause.toUpperCase()} · −${Math.round(amount)} HULL`, 'warn', 2200);
    } else if (cause.indexOf('debris') >= 0) {
      playSfx('thud');
      showToast(`DEBRIS IMPACT · −${Math.round(amount)} HULL`, 'warn', 2000);
    }
    if (typeof flashDamage === 'function') flashDamage();
  }
  if (!game.flags.firstDamage && ship.hull < maxHullAt(ship.upgrades.hull) && amount >= 4) {
    game.flags.firstDamage = true;
    queueDialogue(STORY.firstDamage[0][0], STORY.firstDamage[0][1], { lowPriority: true });
  }
  if (ship.hull <= 0) {
    let finalCause = cause;
    if (cause === 'heat' || cause === 'radiation') {
      finalCause = cause === 'heat' ? 'Hull overheated near a star' : 'Hull failed under radiation';
      if (game.envBody) finalCause += '';
    } else if (cause === 'debris') {
      finalCause = 'Hull destroyed by debris';
    }
    if (game.overridingCause) { finalCause = game.overridingCause; game.overridingCause = null; }
    endRun(finalCause, { damage: true });
  }
}

// convenience dynamic max values on ship instance (set up in newRun)
function shipMaxHull() { return maxHullAt(game.ship.upgrades.hull); }
function shipMaxFuel() { return fuelCapAt(game.ship.upgrades.tank); }

function addMissionIncome(amount) {
  amount = Math.max(0, amount);
  game.money += amount;
  game.score += amount;
  game.stats.earned += amount;
  if (game.score > game.best) {
    game.best = game.score;
    Store.set('best', game.best);
  }
}

function addCredits(amount) {
  game.money = Math.max(0, game.money + amount);
}

function endRun(cause, opts) {
  opts = opts || {};
  if (game.phase !== 'playing') return;
  game.phase = 'over';
  const abandon = !!opts.abandon;
  game.over = {
    cause,
    atReal: performance.now(),
    causeKind: abandon ? 'abandon' : (opts.impact ? 'impact' : 'hull'),
    newBest: game.score > (game.bestAtStart || 0) && game.score > 0,
  };
  if (!abandon) game.ship.hull = 0;
  if (game.score > game.best) { game.best = game.score; Store.set('best', game.best); }
  game.overlay = null;
  closeAllOverlaysDom();
  if (!abandon) {
    spawnExplosionFx();
    playSfx('crash');
    game.cam.shake = 20;
  } else {
    playSfx('deny');
  }
  Sound.updateEngine(0, false, false);
  if (typeof showRunEndOverlay === 'function') showRunEndOverlay(cause);
  if (typeof setTouchDeckVisible === 'function') setTouchDeckVisible(false);
}

/* ==========================================================================
 * Signals, gates and jumps
 * ========================================================================== */

function signalKey(sys, sig) { return sys.index + ':' + sig.id; }
function isSignalClaimed(sys, sig) {
  return !!(game.claimedSignals[signalKey(sys, sig)] || sig.claimed);
}

function checkSignals() {
  const sys = game.sys, ship = game.ship;
  if (!ship.upgrades.scanner) return;
  for (const sig of sys.signals) {
    if (isSignalClaimed(sys, sig)) continue;
    const p = signalPos(sys, sig, game.tick * H, {});
    if (Math.hypot(p.x - ship.x, p.y - ship.y) < SIGNAL_CLAIM_R) {
      sig.claimed = true;
      game.claimedSignals[signalKey(sys, sig)] = true;
      game.stats.salvage++;
      addCredits(sig.value); // salvage is spendable credit, not mission score
      game.fx.hudPulseAt = realNowMs;
      if (!game.flags.firstSalvage) {
        game.flags.firstSalvage = true;
        const line = STORY.firstSalvage[0];
        queueDialogue(line[0], line[1], { lowPriority: true, delay: 0.4 });
      }
      showToast(`SALVAGE CLAIMED · ${sig.name} · +CR ${fmtCredits(sig.value)}`, 'success', 2600);
      playSfx('reward');
      spawnClaimFx(p.x, p.y);
      if (game.target && game.target.kind === 'signal' && game.target.signalId === sig.id) {
        if (game.missions.main) setTarget(game.missions.main.target, { silent: true, pulse: true });
      }
    }
  }
}

function checkGates() {
  const sys = game.sys, ship = game.ship;
  if (ship.landedBodyId) return;
  if (game.tick < game.jumpCooldownUntilTick) return;
  const gates = [];
  if (sys.outerGate) gates.push(sys.outerGate);
  if (sys.innerGate) gates.push(sys.innerGate);
  for (const g of gates) {
    const d = Math.hypot(ship.x - g.x, ship.y - g.y);
    if (d <= GATE_TRIGGER_R) {
      if (targetKey(game.target) === targetKey(tGate(g.gate))) {
        performJump(g.gate === 'outer' ? 1 : -1);
        return;
      }
      if (realNowMs - game.fx.lastGateHintAt > 2600) {
        game.fx.lastGateHintAt = realNowMs;
        showToast('GATE LOCKED · SELECT A DESTINATION IN THE NAV MAP [T]', 'warn', 2200);
      }
    }
  }
}

function performJump(dir) {
  const oldSys = game.sys;
  const fromIndex = oldSys.index;
  const toIndex = fromIndex + dir;
  if (toIndex < 0) return;
  const oldMain = game.missions.main;
  if (fromIndex === 0) game.tutorialStage = 4;
  const toSys = getSystem(game.seed, toIndex);
  game.sys = toSys;
  game.sysIndex = toIndex;
  const gate = dir > 0 ? toSys.innerGate : toSys.outerGate;
  const r = Math.hypot(gate.x, gate.y) || 1;
  const ux = -gate.x / r, uy = -gate.y / r;
  const ship = game.ship;
  ship.landedBodyId = null;
  ship.launchGuard = null;
  ship.x = gate.x + ux * GATE_ARRIVAL_OFFSET;
  ship.y = gate.y + uy * GATE_ARRIVAL_OFFSET;
  ship.vx = ux * 34; ship.vy = uy * 34;
  ship.heading = Math.atan2(uy, ux);
  ship.angVel = 0; ship.throttle = 0; ship.thrustAccel = 0; ship.thrustPower = 0;
  ship.rcsActive = false; ship.rcsTorque = 0; ship.stabTimer = STAB_DELAY;
  ship.assistOn = false; ship.assist = { armed: false, engaged: false };
  ship.dominantId = null;
  ship.heat *= 0.25; ship.rad *= 0.25; ship.heatIn = 0; ship.radIn = 0;
  ship.trail.length = 0;
  game.jumpCooldownUntilTick = game.tick + 120;
  game.stats.jumps++;
  const firstTimeHere = toIndex > game.maxIndexReached;
  if (toIndex > game.maxIndexReached) game.maxIndexReached = toIndex;
  game.claimedSignalHintDone = false;
  game.fx.jumpAt = realNowMs;
  game.predDirty = true;
  game.prediction = null;
  game.predSys = -1;
  game.target = null;
  game.fx.lastGateHintAt = -1e9;

  // Arrival: awards a matching jump mission, drops local contracts, starts a new visit chain.
  arriveInSystem(toSys, oldMain, dir, firstTimeHere);
  snapCamera();
  triggerJumpFxDom();
  playSfx('jump');
  Sound.updateEngine(0, false, false);

  // Story beats for new frontiers.
  const milestone = STORY.milestones[toIndex];
  if (!game.flags.firstJump) {
    game.flags.firstJump = true;
    if (game.settings.story) {
      const line = STORY.firstJump[0];
      queueDialogue(line[0], line[1] + ` Next stop: ${toSys.name}.`, { delay: 1.0 });
    }
  }
  if (milestone && !game.storySeen['sys' + toIndex]) {
    game.storySeen['sys' + toIndex] = true;
    queueDialogue(milestone[0][0], milestone[0][1], { delay: 3.8 });
  } else {
    const starKey = toSys.starType === 'yellow' || toSys.starType === 'orange' || toSys.starType === 'red' || toSys.starType === 'white' ? null : toSys.starType;
    const starLine = starKey && STORY.starLines[starKey];
    if (starLine && !game.storySeen['star_' + starKey]) {
      game.storySeen['star_' + starKey] = true;
      queueDialogue(starLine[0][0], starLine[0][1], { delay: 2.6, lowPriority: true });
    } else if (game.settings.story && Math.random() < 0.45) {
      const line = STORY.jumpGeneric[Math.floor(Math.random() * STORY.jumpGeneric.length)];
      queueDialogue(line[0], line[1], { delay: 2.6, lowPriority: true });
    }
  }
  showToast(`ARRIVED · ${toSys.name.toUpperCase()} · ${toSys.danger}`, 'info', 2800);
}

/* ==========================================================================
 * Prediction update
 * ========================================================================== */

function updatePrediction(now) {
  if (game.phase !== 'playing') return;
  if (game.overlay) return;
  const sys = game.sys, ship = game.ship;
  const tkey = targetKey(game.target);
  const thrusting = ship.throttle > 0.015;
  const warp = game.warpActive || 1;
  const interval = thrusting ? 50 : warp > 1 ? 85 : 110;
  const pred = game.prediction;
  const forced = !pred || game.predDirty || game.predSys !== sys.index || game.predTargetKey !== tkey;
  const age = now - game.predBuiltReal;
  if (!forced && age < interval) return;
  if (forced && pred && age < 40 && game.predSys === sys.index && game.predTargetKey === tkey && !game.forcePred) return;
  if (ship.landedBodyId) {
    // On a pad the ship is held by the surface; there is no coast to predict.
    const tRes = resolveTarget(game.target);
    const stub = {
      t0: game.tick * H, horizon: PRED_HORIZON, endTick: game.tick, targetKey: tkey, sysIndex: sys.index,
      points: [{ x: ship.x, y: ship.y, t: game.tick * H }], marks: [], hit: null, closest: null,
      relPoints: null, relBodyId: null, domNow: null,
      end: { x: ship.x, y: ship.y }, builtAt: now, builtTick: game.tick,
    };
    game.prediction = stub;
    game.predBuiltReal = now;
    game.predSys = sys.index;
    game.predTargetKey = tkey;
    game.predDirty = false;
    game.forcePred = false;
    return;
  }
  const targetCb = makePredictTarget(sys, game.target);
  const tb = game.target && game.target.kind === 'body' ? sys.byId[game.target.bodyId] : null;
  const newPred = predictPath(sys, game.tick, ship, PRED_HORIZON, {
    target: targetCb,
    targetBodyId: tb ? tb.id : null,
  });
  const prevTti = pred && pred.hit && pred.sysIndex === sys.index ? pred.hit.t - game.tick * H : Infinity;
  newPred.targetKey = tkey;
  newPred.sysIndex = sys.index;
  newPred.builtAt = now;
  newPred.builtTick = game.tick;
  game.prediction = newPred;
  game.predBuiltReal = now;
  game.predSys = sys.index;
  game.predTargetKey = tkey;
  game.predDirty = false;
  game.forcePred = false;
  // Warning sound only when an impact crosses into the imminent window.
  if (newPred.hit) {
    const tti = newPred.hit.t - game.tick * H;
    if (tti < WARN_TTI && !(prevTti < WARN_TTI)) {
      if (realNowMs - game.fx.warnAt > 2200) {
        game.fx.warnAt = realNowMs;
        playSfx('warn');
      }
    }
  }
}

/* ==========================================================================
 * Simulation tick
 * ========================================================================== */

function fixedTick() {
  if (game.phase !== 'playing' || game.overlay) return;
  if (typeof updateGameInput === 'function') updateGameInput();
  const sys = game.sys, ship = game.ship;
  const input = game.input;
  const warp = input.warp ? warpAt(ship.upgrades.warp) : 1;
  game.warpActive = warp;
  game.stats.flightTime = game.tick * H;

  // Landed branch: hold to the moving surface, or lift off on main engine.
  if (ship.landedBodyId) {
    const body = sys.byId[ship.landedBodyId];
    if (input.engine && ship.fuel > 0.01) {
      performLaunch();
    } else {
      for (let i = 0; i < warp && game.phase === 'playing'; i++) {
        game.tick++;
        holdLandedAtTick(game.tick);
        const states = bodyStatesAt(sys, game.tick * H);
        updateDominant(states);
        updateHazards(states, H);
        if (game.phase !== 'playing') break;
        checkMissions(H);
        if (game.phase !== 'playing') break;
      }
      // while landed, engine throttle decays
      ship.throttle = Math.max(0, ship.throttle - THROTTLE_DOWN * H);
      return;
    }
  }

  // Flight branch. Each warp step advances one fixed tick of universe time while
  // controls receive only a 1/warp share of real time.
  for (let i = 0; i < warp && game.phase === 'playing'; i++) {
    const rdt = H / warp;
    const sdt = H;
    const flying = advanceFlightSubstep(rdt, sdt);
    if (!flying) break;
    const states = bodyStatesAt(sys, game.tick * H);
    updateDominant(states);
    updateHazards(states, sdt);
    if (game.phase !== 'playing') break;
    checkDebris(states);
    if (game.phase !== 'playing') break;
    checkSignals();
    checkGates();
    if (game.phase !== 'playing' || !game.sys || game.sysIndex !== sys.index) break;
    checkMissions(sdt);
    if (game.phase !== 'playing') break;
    if (ship.throttle > 0.015) game.predDirty = true;
  }

  // Past trail for the subtle breadcrumb line.
  if (game.tick % 5 === 0 && game.phase === 'playing' && !game.ship.landedBodyId) {
    const tr = game.ship.trail;
    tr.push({ x: game.ship.x, y: game.ship.y, t: game.tick * H });
    if (tr.length > 90) tr.shift();
  }
  if (game.ship.landedBodyId) game.ship.trail.length = 0;
}

/* ==========================================================================
 * Run lifecycle
 * ========================================================================== */

function newRun() {
  Sound.init();
  Sound.resume();
  closeAllOverlaysDom();
  if (document.body.classList.contains('is-title')) document.body.classList.remove('is-title');
  if (typeof setTouchDeckVisible === 'function') setTouchDeckVisible(true);

  const seed = ((Date.now() & 0x7fffffff) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  game.seed = seed;
  game.phase = 'playing';
  game.tick = 0;
  game.systems = new Map();
  game.sysIndex = 0;
  game.maxIndexReached = 0;
  game.claimedSignals = {};
  game.missionSeq = 0;
  game.cycleIdx = 0;
  game.tutorialStage = 0;
  game.bestAtStart = game.best;
  game.money = 60;
  game.score = 0;
  game.stats = freshStats();
  game.stats.startedAt = Date.now();
  game.target = null;
  game.prediction = null;
  game.predBuiltReal = -1e9;
  game.predDirty = true;
  game.predSys = -1;
  game.predTargetKey = '';
  game.overlay = null;
  game.overlayReturn = null;
  game.mapPreview = null;
  game.over = null;
  game.overridingCause = null;
  game.flags = {};
  game.storySeen = {};
  game.fx = { jumpAt: -1e9, hitAt: 0, hudPulseAt: -1e9, envSfxAt: -1e9, warnAt: -1e9, lastGateHintAt: -1e9 };
  game.particles.length = 0;
  game.comms = { queue: [], current: null, currentStart: 0, shown: 0, skipNext: false };
  game.toast = { text: '', kind: 'info', until: 0, at: 0 };
  game.jumpCooldownUntilTick = 120;
  game.warpActive = 1;
  game.inputOverride = null;
  game.lastDamageReal = 0;
  game.clockMs = 0;

  const ship = makeShip();
  ship.maxHull = shipMaxHull();
  ship.maxFuel = shipMaxFuel();
  game.ship = ship;
  const sys = getSystem(seed, 0);
  game.sys = sys;
  game.sysIndex = 0;
  game.missions = { main: null, sides: [] };
  game.target = null;

  // Place the ship on Haven's pad, with Kestrel hanging directly overhead.
  const haven = findBodyByName(sys, 'Haven');
  ship.landedBodyId = haven.id;
  ship.landAngle = 2.6;
  ship.dominantId = haven.id;
  holdLandedAtTick(0);
  game.missions = { main: null, sides: [] };
  sys.visit = null;
  beginSystemVisit(sys);
  if (game.target == null && game.missions.main) game.target = game.missions.main.target;

  accumulator = 0;
  lastFrameMs = performance.now();
  game.cam.ready = false;
  game.cam.userBias = 0;
  game.cam.shake = 0;
  game.cam.closeAlpha = 0;
  snapCamera();
  Sound.setEnabled(!!game.settings.sound);
  if (typeof enterPlayingUI === 'function') enterPlayingUI();
  // The onboarding tip speaks first; story lines follow unless skipped.
  queueTip(STORY.tips.lift, 8.5, 0.2);
  if (game.settings.story) {
    for (const [sp, tx] of STORY.intro) queueDialogue(sp, tx, { delay: 0.9 });
  }
  showToast(document.body.classList.contains('touch-on') ? 'VELA REACH · HOLD THRUST TO LIFT OFF' : 'VELA REACH · HOLD SPACE TO LIFT OFF', 'info', 3200);
  game.predDirty = true;
  updatePrediction(performance.now());
  if (typeof refreshAllHud === 'function') refreshAllHud();
}

function startTitle() {
  game.phase = 'title';
  game.seed = (Math.floor(Math.random() * 0xffffffff)) >>> 0;
  const sys = generateHomeSystem(game.seed);
  game.title = {
    sys, cam: { x: 0, y: 0, zoom: 0.8, ready: false }, t0: performance.now(),
  };
  document.body.classList.add('is-title');
  if (typeof initUI === 'function') initUI();
  if (typeof showTitleOverlay === 'function') showTitleOverlay();
}

/* ==========================================================================
 * Frame loop
 * ========================================================================== */

function frame(now) {
  const dtReal = Math.min(0.1, Math.max(0, (now - lastFrameMs) / 1000)) || 0;
  lastFrameMs = now;
  realNowMs = now;
  game.clockMs = now;

  if (game.phase === 'playing' && !game.overlay) {
    accumulator += dtReal;
    let n = 0;
    // Cap catch-up work so slow devices degrade gracefully without changing speed.
    while (accumulator >= H && n < 6 && game.phase === 'playing') {
      fixedTick();
      accumulator -= H;
      n++;
      if (game.overlay) { accumulator = 0; break; }
    }
    if (accumulator > H * 6) accumulator = 0;
  } else {
    accumulator = 0;
  }

  updateParticles(dtReal);
  updateFxDom(dtReal);
  if (game.phase === 'title') {
    updateTitleCamera(dtReal);
  } else {
    updatePrediction(now);
    updateCamera(dtReal);
  }
  if (typeof frameUI === 'function') frameUI(now, dtReal);
  // Update audio loops.
  if (game.phase === 'playing' && !game.overlay) {
    Sound.updateEngine(game.ship.throttle, game.ship.rcsActive, true);
  } else {
    Sound.updateEngine(0, false, false);
  }
  render(now);
  game.debug.frameCount++;
  requestAnimationFrame(frame);
}

/* ==========================================================================
 * Boot
 * ========================================================================== */

function boot() {
  game = createGame();
  realNowMs = performance.now();
  lastFrameMs = realNowMs;
  if (typeof setupCanvas === 'function') setupCanvas();
  startTitle();
  requestAnimationFrame((t) => {
    lastFrameMs = t;
    frame(t);
  });
}

// Debug / test surface. Kept small and read-mostly so automated checks can
// inspect physics without scraping the DOM. Does not affect gameplay.
window.EscapeV = {
  get game() { return game; },
  newRun, startTitle,
  sim: {
    fixedTick, predictPath, bodyStatesAt, gravityAccel, primaryGravityAccel, bodyFrameAccel, selectDominant, classifyLanding, performJump, computeCameraTarget, cameraRectForWorld,
    holdLandedAtTick, settleOnBody, findCollision,
    getStationOffers, generateProceduralLocal, acceptSideOffer, dropSideMission, activeMissions, resolveTarget, cycleTarget, setTarget, generateOuterSystem,
    setInput(overrides) { game.inputOverride = overrides; },
    // Test helpers: place the ship on any body's surface and run deterministic ticks.
    placeLanded(bodyId, angle) {
      const b = game.sys.byId[bodyId];
      if (!b) return false;
      const ship = game.ship;
      ship.landedBodyId = bodyId; ship.landAngle = angle; ship.angVel = 0; ship.throttle = 0;
      ship.launchGuard = null; ship.stab = true; ship.assistOn = false; ship.dominantId = bodyId;
      ship.heat = 0; ship.rad = 0;
      holdLandedAtTick(game.tick);
      game.predDirty = true; game.forcePred = true;
      if (typeof refreshTouchButtons === 'function') refreshTouchButtons();
      return true;
    },
    simulate(ticks, input) {
      const prev = game.inputOverride;
      game.inputOverride = input || null;
      let n = 0;
      for (let i = 0; i < ticks && game.phase === 'playing'; i++) { fixedTick(); n++; }
      game.inputOverride = prev;
      return n;
    },
  },
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
