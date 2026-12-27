// Shared RK4 orbital integrator, dominant-body SOI selector with hysteresis,
// swept moving-body collision detection, landing safety grading, and
// optional physics-based flight assists (Auto-Brake & Circularize).

import {
  getBodyState,
  getBodyAcceleration,
  computeGravity,
  getBeltRockPos,
} from './universe.js';
import { BASE_SHIP, getShipMass } from './upgrades.js';
import { clamp, wrapAngle, dot, cross } from './math.js';

export const FIXED_DT = 1 / 120;

// Exact derivative for ship motion in world coordinates at time `t`.
// Used identically by BOTH live physics and the trajectory predictor!
function shipAccel(system, x, y, t, thrustAx, thrustAy) {
  const g = computeGravity(system, x, y, t);
  return { ax: g.ax + thrustAx, ay: g.ay + thrustAy };
}

// One RK4 step of duration `dt` keeping thrust acceleration constant over the step.
export function rk4Step(system, x, y, vx, vy, t, dt, thrustAx = 0, thrustAy = 0) {
  const half = dt * 0.5;

  const k1a = shipAccel(system, x, y, t, thrustAx, thrustAy);
  const k1x = vx;
  const k1y = vy;

  const k2x = vx + k1a.ax * half;
  const k2y = vy + k1a.ay * half;
  const k2a = shipAccel(system, x + k1x * half, y + k1y * half, t + half, thrustAx, thrustAy);

  const k3x = vx + k2a.ax * half;
  const k3y = vy + k2a.ay * half;
  const k3a = shipAccel(system, x + k2x * half, y + k2y * half, t + half, thrustAx, thrustAy);

  const k4x = vx + k3a.ax * dt;
  const k4y = vy + k3a.ay * dt;
  const k4a = shipAccel(system, x + k3x * dt, y + k3y * dt, t + dt, thrustAx, thrustAy);

  const s = dt / 6;
  return {
    x: x + s * (k1x + 2 * k2x + 2 * k3x + k4x),
    y: y + s * (k1y + 2 * k2y + 2 * k3y + k4y),
    vx: vx + s * (k1a.ax + 2 * k2a.ax + 2 * k3a.ax + k4a.ax),
    vy: vy + s * (k1a.ay + 2 * k2a.ay + 2 * k3a.ay + k4a.ay),
  };
}

// Determine whether the ship is inside a child body's SOI, with hysteresis so
// the reference frame never flickers on boundaries.
export function selectDominantBody(system, x, y, t, prevBodyId = null) {
  const bodies = system.bodies;
  const prev = prevBodyId ? system.bodyById[prevBodyId] : null;
  let best = null;
  let bestRadius = Infinity;

  // Prefer the smallest-SOI non-star body whose sphere contains the ship.
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.kind === 'star' || b.kind === 'blackhole' || b.kind === 'pulsar') continue;
    const bs = getBodyState(system, b, t);
    const d = Math.hypot(x - bs.x, y - bs.y);
    const thresh = prev && prev.id === b.id ? b.soiRadius * 1.12 : b.soiRadius * 0.96;
    if (d < thresh && b.soiRadius < bestRadius) {
      best = b;
      bestRadius = b.soiRadius;
    }
  }

  if (best) return best;

  // Otherwise pick the central body with the strongest gravitational pull (relevant for binaries).
  let strongest = bodies[0];
  let strongestPull = -1;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.kind !== 'star' && b.kind !== 'blackhole' && b.kind !== 'pulsar') continue;
    const bs = getBodyState(system, b, t);
    const d2 = (x - bs.x) * (x - bs.x) + (y - bs.y) * (y - bs.y);
    const pull = b.mu / Math.max(1, d2);
    if (pull > strongestPull) {
      strongestPull = pull;
      strongest = b;
    }
  }
  return strongest;
}

export function isStarLike(body) {
  return body && (body.kind === 'star' || body.kind === 'blackhole' || body.kind === 'pulsar');
}

// Reference frame origin & velocity for prograde/retrograde and orbital readouts.
// For single-star or multi-body solar space, reference is the star system barycenter (0, 0).
export function getReferenceFrame(system, dominantBody, t) {
  if (dominantBody && !isStarLike(dominantBody)) {
    const bs = getBodyState(system, dominantBody, t);
    return {
      isLocal: true,
      id: dominantBody.id,
      name: dominantBody.name,
      body: dominantBody,
      x: bs.x,
      y: bs.y,
      vx: bs.vx,
      vy: bs.vy,
      mu: dominantBody.mu,
    };
  }
  return {
    isLocal: false,
    id: 'sys',
    name: system.name,
    body: null,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    mu: system.totalCentralMu,
  };
}

