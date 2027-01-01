// Mission plans for Escape-V.
//
// A plan is a pure function of (runSeed, systemIndex) and holds immutable
// mission templates. Game state tracks which template is active, its stage,
// and which side contracts were taken. Every mission has a concrete place to
// go, a reward computed from distance and risk, and one or two lines of Vee.
import { clamp, makeRng, hashInts, pickWith } from './math.js';
import { getSystem } from './universe.js';
import { getBodyState } from './physics.js';

export const TAG_WEIGHTS = {
  heat: 0.16,
  rad: 0.18,
  highG: 0.12,
  distant: 0.14,
  debris: 0.14,
  gravity: 0.10,
  deep: 0.12,
};

export const MODE_LABEL = {
  land: 'LAND',
  dock: 'DOCK',
  rendezvous: 'MATCH VELOCITY',
  jump: 'JUMP',
};

const PROBE_REACH = 8; // km
const PROBE_SPEED = 1.5; // km/s relative

function round5(v) {
  return Math.max(5, Math.round(v / 5) * 5);
}

/** Representative orbital radius for reward distance scaling. */
export function placeDistance(sys, place) {
  const b = place.body;
  if (!b.orbit) return 0;
  if (b.orbit.parentId == null) return b.orbit.a;
  if (b.orbit.parentId === 'starA' || b.orbit.parentId === 'starB') return b.orbit.a;
  const parent = sys.bodyById.get(b.orbit.parentId);
  if (parent && parent.orbit) {
    return parent.orbit.a + (b.orbit.a || 0) * 0.25;
  }
  return b.orbit.a;
}

export function collectTags(sys, placeIds) {
  const tags = new Set();
  for (const id of placeIds) {
    const pl = sys.placeById.get(id);
    if (!pl || !pl.tags) continue;
    for (const t of pl.tags) tags.add(t);
  }
  return [...tags];
}

/** Reward for one visit, with its distance and risk multipliers. */
export function stageReward(sys, placeId, base) {
  const place = sys.placeById.get(placeId);
  const dist = placeDistance(sys, place);
  const tags = (place && place.tags) || [];
  const distFactor = 1 + clamp(dist / 700, 0, 0.9);
  const sysFactor = 1 + 0.32 * (sys.difficulty || 0);
  let risk = 1;
  for (const t of tags) risk += TAG_WEIGHTS[t] || 0;
  if (place && place.yard && base > 0) risk *= 1.0; // yards don't add risk
  const reward = round5(base * distFactor * sysFactor * risk);
  return { reward, dist, distFactor, sysFactor, risk, tags };
}

function buildMission(sys, id, spec, main) {
  const stages = spec.stages.map((st) => {
    const place = sys.placeById.get(st.placeId);
    const tags = (place && place.tags) || [];
    const s = { ...st, tags };
    s.rewardInfo = stageReward(sys, st.placeId, st.base);
    s.reward = s.rewardInfo.reward;
    return s;
  });
  const reward = stages.reduce((a, s) => a + s.reward, 0);
  const allTags = collectTags(sys, [...new Set(spec.stages.map((s) => s.placeId))]);
  const dist = stages[0].rewardInfo.dist;
  return {
    id, main, side: !main, kind: spec.kind, title: spec.title, text: spec.text,
    stages, stage: 0, reward, tags: allTags, dist,
    intro: spec.intro, done: spec.done,
    accepted: false, finished: false,
    yardId: spec.yardId || null,
  };
}

function pickLandable(sys, rng, excludeIds = []) {
  const cands = sys.places.filter((p) => p.body.landable && !excludeIds.includes(p.id));
  return pickWith(rng, cands);
}

function pickYard(sys) {
  return sys.places.find((p) => p.yard) || null;
}

function localMissionCradle(sys) {
  return [
    {
      kind: 'dock', title: 'Shakedown: Helios Relay',
      text: 'Launch from Haven and dock at Helios Relay. Catch up gently: the ring docks anything under 2 km/s.',
      stages: [{ placeId: 'relay', mode: 'dock', base: 70 }],
      intro: 'Kestrel, this is Vee. Kettle is on, checklist is short. First job: dock at Helios Relay — it is in its own lane just ahead of Haven.',
      done: 'Docked. The harbor master says we still owe them for the mooring. Ignore that.',
    },
    {
      kind: 'land', title: 'Touchdown: Mica',
      text: 'Land on Haven’s moon, Mica. Slow, upright, and let the stabilizer help.',
      stages: [{ placeId: 'mica', mode: 'land', base: 135 }],
      intro: 'Next: Mica, Haven’s grey neighbour. Slow and upright. I will call the landing before you touch down.',
      done: 'Mica under the struts. Soft regolith, grey view, coffee still warm.',
    },
    {
      kind: 'jump', title: 'Departure: Helios Relay',
      text: 'Dock at Helios Relay and engage the jump. The next system is colder, wider, and does not know your name yet.',
      stages: [{ placeId: 'relay', mode: 'dock', jump: true, base: 170 }],
      intro: 'One hop back to the relay. Dock, then tell the gate to jump. Out there the stars are less friendly — that is the appeal.',
      done: 'Jump complete. New sky, same coffee.',
    },
  ];
}

