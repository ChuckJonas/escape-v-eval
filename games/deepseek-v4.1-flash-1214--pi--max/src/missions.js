/* ==========================================================================
 * ESCAPE-V — missions.js
 * Targets, main mission chains, side contracts, completion and rewards.
 * ========================================================================== */

/* ---------- target descriptors ---------- */

function tBody(body) { return { kind: 'body', bodyId: body.id }; }
function tGate(gate) { return { kind: 'gate', gate }; }
function tSignal(id) { return { kind: 'signal', signalId: id }; }
function targetKey(t) {
  if (!t) return '';
  if (t.kind === 'body') return 'body:' + t.bodyId;
  if (t.kind === 'gate') return 'gate:' + t.gate;
  if (t.kind === 'signal') return 'signal:' + t.signalId;
  return '';
}

function findBodyByName(sys, name) {
  for (const b of sys.bodies) if (b.name === name) return b;
  return null;
}

// Resolve a target descriptor in a system at an arbitrary tick. Used by the
// predictor (future gate/signal positions) and by HUD/camera (current tick).
function resolveTargetAt(sys, target, tick, states) {
  if (!target) return null;
  if (target.kind === 'body') {
    const b = sys.byId[target.bodyId];
    if (!b) return null;
    const st = states ? states[b.idx] : bodyStatesAt(sys, tick * H)[b.idx];
    return {
      kind: 'body', key: targetKey(target), target, body: b,
      name: b.name, sub: bodyTypeName(b), x: st.x, y: st.y, vx: st.vx, vy: st.vy,
      radius: b.R, markerRadius: b.R, tick,
    };
  }
  if (target.kind === 'gate') {
    const g = target.gate === 'inner' ? sys.innerGate : sys.outerGate;
    if (!g) return null;
    const dir = target.gate === 'inner' ? -1 : 1;
    const destName = nextSystemName(game.seed, sys.index, dir);
    return {
      kind: 'gate', key: targetKey(target), target, gate: target.gate, gateObj: g,
      name: (target.gate === 'inner' ? 'Inner Gate → ' : 'Outer Gate → ') + (destName || '???'),
      sub: 'JUMP GATE · ' + (destName || 'unknown'),
      destName, destIndex: sys.index + dir,
      x: g.x, y: g.y, vx: 0, vy: 0, radius: 22, markerRadius: 24, tick,
    };
  }
  if (target.kind === 'signal') {
    const sig = sys.signals.find((s) => s.id === target.signalId);
    if (!sig || isSignalClaimed(sys, sig)) return null;
    const p = signalPos(sys, sig, tick * H, {});
    return {
      kind: 'signal', key: targetKey(target), target, signal: sig,
      name: sig.name, sub: 'DERELICT SIGNAL · CR ' + fmtCredits(sig.value),
      x: p.x, y: p.y, vx: p.vx, vy: p.vy, radius: 7, markerRadius: 13, tick,
    };
  }
  return null;
}

function resolveTarget(target, states) {
  return resolveTargetAt(game.sys, target || game.target, game.tick, states);
}

// Callback used by predictPath to measure closest approach to the current target.
function makePredictTarget(sys, target) {
  if (!target) return null;
  if (target.kind === 'body') {
    const b = sys.byId[target.bodyId];
    if (!b) return null;
    return (tick, states) => {
      const s = states[b.idx];
      return { x: s.x, y: s.y, radius: b.R };
    };
  }
  if (target.kind === 'gate') {
    const g = target.gate === 'inner' ? sys.innerGate : sys.outerGate;
    if (!g) return null;
    return () => ({ x: g.x, y: g.y, radius: 22 });
  }
  if (target.kind === 'signal') {
    const sig = sys.signals.find((s) => s.id === target.signalId);
    if (!sig || isSignalClaimed(sys, sig)) return null;
    const tmp = {};
    return (tick) => {
      signalPos(sys, sig, tick * H, tmp);
      return { x: tmp.x, y: tmp.y, radius: 7 };
    };
  }
  return null;
}

