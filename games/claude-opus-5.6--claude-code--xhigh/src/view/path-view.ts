/**
 * A predicted path, ready to draw: seen from one frame of reference and cut
 * where it stops being useful. The curve goes exactly through the computed
 * points and uses their speeds, so it is as smooth as the flight itself.
 */
import { TAU, wrapAngle, type Motion } from '../core/math.ts';
import { hermite, type Trajectory } from '../sim/trajectory.ts';
import type { Camera } from './camera.ts';

const CAPACITY = 4096;

/** Turns a point of the path into the place where it is drawn. */
export type Projection = (p: Motion, t: number) => void;

export interface Apsis {
  t: number;
  /** Distance from the centre of the frame. */
  distance: number;
  low: boolean;
}

export interface CutOptions {
  /** Centre of the frame as drawn. Set it to cut after one revolution. */
  around?: { x: number; y: number };
  /** Stop once the path is farther out than this and still leaving. */
  leaveAt?: number;
}

export class PathView {
  readonly t = new Float64Array(CAPACITY);
  readonly x = new Float64Array(CAPACITY);
  readonly y = new Float64Array(CAPACITY);
  readonly vx = new Float64Array(CAPACITY);
  readonly vy = new Float64Array(CAPACITY);
  count = 0;
  /** Highest and lowest points, when the path was cut around a body. */
  readonly apsides: Apsis[] = [];

  private p: Motion = { x: 0, y: 0, vx: 0, vy: 0 };

  get lastTime(): number {
    return this.count > 0 ? this.t[this.count - 1]! : -Infinity;
  }

  /** `now` is the ship as it is drawn at time `t`. The path starts there. */
  build(path: Trajectory, now: Motion, t: number, project: Projection | null, cut: CutOptions = {}): void {
    this.count = 0;
    this.apsides.length = 0;
    if (path.empty) return;
    const { around, leaveAt = Infinity } = cut;
    let turned = 0;
    let angle = 0;
    let r0 = 0;
    let r1 = 0;
    for (let k = path.first - 1; k < path.count && this.count < CAPACITY; k++) {
      const { p } = this;
      let at = t;
      if (k < path.first) {
        p.x = now.x;
        p.y = now.y;
        p.vx = now.vx;
        p.vy = now.vy;
      } else {
        at = path.t[k]!;
        if (at <= t + 1e-3) continue;
        p.x = path.x[k]!;
        p.y = path.y[k]!;
        p.vx = path.vx[k]!;
        p.vy = path.vy[k]!;
      }
      project?.(p, at);
      const n = this.count++;
      this.t[n] = at;
      this.x[n] = p.x;
      this.y[n] = p.y;
      this.vx[n] = p.vx;
      this.vy[n] = p.vy;
      if (!around) continue;

      const dx = p.x - around.x;
      const dy = p.y - around.y;
      const r = Math.hypot(dx, dy);
      const a = Math.atan2(dy, dx);
      if (n > 1 && (r1 - r0) * (r - r1) < 0) this.addApsis(n - 1, around, r1 < r0);
      if (n > 0) turned += wrapAngle(a - angle);
      angle = a;
      r0 = r1;
      r1 = r;
      if (Math.abs(turned) >= TAU || (n > 0 && r > leaveAt && r > r0)) break;
    }
  }

  /** The extreme lies between the computed points. A parabola finds it. */
  private addApsis(k: number, around: { x: number; y: number }, low: boolean): void {
    const at = (t: number): number => {
      const p = this.at(t, this.p);
      return Math.hypot(p.x - around.x, p.y - around.y);
    };
    let lo = this.t[k - 1]!;
    let hi = this.t[Math.min(k + 1, this.count - 1)]!;
    for (let n = 0; n < 16; n++) {
      const m1 = lo + (hi - lo) / 3;
      const m2 = hi - (hi - lo) / 3;
      if (at(m1) < at(m2) === low) hi = m2;
      else lo = m1;
    }
    const t = (lo + hi) / 2;
    this.apsides.push({ t, distance: at(t), low });
  }

  at(t: number, out: Motion): Motion {
    let lo = 0;
    let hi = this.count - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.t[mid]! <= t) lo = mid;
      else hi = mid;
    }
    return hermite(this.t, this.x, this.y, this.vx, this.vy, lo, t, out);
  }

  /** Adds the curve between two moments to the current canvas path. */
  trace(ctx: CanvasRenderingContext2D, camera: Camera, from: number, to: number): void {
    if (this.count < 2) return;
    const a = this.at(from, { x: 0, y: 0, vx: 0, vy: 0 });
    let t = from;
    let x = camera.sx(a.x);
    let y = camera.sy(a.y);
    let { vx, vy } = a;
    ctx.moveTo(x, y);
    const s = camera.scale;
    const step = (t1: number, px: number, py: number, vx1: number, vy1: number, last: boolean): void => {
      const x1 = camera.sx(px);
      const y1 = camera.sy(py);
      // Points closer than a pixel add nothing.
      if (!last && Math.abs(x1 - x) + Math.abs(y1 - y) < 1.2) return;
      const h = ((t1 - t) * s) / 3;
      ctx.bezierCurveTo(x + vx * h, y + vy * h, x1 - vx1 * h, y1 - vy1 * h, x1, y1);
      t = t1;
      x = x1;
      y = y1;
      vx = vx1;
      vy = vy1;
    };
    for (let k = 0; k < this.count; k++) {
      const tk = this.t[k]!;
      if (tk <= from) continue;
      if (tk >= to) break;
      step(tk, this.x[k]!, this.y[k]!, this.vx[k]!, this.vy[k]!, false);
    }
    const end = Math.min(to, this.lastTime);
    if (end > t) {
      const b = this.at(end, { x: 0, y: 0, vx: 0, vy: 0 });
      step(end, b.x, b.y, b.vx, b.vy, true);
    }
  }
}
