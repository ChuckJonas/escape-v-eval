/**
 * Ship physics: gravity from every body, RK4 integration, contact and landing rules.
 *
 * The same functions run for the real flight and for the predicted path. A predicted
 * coast therefore reproduces the real coast bit for bit, which is what makes the guidance
 * trustworthy.
 */

import { SIM, LANDING, HAZARD } from '../core/config.js';
import { KIND } from './system.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** Kinds that cannot be landed on. Touching them is always fatal. */
export function isLandable(body) {
  return !!body.landable;
}

/** Kinds the ship can collide with at all. */
function isCollidable(body) {
  return body.radius > 0 && body.kind !== KIND.DERELICT;
}

export class Integrator {
  /** @param {import('./system.js').StarSystem} system */
  constructor(system) {
    this.system = system;
    const n4 = 4 * system.count;
    this.cur = new Float64Array(n4); // bodies at the start of the current substep
    this.mid = new Float64Array(n4); // bodies at the substep midpoint
    this.end = new Float64Array(n4); // bodies at the end of the substep
    this.start = new Float64Array(n4); // bodies at the start of the major step (for contacts)
    this.last = new Float64Array(n4); // bodies at the end of the last major step (cache)
    this.lastT = NaN;
    this.acc = new Float64Array(2);
    // Frame terms: a body falls under each parent's pull on the child below it. For a moon
    // that is the planet's pull on the moon plus the star's pull on the planet.
    this.frames = system.bodies.map((_, i) => {
      const terms = [];
      let child = i;
      for (const parent of system.ancestors(i)) {
        terms.push([parent, child]);
        child = parent;
      }
      return terms;
    });
  }

  /** Bodies at time t, using the one-step cache when possible. Writes into `out`. */
  bodiesAt(t, out) {
    if (t === this.lastT) {
      out.set(this.last);
    } else {
      this.system.evaluate(t, out);
    }
    return out;
  }

  /** Pull of body i at (x, y) with uniform-density interior. Adds into this.acc. */
  pull(bodyState, i, x, y) {
    const sys = this.system;
    const mu = sys.mu[i];
    if (mu === 0) return;
    const dx = bodyState[4 * i] - x;
    const dy = bodyState[4 * i + 1] - y;
    const d2 = dx * dx + dy * dy;
    const R = sys.radius[i];
    const k = d2 < R * R ? mu / (R * R * R) : mu / (d2 * Math.sqrt(d2));
    this.acc[0] += k * dx;
    this.acc[1] += k * dy;
  }

  /**
   * The body whose sphere of influence holds the point (the smallest one that contains it),
   * or -1 when the point is in open space, where only the star acts.
   */
  influenceAt(bodyState, x, y) {
    const sys = this.system;
    let best = -1;
    let bestSoi = Infinity;
    for (let i = 1; i < sys.count; i++) {
      const soi = sys.soi[i];
      if (sys.mu[i] === 0 || !(soi < bestSoi)) continue;
      const dx = bodyState[4 * i] - x;
      const dy = bodyState[4 * i + 1] - y;
      if (dx * dx + dy * dy < soi * soi) {
        best = i;
        bestSoi = soi;
      }
    }
    return best;
  }

  /**
   * Gravitational acceleration at (x, y). Writes [ax, ay] into this.acc.
   *
   * Patched-conic model. Open space feels only the star. Inside a body's sphere of
   * influence, the ship feels that body's own pull, plus the pulls on the body's centre from
   * its parents (the body's own fall). Relative to the body, that is exactly a two-body orbit,
   * so orbits around planets and moons are stable and energy is conserved in each sphere.
   * Acceleration changes only by about the size of the tidal term at each sphere boundary.
   */
  gravity(bodyState, x, y) {
    this.acc[0] = 0;
    this.acc[1] = 0;
    const B = this.influenceAt(bodyState, x, y);
    if (B < 0) {
      this.pull(bodyState, 0, x, y);
      return this.acc;
    }
    this.pull(bodyState, B, x, y);
    this.addFrame(bodyState, B);
    return this.acc;
  }

  /** Add the frame acceleration of body B (the fall of its centre) into this.acc. */
  addFrame(bodyState, B) {
    for (const [src, at] of this.frames[B]) {
      this.pull(bodyState, src, bodyState[4 * at], bodyState[4 * at + 1]);
    }
  }