function bodyTypeName(b) {
  if (b.kind === 'star') return (b.star && b.star.label) || 'Star';
  const names = {
    rock: b.kind === 'moon' ? 'Rocky moon' : 'Barren world',
    ocean: 'Ocean world', desert: 'Desert world', ice: b.kind === 'moon' ? 'Ice moon' : 'Ice world',
    lava: 'Molten world', toxic: 'Toxic world', scorched: 'Scorched world',
    gas: 'Gas giant', icegiant: 'Ice giant',
  };
  if (b.surfaceHazard) {
    const base = names[b.archetype] || 'World';
    return base + ' · ' + HEAT_LEVEL_NAMES[b.surfaceHazard.type][b.surfaceHazard.level - 1];
  }
  return names[b.archetype] || (b.kind === 'moon' ? 'Moon' : 'Planet');
}

// Short, human-readable list of what a body offers.
function bodyOfferings(b) {
  if (b.kind === 'star') return ['NO LANDING', 'STELLAR HAZARD'];
  if (!b.landable) return ['NO LANDING', 'CRUSH DEPTH'];
  const out = [];
  if (b.surfaceHazard) {
    out.push('LOCKED: ' + (b.surfaceHazard.type === 'heat' ? 'THERMAL ' + roman(b.surfaceHazard.level) : 'RAD ' + roman(b.surfaceHazard.level)));
  }
  out.push('LANDING');
  out.push('FUEL');
  out.push('REPAIR');
  if (b.upgrades) out.push('REFIT BAY');
  if (b.id === game.sys.primaryPadId) out.push('PRIMARY PAD');
  return out;
}

/* ---------- distance helpers ---------- */

function shipDistanceToResolved(res) {
  if (!res) return 0;
  const ship = game.ship;
  const d = Math.hypot(res.x - ship.x, res.y - ship.y);
  const sub = res.kind === 'body' ? res.radius + SHIP_CONTACT_R : res.kind === 'gate' ? 20 : 8;
  return Math.max(0, d - sub);
}

function targetDistanceNow(t) {
  const res = resolveTarget(t || game.target);
  return res ? shipDistanceToResolved(res) : 0;
}

// Signed closing speed toward the target's centre (positive = approaching).
function targetClosingSpeed(res) {
  if (!res) return 0;
  const ship = game.ship;
  const dx = res.x - ship.x, dy = res.y - ship.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-4) return 0;
  const rvx = res.vx - ship.vx, rvy = res.vy - ship.vy;
  return (rvx * dx + rvy * dy) / d;
}

/* ---------- active mission lists ---------- */

function activeMissions() {
  const out = [];
  if (game.missions.main) out.push(game.missions.main);
  for (const s of game.missions.sides) out.push(s);
  return out;
}
function missionIsTarget(m) {
  return targetKey(m.target) === targetKey(game.target);
}

/* ---------- reward formula ---------- */

function localRewardBase(sys, kind, centerDist) {
  const idx = sys.index, tier = sys.tier;
  const dist = clamp(centerDist, 60, 5200);
  let base;
  if (kind === 'survey') {
    base = (55 + dist * 0.18 + 26 * tier) * (1 + 0.22 * idx);
  } else if (kind === 'rescue') {
    base = (85 + dist * 0.25 + 34 * tier) * (1 + 0.22 * idx);
  } else if (kind === 'express') {
    base = (95 + dist * 0.27 + 36 * tier) * (1 + 0.22 * idx);
  } else {
    base = (70 + dist * 0.22 + 30 * tier) * (1 + 0.22 * idx);
  }
  return base;
}
function jumpReward(sys) {
  const idx = sys.index, tier = sys.tier;
  return roundTo((260 + 95 * tier + 85 * idx) * (1 + 0.1 * idx), 5);
}

/* ---------- system visit lifecycle ---------- */

function beginSystemVisit(sys, opts) {
  opts = opts || {};
  sys.visits = (sys.visits || 0) + 1;
  sys.visit = { serial: sys.visits, localCount: 0, arrivalTick: game.tick };
  game.missions = { main: null, sides: [] };
  game.cycleIdx = 0;
  assignNewMain();
}

