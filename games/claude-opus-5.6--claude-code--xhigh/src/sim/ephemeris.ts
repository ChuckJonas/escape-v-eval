/** Where every body of a star system is at a given time. */
import type { Motion } from '../core/math.ts';
import { TAU } from '../core/math.ts';
import type { Body, StarSystem } from '../universe/types.ts';

/** Position, velocity, and acceleration relative to the parent. Reused to avoid garbage. */
const rel = { x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0 };

function solveOrbit(body: Body, t: number): void {
  const { a, e, peri, phase, rate } = body.orbit!;
  const mean = phase + rate * t;
  if (e < 1e-6) {
    const c = Math.cos(mean + peri);
    const s = Math.sin(mean + peri);
    rel.x = a * c;
    rel.y = a * s;
    rel.vx = -a * rate * s;
    rel.vy = a * rate * c;
    rel.ax = -rate * rate * rel.x;
    rel.ay = -rate * rate * rel.y;
    return;
  }
  const m = mean - TAU * Math.round(mean / TAU);
  let E = e < 0.5 ? m + e * Math.sin(m) : m + Math.sign(m) * 0.85 * e;
  for (let k = 0; k < 8; k++) {
    const step = (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
    E -= step;
    if (Math.abs(step) < 1e-12) break;
  }
  const cE = Math.cos(E);
  const sE = Math.sin(E);
  const b = a * Math.sqrt(1 - e * e);
  const px = a * (cE - e);
  const py = b * sE;
  const rateE = rate / (1 - e * cE);
  const pvx = -a * sE * rateE;
  const pvy = b * cE * rateE;
  const c = Math.cos(peri);
  const s = Math.sin(peri);
  rel.x = c * px - s * py;
  rel.y = s * px + c * py;
  rel.vx = c * pvx - s * pvy;
  rel.vy = s * pvx + c * pvy;
  const r = a * (1 - e * cE);
  const pull = (rate * rate * a * a * a) / (r * r * r);
  rel.ax = -pull * rel.x;
  rel.ay = -pull * rel.y;
}

export class Ephemeris {
  t = NaN;
  system: StarSystem | null = null;
  readonly x = new Float64Array(64);
  readonly y = new Float64Array(64);
  readonly vx = new Float64Array(64);
  readonly vy = new Float64Array(64);
  readonly ax = new Float64Array(64);
  readonly ay = new Float64Array(64);

  compute(system: StarSystem, t: number): this {
    if (this.t === t && this.system === system) return this;
    this.t = t;
    this.system = system;
    // Parents always come before their children.
    for (const body of system.bodies) {
      const k = body.index;
      if (!body.orbit) {
        this.x[k] = system.x;
        this.y[k] = system.y;
        this.vx[k] = this.vy[k] = this.ax[k] = this.ay[k] = 0;
        continue;
      }
      solveOrbit(body, t);
      const p = body.parent ? body.parent.index : -1;
      this.x[k] = rel.x + (p < 0 ? system.x : this.x[p]!);
      this.y[k] = rel.y + (p < 0 ? system.y : this.y[p]!);
      this.vx[k] = rel.vx + (p < 0 ? 0 : this.vx[p]!);
      this.vy[k] = rel.vy + (p < 0 ? 0 : this.vy[p]!);
      this.ax[k] = rel.ax + (p < 0 ? 0 : this.ax[p]!);
      this.ay[k] = rel.ay + (p < 0 ? 0 : this.ay[p]!);
    }
    return this;
  }

  motion(body: Body, out: Motion): Motion {
    const k = body.index;
    out.x = this.x[k]!;
    out.y = this.y[k]!;
    out.vx = this.vx[k]!;
    out.vy = this.vy[k]!;
    return out;
  }
}

/** Motion of a single body, without computing the rest of the system. */
export function bodyMotion(system: StarSystem, body: Body, t: number, out: Motion): Motion {
  let x = system.x;
  let y = system.y;
  let vx = 0;
  let vy = 0;
  for (let b: Body | null = body; b; b = b.parent) {
    if (!b.orbit) continue;
    solveOrbit(b, t);
    x += rel.x;
    y += rel.y;
    vx += rel.vx;
    vy += rel.vy;
  }
  out.x = x;
  out.y = y;
  out.vx = vx;
  out.vy = vy;
  return out;
}

export const spinAngle = (body: Body, t: number): number => body.spinPhase + body.spin * t;

/** Height of the ground above `body.radius` in the given world direction. */
export function groundHeight(body: Body, worldAngle: number, t: number): number {
  const heights = body.terrain;
  if (!heights) return 0;
  const n = heights.length;
  const turn = (worldAngle - spinAngle(body, t)) / TAU;
  const u = (turn - Math.floor(turn)) * n;
  const k = Math.floor(u);
  const f = u - k;
  return heights[k % n]! * (1 - f) + heights[(k + 1) % n]! * f;
}

export function maxGround(body: Body): number {
  return body.terrain ? 6 : 0;
}
