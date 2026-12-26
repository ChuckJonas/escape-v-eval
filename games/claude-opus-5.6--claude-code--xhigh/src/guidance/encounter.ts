/** Reads a predicted path: where it meets the target, and what a flyby does to the speed. */
import { motion, type Motion } from '../core/math.ts';
import type { Trajectory } from '../sim/trajectory.ts';
import type { Body } from '../universe/types.ts';
import type { Place } from './place.ts';

export interface Encounter {
  t: number;
  distance: number;
  /** Relative speed at the closest point. */
  speed: number;
  /** The path hits the target itself. */
  hit: boolean;
  ship: Motion;
  target: Motion;
}

const a = motion();
const b = motion();

function gap(path: Trajectory, place: Place, t: number): number {
  path.at(t, a);
  place.motion(t, b);
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** The first close approach, or the nearest one if none is close. */
export function findEncounter(path: Trajectory, place: Place, now: number, horizon: number): Encounter | null {
  if (path.empty) return null;
  const until = Math.min(path.lastTime, now + horizon);
  const close = place.body ? Math.max(place.body.zone, place.radius * 3) : 220;
  let best = -1;
  let bestGap = Infinity;
  let previous = Infinity;
  for (let k = path.first; k < path.count && path.t[k]! <= until + 1; k++) {
    place.motion(path.t[k]!, b);
    const d = Math.hypot(path.x[k]! - b.x, path.y[k]! - b.y);
    if (d < bestGap) {
      best = k;
      bestGap = d;
    }
    // Leaving again after a close pass: that pass is the encounter.
    if (bestGap < close && d > previous && d > bestGap * 1.15) break;
    previous = d;
  }
  if (best < 0) return null;

  const end = path.end;
  const hit = end.kind === 'impact' && place.body !== null && end.body === place.body && end.t <= until + 1;
  let t: number;
  if (hit && best >= path.count - 2) {
    t = end.t;
  } else {
    let lo = Math.max(now, path.t[Math.max(path.first, best - 1)]!);
    let hi = Math.min(until, path.t[Math.min(path.count - 1, best + 1)]!);
    for (let n = 0; n < 24; n++) {
      const m1 = lo + (hi - lo) * 0.382;
      const m2 = lo + (hi - lo) * 0.618;
      if (gap(path, place, m1) < gap(path, place, m2)) hi = m2;
      else lo = m1;
    }
    t = (lo + hi) / 2;
  }
  const distance = gap(path, place, t);
  return {
    t, distance, hit: hit && t === end.t, speed: Math.hypot(a.vx - b.vx, a.vy - b.vy),
    ship: { ...a }, target: { ...b },
  };
}

export interface Flyby {
  body: Body;
  /** Time of the lowest point. */
  t: number;
  distance: number;
  /** Change of speed relative to the star. Positive is a slingshot. */
  gain: number;
  x: number;
  y: number;
}

/** Planets that the path passes without staying: what each pass gives or takes. */
export function findFlybys(path: Trajectory): Flyby[] {
  const out: Flyby[] = [];
  let k = path.first;
  while (k < path.count) {
    const system = path.systems[k]!;
    const outer = planetOf(system.bodies[path.lead[k]!]!);
    if (!outer) {
      k++;
      continue;
    }
    const enter = k;
    let low = k;
    let lowest = Infinity;
    while (k < path.count && path.systems[k] === system && planetOf(system.bodies[path.lead[k]!]!) === outer) {
      if (path.lead[k] === outer.index) {
        const d = Math.hypot(path.x[k]! - path.lx[k]!, path.y[k]! - path.ly[k]!);
        if (d < lowest) {
          lowest = d;
          low = k;
        }
      }
      k++;
    }
    // Only a full pass counts: in from open space and out again.
    if (enter > path.first && k < path.count && lowest < outer.zone * 0.8) {
      const before = Math.hypot(path.vx[enter]!, path.vy[enter]!);
      const after = Math.hypot(path.vx[k]!, path.vy[k]!);
      out.push({ body: outer, t: path.t[low]!, distance: lowest, gain: after - before, x: path.x[low]!, y: path.y[low]! });
    }
  }
  return out;
}

function planetOf(body: Body): Body | null {
  if (body.kind === 'star') return null;
  return body.parent ?? body;
}
