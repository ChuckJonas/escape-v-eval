// Ballistic motion of the ship: one integration step and contact detection.
//
// The live ship and the predicted path both advance through this function with
// the step size chosen from the state itself. Starting from the same state they
// therefore perform the same arithmetic in the same order, and a coasting ship
// follows its predicted path exactly.
//
// The state is held relative to a reference body (the one whose sphere of
// influence the ship is in), which keeps orbits accurate even though the body
// itself is racing around its star.

export const SHIP_RADIUS = 6;

const DT_LEVELS = [1 / 20, 1 / 30, 1 / 40, 1 / 60, 1 / 120];

export function createMotion() {
  // gx/gy cache the gravity at time gt; position is relative to body `ref`.
  return { t: 0, ref: 0, x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, gt: NaN };
}

export function copyMotion(src, dst) {
  dst.t = src.t;
  dst.ref = src.ref;
  dst.x = src.x;
  dst.y = src.y;
  dst.vx = src.vx;
  dst.vy = src.vy;
  dst.gx = src.gx;
  dst.gy = src.gy;
  dst.gt = src.gt;
  return dst;
}

/** World position and velocity of a motion state at its own time. */
export function worldState(m, eph, out = {}) {
  out.x = eph.x[m.ref] + m.x;
  out.y = eph.y[m.ref] + m.y;
  out.vx = eph.vx[m.ref] + m.vx;
  out.vy = eph.vy[m.ref] + m.vy;
  return out;
}

/** Re-expresses the state relative to another body without moving the ship. */
export function setReference(m, eph, ref) {
  if (ref === m.ref) return;
  const x = eph.x[m.ref] + m.x;
  const y = eph.y[m.ref] + m.y;
  const vx = eph.vx[m.ref] + m.vx;
  const vy = eph.vy[m.ref] + m.vy;
  m.ref = ref;
  m.x = x - eph.x[ref];
  m.y = y - eph.y[ref];
  m.vx = vx - eph.vx[ref];
  m.vy = vy - eph.vy[ref];
}

/** Short steps near surfaces and in tight orbits, long ones in open space. */
export function stepSize(system, m, eph) {
  const { bodies, solids } = system;
  const x = eph.x[m.ref] + m.x;
  const y = eph.y[m.ref] + m.y;
  const vx = eph.vx[m.ref] + m.vx;
  const vy = eph.vy[m.ref] + m.vy;
  let dt = DT_LEVELS[0];
  for (let k = 0; k < solids.length; k++) {
    const i = solids[k];
    const b = bodies[i];
    const dx = x - eph.x[i];
    const dy = y - eph.y[i];
    const d = Math.sqrt(dx * dx + dy * dy);
    const rvx = vx - eph.vx[i];
    const rvy = vy - eph.vy[i];
    const speed = Math.sqrt(rvx * rvx + rvy * rvy);
    const gap = Math.max(d - b.solidRadius - SHIP_RADIUS, 2);
    const tau = gap / Math.max(speed, 1) / 20;
    if (tau < dt) dt = tau;
    if (b.mu) {
      const orbital = Math.sqrt((d * d * d) / b.mu) / 150;
      if (orbital < dt) dt = orbital;
    }
  }
  for (let i = 0; i < DT_LEVELS.length; i++) if (DT_LEVELS[i] <= dt) return DT_LEVELS[i];
  return DT_LEVELS[DT_LEVELS.length - 1];
}

const g1 = { x: 0, y: 0 };
const drag0 = { x: 0, y: 0 };
const drag1 = { x: 0, y: 0 };

/** Air resistance from any atmosphere around the point. */
function drag(system, eph, x, y, vx, vy, out) {
  out.x = 0;
  out.y = 0;
  const list = system.atmospheres;
  for (let k = 0; k < list.length; k++) {
    const i = list[k];
    const b = system.bodies[i];
    const top = b.atmo.top;
    const dx = x - eph.x[i];
    const dy = y - eph.y[i];
    const d2 = dx * dx + dy * dy;
    if (d2 >= top * top) continue;
    const depth = Math.min((top - Math.sqrt(d2)) / (top - b.radius), 1.5);
    const rvx = vx - eph.vx[i];
    const rvy = vy - eph.vy[i];
    const speed = Math.sqrt(rvx * rvx + rvy * rvy);
    const k2 = b.atmo.drag * depth * depth * speed;
    out.x -= k2 * rvx;
    out.y -= k2 * rvy;
  }
  return out;
}

/**
 * Advances the state by dt. Returns null, or a contact record when the ship
 * touches a solid body during the step (the state then stops at the contact).
 * `ignore` is a body index whose contact is not reported (just lifted off), and
 * ignoreAll lets the targeting solver look through obstacles.
 */
