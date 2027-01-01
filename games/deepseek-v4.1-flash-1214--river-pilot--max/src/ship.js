// The Kestrel: ship state, upgrades, flight model and contact handling.
//
// Flight is real physics in simulation seconds: RCS torque, main-engine
// thrust along the nose, and gravity from physics.js. Autopilots (prograde,
// retrograde and the optional steady gyro) only command RCS torque — they
// never move the ship directly.
import { TAU, DEG, clamp, wrapAngle, len } from './math.js';
import {
  getBodyState, activeBodyAt, localReference, makeField, classifyImpact,
} from './physics.js';

export const SHIP_RADIUS = 0.85;
export const LAND_CLEARANCE = 0.98; // visual nose touches the surface

export const BASE = {
  hullMax: 100,
  fuelMax: 100,
  mainAccel: 1.5, // km/s^2 at full power
  fuelFlow: 6.5, // units per second at full power
  rampTime: 0.6, // seconds to reach full engine power
  rcsAccel: 2.4, // rad/s^2
  maxAngVel: 2.6, // rad/s
  stabDelay: 0.22, // seconds after release before stabilizer fires
  safeSpeed: 1.15, // km/s relative to surface
  fatalSpeed: 3.0,
  safeAngle: 22 * DEG,
  fatalAngle: 68 * DEG,
  dockSpeed: 2.0,
  warp: 3,
};

/**
 * Upgrade catalogue. Costs are per level; selling returns 60% of the level's
 * price. Effects are summarised in `stats()` below and in DESIGN.md.
 */
export const UPGRADES = [
  {
    id: 'engine', name: 'Ion Chamber', max: 2, costs: [220, 480],
    desc: 'Main engine thrust +25% per level. Shorter burns, tighter takeoffs.',
    perLevel: '+25% thrust',
  },
  {
    id: 'tank', name: 'Extended Tank', max: 2, costs: [140, 300],
    desc: '+40 fuel capacity per level. Fill it at any dock.',
    perLevel: '+40 fuel',
  },
  {
    id: 'injector', name: 'Feed Injector', max: 2, costs: [180, 400],
    desc: 'Fuel flow −20% per level. The same burn costs fewer units.',
    perLevel: '−20% flow',
  },
  {
    id: 'hull', name: 'Hull Plating', max: 2, costs: [160, 340],
    desc: '+35 maximum hull per level, and +35 hull installed with it.',
    perLevel: '+35 hull',
  },
  {
    id: 'rcs', name: 'RCS Cluster', max: 2, costs: [100, 230],
    desc: 'Reaction thrust +35% per level. Snappier turns and stops.',
    perLevel: '+35% turn',
  },
  {
    id: 'gear', name: 'Landing Struts', max: 2, costs: [150, 330],
    desc: '+0.35 safe landing speed, +7° safe tilt, +0.12 fatal speed, −25% rough-landing damage and +0.5 docking speed per level.',
    perLevel: 'easier landings',
  },
  {
    id: 'warp', name: 'Warp Coil', max: 1, costs: [520],
    desc: 'Time warp rises from ×3 to ×6 while W is held. Nothing else changes.',
    perLevel: 'warp ×6',
  },
  {
    id: 'heat', name: 'Heat Shield', max: 1, costs: [360],
    desc: 'Star heat damage reduced by 65%. Opens scorched inner worlds.',
    perLevel: '−65% heat',
  },
  {
    id: 'rad', name: 'Rad Shield', max: 1, costs: [380],
    desc: 'Radiation belt damage reduced by 75%. Gas giants and pulsars become passable.',
    perLevel: '−75% radiation',
  },
  {
    id: 'gyro', name: 'Steady Gyro', max: 1, costs: [240],
    desc: 'Unlocks H: auto-upright assist that uses the RCS to hold you radial to the nearest world.',
    perLevel: 'flight aid (H)',
  },
];

export const UPGRADE_BY_ID = Object.fromEntries(UPGRADES.map((u) => [u.id, u]));