function buildCradlePlan(sys) {
  const rng = makeRng(hashInts(sys.seed, 101));
  const specs = localMissionCradle(sys);
  const main = specs.map((sp, i) => buildMission(sys, `0-main-${i}`, sp, true));
  const contracts = [];
  const haven = sys.placeById.get('haven');
  const vesper = sys.placeById.get('vesper');
  const vail = sys.placeById.get('vail');
  if (haven && vesper) {
    contracts.push(buildMission(sys, '0-side-0', {
      kind: 'land', title: 'Side: spare seals for Vesper',
      text: 'Carry a crate of docking seals to Vesper. Land anywhere on the rust world and hand them over.',
      stages: [{ placeId: 'vesper', mode: 'land', base: 130 }],
      yardId: 'haven',
      intro: 'A yard contract: seals for Vesper. It is on the way out, and the pay is real.',
      done: 'Seals delivered. Vesper’s dockmaster grunted. That is practically a medal.',
    }, false));
  }
  if (haven && vail) {
    contracts.push(buildMission(sys, '0-side-1', {
      kind: 'land', title: 'Side: survey Vail',
      text: 'Survey the ice moon Vail, out past Brume’s radiation belt. Rad shielding makes it a sightseeing trip.',
      stages: [{ placeId: 'vail', mode: 'land', base: 190 }],
      yardId: 'haven',
      intro: 'Optional survey: Vail, out past Brume’s belt. The belt bites. Shielding or a quick fly-through both work.',
      done: 'Survey logged from Vail. Cold feet, warm data.',
    }, false));
  }
  void rng;
  return { main, contracts };
}

