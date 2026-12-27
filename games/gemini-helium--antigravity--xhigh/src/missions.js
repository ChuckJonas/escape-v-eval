// Procedural Mission Generator, Dialogue/Character Snippets, and Objective Tracking.
// Always provides 1 active Main Objective plus optional Side Missions previewable on the map.
// Rewards grow with distance, gravity/hazard risk, and sector depth — never scaled to upgrades!

import { createRng, hashSeedString } from './prng.js';
import { getBodyState, getOrbitalPointState } from './universe.js';
import { dist } from './math.js';

export const CHARACTERS = {
  mira: { name: 'MIRA-7', role: 'DISPATCH', color: '#63c5da', tag: 'M7' },
  boris: { name: 'CAPT. BORIS', role: 'PILOT', color: '#f0a830', tag: 'CB' },
  vex: { name: 'DR. VEX', role: 'SCIENCE', color: '#b48eff', tag: 'VX' },
  broker: { name: 'THE BROKER', role: 'YARD', color: '#d8b464', tag: 'BK' },
};

const DELIVERY_LINES = [
  'Parts crate needs a gentle drop. Try keeping the pointy end up.',
  'Medical cargo on board. Land like you paid for the suspension.',
  'Urgent espresso shipment. If it spills, we both pretend it was fine.',
  'Guild mail sack ready. Bonus smiles for zero scorch marks.',
];
const SURVEY_LINES = [
  'Sweep inside the scan ring and hold briefly. No need to park.',
  'Sensors need a tight flyby. Catch a curve and save your fuel.',
  'Quick telemetry skim. Wave nicely at the craters.',
];
const DIVE_LINES = [
  'Dive close enough to taste the corona, grab plasma data, then pull out!',
  'Watch your heat dial and duck behind a planet if things turn toasty.',
];
const RESCUE_LINES = [
  'Stranded beacon drifting on a live orbit. Match close to pull the log.',
  'Old transponder still chirping. Catch up and download its black box.',
];
const SLING_LINES = [
  'Ride the giant\'s gravity well—exit faster than you entered, hands off the throttle!',
  'Show me a clean gravity assist. Fuel is expensive, physics is free.',
];
const GATE_LINES = [
  'Outer Rim relay is aligned. Deeper sectors pay bigger—and bite harder.',
  'Jump Gate armed. Top off your tank before crossing into wilder space.',
];

// Helper to resolve the world position & velocity of any mission or map target at time `t`
export function resolveTargetState(system, target, t) {
  if (!target) return null;
  if (target.kind === 'body') {
    const b = system.bodyById[target.refId];
    if (!b) return null;
    const bs = getBodyState(system, b, t);
    return { x: bs.x, y: bs.y, vx: bs.vx, vy: bs.vy, radius: b.radius, name: b.name, body: b };
  }
  if (target.kind === 'station') {
    const st = system.stations.find((s) => s.id === target.refId);
    if (!st) return null;
    const s = getOrbitalPointState(system, st, t);
    return { x: s.x, y: s.y, vx: s.vx, vy: s.vy, radius: st.dockRadius, name: st.name, station: st };
  }
  if (target.kind === 'anomaly') {
    const an = system.anomalies.find((a) => a.id === target.refId);
    if (!an) return null;
    const s = getOrbitalPointState(system, an, t);
    return { x: s.x, y: s.y, vx: s.vx, vy: s.vy, radius: an.scanRadius, name: an.name, anomaly: an };
  }
  if (target.kind === 'gate') {
    const g = system.jumpGate;
    const s = getOrbitalPointState(system, g, t);
    return { x: s.x, y: s.y, vx: s.vx, vy: s.vy, radius: g.triggerRadius, name: g.name, gate: g };
  }
  if (target.kind === 'starDive') {
    const b = system.bodyById[target.refId];
    if (!b) return null;
    const bs = getBodyState(system, b, t);
    return { x: bs.x, y: bs.y, vx: bs.vx, vy: bs.vy, radius: b.heatRadius * 0.84, name: `${b.name} CORONA`, body: b };
  }
  return null;
}