export function createShip() {
  return {
    x: 0, y: 0, vx: 0, vy: 0,
    angle: 0, angVel: 0,
    power: 0, engineFiring: false,
    rcsCmd: 0, rcsFiring: 0, rcsL: 0, rcsR: 0,
    hull: BASE.hullMax, fuel: BASE.fuelMax,
    stabilizer: true, stabTimer: 0,
    gyroActive: false,
    landed: false, docked: false, landedOn: null, landAngle: 0, landTime: 0,
    departedFrom: null, liftoff: false,
    upgrades: {},
    alive: true,
    warpVisual: 1,
    heatExposure: 0, radExposure: 0, hazardLabel: '', hazardAcc: 0,
    fuelFlowNow: 0,
  };
}

/** Derived performance numbers for the current upgrade load-out. */
export function shipStats(ship) {
  const u = ship.upgrades || {};
  const lv = (id) => u[id] || 0;
  const gear = lv('gear');
  return {
    hullMax: BASE.hullMax + 35 * lv('hull'),
    fuelMax: BASE.fuelMax + 40 * lv('tank'),
    mainAccel: BASE.mainAccel * Math.pow(1.25, lv('engine')),
    fuelFlow: BASE.fuelFlow * Math.pow(0.8, lv('injector')),
    rampTime: BASE.rampTime,
    rcsAccel: BASE.rcsAccel * Math.pow(1.35, lv('rcs')),
    maxAngVel: BASE.maxAngVel,
    safeSpeed: BASE.safeSpeed + 0.35 * gear,
    fatalSpeed: BASE.fatalSpeed + 0.12 * gear,
    safeAngle: BASE.safeAngle + 7 * DEG * gear,
    fatalAngle: BASE.fatalAngle + 2 * DEG * gear,
    dockSpeed: BASE.dockSpeed + 0.5 * gear,
    landingGear: gear,
    warp: lv('warp') ? 6 : BASE.warp,
    heatMul: lv('heat') ? 0.35 : 1,
    radMul: lv('rad') ? 0.25 : 1,
    gyro: lv('gyro') > 0,
    shipRadius: SHIP_RADIUS,
  };
}

/** Total money returned when selling one level of an upgrade. */
export function sellRefund(id, currentLevel) {
  const def = UPGRADE_BY_ID[id];
  if (!def || currentLevel <= 0) return 0;
  return Math.round(def.costs[currentLevel - 1] * 0.6);
}

export function upgradePrice(id, currentLevel) {
  const def = UPGRADE_BY_ID[id];
  if (!def || currentLevel >= def.max) return null;
  return def.costs[currentLevel];
}

// ---------------------------------------------------------------------------
// Landing helpers
// ---------------------------------------------------------------------------

/** Position, velocity and orientation pinned to the surface of a body. */
export function surfaceAnchor(ship, sys, body, t, landAngle, cache) {
  const bs = getBodyState(sys, body, t, cache);
  const r = body.radius + LAND_CLEARANCE;
  const nx = Math.cos(landAngle);
  const ny = Math.sin(landAngle);
  return {
    x: bs.pos.x + nx * r,
    y: bs.pos.y + ny * r,
    vx: bs.vel.x,
    vy: bs.vel.y,
    angle: landAngle,
  };
}

export function attachToBody(ship, sys, body, t, landAngle, docked) {
  const a = surfaceAnchor(ship, sys, body, t, landAngle);
  ship.x = a.x; ship.y = a.y; ship.vx = a.vx; ship.vy = a.vy;
  ship.angle = a.angle; ship.angVel = 0;
  ship.power = 0; ship.engineFiring = false; ship.rcsCmd = 0;
  ship.landed = true; ship.docked = !!docked; ship.landedOn = body.id;
  ship.landAngle = landAngle; ship.liftoff = false; ship.departedFrom = null;
  ship.stabTimer = 0;
}

/** Detach from a surface and begin powered flight. Returns false if no fuel. */
export function beginLiftoff(ship, sys, t) {
  if (!ship.landed) return false;
  if (ship.fuel <= 0) return false;
  ship.landed = false;
  ship.docked = false;
  ship.liftoff = true;
  ship.departedFrom = ship.landedOn;
  ship.landedOn = null;
  ship.stabTimer = 0;
  ship.angVel = 0;
  return true;
}