function assignNewMain(setAsTarget) {
  const sys = game.sys;
  if (!sys.visit) beginSystemVisit(sys);
  let m;
  const lc = sys.visit.localCount;
  if (lc >= 3) {
    m = generateJumpMission(sys);
  } else if (sys.index === 0 && sys.visit.serial === 1 && (game.tutorialStage || 0) < 4) {
    m = generateHomeTutorialMission(sys, lc);
  } else {
    m = generateProceduralLocal(sys, lc, false, null);
  }
  m.side = false;
  game.missions.main = m;
  if (setAsTarget !== false) {
    game.cycleIdx = 0;
    setTarget(m.target, { silent: true });
    game.targetChangedAt = performance.now();
  }
  game.predDirty = true;
  return m;
}

function assignNewMainAndTarget() {
  return assignNewMain(true);
}

/* ---------- home tutorial chain ---------- */

function generateHomeTutorialMission(sys, lc) {
  if (lc === 0) {
    const kestrel = findBodyByName(sys, 'Kestrel');
    return makeMission({
      kind: 'deliver', title: 'Cold Start', reward: 220,
      desc: 'Lift off and set down gently on Kestrel, Haven\'s moon.',
      target: tBody(kestrel), systemIndex: sys.index,
    });
  }
  if (lc === 1) {
    const cinder = findBodyByName(sys, 'Cinder');
    return makeMission({
      kind: 'survey', title: 'Sunspot Survey', reward: 260,
      desc: 'Loiter near Cinder for 5 seconds to recalibrate the solar array.',
      target: tBody(cinder), surveyRadius: cinder.R + 96, holdNeed: 5, systemIndex: sys.index,
    });
  }
  if (lc === 2) {
    const thal = findBodyByName(sys, 'Thal');
    return makeMission({
      kind: 'deliver', title: 'Parts for Thal', reward: 360,
      desc: 'Ochre\'s ice moon needs a new pump. Cross the system and land on Thal.',
      target: tBody(thal), systemIndex: sys.index,
    });
  }
  return generateJumpMission(sys);
}

/* ---------- orbit estimate helper (for flavour text & jump rewards) ---------- */

function estimateTransferTime(sys, res) {
  // A rough, friendly time hint: distance over an assumed cruise speed.
  const d = Math.hypot(res.x - game.ship.x, res.y - game.ship.y);
  const scale = sys.scale || 1;
  return clamp(d / (55 * Math.sqrt(scale)), 2, 999);
}

/* ---------- procedural local missions ---------- */

function makeMission(fields) {
  const m = Object.assign({
    id: 'm' + (++game.missionSeq),
    side: false,
    step: 0,
    hold: 0,
    holdNeed: 5,
    timeLimit: 0,
    deadline: null,
    accepted: false,
  }, fields);
  if (m.kind === 'express' && m.deadline == null && !m.side) {
    m.deadline = game.tick * H + m.timeLimit;
  }
  return m;
}

function distanceFromTo(x1, y1, res) {
  return Math.max(0, Math.hypot(res.x - x1, res.y - y1) - (res.kind === 'body' ? res.radius : 0));
}

function localBodyTargets(sys, opts) {
  opts = opts || {};
  const ship = game.ship;
  const cur = ship.landedBodyId;
  const allowCurrent = !!opts.allowCurrent;
  const all = sys.bodies.filter((b) => b.kind !== 'star' && (allowCurrent || b.id !== cur));
  const landable = all.filter((b) => b.landable && b.pad && hazardRequirementMet(ship, b));
  const padsAny = sys.bodies.filter((b) => b.landable && b.pad && hazardRequirementMet(ship, b) && (allowCurrent || b.id !== cur));
  const flyby = all;
  return { all, landable, padsAny, flyby, cur };
}

