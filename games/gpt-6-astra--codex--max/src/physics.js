export const STEP = 1 / 60,
  SHIP_RADIUS = 5;
export const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const length = (x, y) => Math.hypot(x, y);

export function gravity(x, y, states) {
  let ax = 0,
    ay = 0;
  for (const p of states) {
    const dx = p.x - x,
      dy = p.y - y,
      d2 = dx * dx + dy * dy;
    if (d2 > 32000 ** 2) continue;
    const d = Math.sqrt(Math.max(d2, 1));
    const fade =
      d < 20000
        ? 1
        : 1 - ((d - 20000) / 12000) ** 2 * (3 - (2 * (d - 20000)) / 12000);
    const f = (p.body.mu / (Math.max(d2, p.body.radius ** 2 * 0.5) * d)) * fade;
    ax += dx * f;
    ay += dy * f;
  }
  // Smooth patched orbital frames. Deep in a Hill neighborhood the ship uses
  // two-body gravity plus the body's analytic frame acceleration. This keeps
  // low orbits stable despite prescribed ephemerides. Outside, all bodies act.
  // Parents precede moons, so their smaller neighborhoods blend in last.
  for (const p of states) {
    if (!p.body.parent) continue;
    const dx = p.x - x,
      dy = p.y - y,
      d2 = dx * dx + dy * dy,
      d = Math.sqrt(Math.max(d2, 1));
    const hill = p.body.orbit * Math.cbrt(p.body.mu / (3 * p.body.parent.mu));
    if (d >= hill * 1.25) continue;
    const u = clamp((d / hill - 0.65) / 0.6, 0, 1),
      weight = 1 - u * u * (3 - 2 * u);
    const f = p.body.mu / (Math.max(d2, p.body.radius ** 2 * 0.5) * d);
    ax += (p.ax + dx * f - ax) * weight;
    ay += (p.ay + dy * f - ay) * weight;
  }
  return { x: ax, y: ay };
}

/** Velocity Verlet, shared by live flight and the predictor. */
export function integrate(ship, dt, before, after, thrustX = 0, thrustY = 0) {
  const g0 = gravity(ship.x, ship.y, before),
    ax = g0.x + thrustX,
    ay = g0.y + thrustY;
  const x = ship.x + ship.vx * dt + 0.5 * ax * dt * dt,
    y = ship.y + ship.vy * dt + 0.5 * ay * dt * dt;
  const g1 = gravity(x, y, after);
  return {
    x,
    y,
    vx: ship.vx + 0.5 * (ax + g1.x + thrustX) * dt,
    vy: ship.vy + 0.5 * (ay + g1.y + thrustY) * dt,
  };
}

/** Swept collision in the body's translating frame; catches fast moon crossings. */
export function collision(old, next, before, after) {
  let first = null;
  for (let i = 0; i < before.length; i++) {
    const p = before[i],
      q = after[i],
      r = p.body.radius + SHIP_RADIUS;
    const sx = old.x - p.x,
      sy = old.y - p.y,
      ex = next.x - q.x,
      ey = next.y - q.y;
    const dx = ex - sx,
      dy = ey - sy,
      A = dx * dx + dy * dy,
      B = 2 * (sx * dx + sy * dy),
      C = sx * sx + sy * sy - r * r;
    let t = null;
    if (C < -0.0001) t = 0;
    else if (A > 1e-12) {
      const disc = B * B - 4 * A * C;
      if (disc >= 0) {
        const root = (-B - Math.sqrt(disc)) / (2 * A);
        if (root >= -0.0000001 && root <= 1) t = Math.max(0, root);
      }
    }
    if (t === null || (first && t > first.fraction)) continue;
    // A departure that starts exactly on the surface is not an impact.
    if (t < 1e-7 && sx * dx + sy * dy >= 0) continue;
    const rx = sx + dx * t,
      ry = sy + dy * t,
      rr = Math.hypot(rx, ry) || 1;
    const vx = old.vx + (next.vx - old.vx) * t - (p.vx + (q.vx - p.vx) * t),
      vy = old.vy + (next.vy - old.vy) * t - (p.vy + (q.vy - p.vy) * t);
    first = {
      body: p.body,
      fraction: t,
      nx: rx / rr,
      ny: ry / rr,
      x: p.x + (q.x - p.x) * t + rx,
      y: p.y + (q.y - p.y) * t + ry,
      speed: Math.hypot(vx, vy),
      radial: (rx * vx + ry * vy) / rr,
    };
  }
  return first;
}

