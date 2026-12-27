/**
 * Procedural mission generator, progression tracker, and dispatch story beats.
 */

import { BODY_KIND, SYSTEM_ARCHETYPES } from './constants.js';
import { createRng, hashCoords, hypot, pick } from './math.js';
import { evaluateSystemBodies, getBodySurfaceG, getSectorMeta } from './universe.js';

let nextMissionSeq = 1;

export function resetMissionSeq() {
  nextMissionSeq = 1;
}

/**
 * Generates the initial guaranteed Main Mission on Haven.
 */
export function createStarterMission(system, simTime) {
  const bodies = evaluateSystemBodies(system, simTime);
  const pebbleIdx = system.bodies.findIndex((b) => b.name === 'Pebble');
  const havenIdx = system.bodies.findIndex((b) => b.name === 'Haven');
  const targetIdx = pebbleIdx >= 0 ? pebbleIdx : Math.max(1, havenIdx);
  const targetBody = system.bodies[targetIdx];

  return {
    id: `m-${nextMissionSeq++}`,
    type: 'land',
    title: `First Hop: ${targetBody.name}`,
    brief: `Lift off from Haven and land safely on ${targetBody.name}.`,
    targetKind: 'body',
    targetBodyId: targetBody.id,
    targetBodyName: targetBody.name,
    sectorId: system.sectorId,
    reward: 240,
    hazardTag: 'LOW RISK',
    progress: 0,
    durationNeeded: 0,
    completed: false,
    isMain: true,
    distAtOffer: hypot(bodies[targetIdx].x - bodies[havenIdx].x, bodies[targetIdx].y - bodies[havenIdx].y),
  };
}

/**
 * Generates a fresh Main Mission or Side Contract tailored to the current system and ship position.
 */