// ---------------------------------------------------------------------------
// Rotation control (RCS only)
// ---------------------------------------------------------------------------

/**
 * Apply one rotation step. Returns the RCS command in [-1, 1] (+ = CCW).
 * All control paths produce torque, never position or velocity changes.
 */
export function stepRotation(ship, sys, t, h, input, stats, cache) {
  const maxW = stats.maxAngVel;
  const acc = stats.rcsAccel;
  const maxStep = acc * h; // most angular velocity one RCS pulse can add/remove
  let torque = 0; // -1..1 times acc
  let hold = false; // true when an autopilot is holding an orientation

  const left = !!input.turnLeft;
  const right = !!input.turnRight;
  const pro = !!input.prograde;
  const retro = !!input.retrograde;

  if (left || right) {
    let dir = (left ? 1 : 0) - (right ? 1 : 0); // left = counter-clockwise
    if (dir !== 0) {
      if (dir > 0 && ship.angVel >= maxW - 1e-6) dir = 0;
      if (dir < 0 && ship.angVel <= -maxW + 1e-6) dir = 0;
      // Do not let a turn input accelerate past the RCS limit.
      if (dir > 0) torque = dir * clamp((maxW - ship.angVel) / maxStep, 0, 1);
      else if (dir < 0) torque = dir * clamp((maxW + ship.angVel) / maxStep, 0, 1);
    }
    ship.stabTimer = 0;
  } else if (pro || retro) {
    hold = true;
    ship.stabTimer = 0;
    const ref = localReference(sys, ship.x, ship.y, t, cache);
    const dvx = ship.vx - ref.vel.x;
    const dvy = ship.vy - ref.vel.y;
    let desired;
    if (len(dvx, dvy) > 0.12) {
      desired = Math.atan2(dvy, dvx) + (retro ? Math.PI : 0);
    } else {
      // Nearly at rest relative to the reference: hold the current heading.
      desired = ship.angle;
    }
    desired = wrapAngle(desired);
    torque = steerTorque(ship.angle, ship.angVel, desired, stats, h);
  } else if (input.gyroActive && stats.gyro && !ship.landed) {
    // Steady gyro: hold the nose along local vertical above the nearest world.
    const near = nearestLandable(sys, ship, t, cache);
    if (near) {
      hold = true;
      const desired = Math.atan2(ship.y - near.state.pos.y, ship.x - near.state.pos.x);
      torque = steerTorque(ship.angle, ship.angVel, desired, stats, h);
    }
  }

  if (!hold && !left && !right) {
    if (ship.stabilizer) {
      ship.stabTimer += h;
      if (ship.stabTimer >= BASE.stabDelay) {
        const w = ship.angVel;
        if (Math.abs(w) > 1e-5) {
          torque = -Math.sign(w) * Math.min(1, Math.abs(w) / maxStep);
        } else {
          ship.angVel = 0;
        }
      }
    }
  }

  ship.angVel += torque * acc * h;
  ship.angVel = clamp(ship.angVel, -maxW, maxW);
  if (Math.abs(ship.angVel) < 1e-6) ship.angVel = 0;
  ship.angle = wrapAngle(ship.angle + ship.angVel * h);
  ship.rcsCmd = torque;
  return torque;
}

function steerTorque(angle, angVel, desired, stats, h) {
  const err = wrapAngle(desired - angle);
  const maxStep = stats.rcsAccel * h;
  const maxRate = Math.min(stats.maxAngVel * 0.9, 2.3);
  const absErr = Math.abs(err);
  // Settled inside a fraction of a degree with almost no rotation: coast.
  if (absErr < 0.0015 && Math.abs(angVel) < 0.02) return 0;
  const sgn = err >= 0 ? 1 : -1;
  // Slow down early enough that the RCS can stop exactly on the target.
  const brakeRate = Math.sqrt(2 * stats.rcsAccel * 0.9 * absErr);
  const wantRate = sgn * Math.min(maxRate, brakeRate, absErr * 6);
  // Reach the wanted rate as fast as the RCS allows.
  return clamp((wantRate - angVel) / maxStep, -1, 1);
}

