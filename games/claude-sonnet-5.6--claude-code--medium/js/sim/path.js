// The integrator, collision tests and predicted paths.
//
// The coasting ship does not integrate on its own: it *reads its position from its
// predicted path* (cubic Hermite between RK4 nodes). The line on screen and the
// flight are the same numbers, so a coasting ship follows the prediction exactly.
import { SHIP_R } from '../config.js';
import { clamp, hypot } from '../util.js';

const k = [0, 1, 2, 3].map(() => ({ ax: 0, ay: 0 }));

/** One RK4 step. s = {t,x,y,vx,vy} is advanced in place; (tx,ty) is engine acceleration. */
export function rk4(sys, s, h, tx = 0, ty = 0) {
  const { t, x, y, vx, vy } = s, h2 = h / 2;
  sys.accel(t, x, y, vx, vy, k[0]);
  const v2x = vx + h2 * (k[0].ax + tx), v2y = vy + h2 * (k[0].ay + ty);
  sys.accel(t + h2, x + h2 * vx, y + h2 * vy, v2x, v2y, k[1]);
  const v3x = vx + h2 * (k[1].ax + tx), v3y = vy + h2 * (k[1].ay + ty);
  sys.accel(t + h2, x + h2 * v2x, y + h2 * v2y, v3x, v3y, k[2]);
  const v4x = vx + h * (k[2].ax + tx), v4y = vy + h * (k[2].ay + ty);
  sys.accel(t + h, x + h * v3x, y + h * v3y, v4x, v4y, k[3]);
  s.x = x + (h / 6) * (vx + 2 * v2x + 2 * v3x + v4x);
  s.y = y + (h / 6) * (vy + 2 * v2y + 2 * v3y + v4y);
  s.vx = vx + (h / 6) * (k[0].ax + 2 * k[1].ax + 2 * k[2].ax + k[3].ax + 6 * tx);
  s.vy = vy + (h / 6) * (k[0].ay + 2 * k[1].ay + 2 * k[2].ay + k[3].ay + 6 * ty);
  s.t = t + h;
}

/** Step length from the local dynamical time: short near bodies, long in open space. */
export function stepSize(sys, s, factor = 0.02, max = 0.25) {
  const v = sys.stateAt(s.t);
  let h = max;
  for (let i = 0; i < sys.bodies.length; i++) {
    const b = sys.bodies[i];
    const d = Math.max(hypot(v[i * 6] - s.x, v[i * 6 + 1] - s.y), b.R);
    const td = Math.sqrt((d * d * d) / b.mu) * factor;
    if (td < h) h = td;
    if (b.atmo && d < b.R + b.atmo) h = Math.min(h, 0.03);
  }
  return Math.max(h, 1 / 120);
}

export function hermite(a, b, t, out) {
  const h = b.t - a.t;
  if (h <= 0) { Object.assign(out, a); return out; }
  const u = (t - a.t) / h, u2 = u * u, u3 = u2 * u;
  const p0 = 2 * u3 - 3 * u2 + 1, m0 = u3 - 2 * u2 + u, p1 = -2 * u3 + 3 * u2, m1 = u3 - u2;
  out.x = p0 * a.x + m0 * h * a.vx + p1 * b.x + m1 * h * b.vx;
  out.y = p0 * a.y + m0 * h * a.vy + p1 * b.y + m1 * h * b.vy;
  const d0 = (6 * u2 - 6 * u) / h, n0 = 3 * u2 - 4 * u + 1, n1 = 3 * u2 - 2 * u;
  out.vx = d0 * a.x + n0 * a.vx - d0 * b.x + n1 * b.vx;
  out.vy = d0 * a.y + n0 * a.vy - d0 * b.y + n1 * b.vy;
  out.t = t;
  return out;
}

const tmp = { t: 0, x: 0, y: 0, vx: 0, vy: 0 };

/**
 * First contact between the ship and anything solid while moving from state a to b.
 * Returns null or {t, kind:'body'|'rock', index, rock, speed, vn, vt, nx, ny}.
 */
