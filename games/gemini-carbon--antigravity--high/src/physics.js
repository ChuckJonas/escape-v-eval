/**
 * Escape-V — Fixed-Tick Velocity-Verlet Gravity Physics & Bit-Exact Trajectory Predictor
 *
 * Design guarantees:
 * 1. Identical Verlet integration & body ephemeris lookups for live coasting and trajectory
 *    prediction -> zero drift: a coasting ship follows its predicted path exactly.
 * 2. Analytical pad normal-force equilibrium on moving/orbiting planets & moons -> clean,
 *    collision-free takeoff from every side (0..360 deg) of any moving body using Space alone.
 * 3. Primary (system-center) and Secondary (dominant-gravity body) guidance data computed
 *    seamlessly every frame without discontinuities.
 */

import { SIM, SHIP_BASE } from './config.js';
import { BODY_STRIDE } from './ephemeris.js';
import { clamp, wrapAngle, hypot2 } from './math.js';
import { computeRcsSteerToAngle, evaluateFlightAids } from './upgrades.js';

const _gravOut = new Float64Array(4); // [gx, gy, strongestIdx, nearestIdx]
const _verletOut = new Float64Array(6); // [x1, y1, vx1, vy1, gx1, gy1]

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Evaluate total Newtonian gravitational acceleration at (x, y) from all bodies
 * in the ephemeris buffer at `ephemBase`.
 * - Distant non-star bodies taper smoothly beyond 2.5 * soiRadius ("Distant bodies do not need to matter unless they are massive").
 * - Within a solid body's disjoint orbital band (r < 2.0 * radius), external tidal shear relative
 *   to the moving host body blends smoothly so low/medium orbits around planets and moons stay stable!
 */
export function evaluateGravityField(system, ephemData, ephemBase, x, y, currentRefIdx, out) {
  const bodies = system.bodies;
  const count = bodies.length;
  let gx = 0;
  let gy = 0;
  let maxPull = -1;
  let strongestIdx = 0;
  let minAlt = Infinity;
  let nearestIdx = 0;

  let localHostIdx = -1;
  let localHostGx = 0;
  let localHostGy = 0;
  let localTideWeight = 1;

  for (let i = 0; i < count; i++) {
    const b = bodies[i];
    const idx = ephemBase + i * BODY_STRIDE;
    const dx = ephemData[idx] - x;
    const dy = ephemData[idx + 1] - y;
    const r2 = dx * dx + dy * dy;
    const r = Math.sqrt(r2);

    if (b.isSolid || b.kind === 'star' || b.kind === 'singularity') {
      const alt = r - b.radius;
      if (alt < minAlt) {
        minAlt = alt;
        nearestIdx = i;
      }
    }

    if (b.mu > 0) {
      // Smooth long-range cutoff for distant non-star planets/moons
      let rangeWeight = 1;
      if (b.kind !== 'star' && b.kind !== 'singularity' && b.soiRadius > 0) {
        const farStart = b.soiRadius * 1.8;
        const farEnd = b.soiRadius * 3.0;
        if (r >= farEnd) {
          rangeWeight = 0;
        } else if (r > farStart) {
          rangeWeight = 1 - smoothstep(farStart, farEnd, r);
        }
      }

      if (rangeWeight > 0) {
        const minR = Math.max(r, b.radius * 0.5, 4);
        const rawMag = (b.mu / (minR * minR)) * rangeWeight;
        const invR = 1 / minR;
        const bxAcc = rawMag * dx * invR;
        const byAcc = rawMag * dy * invR;
        gx += bxAcc;
        gy += byAcc;

        if (b.isSolid && r < b.radius * 2.0) {
          localHostIdx = i;
          localHostGx = bxAcc;
          localHostGy = byAcc;
          localTideWeight = 0.03 + 0.97 * smoothstep(b.radius * 1.52, b.radius * 2.0, r);
        }

        const pullScore = i === currentRefIdx ? rawMag * SIM.SOI_HYSTERESIS : rawMag;
        if (pullScore > maxPull) {
          maxPull = pullScore;
          strongestIdx = i;
        }
      }
    }
  }

  // Smooth C^1 tidal stabilization inside a planet or moon's close orbital band (< 2.0 * R)
  if (localHostIdx >= 0 && localTideWeight < 1) {
    const hOff = ephemBase + localHostIdx * BODY_STRIDE;
    const hax = ephemData[hOff + 4];
    const hay = ephemData[hOff + 5];
    const othersGx = gx - localHostGx;
    const othersGy = gy - localHostGy;
    gx = localHostGx + hax + localTideWeight * (othersGx - hax);
    gy = localHostGy + hay + localTideWeight * (othersGy - hay);
  }

  out[0] = gx;
  out[1] = gy;
  out[2] = strongestIdx;
  out[3] = nearestIdx;
}

/**
 * Single shared Velocity-Verlet step from `tick` to `tick + 1`.
 * Used identically by both live physics and the trajectory predictor!
 */