export function generateMissionForSystem(system, ship, simTime, options = {}) {
  const {
    isMain = true,
    excludeBodyIds = [],
    missionsCompletedInSystem = 0,
    runSeed = 1,
    completedCount = 0,
  } = options;

  const bodies = evaluateSystemBodies(system, simTime);
  const tier = system.meta.tier;
  const rng = createRng(hashCoords(runSeed, system.sectorId, nextMissionSeq * 97 + completedCount * 13));

  // After 2+ missions in a system (or occasionally as side mission), offer Sector Jump outward!
  const allowJump = isMain ? missionsCompletedInSystem >= 2 : missionsCompletedInSystem >= 1;
  if (allowJump && system.neighbors.length > 0 && (isMain && missionsCompletedInSystem >= 3 ? rng() < 0.72 : rng() < 0.32)) {
    // Prefer outward neighbors (higher ring/id)
    const outward = system.neighbors.filter((id) => id > system.sectorId);
    const chosenId = pick(rng, outward.length ? outward : system.neighbors);
    const targetMeta = getSectorMeta(chosenId, runSeed);
    const distToEdge = Math.max(200, system.escapeRadius - hypot(ship.x, ship.y));
    const reward = Math.round(360 + tier * 210 + targetMeta.hazardRating * 75);

    return {
      id: `m-${nextMissionSeq++}`,
      type: 'sector_jump',
      title: `Jump to ${targetMeta.name}`,
      brief: `Reach escape horizon (${Math.round(system.escapeRadius)}m) toward ${targetMeta.name}.`,
      targetKind: 'sector',
      targetSectorId: chosenId,
      targetBodyName: targetMeta.name,
      sectorId: system.sectorId,
      reward,
      hazardTag: targetMeta.dangerLabel,
      progress: 0,
      durationNeeded: 0,
      completed: false,
      isMain,
      distAtOffer: distToEdge,
    };
  }

  // Gather candidate destinations in the current system
  const landables = [];
  const flybys = [];
  for (let i = 0; i < system.bodies.length; i++) {
    const b = system.bodies[i];
    if (excludeBodyIds.includes(b.id) || b.id === ship.landedBodyId) continue;
    const pos = bodies[i];
    const dist = hypot(pos.x - ship.x, pos.y - ship.y);

    if (b.landable) {
      landables.push({ b, pos, dist, idx: i });
    }
    if (b.kind === BODY_KIND.GAS_GIANT || b.kind === BODY_KIND.PLANET || b.kind === BODY_KIND.BLACK_HOLE || b.kind === BODY_KIND.STAR) {
      flybys.push({ b, pos, dist, idx: i });
    }
  }

  const activeSalvages = system.salvageNodes.filter((s) => !s.collected);

  // Pick mission archetype
  const roll = rng();
  if (activeSalvages.length > 0 && roll < 0.28) {
    const sal = pick(rng, activeSalvages);
    const sx = Math.cos(sal.phase0 + sal.omega * simTime) * sal.orbitRadius;
    const sy = Math.sin(sal.phase0 + sal.omega * simTime) * sal.orbitRadius;
    const dist = hypot(sx - ship.x, sy - ship.y);
    const reward = Math.round(210 + tier * 120 + dist * 0.045);

    return {
      id: `m-${nextMissionSeq++}`,
      type: 'salvage',
      title: `Recover ${sal.name}`,
      brief: `Rendezvous within 85m of ${sal.name} to retrieve its black box.`,
      targetKind: 'salvage',
      targetSalvageId: sal.id,
      targetBodyName: sal.name,
      sectorId: system.sectorId,
      reward,
      hazardTag: tier > 0 ? 'ORBITAL EVA' : 'LOW RISK',
      progress: 0,
      durationNeeded: 1.5,
      completed: false,
      isMain,
      distAtOffer: dist,
    };
  }

  if ((system.meta.archetype === SYSTEM_ARCHETYPES.SCORCHED || system.meta.archetype === SYSTEM_ARCHETYPES.SINGULARITY || roll < 0.56) && flybys.length > 0) {
    const candidate = pick(rng, flybys);
    const b = candidate.b;
    const isCorona = b.kind === BODY_KIND.STAR || b.kind === BODY_KIND.BLACK_HOLE;
    const scanDist = isCorona ? b.coronaRadius * 1.12 : b.radius + Math.max(120, b.radius * 0.85);
    const reward = Math.round(
      200 + tier * 135 + candidate.dist * 0.04 + (isCorona ? 190 : b.kind === BODY_KIND.GAS_GIANT ? 110 : 50)
    );

    return {
      id: `m-${nextMissionSeq++}`,
      type: isCorona ? 'hazard_skim' : 'flyby',
      title: isCorona ? `${b.name} Corona Probe` : `Orbital Scan: ${b.name}`,
      brief: isCorona
        ? `Hold inside ${Math.round(scanDist)}m of ${b.name} for 2.5s to sample telemetry.`
        : `Pass within ${Math.round(scanDist)}m of ${b.name} for 2.5s to map gravity well.`,
      targetKind: 'body',
      targetBodyId: b.id,
      targetBodyName: b.name,
      scanDistance: scanDist,
      sectorId: system.sectorId,
      reward,
      hazardTag: isCorona ? 'EXTREME HEAT/RAD' : b.kind === BODY_KIND.GAS_GIANT ? 'HIGH GRAVITY' : 'ORBITAL PASS',
      progress: 0,
      durationNeeded: 2.5,
      completed: false,
      isMain,
      distAtOffer: candidate.dist,
    };
  }

  // Default: Surface Landing / Courier Delivery
  const chosen = landables.length > 0 ? pick(rng, landables) : flybys[0];
  const b = chosen.b;
  const gSurf = getBodySurfaceG(b);
  const gravBonus = Math.round(gSurf * 1.4);
  const reward = Math.round(180 + tier * 125 + chosen.dist * 0.042 + gravBonus + (b.station ? 20 : 55));

  return {
    id: `m-${nextMissionSeq++}`,
    type: 'land',
    title: b.station ? `Deliver to ${b.station.name}` : `Survey Touchdown: ${b.name}`,
    brief: `Navigate to ${b.name} and land safely on the surface.`,
    targetKind: 'body',
    targetBodyId: b.id,
    targetBodyName: b.name,
    sectorId: system.sectorId,
    reward,
    hazardTag: gSurf > 78 ? 'HIGH-G LANDING' : b.kind === BODY_KIND.STATION ? 'DOCKING' : 'SURFACE',
    progress: 0,
    durationNeeded: 0,
    completed: false,
    isMain,
    distAtOffer: chosen.dist,
  };
}

