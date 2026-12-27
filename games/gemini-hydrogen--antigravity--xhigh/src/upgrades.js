/**
 * Ship upgrade catalog, slot rules, effect aggregation, and real-physics autopilot.
 */

import { SHIP_BASE } from './constants.js';
import { angleDiff, clamp, createRng, dot, hypot } from './math.js';

export const MAX_UPGRADE_SLOTS = 6;

export const UPGRADE_CATALOG = [
  {
    id: 'plasma_injector',
    name: 'Plasma Injector',
    maxLevel: 2,
    costs: [220, 380],
    tag: 'THRUST',
    summary: '+32% main engine acceleration per rank. Escapes heavy worlds.',
  },
  {
    id: 'vector_rcs',
    name: 'Vector RCS Array',
    maxLevel: 2,
    costs: [170, 290],
    tag: 'AGILITY',
    summary: '+45% rotational authority and stabilizer damping per rank.',
  },
  {
    id: 'cryo_tanks',
    name: 'Cryo Fuel Tanks',
    maxLevel: 2,
    costs: [180, 320],
    tag: 'RANGE',
    summary: '+45 max fuel capacity per rank for deep-system burns.',
  },
  {
    id: 'reinforced_hull',
    name: 'Reinforced Airframe',
    maxLevel: 2,
    costs: [200, 340],
    tag: 'ARMOR',
    summary: '+45 max hull and +12 u/s safe touchdown tolerance per rank.',
  },
  {
    id: 'thermal_shield',
    name: 'Thermal & Rad Shield',
    maxLevel: 1,
    costs: [260],
    tag: 'HAZARD',
    summary: 'Cuts solar heat and radiation belt damage by 78%.',
  },
  {
    id: 'debris_deflector',
    name: 'Kinetic Deflector',
    maxLevel: 1,
    costs: [240],
    tag: 'HAZARD',
    summary: 'Converts asteroid/debris hits into minor fuel bursts instead of hull loss.',
  },
  {
    id: 'solar_siphon',
    name: 'Solar & Atmo Siphon',
    maxLevel: 1,
    costs: [290],
    tag: 'SURVIVAL',
    summary: 'Regenerates fuel near stars or gas giant upper atmospheres.',
  },
  {
    id: 'scanner_mk2',
    name: 'Nav Computer Mk II',
    maxLevel: 1,
    costs: [190],
    tag: 'GUIDANCE',
    summary: 'Extends trajectory prediction (+60%) and boosts salvage payouts +30%.',
  },
  {
    id: 'flight_autopilot',
    name: 'Landing Autopilot',
    maxLevel: 1,
    costs: [250],
    tag: 'FLIGHT AID',
    summary: 'Adds toggleable [A] descent assist that uses real RCS & main engine.',
  },
];

export function getUpgradeDef(id) {
  return UPGRADE_CATALOG.find((u) => u.id === id) || null;
}

export function getInstalledSlotCount(installed) {
  let count = 0;
  for (const lvl of Object.values(installed)) {
    if (lvl > 0) count++;
  }
  return count;
}

export function getUpgradeNextCost(id, installed) {
  const def = getUpgradeDef(id);
  if (!def) return null;
  const cur = installed[id] || 0;
  if (cur >= def.maxLevel) return null;
  return def.costs[cur];
}

export function getUpgradeSellRefund(id, installed) {
  const def = getUpgradeDef(id);
  if (!def) return 0;
  const cur = installed[id] || 0;
  if (cur <= 0) return 0;
  // Refund 70% of current rank cost
  return Math.round(def.costs[cur - 1] * 0.7);
}

/**
 * Computes effective ship stats from base parameters + installed upgrades.
 */
