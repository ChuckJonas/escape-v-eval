/**
 * Escape-V — Exact Multi-Body Gravity, Smooth Tidal-Stabilized Wells,
 * Analytic Body Kinematics, RK4 Ship Integration, Takeoff/Landing/Collision,
 * Flight Controls, and Bit-Aligned Trajectory Prediction Engine.
 */

import { SIM_DT, SHIP, UPGRADE_CATALOG } from './config.js';

export function wrapAngle(a) {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}

export function angleDiff(from, to) {
  return wrapAngle(to - from);
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Exact analytic position, velocity, and acceleration of a celestial body at simTime `t`.
 * Supports arbitrary parent hierarchies (e.g. moon -> planet -> barycenter, or binary stars).
 */
export function getBodyStateAt(system, body, t) {
  let x = 0;
  let y = 0;
  let vx = 0;
  let vy = 0;
  let ax = 0;
  let ay = 0;

  let cur = body;
  while (cur) {
    if (cur.orbitRadius > 0) {
      const ang = cur.phase0 + cur.omega * t;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const r = cur.orbitRadius;
      const w = cur.omega;
      const w2 = w * w;
      x += r * c;
      y += r * s;
      vx += -r * w * s;
      vy += r * w * c;
      ax += -r * w2 * c;
      ay += -r * w2 * s;
    }
    cur = cur.parentId ? system.bodyById.get(cur.parentId) : null;
  }
  return { x, y, vx, vy, ax, ay };
}

export function ensureSystemCaches(system) {
  if (system._bodyIndexMap) return;
  const n = system.bodies.length;
  const map = new Map();
  const parentIdx = new Int32Array(n);
  const orbitR = new Float64Array(n);
  const omega = new Float64Array(n);
  const phase0 = new Float64Array(n);
  const muArr = new Float64Array(n);
  const radiusArr = new Float64Array(n);
  const soiArr = new Float64Array(n);
  const isStabilizable = new Uint8Array(n);
  const isChildOf = new Uint8Array(n * n); // [parent * n + child] = 1 if child descends from parent

  for (let i = 0; i < n; i++) {
    map.set(system.bodies[i].id, i);
  }
  for (let i = 0; i < n; i++) {
    const b = system.bodies[i];
    parentIdx[i] = b.parentId ? map.get(b.parentId) : -1;
    orbitR[i] = b.orbitRadius;
    omega[i] = b.omega;
    phase0[i] = b.phase0;
    muArr[i] = b.mu;
    radiusArr[i] = b.radius;
    soiArr[i] = b.soiRadius;
    // Planets and moons get smooth inner-well tidal stabilization so close orbits stay rock-solid
    isStabilizable[i] = b.kind === 'planet' || b.kind === 'moon' ? 1 : 0;
  }
  // Fill descendant table
  for (let i = 0; i < n; i++) {
    let p = parentIdx[i];
    while (p !== -1) {
      isChildOf[p * n + i] = 1;
      p = parentIdx[p];
    }
  }

  system._bodyIndexMap = map;
  system._n = n;
  system._parentIdx = parentIdx;
  system._orbitR = orbitR;
  system._omega = omega;
  system._phase0 = phase0;
  system._mu = muArr;
  system._radius = radiusArr;
  system._soi = soiArr;
  system._isStab = isStabilizable;
  system._isChildOf = isChildOf;

  system._bx0 = new Float64Array(n);
  system._by0 = new Float64Array(n);
  system._bax0 = new Float64Array(n);
  system._bay0 = new Float64Array(n);

  system._bxm = new Float64Array(n);
  system._bym = new Float64Array(n);
  system._baxm = new Float64Array(n);
  system._baym = new Float64Array(n);

  system._bx1 = new Float64Array(n);
  system._by1 = new Float64Array(n);
  system._bax1 = new Float64Array(n);
  system._bay1 = new Float64Array(n);
  system._gxPer = new Float64Array(n);
  system._gyPer = new Float64Array(n);
}

/**
 * Fast body positions + orbital accelerations evaluator (zero allocations).
 */
export function writeBodyKinematicsAt(system, t, outX, outY, outAx, outAy) {
  const n = system._n;
  const pIdx = system._parentIdx;
  const orbitR = system._orbitR;
  const omega = system._omega;
  const phase0 = system._phase0;

  for (let i = 0; i < n; i++) {
    const p = pIdx[i];
    let x = p >= 0 ? outX[p] : 0;
    let y = p >= 0 ? outY[p] : 0;
    let ax = p >= 0 ? outAx[p] : 0;
    let ay = p >= 0 ? outAy[p] : 0;

    const r = orbitR[i];
    if (r > 0) {
      const w = omega[i];
      const ang = phase0[i] + w * t;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const rc = r * c;
      const rs = r * s;
      const w2 = w * w;
      x += rc;
      y += rs;
      ax -= rc * w2;
      ay -= rs * w2;
    }
    outX[i] = x;
    outY[i] = y;
    outAx[i] = ax;
    outAy[i] = ay;
  }
}

/**
 * Computes simultaneous multi-body Newtonian gravitational acceleration at (x, y).
 *
 * Uses a C1-smooth top-down hierarchical equivalence blend (parents -> children):
 *  - Outside every planet/moon SOI: 100% pure simultaneous N-body Newtonian gravity
 *    (stars, binary star pairs, planets, moons).
 *  - Inside any planet or moon SOI (d < soiRadius): smoothly blends external tidal shear
 *    from raw N-body (w=1 at boundary) to the local body's exact orbital acceleration
 *    (w=0 inside 0.68 * soiRadius) using C1 smoothstep.
 *
 * Every SOI boundary is strictly C1 continuous (zero jumps), hyperbolic gravity slingshots
 * work with full heliocentric delta-v transfer, AND every moving planet and moon supports
 * drift-free stable closed orbits!
 */
export function computeGravityFast(system, bx, by, bax, bay, x, y, out) {
  const n = system._n;
  const muArr = system._mu;
  const radArr = system._radius;
  const soiArr = system._soi;
  const isStab = system._isStab;
  const gxPer = system._gxPer;
  const gyPer = system._gyPer;

  let gx = 0;
  let gy = 0;

  // 1. Compute raw simultaneous Newtonian gravity from every body
  for (let i = 0; i < n; i++) {
    const mu = muArr[i];
    if (mu <= 0) {
      gxPer[i] = 0;
      gyPer[i] = 0;
      continue;
    }
    const dx = bx[i] - x;
    const dy = by[i] - y;
    const r2 = dx * dx + dy * dy;
    const minR = radArr[i] * 0.35;
    const effR2 = r2 > minR * minR ? r2 : minR * minR;
    const invR = 1 / Math.sqrt(effR2);
    const f = (mu * invR) / effR2;
    const ax = dx * f;
    const ay = dy * f;
    gxPer[i] = ax;
    gyPer[i] = ay;
    gx += ax;
    gy += ay;
  }

  // 2. Smooth top-down nested equivalence blend (bodies are topologically sorted: parents before children)
  for (let i = 0; i < n; i++) {
    if (!isStab[i]) continue;
    const soi = soiArr[i];
    const dx = x - bx[i];
    const dy = y - by[i];
    const d2 = dx * dx + dy * dy;
    if (d2 < soi * soi) {
      const d = Math.sqrt(d2);
      const w = smoothstep(soi * 0.68, soi, d);
      if (w < 1) {
        const invW = 1 - w;
        const selfX = gxPer[i];
        const selfY = gyPer[i];
        gx = selfX + bax[i] * invW + (gx - selfX) * w;
        gy = selfY + bay[i] * invW + (gy - selfY) * w;
      }
    }
  }

  out.x = gx;
  out.y = gy;
}

/**
 * Updates live cached state (x, y, vx, vy, ax, ay) on every body, booster, debris, and derelict.
 */
export function updateSystemKinematics(system, t) {
  ensureSystemCaches(system);
  for (let i = 0; i < system.bodies.length; i++) {
    const b = system.bodies[i];
    const st = getBodyStateAt(system, b, t);
    b.x = st.x;
    b.y = st.y;
    b.vx = st.vx;
    b.vy = st.vy;
    b.ax = st.ax;
    b.ay = st.ay;
  }
  for (const booster of system.boosters) {
    const ang = booster.phase0 + booster.omega * t;
    booster.x = booster.orbitRadius * Math.cos(ang);
    booster.y = booster.orbitRadius * Math.sin(ang);
    booster.vx = -booster.orbitRadius * booster.omega * Math.sin(ang);
    booster.vy = booster.orbitRadius * booster.omega * Math.cos(ang);
    const spd = Math.hypot(booster.vx, booster.vy) || 1;
    booster.dirX = booster.vx / spd;
    booster.dirY = booster.vy / spd;
  }
  for (const rock of system.debris) {
    const ang = rock.phase0 + rock.omega * t;
    rock.x = rock.orbitRadius * Math.cos(ang);
    rock.y = rock.orbitRadius * Math.sin(ang);
    rock.vx = -rock.orbitRadius * rock.omega * Math.sin(ang);
    rock.vy = rock.orbitRadius * rock.omega * Math.cos(ang);
    rock.rot = rock.spin * t;
  }
  for (const pod of system.derelicts) {
    const ang = pod.phase0 + pod.omega * t;
    pod.x = pod.orbitRadius * Math.cos(ang);
    pod.y = pod.orbitRadius * Math.sin(ang);
    pod.vx = -pod.orbitRadius * pod.omega * Math.sin(ang);
    pod.vy = pod.orbitRadius * pod.omega * Math.cos(ang);
  }
}

/**
 * Computes effective ship capabilities from installed upgrades.
 */
export function computeShipSpecs(installedUpgradeIds) {
  const owned = new Set(installedUpgradeIds);
  let thrustMult = 1;
  let fuelMult = 1;
  let burnMult = 1;
  let rcsMult = 1;
  let hullBonus = 0;
  let safeSpeedMult = 1;
  let fatalSpeedMult = 1;
  let safeTiltBonus = 0;
  let hazardResist = 0;
  let solarScoop = 0;
  let longPredict = false;
  let landingAssist = false;

  for (const u of UPGRADE_CATALOG) {
    if (!owned.has(u.id)) continue;
    const e = u.effect;
    if (e.thrustMult) thrustMult = Math.max(thrustMult, e.thrustMult);
    if (e.fuelMult) fuelMult = Math.max(fuelMult, e.fuelMult);
    if (e.burnMult) burnMult = Math.min(burnMult, e.burnMult);
    if (e.rcsMult) rcsMult = Math.max(rcsMult, e.rcsMult);
    if (e.hullBonus) hullBonus += e.hullBonus;
    if (e.safeSpeedMult) safeSpeedMult = Math.max(safeSpeedMult, e.safeSpeedMult);
    if (e.fatalSpeedMult) fatalSpeedMult = Math.max(fatalSpeedMult, e.fatalSpeedMult);
    if (e.safeTiltBonus) safeTiltBonus += e.safeTiltBonus;
    if (e.hazardResist) hazardResist = Math.max(hazardResist, e.hazardResist);
    if (e.solarScoop) solarScoop += e.solarScoop;
    if (e.longPredict) longPredict = true;
    if (e.landingAssist) landingAssist = true;
  }

  return {
    maxThrust: SHIP.BASE_MAX_THRUST * thrustMult,
    maxFuel: Math.round(SHIP.BASE_MAX_FUEL * fuelMult),
    fuelBurnRate: SHIP.BASE_FUEL_BURN_RATE * burnMult,
    rcsAccel: SHIP.BASE_RCS_ACCEL * rcsMult,
    maxHull: SHIP.BASE_MAX_HULL + hullBonus,
    safeLandSpeed: SHIP.BASE_SAFE_LAND_SPEED * safeSpeedMult,
    fatalLandSpeed: SHIP.BASE_FATAL_LAND_SPEED * fatalSpeedMult,
    safeTilt: SHIP.BASE_SAFE_TILT + safeTiltBonus,
    fatalTilt: SHIP.BASE_FATAL_TILT,
    hazardResist,
    solarScoop,
    predictSeconds: longPredict ? SHIP.PREDICT_SECONDS_SCANNER : SHIP.PREDICT_SECONDS_BASE,
    landingAssist,
  };
}

/**
 * Determines the dominant local gravitational body for Secondary Guidance
 * and the active velocity reference frame (with hysteresis to prevent flicker).
 */
export function evaluateDominantBody(system, shipX, shipY, prevDominantId) {
  let nearestBody = system.bodies[0];
  let nearestAlt = Infinity;

  for (const b of system.bodies) {
    const d = Math.hypot(shipX - b.x, shipY - b.y);
    const alt = d - b.radius;
    if (alt < nearestAlt) {
      nearestAlt = alt;
      nearestBody = b;
    }
  }

  let dominant = null;
  let bestScore = -Infinity;

  for (const b of system.bodies) {
    if (b.kind === 'star') continue;
    const d = Math.hypot(shipX - b.x, shipY - b.y);
    const threshold = b.id === prevDominantId ? b.soiRadius * 1.1 : b.soiRadius;
    if (d <= threshold) {
      const gravPull = b.mu / Math.max(d * d, b.radius * b.radius);
      const childBonus = b.kind === 'moon' || b.kind === 'station' || b.kind === 'gate' ? 1000 : 1;
      const score = gravPull * childBonus + (b.id === prevDominantId ? 0.5 : 0);
      if (score > bestScore) {
        bestScore = score;
        dominant = b;
      }
    }
  }

  let strongestGravBody = system.stars[0];
  let maxPull = -1;
  for (const b of system.bodies) {
    const d = Math.hypot(shipX - b.x, shipY - b.y);
    const pull = b.mu / Math.max(d * d, b.radius * b.radius);
    if (pull > maxPull) {
      maxPull = pull;
      strongestGravBody = b;
    }
  }

  return {
    nearestBody,
    nearestAlt,
    dominantBody: dominant,
    strongestGravBody,
  };
}

/**
 * Creates a fresh ship state safely landed on the starting body.
 */
export function createShipOnBody(system, body, surfaceAngle = -Math.PI / 2, specs = null) {
  const s = specs || computeShipSpecs([]);
  const nx = Math.cos(surfaceAngle);
  const ny = Math.sin(surfaceAngle);
  const dist = body.radius + SHIP.FOOT_OFFSET;
  return {
    x: body.x + nx * dist,
    y: body.y + ny * dist,
    prevX: body.x + nx * dist,
    prevY: body.y + ny * dist,
    vx: body.vx,
    vy: body.vy,
    angle: surfaceAngle,
    prevAngle: surfaceAngle,
    angVel: 0,
    throttle: 0,
    rcsCmd: 0,
    stabilizerOn: true,
    turnReleaseTimer: 99,
    autoBrakeOn: false,
    autoBrakeActive: false,
    fuel: s.maxFuel,
    hull: s.maxHull,
    heat: 0,
    radiation: 0,
    landed: true,
    landedBodyId: body.id,
    landedAngle: surfaceAngle,
    liftoffBodyId: null,
    liftoffGrace: 0,
    alive: true,
    deathCause: null,
    dominantBodyId: body.id,
    boosterCooldowns: {},
    scoopRate: 0,
  };
}

const _gTmp = { x: 0, y: 0 };

/**
 * Single exact RK4 step with precomputed start kinematics (`bx0, by0, bax0, bay0`),
 * writing end kinematics into (`bx1, by1, bax1, bay1`) so chained loops reuse them cleanly!
 */
export function rk4StepWithBuffers(
  system,
  state,
  t,
  dt,
  thrustAx,
  thrustAy,
  bx0, by0, bax0, bay0,
  bxm, bym, baxm, baym,
  bx1, by1, bax1, bay1
) {
  writeBodyKinematicsAt(system, t + dt * 0.5, bxm, bym, baxm, baym);
  writeBodyKinematicsAt(system, t + dt, bx1, by1, bax1, bay1);

  const g = _gTmp;

  // k1
  computeGravityFast(system, bx0, by0, bax0, bay0, state.x, state.y, g);
  const k1x = state.vx;
  const k1y = state.vy;
  const k1vx = g.x + thrustAx;
  const k1vy = g.y + thrustAy;

  // k2
  computeGravityFast(system, bxm, bym, baxm, baym, state.x + k1x * dt * 0.5, state.y + k1y * dt * 0.5, g);
  const k2x = state.vx + k1vx * dt * 0.5;
  const k2y = state.vy + k1vy * dt * 0.5;
  const k2vx = g.x + thrustAx;
  const k2vy = g.y + thrustAy;

  // k3
  computeGravityFast(system, bxm, bym, baxm, baym, state.x + k2x * dt * 0.5, state.y + k2y * dt * 0.5, g);
  const k3x = state.vx + k2vx * dt * 0.5;
  const k3y = state.vy + k2vy * dt * 0.5;
  const k3vx = g.x + thrustAx;
  const k3vy = g.y + thrustAy;

  // k4
  computeGravityFast(system, bx1, by1, bax1, bay1, state.x + k3x * dt, state.y + k3y * dt, g);
  const k4x = state.vx + k3vx * dt;
  const k4y = state.vy + k3vy * dt;
  const k4vx = g.x + thrustAx;
  const k4vy = g.y + thrustAy;

  state.x += (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
  state.y += (dt / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
  state.vx += (dt / 6) * (k1vx + 2 * k2vx + 2 * k3vx + k4vx);
  state.vy += (dt / 6) * (k1vy + 2 * k2vy + 2 * k3vy + k4vy);
}

export function rk4StepPositionVelocity(system, state, t, dt, thrustAx, thrustAy) {
  ensureSystemCaches(system);
  writeBodyKinematicsAt(system, t, system._bx0, system._by0, system._bax0, system._bay0);
  rk4StepWithBuffers(
    system, state, t, dt, thrustAx, thrustAy,
    system._bx0, system._by0, system._bax0, system._bay0,
    system._bxm, system._bym, system._baxm, system._baym,
    system._bx1, system._by1, system._bax1, system._bay1
  );
}

function computeDesiredRcsForTargetAngle(currentAngle, currentAngVel, targetAngle, rcsAccel, dt) {
  const err = angleDiff(currentAngle, targetAngle);
  const absErr = Math.abs(err);
  if (absErr < 0.008 && Math.abs(currentAngVel) < rcsAccel * dt * 1.1) {
    const stopCmd = -currentAngVel / (rcsAccel * dt);
    return Math.max(-1, Math.min(1, stopCmd));
  }
  const maxDesiredRate = Math.min(4.8, Math.sqrt(2 * 0.82 * rcsAccel * absErr));
  const desiredVel = Math.sign(err) * maxDesiredRate;
  const velErr = desiredVel - currentAngVel;
  const cmd = velErr / (rcsAccel * dt * 2.2);
  return Math.max(-1, Math.min(1, cmd));
}

/**
 * Advances the ship and world by ONE fixed tick (`SIM_DT`).
 */
export function stepSimulationTick(system, ship, specs, controls, simTick) {
  const events = [];
  const t0 = simTick * SIM_DT;
  const t1 = (simTick + 1) * SIM_DT;

  ship.prevX = ship.x;
  ship.prevY = ship.y;
  ship.prevAngle = ship.angle;

  updateSystemKinematics(system, t0);

  if (!ship.alive) {
    updateSystemKinematics(system, t1);
    return events;
  }

  const nav = evaluateDominantBody(system, ship.x, ship.y, ship.dominantBodyId);
  ship.dominantBodyId = nav.dominantBody ? nav.dominantBody.id : null;

  const refBody = nav.dominantBody;
  const relVx = refBody ? ship.vx - refBody.vx : ship.vx;
  const relVy = refBody ? ship.vy - refBody.vy : ship.vy;
  const relSpeed = Math.hypot(relVx, relVy);

  for (const id of Object.keys(ship.boosterCooldowns)) {
    ship.boosterCooldowns[id] -= SIM_DT;
    if (ship.boosterCooldowns[id] <= 0) delete ship.boosterCooldowns[id];
  }

  // --- LANDED STATE & TAKEOFF ---
  if (ship.landed) {
    const body = system.bodyById.get(ship.landedBodyId);
    if (!body) {
      ship.landed = false;
    } else {
      const nx = Math.cos(ship.landedAngle);
      const ny = Math.sin(ship.landedAngle);
      ship.angle = ship.landedAngle;
      ship.angVel = 0;
      ship.rcsCmd = 0;
      ship.autoBrakeActive = false;
      ship.heat = Math.max(0, ship.heat - SHIP.HEAT_COOL_RATE * SIM_DT);
      ship.radiation = Math.max(0, ship.radiation - SHIP.RAD_DECAY_RATE * SIM_DT);
      ship.scoopRate = 0;

      if (controls.thrust && ship.fuel > 0) {
        if (ship.throttle < SHIP.THROTTLE_IGNITION) {
          ship.throttle = SHIP.THROTTLE_IGNITION;
        } else {
          ship.throttle = Math.min(1, ship.throttle + (1 - SHIP.THROTTLE_IGNITION) * (SIM_DT / SHIP.THROTTLE_SPOOL_TIME));
        }
        ship.fuel = Math.max(0, ship.fuel - specs.fuelBurnRate * ship.throttle * SIM_DT);
      } else {
        ship.throttle = 0;
      }

      let liftedOff = false;
      if (ship.throttle > 0 && ship.fuel >= 0) {
        writeBodyKinematicsAt(system, t0, system._bx0, system._by0, system._bax0, system._bay0);
        const gPad = { x: 0, y: 0 };
        computeGravityFast(system, system._bx0, system._by0, system._bax0, system._bay0, ship.x, ship.y, gPad);
        const thrustMag = specs.maxThrust * ship.throttle;
        const netAx = gPad.x + nx * thrustMag - body.ax;
        const netAy = gPad.y + ny * thrustMag - body.ay;
        const netOutwardAcc = netAx * nx + netAy * ny;

        if (netOutwardAcc > 1.0) {
          ship.landed = false;
          ship.liftoffBodyId = body.id;
          ship.liftoffGrace = SHIP.LIFTOFF_GRACE_TIME;
          ship.vx = body.vx;
          ship.vy = body.vy;
          ship.x = body.x + nx * (body.radius + SHIP.FOOT_OFFSET + 0.15);
          ship.y = body.y + ny * (body.radius + SHIP.FOOT_OFFSET + 0.15);

          rk4StepPositionVelocity(system, ship, t0, SIM_DT, nx * thrustMag, ny * thrustMag);
          liftedOff = true;
          events.push({ type: 'liftoff', bodyId: body.id, bodyName: body.name });
        }
      }

      updateSystemKinematics(system, t1);
      if (!liftedOff) {
        const dist = body.radius + SHIP.FOOT_OFFSET;
        ship.x = body.x + nx * dist;
        ship.y = body.y + ny * dist;
        ship.vx = body.vx;
        ship.vy = body.vy;
      }
      return events;
    }
  }

  // --- FLYING STATE ---
  if (ship.liftoffGrace > 0) {
    ship.liftoffGrace = Math.max(0, ship.liftoffGrace - SIM_DT);
    if (ship.liftoffGrace === 0) ship.liftoffBodyId = null;
  }

  // 1. Optional purchased Landing Director flight aid (real RCS + real engine!)
  let assistRcsCmd = null;
  let assistThrottle = false;
  ship.autoBrakeActive = false;

  if (specs.landingAssist && ship.autoBrakeOn && nav.dominantBody && nav.dominantBody.landable) {
    const b = nav.dominantBody;
    const dx = ship.x - b.x;
    const dy = ship.y - b.y;
    const dist = Math.hypot(dx, dy) || 1;
    const alt = dist - b.radius - SHIP.FOOT_OFFSET;
    const nx = dx / dist;
    const ny = dy / dist;
    const vRad = relVx * nx + relVy * ny;

    const manualOverride = controls.left || controls.right || controls.prograde || controls.retrograde || controls.thrust;
    if (!manualOverride && alt < Math.max(180, b.radius * 2.2) && vRad < -4 && ship.fuel > 0) {
      const localG = b.mu / Math.max(dist * dist, b.radius * b.radius);
      const netBrakeAcc = Math.max(25, specs.maxThrust * 0.85 - localG);
      const targetSafeV = Math.min(specs.safeLandSpeed * 0.45, 11);
      const excessSpeed = Math.max(0, relSpeed - targetSafeV);
      const brakeDist = (excessSpeed * excessSpeed) / (2 * netBrakeAcc) + relSpeed * 0.65;

      if (alt <= brakeDist * 1.45 || alt < 55) {
        ship.autoBrakeActive = true;
        const upAngle = Math.atan2(ny, nx);
        const retroAngle = relSpeed > 3 ? Math.atan2(-relVy, -relVx) : upAngle;
        const desiredAngle = relSpeed < 10 && alt < 40 ? upAngle : retroAngle;
        assistRcsCmd = computeDesiredRcsForTargetAngle(ship.angle, ship.angVel, desiredAngle, specs.rcsAccel, SIM_DT);
        const alignErr = Math.abs(angleDiff(ship.angle, desiredAngle));
        if (alignErr < 0.35 && (relSpeed > targetSafeV || (alt < 45 && vRad < -8))) {
          assistThrottle = true;
        }
      }
    }
  }

  // 2. Angular Control (RCS)
  let rcsCmd = 0;
  const manualTurn = (controls.right ? 1 : 0) - (controls.left ? 1 : 0);

  if (manualTurn !== 0) {
    rcsCmd = manualTurn;
    ship.turnReleaseTimer = 0;
  } else if (controls.prograde || controls.retrograde) {
    ship.turnReleaseTimer = 0;
    let targetAngle = ship.angle;
    if (relSpeed > 1.2) {
      const proAngle = Math.atan2(relVy, relVx);
      targetAngle = controls.prograde ? proAngle : wrapAngle(proAngle + Math.PI);
    } else if (refBody) {
      const upAngle = Math.atan2(ship.y - refBody.y, ship.x - refBody.x);
      targetAngle = controls.prograde ? upAngle : wrapAngle(upAngle + Math.PI);
    }
    rcsCmd = computeDesiredRcsForTargetAngle(ship.angle, ship.angVel, targetAngle, specs.rcsAccel, SIM_DT);
  } else if (assistRcsCmd !== null) {
    rcsCmd = assistRcsCmd;
    ship.turnReleaseTimer = 0;
  } else {
    ship.turnReleaseTimer += SIM_DT;
    if (ship.stabilizerOn && ship.turnReleaseTimer >= SHIP.STABILIZER_DELAY && Math.abs(ship.angVel) > 0.0001) {
      const stopCmd = -ship.angVel / (specs.rcsAccel * SIM_DT);
      rcsCmd = Math.max(-1, Math.min(1, stopCmd));
    }
  }

  ship.rcsCmd = rcsCmd;
  ship.angVel += rcsCmd * specs.rcsAccel * SIM_DT;
  if (Math.abs(ship.angVel) > SHIP.BASE_MAX_ANG_VEL) {
    ship.angVel = Math.sign(ship.angVel) * SHIP.BASE_MAX_ANG_VEL;
  }
  if (ship.stabilizerOn && manualTurn === 0 && !controls.prograde && !controls.retrograde && Math.abs(ship.angVel) < 0.015) {
    ship.angVel = 0;
    ship.rcsCmd = 0;
  }
  ship.angle = wrapAngle(ship.angle + ship.angVel * SIM_DT);

  // 3. Main Engine Throttle & Fuel
  const firingEngine = (controls.thrust || assistThrottle) && ship.fuel > 0;
  if (firingEngine) {
    if (ship.throttle < SHIP.THROTTLE_IGNITION) {
      ship.throttle = SHIP.THROTTLE_IGNITION;
    } else {
      ship.throttle = Math.min(1, ship.throttle + (1 - SHIP.THROTTLE_IGNITION) * (SIM_DT / SHIP.THROTTLE_SPOOL_TIME));
    }
    ship.fuel = Math.max(0, ship.fuel - specs.fuelBurnRate * ship.throttle * SIM_DT);
  } else {
    ship.throttle = 0;
  }

  const thrustMag = ship.throttle > 0 ? specs.maxThrust * ship.throttle : 0;
  const thrustAx = Math.cos(ship.angle) * thrustMag;
  const thrustAy = Math.sin(ship.angle) * thrustMag;

  // 4. Integrate Position & Velocity with exact multi-body RK4
  rk4StepPositionVelocity(system, ship, t0, SIM_DT, thrustAx, thrustAy);

  // Advance bodies to t1
  updateSystemKinematics(system, t1);

  // 5. Solar Scoop Passive Fuel Harvesting
  ship.scoopRate = 0;
  if (specs.solarScoop > 0 && ship.fuel < specs.maxFuel) {
    let bestScoop = 0;
    for (const star of system.stars) {
      const d = Math.hypot(ship.x - star.x, ship.y - star.y);
      if (d < 1600) {
        const rate = specs.solarScoop * 4.5 * Math.pow(520 / Math.max(d, star.radius + 120), 1.6);
        bestScoop = Math.max(bestScoop, Math.min(6.5, rate));
      }
    }
    if (bestScoop > 0.12) {
      ship.scoopRate = bestScoop;
      ship.fuel = Math.min(specs.maxFuel, ship.fuel + bestScoop * SIM_DT);
    }
  }

  // 6. Slipstream Accelerator Rings
  for (const booster of system.boosters) {
    if (ship.boosterCooldowns[booster.id]) continue;
    const d = Math.hypot(ship.x - booster.x, ship.y - booster.y);
    if (d <= booster.radius + SHIP.RADIUS) {
      ship.vx += booster.dirX * booster.boostDeltaV;
      ship.vy += booster.dirY * booster.boostDeltaV;
      ship.fuel = Math.min(specs.maxFuel, ship.fuel + booster.fuelGrant);
      ship.boosterCooldowns[booster.id] = 3.0;
      events.push({ type: 'booster', boosterId: booster.id, name: booster.name, deltaV: booster.boostDeltaV });
    }
  }

  // 7. Environmental Hazards: Star Heat, Radiation Belts, Pulsar Beams
  let heatIn = 0;
  for (const star of system.stars) {
    const d = Math.hypot(ship.x - star.x, ship.y - star.y);
    if (d < star.heatRadius) {
      const factor = 1 - Math.max(0, (d - star.radius) / (star.heatRadius - star.radius));
      heatIn += star.heatIntensity * factor * factor * (1 - specs.hazardResist);
    }
  }
  if (heatIn > 0) {
    ship.heat = Math.min(120, ship.heat + heatIn * SIM_DT);
    if (ship.heat >= 100) {
      const dmg = (14 + (ship.heat - 100) * 0.8) * SIM_DT;
      ship.hull = Math.max(0, ship.hull - dmg);
      if (ship.hull <= 0) {
        ship.alive = false;
        ship.deathCause = 'Thermal hull breach inside stellar corona';
        events.push({ type: 'death', cause: ship.deathCause, x: ship.x, y: ship.y });
        return events;
      }
    }
  } else {
    ship.heat = Math.max(0, ship.heat - SHIP.HEAT_COOL_RATE * SIM_DT);
  }

  let radIn = 0;
  for (const b of system.bodies) {
    if (b.radRadius > 0) {
      const d = Math.hypot(ship.x - b.x, ship.y - b.y);
      if (d < b.radRadius) {
        const f = 1 - Math.max(0, (d - b.radius) / (b.radRadius - b.radius));
        radIn += b.radIntensity * f * (1 - specs.hazardResist);
      }
    }
  }
  if (system.pulsarBeams) {
    const pb = system.pulsarBeams;
    const star = system.stars[0];
    const dx = ship.x - star.x;
    const dy = ship.y - star.y;
    const d = Math.hypot(dx, dy);
    if (d < pb.maxRange && d > star.radius) {
      const shipAng = Math.atan2(dy, dx);
      const beamAng = pb.phase0 + pb.omega * t1;
      const err1 = Math.abs(angleDiff(shipAng, beamAng));
      const err2 = Math.abs(angleDiff(shipAng, beamAng + Math.PI));
      if (Math.min(err1, err2) < pb.halfWidth) {
        radIn += pb.intensity * (1 - specs.hazardResist);
      }
    }
  }
  if (radIn > 0) {
    ship.radiation = Math.min(120, ship.radiation + radIn * SIM_DT);
    if (ship.radiation >= 100) {
      const dmg = 16 * SIM_DT;
      ship.hull = Math.max(0, ship.hull - dmg);
      if (ship.hull <= 0) {
        ship.alive = false;
        ship.deathCause = 'Lethal radiation exposure';
        events.push({ type: 'death', cause: ship.deathCause, x: ship.x, y: ship.y });
        return events;
      }
    }
  } else {
    ship.radiation = Math.max(0, ship.radiation - SHIP.RAD_DECAY_RATE * SIM_DT);
  }

  // 8. Asteroid Debris Collisions
  for (const rock of system.debris) {
    const dx = ship.x - rock.x;
    const dy = ship.y - rock.y;
    const d = Math.hypot(dx, dy);
    const minDist = rock.radius + SHIP.RADIUS;
    if (d < minDist && d > 0.001) {
      const nx = dx / d;
      const ny = dy / d;
      const rvx = ship.vx - rock.vx;
      const rvy = ship.vy - rock.vy;
      const vNorm = rvx * nx + rvy * ny;
      ship.x = rock.x + nx * (minDist + 1);
      ship.y = rock.y + ny * (minDist + 1);
      if (vNorm < 0) {
        const impactSpd = -vNorm;
        ship.vx -= 1.45 * vNorm * nx;
        ship.vy -= 1.45 * vNorm * ny;
        ship.angVel += (Math.random() - 0.5) * 2.5;
        const dmg = Math.max(5, impactSpd * 0.45);
        ship.hull = Math.max(0, ship.hull - dmg);
        events.push({ type: 'debris_hit', damage: dmg, speed: impactSpd, x: ship.x, y: ship.y });
        if (ship.hull <= 0) {
          ship.alive = false;
          ship.deathCause = 'Shattered by orbital asteroid debris';
          events.push({ type: 'death', cause: ship.deathCause, x: ship.x, y: ship.y });
          return events;
        }
      }
    }
  }

  // 9. Celestial Body Landing & Collision Detection
  for (const b of system.bodies) {
    const dx = ship.x - b.x;
    const dy = ship.y - b.y;
    const dist = Math.hypot(dx, dy);
    const contactR = b.radius + SHIP.FOOT_OFFSET;
    if (dist > contactR) continue;

    const nx = dist > 0.001 ? dx / dist : 0;
    const ny = dist > 0.001 ? dy / dist : -1;
    const rvx = ship.vx - b.vx;
    const rvy = ship.vy - b.vy;
    const vRad = rvx * nx + rvy * ny;

    if (ship.liftoffBodyId === b.id && ship.liftoffGrace > 0 && vRad >= -1.5) {
      ship.x = b.x + nx * (contactR + 0.15);
      ship.y = b.y + ny * (contactR + 0.15);
      continue;
    }

    if (b.fatal || !b.landable) {
      ship.alive = false;
      ship.hull = 0;
      ship.deathCause = b.kind === 'star'
        ? (b.starType === 'black_hole' ? `Crossed ${b.name} event horizon` : `Incinerated by ${b.name}`)
        : `Crushed inside ${b.name}'s atmosphere`;
      events.push({ type: 'death', cause: ship.deathCause, bodyName: b.name, x: ship.x, y: ship.y });
      return events;
    }

    if (vRad >= 0.5) {
      ship.x = b.x + nx * (contactR + 0.1);
      ship.y = b.y + ny * (contactR + 0.1);
      continue;
    }

    const impactSpeed = Math.hypot(rvx, rvy);
    const surfaceAngle = Math.atan2(ny, nx);
    const tiltError = Math.abs(angleDiff(ship.angle, surfaceAngle));
    const isDock = b.kind === 'station' || b.kind === 'gate';
    const safeSpeed = specs.safeLandSpeed + (isDock ? SHIP.DOCK_EXTRA_SPEED : 0);
    const fatalSpeed = specs.fatalLandSpeed + (isDock ? 14 : 0);
    const effectiveTilt = isDock ? 0 : tiltError;

    if (impactSpeed <= safeSpeed && effectiveTilt <= specs.safeTilt) {
      ship.landed = true;
      ship.landedBodyId = b.id;
      ship.landedAngle = surfaceAngle;
      ship.angle = surfaceAngle;
      ship.angVel = 0;
      ship.throttle = 0;
      ship.rcsCmd = 0;
      ship.x = b.x + nx * contactR;
      ship.y = b.y + ny * contactR;
      ship.vx = b.vx;
      ship.vy = b.vy;
      events.push({
        type: 'landing',
        quality: 'safe',
        bodyId: b.id,
        bodyName: b.name,
        speed: impactSpeed,
        damage: 0,
      });
      return events;
    }

    if (impactSpeed <= fatalSpeed && (effectiveTilt <= specs.fatalTilt || impactSpeed <= safeSpeed * 0.55)) {
      const speedRatio = Math.max(0, (impactSpeed - safeSpeed) / Math.max(1, fatalSpeed - safeSpeed));
      const tiltRatio = Math.max(0, (effectiveTilt - specs.safeTilt) / Math.max(0.1, specs.fatalTilt - specs.safeTilt));
      const damage = Math.round(7 + speedRatio * 48 + tiltRatio * 26);
      ship.hull = Math.max(0, ship.hull - damage);
      if (ship.hull <= 0) {
        ship.alive = false;
        ship.deathCause = `Hard impact on ${b.name} (${Math.round(impactSpeed)} m/s)`;
        events.push({ type: 'death', cause: ship.deathCause, bodyName: b.name, x: ship.x, y: ship.y });
        return events;
      }
      ship.landed = true;
      ship.landedBodyId = b.id;
      ship.landedAngle = surfaceAngle;
      ship.angle = surfaceAngle;
      ship.angVel = 0;
      ship.throttle = 0;
      ship.rcsCmd = 0;
      ship.x = b.x + nx * contactR;
      ship.y = b.y + ny * contactR;
      ship.vx = b.vx;
      ship.vy = b.vy;
      events.push({
        type: 'landing',
        quality: 'rough',
        bodyId: b.id,
        bodyName: b.name,
        speed: impactSpeed,
        damage,
      });
      return events;
    }

    ship.alive = false;
    ship.hull = 0;
    ship.deathCause = effectiveTilt > specs.fatalTilt
      ? `Inverted crash on ${b.name} (${Math.round(impactSpeed)} m/s)`
      : `Fatal impact on ${b.name} (${Math.round(impactSpeed)} m/s)`;
    events.push({ type: 'death', cause: ship.deathCause, bodyName: b.name, x: ship.x, y: ship.y });
    return events;
  }

  return events;
}

/**
 * Exact Coasting Trajectory Predictor.
 * Runs the EXACT SAME RK4 fixed-tick physics as `stepSimulationTick` with thrust=0,
 * reusing start/end kinematics buffers across steps for blazing speed + bit-exact accuracy.
 */
export function predictTrajectory(system, ship, specs, simTick, targetBodyOrObj) {
  ensureSystemCaches(system);

  const result = {
    primaryPoints: [],
    timeMarks: [],
    secondaryPoints: [],
    dominantBodyId: ship.dominantBodyId,
    apoapsis: null,
    periapsis: null,
    orbitalRegime: null,
    impact: null,
    brakeCue: null,
    targetClosestApproach: null,
    slingshot: null,
  };

  if (!ship.alive || ship.landed) return result;

  const totalSeconds = specs.predictSeconds;
  const totalSteps = Math.round(totalSeconds / SIM_DT);
  const startTime = simTick * SIM_DT;

  const state = {
    x: ship.x,
    y: ship.y,
    vx: ship.vx,
    vy: ship.vy,
  };

  const domBody = ship.dominantBodyId ? system.bodyById.get(ship.dominantBodyId) : null;
  const domIdx = domBody ? system._bodyIndexMap.get(domBody.id) : -1;

  const targetIsBody = targetBodyOrObj && system._bodyIndexMap.has(targetBodyOrObj.id);
  const targetIdx = targetIsBody ? system._bodyIndexMap.get(targetBodyOrObj.id) : -1;

  const timeMarkSet = new Set([5, 10, 15, 20, 30, 45, 60]);

  let bx0 = system._bx0, by0 = system._by0, bax0 = system._bax0, bay0 = system._bay0;
  const bxm = system._bxm, bym = system._bym, baxm = system._baxm, baym = system._baym;
  let bx1 = system._bx1, by1 = system._by1, bax1 = system._bax1, bay1 = system._bay1;

  writeBodyKinematicsAt(system, startTime, bx0, by0, bax0, bay0);
  result.primaryPoints.push({ x: state.x, y: state.y, t: 0 });

  let secDone = !domBody;
  let secPrevAngle = 0;
  let secSweptAngle = 0;
  let prevDomDist = Infinity;
  let prevDomDist2 = Infinity;
  let bestCaDist = Infinity;
  let bestCa = null;

  if (domBody) {
    const dx0 = state.x - bx0[domIdx];
    const dy0 = state.y - by0[domIdx];
    result.secondaryPoints.push({ dx: dx0, dy: dy0, t: 0 });
    secPrevAngle = Math.atan2(dy0, dx0);
    prevDomDist = Math.hypot(dx0, dy0);
    prevDomDist2 = prevDomDist;

    const rvx0 = state.vx - domBody.vx;
    const rvy0 = state.vy - domBody.vy;
    const eps = 0.5 * (rvx0 * rvx0 + rvy0 * rvy0) - domBody.mu / Math.max(prevDomDist, domBody.radius);
    result.orbitalRegime = eps < 0 ? 'ORBIT' : 'ESCAPE';
  }

  let flybyTracker = null;
  let bestSlingshot = null;
  const initialHelioSpeed = Math.hypot(state.vx, state.vy);
  const recentSamples = [];
  const bodies = system.bodies;
  const n = system._n;
  const radArr = system._radius;

  for (let step = 1; step <= totalSteps; step++) {
    const tPrev = startTime + (step - 1) * SIM_DT;
    const tNow = startTime + step * SIM_DT;
    const relT = step * SIM_DT;

    rk4StepWithBuffers(
      system, state, tPrev, SIM_DT, 0, 0,
      bx0, by0, bax0, bay0,
      bxm, bym, baxm, baym,
      bx1, by1, bax1, bay1
    );

    // Swap end buffer into start buffer for the next iteration (zero copies, 33% fewer trig ops!)
    let tmp;
    tmp = bx0; bx0 = bx1; bx1 = tmp;
    tmp = by0; by0 = by1; by1 = tmp;
    tmp = bax0; bax0 = bax1; bax1 = tmp;
    tmp = bay0; bay0 = bay1; bay1 = tmp;

    // Now bx0, by0 hold body positions at tNow!
    let hitBody = null;
    let hitIdx = -1;
    for (let i = 0; i < n; i++) {
      const dx = state.x - bx0[i];
      const dy = state.y - by0[i];
      const contactR = radArr[i] + SHIP.FOOT_OFFSET;
      if (dx * dx + dy * dy <= contactR * contactR) {
        const b = bodies[i];
        if (relT < 0.3 && b.id === ship.liftoffBodyId) {
          const bst = getBodyStateAt(system, b, tNow);
          const vOut = (state.vx - bst.vx) * dx + (state.vy - bst.vy) * dy;
          if (vOut >= 0) continue;
        }
        hitBody = b;
        hitIdx = i;
        break;
      }
    }

    const stride = step < 180 ? 2 : step < 600 ? 4 : 6;
    if (hitBody || step % stride === 0) {
      result.primaryPoints.push({ x: state.x, y: state.y, t: relT });
    }
    if (step % 4 === 0 || hitBody) {
      recentSamples.push({ x: state.x, y: state.y, vx: state.vx, vy: state.vy, t: relT });
    }

    if (step % 60 === 0) {
      const sec = step / 60;
      if (timeMarkSet.has(sec)) {
        result.timeMarks.push({ x: state.x, y: state.y, t: sec });
      }
    }

    if (!secDone && domBody) {
      const dx = state.x - bx0[domIdx];
      const dy = state.y - by0[domIdx];
      const d = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      secSweptAngle += Math.abs(angleDiff(secPrevAngle, ang));
      secPrevAngle = ang;

      if (hitBody || step % stride === 0) {
        result.secondaryPoints.push({ dx, dy, t: relT });
      }

      if (step >= 3) {
        if (!result.periapsis && prevDomDist < prevDomDist2 && prevDomDist < d) {
          result.periapsis = {
            dx,
            dy,
            alt: Math.max(0, prevDomDist - domBody.radius - SHIP.FOOT_OFFSET),
            t: relT - SIM_DT,
          };
        }
        if (!result.apoapsis && prevDomDist > prevDomDist2 && prevDomDist > d && d < domBody.soiRadius * 1.15) {
          result.apoapsis = {
            dx,
            dy,
            alt: Math.max(0, prevDomDist - domBody.radius - SHIP.FOOT_OFFSET),
            t: relT - SIM_DT,
          };
        }
      }
      prevDomDist2 = prevDomDist;
      prevDomDist = d;

      if (secSweptAngle >= Math.PI * 2.02 || d > domBody.soiRadius * 1.45) {
        secDone = true;
      }
    }

    if (targetBodyOrObj) {
      let tx, ty;
      if (targetIsBody) {
        tx = bx0[targetIdx];
        ty = by0[targetIdx];
      } else if (targetBodyOrObj.orbitRadius > 0) {
        const ang = targetBodyOrObj.phase0 + targetBodyOrObj.omega * tNow;
        tx = targetBodyOrObj.orbitRadius * Math.cos(ang);
        ty = targetBodyOrObj.orbitRadius * Math.sin(ang);
      } else {
        tx = targetBodyOrObj.x || 0;
        ty = targetBodyOrObj.y || 0;
      }
      const dTarget = Math.hypot(state.x - tx, state.y - ty);
      if (dTarget < bestCaDist) {
        bestCaDist = dTarget;
        bestCa = {
          t: relT,
          tNow,
          dist: Math.max(0, dTarget - (targetBodyOrObj.radius || 0)),
          centerDist: dTarget,
          shipVx: state.vx,
          shipVy: state.vy,
          shipX: state.x,
          shipY: state.y,
          targetX: tx,
          targetY: ty,
          targetId: targetBodyOrObj.id,
        };
      }
    }

    if (!hitBody && step % 3 === 0) {
      for (let i = 0; i < n; i++) {
        const b = bodies[i];
        if (b.kind !== 'planet' && b.kind !== 'moon') continue;
        if (b.id === ship.dominantBodyId && relT < 3) continue;
        const d = Math.hypot(state.x - bx0[i], state.y - by0[i]);
        if (d < b.soiRadius * 0.85) {
          if (!flybyTracker || flybyTracker.bodyIdx !== i) {
            flybyTracker = {
              bodyIdx: i,
              bodyName: b.name,
              minDist: d,
              entrySpeed: step < 15 ? initialHelioSpeed : Math.hypot(state.vx, state.vy),
              periX: state.x,
              periY: state.y,
              periT: relT,
            };
          } else if (d < flybyTracker.minDist) {
            flybyTracker.minDist = d;
            flybyTracker.periX = state.x;
            flybyTracker.periY = state.y;
            flybyTracker.periT = relT;
          }
        } else if (flybyTracker && flybyTracker.bodyIdx === i && d > b.soiRadius * 0.92) {
          const exitSpeed = Math.hypot(state.vx, state.vy);
          const dv = exitSpeed - flybyTracker.entrySpeed;
          if (Math.abs(dv) >= 12 && (!bestSlingshot || Math.abs(dv) > Math.abs(bestSlingshot.deltaV))) {
            bestSlingshot = {
              bodyName: flybyTracker.bodyName,
              x: flybyTracker.periX,
              y: flybyTracker.periY,
              t: flybyTracker.periT,
              deltaV: dv,
            };
          }
          flybyTracker = null;
        }
      }
    }

    if (hitBody) {
      const bst = getBodyStateAt(system, hitBody, tNow);
      const rvx = state.vx - bst.vx;
      const rvy = state.vy - bst.vy;
      const impSpeed = Math.hypot(rvx, rvy);
      const localAngle = Math.atan2(state.y - by0[hitIdx], state.x - bx0[hitIdx]);

      const isDock = hitBody.kind === 'station' || hitBody.kind === 'gate';
      const safeSpd = specs.safeLandSpeed + (isDock ? SHIP.DOCK_EXTRA_SPEED : 0);
      const fatalSpd = specs.fatalLandSpeed + (isDock ? 14 : 0);

      let severity = 'safe';
      if (hitBody.fatal || !hitBody.landable || impSpeed > fatalSpd) {
        severity = 'fatal';
      } else if (impSpeed > safeSpd) {
        severity = 'risky';
      }

      const localG = hitBody.surfaceGravity;
      const netBrakeAcc = Math.max(30, specs.maxThrust * 0.85 - localG);
      const excessV = Math.max(0, impSpeed - safeSpd * 0.65);
      const brakeTime = excessV / netBrakeAcc;

      const distNow = Math.hypot(ship.x - hitBody.x, ship.y - hitBody.y) - hitBody.radius;
      const imminent =
        severity !== 'safe' &&
        relT <= Math.max(6.5, brakeTime * 1.9 + 2.0) &&
        distNow < Math.max(650, hitBody.soiRadius * 1.4);

      result.impact = {
        bodyId: hitBody.id,
        bodyName: hitBody.name,
        t: relT,
        speed: impSpeed,
        severity,
        worldX: state.x,
        worldY: state.y,
        localAngle,
        imminent,
        brakeTime,
      };

      if (domBody && hitBody.id === domBody.id) {
        result.orbitalRegime = 'SUBORBITAL';
      }

      if (hitBody.landable && severity !== 'safe' && relT > 0.4 && recentSamples.length > 1) {
        const brakeStartT = Math.max(0, relT - (brakeTime * 1.15 + 0.6));
        let chosen = recentSamples[0];
        for (const smp of recentSamples) {
          if (smp.t >= brakeStartT) {
            chosen = smp;
            break;
          }
        }
        result.brakeCue = {
          x: chosen.x,
          y: chosen.y,
          t: chosen.t,
          burnIn: Math.max(0, chosen.t),
          burnDuration: brakeTime,
        };
      }

      break;
    }
  }

  // Finalize exact relative encounter speed for best closest approach (computed once, not per step!)
  if (bestCa && bestCa.t > 0.35) {
    let tvx = 0, tvy = 0;
    if (targetIsBody) {
      const bst = getBodyStateAt(system, targetBodyOrObj, bestCa.tNow);
      tvx = bst.vx;
      tvy = bst.vy;
    } else if (targetBodyOrObj && targetBodyOrObj.orbitRadius > 0) {
      const ang = targetBodyOrObj.phase0 + targetBodyOrObj.omega * bestCa.tNow;
      tvx = -targetBodyOrObj.orbitRadius * targetBodyOrObj.omega * Math.sin(ang);
      tvy = targetBodyOrObj.orbitRadius * targetBodyOrObj.omega * Math.cos(ang);
    }
    bestCa.relSpeed = Math.hypot(bestCa.shipVx - tvx, bestCa.shipVy - tvy);
    result.targetClosestApproach = bestCa;
  }
  result.slingshot = bestSlingshot;

  return result;
}
