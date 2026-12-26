/**
 * The path a coasting craft will take, as a list of points that also carry
 * the leading body at each moment. It uses the same `Flow` as the ship, with
 * steps that adapt to the strength of gravity.
 *
 * While the ship coasts, the path is not computed again: passed points drop
 * off the front and new ones are added at the end. That keeps it steady.
 */
import { clamp, type Motion } from '../core/math.ts';
import type { Body, StarSystem } from '../universe/types.ts';
import { groundHeight, spinAngle, type Ephemeris } from './ephemeris.ts';
import { hitRock, nearBelt, nearestSurface, type Contact, type Flow } from './flow.ts';
import { leadingBody } from './leading.ts';
import { SHIP_FOOT, TICK } from './tuning.ts';

const CAPACITY = 4096;
/** Step length as a fraction of the local orbital time scale. */
const FINENESS = 0.055;
const MAX_STEP = 1;
/** Longest step along the ground, in metres. */
const GROUND_STEP = 1.5;
/** The live path is replaced when the ship is farther from it than this. */
const DRIFT_LIMIT = 0.4;

export type PathEnd =
  | { kind: 'open' }
  | {
      kind: 'impact';
      t: number;
      body: Body;
      system: StarSystem;
      /** Speed relative to the ground at contact. */
      speed: number;
      /** Impact point in the body's own turning frame. */
      longitude: number;
    }
  | { kind: 'rock'; t: number; speed: number; x: number; y: number };

export class Trajectory {
  readonly t = new Float64Array(CAPACITY);
  readonly x = new Float64Array(CAPACITY);
  readonly y = new Float64Array(CAPACITY);
  readonly vx = new Float64Array(CAPACITY);
  readonly vy = new Float64Array(CAPACITY);
  /** Motion of the leading body at each point. */
  readonly lx = new Float64Array(CAPACITY);
  readonly ly = new Float64Array(CAPACITY);
  readonly lvx = new Float64Array(CAPACITY);
  readonly lvy = new Float64Array(CAPACITY);
  /** Index of the leading body in its system. */
  readonly lead = new Int16Array(CAPACITY);
  readonly systems: StarSystem[] = [];
  /** Index of the first point that is still ahead of (or at) the ship. */
  first = 0;
  count = 0;
  end: PathEnd = { kind: 'open' };
  /** Grows by one every time the path is replaced instead of extended. */
  version = 0;

  private s: Motion = { x: 0, y: 0, vx: 0, vy: 0 };
  private contact: Contact = { body: null, altitude: 0 };

  get lastTime(): number {
    return this.count > 0 ? this.t[this.count - 1]! : -Infinity;
  }

  get empty(): boolean {
    return this.count - this.first < 2;
  }

  clear(): void {
    this.first = this.count = 0;
    this.end = { kind: 'open' };
    this.version++;
  }

  /** Brings the path up to date. `coasting` allows reuse of the existing points. */
  update(flow: Flow, ship: Motion, t: number, horizon: number, coasting: boolean): void {
    if (coasting && this.matches(ship, t)) {
      while (this.first + 1 < this.count && this.t[this.first + 1]! <= t) this.first++;
      if (this.first > CAPACITY / 2) this.compact();
    } else {
      this.clear();
      this.s.x = ship.x;
      this.s.y = ship.y;
      this.s.vx = ship.vx;
      this.s.vy = ship.vy;
      this.push(flow, t);
    }
    this.extend(flow, t + horizon);
  }

  private matches(ship: Motion, t: number): boolean {
    if (this.empty || t < this.t[this.first]! || t > this.lastTime) return false;
    const p = this.at(t, scratch);
    return Math.abs(p.x - ship.x) + Math.abs(p.y - ship.y) < DRIFT_LIMIT
      && Math.abs(p.vx - ship.vx) + Math.abs(p.vy - ship.vy) < DRIFT_LIMIT;
  }

  /** Moves the live points to the start of the arrays. */
  private compact(): void {
    const { first, count } = this;
    for (const a of [this.t, this.x, this.y, this.vx, this.vy, this.lx, this.ly, this.lvx, this.lvy, this.lead]) {
      a.copyWithin(0, first, count);
    }
    this.systems.splice(0, first);
    this.count -= first;
    this.first = 0;
  }

  private push(flow: Flow, t: number): void {
    const k = this.count++;
    const { s } = this;
    const system = flow.locate(s.x, s.y);
    const eph = flow.after.compute(system, t);
    this.t[k] = t;
    this.x[k] = s.x;
    this.y[k] = s.y;
    this.vx[k] = s.vx;
    this.vy[k] = s.vy;
    const lead = leadingBody(system, eph, s.x, s.y, null).index;
    this.lead[k] = lead;
    this.lx[k] = eph.x[lead]!;
    this.ly[k] = eph.y[lead]!;
    this.lvx[k] = eph.vx[lead]!;
    this.lvy[k] = eph.vy[lead]!;
    this.systems[k] = system;
    this.systems.length = this.count;
  }