export function computeShipSpecs(installed) {
  const plasma = installed.plasma_injector || 0;
  const rcs = installed.vector_rcs || 0;
  const tanks = installed.cryo_tanks || 0;
  const armor = installed.reinforced_hull || 0;

  return {
    thrustAccel: SHIP_BASE.thrustAccel * (1 + 0.32 * plasma),
    rcsAccel: SHIP_BASE.rcsAccel * (1 + 0.45 * rcs),
    stabilizerAccel: SHIP_BASE.stabilizerAccel * (1 + 0.45 * rcs),
    maxFuel: SHIP_BASE.maxFuel + 45 * tanks,
    maxHull: SHIP_BASE.maxHull + 45 * armor,
    safeLandingSpeed: SHIP_BASE.safeLandingSpeed + 12 * armor,
    riskyLandingSpeed: SHIP_BASE.riskyLandingSpeed + 15 * armor,
    safeTiltRad: SHIP_BASE.safeTiltRad + 0.16 * armor,
    riskyTiltRad: SHIP_BASE.riskyTiltRad + 0.16 * armor,
    hazardDamageMultiplier: installed.thermal_shield ? 0.22 : 1.0,
    hasDeflector: Boolean(installed.debris_deflector),
    hasSiphon: Boolean(installed.solar_siphon),
    hasScannerMk2: Boolean(installed.scanner_mk2),
    hasAutopilot: Boolean(installed.flight_autopilot),
    salvageBonus: installed.scanner_mk2 ? 1.3 : 1.0,
  };
}

/**
 * Deterministic shop stock for a given station.
 */
export function getStationUpgradeStock(station, sectorTier) {
  if (!station || !station.hasUpgrades) return [];
  if (sectorTier === 0 && station.name.includes('Haven')) {
    return ['vector_rcs', 'cryo_tanks', 'plasma_injector', 'flight_autopilot', 'scanner_mk2'];
  }
  const rng = createRng(station.stockSeed || 1);
  const pool = UPGRADE_CATALOG.map((u) => u.id);
  // Shuffle deterministically
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, 4);
}

/**
 * Real-physics Landing & Hover Autopilot.
 * Only produces desired { desiredAngle, desiredThrottle } — never bypasses physics.
 * The caller translates desiredAngle into RCS torque and desiredThrottle into main engine spool.
 */
export function computeAutopilotCommand(ship, domBody, domState, specs) {
  if (!domBody || !domState || ship.landedBodyId || ship.fuel <= 0) {
    return { active: false, targetAngle: ship.angle, throttle: 0 };
  }

  const rx = ship.x - domState.x;
  const ry = ship.y - domState.y;
  const r = hypot(rx, ry);
  const alt = r - domBody.radius;
  if (alt > Math.max(460, domBody.radius * 3.5)) {
    // Only engages landing/hover assist when close to dominant body
    return { active: false, targetAngle: ship.angle, throttle: 0 };
  }

  const nx = rx / Math.max(r, 1);
  const ny = ry / Math.max(r, 1);
  const tx = -ny;
  const ty = nx;

  const vxRel = ship.vx - domState.vx;
  const vyRel = ship.vy - domState.vy;
  const vRadial = dot(vxRel, vyRel, nx, ny); // positive = climbing, negative = descending
  const vTangential = dot(vxRel, vyRel, tx, ty);

  // Desired gentle sink speed based on altitude
  const desiredSink = alt < 28 ? -16 : alt < 90 ? -24 : -clamp(alt * 0.35, 25, 85);
  const localG = domBody.mu / Math.max(r * r, domBody.radius * domBody.radius);

  // Desired acceleration vector relative to surface: cancel tangential velocity + control sink rate
  const radialGain = 1.65;
  const tangGain = 1.25;
  const reqAccelR = localG + clamp((desiredSink - vRadial) * radialGain, -localG * 0.8, specs.thrustAccel);
  const reqAccelT = clamp(-vTangential * tangGain, -specs.thrustAccel * 0.6, specs.thrustAccel * 0.6);

  const ax = nx * Math.max(reqAccelR, 0) + tx * reqAccelT;
  const ay = ny * Math.max(reqAccelR, 0) + ty * reqAccelT;
  const aMag = hypot(ax, ay);

  let targetAngle = Math.atan2(ny, nx); // upright by default
  if (aMag > 4) {
    targetAngle = Math.atan2(ay, ax);
  }

  // Only fire engine when pointing reasonably close to desired burn vector and descending or drifting fast
  const alignErr = Math.abs(angleDiff(targetAngle, ship.angle));
  let throttle = 0;
  if (alignErr < 0.55 && (vRadial < desiredSink + 4 || Math.abs(vTangential) > 12 || alt < 40)) {
    throttle = clamp((aMag / specs.thrustAccel) * Math.cos(alignErr), 0, 1);
  }

  return {
    active: true,
    targetAngle,
    throttle,
  };
}