export function step(system, m, dt, cache, options = EMPTY) {
  const e0 = cache.at(m.t);
  if (m.gt !== m.t) {
    system.gravity(e0.x[m.ref] + m.x, e0.y[m.ref] + m.y, e0, g1);
    m.gx = g1.x;
    m.gy = g1.y;
    m.gt = m.t;
  }
  const ref = m.ref;
  drag(system, e0, e0.x[ref] + m.x, e0.y[ref] + m.y, e0.vx[ref] + m.vx, e0.vy[ref] + m.vy, drag0);
  const vhx = m.vx + (m.gx - e0.ax[ref] + drag0.x) * dt * 0.5;
  const vhy = m.vy + (m.gy - e0.ay[ref] + drag0.y) * dt * 0.5;
  const x1 = m.x + vhx * dt;
  const y1 = m.y + vhy * dt;
  const t1 = m.t + dt;
  const e1 = cache.at(t1);
  system.gravity(e1.x[ref] + x1, e1.y[ref] + y1, e1, g1);
  drag(system, e1, e1.x[ref] + x1, e1.y[ref] + y1, e1.vx[ref] + vhx, e1.vy[ref] + vhy, drag1);
  const vx1 = vhx + (g1.x - e1.ax[ref] + drag1.x) * dt * 0.5;
  const vy1 = vhy + (g1.y - e1.ay[ref] + drag1.y) * dt * 0.5;

  if (!options.ignoreAll) {
    const contact = findContact(system, m, e0, e1, x1, y1, vx1, vy1, dt, options.ignore ?? -1);
    if (contact) {
      // Stop exactly where the ship touched.
      const e = cache.at(contact.t);
      m.t = contact.t;
      m.x = contact.x - e.x[m.ref];
      m.y = contact.y - e.y[m.ref];
      m.vx = contact.vx - e.vx[m.ref];
      m.vy = contact.vy - e.vy[m.ref];
      m.gt = NaN;
      return contact;
    }
  }

  m.t = t1;
  m.x = x1;
  m.y = y1;
  m.vx = vx1;
  m.vy = vy1;
  m.gx = g1.x;
  m.gy = g1.y;
  m.gt = t1;
  const next = system.referenceAt(e1.x[ref] + x1, e1.y[ref] + y1, e1, ref);
  if (next !== ref) setReference(m, e1, next);
  return null;
}

const EMPTY = Object.freeze({});

/** Swept test of the step's path against every solid body. */
function findContact(system, m, e0, e1, x1, y1, vx1, vy1, dt, ignore) {
  const { bodies, solids } = system;
  const ref = m.ref;
  let best = null;
  let bestS = Infinity;
  for (let k = 0; k < solids.length; k++) {
    const i = solids[k];
    if (i === ignore) continue;
    const b = bodies[i];
    const R = b.solidRadius + SHIP_RADIUS;
    // Positions relative to the body at both ends of the step.
    const px = e0.x[ref] + m.x - e0.x[i];
    const py = e0.y[ref] + m.y - e0.y[i];
    const qx = e1.x[ref] + x1 - e1.x[i];
    const qy = e1.y[ref] + y1 - e1.y[i];
    const dx = qx - px;
    const dy = qy - py;
    const reach = R + Math.abs(dx) + Math.abs(dy);
    if (Math.abs(qx) > reach || Math.abs(qy) > reach) continue;
    const c = px * px + py * py - R * R;
    let s;
    if (c <= 0) {
      // Already inside: only a contact if still moving inwards.
      if (px * dx + py * dy >= 0) continue;
      s = 0;
    } else {
      const a = dx * dx + dy * dy;
      const half = px * dx + py * dy;
      const disc = half * half - a * c;
      if (disc < 0 || a === 0) continue;
      s = (-half - Math.sqrt(disc)) / a;
      if (s < 0 || s > 1) continue;
    }
    if (s >= bestS) continue;
    bestS = s;
    const hx = px + dx * s;
    const hy = py + dy * s;
    const h = Math.sqrt(hx * hx + hy * hy) || 1;
    const nx = hx / h;
    const ny = hy / h;
    // Velocity relative to the body, interpolated to the moment of contact.
    const ux = (e0.vx[ref] + m.vx - e0.vx[i]) * (1 - s) + (e1.vx[ref] + vx1 - e1.vx[i]) * s;
    const uy = (e0.vy[ref] + m.vy - e0.vy[i]) * (1 - s) + (e1.vy[ref] + vy1 - e1.vy[i]) * s;
    const vn = -(ux * nx + uy * ny);
    const tx = ux + vn * nx;
    const ty = uy + vn * ny;
    best = {
      body: i,
      t: m.t + dt * s,
      nx,
      ny,
      vn: Math.max(vn, 0),
      vt: Math.sqrt(tx * tx + ty * ty),
      speed: Math.sqrt(ux * ux + uy * uy),
      relX: hx,
      relY: hy,
      x: 0,
      y: 0,
      vx: ux,
      vy: uy,
      s,
    };
  }
  if (best) {
    // World coordinates of the contact point and ship velocity there.
    const i = best.body;
    const bx = e0.x[i] * (1 - best.s) + e1.x[i] * best.s;
    const by = e0.y[i] * (1 - best.s) + e1.y[i] * best.s;
    const bvx = e0.vx[i] * (1 - best.s) + e1.vx[i] * best.s;
    const bvy = e0.vy[i] * (1 - best.s) + e1.vy[i] * best.s;
    best.x = bx + best.relX;
    best.y = by + best.relY;
    best.vx += bvx;
    best.vy += bvy;
  }
  return best;
}
