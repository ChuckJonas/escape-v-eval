/**
 * Deterministic fixed-timestep physics integrator, landing/takeoff solver,
 * gravitational dominance & SOI calculator, hazards, and exact trajectory predictor.
 */

import {
  BODY_KIND,
  FIXED_DT,
  GRAVITY_SOFTEN_FRAC,
  PREDICTION_STEPS_BASE,
  PREDICTION_STEPS_SCANNER,
  PREDICTION_STEP_STRIDE,
  SHIP_BASE,
} from './constants.js';
import { angleDiff, clamp, dot, hypot, wrapAngle } from './math.js';
import { evaluateSystemBodies, getBodyAcceleration } from './universe.js';
import { computeAutopilotCommand } from './upgrades.js';

/**
 * Computes Sphere of Influence (SOI) radius for a non-star body.
 */
export function getBodySoiRadius(system, bodyIndex) {
  const b = system.bodies[bodyIndex];
  if (b.kind === BODY_KIND.STAR || b.kind === BODY_KIND.BLACK_HOLE) {
    return system.escapeRadius;
  }
  if (b.parentIndex >= 0) {
    const parent = system.bodies[b.parentIndex];
    const ratio = Math.pow(b.mu / Math.max(parent.mu, 1), 0.36);
    return Math.max(b.radius * 3.0, Math.min(b.orbitRadius * 0.44, b.orbitRadius * ratio));
  }
  const ratio = Math.pow(b.mu / Math.max(system.centralMu, 1), 0.4);
  return Math.max(b.radius * 2.8, Math.min(b.orbitRadius * 0.45, b.orbitRadius * ratio));
}

/**
 * Determines the dominant gravitational reference body for Secondary Guidance and prograde/retrograde.
 * Picks the deepest/strongest local SOI body containing the ship, or highest g otherwise.
 */
export function findDominantBody(system, bodyStates, x, y) {
  let bestIdx = 0;
  let bestScore = -1;
  let nearestIdx = 0;
  let nearestAlt = Infinity;

  for (let i = 0; i < system.bodies.length; i++) {
    const b = system.bodies[i];
    const s = bodyStates[i];
    const d = hypot(x - s.x, y - s.y);
    const alt = d - b.radius;
    if (alt < nearestAlt) {
      nearestAlt = alt;
      nearestIdx = i;
    }

    const soi = getBodySoiRadius(system, i);
    if (b.kind !== BODY_KIND.STAR && b.kind !== BODY_KIND.BLACK_HOLE && d <= soi) {
      // Prefer tighter nested SOIs (moons/stations inside planets) when inside them
      const score = 1e9 / Math.max(soi, 1) + b.mu / Math.max(d * d, 1);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
  }

  if (bestScore < 0) {
    // Outside all planetary SOIs: strongest gravity (usually central star or closest binary star)
    let maxG = -1;
    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      const s = bodyStates[i];
      const d2 = Math.max((x - s.x) ** 2 + (y - s.y) ** 2, b.radius * b.radius);
      const g = b.mu / d2;
      if (g > maxG) {
        maxG = g;
        bestIdx = i;
      }
    }
  }

  const domBody = system.bodies[bestIdx];
  const domState = bodyStates[bestIdx];
  const domDist = hypot(x - domState.x, y - domState.y);
  const domSoi = getBodySoiRadius(system, bestIdx);
  const nearBody = system.bodies[nearestIdx];
  const nearState = bodyStates[nearestIdx];

  return {
    domIndex: bestIdx,
    domBody,
    domState,
    domDist,
    domSoi,
    nearestIndex: nearestIdx,
    nearestBody: nearBody,
    nearestState: nearState,
    nearestAlt,
  };
}

/**
 * Computes gravitational + slipstream acceleration at (x, y, t) given pre-evaluated bodyStates.
 * Writes result into `out` to avoid allocations in tight prediction loops.
 */