  /** How many RK4 substeps a major step needs here: short local orbital times need more. */
  substeps(bodyState, x, y, h) {
    const sys = this.system;
    let tau = Infinity;
    for (let i = 0; i < sys.count; i++) {
      const mu = sys.mu[i];
      if (mu === 0) continue;
      const dx = bodyState[4 * i] - x;
      const dy = bodyState[4 * i + 1] - y;
      const d = Math.max(Math.sqrt(dx * dx + dy * dy), sys.radius[i]);
      const t = TAU * Math.sqrt((d * d * d) / mu);
      if (t < tau) tau = t;
    }
    if (!Number.isFinite(tau)) return 1;
    const n = Math.ceil((h * SIM.SUBSTEP_DIVISOR) / tau);
    return Math.min(SIM.MAX_SUBSTEPS, Math.max(1, n));
  }

  /**
   * Advance a free-flying state by one major step of length h.
   * @param {{x:number,y:number,vx:number,vy:number,t:number}} s  mutated in place
   * @param {number} h   seconds
   * @param {number} tx  constant thrust acceleration over the step, km/s^2
   * @param {number} ty
   */
  step(s, h, tx = 0, ty = 0) {
    const sys = this.system;
    this.bodiesAt(s.t, this.cur);
    this.start.set(this.cur);
    const n = this.substeps(this.cur, s.x, s.y, h);
    const hs = h / n;
    const hh = hs / 2;
    for (let k = 0; k < n; k++) {
      const tk = s.t + k * hs;
      this.bodiesAt(tk + hh, this.mid);
      sys.evaluate(tk + hs, this.end);

      // RK4 on (position, velocity) with time-dependent gravity.
      this.gravity(this.cur, s.x, s.y);
      const a1x = this.acc[0] + tx;
      const a1y = this.acc[1] + ty;
      const v1x = s.vx, v1y = s.vy;

      const x2 = s.x + hh * v1x, y2 = s.y + hh * v1y;
      const v2x = s.vx + hh * a1x, v2y = s.vy + hh * a1y;
      this.gravity(this.mid, x2, y2);
      const a2x = this.acc[0] + tx;
      const a2y = this.acc[1] + ty;

      const x3 = s.x + hh * v2x, y3 = s.y + hh * v2y;
      const v3x = s.vx + hh * a2x, v3y = s.vy + hh * a2y;
      this.gravity(this.mid, x3, y3);
      const a3x = this.acc[0] + tx;
      const a3y = this.acc[1] + ty;

      const x4 = s.x + hs * v3x, y4 = s.y + hs * v3y;
      const v4x = s.vx + hs * a3x, v4y = s.vy + hs * a3y;
      this.gravity(this.end, x4, y4);
      const a4x = this.acc[0] + tx;
      const a4y = this.acc[1] + ty;

      s.x += (hs / 6) * (v1x + 2 * v2x + 2 * v3x + v4x);
      s.y += (hs / 6) * (v1y + 2 * v2y + 2 * v3y + v4y);
      s.vx += (hs / 6) * (a1x + 2 * a2x + 2 * a3x + a4x);
      s.vy += (hs / 6) * (a1y + 2 * a2y + 2 * a3y + a4y);
      s.t = tk + hs;

      // Next substep starts where this one ended.
      this.cur.set(this.end);
    }
    this.last.set(this.cur);
    this.lastT = s.t;
    return n;
  }
}

/**
 * Find the first body the segment p0 -> p1 hits during a major step.
 * Returns null, or { index, s, x, y, nx, ny, ux, uy, speed, vn, t } where
 * (x, y) is the contact point, (nx, ny) the outward surface normal, (ux, uy) the relative
 * velocity of the ship with respect to the body, and s the fraction of the step.
 */