export function reference(ship, states) {
  let nearest = null,
    dominant = null,
    alt = Infinity,
    strongest = -1;
  for (const p of states) {
    const d = Math.hypot(ship.x - p.x, ship.y - p.y),
      a = d - p.body.radius - SHIP_RADIUS,
      g = p.body.mu / Math.max(d * d, 1);
    if (a < alt) {
      nearest = p;
      alt = a;
    }
    if (g > strongest) {
      dominant = p;
      strongest = g;
    }
  }
  const p = dominant,
    dx = ship.x - p.x,
    dy = ship.y - p.y,
    d = Math.hypot(dx, dy),
    vx = ship.vx - p.vx,
    vy = ship.vy - p.vy;
  return {
    nearest,
    altitude: alt,
    dominant: p,
    g: strongest,
    relativeSpeed: Math.hypot(vx, vy),
    radialSpeed: (dx * vx + dy * vy) / d,
    tangentSpeed: (dx * vy - dy * vx) / d,
    localAltitude: d - p.body.radius - SHIP_RADIUS,
    orbitSpeed: Math.sqrt(p.body.mu / d),
    vx,
    vy,
  };
}

export function landingRating(speed, angle, body, legs = 0) {
  if (body.kind === "star") return "fatal";
  const safe = (body.safe ? 24 : 19) + legs * 8;
  if (speed <= safe && Math.abs(angle) < 0.9 + legs * 0.15) return "safe";
  if (speed > 68 + legs * 12) return "fatal";
  return "risky";
}

export function orbitBand(body) {
  const hill = body.orbit * Math.cbrt(body.mu / (3 * body.parent.mu));
  const min = body.radius < 60 ? 3 : 15;
  return {
    min,
    max: Math.max(
      min + 8,
      Math.min(190, 0.58 * hill - body.radius - SHIP_RADIUS),
    ),
  };
}

export function predict(
  ship,
  time,
  universe,
  target,
  horizon = 65,
  legs = 0,
  { stabilizer = true, lastTurn = -Infinity } = {},
) {
  if (ship.landed)
    return { points: [], marks: [], impact: null, closest: null };
  let s = { x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy },
    t = time,
    before = universe.sample(t, ship.x),
    region = Math.max(0, Math.round(ship.x / 10800)),
    heading = ship.a,
    spin = ship.w || 0;
  const points = [{ ...s, t: 0 }],
    marks = [];
  let impact = null,
    closest = null;
  const count = Math.floor(horizon / STEP);
  for (let i = 0; i < count; i++) {
    if (stabilizer && t - lastTurn > 0.16)
      spin += clamp(-spin * 8, -4.6, 4.6) * STEP;
    heading = wrap(heading + spin * STEP);
    const nextRegion = Math.max(0, Math.round(s.x / 10800));
    if (nextRegion !== region) {
      before = universe.sample(t, s.x);
      region = nextRegion;
    }
    const after = universe.sample(t + STEP, s.x),
      next = integrate(s, STEP, before, after),
      hit = collision(s, next, before, after);
    if (target && i % 12 === 0) {
      const p = after.find((p) => p.body.id === target.id);
      if (p) {
        const d = Math.hypot(next.x - p.x, next.y - p.y) - target.radius;
        if (!closest || d < closest.distance)
          closest = {
            distance: d,
            time: t + STEP - time,
            x: next.x,
            y: next.y,
            tx: p.x,
            ty: p.y,
          };
      }
    }
    if (hit) {
      impact = { ...hit, time: t - time + STEP * hit.fraction };
      impact.rating = landingRating(
        hit.speed,
        wrap(heading - Math.atan2(hit.ny, hit.nx)),
        hit.body,
        legs,
      );
      points.push({ x: hit.x, y: hit.y, t: impact.time });
      break;
    }
    s = next;
    t += STEP;
    before = after;
    if (i % 15 === 14) points.push({ x: s.x, y: s.y, t: t - time });
    if ([60, 120, 300].includes(i + 1) || (i + 1) % 600 === 0)
      marks.push({ x: s.x, y: s.y, t: Math.round(t - time) });
  }
  return { points, marks, impact, closest };
}