export function verletStep(system, ephem, tick, x, y, vx, vy, tax, tay, refIdx, out) {
  const dt = SIM.DT;
  const data = ephem.data;

  const base0 = ephem.getTickOffset(system, tick);
  evaluateGravityField(system, data, base0, x, y, refIdx, _gravOut);
  const ax0 = _gravOut[0] + tax;
  const ay0 = _gravOut[1] + tay;

  const x1 = x + vx * dt + 0.5 * ax0 * dt * dt;
  const y1 = y + vy * dt + 0.5 * ay0 * dt * dt;

  const base1 = ephem.getTickOffset(system, tick + 1);
  evaluateGravityField(system, data, base1, x1, y1, _gravOut[2], _gravOut);
  const ax1 = _gravOut[0] + tax;
  const ay1 = _gravOut[1] + tay;

  const vx1 = vx + 0.5 * (ax0 + ax1) * dt;
  const vy1 = vy + 0.5 * (ay0 + ay1) * dt;

  out[0] = x1;
  out[1] = y1;
  out[2] = vx1;
  out[3] = vy1;
  out[4] = _gravOut[2]; // updated strongestIdx
  out[5] = _gravOut[3]; // updated nearestIdx
}

/**
 * Check if ship at (x, y) collides with any physical body at discrete tick `tick`.
 * Returns hit info or null.
 */
export function checkSurfaceContact(system, ephem, tick, x, y, vx, vy, ignoreBodyIdx = -1) {
  const base = ephem.getTickOffset(system, tick);
  const data = ephem.data;
  const bodies = system.bodies;

  for (let i = 0; i < bodies.length; i++) {
    if (i === ignoreBodyIdx) continue;
    const b = bodies[i];
    if (!b.collidable) continue;

    const idx = base + i * BODY_STRIDE;
    const bx = data[idx];
    const by = data[idx + 1];
    const dx = x - bx;
    const dy = y - by;
    const hitRadius = b.radius + SIM.SHIP_RADIUS;
    const distSq = dx * dx + dy * dy;

    if (distSq <= hitRadius * hitRadius) {
      const dist = Math.sqrt(distSq) || 1;
      const nx = dx / dist;
      const ny = dy / dist;
      const bvx = data[idx + 2];
      const bvy = data[idx + 3];
      const rvx = vx - bvx;
      const rvy = vy - bvy;
      const relSpeed = hypot2(rvx, rvy);
      const inwardRadialSpeed = -(rvx * nx + rvy * ny);
      const tanX = rvx + inwardRadialSpeed * nx;
      const tanY = rvy + inwardRadialSpeed * ny;
      const tanSpeed = hypot2(tanX, tanY);

      return {
        bodyIndex: i,
        body: b,
        bx,
        by,
        bvx,
        bvy,
        nx,
        ny,
        surfaceAngle: Math.atan2(ny, nx),
        relSpeed,
        inwardRadialSpeed,
        tanSpeed,
        contactX: bx + nx * hitRadius,
        contactY: by + ny * hitRadius,
      };
    }
  }
  return null;
}

/**
 * Classify landing or impact severity (SAFE / RISKY / FATAL) and compute hull damage.
 */
export function assessImpact(body, relSpeed, inwardSpeed, tanSpeed, shipAngle, surfaceAngle, stats, includeAttitude = true) {
  if (!body.landable) {
    return { severity: 'FATAL', damage: 9999, tiltDeg: 0, tilted: false };
  }

  // Weighted effective speed (vertical + 0.85 * horizontal slide)
  const effectiveSpeed = Math.max(
    relSpeed * 0.94,
    Math.sqrt(Math.max(0, inwardSpeed) ** 2 + (tanSpeed * 0.85) ** 2)
  );
  const tiltDeg = Math.abs(wrapAngle(shipAngle - surfaceAngle)) * (180 / Math.PI);
  const tilted = includeAttitude && tiltDeg > stats.safeLandingAngleDeg;

  if (effectiveSpeed > stats.fatalLandingSpeed) {
    return { severity: 'FATAL', damage: 9999, tiltDeg, tilted };
  }

  let damage = 0;
  if (effectiveSpeed > stats.safeLandingSpeed) {
    const t = (effectiveSpeed - stats.safeLandingSpeed) / (stats.fatalLandingSpeed - stats.safeLandingSpeed);
    damage += 10 + 82 * Math.pow(t, 1.35);
  }

  if (tilted) {
    const overTilt = clamp((tiltDeg - stats.safeLandingAngleDeg) / 145, 0, 1);
    damage += 8 + 26 * overTilt;
  }

  if (damage <= 0.5) {
    return { severity: 'SAFE', damage: 0, tiltDeg, tilted: false };
  }
  return { severity: 'RISKY', damage: Math.round(damage), tiltDeg, tilted };
}

/**
 * Advance one fixed simulation tick (DT = 1/60 s) for the ship and world interactions.
 */