function chooseSurveyTarget(sys, rng, pool) {
  const cands = pool.flyby.filter((b) => b.kind === 'planet' || b.kind === 'moon');
  if (!cands.length) return sys.byId[sys.primaryPadId] || sys.bodies[sys.bodies.length - 1];
  // Slight preference for landable worlds and for targets not absurdly close.
  let best = null, bestScore = -1e9;
  for (const b of cands) {
    const res = { x: bodyStatesAt(sys, game.tick * H)[b.idx].x, y: bodyStatesAt(sys, game.tick * H)[b.idx].y, kind: 'body', radius: b.R };
    const d = distanceFromTo(game.ship.x, game.ship.y, res);
    let score = rng() * 0.95 + (b.landable ? 0.2 : 0) - Math.abs(b.orbit.a / (1500 * sys.scale) - 0.62) * 0.4;
    if (d < 60) score -= 1.5;
    if (score > bestScore) { bestScore = score; best = b; }
  }
  return best || rng.pick(cands);
}

function generateProceduralLocal(sys, localCount, side, offerBodyId, rngOverride, forcedKind) {
  const rng = rngOverride || makeRng(hash32(game.seed, hash32(sys.index, sys.visit.serial, hash32(localCount + 17, hashString(side ? 'sideLocal' : 'mainLocal'), game.missionSeq + 1)), 0x77));
  const pool = localBodyTargets(sys, { allowCurrent: false });
  const states = bodyStatesAt(sys, game.tick * H);
  const targetInfo = (b) => {
    const st = states[b.idx];
    return { kind: 'body', x: st.x, y: st.y, radius: b.R };
  };

  // Weighted kind selection.
  let kinds;
  if (forcedKind) kinds = [forcedKind, 'deliver', 'survey', 'rescue', 'express'];
  else if (side) kinds = ['deliver', 'deliver', 'survey', 'express', 'rescue'];
  else if (localCount === 0) kinds = ['deliver', 'deliver', 'deliver', 'survey', 'express'];
  else if (localCount === 1) kinds = ['survey', 'express', 'express', 'deliver', 'rescue', 'survey'];
  else kinds = ['rescue', 'rescue', 'express', 'survey', 'deliver', 'rescue'];

  // Try each kind until one has valid targets.
  for (const kind of kinds) {
    if (kind === 'deliver' || kind === 'express') {
      let cands = pool.landable.slice();
      if (!cands.length) cands = localBodyTargets(sys, { allowCurrent: true }).landable.slice();
      if (!cands.length) continue;
      // Prefer targets a meaningful distance away from the current position.
      let best = null, bestScore = -1e9;
      for (const b of cands) {
        const d = distanceFromTo(game.ship.x, game.ship.y, targetInfo(b));
        let score = rng() * 1.0 + clamp(d / (1500 * sys.scale), 0, 1) * 1.1;
        if (d < 25) score -= 3;
        if (score > bestScore) { bestScore = score; best = b; }
      }
      if (!best) continue;
      const tr = targetInfo(best);
      const centerDist = Math.hypot(tr.x - game.ship.x, tr.y - game.ship.y);
      let rewardBase = localRewardBase(sys, kind, centerDist);
      if (side) rewardBase *= 0.72;
      const reward = Math.max(25, roundTo(rewardBase, 5));
      if (kind === 'deliver') {
        const title = side ? rng.pick(SIDE_TITLES) + ': ' + best.name : rng.pick(DELIVER_TITLES);
        return makeMission({
          kind: 'deliver', side, title, reward, target: tBody(best), systemIndex: sys.index,
          desc: rng.pick(DELIVER_DESC).replace('{name}', best.name),
          offerBodyId,
        });
      }
      const scale = sys.scale || 1;
      const timeLimit = roundTo(clamp(55 + Math.hypot(centerDist, 0) / (16 * Math.sqrt(scale)) + 10 * localCount, 70, 270), 5);
      const title = side ? rng.pick(SIDE_TITLES) + ': ' + best.name : rng.pick(EXPRESS_TITLES);
      return makeMission({
        kind: 'express', side, title, reward, target: tBody(best), systemIndex: sys.index,
        desc: `Urgent crate for ${best.name}. Land before the ${fmtTime(timeLimit)} window closes.`,
        timeLimit, deadline: side ? null : game.tick * H + timeLimit,
        offerBodyId,
      });
    }
    if (kind === 'survey') {
      const body = chooseSurveyTarget(sys, rng, pool);
      if (!body) continue;
      const tr = targetInfo(body);
      const centerDist = Math.hypot(tr.x - game.ship.x, tr.y - game.ship.y);
      let rewardBase = localRewardBase(sys, 'survey', centerDist);
      if (side) rewardBase *= 0.72;
      const reward = Math.max(20, roundTo(rewardBase, 5));
      const radius = body.R + (body.landable ? 96 : 155);
      const hold = 5;
      const title = side ? rng.pick(SIDE_TITLES) + ': ' + body.name : rng.pick(SURVEY_TITLES);
      return makeMission({
        kind: 'survey', side, title, reward, target: tBody(body), systemIndex: sys.index,
        surveyRadius: radius, holdNeed: hold,
        desc: `Hold station within ${Math.round(radius)} km of ${body.name} for ${hold}s to complete the scan.`,
        offerBodyId,
      });
    }
    if (kind === 'rescue') {
      // Pickup can be any non-star body; return to the station/primary pad.
      let pickups = pool.flyby.filter((b) => b.id !== offerBodyId && b.id !== sys.primaryPadId);
      if (!pickups.length) pickups = pool.flyby;
      if (!pickups.length) continue;
      const pickup = rng.pick(pickups);
      let returnBody = offerBodyId ? sys.byId[offerBodyId] : null;
      if (!returnBody || !returnBody.landable || !hazardRequirementMet(game.ship, returnBody)) {
        returnBody = sys.byId[sys.primaryPadId];
      }
      if (!returnBody) returnBody = pool.padsAny[0];
      if (!returnBody) continue;
      // Avoid pickup === return target.
      if (pickup.id === returnBody.id) {
        const alt = pickups.find((b) => b.id !== returnBody.id);
        if (!alt) continue;
        pickups = [alt];
      }
      const tr = targetInfo(pickup);
      const retState = states[returnBody.idx];
      const totalDist = Math.hypot(tr.x - game.ship.x, tr.y - game.ship.y) + Math.hypot(retState.x - tr.x, retState.y - tr.y);
      let rewardBase = localRewardBase(sys, 'rescue', totalDist * 0.55);
      if (side) rewardBase *= 0.72;
      const reward = Math.max(30, roundTo(rewardBase, 5));
      const title = side ? rng.pick(SIDE_TITLES) + ': ' + pickup.name : rng.pick(RESCUE_TITLES);
      return makeMission({
        kind: 'rescue', side, title, reward, systemIndex: sys.index,
        target: tBody(pickup), pickupBodyId: pickup.id, pickupRadius: pickup.R + 68,
        returnBodyId: returnBody.id, step: 0, offerBodyId,
        desc: `Reach the stranded surveyor's beacon near ${pickup.name}, then carry them back to ${returnBody.name}.`,
      });
    }
  }
  // Last-resort fallback: survey the nearest non-star body.
  let body = sys.byId[sys.primaryPadId];
  if (!body || body.kind === 'star') body = sys.bodies.find((b) => b.kind !== 'star');
  if (!body) body = findBodyByName(sys, 'Kestrel');
  return makeMission({
    kind: 'survey', side, title: 'Long Look', reward: 40, target: tBody(body), systemIndex: sys.index,
    surveyRadius: body.R + 110, holdNeed: 5, offerBodyId,
    desc: `Hold station within ${Math.round(body.R + 110)} km of ${body.name} for 5s.`,
  });
}

