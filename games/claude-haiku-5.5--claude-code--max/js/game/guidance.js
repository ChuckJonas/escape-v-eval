/**
 * Guidance numbers, computed from the simulation for the HUD and the world overlay.
 *
 * Everything here is read-only: it looks at the flight and the prediction and reports.
 * Heavy parts (sampling the predicted path) run about five times a second.
 */

import { SIM } from '../core/config.js';

const SAMPLE_EVERY = 10; // predicted steps between samples (1/3 s)
const REFRESH_S = 0.2;

export class Guidance {
  constructor(game) {
    this.game = game;
    this.reset();
  }

  reset() {
    this.clock = 0;
    this.dirty = true;
    /** Current target, relative to the ship. */
    this.target = null;
    /** Closest approach to the target along the predicted path. */
    this.approach = null;
    /** Predicted impact on any body, or null. */
    this.impact = null;
    /** Predicted path relative to the reference body (secondary guidance). */
    this.relPath = null;
    /** Orbit of the ship around its reference body, from the current state. */
    this.orbit = null;
    /** Closest approach of the predicted path to the reference body. */
  }

  update(dt) {
    const game = this.game;
    if (!game.run || !game.flight) return;
    this.clock += dt;
    this.updateTarget(game);
    this.updateOrbit(game);
    if (this.dirty || this.clock >= REFRESH_S) {
      this.clock = 0;
      this.dirty = false;
      this.updatePath(game);
    }
  }

  updateTarget(game) {
    const ship = game.ship;
    const flight = game.flight;
    const sys = game.system;
    const bodies = flight.now;
    const ref = game.resolveTarget();
    if (!ref) {
      this.target = null;
      return;
    }
    let x;
    let y;
    let vx = 0;
    let vy = 0;
    let index = -1;
    if (ref.type === 'body') {
      index = ref.index;
      const o = 4 * index;
      x = bodies[o];
      y = bodies[o + 1];
      vx = bodies[o + 2];
      vy = bodies[o + 3];
    } else {
      const g = ref.gate;
      if (!g) {
        this.target = null;
        return;
      }
      x = g.radius * Math.cos(g.angle);
      y = g.radius * Math.sin(g.angle);
    }
    const dx = x - ship.x;
    const dy = y - ship.y;
    const dist = Math.hypot(dx, dy);
    const ux = dist > 0 ? dx / dist : 1;
    const uy = dist > 0 ? dy / dist : 0;
    // Closing speed: how fast the distance is shrinking (positive = closing).
    const closing = (ship.vx - vx) * ux + (ship.vy - vy) * uy;
    const radius = index >= 0 ? sys.radius[index] : 0;
    this.target = {
      ref,
      type: ref.type,
      index,
      x,
      y,
      dist,
      closing,
      label: ref.label || (index >= 0 ? sys.bodies[index].name : ''),
      surface: index >= 0 ? Math.max(0, dist - radius) : dist,
      mission: ref.mission || null,
    };
  }

  /** Orbit of the ship around its reference body (the sphere of influence it is in). */
  updateOrbit(game) {
    const ship = game.ship;
    const sys = game.system;
    const B = ship.ref;
    if (B < 0 || ship.landed) {
      this.orbit = null;
      return;
    }
    const bodies = game.flight.now;
    const o = 4 * B;
    const mu = sys.mu[B];
    const R = sys.radius[B];
    const rx = ship.x - bodies[o];
    const ry = ship.y - bodies[o + 1];
    const vx = ship.vx - bodies[o + 2];
    const vy = ship.vy - bodies[o + 3];
    const r = Math.hypot(rx, ry);
    const v2 = vx * vx + vy * vy;
    const energy = 0.5 * v2 - mu / r;
    const h = rx * vy - ry * vx;
    const e2 = 1 + (2 * energy * h * h) / (mu * mu);
    const ecc = Math.sqrt(Math.max(0, e2));
    const bound = energy < 0;
    const a = bound ? -mu / (2 * energy) : 0;
    let pe;
    let ap = null;
    let period = null;
    if (bound) {
      pe = a * (1 - ecc) - R;
      ap = a * (1 + ecc) - R;
      period = 2 * Math.PI * Math.sqrt((a * a * a) / mu);
    } else {
      pe = (h * h) / mu / (1 + ecc) - R;
    }
    this.orbit = {
      body: B,
      altitude: r - R,
      speed: Math.sqrt(v2),
      bound,
      ecc,
      pe,
      ap,
      period,
      radialSpeed: (rx * vx + ry * vy) / r,
    };
  }

  /** Sample the predicted path against the target, the reference body and the impact. */
  updatePath(game) {
    const p = game.predictor;
    const sys = game.system;
    const ship = game.ship;
    const h = SIM.STEP;
    const start = p.start;
    const n = p.n;

    // Impact (any body), from the predictor.
    this.impact = null;
    if (p.end && p.end.type === 'impact') {
      const body = sys.bodies[p.end.body];
      this.impact = {
        ...p.end,
        body,
        eta: Math.max(0, (p.end.step - ship.step) * h),
      };
    } else if (p.end && p.end.type === 'gate') {
      this.impact = null;
    }

    // Target approach and the reference body's approach, sampled along the path.
    const bodyBuf = new Float64Array(4 * sys.count);
    let best = null;
    const refIdx = ship.ref;
    const relX = [];
    const relY = [];
    const T = this.target;
    for (let k = start; k < n; k += SAMPLE_EVERY) {
      const t = (p.baseStep + k) * h;
      sys.evaluate(t, bodyBuf);
      const sx = p.px[k];
      const sy = p.py[k];
      if (T && T.index >= 0) {
        const o = 4 * T.index;
        const d = Math.hypot(sx - bodyBuf[o], sy - bodyBuf[o + 1]);
        if (!best || d < best.dist) best = { k, t: (p.baseStep + k - ship.step) * h, dist: d, x: sx, y: sy, tx: bodyBuf[o], ty: bodyBuf[o + 1] };
      } else if (T && T.type === 'gate') {
        const d = Math.hypot(sx - T.x, sy - T.y);
        if (!best || d < best.dist) best = { k, t: (p.baseStep + k - ship.step) * h, dist: d, x: sx, y: sy, tx: T.x, ty: T.y };
      }
      if (refIdx >= 0) {
        const o = 4 * refIdx;
        const rx = sx - bodyBuf[o];
        const ry = sy - bodyBuf[o + 1];
        relX.push(rx);
        relY.push(ry);
      }
    }
    // Refine the target approach at full step resolution around the coarse minimum.
    if (best && T) {
      const lo = Math.max(start, best.k - SAMPLE_EVERY);
      const hi = Math.min(n - 1, best.k + SAMPLE_EVERY);
      for (let k = lo; k <= hi; k++) {
        sys.evaluate((p.baseStep + k) * h, bodyBuf);
        const tx = T.index >= 0 ? bodyBuf[4 * T.index] : T.x;
        const ty = T.index >= 0 ? bodyBuf[4 * T.index + 1] : T.y;
        const d = Math.hypot(p.px[k] - tx, p.py[k] - ty);
        if (d < best.dist) best = { k, t: (p.baseStep + k - ship.step) * h, dist: d, x: p.px[k], y: p.py[k], tx, ty };
      }
      // Distance is to the target's centre; for a body, report the height above its surface.
      best.surface = T.index >= 0 ? Math.max(0, best.dist - sys.radius[T.index]) : best.dist;
    }
    this.approach = best;
    this.relPath = refIdx >= 0 && relX.length ? { x: relX, y: relY, body: refIdx, step: SAMPLE_EVERY * h } : null;
  }
}