// Find the closest body to (x, y) at time `t` by surface altitude.
export function findNearestBody(system, x, y, t) {
  let best = system.bodies[0];
  let bestAlt = Infinity;
  let bestDist = Infinity;
  let bestState = null;

  for (let i = 0; i < system.bodies.length; i++) {
    const b = system.bodies[i];
    const bs = getBodyState(system, b, t);
    const d = Math.hypot(x - bs.x, y - bs.y);
    const alt = d - b.radius;
    if (alt < bestAlt) {
      bestAlt = alt;
      bestDist = d;
      best = b;
      bestState = bs;
    }
  }
  return { body: best, state: bestState, dist: bestDist, altitude: bestAlt };
}

// Classify landing/impact safety given speed, tilt, landability, and ship stats.
export function gradeImpact(body, impactSpeed, tiltError, stats) {
  if (!body || !body.landable) {
    return { level: 'fatal', label: body && body.lethal ? 'LETHAL' : 'CRUSH', damage: 9999 };
  }
  if (impactSpeed <= stats.safeLandSpeed && (tiltError === null || tiltError <= stats.safeLandTilt)) {
    return { level: 'safe', label: 'SAFE', damage: 0 };
  }
  if (impactSpeed <= stats.riskyLandSpeed && (tiltError === null || tiltError <= stats.riskyLandTilt)) {
    const speedFrac = clamp((impactSpeed - stats.safeLandSpeed) / Math.max(1, stats.riskyLandSpeed - stats.safeLandSpeed), 0, 1);
    const tiltFrac = tiltError === null ? 0 : clamp((tiltError - stats.safeLandTilt) / Math.max(0.05, stats.riskyLandTilt - stats.safeLandTilt), 0, 1);
    const severity = Math.max(speedFrac, tiltFrac);
    const damage = Math.round(6 + severity * 34);
    return { level: 'risky', label: 'RISKY', damage };
  }
  const overSpeed = Math.max(0, impactSpeed - stats.riskyLandSpeed);
  const fatalTilt = tiltError !== null && tiltError > stats.riskyLandTilt;
  // Severe high-speed slams or upside-down crashes destroy the hull immediately;
  // slightly-over-risky hits deal crushing damage.
  const damage = fatalTilt && impactSpeed > 16
    ? Math.round(75 + impactSpeed * 2.1)
    : Math.round(58 + overSpeed * 3.8);
  return { level: 'fatal', label: 'FATAL', damage };
}

// Swept linear check between ship motion and a moving body surface over [t0, t1]
// Finds earliest contact fraction u in [0, 1] where distance reaches body.radius + shipRad.
export function findSweptCollision(system, x0, y0, x1, y1, t0, t1, body, shipRad) {
  const b0 = getBodyState(system, body, t0);
  const b1 = getBodyState(system, body, t1);
  const r0x = x0 - b0.x;
  const r0y = y0 - b0.y;
  const r1x = x1 - b1.x;
  const r1y = y1 - b1.y;
  const dx = r1x - r0x;
  const dy = r1y - r0y;
  const targetR = body.radius + shipRad;
  const targetR2 = targetR * targetR;

  const startD2 = r0x * r0x + r0y * r0y;
  if (startD2 <= targetR2) {
    return { hit: true, u: 0, rx: r0x, ry: r0y, bState: b0 };
  }

  const a = dx * dx + dy * dy;
  if (a < 1e-12) return { hit: false };
  const b = 2 * (r0x * dx + r0y * dy);
  const c = startD2 - targetR2;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return { hit: false };
  const u = (-b - Math.sqrt(disc)) / (2 * a);
  if (u >= 0 && u <= 1) {
    const bt = t0 + (t1 - t0) * u;
    const bs = getBodyState(system, body, bt);
    const sx = x0 + (x1 - x0) * u;
    const sy = y0 + (y1 - y0) * u;
    return { hit: true, u, rx: sx - bs.x, ry: sy - bs.y, bState: bs, t: bt, sx, sy };
  }
  return { hit: false };
}

// Compute Keplerian orbital elements relative to a body (or system barycenter).
export function computeOrbitElements(rx, ry, rvx, rvy, mu, bodyRadius = 0) {
  const r = Math.hypot(rx, ry);
  const v2 = rvx * rvx + rvy * rvy;
  if (r < 1e-3 || mu < 1e-3) {
    return { state: 'UNKNOWN', ecc: 0, apoapsis: null, periapsis: null, period: null, speed: Math.sqrt(v2) };
  }
  const h = cross(rx, ry, rvx, rvy); // specific angular momentum (signed)
  const energy = 0.5 * v2 - mu / r;
  const eccSq = Math.max(0, 1 + (2 * energy * h * h) / (mu * mu));
  const ecc = Math.sqrt(eccSq);

  if (Math.abs(energy) < 1e-3 || ecc >= 0.999) {
    const rp = (h * h) / (mu * (1 + ecc));
    return {
      state: 'ESCAPE',
      ecc,
      semiMajor: null,
      apoapsis: null,
      periapsis: rp - bodyRadius,
      period: null,
      speed: Math.sqrt(v2),
    };
  }

  const a = -mu / (2 * energy);
  const rp = a * (1 - ecc);
  const ra = a > 0 ? a * (1 + ecc) : null;
  const period = a > 0 ? Math.PI * 2 * Math.sqrt((a * a * a) / mu) : null;
  let state = 'ORBIT';
  if (a < 0) state = 'ESCAPE';
  else if (rp - bodyRadius < BASE_SHIP.landingRadius) state = 'SUBORBITAL';

  return {
    state,
    ecc,
    semiMajor: a,
    apoapsis: ra !== null ? ra - bodyRadius : null,
    periapsis: rp - bodyRadius,
    period,
    speed: Math.sqrt(v2),
  };
}