function generateJumpMission(sys) {
  const nextName = nextSystemName(game.seed, sys.index, 1);
  return makeMission({
    kind: 'jump', side: false, systemIndex: sys.index, target: tGate('outer'),
    destSystem: sys.index + 1, reward: jumpReward(sys),
    title: 'Follow the V-Signal',
    desc: `Fly through the Outer Gate to ${nextName}. Select the gate on the Nav Map, then pass through its ring.`,
  });
}

/* ---------- completion, failure, rewards ---------- */

function awardMission(m, note) {
  // Adds reward to money and score. Score is lifetime mission income.
  addMissionIncome(m.reward);
  game.stats.missions++;
  if (m.side) game.stats.sideDone++; else game.stats.mainDone++;
  showToast(`CONTRACT COMPLETE · +CR ${fmtCredits(m.reward)}${note ? ' · ' + note : ''}`, 'success', 2600);
  playSfx('reward');
  game.hudPulse = performance.now();
  const quip = STORY.quips[Math.floor(Math.random() * STORY.quips.length)];
  if (Math.random() < 0.38) queueDialogue(quip[0], quip[1], { lowPriority: true });
}

function completeMission(m) {
  if (!m) return;
  const sys = game.sys;
  const wasTarget = missionIsTarget(m);
  if (m.side) {
    const idx = game.missions.sides.indexOf(m);
    if (idx >= 0) game.missions.sides.splice(idx, 1);
    game.stats.sideDone = game.stats.sideDone; // incremented in awardMission
    awardMission(m);
    if (wasTarget) {
      const main = game.missions.main;
      if (main) setTarget(main.target, { silent: true, pulse: true });
    }
    game.cycleIdx = 0;
    return;
  }
  // Main mission completion (local kinds).
  if (m === game.missions.main) {
    if (m.kind !== 'jump') sys.visit.localCount++;
    if (sys.index === 0) game.tutorialStage = Math.max(game.tutorialStage || 0, sys.visit.localCount);
    awardMission(m);
    const newMain = assignNewMain(wasTarget);
    if (!wasTarget) game.cycleIdx = 0;
    game.predDirty = true;
  }
}