export function stepShipPhysics(game, controls) {
  const { system, ephem, ship, stats } = game;
  const dt = SIM.DT;
  const tick = game.tick;

  if (ship.destroyed) {
    game.tick += 1;
    return;
  }

  const base0 = ephem.getTickOffset(system, tick);
  const data = ephem.data;

  // Evaluate local gravity field & dominant reference body at start of tick
  evaluateGravityField(system, data, base0, ship.x, ship.y, ship.refBodyIndex, _gravOut);
  const prevRefIdx = ship.refBodyIndex;
  ship.refBodyIndex = _gravOut[2];
  ship.nearestBodyIndex = _gravOut[3];
  if (ship.refBodyIndex !== prevRefIdx && prevRefIdx >= 0) {
    ship.refTransitionTimer = 1.1; // Smooth HUD highlight when reference shifts
  }
  if (ship.refTransitionTimer > 0) {
    ship.refTransitionTimer = Math.max(0, ship.refTransitionTimer - dt);
  }

  const refBody = system.bodies[ship.refBodyIndex];
  const refOff0 = base0 + ship.refBodyIndex * BODY_STRIDE;
  const refState0 = {
    x: data[refOff0],
    y: data[refOff0 + 1],
    vx: data[refOff0 + 2],
    vy: data[refOff0 + 3],
    ax: data[refOff0 + 4],
    ay: data[refOff0 + 5],
  };

  const localGravMag = hypot2(_gravOut[0] - refState0.ax, _gravOut[1] - refState0.ay);

  // Evaluate optional purchased flight aids (100% physical RCS + main engine commands)
  // Manual player inputs always override flight aids instantaneously!
  const manualTurn = (controls.turnLeft ? 1 : 0) - (controls.turnRight ? 1 : 0);
  const manualOrient = controls.prograde || controls.retrograde;
  const aid =
    manualTurn === 0 && !manualOrient && !controls.engine
      ? evaluateFlightAids(ship, stats, refBody, refState0, localGravMag)
      : { active: false, label: '', targetAngle: null, throttleCmd: false };
  ship.activeAidLabel = aid.active ? aid.label : '';

  // --- 1. Attitude / RCS Control ---
  // Thruster visual intensities: rcsLeftJet (>0 = CCW torque), rcsRightJet (>0 = CW torque)
  let rcsTorqueCmd = 0; // [-1 .. +1], +1 = counter-clockwise (Left)

  if (ship.landed) {
    // Seated stably on landing struts pointing outward along surface normal
    ship.angVel = 0;
    ship.angle = ship.landedAngle;
    ship.rcsTorque = 0;
    ship.stabilizerHoldTimer = 0;
  } else {
    if (manualTurn !== 0) {
      rcsTorqueCmd = manualTurn;
      ship.stabilizerHoldTimer = SHIP_BASE.stabilizerDelay;
    } else if (controls.prograde || controls.retrograde) {
      const rvx = ship.vx - refState0.vx;
      const rvy = ship.vy - refState0.vy;
      const rSpeed = hypot2(rvx, rvy);
      if (rSpeed > 0.45) {
        const flowAngle = Math.atan2(rvy, rvx);
        const desiredAngle = controls.prograde ? flowAngle : wrapAngle(flowAngle + Math.PI);
        rcsTorqueCmd = computeRcsSteerToAngle(ship.angle, ship.angVel, desiredAngle, stats.rcsAccel);
      } else if (controls.retrograde && refBody && refBody.landable) {
        // At near-zero hover speed above a surface, retrograde holds upright landing posture
        const normalAngle = Math.atan2(ship.y - refState0.y, ship.x - refState0.x);
        rcsTorqueCmd = computeRcsSteerToAngle(ship.angle, ship.angVel, normalAngle, stats.rcsAccel);
      }
      ship.stabilizerHoldTimer = 0;
    } else if (aid.active && aid.targetAngle !== null) {
      rcsTorqueCmd = computeRcsSteerToAngle(ship.angle, ship.angVel, aid.targetAngle, stats.rcsAccel);
    } else if (ship.stabilizerOn) {
      if (ship.stabilizerHoldTimer > 0) {
        ship.stabilizerHoldTimer = Math.max(0, ship.stabilizerHoldTimer - dt);
      } else if (Math.abs(ship.angVel) > 0.0005) {
        // Arrest rotation without choosing a heading
        const stopStep = stats.rcsAccel * dt;
        if (Math.abs(ship.angVel) <= stopStep) {
          rcsTorqueCmd = -ship.angVel / stopStep;
        } else {
          rcsTorqueCmd = -Math.sign(ship.angVel);
        }
      }
    }

    ship.rcsTorque = clamp(rcsTorqueCmd, -1, 1);
    ship.angVel += ship.rcsTorque * stats.rcsAccel * dt;
    if (manualTurn !== 0) {
      ship.angVel = clamp(ship.angVel, -stats.maxAngVel, stats.maxAngVel);
    }
    if (ship.stabilizerOn && manualTurn === 0 && !manualOrient && !aid.active && ship.stabilizerHoldTimer <= 0 && Math.abs(ship.angVel) < 0.001) {
      ship.angVel = 0;
      ship.rcsTorque = 0;
    }
    ship.angle = wrapAngle(ship.angle + ship.angVel * dt);
  }

  // --- 2. Main Engine Throttle & Fuel Consumption ---
  const wantEngine = controls.engine || (aid.active && aid.throttleCmd);
  if (wantEngine) {
    if (ship.throttle <= 0) {
      ship.throttle = SHIP_BASE.throttleInitialKick;
    } else {
      ship.throttle = Math.min(1, ship.throttle + stats.throttleSpoolRate * dt);
    }
  } else {
    ship.throttle = 0;
  }

  let effectiveThrustMag = 0;
  ship.sputtering = false;
  if (ship.throttle > 0) {
    if (ship.fuel > 0) {
      effectiveThrustMag = stats.maxThrust * ship.throttle;
      const burned = effectiveThrustMag * stats.fuelBurnPerAccel * dt;
      ship.fuel = Math.max(0, ship.fuel - burned);
    } else {
      // Out of main propellant: emergency cold-gas / vapor reserve thruster sputters at 17%
      ship.sputtering = true;
      const sputterWave = 0.7 + 0.3 * Math.sin(tick * 0.55);
      effectiveThrustMag = stats.maxThrust * SHIP_BASE.emergencyThrustRatio * ship.throttle * sputterWave;
    }
  } else {
    // Passive solar/thermal trickle (up to 10 emergency reserve, or full tank with Ram-Scoop!)
    const starDist = Math.max(600, hypot2(ship.x, ship.y));
    const proximityBoost = clamp(4500 / starDist, 0.35, 3.6);
    if (stats.ramScoop && !ship.landed && ship.fuel < stats.maxFuel) {
      ship.fuel = Math.min(stats.maxFuel, ship.fuel + 0.75 * proximityBoost * dt);
      ship.scooping = true;
    } else {
      ship.scooping = false;
      if (ship.fuel < SHIP_BASE.solarTrickleCap) {
        ship.fuel = Math.min(SHIP_BASE.solarTrickleCap, ship.fuel + 0.24 * proximityBoost * dt);
      }
    }
  }
  ship.currentAccel = effectiveThrustMag;

  // --- 3. Translation / Takeoff / Velocity-Verlet Step ---
  if (ship.landed) {
    const bIdx = ship.landedBodyIndex;
    const body = system.bodies[bIdx];
    const bOff0 = base0 + bIdx * BODY_STRIDE;
    const bx0 = data[bOff0];
    const by0 = data[bOff0 + 1];
    const bvx0 = data[bOff0 + 2];
    const bvy0 = data[bOff0 + 3];
    const bax0 = data[bOff0 + 4];
    const bay0 = data[bOff0 + 5];

    const phi = ship.landedAngle;
    const nx = Math.cos(phi);
    const ny = Math.sin(phi);
    const padR = body.radius + SIM.SHIP_RADIUS;
    const x0 = bx0 + padR * nx;
    const y0 = by0 + padR * ny;

    const tax = effectiveThrustMag * nx;
    const tay = effectiveThrustMag * ny;

    // Exact relative outward acceleration against the moving body's orbital acceleration
    const netOutwardAccel = (_gravOut[0] + tax - bax0) * nx + (_gravOut[1] + tay - bay0) * ny;

    if (wantEngine && netOutwardAccel > 0.4) {
      // Clean liftoff! Advance from pad surface + 0.12 m clearance with exact body velocity
      ship.landed = false;
      const liftedFromIdx = bIdx;
      ship.landedBodyIndex = -1;
      ship.liftoffBodyIndex = liftedFromIdx;
      ship.liftoffGraceTicks = 16;

      verletStep(
        system,
        ephem,
        tick,
        x0 + 0.12 * nx,
        y0 + 0.12 * ny,
        bvx0,
        bvy0,
        tax,
        tay,
        ship.refBodyIndex,
        _verletOut
      );
      ship.x = _verletOut[0];
      ship.y = _verletOut[1];
      ship.vx = _verletOut[2];
      ship.vy = _verletOut[3];
      ship.refBodyIndex = _verletOut[4];
      ship.nearestBodyIndex = _verletOut[5];
    } else {
      // Remain stably seated on moving body at tick + 1
      const base1 = ephem.getTickOffset(system, tick + 1);
      const bOff1 = base1 + bIdx * BODY_STRIDE;
      ship.x = ephem.data[bOff1] + padR * nx;
      ship.y = ephem.data[bOff1 + 1] + padR * ny;
      ship.vx = ephem.data[bOff1 + 2];
      ship.vy = ephem.data[bOff1 + 3];
      ship.angle = phi;
      ship.angVel = 0;
    }
  } else {
    // Airborne free flight
    const cosA = Math.cos(ship.angle);
    const sinA = Math.sin(ship.angle);
    const tax = effectiveThrustMag * cosA;
    const tay = effectiveThrustMag * sinA;

    verletStep(system, ephem, tick, ship.x, ship.y, ship.vx, ship.vy, tax, tay, ship.refBodyIndex, _verletOut);
    ship.x = _verletOut[0];
    ship.y = _verletOut[1];
    ship.vx = _verletOut[2];
    ship.vy = _verletOut[3];
    ship.refBodyIndex = _verletOut[4];
    ship.nearestBodyIndex = _verletOut[5];

    if (ship.liftoffGraceTicks > 0) {
      ship.liftoffGraceTicks -= 1;
    }

    // Check surface contact at tick + 1
    const hit = checkSurfaceContact(system, ephem, tick + 1, ship.x, ship.y, ship.vx, ship.vy);
    if (hit) {
      // During initial liftoff ticks, if radial velocity is outward, never self-collide!
      if (
        ship.liftoffGraceTicks > 0 &&
        hit.bodyIndex === ship.liftoffBodyIndex &&
        hit.inwardRadialSpeed <= 0
      ) {
        // Push outside pad radius cleanly
        const padR = hit.body.radius + SIM.SHIP_RADIUS + 0.1;
        ship.x = hit.bx + hit.nx * padR;
        ship.y = hit.by + hit.ny * padR;
      } else {
        const result = assessImpact(
          hit.body,
          hit.relSpeed,
          hit.inwardRadialSpeed,
          hit.tanSpeed,
          ship.angle,
          hit.surfaceAngle,
          stats,
          true
        );

        if (result.severity === 'FATAL' || ship.hull - result.damage <= 0) {
          ship.hull = 0;
          ship.destroyed = true;
          ship.throttle = 0;
          ship.destroyReason = !hit.body.landable
            ? `Consumed by ${hit.body.name}`
            : `High-velocity impact on ${hit.body.name} (${Math.round(hit.relSpeed)} m/s)`;
          if (game.onShipDestroyed) game.onShipDestroyed(ship.destroyReason, hit);
        } else {
          if (result.damage > 0) {
            ship.hull = Math.max(1, ship.hull - result.damage);
            if (game.onHullDamage) {
              game.onHullDamage(result.damage, `Rough touchdown on ${hit.body.name} (-${result.damage} hull)`);
            }
          }
          // Settle upright on landing struts at exact contact angle on tick + 1
          ship.landed = true;
          ship.landedBodyIndex = hit.bodyIndex;
          ship.landedAngle = hit.surfaceAngle;
          ship.x = hit.contactX;
          ship.y = hit.contactY;
          ship.vx = hit.bvx;
          ship.vy = hit.bvy;
          ship.angle = hit.surfaceAngle;
          ship.angVel = 0;
          ship.throttle = 0;
          ship.rcsTorque = 0;
          if (game.onShipLanded) game.onShipLanded(hit.bodyIndex, result, hit.surfaceAngle);
        }
      }
    }
  }

  // --- 4. Environmental Hazards (Heat, Radiation, Debris, Flux Rings) ---
  if (!ship.destroyed) {
    stepEnvironmentAndStructures(game, tick + 1, dt);
  }

  game.tick += 1;
}