// Check if a point is inside a pulsar's sweeping radiation beam and not shadowed by a planet/moon!
export function isInPulsarBeam(system, body, shipX, shipY, t) {
  if (body.kind !== 'pulsar') return false;
  const bs = getBodyState(system, body, t);
  const dx = shipX - bs.x;
  const dy = shipY - bs.y;
  const d = Math.hypot(dx, dy);
  if (d > body.beamRange || d < body.radius) return false;

  const beamAngle = body.beamSpeed * t;
  const shipAngle = Math.atan2(dy, dx);
  const err1 = Math.abs(wrapAngle(shipAngle - beamAngle));
  const err2 = Math.abs(wrapAngle(shipAngle - (beamAngle + Math.PI)));
  if (Math.min(err1, err2) > body.beamHalfWidth) return false;

  // Check planetary eclipse/shadow cover!
  const nx = dx / d;
  const ny = dy / d;
  for (let i = 0; i < system.bodies.length; i++) {
    const other = system.bodies[i];
    if (other.id === body.id || other.kind === 'star' || other.kind === 'blackhole' || other.kind === 'pulsar') continue;
    const os = getBodyState(system, other, t);
    const ox = os.x - bs.x;
    const oy = os.y - bs.y;
    const proj = ox * nx + oy * ny;
    if (proj <= 0 || proj >= d) continue;
    const perp = Math.abs(ox * (-ny) + oy * nx);
    if (perp < other.radius * 0.96) return false; // Safely shadowed!
  }
  return true;
}

// Compute environmental hazard rates (heat buildup, radiation damage) & solar scoop gain.
export function computeEnvironment(system, ship, stats, t) {
  let heatIn = 0;
  let radRate = 0;
  let scoopRate = 0;
  let inShadow = false;
  let inBeam = false;

  for (let i = 0; i < system.bodies.length; i++) {
    const b = system.bodies[i];
    const bs = getBodyState(system, b, t);
    const dx = ship.x - bs.x;
    const dy = ship.y - bs.y;
    const d = Math.hypot(dx, dy);

    if (b.heatRadius && d < b.heatRadius) {
      // Check if another planet eclipses star heat!
      let occluded = false;
      if (isStarLike(b)) {
        const nx = dx / Math.max(1, d);
        const ny = dy / Math.max(1, d);
        for (let j = 0; j < system.bodies.length; j++) {
          const p = system.bodies[j];
          if (p.id === b.id || isStarLike(p)) continue;
          const ps = getBodyState(system, p, t);
          const ox = ps.x - bs.x;
          const oy = ps.y - bs.y;
          const proj = ox * nx + oy * ny;
          if (proj > 0 && proj < d) {
            const perp = Math.abs(ox * (-ny) + oy * nx);
            if (perp < p.radius * 0.98) {
              occluded = true;
              inShadow = true;
              break;
            }
          }
        }
      }
      if (!occluded) {
        const frac = clamp(1 - (d - b.radius) / Math.max(1, b.heatRadius - b.radius), 0, 1);
        heatIn += b.heatIntensity * frac * frac * (1 - stats.heatResist);
      }
    }

    if (b.radRadius && d < b.radRadius) {
      const frac = clamp(1 - (d - b.radius) / Math.max(1, b.radRadius - b.radius), 0, 1);
      radRate += b.radIntensity * frac * (1 - stats.radResist);
    }

    if (b.kind === 'pulsar' && isInPulsarBeam(system, b, ship.x, ship.y, t)) {
      inBeam = true;
      radRate += 19 * (1 - stats.radResist);
    }

    if (stats.solarScoopRate > 0 && b.scoopRadius && d < b.scoopRadius * 1.9) {
      const nearFrac = clamp(1 - (d - b.radius) / Math.max(1, b.scoopRadius * 1.9 - b.radius), 0.18, 1);
      scoopRate += stats.solarScoopRate * (0.25 + 1.9 * nearFrac * nearFrac);
    }
  }

  return { heatIn, radRate, scoopRate, inShadow, inBeam };
}