export function computeWorldAccel(system, bodyStates, t, x, y, out) {
  let ax = 0;
  let ay = 0;
  const bodies = system.bodies;

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const s = bodyStates[i];
    const dx = s.x - x;
    const dy = s.y - y;
    const r2 = dx * dx + dy * dy;
    const r = Math.sqrt(r2);

    // Smooth gravity cutoff for distant non-star bodies prevents fixed-rail sibling perturbation
    let weight = 1;
    if (b.kind !== BODY_KIND.STAR && b.kind !== BODY_KIND.BLACK_HOLE) {
      const soi = b.soiRadius || (b.soiRadius = getBodySoiRadius(system, i));
      const innerCut = b.kind === BODY_KIND.GAS_GIANT ? soi * 1.45 : soi * 1.25;
      const outerCut = b.kind === BODY_KIND.GAS_GIANT ? soi * 2.35 : soi * 1.95;
      if (r >= outerCut) continue;
      if (r > innerCut) {
        const u = (r - innerCut) / (outerCut - innerCut);
        weight = 1 - u * u * (3 - 2 * u);
      }
    }

    const minR = b.radius * GRAVITY_SOFTEN_FRAC;
    const effR2 = r2 > minR * minR ? r2 : minR * minR;
    const invR = 1 / Math.sqrt(effR2);
    const invR3 = invR * invR * invR;
    const factor = b.mu * weight * invR3;
    ax += dx * factor;
    ay += dy * factor;
  }

  // Slipstream accelerator rings (outer-system fast travel corridors)
  const slips = system.hazards?.slipstreams;
  if (slips && slips.length > 0) {
    for (let i = 0; i < slips.length; i++) {
      const sl = slips[i];
      const ang = sl.phase0 + sl.omega * t;
      const sx = Math.cos(ang) * sl.orbitRadius;
      const sy = Math.sin(ang) * sl.orbitRadius;
      const dx = x - sx;
      const dy = y - sy;
      if (dx * dx + dy * dy <= sl.radius * sl.radius) {
        const dirAng = sl.radialBoost ? ang : ang + Math.PI * 0.5;
        ax += Math.cos(dirAng) * sl.accel;
        ay += Math.sin(dirAng) * sl.accel;
      }
    }
  }

  out.ax = ax;
  out.ay = ay;
}

/**
 * Classifies an impact as SAFE, RISKY, or FATAL along with estimated hull damage.
 */
export function classifyImpact(body, relSpeed, tiltFromUp, currentHull, specs) {
  if (!body.landable) {
    return { status: 'FATAL', damage: Math.max(currentHull, 999), reason: `Impacted ${body.name}` };
  }

  if (relSpeed <= specs.safeLandingSpeed && tiltFromUp <= specs.safeTiltRad) {
    return { status: 'SAFE', damage: 0, reason: 'Safe touchdown' };
  }

  let damage = 0;
  if (relSpeed > specs.safeLandingSpeed) {
    damage += (relSpeed - specs.safeLandingSpeed) * 0.95;
  }
  if (tiltFromUp > specs.safeTiltRad) {
    damage += (tiltFromUp - specs.safeTiltRad) * 52;
  }
  damage = Math.max(8, Math.round(damage));

  if (
    damage >= currentHull ||
    relSpeed > specs.riskyLandingSpeed * 1.32 ||
    tiltFromUp > 1.38
  ) {
    return { status: 'FATAL', damage: Math.max(damage, currentHull), reason: `Fatal impact on ${body.name}` };
  }

  if (relSpeed <= specs.riskyLandingSpeed && tiltFromUp <= specs.riskyTiltRad) {
    return { status: 'RISKY', damage, reason: `Hard landing on ${body.name}` };
  }

  return { status: 'RISKY', damage, reason: `Rough impact on ${body.name}` };
}

/**
 * Creates initial ship state landed safely on Haven's pad.
 */
export function createInitialShip(system, simTime, specs) {
  const bodies = evaluateSystemBodies(system, simTime);
  const havenIdx = system.bodies.findIndex((b) => b.name === 'Haven');
  const idx = havenIdx >= 0 ? havenIdx : Math.min(1, system.bodies.length - 1);
  const body = system.bodies[idx];
  const bs = bodies[idx];
  const padAngle = body.station ? body.station.padAngle : -Math.PI * 0.5;
  const standoff = body.radius + SHIP_BASE.landOffset;
  const nx = Math.cos(padAngle);
  const ny = Math.sin(padAngle);

  return {
    x: bs.x + nx * standoff,
    y: bs.y + ny * standoff,
    vx: bs.vx,
    vy: bs.vy,
    prevX: bs.x + nx * standoff,
    prevY: bs.y + ny * standoff,
    angle: padAngle,
    prevAngle: padAngle,
    omega: 0,
    enginePower: 0,
    rcsTorqueRatio: 0, // [-1..1] for rendering proportional RCS flames
    rcsNozzleDir: 0, // -1 left/ccw, +1 right/cw
    stabilizerOn: true,
    stabilizerCooldown: 0,
    autopilotOn: false,
    fuel: specs.maxFuel,
    hull: specs.maxHull,
    landedBodyId: body.id,
    landedAngle: padAngle,
    landedOnPad: Boolean(body.station),
    liftoffIgnoreBodyId: null,
    liftoffGrace: 0,
    inSlipstream: false,
    activeHazard: null,
    alive: true,
    deathReason: '',
  };
}

/**
 * Advances ship & world by one exact FIXED_DT step using Velocity Verlet.
 * Returns events array (e.g. liftoff, landed, damaged, died, debrisHit).
 */