function buildGeneratedPlan(sys) {
  const rng = makeRng(hashInts(sys.seed, 202));
  const n = sys.difficulty;
  const gate = sys.placeById.get(sys.gateId);
  const gateHost = sys.bodyById.get(gate.body.orbit.parentId);
  const main = [];
  const contracts = [];

  const landables = sys.places.filter((p) => p.body.landable);
  const stations = sys.places.filter((p) => p.body.station);
  const probes = sys.places.filter((p) => p.body.probe);
  const yards = sys.places.filter((p) => p.yard && p.body.landable);

  // ---- Local main mission(s) ----------------------------------------------
  const locals = [];
  const used = new Set();
  const addLand = () => {
    const cands = landables.filter((p) => !used.has(p.id));
    if (!cands.length) return null;
    // Prefer an interesting world if one exists, else a random one.
    const pick = pickWith(rng, cands);
    used.add(pick.id);
    const flavour = pickWith(rng, ['touchdown', 'survey', 'delivery', 'calibration']);
    const titles = {
      touchdown: `${pick.name}: touch down`,
      survey: `Survey ${pick.name}`,
      delivery: `Deliver a seal to ${pick.name}`,
      calibration: `Calibrate the beacon on ${pick.name}`,
    };
    const texts = {
      touchdown: `${pick.name} wants a pilot on the ground. Slow, upright, struts down.`,
      survey: `Run a surface survey on ${pick.name}. Land, log the ground, lift off again.`,
      delivery: `Drop a docking seal on ${pick.name}. The locals will find it.`,
      calibration: `A beacon on ${pick.name} has drifted. Land beside it and give it a thump.`,
    };
    const intros = {
      touchdown: 'Ground job on {name}. Gravity there is {g} g, which is either gentle or a polite warning.',
      survey: 'Survey run on {name}. Land, take the reading, and come back up.',
      delivery: 'A crate needs to reach {name}. Landing it counts as delivery.',
      calibration: 'Beacon on {name} is off by a hair. Land next to it and hit it once.',
    };
    return {
      kind: 'land', title: titles[flavour], text: texts[flavour],
      stages: [{ placeId: pick.id, mode: 'land', base: 175 }],
      intro: intros[flavour].replace('{name}', pick.name).replace('{g}', pick.body.g.toFixed(2)),
      done: `${pick.name} signed off. Pay is in the account.`,
    };
  };
  const addDock = () => {
    const cands = stations.filter((p) => !used.has(p.id));
    if (!cands.length) return null;
    const pick = pickWith(rng, cands);
    used.add(pick.id);
    return {
      kind: 'dock', title: `Dock at ${pick.name}`,
      text: `Pick up a sealed packet at ${pick.name}’s orbital dock. Match orbit and dock under ${(pick.body.dockSpeed || 2).toFixed(1)} km/s.`,
      stages: [{ placeId: pick.id, mode: 'dock', base: 140 }],
      intro: `${pick.name} is holding a packet for us. Dock gently — orbital docks have long memories.`,
      done: 'Packet aboard. Nobody waved, but the dock light turned green.',
    };
  };
  const addRendezvous = () => {
    const cands = probes.filter((p) => !used.has(p.id));
    if (!cands.length) return null;
    const pick = pickWith(rng, cands);
    used.add(pick.id);
    return {
      kind: 'rendezvous', title: `Rendezvous: ${pick.name}`,
      text: `Match velocity with ${pick.name} within ${PROBE_REACH} km. Slow relative drift is the whole trick.`,
      stages: [{ placeId: pick.id, mode: 'rendezvous', base: 195 }],
      intro: `${pick.name} is adrift in the outer lanes. Close to ${PROBE_REACH} km and match its speed; it will do the handshake.`,
      done: 'Handshake complete. The drone beeps twice, which I choose to read as gratitude.',
    };
  };
  const addCourier = () => {
    const A = landables.filter((p) => !used.has(p.id) && p.id !== gateHost.id);
    const B = yards.filter((p) => !used.has(p.id) && p.id !== gateHost.id);
    if (!A.length || !B.length) return null;
    const a = pickWith(rng, A);
    let b = pickWith(rng, B);
    if (b.id === a.id) b = B.find((q) => q.id !== a.id) || b;
    used.add(a.id);
    return {
      kind: 'courier', title: `Courier: ${a.name} → ${b.name}`,
      text: `Collect a core sample on ${a.name}, then bring it to ${b.name}’s shipyard.`,
      stages: [
        { placeId: a.id, mode: 'land', base: 140 },
        { placeId: b.id, mode: 'land', base: 140 },
      ],
      intro: `Courier work: sample on ${a.name}, drop-off at ${b.name}. Two landings, two payments.`,
      done: 'Sample handed over. The yard already has it on a shelf with your name on it.',
    };
  };

  // First system teaches docking or a gentle landing; later ones mix freely.
  const wantCount = n >= 2 && rng.chance(0.3) ? 2 : 1;
  for (let k = 0; k < wantCount; k++) {
    const choices = [];
    if (landables.length) choices.push('land');
    if (stations.length) choices.push('dock');
    if (probes.length && k === 0 && n >= 2) choices.push('rendezvous');
    if (yards.length && n >= 3 && k === 0 && rng.chance(0.35)) choices.push('courier');
    let spec = null;
    let guard = 0;
    while (!spec && guard++ < 8) {
      const type = pickWith(rng, choices.length ? choices : ['land']);
      if (type === 'land') spec = addLand();
      else if (type === 'dock') spec = addDock();
      else if (type === 'rendezvous') spec = addRendezvous();
      else spec = addCourier();
      if (!spec) choices.splice(choices.indexOf(type), 1);
      if (!choices.length) break;
    }
    if (spec) locals.push(spec);
    else if (landables.length) { const s = addLand(); if (s) locals.push(s); }
  }

  let mi = 0;
  for (const sp of locals) main.push(buildMission(sys, `${n}-main-${mi++}`, sp, true));

  // ---- Jump mission ---------------------------------------------------------
  const hostName = gateHost ? gateHost.name : '';
  main.push(buildMission(sys, `${n}-main-${mi++}`, {
    kind: 'jump', title: `Jump at ${gate.name}`,
    text: `Return to ${gate.name}${hostName ? ` above ${hostName}` : ''}, dock, and engage the jump to the next system.`,
    stages: [{ placeId: gate.id, mode: 'dock', jump: true, base: 200 }],
    intro: `Last item here: ${gate.name}. Dock and tell the ring to jump. Next stop is one system further from home.`,
    done: 'Jump complete. The map grows again.',
  }, true));

  // ---- Side contracts (one per yard, max two) -------------------------------
  const shuffledYards = rng.shuffle(yards);
  for (const yard of shuffledYards.slice(0, 2)) {
    const otherLand = landables.filter((p) => p.id !== yard.id);
    const roll = rng.next();
    if (otherLand.length && roll < 0.42) {
      const A = pickWith(rng, otherLand);
      contracts.push(buildMission(sys, `${n}-side-${yard.id}-a`, {
        kind: 'land', title: `Side: survey ${A.name}`,
        text: `${yard.name} wants a surface survey of ${A.name}. Land there and send the reading.`,
        stages: [{ placeId: A.id, mode: 'land', base: 135 }],
        yardId: yard.id,
        intro: `Contract from ${yard.name}: survey ${A.name}. Optional, paid on landing.`,
        done: `Survey of ${A.name} filed with ${yard.name}. Payment received.`,
      }, false));
    } else if (otherLand.length && roll < 0.72) {
      const A = pickWith(rng, otherLand);
      contracts.push(buildMission(sys, `${n}-side-${yard.id}-b`, {
        kind: 'courier', title: `Side: sample run to ${yard.name}`,
        text: `Pick up a core sample on ${A.name}, then bring it back to ${yard.name}.`,
        stages: [
          { placeId: A.id, mode: 'land', base: 115 },
          { placeId: yard.id, mode: 'land', base: 115 },
        ],
        yardId: yard.id,
        intro: `Side run from ${yard.name}: collect on ${A.name}, return here to drop it off.`,
        done: `Sample delivered to ${yard.name}. Good legs, pilot.`,
      }, false));
    } else if (probes.length) {
      const P = pickWith(rng, probes);
      contracts.push(buildMission(sys, `${n}-side-${yard.id}-c`, {
        kind: 'rendezvous', title: `Side: check on ${P.name}`,
        text: `${yard.name} would like eyes on ${P.name}. Match velocity within ${PROBE_REACH} km.`,
        stages: [{ placeId: P.id, mode: 'rendezvous', base: 160 }],
        yardId: yard.id,
        intro: `Side job from ${yard.name}: ${P.name} has gone quiet. Go and poke it politely.`,
        done: `${P.name} is fine. It just likes being visited.`,
      }, false));
    }
  }
  return { main, contracts };
}