function failMission(m, reason) {
  if (!m) return;
  const sys = game.sys;
  const wasTarget = missionIsTarget(m);
  if (m.side) {
    const idx = game.missions.sides.indexOf(m);
    if (idx >= 0) game.missions.sides.splice(idx, 1);
    game.stats.failed++;
    showToast(`CONTRACT EXPIRED · ${m.title}`, 'warn', 2400);
    playSfx('deny');
    if (wasTarget && game.missions.main) setTarget(game.missions.main.target, { silent: true, pulse: true });
    game.cycleIdx = 0;
    return;
  }
  if (m !== game.missions.main) return;
  if (m.kind !== 'jump') sys.visit.localCount++;
  if (sys.index === 0) game.tutorialStage = Math.max(game.tutorialStage || 0, sys.visit.localCount);
  game.stats.failed++;
  showToast(`CONTRACT EXPIRED · ${m.title}`, 'warn', 2600);
  playSfx('deny');
  const line = STORY.missions.expire[0];
  queueDialogue(line[0], line[1], { lowPriority: true });
  assignNewMain(wasTarget);
  if (!wasTarget) game.cycleIdx = 0;
  game.predDirty = true;
}

// Jump arrival bookkeeping. Called by main.performJump after game.sys changes.
// Returns nothing; sets up the new visit and awards a matching jump mission.
function arriveInSystem(toSys, oldMain, dir, jumpedToNewIndex) {
  const sys = toSys;
  let jumpCompleted = false;
  let localDropped = false;
  const hadSides = game.missions.sides.length;
  if (oldMain && oldMain.kind === 'jump' && oldMain.destSystem === sys.index && oldMain.systemIndex !== undefined && oldMain.systemIndex !== sys.index) {
    jumpCompleted = true;
    awardMission(oldMain, 'JUMP');
  } else if (oldMain) {
    localDropped = true;
  }
  if (oldMain && oldMain.side) { /* not possible for main */ }
  game.missions.sides.forEach((s) => { game.stats.failed++; });
  if (hadSides) localDropped = true;
  if (localDropped) {
    const line = STORY.missions.cancelledJump[0];
    queueDialogue(line[0], line[1], { lowPriority: true });
  }
  // Start a fresh visit chain; this also assigns and targets the new main mission.
  game.tick; // (tick unchanged here)
  sys.visit = null;
  beginSystemVisit(sys);
  return jumpCompleted;
}

/* ---------- per-step mission progress ---------- */