export function findHit(sys, a, b) {
  const travel = hypot(b.x - a.x, b.y - a.y);
  let best = null;
  const va = sys.stateAt(a.t).slice();
  for (let i = 0; i < sys.bodies.length; i++) {
    const body = sys.bodies[i], R = body.R + SHIP_R, o = i * 6;
    const d0 = hypot(a.x - va[o], a.y - va[o + 1]);
    const bodyTravel = hypot(va[o + 2], va[o + 3]) * (b.t - a.t);
    if (d0 - R > travel + bodyTravel + 2) continue;
    const hit = sweep(a, b, travel + bodyTravel, R, (t) => sys.body(i, t));
    if (hit && (!best || hit.t < best.t)) best = { ...hit, kind: 'body', index: i };
  }
  for (const belt of sys.belts) {
    const c = belt.parent >= 0 ? sys.body(belt.parent, a.t) : { x: 0, y: 0 };
    const rad = hypot(a.x - c.x, a.y - c.y);
    if (Math.abs(rad - belt.r) > belt.width + travel * 2 + 30) continue;
    for (const rock of belt.rocks) {
      if (rock.gone) continue;
      const p = sys.rockAt(belt, rock, a.t), R = rock.size + SHIP_R;
      const rel = travel + hypot(p.vx, p.vy) * (b.t - a.t);
      if (hypot(a.x - p.x, a.y - p.y) - R > rel + 2) continue;
      const hit = sweep(a, b, rel, R, (t) => sys.rockAt(belt, rock, t));
      if (hit && (!best || hit.t < best.t)) best = { ...hit, kind: 'rock', belt, rock };
    }
  }
  return best;
}

/** Sample the segment finely, then bisect to the moment of contact with a circle. */
function sweep(a, b, travel, R, centre) {
  const n = clamp(Math.ceil(travel / Math.max(2, R * 0.25)), 1, 48);
  const gap = (t) => {
    const s = hermite(a, b, t, tmp), c = centre(t);
    return hypot(s.x - c.x, s.y - c.y) - R;
  };
  let prevT = a.t;
  for (let i = 1; i <= n; i++) {
    const t = a.t + ((b.t - a.t) * i) / n;
    if (gap(t) < 0) {
      let lo = prevT, hi = t;
      for (let j = 0; j < 14; j++) { const m = (lo + hi) / 2; if (gap(m) < 0) hi = m; else lo = m; }
      const s = hermite(a, b, hi, tmp), c = centre(hi);
      const dx = s.x - c.x, dy = s.y - c.y, d = hypot(dx, dy) || 1, nx = dx / d, ny = dy / d;
      const rvx = s.vx - c.vx, rvy = s.vy - c.vy, radial = rvx * nx + rvy * ny;
      if (radial >= 0) return null; // moving away (e.g. lifting off): not an impact
      const vt = Math.abs(rvx * -ny + rvy * nx);
      return { t: hi, nx, ny, vn: -radial, vt, speed: hypot(radial, vt) };
    }
    prevT = t;
  }
  return null;
}

/** The coasting trajectory from a given state. */
export class Path {
  constructor(sys, state) {
    this.sys = sys;
    this.nodes = [{ t: state.t, x: state.x, y: state.y, vx: state.vx, vy: state.vy }];
    this.impact = null;
  }

  get end() { return this.nodes[this.nodes.length - 1]; }

  /** Grow the path until it covers time `until`, hits something, or uses up its step budget. */
  extend(until, budget = 4000) {
    while (!this.impact && this.end.t < until && budget-- > 0) {
      const a = this.end, b = { ...a };
      rk4(this.sys, b, stepSize(this.sys, a));
      this.impact = findHit(this.sys, a, b);
      this.nodes.push(b);
    }
  }

  /** Drop nodes that are entirely in the past. */
  trim(now) {
    let i = 0;
    while (i + 2 < this.nodes.length && this.nodes[i + 1].t <= now) i++;
    if (i > 64) this.nodes.splice(0, i);
  }

  indexAt(t) {
    let lo = 0, hi = this.nodes.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.nodes[m].t <= t) lo = m; else hi = m; }
    return lo;
  }

  sample(t, out = {}) {
    if (t > this.end.t) this.extend(t);
    const i = this.indexAt(t), a = this.nodes[i], b = this.nodes[i + 1] || a;
    return hermite(a, b, Math.min(t, b.t), out);
  }
}
