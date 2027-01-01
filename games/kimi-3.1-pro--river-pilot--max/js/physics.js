import { clamp, wrapAngle, segmentCircleHit, TAU } from "./util.js";

export const PHYSICS_STEP = 1 / 60;
export const SHIP_RADIUS = 1.35;
export const BASE = Object.freeze({
  thrust: 19,
  torque: 3.5,
  fuel: 100,
  hull: 100,
  burnRate: 0.2,
  safeLanding: 6.2,
});

export function influenceRadius(body, universe) {
  if (!body.orbit) return body.radius * body.heatRadius;
  const parent = universe.body(body.parentId);
  const soi = parent
    ? body.orbit.a * Math.pow(body.mu / Math.max(1, parent.mu), 0.4)
    : body.radius * 3;
  return Math.max(body.radius * 2.2, soi);
}

export function gravityAt(universe, position, time) {
  let strongestEntry = null,
    nearest = null,
    nearestAltitude = Infinity;
  const entries = [];
  let systems = universe.relevantSystems(position, 280);
  if (!systems.length) systems = [universe.nearestSystem(position)];
  for (const system of systems) {
    const states = universe.sampleSystem(system, time);
    for (const body of system.bodies) {
      const p = states.get(body.id);
      const dx = p.x - position.x,
        dy = p.y - position.y;
      const r2 = dx * dx + dy * dy;
      const r = Math.sqrt(r2) || 0.001;
      const entry = {
        body,
        state: p,
        dx,
        dy,
        r,
        acceleration: body.mu / Math.max(r2, 0.000001),
      };
      entries.push(entry);
      if (!strongestEntry || entry.acceleration > strongestEntry.acceleration)
        strongestEntry = entry;
      const altitude = r - body.radius;
      if (altitude < nearestAltitude) {
        nearestAltitude = altitude;
        nearest = { body, state: p, distance: r, altitude };
      }
    }
  }
  let ax = 0,
    ay = 0;
  const domain =
    strongestEntry && strongestEntry.body.kind !== "star"
      ? influenceRadius(strongestEntry.body, universe)
      : 0;
  const f = domain
    ? clamp((strongestEntry.r - domain * 0.82) / (domain * 0.18), 0, 1)
    : 1;
  const fade = f * f * (3 - 2 * f);
  const centerFields = new Map(),
    byId = new Map(entries.map((entry) => [entry.body.id, entry]));
  let ancestor = strongestEntry?.body;
  while (ancestor?.orbit) {
    const childState = byId.get(ancestor.id)?.state;
    const parentEntry = byId.get(ancestor.parentId);
    if (!childState || !parentEntry) break;
    const dx = parentEntry.state.x - childState.x,
      dy = parentEntry.state.y - childState.y;
    const r = Math.hypot(dx, dy) || 0.001;
    const a = parentEntry.body.mu / Math.max(r * r, 0.000001);
    centerFields.set(parentEntry.body.id, {
      ax: (a * dx) / r,
      ay: (a * dy) / r,
    });
    ancestor = parentEntry.body;
  }
  for (const entry of entries) {
    let scale = entry.acceleration > 0.00001 ? 1 : 0;
    let ux = entry.dx / entry.r,
      uy = entry.dy / entry.r,
      acceleration = entry.acceleration;
    const centerField =
      entry !== strongestEntry && centerFields.get(entry.body.id);
    if (entry !== strongestEntry && fade < 1) {
      scale *= fade;
      if (centerField) {
        // Replace only ancestor tides with the exact external acceleration of
        // this analytic orbit. Unrelated field perturbations fade out locally.
        ax += (1 - fade) * centerField.ax;
        ay += (1 - fade) * centerField.ay;
      }
    }
    ax += scale * acceleration * ux;
    ay += scale * acceleration * uy;
  }
  const strongest = strongestEntry
    ? {
        body: strongestEntry.body,
        state: strongestEntry.state,
        acceleration: strongestEntry.acceleration,
        influenceRadius: domain,
      }
    : null;
  return { ax, ay, strongest, nearest, systems };
}