function estimateRisk(system, body) {
  const sec = system.sectorIndex;
  let risk = 1 + sec * 0.45;
  if (body) {
    if (body.surfaceG > 25) risk += 0.5;
    if (body.slippery) risk += 0.35;
    if (body.radRadius > 0) risk += 0.55;
    if (body.kind === 'lava') risk += 0.5;
  }
  if (system.archetype.id === 'blackhole') risk += 0.85;
  if (system.archetype.id === 'pulsar') risk += 0.7;
  if (system.archetype.id === 'blue') risk += 0.45;
  return risk;
}

// Generate the starting mission set for a newly entered star system.
export function generateSectorMissions(system, shipX, shipY, t, runCounter = 0) {
  const rng = createRng(hashSeedString(`${system.runSeed}:M:${system.sectorIndex}:${runCounter}`));
  const missions = [];
  const sec = system.sectorIndex;
  const riskMul = 1 + sec * 0.48;

  const landables = system.bodies.filter((b) => b.landable);
  const nonHome = landables.filter((b) => !b.isHome);
  const giants = system.bodies.filter((b) => b.kind === 'gas');
  const primaryStar = system.bodies.find((b) => b.kind === 'star' || b.kind === 'blackhole' || b.kind === 'pulsar');

  const calcDist = (target) => {
    const s = resolveTargetState(system, target, t);
    return s ? dist(shipX, shipY, s.x, s.y) : 1200;
  };

  if (sec === 0) {
    // Welcoming first mission arc in Sector 0:
    // 1. Short hop to CINDER (moon right above Haven!) -> fast win, builds trust!
    const cinder = system.bodyById['mn-cinder'];
    const vesta = system.bodyById['pl-vesta'];
    const opal = system.bodyById['pl-opal'];
    const kite = system.bodyById['pl-kite'];

    if (cinder) {
      const target = { kind: 'body', refId: cinder.id };
      missions.push({
        id: `m-0-main-1`,
        slot: 'main',
        type: 'LAND',
        title: 'LAND ON CINDER',
        brief: 'Touch down gently on Haven\'s moon to deliver calibration beacons.',
        target,
        reward: 190,
        riskLabel: 'LOW',
        accepted: true,
        progress: 0,
        speaker: 'mira',
        line: 'First hop: Cinder is right above us. Easy gravity—just keep your speed green.',
        distanceHint: calcDist(target),
        stage: 0,
      });
    }
    if (vesta) {
      const target = { kind: 'body', refId: vesta.id };
      missions.push({
        id: 'm-0-side-vesta',
        slot: 'side',
        type: 'DELIVERY',
        title: 'DROP TO VESTA',
        brief: 'Fly inner-system to Vesta and land with cargo pod.',
        target,
        reward: 310,
        riskLabel: 'LOW',
        accepted: true,
        progress: 0,
        speaker: 'boris',
        line: rng.pick(DELIVERY_LINES),
        distanceHint: calcDist(target),
      });
    }
    if (system.anomalies[0]) {
      const target = { kind: 'anomaly', refId: system.anomalies[0].id };
      missions.push({
        id: 'm-0-side-anom',
        slot: 'side',
        type: 'SALVAGE',
        title: 'SALVAGE BEACON',
        brief: 'Intercept the drifting Derelict Beacon and hold close for 2s.',
        target,
        reward: 280,
        riskLabel: 'MOD',
        accepted: false,
        progress: 0,
        holdTime: 2.0,
        speaker: 'vex',
        line: rng.pick(RESCUE_LINES),
        distanceHint: calcDist(target),
      });
    }
    if (opal && kite) {
      const target = { kind: 'body', refId: kite.id };
      missions.push({
        id: 'm-0-side-kite',
        slot: 'side',
        type: 'SURVEY',
        title: 'FLYBY KITE',
        brief: 'Skim within 140m of Comet Kite to log ice spectrum data.',
        target,
        reward: 295,
        riskLabel: 'MOD',
        accepted: false,
        progress: 0,
        scanDist: 140,
        holdTime: 1.5,
        speaker: 'vex',
        line: rng.pick(SURVEY_LINES),
        distanceHint: calcDist(target),
      });
    }
  } else {
    // Procedural Main Mission Chain in Sector 1+: complete 2 contracts -> Jump Gate unlocked as main!
    const dest = rng.pick(nonHome.length ? nonHome : landables);
    const tMain = { kind: 'body', refId: dest.id };
    const dMain = calcDist(tMain);
    const risk = estimateRisk(system, dest);
    missions.push({
      id: `m-${sec}-main-1`,
      slot: 'main',
      type: rng.chance(0.55) ? 'DELIVERY' : 'LAND',
      title: `DELIVER TO ${dest.name}`,
      brief: `Land on ${dest.name} (${dest.surfaceG.toFixed(0)} m/s²).`,
      target: tMain,
      reward: Math.round((190 + dMain * 0.14) * risk),
      riskLabel: risk > 2.2 ? 'HIGH' : risk > 1.45 ? 'MOD' : 'LOW',
      accepted: true,
      progress: 0,
      speaker: rng.pick(['mira', 'boris']),
      line: rng.pick(DELIVERY_LINES),
      distanceHint: dMain,
      stage: 0,
    });

    // Side 1: Survey or Slingshot around giant / moon
    if (giants.length > 0 && rng.chance(0.65)) {
      const g = rng.pick(giants);
      const tSling = { kind: 'body', refId: g.id };
      const dS = calcDist(tSling);
      missions.push({
        id: `m-${sec}-side-sling`,
        slot: 'side',
        type: 'SLINGSHOT',
        title: `SLINGSHOT ${g.name}`,
        brief: `Swing past ${g.name} without throttle to boost speed by +14 m/s.`,
        target: tSling,
        reward: Math.round((260 + dS * 0.11) * riskMul),
        riskLabel: 'MOD',
        accepted: false,
        progress: 0,
        bodyId: g.id,
        speaker: 'boris',
        line: rng.pick(SLING_LINES),
        distanceHint: dS,
      });
    } else if (landables.length > 1) {
      const sTarget = rng.pick(landables.filter((b) => b.id !== dest.id));
      const tSurv = { kind: 'body', refId: sTarget.id };
      const dS = calcDist(tSurv);
      missions.push({
        id: `m-${sec}-side-survey`,
        slot: 'side',
        type: 'SURVEY',
        title: `SCAN ${sTarget.name}`,
        brief: `Pass inside 160m of ${sTarget.name} for 1.5s to log readings.`,
        target: tSurv,
        reward: Math.round((210 + dS * 0.12) * riskMul),
        riskLabel: risk > 2.0 ? 'HIGH' : 'MOD',
        accepted: false,
        progress: 0,
        scanDist: sTarget.radius + 135,
        holdTime: 1.5,
        speaker: 'vex',
        line: rng.pick(SURVEY_LINES),
        distanceHint: dS,
      });
    }

    // Side 2: Corona Deep Dive (great reward for Aegis Foil upgrade!)
    if (primaryStar) {
      const tDive = { kind: 'starDive', refId: primaryStar.id };
      const dDive = calcDist(tDive);
      missions.push({
        id: `m-${sec}-side-dive`,
        slot: 'side',
        type: 'DEEP DIVE',
        title: `SKIM ${primaryStar.name}`,
        brief: 'Hold inside the heat ring for 2.5s. Shielding recommended!',
        target: tDive,
        reward: Math.round((340 + dDive * 0.12) * (riskMul + 0.4)),
        riskLabel: 'HIGH',
        accepted: false,
        progress: 0,
        holdTime: 2.5,
        speaker: 'vex',
        line: rng.pick(DIVE_LINES),
        distanceHint: dDive,
      });
    }

    // Side 3: Salvage anomaly
    if (system.anomalies[0]) {
      const tAn = { kind: 'anomaly', refId: system.anomalies[0].id };
      const dAn = calcDist(tAn);
      missions.push({
        id: `m-${sec}-side-salvage`,
        slot: 'side',
        type: 'SALVAGE',
        title: `RECOVER ${system.anomalies[0].name}`,
        brief: 'Rendezvous with the drifting pod and hold within 75m for 2s.',
        target: tAn,
        reward: Math.round((280 + dAn * 0.15) * riskMul),
        riskLabel: 'MOD',
        accepted: false,
        progress: 0,
        holdTime: 2.0,
        speaker: 'broker',
        line: rng.pick(RESCUE_LINES),
        distanceHint: dAn,
      });
    }
  }

  return missions;
}