  private extend(flow: Flow, until: number): void {
    const { s } = this;
    while (this.end.kind === 'open' && this.lastTime < until && this.count < CAPACITY) {
      const t = this.lastTime;
      const system = flow.locate(s.x, s.y);
      const eph = flow.after.compute(system, t);
      flow.accelerate(system, eph, s.x, s.y, s.vx, s.vy);
      let h = Math.min(MAX_STEP, FINENESS / Math.sqrt(flow.gradient));
      const near = nearestSurface(system, eph, s.x, s.y, this.contact);
      if (near.body) {
        const k = near.body.index;
        const closing = Math.hypot(s.vx - eph.vx[k]!, s.vy - eph.vy[k]!) + 1;
        // Fine steps next to the ground, or the path would jump over a graze.
        h = Math.min(h, (0.4 * Math.max(near.altitude, 0) + GROUND_STEP) / closing);
      }
      h = Math.min(h, zoneStep(system, eph, s));
      if (nearBelt(system, eph, s, 120)) h = Math.min(h, 0.12);
      h = clamp(h, TICK, MAX_STEP);

      flow.step(s, t, h);
      const after = flow.after;
      const hit = nearestSurface(system, after, s.x, s.y, this.contact);
      if (hit.body && hit.altitude <= 0 && this.sinking(hit.body, after)) {
        this.finishImpact(flow, system, hit.body, t, h);
        return;
      }
      const rock = hitRock(system, after, s, h);
      if (rock) {
        const back = rock.back;
        s.x -= s.vx * back;
        s.y -= s.vy * back;
        this.push(flow, t + h - back);
        this.end = { kind: 'rock', t: t + h - back, speed: Math.hypot(s.vx - rock.vx, s.vy - rock.vy), x: rock.x, y: rock.y };
        return;
      }
      this.push(flow, t + h);
    }
  }

  /** True unless the craft is climbing away from the ground, as in a takeoff. */
  private sinking(body: Body, eph: Ephemeris): boolean {
    const k = body.index;
    const dx = this.s.x - eph.x[k]!;
    const dy = this.s.y - eph.y[k]!;
    return dx * (this.s.vx - eph.vx[k]!) + dy * (this.s.vy - eph.vy[k]!) < 0;
  }

  /** Finds the moment of contact inside the last step and ends the path there. */
  private finishImpact(flow: Flow, system: StarSystem, body: Body, t0: number, h: number): void {
    const k = this.count - 1;
    const from: Motion = { x: this.x[k]!, y: this.y[k]!, vx: this.vx[k]!, vy: this.vy[k]! };
    let lo = 0;
    let hi = h;
    const p = this.s;
    for (let n = 0; n < 22; n++) {
      const mid = (lo + hi) / 2;
      Object.assign(p, from);
      flow.step(p, t0, mid);
      if (altitudeOver(body, flow.after.x[body.index]!, flow.after.y[body.index]!, p, t0 + mid) <= 0) hi = mid;
      else lo = mid;
    }
    Object.assign(p, from);
    flow.step(p, t0, hi);
    const t = t0 + hi;
    const eph = flow.after;
    const dx = p.x - eph.x[body.index]!;
    const dy = p.y - eph.y[body.index]!;
    const speed = Math.hypot(
      p.vx - eph.vx[body.index]! + body.spin * dy,
      p.vy - eph.vy[body.index]! - body.spin * dx,
    );
    this.push(flow, t);
    this.end = { kind: 'impact', t, body, system, speed, longitude: Math.atan2(dy, dx) - spinAngle(body, t) };
  }

  /** Index of the segment that contains time `t`. */
  segment(t: number): number {
    let lo = this.first;
    let hi = this.count - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.t[mid]! <= t) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  /** Position and velocity at time `t`, by cubic Hermite interpolation. */
  at(t: number, out: Motion): Motion {
    return hermite(this.t, this.x, this.y, this.vx, this.vy, this.segment(t), t, out);
  }

}

const scratch: Motion = { x: 0, y: 0, vx: 0, vy: 0 };

export function hermite(
  ts: Float64Array, xs: Float64Array, ys: Float64Array, vxs: Float64Array, vys: Float64Array, k: number, t: number, out: Motion,
): Motion {
  const h = ts[k + 1]! - ts[k]!;
  const f = h > 0 ? clamp((t - ts[k]!) / h, 0, 1) : 0;
  const f2 = f * f;
  const f3 = f2 * f;
  const a = 2 * f3 - 3 * f2 + 1;
  const b = (f3 - 2 * f2 + f) * h;
  const c = 1 - a;
  const d = (f3 - f2) * h;
  out.x = a * xs[k]! + b * vxs[k]! + c * xs[k + 1]! + d * vxs[k + 1]!;
  out.y = a * ys[k]! + b * vys[k]! + c * ys[k + 1]! + d * vys[k + 1]!;
  out.vx = vxs[k]! + (vxs[k + 1]! - vxs[k]!) * f;
  out.vy = vys[k]! + (vys[k + 1]! - vys[k]!) * f;
  return out;
}

function altitudeOver(body: Body, bx: number, by: number, p: Motion, t: number): number {
  const dx = p.x - bx;
  const dy = p.y - by;
  return Math.hypot(dx, dy) - body.radius - SHIP_FOOT - groundHeight(body, Math.atan2(dy, dx), t);
}

/** Longest step that still resolves the edges of the zones around the craft. */
function zoneStep(system: StarSystem, eph: Ephemeris, s: Motion): number {
  let h = MAX_STEP;
  for (const planet of system.planets) {
    const d = Math.hypot(s.x - eph.x[planet.index]!, s.y - eph.y[planet.index]!);
    if (d > planet.zone * 1.4) continue;
    const speed = Math.hypot(s.vx - eph.vx[planet.index]!, s.vy - eph.vy[planet.index]!) + 1;
    h = Math.min(h, (0.08 * planet.zone) / speed);
    for (const moon of planet.moons) {
      const dm = Math.hypot(s.x - eph.x[moon.index]!, s.y - eph.y[moon.index]!);
      if (dm > moon.zone * 2.2) continue;
      const v = Math.hypot(s.vx - eph.vx[moon.index]!, s.vy - eph.vy[moon.index]!) + 1;
      h = Math.min(h, (0.08 * moon.zone) / v);
    }
  }
  return h;
}