// Check collision with debris belt rocks. Returns rock hit info or null.
export function checkDebrisCollision(system, ship, t) {
  for (let b = 0; b < system.debrisBelts.length; b++) {
    const belt = system.debrisBelts[b];
    const rCenter = Math.hypot(ship.x, ship.y);
    if (rCenter < belt.innerR - 26 || rCenter > belt.outerR + 26) continue;
    for (let i = 0; i < belt.rocks.length; i++) {
      const rock = belt.rocks[i];
      const rp = getBeltRockPos(belt, rock, t);
      const d = Math.hypot(ship.x - rp.x, ship.y - rp.y);
      if (d < rock.size + BASE_SHIP.landingRadius - 2) {
        return { belt, rock, pos: rp, dist: d };
      }
    }
  }
  return null;
}

// Helper for optional physics-only flight assists (Lander OS [B] & Kepler OS [O]).
// They NEVER mutate position or velocity directly — they only output desired controls
// (turnDir / targetAngle / desireThrust) that drive the REAL RCS and main engine!
export function computeAutopilotInput(assistMode, system, ship, stats, dominantBody, t) {
  if (!assistMode || ship.state !== 'flying' || ship.fuel <= 0.01) {
    return null;
  }

  const ref = getReferenceFrame(system, dominantBody, t);
  const rx = ship.x - ref.x;
  const ry = ship.y - ref.y;
  const rvx = ship.vx - ref.vx;
  const rvy = ship.vy - ref.vy;
  const r = Math.hypot(rx, ry);
  const speed = Math.hypot(rvx, rvy);

  if (assistMode === 'brake' && stats.hasLanderOs) {
    if (!ref.isLocal || !dominantBody.landable) {
      // In open space, kill relative drift gently
      if (speed < 1.2) return { done: true, label: 'HALTED' };
      return {
        targetAngle: Math.atan2(-rvy, -rvx),
        fireWhenAligned: true,
        throttleCap: clamp(speed / 22, 0.25, 1),
        label: 'BRAKING',
      };
    }
    const alt = Math.max(0, r - dominantBody.radius - BASE_SHIP.landingRadius);
    const nx = rx / Math.max(1, r);
    const ny = ry / Math.max(1, r);
    const vRad = dot(rvx, rvy, nx, ny);
    const vTan = cross(nx, ny, rvx, rvy);
    const maxA = stats.thrustForce / getShipMass(stats, ship.fuel);
    const localG = dominantBody.mu / Math.max(1, r * r);
    const netDecel = Math.max(4, maxA - localG);

    // If going up strongly or high up moving sideways, point retrograde
    const targetSpeed = Math.max(6, Math.min(stats.safeLandSpeed * 0.65, alt * 0.45 + 5));
    const stopDist = (speed * speed) / (2 * netDecel);

    if (vRad < -2 && alt < stopDist * 1.45 + 22) {
      // Burn retrograde biased upright when nearly vertical!
      const retroAngle = Math.atan2(-rvy, -rvx);
      const upAngle = Math.atan2(ny, nx);
      const blend = Math.abs(vTan) < 5 && alt < 35 ? 0.65 : 0.12;
      const desired = wrapAngle(retroAngle + wrapAngle(upAngle - retroAngle) * blend);
      const needBurn = speed > targetSpeed || alt < 18;
      return {
        targetAngle: desired,
        fireWhenAligned: needBurn,
        throttleCap: needBurn ? clamp((speed - targetSpeed * 0.5) / 14, 0.28, 1) : 0,
        label: alt < 30 ? 'FINAL' : 'AUTO-BRAKE',
      };
    }
    // Coast down pointing upright/retrograde waiting for burn window
    const waitAngle = speed > 6 ? Math.atan2(-rvy, -rvx) : Math.atan2(ny, nx);
    return {
      targetAngle: waitAngle,
      fireWhenAligned: false,
      throttleCap: 0,
      label: 'ARMED',
    };
  }

  if (assistMode === 'circularize' && stats.hasKeplerOs && ref.isLocal) {
    const vCirc = Math.sqrt(dominantBody.mu / Math.max(1, r));
    const nx = rx / Math.max(1, r);
    const ny = ry / Math.max(1, r);
    // Prograde tangent vector (keep current orbit direction)
    const h = cross(rx, ry, rvx, rvy);
    const sign = h >= 0 ? 1 : -1;
    const tx = -ny * sign;
    const ty = nx * sign;
    const dvx = tx * vCirc - rvx;
    const dvy = ty * vCirc - rvy;
    const dvMag = Math.hypot(dvx, dvy);
    if (dvMag < 1.5) {
      return { done: true, label: 'CIRCULAR' };
    }
    return {
      targetAngle: Math.atan2(dvy, dvx),
      fireWhenAligned: true,
      throttleCap: clamp(dvMag / 16, 0.22, 1),
      label: 'CIRCULARIZING',
    };
  }

  return null;
}