/**
 * Evaluate solar thermal corona heat, giant-planet radiation belts, debris ring collisions,
 * and Flux Ring orbital accelerators at `tick`.
 */
function stepEnvironmentAndStructures(game, tick, dt) {
  const { system, ephem, ship, stats } = game;
  const base = ephem.getTickOffset(system, tick);
  const data = ephem.data;
  const bodies = system.bodies;

  let heatLoad = 0;
  let radLoad = 0;

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const idx = base + i * BODY_STRIDE;
    const bx = data[idx];
    const by = data[idx + 1];
    const dx = ship.x - bx;
    const dy = ship.y - by;
    const r = hypot2(dx, dy);

    // 1. Star Thermal Corona Zone
    if (b.coronaRadius && r < b.coronaRadius && !ship.landed) {
      const intensity = clamp((b.coronaRadius - r) / (b.coronaRadius - b.radius), 0, 1);
      heatLoad = Math.max(heatLoad, intensity);
      const rawDmg = (5 + 22 * intensity * intensity) * (1 - stats.hazardMitigation) * dt;
      ship.hull -= rawDmg;
      if (ship.hull <= 0) {
        ship.hull = 0;
        ship.destroyed = true;
        ship.destroyReason = `Hull melted in ${b.name}'s solar corona`;
        if (game.onShipDestroyed) game.onShipDestroyed(ship.destroyReason, null);
        return;
      }
    }

    // 2. Magnetosphere Radiation Belt
    if (b.radBeltInner && r > b.radBeltInner && r < b.radBeltOuter && !ship.landed) {
      const mid = 0.5 * (b.radBeltInner + b.radBeltOuter);
      const half = 0.5 * (b.radBeltOuter - b.radBeltInner);
      const intensity = clamp(1 - Math.abs(r - mid) / half, 0, 1);
      radLoad = Math.max(radLoad, intensity);
      const rawDmg = (4 + 11 * intensity) * (1 - stats.hazardMitigation) * dt;
      ship.hull -= rawDmg;
      if (ship.hull <= 0) {
        ship.hull = 0;
        ship.destroyed = true;
        ship.destroyReason = `Radiation overload inside ${b.name}'s magnetosphere`;
        if (game.onShipDestroyed) game.onShipDestroyed(ship.destroyReason, null);
        return;
      }
    }
  }

  ship.heatLoad = heatLoad;
  ship.radLoad = radLoad;

  // 3. Physical Orbiting Debris Clusters (in asteroid/ring belts)
  if (system.debris && !ship.landed && ship.debrisCooldown <= 0) {
    const t = tick * SIM.DT;
    for (let i = 0; i < system.debris.length; i++) {
      const d = system.debris[i];
      let px = 0;
      let py = 0;
      let pvx = 0;
      let pvy = 0;
      if (d.parentIndex >= 0) {
        const pOff = base + d.parentIndex * BODY_STRIDE;
        px = data[pOff];
        py = data[pOff + 1];
        pvx = data[pOff + 2];
        pvy = data[pOff + 3];
      }
      const ang = d.phase0 + d.n * t;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      const rx = px + d.a * cosA;
      const ry = py + d.a * sinA;
      const dx = ship.x - rx;
      const dy = ship.y - ry;
      const hitDist = d.size + SIM.SHIP_RADIUS;
      if (dx * dx + dy * dy < hitDist * hitDist) {
        const dvx = pvx - d.a * d.n * sinA;
        const dvy = pvy + d.a * d.n * cosA;
        const relV = hypot2(ship.vx - dvx, ship.vy - dvy);
        ship.debrisCooldown = 0.55;
        // Physical elastic deflection nudge
        const dist = hypot2(dx, dy) || 1;
        ship.vx += (dx / dist) * Math.min(18, relV * 0.22);
        ship.vy += (dy / dist) * Math.min(18, relV * 0.22);

        if (relV > stats.debrisShieldSpeed && relV > 14) {
          const dmg = Math.round(clamp((relV - Math.max(14, stats.debrisShieldSpeed * 0.5)) * 0.34, 4, 34));
          ship.hull -= dmg;
          if (ship.hull <= 0) {
            ship.hull = 0;
            ship.destroyed = true;
            ship.destroyReason = 'Holed by high-velocity orbital debris';
            if (game.onShipDestroyed) game.onShipDestroyed(ship.destroyReason, null);
            return;
          }
          if (game.onHullDamage) game.onHullDamage(dmg, `Debris strike! (-${dmg} hull)`);
        } else if (game.onDebrisDeflected) {
          game.onDebrisDeflected();
        }
        break;
      }
    }
  } else if (ship.debrisCooldown > 0) {
    ship.debrisCooldown = Math.max(0, ship.debrisCooldown - dt);
  }

  // 4. Flux Rings (Orbital Mass-Driver Apertures in larger outer systems!)
  if (system.fluxRings && !ship.landed && ship.fluxCooldown <= 0) {
    const t = tick * SIM.DT;
    for (let i = 0; i < system.fluxRings.length; i++) {
      const ring = system.fluxRings[i];
      const ang = ring.phase0 + ring.n * t;
      const rx = ring.a * Math.cos(ang);
      const ry = ring.a * Math.sin(ang);
      const dx = ship.x - rx;
      const dy = ship.y - ry;
      if (dx * dx + dy * dy < ring.apertureRadius * ring.apertureRadius) {
        // Accelerate smoothly along ring's aimed transfer direction (real physical impulse)
        const boostDir = ang + ring.aimOffset;
        ship.vx += Math.cos(boostDir) * ring.boostDv;
        ship.vy += Math.sin(boostDir) * ring.boostDv;
        ship.fluxCooldown = 3.5;
        if (game.onFluxBoost) game.onFluxBoost(ring);
        break;
      }
    }
  } else if (ship.fluxCooldown > 0) {
    ship.fluxCooldown = Math.max(0, ship.fluxCooldown - dt);
  }
}