function checkMissions(sdtSim) {
  const now = game.tick * H;
  // Snapshot: completion can generate new missions.
  const main = game.missions.main;
  const sides = game.missions.sides.slice();
  const list = main ? [main, ...sides] : sides.slice();
  for (const m of list) {
    if (!m) continue;
    // Skip missions already removed by an earlier completion in this pass.
    if (m !== game.missions.main && game.missions.sides.indexOf(m) < 0) continue;
    const sys = game.sys;
    if (m.kind === 'survey') {
      const res = resolveTarget(m.target);
      if (res && res.kind === 'body') {
        const d = Math.hypot(res.x - game.ship.x, res.y - game.ship.y);
        if (d <= m.surveyRadius) {
          const was = m.hold;
          m.hold = Math.min(m.holdNeed, m.hold + sdtSim);
          if (was < m.holdNeed && m.hold >= m.holdNeed) {
            playSfx('scanDone');
            completeMission(m);
            continue;
          }
        }
      }
    } else if (m.kind === 'rescue' && m.step === 0) {
      const res = resolveTarget(m.target);
      if (res && res.kind === 'body') {
        const d = Math.hypot(res.x - game.ship.x, res.y - game.ship.y);
        if (d <= m.pickupRadius) {
          const wasTarget = missionIsTarget(m);
          const oldKey = targetKey(m.target);
          m.step = 1;
          m.target = tBody(sys.byId[m.returnBodyId]);
          m.hold = 0;
          playSfx('pickup');
          showToast(`SURVEYOR ABOARD · RETURN TO ${sys.byId[m.returnBodyId].name}`, 'info', 2600);
          if (wasTarget && oldKey !== targetKey(m.target)) {
            setTarget(m.target, { silent: true, pulse: true });
          }
          game.predDirty = true;
        }
      }
    } else if (m.kind === 'express' && m.deadline != null) {
      // Touchdown completion runs before this check inside the same substep, so
      // any express mission still alive past its deadline has genuinely expired.
      if (now > m.deadline) {
        failMission(m, 'time');
        continue;
      }
    }
    if (m.kind === 'jump') {
      // Completed on arrival through the gate; nothing to accumulate here.
    }
  }
}

/* ---------- touchdown & pickup hooks ---------- */

function missionsOnTouchdown(body) {
  // Called after a successful or rough (non-fatal) landing has settled.
  const now = game.tick * H;
  const matches = activeMissions().filter((m) => {
    if (m.target.kind !== 'body' || m.target.bodyId !== body.id) return false;
    if (m.kind === 'deliver') return true;
    if (m.kind === 'express') return m.deadline == null || now <= m.deadline;
    if (m.kind === 'rescue') return m.step === 1;
    return false;
  });
  for (const m of matches) completeMission(m);
}

// Landing at a free-navigation target (a station, planet or moon chosen in the
// Nav Map rather than a mission target) counts as reaching it; the next mission
// then becomes the target. Mission targets are handled by completion above.
function autoAdvanceFreeTarget(body) {
  if (!game.target || game.target.kind !== 'body' || game.target.bodyId !== body.id) return false;
  const key = targetKey(game.target);
  if (activeMissions().some((m) => targetKey(m.target) === key)) return false;
  const main = game.missions.main;
  if (!main) return false;
  game.cycleIdx = 0;
  setTarget(main.target, { silent: true, pulse: true });
  showToast(`ARRIVED · ${body.name.toUpperCase()} · TARGET → ${main.title}`, 'info', 2200);
  return true;
}

/* ---------- side contracts (station boards) ---------- */

function getStationOffers(body) {
  const sys = game.sys;
  if (!sys.stationOffers[body.id]) {
    const rng = makeRng(hash32(game.seed, hash32(sys.index, hashString(body.id), 0x0ffe25)));
    const offers = [];
    const states = bodyStatesAt(sys, game.tick * H);
    const bs = states[body.idx];
    const thirdKind = rng.chance(0.5) ? 'express' : 'rescue';
    const offerKinds = ['deliver', 'survey', thirdKind];
    for (let i = 0; i < 3; i++) {
      // Generate from the station's position so rewards/timers don't depend on when it is opened.
      const savedX = game.ship.x, savedY = game.ship.y;
      game.ship.x = bs.x; game.ship.y = bs.y;
      const m = generateProceduralLocal(sys, 1, true, body.id, rng, offerKinds[i]);
      game.ship.x = savedX; game.ship.y = savedY;
      // Some offer kinds need the offer station as return pad; ensure mission targets are valid.
      m.side = true;
      m.accepted = false;
      m.offerBodyId = body.id;
      offers.push(m);
    }
    sys.stationOffers[body.id] = offers;
  }
  return sys.stationOffers[body.id];
}