export function stepPhysicsTick(system, ship, input, simTime, specs, dt = FIXED_DT) {
  const events = [];
  if (!ship.alive) return events;

  ship.prevX = ship.x;
  ship.prevY = ship.y;
  ship.prevAngle = ship.angle;
  if (ship.liftoffGrace > 0) {
    ship.liftoffGrace = Math.max(0, ship.liftoffGrace - dt);
    if (ship.liftoffGrace === 0) ship.liftoffIgnoreBodyId = null;
  }

  const states0 = evaluateSystemBodies(system, simTime);
  const domInfo = findDominantBody(system, states0, ship.x, ship.y);

  // Autopilot computation (strictly real physics inputs: targetAngle & throttle)
  let autoCmd = { active: false, targetAngle: ship.angle, throttle: 0 };
  if (specs.hasAutopilot && ship.autopilotOn && !ship.landedBodyId) {
    autoCmd = computeAutopilotCommand(ship, domInfo.domBody, domInfo.domState, specs);
  }

  // --- 1. Handle Main Engine Throttle ---
  const wantsThrust = (input.thrust || autoCmd.throttle > 0.02) && ship.fuel > 0;
  if (wantsThrust) {
    if (input.thrust) {
      ship.enginePower = Math.min(1, ship.enginePower + dt / SHIP_BASE.engineRampUpTime);
    } else {
      const targetP = clamp(autoCmd.throttle, 0, 1);
      if (ship.enginePower < targetP) {
        ship.enginePower = Math.min(targetP, ship.enginePower + dt / SHIP_BASE.engineRampUpTime);
      } else {
        ship.enginePower = Math.max(targetP, ship.enginePower - dt * 6);
      }
    }
    const fuelUsed = SHIP_BASE.fuelBurnRate * ship.enginePower * dt;
    ship.fuel = Math.max(0, ship.fuel - fuelUsed);
    if (ship.fuel === 0) {
      ship.enginePower = 0;
      events.push({ type: 'fuel_empty' });
    }
  } else {
    // Immediate cut on release
    ship.enginePower = 0;
  }

  // --- 2. Handle Attitude / RCS Control ---
  const turnDir = (input.turnRight ? 1 : 0) - (input.turnLeft ? 1 : 0);
  const emergencyRcsScale = ship.fuel > 0 ? 1 : 0.35; // Reaction wheels keep minimal attitude authority when dry
  let torqueApplied = 0;

  if (turnDir !== 0) {
    // Manual turning overrides prograde/retrograde/stabilizer
    ship.stabilizerCooldown = SHIP_BASE.stabilizerDelay;
    const alpha = turnDir * specs.rcsAccel * emergencyRcsScale;
    ship.omega = clamp(ship.omega + alpha * dt, -SHIP_BASE.maxManualSpin, SHIP_BASE.maxManualSpin);
    torqueApplied = turnDir;
  } else if (!ship.landedBodyId && (input.prograde || input.retrograde || autoCmd.active)) {
    // Track velocity relative to dominant body (or autopilot target vector)
    const vxRel = ship.vx - domInfo.domState.vx;
    const vyRel = ship.vy - domInfo.domState.vy;
    const relSpd = hypot(vxRel, vyRel);

    let desiredAngle = null;
    if (autoCmd.active) {
      desiredAngle = autoCmd.targetAngle;
    } else if (relSpd > 1.5) {
      desiredAngle = Math.atan2(vyRel, vxRel) + (input.retrograde ? Math.PI : 0);
    }

    if (desiredAngle !== null) {
      const err = angleDiff(desiredAngle, ship.angle);
      const maxAlpha = specs.rcsAccel * 1.25 * emergencyRcsScale;
      const brakeLimit = Math.sqrt(2 * maxAlpha * Math.abs(err) * 0.82);
      const desiredOmega = clamp(Math.sign(err) * Math.min(Math.abs(err) * 8.0, brakeLimit), -4.6, 4.6);
      const alphaReq = (desiredOmega - ship.omega) * 14.0;
      const alpha = clamp(alphaReq, -maxAlpha, maxAlpha);
      ship.omega += alpha * dt;
      torqueApplied = alpha / Math.max(maxAlpha, 1);
    } else if (ship.stabilizerOn) {
      torqueApplied = applyStabilizer(ship, specs.stabilizerAccel * emergencyRcsScale, dt);
    }
    ship.stabilizerCooldown = 0;
  } else {
    // Stabilizer acts shortly after releasing turn keys (and on release of prograde/retrograde)
    if (ship.stabilizerOn) {
      if (ship.stabilizerCooldown > 0) {
        ship.stabilizerCooldown = Math.max(0, ship.stabilizerCooldown - dt);
      } else if (Math.abs(ship.omega) > SHIP_BASE.stabilizerStopEpsilon) {
        torqueApplied = applyStabilizer(ship, specs.stabilizerAccel * emergencyRcsScale, dt);
      } else {
        ship.omega = 0;
      }
    }
  }

  ship.rcsTorqueRatio = clamp(Math.abs(torqueApplied), 0, 1);
  ship.rcsNozzleDir = Math.abs(torqueApplied) > 0.04 ? Math.sign(torqueApplied) : 0;
  ship.angle = wrapAngle(ship.angle + ship.omega * dt);

  // --- 3. Landed State & Takeoff Check ---
  if (ship.landedBodyId) {
    const bIdx = system.bodies.findIndex((b) => b.id === ship.landedBodyId);
    if (bIdx < 0) {
      ship.landedBodyId = null;
    } else {
      const body = system.bodies[bIdx];
      const bs0 = states0[bIdx];
      const nx = Math.cos(ship.landedAngle);
      const ny = Math.sin(ship.landedAngle);

      // Keep landed tilt safely bounded on surface struts
      const tilt = angleDiff(ship.angle, ship.landedAngle);
      if (Math.abs(tilt) > 0.48) {
        ship.angle = wrapAngle(ship.landedAngle + Math.sign(tilt) * 0.48);
        ship.omega = 0;
      }

      if (ship.enginePower > 0) {
        const gravOut = { ax: 0, ay: 0 };
        computeWorldAccel(system, states0, simTime, ship.x, ship.y, gravOut);
        const bodyAcc = getBodyAcceleration(system, bIdx, simTime);
        const thrustAx = Math.cos(ship.angle) * ship.enginePower * specs.thrustAccel;
        const thrustAy = Math.sin(ship.angle) * ship.enginePower * specs.thrustAccel;
        const relAx = gravOut.ax - bodyAcc.ax + thrustAx;
        const relAy = gravOut.ay - bodyAcc.ay + thrustAy;
        const radialNet = dot(relAx, relAy, nx, ny);

        if (radialNet > 1.5) {
          // Clean liftoff! Compute exact next-tick state with outward separation
          ship.landedBodyId = null;
          ship.landedOnPad = false;
          ship.liftoffIgnoreBodyId = body.id;
          ship.liftoffGrace = 0.14;

          const states1 = evaluateSystemBodies(system, simTime + dt);
          const bs1 = states1[bIdx];
          const standoff = body.radius + SHIP_BASE.landOffset;
          // Integrate position and velocity relative to moving body frame so all sides behave identically
          const relStepDist = 0.5 * radialNet * dt * dt + 0.35;
          const tangAx = relAx - radialNet * nx;
          const tangAy = relAy - radialNet * ny;
          ship.x = bs1.x + nx * (standoff + relStepDist) + 0.5 * tangAx * dt * dt;
          ship.y = bs1.y + ny * (standoff + relStepDist) + 0.5 * tangAy * dt * dt;
          ship.vx = bs1.vx + relAx * dt;
          ship.vy = bs1.vy + relAy * dt;
          events.push({ type: 'liftoff', body });
          return events;
        }
      }

      // Remain cleanly anchored to moving body at end of tick
      const states1 = evaluateSystemBodies(system, simTime + dt);
      const bs1 = states1[bIdx];
      const standoff = body.radius + SHIP_BASE.landOffset;
      ship.x = bs1.x + nx * standoff;
      ship.y = bs1.y + ny * standoff;
      ship.vx = bs1.vx;
      ship.vy = bs1.vy;
      ship.inSlipstream = false;
      ship.activeHazard = null;
      return events;
    }
  }

  // --- 4. Free-Flight Velocity Verlet Integration ---
  const a0 = { ax: 0, ay: 0 };
  computeWorldAccel(system, states0, simTime, ship.x, ship.y, a0);
  const thrustAx = Math.cos(ship.angle) * ship.enginePower * specs.thrustAccel;
  const thrustAy = Math.sin(ship.angle) * ship.enginePower * specs.thrustAccel;
  const totalAx0 = a0.ax + thrustAx;
  const totalAy0 = a0.ay + thrustAy;

  const nextX = ship.x + ship.vx * dt + 0.5 * totalAx0 * dt * dt;
  const nextY = ship.y + ship.vy * dt + 0.5 * totalAy0 * dt * dt;

  const t1 = simTime + dt;
  const states1 = evaluateSystemBodies(system, t1);
  const a1 = { ax: 0, ay: 0 };
  computeWorldAccel(system, states1, t1, nextX, nextY, a1);
  const totalAx1 = a1.ax + thrustAx;
  const totalAy1 = a1.ay + thrustAy;

  ship.x = nextX;
  ship.y = nextY;
  ship.vx += 0.5 * (totalAx0 + totalAx1) * dt;
  ship.vy += 0.5 * (totalAy0 + totalAy1) * dt;

  // Slipstream visual flag
  ship.inSlipstream = false;
  if (system.hazards?.slipstreams) {
    for (const sl of system.hazards.slipstreams) {
      const ang = sl.phase0 + sl.omega * t1;
      const sx = Math.cos(ang) * sl.orbitRadius;
      const sy = Math.sin(ang) * sl.orbitRadius;
      if ((ship.x - sx) ** 2 + (ship.y - sy) ** 2 <= sl.radius * sl.radius) {
        ship.inSlipstream = true;
        break;
      }
    }
  }

  // --- 5. Surface Collision / Landing Detection ---
  for (let i = 0; i < system.bodies.length; i++) {
    const b = system.bodies[i];
    const bs = states1[i];
    const dx = ship.x - bs.x;
    const dy = ship.y - bs.y;
    const dist = hypot(dx, dy);
    const hitRadius = b.radius + SHIP_BASE.collisionRadius;

    if (dist <= hitRadius) {
      const nx = dx / Math.max(dist, 1e-4);
      const ny = dy / Math.max(dist, 1e-4);
      const vRelX = ship.vx - bs.vx;
      const vRelY = ship.vy - bs.vy;
      const vDotN = dot(vRelX, vRelY, nx, ny);

      // Never collide on the frame we are actively separating outward on liftoff
      if (ship.liftoffIgnoreBodyId === b.id && vDotN >= -0.5) {
        continue;
      }
      // If slightly grazing while already moving outward cleanly, allow escape
      if (vDotN > 2.5 && dist > hitRadius - 2.5) {
        continue;
      }

      const relSpeed = hypot(vRelX, vRelY);
      const surfaceNormalAngle = Math.atan2(ny, nx);
      const tiltFromUp = Math.abs(angleDiff(ship.angle, surfaceNormalAngle));
      const impact = classifyImpact(b, relSpeed, tiltFromUp, ship.hull, specs);

      if (impact.status === 'FATAL') {
        ship.hull = 0;
        ship.alive = false;
        ship.deathReason = impact.reason;
        events.push({ type: 'destroyed', body: b, impact });
        return events;
      }

      if (impact.damage > 0) {
        ship.hull = Math.max(0, ship.hull - impact.damage);
        events.push({ type: 'hard_landing', body: b, damage: impact.damage });
        if (ship.hull <= 0) {
          ship.alive = false;
          ship.deathReason = impact.reason;
          events.push({ type: 'destroyed', body: b, impact });
          return events;
        }
      }

      // Touchdown & settle on surface
      const standoff = b.radius + SHIP_BASE.landOffset;
      ship.landedBodyId = b.id;
      ship.landedAngle = surfaceNormalAngle;
      ship.x = bs.x + nx * standoff;
      ship.y = bs.y + ny * standoff;
      ship.vx = bs.vx;
      ship.vy = bs.vy;
      ship.omega = 0;
      ship.enginePower = 0;
      ship.angle = surfaceNormalAngle;

      let onPad = false;
      if (b.station) {
        const padDiff = Math.abs(angleDiff(surfaceNormalAngle, b.station.padAngle));
        onPad = padDiff <= 0.24;
      }
      ship.landedOnPad = onPad;
      events.push({
        type: 'landed',
        body: b,
        severity: impact.damage > 0 ? 'risky' : 'safe',
        onPad,
      });
      return events;
    }
  }

  // --- 6. Environmental Hazards (Heat, Radiation, Debris) ---
  ship.activeHazard = null;
  let hazardDps = 0;

  // Star/black hole corona heat
  for (let i = 0; i < system.bodies.length; i++) {
    const b = system.bodies[i];
    if (b.coronaRadius && b.heatDamage) {
      const bs = states1[i];
      const d = hypot(ship.x - bs.x, ship.y - bs.y);
      if (d < b.coronaRadius) {
        const intensity = clamp((b.coronaRadius - d) / Math.max(b.coronaRadius - b.radius, 1), 0.15, 1.4);
        hazardDps += b.heatDamage * intensity;
        ship.activeHazard = b.kind === BODY_KIND.BLACK_HOLE ? 'TIDAL RADIATION' : 'SOLAR HEAT';
      }
    }
  }

  const rCenter = hypot(ship.x, ship.y);
  if (system.hazards?.heatZones) {
    for (const hz of system.hazards.heatZones) {
      if (rCenter < hz.radius) {
        hazardDps += hz.dps * (1 - rCenter / hz.radius * 0.5);
        ship.activeHazard = hz.label.toUpperCase();
      }
    }
  }
  if (system.hazards?.radiationBelts) {
    for (const rb of system.hazards.radiationBelts) {
      if (rCenter >= rb.innerRadius && rCenter <= rb.outerRadius) {
        hazardDps += rb.dps;
        ship.activeHazard = rb.label.toUpperCase();
      }
    }
  }

  if (hazardDps > 0) {
    const dmg = hazardDps * specs.hazardDamageMultiplier * dt;
    ship.hull = Math.max(0, ship.hull - dmg);
    if (ship.hull <= 0) {
      ship.alive = false;
      ship.deathReason = `Lost to ${ship.activeHazard || 'environmental hazard'}`;
      events.push({ type: 'destroyed', body: null });
      return events;
    }
  }

  // Solar & atmosphere fuel siphon upgrade
  if (specs.hasSiphon && ship.fuel < specs.maxFuel) {
    let siphonRate = 0;
    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      const bs = states1[i];
      const d = hypot(ship.x - bs.x, ship.y - bs.y);
      if (b.kind === BODY_KIND.STAR && d < b.coronaRadius * 1.45) {
        siphonRate = Math.max(siphonRate, 2.4);
      } else if (b.kind === BODY_KIND.GAS_GIANT && d < b.radius * 1.65) {
        siphonRate = Math.max(siphonRate, 4.2);
      }
    }
    if (siphonRate > 0) {
      ship.fuel = Math.min(specs.maxFuel, ship.fuel + siphonRate * dt);
    }
  }

  // Debris belt physical impacts
  if (system.hazards?.debrisRings) {
    for (const ring of system.hazards.debrisRings) {
      if (Math.abs(rCenter - ring.orbitRadius) <= ring.width) {
        for (const rock of ring.rocks) {
          const ang = rock.angle0 + ring.omega * t1;
          const rx = Math.cos(ang) * (ring.orbitRadius + rock.radialJitter);
          const ry = Math.sin(ang) * (ring.orbitRadius + rock.radialJitter);
          const d = hypot(ship.x - rx, ship.y - ry);
          if (d <= rock.size + SHIP_BASE.collisionRadius) {
            if (specs.hasDeflector && ship.fuel >= 3.5) {
              ship.fuel -= 3.5;
              // Deflect ship away slightly
              const nx = (ship.x - rx) / Math.max(d, 1);
              const ny = (ship.y - ry) / Math.max(d, 1);
              ship.x = rx + nx * (rock.size + SHIP_BASE.collisionRadius + 3);
              ship.y = ry + ny * (rock.size + SHIP_BASE.collisionRadius + 3);
              ship.vx += nx * 24;
              ship.vy += ny * 24;
              events.push({ type: 'debris_deflected' });
            } else {
              const dmg = 22;
              ship.hull = Math.max(0, ship.hull - dmg);
              const nx = (ship.x - rx) / Math.max(d, 1);
              const ny = (ship.y - ry) / Math.max(d, 1);
              ship.x = rx + nx * (rock.size + SHIP_BASE.collisionRadius + 4);
              ship.y = ry + ny * (rock.size + SHIP_BASE.collisionRadius + 4);
              ship.vx += nx * 38;
              ship.vy += ny * 38;
              events.push({ type: 'debris_hit', damage: dmg });
              if (ship.hull <= 0) {
                ship.alive = false;
                ship.deathReason = 'Shattered by orbital debris';
                events.push({ type: 'destroyed', body: null });
                return events;
              }
            }
          }
        }
      }
    }
  }

  return events;
}