// Advance ship physics by one fixed timestep `dt` using exact shared RK4 integration.
// Returns an event descriptor list (liftoff, landed, impact, destroyed, debrisHit, boostRing, etc.).
export function stepShipPhysics(system, ship, stats, input, dt, t) {
  const events = [];
  if (ship.state === 'destroyed') return events;

  // --- Controls (turn, stabilizer, pro/retrograde, optional autopilot) ---
  let turnCmd = 0;
  if (input.left) turnCmd -= 1;
  if (input.right) turnCmd += 1;

  const autoCmd = !turnCmd && !input.prograde && !input.retrograde && !input.thrust
    ? computeAutopilotInput(ship.assistMode, system, ship, stats, ship.dominantBody, t)
    : null;

  if (autoCmd && autoCmd.done) {
    ship.assistMode = null;
    events.push({ type: 'assistDone', label: autoCmd.label });
  }

  // Track pro/retro hold so releasing them hands control back to stabilizer
  const holdingOrient = Boolean(input.prograde || input.retrograde);
  if (ship.wasHoldingOrient && !holdingOrient) {
    ship.orientStabilizeLatch = true;
  }
  ship.wasHoldingOrient = holdingOrient;
  if (turnCmd !== 0) {
    ship.orientStabilizeLatch = false;
  }

  // Clear RCS flame state (for accurate nozzle rendering!)
  ship.rcsPower = 0; // -1..+1 (negative = CCW/left turn torque, positive = CW/right turn torque)

  let desiredThrust = input.thrust ? 1 : 0;

  if (ship.state === 'landed') {
    const body = system.bodyById[ship.landedBodyId];
    const bs = getBodyState(system, body, t);
    const surfAngle = ship.landedAngle;
    const nx = Math.cos(surfAngle);
    const ny = Math.sin(surfAngle);

    // Keep ship pinned precisely to moving body's surface & orbital velocity
    ship.x = bs.x + nx * (body.radius + BASE_SHIP.landingRadius);
    ship.y = bs.y + ny * (body.radius + BASE_SHIP.landingRadius);
    ship.vx = bs.vx;
    ship.vy = bs.vy;
    ship.angle = surfAngle;
    ship.omega = 0;
    ship.dominantBody = body;

    // Slight gentle engine spool-up when Space is held
    if (desiredThrust > 0 && ship.fuel > 0.01) {
      ship.throttle = Math.min(1, ship.throttle + BASE_SHIP.throttleRampUp * dt);
      const mass = getShipMass(stats, ship.fuel);
      const thrustA = (stats.thrustForce * ship.throttle) / mass;
      const fx = Math.cos(ship.angle);
      const fy = Math.sin(ship.angle);
      const grav = computeGravity(system, ship.x, ship.y, t);
      const bodyAcc = getBodyAcceleration(system, body, t);
      const netRadialA = (fx * thrustA + grav.ax - bodyAcc.ax) * nx + (fy * thrustA + grav.ay - bodyAcc.ay) * ny;

      // Consume fuel while spooling on pad
      ship.fuel = Math.max(0, ship.fuel - stats.fuelBurnRate * ship.throttle * dt);

      if (netRadialA > 0.15) {
        // Clean liftoff! Transition to flying with exact body surface velocity; NO teleport!
        ship.state = 'flying';
        ship.landedBodyId = null;
        ship.liftoffBodyId = body.id;
        ship.liftoffGrace = 0.65;
        ship.assistMode = null;
        events.push({ type: 'liftoff', body });

        // Execute the exact first RK4 step immediately using thrust from the exact surface contact
        const next = rk4Step(system, ship.x, ship.y, ship.vx, ship.vy, t, dt, fx * thrustA, fy * thrustA);
        ship.x = next.x;
        ship.y = next.y;
        ship.vx = next.vx;
        ship.vy = next.vy;
      }
    } else {
      ship.throttle = Math.max(0, ship.throttle - BASE_SHIP.throttleRampDown * dt);
    }

    // Cool down quickly on cool planets
    ship.heat = Math.max(0, ship.heat - stats.heatDissipation * 1.4 * dt);
    if (stats.solarScoopRate > 0 && ship.fuel < stats.maxFuel) {
      const env = computeEnvironment(system, ship, stats, t);
      ship.fuel = Math.min(stats.maxFuel, ship.fuel + env.scoopRate * 0.5 * dt);
    }
    return events;
  }

  // --- Flying State ---
  const ref = getReferenceFrame(system, ship.dominantBody, t);
  let targetAngle = null;
  if (input.prograde || input.retrograde) {
    const rvx = ship.vx - ref.vx;
    const rvy = ship.vy - ref.vy;
    const rSpeed = Math.hypot(rvx, rvy);
    if (rSpeed > 0.6) {
      const pro = Math.atan2(rvy, rvx);
      targetAngle = input.prograde ? pro : wrapAngle(pro + Math.PI);
    }
  } else if (autoCmd && autoCmd.targetAngle !== null && autoCmd.targetAngle !== undefined) {
    targetAngle = autoCmd.targetAngle;
  }

  const rcsAvailable = true; // Emergency cold-gas keeps ship steerable even at 0 main fuel!
  const fuelFactor = ship.fuel > 0 ? 1 : 0.62;
  const rcsAccel = stats.rcsAccel * fuelFactor;

  if (turnCmd !== 0 && rcsAvailable) {
    ship.timeSinceTurn = 0;
    ship.omega = clamp(ship.omega + turnCmd * rcsAccel * dt, -stats.rcsMaxOmega, stats.rcsMaxOmega);
    ship.rcsPower = turnCmd;
    if (ship.fuel > 0.5) {
      ship.fuel = Math.max(0.5, ship.fuel - stats.rcsFuelRate * dt);
    }
  } else if (targetAngle !== null && rcsAvailable) {
    const err = wrapAngle(targetAngle - ship.angle);
    // PD controller using real bounded RCS acceleration!
    const kp = 10.5;
    const kd = 5.4;
    const desiredAccel = clamp(err * kp - ship.omega * kd, -rcsAccel, rcsAccel);
    if (Math.abs(err) < 0.008 && Math.abs(ship.omega) < 0.03) {
      ship.omega = 0;
      ship.angle = targetAngle;
      ship.rcsPower = 0;
    } else {
      ship.omega = clamp(ship.omega + desiredAccel * dt, -stats.rcsMaxOmega, stats.rcsMaxOmega);
      ship.rcsPower = clamp(desiredAccel / rcsAccel, -1, 1);
      if (ship.fuel > 0.5) {
        ship.fuel = Math.max(0.5, ship.fuel - stats.rcsFuelRate * Math.abs(ship.rcsPower) * dt);
      }
    }
    ship.timeSinceTurn = 0;
  } else {
    ship.timeSinceTurn += dt;
    const stabActive = ship.stabilizerOn || ship.orientStabilizeLatch;
    if (stabActive && ship.timeSinceTurn >= (ship.orientStabilizeLatch ? 0 : BASE_SHIP.stabilizerDelay)) {
      if (Math.abs(ship.omega) > 0.012) {
        const stopDir = ship.omega > 0 ? -1 : 1;
        const dv = rcsAccel * 1.15 * dt;
        if (Math.abs(ship.omega) <= dv) {
          ship.rcsPower = clamp((stopDir * Math.abs(ship.omega)) / (rcsAccel * dt + 1e-6), -1, 1) * 0.4;
          ship.omega = 0;
          ship.orientStabilizeLatch = false;
        } else {
          ship.omega += stopDir * dv;
          ship.rcsPower = stopDir * clamp(Math.abs(ship.omega) * 1.4, 0.25, 1);
        }
      } else {
        ship.omega = 0;
        ship.orientStabilizeLatch = false;
      }
    }
  }

  ship.angle = wrapAngle(ship.angle + ship.omega * dt);

  // Autopilot thrust gating (only fires when roughly aligned!)
  let throttleTarget = desiredThrust;
  if (autoCmd && !autoCmd.done && autoCmd.fireWhenAligned) {
    const err = autoCmd.targetAngle !== null ? Math.abs(wrapAngle(autoCmd.targetAngle - ship.angle)) : 0;
    if (err < 0.26) {
      throttleTarget = autoCmd.throttleCap;
    }
  }

  // Main engine spooling & fuel consumption
  if (throttleTarget > 0 && ship.fuel > 0.001) {
    if (throttleTarget > ship.throttle) {
      ship.throttle = Math.min(throttleTarget, ship.throttle + BASE_SHIP.throttleRampUp * dt);
    } else {
      ship.throttle = Math.max(throttleTarget, ship.throttle - BASE_SHIP.throttleRampDown * dt * 0.5);
    }
    const burn = stats.fuelBurnRate * ship.throttle * dt;
    if (burn > ship.fuel) {
      ship.throttle *= ship.fuel / burn;
      ship.fuel = 0;
      events.push({ type: 'fuelEmpty' });
    } else {
      ship.fuel -= burn;
    }
  } else {
    ship.throttle = Math.max(0, ship.throttle - BASE_SHIP.throttleRampDown * dt);
  }

  // Compute thrust acceleration vector
  const mass = getShipMass(stats, ship.fuel);
  const thrustMag = ship.fuel > 0 || ship.throttle > 0.01 ? (stats.thrustForce * ship.throttle) / mass : 0;
  const tax = Math.cos(ship.angle) * thrustMag;
  const tay = Math.sin(ship.angle) * thrustMag;

  const prevX = ship.x;
  const prevY = ship.y;
  const next = rk4Step(system, ship.x, ship.y, ship.vx, ship.vy, t, dt, tax, tay);
  ship.x = next.x;
  ship.y = next.y;
  ship.vx = next.vx;
  ship.vy = next.vy;

  // Liftoff grace countdown
  if (ship.liftoffGrace > 0) {
    ship.liftoffGrace = Math.max(0, ship.liftoffGrace - dt);
    const lb = system.bodyById[ship.liftoffBodyId];
    if (lb) {
      const lbs = getBodyState(system, lb, t + dt);
      const alt = Math.hypot(ship.x - lbs.x, ship.y - lbs.y) - lb.radius - BASE_SHIP.landingRadius;
      if (alt > 8) {
        ship.liftoffGrace = 0;
        ship.liftoffBodyId = null;
      }
    } else {
      ship.liftoffGrace = 0;
      ship.liftoffBodyId = null;
    }
  }

  // --- Swept Collision Detection Against All Moving Bodies ---
  for (let i = 0; i < system.bodies.length; i++) {
    const body = system.bodies[i];
    const hit = findSweptCollision(system, prevX, prevY, ship.x, ship.y, t, t + dt, body, BASE_SHIP.landingRadius);
    if (!hit.hit) continue;

    // Never collide with the body we are actively lifting away from!
    if (ship.liftoffGrace > 0 && ship.liftoffBodyId === body.id) {
      const bsNow = getBodyState(system, body, t + dt);
      const rx = ship.x - bsNow.x;
      const ry = ship.y - bsNow.y;
      const dist = Math.hypot(rx, ry);
      const nx = rx / Math.max(1e-6, dist);
      const ny = ry / Math.max(1e-6, dist);
      const vRad = (ship.vx - bsNow.vx) * nx + (ship.vy - bsNow.vy) * ny;
      if (vRad >= -0.8) {
        continue;
      }
    }

    const bs = hit.bState;
    const surfAngle = Math.atan2(hit.ry, hit.rx);
    const nx = Math.cos(surfAngle);
    const ny = Math.sin(surfAngle);
    const rvx = ship.vx - bs.vx;
    const rvy = ship.vy - bs.vy;
    const vImpact = Math.hypot(rvx, rvy);
    const tiltErr = Math.abs(wrapAngle(ship.angle - surfAngle));
    const grade = gradeImpact(body, vImpact, tiltErr, stats);

    if (grade.damage > 0) {
      ship.hull = Math.max(0, ship.hull - grade.damage);
      ship.damageFlash = 1.0;
    }

    if (!body.landable || ship.hull <= 0) {
      ship.state = 'destroyed';
      ship.hull = 0;
      ship.throttle = 0;
      ship.deathReason = body.lethal
        ? `Lost in ${body.name}`
        : !body.landable
          ? `Crushed in ${body.name}'s storms`
          : `Hard impact on ${body.name} (${Math.round(vImpact)} m/s)`;
      events.push({ type: 'destroyed', body, grade, speed: vImpact, tiltErr });
      return events;
    }

    // Touchdown! On slippery ice moons, keep a bit of bounce/slide only visually,
    // settle upright on pad/surface if surviving impact.
    ship.state = 'landed';
    ship.landedBodyId = body.id;
    ship.landedAngle = surfAngle;
    ship.x = bs.x + nx * (body.radius + BASE_SHIP.landingRadius);
    ship.y = bs.y + ny * (body.radius + BASE_SHIP.landingRadius);
    ship.vx = bs.vx;
    ship.vy = bs.vy;
    ship.angle = surfAngle;
    ship.omega = 0;
    ship.throttle = 0;
    ship.assistMode = null;
    ship.dominantBody = body;
    events.push({ type: 'landed', body, grade, speed: vImpact, tiltErr });
    return events;
  }

  // --- Update Dominant Body (with hysteresis) ---
  const nextDom = selectDominantBody(system, ship.x, ship.y, t + dt, ship.dominantBody ? ship.dominantBody.id : null);
  if (!ship.dominantBody || nextDom.id !== ship.dominantBody.id) {
    const prevName = ship.dominantBody ? ship.dominantBody.name : system.name;
    ship.dominantBody = nextDom;
    events.push({ type: 'refChanged', from: prevName, to: nextDom.name, body: nextDom });
  }

  // --- Hazards (Heat, Radiation, Pulsar Beams) & Solar Scoop ---
  const env = computeEnvironment(system, ship, stats, t + dt);
  ship.envHeat = env.heatIn;
  ship.envRad = env.radRate;
  ship.inShadow = env.inShadow;
  ship.inBeam = env.inBeam;
  ship.scoopRate = env.scoopRate;

  if (env.heatIn > 0.2) {
    ship.heat = Math.min(125, ship.heat + env.heatIn * dt);
  } else {
    ship.heat = Math.max(0, ship.heat - stats.heatDissipation * dt);
  }
  if (ship.heat > 100) {
    const heatDmg = (ship.heat - 80) * 0.42 * dt;
    ship.hull = Math.max(0, ship.hull - heatDmg);
    ship.damageFlash = Math.max(ship.damageFlash, 0.35);
    if (ship.hull <= 0) {
      ship.state = 'destroyed';
      ship.deathReason = 'Thermal hull breach';
      events.push({ type: 'destroyed', body: null, grade: { label: 'HEAT' }, speed: 0 });
      return events;
    }
  }

  if (env.radRate > 0.2) {
    ship.hull = Math.max(0, ship.hull - env.radRate * dt);
    ship.damageFlash = Math.max(ship.damageFlash, 0.25);
    if (ship.hull <= 0) {
      ship.state = 'destroyed';
      ship.deathReason = env.inBeam ? 'Vaporized by pulsar beam' : 'Radiation hull failure';
      events.push({ type: 'destroyed', body: null, grade: { label: 'RAD' }, speed: 0 });
      return events;
    }
  }

  if (env.scoopRate > 0 && ship.fuel < stats.maxFuel) {
    ship.fuel = Math.min(stats.maxFuel, ship.fuel + env.scoopRate * dt);
  }

  // --- Debris Belt Collisions ---
  if (ship.debrisCooldown > 0) {
    ship.debrisCooldown = Math.max(0, ship.debrisCooldown - dt);
  } else {
    const dHit = checkDebrisCollision(system, ship, t + dt);
    if (dHit) {
      const dmg = Math.max(4, Math.round(dHit.belt.damage * (1 - stats.hullTier * 0.14)));
      ship.hull = Math.max(0, ship.hull - dmg);
      ship.damageFlash = 0.9;
      ship.debrisCooldown = 0.65;
      // Realistic slight momentum deflection away from rock center
      const nx = (ship.x - dHit.pos.x) / Math.max(1, dHit.dist);
      const ny = (ship.y - dHit.pos.y) / Math.max(1, dHit.dist);
      ship.vx += nx * 12;
      ship.vy += ny * 12;
      events.push({ type: 'debrisHit', damage: dmg });
      if (ship.hull <= 0) {
        ship.state = 'destroyed';
        ship.deathReason = 'Shredded by orbital debris';
        events.push({ type: 'destroyed', body: null, grade: { label: 'DEBRIS' }, speed: 0 });
        return events;
      }
    }
  }

  // --- Transit Boost Rings (for fast, joyful travel across wider systems!) ---
  if (ship.boostCooldown > 0) {
    ship.boostCooldown = Math.max(0, ship.boostCooldown - dt);
  } else {
    for (let i = 0; i < system.boostRings.length; i++) {
      const ring = system.boostRings[i];
      const angle = ring.meanAnomaly0 + ring.meanMotion * (t + dt) * ring.orbitDir;
      const rx = Math.cos(angle) * ring.orbitRadius;
      const ry = Math.sin(angle) * ring.orbitRadius;
      if (Math.hypot(ship.x - rx, ship.y - ry) < ring.width * 0.62) {
        const vMag = Math.hypot(ship.vx, ship.vy);
        const dirX = vMag > 4 ? ship.vx / vMag : -Math.sin(angle) * ring.orbitDir;
        const dirY = vMag > 4 ? ship.vy / vMag : Math.cos(angle) * ring.orbitDir;
        ship.vx += dirX * ring.boostDv;
        ship.vy += dirY * ring.boostDv;
        ship.boostCooldown = 3.0;
        events.push({ type: 'boostRing', ring, dv: ring.boostDv });
        break;
      }
    }
  }

  // --- Slingshot Assist Detection (rewarding genuine unpowered gravity assists!) ---
  if (!isStarLike(ship.dominantBody)) {
    const domSpeed = Math.hypot(ship.vx, ship.vy);
    const bsDom = getBodyState(system, ship.dominantBody, t + dt);
    const domAlt = Math.hypot(ship.x - bsDom.x, ship.y - bsDom.y) - ship.dominantBody.radius;
    const radialVel = ((ship.vx - bsDom.vx) * (ship.x - bsDom.x) + (ship.vy - bsDom.vy) * (ship.y - bsDom.y)) / Math.max(1, domAlt + ship.dominantBody.radius);

    // Never count a takeoff burn or a powered maneuver as a gravity assist!
    if (ship.liftoffGrace > 0 || ship.throttle > 0.02 || domAlt < 18) {
      ship.slingTrackId = ship.dominantBody.id;
      ship.slingEntrySpeed = null; // Invalidated until entering a new body unpowered
      ship.slingMinAlt = domAlt;
      ship.slingRewarded = true;
    } else if (ship.slingTrackId !== ship.dominantBody.id) {
      // Only arm slingshot detection when approaching a body from outside (radialVel < 0)
      ship.slingTrackId = ship.dominantBody.id;
      ship.slingEntrySpeed = radialVel < -2 ? domSpeed : null;
      ship.slingMinAlt = domAlt;
      ship.slingRewarded = false;
    } else if (ship.slingEntrySpeed !== null && !ship.slingRewarded) {
      ship.slingMinAlt = Math.min(ship.slingMinAlt, domAlt);
      const gain = domSpeed - ship.slingEntrySpeed;
      // Trigger once past periapsis (moving outward) after a close unpowered swing!
      if (radialVel > 3 && gain > 14 && ship.slingMinAlt < ship.dominantBody.radius * 2.4 && domAlt > ship.slingMinAlt + 18) {
        ship.slingRewarded = true;
        events.push({ type: 'slingshot', body: ship.dominantBody, gain });
      }
    }
  } else {
    ship.slingTrackId = null;
    ship.slingEntrySpeed = null;
  }

  return events;
}