export function syncLanded(ship, universe, time) {
  const body = universe.body(ship.landed);
  if (!body) {
    ship.landed = null;
    return;
  }
  const state = universe
    .sampleSystem(universe.systems[body.system], time)
    .get(body.id);
  const angle = ship.groundAngle + body.spin * time;
  const nx = Math.cos(angle),
    ny = Math.sin(angle);
  const r = body.radius + SHIP_RADIUS + 0.025;
  ship.x = state.x + nx * r;
  ship.y = state.y + ny * r;
  ship.vx = state.vx - ny * body.spin * r;
  ship.vy = state.vy + nx * body.spin * r;
  ship.angle = angle;
  ship.omega = 0;
  return { body, state, normal: { x: nx, y: ny } };
}

function geometryAt(universe, position, time) {
  const systems = universe.relevantSystems(position, 280);
  return systems.map((system) => ({
    system,
    states: universe.sampleSystem(system, time),
  }));
}

/** Detect swept ship/body contact, including both objects' motion. */
export function detectCollision(universe, ship, next, time, dt) {
  const before = geometryAt(universe, ship, time);
  const after = geometryAt(universe, next, time + dt);
  const afterById = new Map(
    after.map((entry) => [entry.system.id, entry.states]),
  );
  let first = null;
  for (let i = 0; i < before.length; i++) {
    const { system, states: aStates } = before[i];
    const bStates =
      afterById.get(system.id) || universe.sampleSystem(system, time + dt);
    for (const body of system.bodies) {
      const a = aStates.get(body.id),
        b = bStates.get(body.id);
      const ar = { x: ship.x - a.x, y: ship.y - a.y };
      const br = { x: next.x - b.x, y: next.y - b.y };
      const f = segmentCircleHit(ar, br, body.radius + SHIP_RADIUS);
      if (f === null) continue;
      if (ship.launchBody === body.id && ship.launchGuard > 0) {
        const rx = next.x - b.x,
          ry = next.y - b.y;
        const outward =
          (rx * (next.vx - b.vx) + ry * (next.vy - b.vy)) /
          (Math.hypot(rx, ry) || 1);
        if (outward > -0.25) continue;
      }
      if (!first || f < first.fraction) {
        const x = ship.x + (next.x - ship.x) * f;
        const y = ship.y + (next.y - ship.y) * f;
        const bp = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
        const n = Math.atan2(y - bp.y, x - bp.x);
        const rvx =
          ship.vx + (next.vx - ship.vx) * f - (a.vx + (b.vx - a.vx) * f);
        const rvy =
          ship.vy + (next.vy - ship.vy) * f - (a.vy + (b.vy - a.vy) * f);
        const speed = Math.hypot(rvx, rvy);
        const normalSpeed = Math.abs(rvx * Math.cos(n) + rvy * Math.sin(n));
        const upright =
          Math.cos(n) * Math.cos(next.angle) +
          Math.sin(n) * Math.sin(next.angle);
        first = {
          body,
          fraction: f,
          duration: time + dt * f,
          point: {
            x: bp.x + Math.cos(n) * body.radius,
            y: bp.y + Math.sin(n) * body.radius,
          },
          normal: n,
          speed,
          normalSpeed,
          upright,
          relativeVelocity: { x: rvx, y: rvy },
          bodyState: {
            x: bp.x,
            y: bp.y,
            vx: a.vx + (b.vx - a.vx) * f,
            vy: a.vy + (b.vy - a.vy) * f,
          },
        };
      }
    }
  }
  return first;
}