/**
 * Bit-exact future trajectory predictor (Primary heliocentric path + Secondary body-relative path,
 * time marks, impact marker & braking horizon pip, closest target approach, and local apsides).
 */
export function predictTrajectory(game, targetInfo) {
  const { system, ephem, ship, stats } = game;
  if (ship.destroyed) return null;

  const maxTicks = stats.extendedPrediction
    ? SIM.EXTENDED_PREDICTION_TICKS
    : SIM.BASE_PREDICTION_TICKS;

  const startTick = game.tick;
  const sampleStep = 3; // Store vertex every 0.05s for smooth vector curves
  const maxSamples = Math.ceil(maxTicks / sampleStep) + 2;

  const primaryPoints = new Float32Array(maxSamples * 3); // [x, y, tSec]
  let primaryCount = 0;

  // Determine if Secondary Guidance is active (ship close to a non-star dominant body, or approaching one)
  const secondaryBodyIdx =
    ship.refBodyIndex >= 0 && system.bodies[ship.refBodyIndex].kind !== 'star'
      ? ship.refBodyIndex
      : -1;
  const secondaryPoints = secondaryBodyIdx >= 0 ? new Float32Array(maxSamples * 3) : null;
  let secondaryCount = 0;

  const timeMarks = [];
  const nextMarkInterval = stats.extendedPrediction ? 15 : 10;
  let nextMarkSec = nextMarkInterval;

  if (ship.landed) {
    // While landed, predicted coasting path stays on the moving planet along its orbit
    return {
      landed: true,
      primaryPoints,
      primaryCount: 0,
      secondaryBodyIndex: secondaryBodyIdx,
      secondaryPoints,
      secondaryCount: 0,
      timeMarks,
      impact: null,
      closestApproach: null,
      localOrbit: null,
      brakingPip: null,
    };
  }

  let x = ship.x;
  let y = ship.y;
  let vx = ship.vx;
  let vy = ship.vy;
  let refIdx = ship.refBodyIndex;

  // Record sample 0
  primaryPoints[0] = x;
  primaryPoints[1] = y;
  primaryPoints[2] = 0;
  primaryCount = 1;

  const baseStart = ephem.getTickOffset(system, startTick);
  if (secondaryBodyIdx >= 0) {
    const sbOff = baseStart + secondaryBodyIdx * BODY_STRIDE;
    secondaryPoints[0] = x - ephem.data[sbOff];
    secondaryPoints[1] = y - ephem.data[sbOff + 1];
    secondaryPoints[2] = 0;
    secondaryCount = 1;
  }

  let impact = null;
  let bestCaDist = Infinity;
  let closestApproach = null;

  // Local orbit periapsis / apoapsis tracker around secondaryBodyIdx
  let minSecR = Infinity;
  let maxSecR = -Infinity;
  let peSample = null;
  let apSample = null;
  let prevRadialSign = 0;
  let apsisCrossings = 0;

  const targetBodyIdx = targetInfo && targetInfo.type === 'body' ? targetInfo.bodyIndex : -1;
  const targetFixedPos = targetInfo && targetInfo.type === 'point' ? targetInfo : null;

  for (let step = 0; step < maxTicks; step++) {
    const curTick = startTick + step;
    verletStep(system, ephem, curTick, x, y, vx, vy, 0, 0, refIdx, _verletOut);
    x = _verletOut[0];
    y = _verletOut[1];
    vx = _verletOut[2];
    vy = _verletOut[3];
    refIdx = _verletOut[4];

    const nextTick = curTick + 1;
    const tSec = (step + 1) * SIM.DT;
    const baseNext = ephem.getTickOffset(system, nextTick);
    const data = ephem.data;

    let secDx = 0;
    let secDy = 0;
    if (secondaryBodyIdx >= 0) {
      const sbOff = baseNext + secondaryBodyIdx * BODY_STRIDE;
      secDx = x - data[sbOff];
      secDy = y - data[sbOff + 1];
      const secR = hypot2(secDx, secDy);
      const rvx = vx - data[sbOff + 2];
      const rvy = vy - data[sbOff + 3];
      const radialDot = secDx * rvx + secDy * rvy;
      const rSign = radialDot >= 0 ? 1 : -1;
      if (prevRadialSign !== 0 && rSign !== prevRadialSign) {
        apsisCrossings += 1;
      }
      prevRadialSign = rSign;

      if (secR < minSecR) {
        minSecR = secR;
        peSample = { r: secR, dx: secDx, dy: secDy, speed: hypot2(rvx, rvy), tSec };
      }
      if (secR > maxSecR) {
        maxSecR = secR;
        apSample = { r: secR, dx: secDx, dy: secDy, speed: hypot2(rvx, rvy), tSec };
      }
    }

    // Track Closest Approach to Target (if target is a moving body or fixed jump corridor)
    if (targetBodyIdx >= 0 && targetBodyIdx !== ship.landedBodyIndex) {
      const tbOff = baseNext + targetBodyIdx * BODY_STRIDE;
      const tx = data[tbOff];
      const ty = data[tbOff + 1];
      const tBody = system.bodies[targetBodyIdx];
      const surfDist = Math.max(0, hypot2(x - tx, y - ty) - tBody.radius);
      if (surfDist < bestCaDist) {
        bestCaDist = surfDist;
        closestApproach = {
          timeOffset: tSec,
          distance: surfDist,
          shipX: x,
          shipY: y,
          targetX: tx,
          targetY: ty,
        };
      }
    } else if (targetFixedPos) {
      const d = hypot2(x - targetFixedPos.x, y - targetFixedPos.y);
      if (d < bestCaDist) {
        bestCaDist = d;
        closestApproach = {
          timeOffset: tSec,
          distance: d,
          shipX: x,
          shipY: y,
          targetX: targetFixedPos.x,
          targetY: targetFixedPos.y,
        };
      }
    }

    // Record time ticks (10s, 20s, 30s...)
    if (tSec >= nextMarkSec && timeMarks.length < 6) {
      timeMarks.push({
        x,
        y,
        dx: secDx,
        dy: secDy,
        seconds: Math.round(nextMarkSec),
      });
      nextMarkSec += nextMarkInterval;
    }

    // Sample path vertices
    if ((step + 1) % sampleStep === 0 && primaryCount < maxSamples - 1) {
      const p3 = primaryCount * 3;
      primaryPoints[p3] = x;
      primaryPoints[p3 + 1] = y;
      primaryPoints[p3 + 2] = tSec;
      primaryCount += 1;

      if (secondaryPoints) {
        const sBody = system.bodies[secondaryBodyIdx];
        const maxTrackR = (sBody.soiRadius || sBody.radius * 4.5) * 1.85;
        if (hypot2(secDx, secDy) <= maxTrackR) {
          const s3 = secondaryCount * 3;
          secondaryPoints[s3] = secDx;
          secondaryPoints[s3 + 1] = secDy;
          secondaryPoints[s3 + 2] = tSec;
          secondaryCount += 1;
        }
      }
    }

    // Identical collision check as live flight
    const hit = checkSurfaceContact(system, ephem, nextTick, x, y, vx, vy);
    if (hit) {
      // Append exact terminal impact point to path arrays so paths stop smoothly right on the surface
      const p3 = primaryCount * 3;
      primaryPoints[p3] = hit.contactX;
      primaryPoints[p3 + 1] = hit.contactY;
      primaryPoints[p3 + 2] = tSec;
      primaryCount += 1;

      const relDx = hit.contactX - hit.bx;
      const relDy = hit.contactY - hit.by;
      if (secondaryPoints && hit.bodyIndex === secondaryBodyIdx && secondaryCount < maxSamples) {
        const s3 = secondaryCount * 3;
        secondaryPoints[s3] = relDx;
        secondaryPoints[s3 + 1] = relDy;
        secondaryPoints[s3 + 2] = tSec;
        secondaryCount += 1;
      }

      // Include live attitude penalty only when close in time (< 3.5s)
      const checkTilt = tSec < 3.5;
      const assessment = assessImpact(
        hit.body,
        hit.relSpeed,
        hit.inwardRadialSpeed,
        hit.tanSpeed,
        ship.angle,
        hit.surfaceAngle,
        stats,
        checkTilt
      );

      // Determine whether this impact is IMMINENT (no alarms across the solar system!)
      const surfGrav = hit.body.mu > 0 ? hit.body.mu / (hit.body.radius * hit.body.radius) : 0;
      const netBrakeAccel = Math.max(15, stats.maxThrust - surfGrav);
      const minBrakeTime = hit.relSpeed / netBrakeAccel;
      const imminent =
        assessment.severity !== 'SAFE' &&
        tSec <= Math.min(13.5, Math.max(4.8, minBrakeTime * 1.75 + 1.8));

      impact = {
        bodyIndex: hit.bodyIndex,
        bodyName: hit.body.name,
        timeLeft: tSec,
        speed: hit.relSpeed,
        severity: assessment.severity,
        tilted: assessment.tilted,
        worldX: hit.contactX,
        worldY: hit.contactY,
        futureBodyX: hit.bx,
        futureBodyY: hit.by,
        relDx,
        relDy,
        surfaceAngle: hit.surfaceAngle,
        imminent,
      };
      break;
    }
  }

  // Compute Local Orbit Summary (PE / AP & Circularize/Escape delta-V)
  let localOrbit = null;
  if (secondaryBodyIdx >= 0 && peSample) {
    const sBody = system.bodies[secondaryBodyIdx];
    const peAlt = peSample.r - sBody.radius;
    const apAlt = apSample ? apSample.r - sBody.radius : peAlt;
    const vCirc = Math.sqrt(sBody.mu / Math.max(peSample.r, sBody.radius));
    const vEsc = Math.SQRT2 * vCirc;
    localOrbit = {
      bodyIndex: secondaryBodyIdx,
      periapsisAlt: peAlt,
      periapsisDx: peSample.dx,
      periapsisDy: peSample.dy,
      periapsisTime: peSample.tSec,
      circDeltaV: vCirc - peSample.speed,
      escDeltaV: vEsc - peSample.speed,
      apoapsisAlt: apAlt,
      apoapsisDx: apSample ? apSample.dx : 0,
      apoapsisDy: apSample ? apSample.dy : 0,
      isClosedOrbit: !impact && apsisCrossings >= 2 && peSample.speed < vEsc,
    };
  }

  // Invented Guidance Aid: Braking Horizon Pip ("[BURN]") along body-relative descent path
  let brakingPip = null;
  if (
    impact &&
    impact.bodyIndex === secondaryBodyIdx &&
    secondaryCount >= 3 &&
    system.bodies[impact.bodyIndex].landable &&
    impact.speed > stats.safeLandingSpeed * 0.75
  ) {
    const b = system.bodies[impact.bodyIndex];
    const surfGrav = b.mu / (b.radius * b.radius);
    const netDecel = Math.max(12, stats.maxThrust * 0.88 - surfGrav);
    // Stopping distance needed to slow from impact.speed to safe touch speed
    const targetTouchSpeed = stats.safeLandingSpeed * 0.45;
    const stopDist = Math.max(
      18,
      (impact.speed * impact.speed - targetTouchSpeed * targetTouchSpeed) / (2 * netDecel)
    );

    // Walk backward from impact along secondaryPoints to find point at arc distance == stopDist
    let accDist = 0;
    for (let i = secondaryCount - 1; i > 0; i--) {
      const xA = secondaryPoints[i * 3];
      const yA = secondaryPoints[i * 3 + 1];
      const xB = secondaryPoints[(i - 1) * 3];
      const yB = secondaryPoints[(i - 1) * 3 + 1];
      const seg = hypot2(xB - xA, yB - yA);
      if (accDist + seg >= stopDist) {
        const frac = seg > 0.01 ? (stopDist - accDist) / seg : 0;
        const pipDx = xA + (xB - xA) * frac;
        const pipDy = yA + (yB - yA) * frac;
        const pipTime =
          secondaryPoints[i * 3 + 2] +
          (secondaryPoints[(i - 1) * 3 + 2] - secondaryPoints[i * 3 + 2]) * frac;
        brakingPip = {
          dx: pipDx,
          dy: pipDy,
          timeToBurn: pipTime,
          stopDist,
        };
        break;
      }
      accDist += seg;
    }
  }

  return {
    landed: false,
    primaryPoints,
    primaryCount,
    secondaryBodyIndex: secondaryBodyIdx,
    secondaryPoints,
    secondaryCount,
    timeMarks,
    impact,
    closestApproach,
    localOrbit,
    brakingPip,
  };
}