// Create the follow-up Main Objective once the previous main objective ends.
export function createNextMainMission(system, shipX, shipY, t, prevStage, excludeBodyId) {
  const rng = createRng(hashSeedString(`${system.runSeed}:NEXT:${system.sectorIndex}:${prevStage}:${Math.floor(t)}`));
  const sec = system.sectorIndex;
  const riskMul = 1 + sec * 0.48;

  // After 2 main contracts in a system (or stage 1 in Sector 0), point to the Rim Jump Gate!
  if (prevStage >= 1) {
    const tGate = { kind: 'gate', refId: system.jumpGate.id };
    const gs = resolveTargetState(system, tGate, t);
    const dG = gs ? dist(shipX, shipY, gs.x, gs.y) : 1800;
    return {
      id: `m-${sec}-gate-${prevStage + 1}`,
      slot: 'main',
      type: 'JUMP GATE',
      title: `REACH SECTOR ${sec + 1} GATE`,
      brief: `Enter the Jump Gate to warp to Sector ${sec + 1}.`,
      target: tGate,
      reward: Math.round((420 + sec * 240) * (1 + sec * 0.15)),
      riskLabel: sec >= 2 ? 'HIGH' : 'MOD',
      accepted: true,
      progress: 0,
      speaker: 'broker',
      line: rng.pick(GATE_LINES),
      distanceHint: dG,
      stage: prevStage + 1,
    };
  }

  // Otherwise pick an interesting second contract inside the same system!
  const candidates = system.bodies.filter((b) => b.landable && b.id !== excludeBodyId && !b.isHome);
  const dest = candidates.length > 0 ? rng.pick(candidates) : system.bodies.find((b) => b.landable);
  if (dest) {
    const tNext = { kind: 'body', refId: dest.id };
    const ds = resolveTargetState(system, tNext, t);
    const dN = ds ? dist(shipX, shipY, ds.x, ds.y) : 1200;
    const risk = estimateRisk(system, dest);
    return {
      id: `m-${sec}-main-${prevStage + 1}`,
      slot: 'main',
      type: rng.chance(0.5) ? 'DELIVERY' : 'SURVEY',
      title: `${rng.chance(0.5) ? 'SURVEY' : 'LAND ON'} ${dest.name}`,
      brief: `Visit ${dest.name} (${dest.surfaceG.toFixed(0)} m/s² gravity).`,
      target: tNext,
      reward: Math.round((210 + dN * 0.14) * risk * (riskMul * 0.55 + 0.45)),
      riskLabel: risk > 2.2 ? 'HIGH' : risk > 1.45 ? 'MOD' : 'LOW',
      accepted: true,
      progress: 0,
      scanDist: dest.radius + 135,
      holdTime: 1.5,
      speaker: 'mira',
      line: `Nice flying. Next contract: ${dest.name}. Mind your fuel margin.`,
      distanceHint: dN,
      stage: prevStage + 1,
    };
  }

  // Fallback directly to Jump Gate
  return createNextMainMission(system, shipX, shipY, t, 2, excludeBodyId);
}