const planCache = new Map();

/** Immutable mission templates for a system: { main: [...], contracts: [...] }. */
export function getMissionPlan(runSeed, index) {
  const key = `${runSeed}:${index}`;
  const hit = planCache.get(key);
  if (hit) return hit;
  const sys = getSystem(runSeed, index);
  const plan = index === 0 ? buildCradlePlan(sys) : buildGeneratedPlan(sys);
  planCache.set(key, plan);
  if (planCache.size > 64) planCache.delete(planCache.keys().next().value);
  return plan;
}

/** Clone a mission template into mutable run state. */
export function instantiateMission(def) {
  return {
    ...def,
    stages: def.stages.map((s) => ({ ...s })),
    stage: 0,
    finished: false,
    startedAt: null,
  };
}

/** Current stage of a mission (or the last stage if finished). */
export function currentStage(mission) {
  return mission.stages[Math.min(mission.stage, mission.stages.length - 1)];
}

/** Target place id for the mission's current stage. */
export function missionTarget(mission) {
  if (!mission) return null;
  return currentStage(mission).placeId;
}

/** Short human instruction for the current stage. */
export function missionObjective(mission) {
  if (!mission) return '';
  const st = currentStage(mission);
  return st.jump ? 'DOCK & JUMP' : MODE_LABEL[st.mode] || st.mode.toUpperCase();
}

/** Reward still on the table for a mission (sum of unfinished stages). */
export function missionRemainingReward(mission) {
  if (!mission) return 0;
  let sum = 0;
  for (let i = Math.min(mission.stage, mission.stages.length - 1); i < mission.stages.length; i++) {
    if (mission.finished) break;
    sum += mission.stages[i].reward || 0;
  }
  return sum;
}

/**
 * Has the current stage of `mission` been satisfied by the ship's situation?
 * Jump stages are completed explicitly through the gate console, so they
 * always return false here.
 */
export function stageSatisfied(sys, ship, t, stage, cache) {
  if (!stage || stage.jump) return false;
  const place = sys.placeById.get(stage.placeId);
  if (!place) return false;
  const body = place.body;
  if (stage.mode === 'land') {
    return !!(ship.landed && ship.landedOn === place.id);
  }
  if (stage.mode === 'dock') {
    return !!(ship.landed && ship.docked && ship.landedOn === place.id);
  }
  if (stage.mode === 'rendezvous') {
    const bs = getBodyState(sys, body, t, cache || new Map());
    const d = Math.hypot(ship.x - bs.pos.x, ship.y - bs.pos.y) - body.radius;
    const rv = Math.hypot(ship.vx - bs.vel.x, ship.vy - bs.vel.y);
    return d <= PROBE_REACH && rv <= PROBE_SPEED;
  }
  return false;
}

export { PROBE_REACH, PROBE_SPEED };
