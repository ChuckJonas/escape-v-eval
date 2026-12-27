// Path prediction: runs the ship forward with the engine off through the same
// integrator as the live game.

import { createMotion, copyMotion, stepSize, step, worldState } from './physics.js';

/** A recorded path. Arrays are reused between predictions to avoid churn. */
export class Trajectory {
  constructor(capacity = 12000) {
    this.capacity = capacity;
    this.n = 0;
    this.t = new Float64Array(capacity);
    this.x = new Float64Array(capacity); // world position
    this.y = new Float64Array(capacity);
    this.vx = new Float64Array(capacity); // world velocity
    this.vy = new Float64Array(capacity);
    this.rx = new Float64Array(capacity); // relative to the origin body
    this.ry = new Float64Array(capacity);
    this.ref = new Int16Array(capacity);
    this.origin = 0; // reference body index when the prediction started
    this.impact = null;
    this.damage = { heat: 0, radiation: 0, aero: 0, debris: 0 };
  }

  /** Index of the last sample at or before time t (binary search). */
  indexAt(t) {
    let lo = 0;
    let hi = this.n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.t[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Interpolated world position at time t (clamped to the recorded range). */
  positionAt(t, out = {}) {
    if (this.n === 0) return null;
    const i = this.indexAt(t);
    const j = Math.min(i + 1, this.n - 1);
    const span = this.t[j] - this.t[i];
    const f = span > 0 ? Math.min(Math.max((t - this.t[i]) / span, 0), 1) : 0;
    out.x = this.x[i] + (this.x[j] - this.x[i]) * f;
    out.y = this.y[i] + (this.y[j] - this.y[i]) * f;
    out.vx = this.vx[i] + (this.vx[j] - this.vx[i]) * f;
    out.vy = this.vy[i] + (this.vy[j] - this.vy[i]) * f;
    return out;
  }

  get endTime() {
    return this.n ? this.t[this.n - 1] : 0;
  }
}

const sim = createMotion();
const world = {};

/**
 * Predicts from `motion` for `horizon` seconds.
 * options: ignoreAll (look through obstacles), ignore (body just left),
 * hazard(state, dt, damage) accumulates expected hull damage along the way.
 */
export function predict(system, motion, cache, out, horizon, options = {}) {
  copyMotion(motion, sim);
  out.n = 0;
  out.impact = null;
  out.origin = motion.ref;
  out.damage.heat = out.damage.radiation = out.damage.aero = out.damage.debris = 0;
  record(out, system, cache, sim);
  const end = motion.t + horizon;
  let ignore = options.ignore ?? -1;
  while (sim.t < end && out.n < out.capacity) {
    const dt = stepSize(system, sim, cache.at(sim.t));
    const contact = step(system, sim, dt, cache, { ignoreAll: options.ignoreAll, ignore });
    record(out, system, cache, sim);
    if (contact) {
      out.impact = contact;
      break;
    }
    // A body just left is collidable again once we are clear of it.
    if (ignore >= 0 && clear(system, cache.at(sim.t), sim, ignore)) ignore = -1;
    if (options.hazard) options.hazard(sim, dt, out.damage);
  }
  return out;
}

function clear(system, eph, m, i) {
  worldState(m, eph, world);
  const dx = world.x - eph.x[i];
  const dy = world.y - eph.y[i];
  const R = system.bodies[i].solidRadius + 20;
  return dx * dx + dy * dy > R * R;
}

function record(out, system, cache, m) {
  const eph = cache.at(m.t);
  const k = out.n++;
  worldState(m, eph, world);
  out.t[k] = m.t;
  out.x[k] = world.x;
  out.y[k] = world.y;
  out.vx[k] = world.vx;
  out.vy[k] = world.vy;
  out.rx[k] = world.x - eph.x[out.origin];
  out.ry[k] = world.y - eph.y[out.origin];
  out.ref[k] = m.ref;
}

/**
 * Closest approach between the path and a moving point.
 * targetAt(t, out) writes the target position. Returns {t, dist, x, y, tx, ty}.
 */
export function closestApproach(traj, targetAt, fromT = 0) {
  const p = {};
  let best = null;
  const consider = (t, sx, sy) => {
    targetAt(t, p);
    const dx = p.x - sx;
    const dy = p.y - sy;
    const d2 = dx * dx + dy * dy;
    if (!best || d2 < best.d2) best = { t, d2, x: sx, y: sy, tx: p.x, ty: p.y };
  };
  const stride = Math.max(1, Math.floor(traj.n / 900));
  for (let i = 0; i < traj.n; i += stride) {
    if (traj.t[i] >= fromT) consider(traj.t[i], traj.x[i], traj.y[i]);
  }
  if (traj.n) consider(traj.t[traj.n - 1], traj.x[traj.n - 1], traj.y[traj.n - 1]);
  if (!best) return null;
  // Refine around the coarse minimum.
  const s = {};
  const centre = best.t;
  const step0 = (traj.endTime - traj.t[0]) / Math.max(traj.n / stride, 1);
  for (let k = -6; k <= 6; k++) {
    const t = centre + (k / 6) * step0;
    if (t < fromT || t > traj.endTime) continue;
    traj.positionAt(t, s);
    consider(t, s.x, s.y);
  }
  best.dist = Math.sqrt(best.d2);
  return best;
}