function nearestLandable(sys, ship, t, cache) {
  let best = null;
  let bestD = Infinity;
  const ref = activeBodyAt(sys, ship.x, ship.y, t, cache);
  if (ref && (ref.landable || ref.dockable)) {
    return { body: ref, state: getBodyState(sys, ref, t, cache) };
  }
  for (const b of sys.nearBodies) {
    if (!(b.landable || b.dockable)) continue;
    const s = getBodyState(sys, b, t, cache);
    const d = Math.hypot(ship.x - s.pos.x, ship.y - s.pos.y) - b.radius;
    const reach = 140;
    if (d < reach && d < bestD) {
      bestD = d;
      best = { body: b, state: s };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Full fixed-step update
// ---------------------------------------------------------------------------

/**
 * Advance the ship by one fixed simulation step h at absolute time t.
 * Returns an array of event objects:
 *   {type:'landed'|'docked'|'rough'|'destroyed'|'liftoff'|'fuelout'|'hazard', ...}
 */
export function stepShip(ship, sys, t, h, input, events) {
  const stats = shipStats(ship);
  const cache = new Map();
  const ev = events || [];

  if (!ship.alive) return ev;

  if (ship.landed) {
    // Stay glued to the moving body.
    const body = sys.bodyById.get(ship.landedOn);
    const a = surfaceAnchor(ship, sys, body, t, ship.landAngle, cache);
    ship.x = a.x; ship.y = a.y; ship.vx = a.vx; ship.vy = a.vy;
    ship.angle = a.angle; ship.angVel = 0;
    ship.rcsCmd = 0; ship.engineFiring = false; ship.power = 0;
    ship.heatExposure = 0; ship.radExposure = 0; ship.hazardLabel = '';
    if (input.engine && ship.fuel > 0) {
      if (beginLiftoff(ship, sys, t)) {
        ev.push({ type: 'liftoff', bodyId: ship.departedFrom, docked: !!ship.docked });
      } else {
        ship.power = 0;
      }
    }
    if (ship.landed) return ev;
  }

  // ----- Rotation via RCS -----
  stepRotation(ship, sys, t, h, input, stats, cache);
  ship.rcsFiring = Math.abs(ship.rcsCmd);
  if (ship.rcsCmd > 0.08) ship.rcsL = Math.max(0, ship.rcsCmd); else ship.rcsL = 0;
  if (ship.rcsCmd < -0.08) ship.rcsR = Math.max(0, -ship.rcsCmd); else ship.rcsR = 0;

  // ----- Main engine -----
  const canBurn = input.engine && ship.fuel > 0;
  if (canBurn) {
    ship.power = Math.min(1, ship.power + h / stats.rampTime);
  } else {
    ship.power = 0;
  }
  const thrust = canBurn ? stats.mainAccel * ship.power : 0;
  ship.engineFiring = thrust > 1e-4;
  let flow = 0;
  if (ship.engineFiring) {
    flow = stats.fuelFlow * (0.25 + 0.75 * ship.power);
    ship.fuel = Math.max(0, ship.fuel - flow * h);
  }
  ship.fuelFlowNow = flow;

  // ----- Translational integration (RK4 with fixed thrust/attitude) -----
  const ca = Math.cos(ship.angle);
  const sa = Math.sin(ship.angle);
  const axT = ca * thrust;
  const ayT = sa * thrust;
  const x0 = ship.x, y0 = ship.y, vx0 = ship.vx, vy0 = ship.vy;

  // ----- Translational integration (RK4, same field sampler as prediction) -----
  const field = makeField(sys);
  const a1 = { x: 0, y: 0 }, a2 = { x: 0, y: 0 }, a3 = { x: 0, y: 0 }, a4 = { x: 0, y: 0 };
  field.sample(t);
  field.accel(x0, y0, a1);
  const k1vx = a1.x + axT, k1vy = a1.y + ayT;
  const k2x = x0 + vx0 * h * 0.5, k2y = y0 + vy0 * h * 0.5;
  const k2vx = vx0 + k1vx * h * 0.5, k2vy = vy0 + k1vy * h * 0.5;
  field.sample(t + h * 0.5);
  field.accel(k2x, k2y, a2);
  const k2ax = a2.x + axT, k2ay = a2.y + ayT;
  const k3x = x0 + k2vx * h * 0.5, k3y = y0 + k2vy * h * 0.5;
  const k3vx = vx0 + k2ax * h * 0.5, k3vy = vy0 + k2ay * h * 0.5;
  field.accel(k3x, k3y, a3);
  const k3ax = a3.x + axT, k3ay = a3.y + ayT;
  const k4x = x0 + k3vx * h, k4y = y0 + k3vy * h;
  const k4vx = vx0 + k3ax * h, k4vy = vy0 + k3ay * h;
  field.sample(t + h);
  field.accel(k4x, k4y, a4);
  const k4ax = a4.x + axT, k4ay = a4.y + ayT;
  const h6 = h / 6;
  ship.x = x0 + h6 * (vx0 + 2 * k2vx + 2 * k3vx + k4vx);
  ship.y = y0 + h6 * (vy0 + 2 * k2vy + 2 * k3vy + k4vy);
  ship.vx = vx0 + h6 * (k1vx + 2 * k2ax + 2 * k3ax + k4ax);
  ship.vy = vy0 + h6 * (k1vy + 2 * k2ay + 2 * k3ay + k4ay);

  const tn = t + h;
  // The field is now sampled at tn.
  const fpx = field.px, fpy = field.py, fpvx = field.pvx, fpvy = field.pvy;

  // ----- Surface contact -----
  let contact = null;
  const solids = sys.solidBodies;
  for (let bi = 0; bi < solids.length; bi++) {
    const b = solids[bi];
    const si = field.solidIdx[bi];
    const sx = fpx[si], sy = fpy[si];
    if (b.debris) {
      // Cheap pre-check for tiny debris.
      const reach = b.radius + 1.6;
      if (Math.abs(ship.x - sx) > reach || Math.abs(ship.y - sy) > reach) continue;
    }
    const dx = ship.x - sx;
    const dy = ship.y - sy;
    const d = Math.hypot(dx, dy);
    const minD = b.radius + SHIP_RADIUS;
    if (d < minD) {
      contact = { body: b, state: { pos: { x: sx, y: sy }, vel: { x: fpvx[si], y: fpvy[si] } }, dx, dy, d, minD };
      break;
    }
  }

  if (contact) {
    const { body, state, dx, dy, d, minD } = contact;
    const nx = d > 1e-6 ? dx / d : Math.cos(ship.angle);
    const ny = d > 1e-6 ? dy / d : Math.sin(ship.angle);
    const relVx = ship.vx - state.vel.x;
    const relVy = ship.vy - state.vel.y;
    const relSpeed = Math.hypot(relVx, relVy);
    const angErr = Math.abs(wrapAngle(ship.angle - Math.atan2(ny, nx)));

    const isDeparture = ship.liftoff && ship.departedFrom === body.id;
    // Gentle re-touch of the pad during takeoff: settle back, never crash.
    if (isDeparture && relSpeed < 0.5 && angErr < stats.safeAngle + 12 * DEG
      && (body.landable || body.dockable)) {
      const landAngle = Math.atan2(ny, nx);
      attachToBody(ship, sys, body, tn, landAngle, body.dockable);
      ev.push({ type: 'settled', bodyId: body.id });
      return ev;
    }

    const cls = classifyImpact(body, relSpeed, angErr, stats);
    if (cls.verdict === 'fatal') {
      ship.hull = 0;
      ship.alive = false;
      ev.push({
        type: 'destroyed', bodyId: body.id, speed: relSpeed, label: cls.label,
        reason: body.kind === 'star' || body.kind === 'blackhole' ? 'star' : body.debris ? 'debris' : 'impact',
      });
      return ev;
    }

    // Apply the hit.
    if (cls.damage > 0) {
      ship.hull = Math.max(0, ship.hull - cls.damage);
      ev.push({ type: 'damage', amount: cls.damage, bodyId: body.id, label: cls.label, detail: cls.detail });
      if (ship.hull <= 0) {
        ship.alive = false;
        ev.push({ type: 'destroyed', bodyId: body.id, speed: relSpeed, label: cls.label, reason: 'impact' });
        return ev;
      }
    }

    if (body.landable || body.dockable) {
      // Touchdown or docking: pin to the surface, nose outward.
      const landAngle = Math.atan2(ny, nx);
      const docked = !body.landable;
      attachToBody(ship, sys, body, tn, landAngle, docked);
      ev.push({
        type: docked ? 'docked' : 'landed', bodyId: body.id, speed: relSpeed,
        verdict: cls.verdict, damage: cls.damage, label: cls.label, detail: cls.detail,
        docked,
      });
      return ev;
    }

    // Debris and small solid objects: bounce off with a little restitution.
    ship.x = state.pos.x + nx * (minD + 0.02);
    ship.y = state.pos.y + ny * (minD + 0.02);
    const vn = relVx * nx + relVy * ny;
    if (vn < 0) {
      const j = -(1 + 0.18) * vn;
      ship.vx = state.vel.x + relVx + j * nx;
      ship.vy = state.vel.y + relVy + j * ny;
    }
    return ev;
  }

  // ----- Hazards -----
  ship.heatExposure = 0;
  ship.radExposure = 0;
  ship.hazardLabel = '';
  let dmgRate = 0;
  for (const dz of sys.danger) {
    const si = field.indexOf.get(dz.bodyId);
    const d = Math.hypot(ship.x - fpx[si], ship.y - fpy[si]);
    if (dz.type === 'heat') {
      if (d < dz.r1) {
        const edge = clamp((dz.r1 - d) / (dz.r1 * 0.18), 0.25, 1);
        ship.heatExposure = Math.max(ship.heatExposure, edge * (1 - d / Math.max(dz.r1, 1)) * 2 + 0.35);
        dmgRate += dz.rate * edge * stats.heatMul;
        ship.hazardLabel = 'HEAT';
      }
    } else if (dz.type === 'rad') {
      if (d < dz.r1 && d > dz.r0) {
        ship.radExposure = 1;
        dmgRate += dz.rate * stats.radMul;
        ship.hazardLabel = ship.hazardLabel ? 'HEAT + RAD' : 'RADIATION';
      }
    }
  }
  ship.heatExposure = clamp(ship.heatExposure, 0, 1);
  if (dmgRate > 0) {
    const dmg = dmgRate * h;
    ship.hazardAcc = (ship.hazardAcc || 0) + dmg;
    ship.hull = Math.max(0, ship.hull - dmg);
    if (ship.hazardAcc >= 1) {
      const whole = Math.floor(ship.hazardAcc);
      ship.hazardAcc -= whole;
      ev.push({ type: 'hazard', label: ship.hazardLabel, amount: whole });
    }
    if (ship.hull <= 0) {
      ship.hull = 0;
      ship.alive = false;
      ev.push({ type: 'destroyed', bodyId: null, speed: 0, label: 'HULL BREACH', reason: ship.hazardLabel.toLowerCase() });
    }
  }
  return ev;
}

/**
 * Debug/test helper: lift a landed ship and run a vertical takeoff with the
 * main engine held, returning the closest surface clearance and events.
 */
export function simulateTakeoff(ship, sys, t0, opts = {}) {
  const h = opts.h ?? 0.05;
  const body = sys.bodyById.get(ship.landedOn);
  const stats = shipStats(ship);
  const events = [];
  let minClear = Infinity;
  let t = t0;
  let shipCopy = { ...ship, upgrades: { ...ship.upgrades } };
  const input = { engine: true, stabilizer: true };
  for (let i = 0; i < (opts.steps ?? 240); i++) {
    stepShip(shipCopy, sys, t, h, input, events);
    t += h;
    const bs = getBodyState(sys, body, t, new Map());
    const d = Math.hypot(shipCopy.x - bs.pos.x, shipCopy.y - bs.pos.y) - body.radius - SHIP_RADIUS;
    minClear = Math.min(minClear, d);
    if (events.some((e) => e.type === 'destroyed')) break;
  }
  return { ship: shipCopy, minClear, events, endT: t, stats };
}

export { localReference, getBodyState, activeBodyAt };