/**
 * Generates up to `count` side contracts for the Targets & Map menu.
 */
export function generateSideContracts(system, ship, simTime, activeMainMission, runSeed, count = 2) {
  const exclude = activeMainMission?.targetBodyId ? [activeMainMission.targetBodyId] : [];
  const list = [];
  for (let i = 0; i < count; i++) {
    const m = generateMissionForSystem(system, ship, simTime, {
      isMain: false,
      excludeBodyIds: exclude,
      missionsCompletedInSystem: i + 1,
      runSeed: runSeed + i * 31,
      completedCount: i + 10,
    });
    if (m.targetBodyId) exclude.push(m.targetBodyId);
    list.push(m);
  }
  return list;
}

/**
 * Updates active mission completion progress given current ship & world state.
 * Returns { completedMission, bonusCredits, message } or null.
 */
export function evaluateMissionProgress(mission, system, ship, simTime, dt) {
  if (!mission || mission.completed) return null;

  if (mission.type === 'land') {
    if (ship.landedBodyId && ship.landedBodyId === mission.targetBodyId) {
      mission.completed = true;
      return {
        completedMission: mission,
        bonusCredits: ship.landedOnPad ? 35 : 0,
        message: ship.landedOnPad
          ? `Pinpoint pad landing on ${mission.targetBodyName}! (+¤35 pad bonus)`
          : `Touchdown confirmed on ${mission.targetBodyName}.`,
      };
    }
    return null;
  }

  if (mission.type === 'flyby' || mission.type === 'hazard_skim') {
    const idx = system.bodies.findIndex((b) => b.id === mission.targetBodyId);
    if (idx < 0) return null;
    const states = evaluateSystemBodies(system, simTime);
    const pos = states[idx];
    const dist = hypot(ship.x - pos.x, ship.y - pos.y);
    if (dist <= mission.scanDistance) {
      mission.progress = Math.min(mission.durationNeeded, mission.progress + dt);
      if (mission.progress >= mission.durationNeeded) {
        mission.completed = true;
        return {
          completedMission: mission,
          bonusCredits: 0,
          message: `Telemetry sweep complete around ${mission.targetBodyName}!`,
        };
      }
    } else {
      mission.progress = Math.max(0, mission.progress - dt * 0.4);
    }
    return null;
  }

  if (mission.type === 'salvage') {
    const sal = system.salvageNodes.find((s) => s.id === mission.targetSalvageId);
    if (!sal || sal.collected) {
      mission.completed = true;
      return {
        completedMission: mission,
        bonusCredits: 0,
        message: `Black box recovered from ${mission.targetBodyName}.`,
      };
    }
    const theta = sal.phase0 + sal.omega * simTime;
    const sx = Math.cos(theta) * sal.orbitRadius;
    const sy = Math.sin(theta) * sal.orbitRadius;
    const dist = hypot(ship.x - sx, ship.y - sy);
    if (dist <= 90) {
      mission.progress = Math.min(mission.durationNeeded, mission.progress + dt);
      if (mission.progress >= mission.durationNeeded) {
        sal.collected = true;
        mission.completed = true;
        return {
          completedMission: mission,
          bonusCredits: sal.fuelAmount,
          fuelGranted: sal.fuelAmount,
          message: `Recovered ${sal.name} and siphoned +${sal.fuelAmount} fuel!`,
        };
      }
    }
    return null;
  }

  return null;
}

export const STORY_LINES = {
  intro: [
    'V.E.R.A.: Guild Link online, Pilot. Haven Outpost is cleared for launch.',
    'V.E.R.A.: Hold Space to lift off. Use ←/→ to steer, ↑/↓ for prograde/retrograde.',
  ],
  firstOrbit: 'V.E.R.A.: Watch the cyan curve—planets move along their orbits while you coast.',
  firstJump: 'V.E.R.A.: Entering deep sector space. Outer systems carry richer bounties—and sharper teeth.',
  lowFuel: 'V.E.R.A.: Tank critical! Coast toward a depot or trigger the Emergency Beacon if dry.',
  autopilotHint: 'V.E.R.A.: Landing Autopilot installed. Press [A] or tap ASSIST in flight to engage.',
};