export function findContact(system, integ, s0, s1) {
  const startB = integ.start;
  const endB = integ.last; // bodies at the end of the step
  let best = null;
  for (let i = 0; i < system.count; i++) {
    const body = system.bodies[i];
    if (!isCollidable(body)) continue;
    const R = body.radius;
    const o = 4 * i;
    // Ship and body positions relative to the body's centre at both ends of the step.
    const r0x = s0.x - startB[o];
    const r0y = s0.y - startB[o + 1];
    const r1x = s1.x - endB[o];
    const r1y = s1.y - endB[o + 1];
    const dx = r1x - r0x;
    const dy = r1y - r0y;
    const dd = dx * dx + dy * dy;
    let f = dd > 0 ? -(r0x * dx + r0y * dy) / dd : 0;
    if (f < 0) f = 0;
    if (f > 1) f = 1;
    const cx = r0x + f * dx;
    const cy = r0y + f * dy;
    if (cx * cx + cy * cy >= R * R) continue;

    // Relative normal velocity at the contact point. Only approaching contacts count.
    const cBx = startB[o] + f * (endB[o] - startB[o]);
    const cBy = startB[o + 1] + f * (endB[o + 1] - startB[o + 1]);
    const bvx = startB[o + 2] + f * (endB[o + 2] - startB[o + 2]);
    const bvy = startB[o + 3] + f * (endB[o + 3] - startB[o + 3]);
    const svx = s0.vx + f * (s1.vx - s0.vx);
    const svy = s0.vy + f * (s1.vy - s0.vy);
    const ux = svx - bvx;
    const uy = svy - bvy;
    const dist = Math.sqrt(cx * cx + cy * cy) || 1e-9;
    const nx = cx / dist;
    const ny = cy / dist;
    const vn = ux * nx + uy * ny;
    if (vn >= 0) continue;

    const hit = {
      index: i,
      s: f,
      x: cBx + cx,
      y: cBy + cy,
      nx,
      ny,
      ux,
      uy,
      speed: Math.hypot(ux, uy),
      vn,
      t: s0.t + f * (s1.t - s0.t),
    };
    if (!best || hit.s < best.s) best = hit;
  }
  return best;
}

/** Heading error between the ship nose and the surface normal, in degrees (0 = upright). */
export function tiltDegrees(heading, nx, ny) {
  const normal = Math.atan2(ny, nx);
  let d = heading - normal;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return Math.abs(d) / DEG;
}

/**
 * Judge a touchdown. Returns { outcome: 'safe'|'rough'|'fatal', damage }.
 * `legs` is true when the landing-legs upgrade is fitted.
 */
export function judgeTouchdown(body, speed, tilt, legs = false) {
  if (!isLandable(body)) return { outcome: 'fatal', damage: Infinity };
  const vSafe = LANDING.V_SAFE * (legs ? LANDING.LEGS_SPEED_MULT : 1);
  const tSafe = LANDING.TILT_SAFE * (legs ? LANDING.LEGS_TILT_MULT : 1);
  const vRough = LANDING.V_ROUGH * (legs ? LANDING.LEGS_SPEED_MULT : 1);
  const tRough = LANDING.TILT_ROUGH * (legs ? LANDING.LEGS_TILT_MULT : 1);
  if (speed <= vSafe && tilt <= tSafe) return { outcome: 'safe', damage: 0 };
  if (speed <= vRough && tilt <= tRough) {
    const damage =
      LANDING.DAMAGE_BASE +
      LANDING.DAMAGE_PER_KMS * Math.max(0, speed - vSafe) +
      LANDING.DAMAGE_PER_DEG * Math.max(0, tilt - tSafe);
    return { outcome: 'rough', damage };
  }
  return { outcome: 'fatal', damage: Infinity };
}

/**
 * Does the landed ship lift off this step? Inside a body's sphere of influence the body's
 * own pull is the only force that matters relative to its surface, so the ship lifts when
 * the engine's outward thrust exceeds the surface gravity. Bodies move, but the ship is
 * compared with the body's own fall, so the test is the same wherever the body is.
 */
export function liftsOff(integ, system, bodyState, bodyIndex, angle, tx, ty) {
  const nx = Math.cos(angle);
  const ny = Math.sin(angle);
  const o = 4 * bodyIndex;
  const R = system.radius[bodyIndex];
  const px = bodyState[o] + R * nx;
  const py = bodyState[o + 1] + R * ny;
  integ.acc[0] = 0;
  integ.acc[1] = 0;
  integ.pull(bodyState, bodyIndex, px, py);
  const radial = (integ.acc[0] + tx) * nx + (integ.acc[1] + ty) * ny;
  return radial > 0;
}

/**
 * Gate crossing between two ship positions. Returns the gate crossed, or null.
 * Gates are a ring at a fixed radius; the ship must cross it inside the gate's arc.
 */
export function gateCrossed(system, p0x, p0y, p1x, p1y, halfWidth) {
  const r0 = Math.hypot(p0x, p0y);
  const r1 = Math.hypot(p1x, p1y);
  for (const g of system.gates) {
    const crossingOut = g.kind === 'out' && r0 < g.radius && r1 >= g.radius;
    const crossingIn = g.kind === 'in' && r0 > g.radius && r1 <= g.radius;
    if (!crossingOut && !crossingIn) continue;
    const f = (g.radius - r0) / (r1 - r0 || 1e-9);
    const cx = p0x + f * (p1x - p0x);
    const cy = p0y + f * (p1y - p0y);
    let d = Math.atan2(cy, cx) - g.angle;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    if (Math.abs(d) <= halfWidth) return g;
  }
  return null;
}