/** One identical deterministic translation step for live physics and prediction. */
export function integrateTranslation(universe, ship, time, dt) {
  const g0 = gravityAt(universe, ship, time);
  const next = { ...ship };
  next.vx = ship.vx + g0.ax * dt * 0.5;
  next.vy = ship.vy + g0.ay * dt * 0.5;
  next.x = ship.x + next.vx * dt;
  next.y = ship.y + next.vy * dt;
  const g1 = gravityAt(universe, next, time + dt);
  next.vx += g1.ax * dt * 0.5;
  next.vy += g1.ay * dt * 0.5;
  const impact = detectCollision(universe, ship, next, time, dt);
  return { next, impact, gravity: g1 };
}

export function rotateShip(ship, controls, dt, referenceState) {
  let alpha = 0,
    rcs = 0;
  const torque = ship.torque || BASE.torque;
  if (controls.turn) {
    alpha = controls.turn * torque;
    rcs = controls.turn;
    ship.turnRelease = 0.14;
  } else if (controls.prograde || controls.retrograde) {
    const vx = ship.vx - (referenceState?.vx || 0),
      vy = ship.vy - (referenceState?.vy || 0);
    if (vx * vx + vy * vy > 0.0025) {
      let target = Math.atan2(vy, vx) + (controls.retrograde ? Math.PI : 0);
      const error = wrapAngle(target - ship.angle);
      alpha = clamp(error * 10 - ship.omega * 5, -torque, torque);
      rcs = clamp(error * 2.4 - ship.omega, -1, 1);
    }
    ship.turnRelease = 0.14;
  } else if (Number.isFinite(controls.targetAngle)) {
    const error = wrapAngle(controls.targetAngle - ship.angle);
    alpha = clamp(error * 10 - ship.omega * 5, -torque, torque);
    rcs = clamp(error * 2.4 - ship.omega, -1, 1);
    ship.turnRelease = 0.14;
  } else if (ship.stabilizer) {
    if (ship.turnRelease > 0) ship.turnRelease -= dt;
    else {
      alpha = clamp(-ship.omega * 6, -torque, torque);
      rcs = clamp(-ship.omega * 1.5, -1, 1);
    }
  }
  ship.omega = clamp(ship.omega + alpha * dt, -2.7, 2.7);
  ship.angle = wrapAngle(ship.angle + ship.omega * dt);
  ship.rcs = rcs;
  ship.rcsPower = Math.abs(alpha) / torque;
}

/** Advance the complete ship. Returns an impact but leaves damage/landing policy to Game. */
export function advanceShip(ship, universe, time, dt, controls) {
  const currentGravity = gravityAt(universe, ship, time);
  if (ship.landed) {
    const ground = syncLanded(ship, universe, time);
    ship.rcs = 0;
    ship.rcsPower = 0;
    if (controls.thrust && ship.fuel > 0) {
      ship.power = clamp(ship.power + dt / 0.85, 0, 1);
      const facing =
        Math.cos(ship.angle) * ground.normal.x +
        Math.sin(ship.angle) * ground.normal.y;
      const thrustAcceleration = ship.thrust * ship.power;
      if (
        ship.power > 0.7 &&
        facing > 0.55 &&
        thrustAcceleration * facing >
          currentGravity.strongest.acceleration * 1.015
      ) {
        ship.landed = null;
        ship.launchBody = ground.body.id;
        ship.launchGuard = 0.8;
        ship.justLaunched = true;
      } else return { impact: null, gravity: currentGravity };
    } else {
      ship.power = 0;
      return { impact: null, gravity: currentGravity };
    }
  } else {
    ship.power =
      controls.thrust && ship.fuel > 0
        ? clamp(ship.power + dt / 0.85, 0, 1)
        : 0;
  }
  const reference = currentGravity.strongest?.state;
  rotateShip(ship, controls, dt, reference);
  const next = { ...ship };
  const thrust = ship.power * ship.thrust;
  next.vx += Math.cos(ship.angle) * thrust * dt;
  next.vy += Math.sin(ship.angle) * thrust * dt;
  next.fuel = Math.max(0, ship.fuel - ship.power * ship.burnRate * dt);
  next.launchGuard = Math.max(0, (ship.launchGuard || 0) - dt);
  const result = integrateTranslation(universe, next, time, dt);
  // Keep the state fields controlled above as well as the integrated fields.
  Object.assign(ship, result.next);
  return { impact: result.impact, gravity: result.gravity };
}