function applyStabilizer(ship, accel, dt) {
  const maxStep = accel * dt;
  if (Math.abs(ship.omega) <= maxStep) {
    const ratio = ship.omega !== 0 ? -Math.sign(ship.omega) * Math.min(1, Math.abs(ship.omega) / maxStep) : 0;
    ship.omega = 0;
    return ratio;
  }
  const dir = -Math.sign(ship.omega);
  ship.omega += dir * maxStep;
  return dir;
}

/**
 * Predicts exact future coast trajectory using identical Velocity Verlet steps.
 * Returns primary path, body-relative secondary path, time ticks, closest approach,
 * AP/PE orbital nodes, slingshot delta-V gain, and exact surface impact prediction.
 */
export function predictTrajectory(system, ship, simTime, target, specs) {
  const statesNow = evaluateSystemBodies(system, simTime);
  const domNow = findDominantBody(system, statesNow, ship.x, ship.y);
  const hasSecondary = domNow.domBody.kind !== BODY_KIND.STAR && domNow.domBody.kind !== BODY_KIND.BLACK_HOLE;

  if (ship.landedBodyId || !ship.alive) {
    return {
      primaryPoints: [],
      secondaryPoints: [],
      timeTicks: [],
      domNow,
      hasSecondary,
      impact: null,
      cpa: null,
      secondaryStats: null,
      slingshotBonus: 0,
      brakingInfo: null,
    };
  }

  const maxSteps = specs.hasScannerMk2 ? PREDICTION_STEPS_SCANNER : PREDICTION_STEPS_BASE;
  const dt = FIXED_DT;

  let px = ship.x;
  let py = ship.y;
  let pvx = ship.vx;
  let pvy = ship.vy;
  let t = simTime;

  const primaryPoints = [{ x: px, y: py, t }];
  const secondaryPoints = hasSecondary
    ? [{ x: px - domNow.domState.x, y: py - domNow.domState.y, t }]
    : [];
  const timeTicks = [];

  // Next fixed time mark aligned to multiples of 10s (and 5s near start) so marks stay rock-steady
  let nextTickTime = Math.ceil((simTime + 0.01) / 5) * 5;
  if (nextTickTime - simTime < 1.2) nextTickTime += 5;

  let states0 = evaluateSystemBodies(system, simTime);
  let bufA = states0.map((s) => ({ ...s }));
  let bufB = states0.map((s) => ({ ...s }));
  states0 = bufA;
  const a0 = { ax: 0, ay: 0 };
  const a1 = { ax: 0, ay: 0 };

  let impact = null;
  let bestTargetDist = Infinity;
  let cpa = null;

  // Secondary orbit statistics
  let minDomAlt = domNow.domDist - domNow.domBody.radius;
  let maxDomAlt = minDomAlt;
  let peNode = null;
  let apNode = null;

  // Slingshot tracking: compare entry speed vs exit speed after non-star flyby
  const initialSolarSpeed = hypot(pvx, pvy);
  let maxSolarGain = 0;

  // Pre-lookup target index if target is a body or salvage
  const targetBodyIdx = target?.kind === 'body'
    ? system.bodies.findIndex((b) => b.id === target.bodyId)
    : -1;
  const targetSalvage = target?.kind === 'salvage'
    ? system.salvageNodes.find((s) => s.id === target.salvageId)
    : null;

  const checkTargetAt = (curX, curY, curT, curStates) => {
    if (!target) return;
    let tx = 0;
    let ty = 0;
    let tRad = 0;
    if (targetBodyIdx >= 0) {
      tx = curStates[targetBodyIdx].x;
      ty = curStates[targetBodyIdx].y;
      tRad = system.bodies[targetBodyIdx].radius;
    } else if (targetSalvage) {
      const ang = targetSalvage.phase0 + targetSalvage.omega * curT;
      tx = Math.cos(ang) * targetSalvage.orbitRadius;
      ty = Math.sin(ang) * targetSalvage.orbitRadius;
      tRad = 20;
    } else if (target.kind === 'sector') {
      // Closest point on escape boundary along ship direction
      const r = hypot(curX, curY);
      const dEdge = Math.abs(system.escapeRadius - r);
      if (dEdge < bestTargetDist) {
        bestTargetDist = dEdge;
        const ang = Math.atan2(curY, curX);
        cpa = {
          dist: dEdge,
          timeToCpa: curT - simTime,
          shipX: curX,
          shipY: curY,
          targetX: Math.cos(ang) * system.escapeRadius,
          targetY: Math.sin(ang) * system.escapeRadius,
        };
      }
      return;
    } else {
      return;
    }

    const centerDist = hypot(curX - tx, curY - ty);
    const surfDist = Math.max(0, centerDist - tRad);
    if (surfDist < bestTargetDist) {
      bestTargetDist = surfDist;
      cpa = {
        dist: surfDist,
        centerDist,
        timeToCpa: curT - simTime,
        shipX: curX,
        shipY: curY,
        targetX: tx,
        targetY: ty,
      };
    }
  };

  checkTargetAt(px, py, t, states0);

  for (let step = 1; step <= maxSteps; step++) {
    computeWorldAccel(system, states0, t, px, py, a0);
    const nx = px + pvx * dt + 0.5 * a0.ax * dt * dt;
    const ny = py + pvy * dt + 0.5 * a0.ay * dt * dt;

    const t1 = simTime + step * dt;
    const states1 = evaluateSystemBodies(system, t1, bufB);
    computeWorldAccel(system, states1, t1, nx, ny, a1);

    const nvx = pvx + 0.5 * (a0.ax + a1.ax) * dt;
    const nvy = pvy + 0.5 * (a0.ay + a1.ay) * dt;

    // Check surface impact against all bodies
    let hitBodyIdx = -1;
    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      const bs = states1[i];
      const dx = nx - bs.x;
      const dy = ny - bs.y;
      const hitR = b.radius + SHIP_BASE.collisionRadius;
      if (dx * dx + dy * dy <= hitR * hitR) {
        // Ignore immediate outward clearance if somehow inside grace
        if (ship.liftoffIgnoreBodyId === b.id && step <= 8) {
          const vDotN = dot(nvx - bs.vx, nvy - bs.vy, dx, dy);
          if (vDotN >= 0) continue;
        }
        hitBodyIdx = i;
        break;
      }
    }

    if (hitBodyIdx >= 0) {
      const b = system.bodies[hitBodyIdx];
      const bs = states1[hitBodyIdx];
      const dx = nx - bs.x;
      const dy = ny - bs.y;
      const d = Math.max(hypot(dx, dy), 1e-4);
      const normX = dx / d;
      const normY = dy / d;
      const surfX = bs.x + normX * (b.radius + SHIP_BASE.collisionRadius);
      const surfY = bs.y + normY * (b.radius + SHIP_BASE.collisionRadius);

      const relVx = nvx - bs.vx;
      const relVy = nvy - bs.vy;
      const impactSpeed = hypot(relVx, relVy);
      const surfNormAng = Math.atan2(normY, normX);
      const predAngle = ship.stabilizerOn ? ship.angle : wrapAngle(ship.angle + ship.omega * (t1 - simTime));
      const tiltFromUp = Math.abs(angleDiff(predAngle, surfNormAng));
      const classification = classifyImpact(b, impactSpeed, tiltFromUp, ship.hull, specs);

      primaryPoints.push({ x: surfX, y: surfY, t: t1 });
      if (hasSecondary) {
        const dbs = states1[domNow.domIndex];
        secondaryPoints.push({ x: surfX - dbs.x, y: surfY - dbs.y, t: t1 });
      }

      impact = {
        bodyIndex: hitBodyIdx,
        bodyId: b.id,
        bodyName: b.name,
        isDomBody: hitBodyIdx === domNow.domIndex,
        timeToImpact: t1 - simTime,
        worldX: surfX,
        worldY: surfY,
        relOffsetX: normX * b.radius,
        relOffsetY: normY * b.radius,
        bodyFutureX: bs.x,
        bodyFutureY: bs.y,
        impactSpeed,
        tiltFromUp,
        classification,
      };
      checkTargetAt(surfX, surfY, t1, states1);
      break;
    }

    px = nx;
    py = ny;
    pvx = nvx;
    pvy = nvy;
    t = t1;
    // Swap pre-allocated buffers
    const tmpBuf = bufA;
    bufA = bufB;
    bufB = tmpBuf;
    states0 = bufA;

    checkTargetAt(px, py, t, states1);

    // Track secondary PE/AP relative to dominant body
    if (hasSecondary) {
      const dbs = states1[domNow.domIndex];
      const rx = px - dbs.x;
      const ry = py - dbs.y;
      const alt = hypot(rx, ry) - domNow.domBody.radius;
      if (alt < minDomAlt) {
        minDomAlt = alt;
        peNode = { x: rx, y: ry, alt, t };
      }
      if (alt > maxDomAlt) {
        maxDomAlt = alt;
        apNode = { x: rx, y: ry, alt, t };
      }
    }

    // Track gravity-assist solar speed boost outside inner star well
    if (step % 8 === 0) {
      const rFromStar = hypot(px, py);
      if (rFromStar > 500) {
        const spd = hypot(pvx, pvy);
        if (spd - initialSolarSpeed > maxSolarGain) {
          maxSolarGain = spd - initialSolarSpeed;
        }
      }
    }

    // Steady absolute-time ticks
    if (t >= nextTickTime) {
      timeTicks.push({
        x: px,
        y: py,
        dtLabel: `+${Math.round(t - simTime)}s`,
        secX: hasSecondary ? px - states1[domNow.domIndex].x : 0,
        secY: hasSecondary ? py - states1[domNow.domIndex].y : 0,
      });
      nextTickTime += t - simTime < 20 ? 5 : 10;
    }

    if (step % PREDICTION_STEP_STRIDE === 0 || step === maxSteps) {
      primaryPoints.push({ x: px, y: py, t });
      if (hasSecondary) {
        const dbs = states1[domNow.domIndex];
        secondaryPoints.push({ x: px - dbs.x, y: py - dbs.y, t });
      }
    }
  }

  // Secondary orbit diagnostics (V_circ, V_esc, escape check)
  let secondaryStats = null;
  if (hasSecondary) {
    const r = Math.max(domNow.domDist, domNow.domBody.radius);
    const vCirc = Math.sqrt(domNow.domBody.mu / r);
    const vEsc = Math.sqrt((2 * domNow.domBody.mu) / r);
    const vxRel = ship.vx - domNow.domState.vx;
    const vyRel = ship.vy - domNow.domState.vy;
    const vRel = hypot(vxRel, vyRel);
    const nx = (ship.x - domNow.domState.x) / Math.max(domNow.domDist, 1);
    const ny = (ship.y - domNow.domState.y) / Math.max(domNow.domDist, 1);
    const vVert = dot(vxRel, vyRel, nx, ny);
    const vHoriz = Math.sqrt(Math.max(0, vRel * vRel - vVert * vVert));
    secondaryStats = {
      vRel,
      vVert,
      vHoriz,
      vCirc,
      vEsc,
      isEscaping: vRel >= vEsc,
      minAlt: minDomAlt,
      maxAlt: maxDomAlt,
      peNode,
      apNode,
    };
  }

  // Suicide-burn / braking estimate if impact predicted
  let brakingInfo = null;
  if (impact) {
    const burnTime = impact.impactSpeed / Math.max(specs.thrustAccel, 1);
    const margin = impact.timeToImpact - burnTime;
    brakingInfo = {
      burnTime,
      margin,
      urgent: margin < 1.8 && impact.classification.status !== 'SAFE',
    };
  }

  return {
    primaryPoints,
    secondaryPoints,
    timeTicks,
    domNow,
    hasSecondary,
    impact,
    cpa,
    secondaryStats,
    slingshotBonus: maxSolarGain > 16 ? Math.round(maxSolarGain) : 0,
    brakingInfo,
  };
}