function sideAcceptanceProblem(m) {
  if (!m) return 'Contract missing.';
  if (game.missions.sides.length >= 2) return 'Two active side contracts already.';
  if (m.target.kind === 'body') {
    const b = game.sys.byId[m.target.bodyId];
    if (!b) return 'Target missing.';
    if ((m.kind === 'deliver' || m.kind === 'express' || (m.kind === 'rescue' && m.step === 1)) && !hazardRequirementMet(game.ship, b)) {
      return 'Requires ' + (b.surfaceHazard.type === 'heat' ? 'Thermal Plating ' : 'Rad Shielding ') + roman(b.surfaceHazard.level) + '.';
    }
  }
  return '';
}

function acceptSideOffer(body, missionId) {
  if (game.missions.sides.length >= 2) {
    showToast('SIDE CONTRACTS FULL (2 MAX)', 'warn');
    playSfx('deny');
    return false;
  }
  const offers = getStationOffers(body);
  const idx = offers.findIndex((m) => m.id === missionId && !m.accepted);
  if (idx < 0) return false;
  const m = offers[idx];
  const problem = sideAcceptanceProblem(m);
  if (problem) {
    showToast(problem.toUpperCase(), 'warn', 2400);
    playSfx('deny');
    return false;
  }
  m.accepted = true;
  offers.splice(idx, 1);
  game.missions.sides.push(m);
  if (m.kind === 'express') m.deadline = game.tick * H + m.timeLimit;
  showToast(`SIDE CONTRACT ACCEPTED · ${m.title}`, 'info', 2200);
  playSfx('click');
  // Do not steal the main target automatically.
  return true;
}

function dropSideMission(missionId) {
  const idx = game.missions.sides.findIndex((m) => m.id === missionId);
  if (idx < 0) return;
  const m = game.missions.sides[idx];
  const wasTarget = missionIsTarget(m);
  game.missions.sides.splice(idx, 1);
  game.stats.failed++;
  showToast(`CONTRACT DROPPED · ${m.title}`, 'warn', 2000);
  if (wasTarget && game.missions.main) setTarget(game.missions.main.target, { silent: true, pulse: true });
  game.cycleIdx = 0;
}

/* ---------- target selection ---------- */

function setTarget(target, opts) {
  opts = opts || {};
  const oldKey = targetKey(game.target);
  game.target = target;
  const newKey = targetKey(target);
  if (oldKey !== newKey) {
    game.predDirty = true;
    game.targetChangedAt = performance.now();
    if (!opts.silent) {
      const res = resolveTarget(target);
      if (opts.toast !== false) showToast(`TARGET SET · ${res ? res.name : '—'}`, 'info', 1600);
      playSfx('click');
    }
  }
}

function cycleTarget() {
  const list = activeMissions();
  if (!list.length) return;
  let idx = -1;
  const curKey = targetKey(game.target);
  // If the current target belongs to the mission we last cycled to, start there.
  const hint = list[game.cycleIdx];
  if (hint && targetKey(hint.target) === curKey) idx = game.cycleIdx;
  else idx = list.findIndex((m) => targetKey(m.target) === curKey);
  // If multiple missions share a target, advance past the hinted one.
  if (hint && targetKey(hint.target) === curKey && list.filter((m) => targetKey(m.target) === curKey).length > 1) {
    idx = game.cycleIdx >= 0 && game.cycleIdx < list.length ? game.cycleIdx : idx;
  }
  const next = idx < 0 ? 0 : (idx + 1) % list.length;
  game.cycleIdx = next;
  const m = list[next];
  setTarget(m.target, { silent: true });
  showToast(`TARGET · ${m.side ? 'SIDE' : 'MAIN'} — ${m.title}`, 'info', 1900);
  playSfx('click');
}