/** Trusted coast forecast: same 1/60 s Verlet steps, swept contacts, moving bodies. */
export function predictPath(universe, source, time, targetId, horizon = 75) {
  if (source.landed)
    return {
      samples: [],
      impact: null,
      closest: null,
      horizon,
      targetId,
      localId: source.landed,
    };
  let ship = { ...source, power: 0, fuel: source.fuel, landed: null };
  const initialGravity = gravityAt(universe, source, time);
  const primarySystem = universe.nearestSystem(source);
  const localId = initialGravity.strongest.body.id;
  const samples = [];
  let impact = null,
    closest = null;
  const steps = Math.floor(horizon / PHYSICS_STEP);
  universe.forecastCache = new Map();
  try {
    for (let i = 0; i < steps; i++) {
      const result = integrateTranslation(
        universe,
        ship,
        time + i * PHYSICS_STEP,
        PHYSICS_STEP,
      );
      ship = result.next;
      ship.launchGuard = Math.max(0, (ship.launchGuard || 0) - PHYSICS_STEP);
      if (i % 5 === 0 || result.impact) {
        const sampleTime = time + (i + 1) * PHYSICS_STEP;
        const targetBody = universe.body(targetId);
        const targetState = targetBody
          ? universe
              .sampleSystem(universe.systems[targetBody.system], sampleTime)
              .get(targetId)
          : null;
        const targetDistance = targetState
          ? Math.hypot(ship.x - targetState.x, ship.y - targetState.y)
          : Infinity;
        if (targetState && (!closest || targetDistance < closest.distance))
          closest = {
            time: (i + 1) * PHYSICS_STEP,
            distance: Math.max(0, targetDistance - targetBody.radius),
            x: ship.x,
            y: ship.y,
            targetX: targetState.x,
            targetY: targetState.y,
          };
        const localBody = result.gravity.strongest.body;
        const local = universe
          .sampleSystem(universe.systems[localBody.system], sampleTime)
          .get(localBody.id);
        samples.push({
          x: ship.x,
          y: ship.y,
          localId: localBody.id,
          rx: ship.x - local.x,
          ry: ship.y - local.y,
          time: (i + 1) * PHYSICS_STEP,
          targetDistance,
        });
      }
      if (result.impact) {
        impact = result.impact;
        impact.timeFromNow = impact.duration - time;
        const localBody = result.gravity.strongest.body;
        const local = universe
          .sampleSystem(universe.systems[localBody.system], impact.duration)
          .get(localBody.id);
        samples.push({
          x: impact.point.x,
          y: impact.point.y,
          localId: localBody.id,
          rx: impact.point.x - local.x,
          ry: impact.point.y - local.y,
          time: impact.timeFromNow,
        });
        break;
      }
    }
  } finally {
    universe.forecastCache = null;
  }
  return {
    samples,
    impact,
    closest,
    primarySystem,
    localId,
    horizon,
    targetId,
  };
}

export function landingClass(impact, safeSpeed = BASE.safeLanding) {
  if (!impact) return "none";
  if (
    impact.speed <= safeSpeed &&
    impact.normalSpeed < safeSpeed * 0.9 &&
    impact.upright > 0.34
  )
    return "safe";
  if (impact.speed <= safeSpeed * 2.05 && impact.normalSpeed < safeSpeed * 1.8)
    return "risky";
  return "fatal";
}

export const relativeOrbit = (ship, bodyState) => ({
  x: ship.x - bodyState.x,
  y: ship.y - bodyState.y,
  vx: ship.vx - bodyState.vx,
  vy: ship.vy - bodyState.vy,
});
export { TAU };
