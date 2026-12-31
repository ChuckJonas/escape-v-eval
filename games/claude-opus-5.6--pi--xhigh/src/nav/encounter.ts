import type { Body } from '../sim/body.ts';
import { DT, SHIP_FOOT } from '../sim/constants.ts';
import type { Trajectory } from '../sim/trajectory.ts';
import type { Universe } from '../sim/universe.ts';

/** How a path meets a body. */
export interface Encounter {
  body: Body;
  step: number;
  /** Lowest altitude above the surface. Negative or zero for an impact. */
  altitude: number;
  relativeSpeed: number;
  impact: boolean;
}

const COARSE = 12;

/**
 * Finds where a path comes closest to a body. Inside the body's influence the
 * first pass counts. Otherwise the closest point of the whole path does.
 * @param last index of the last point to look at
 */
export function findEncounter(
  universe: Universe, path: Trajectory, body: Body, fromStep: number, last = path.length - 1,
): Encounter | null {
  if (path.length === 0) return null;
  const system = universe.systemOf(body);
  const first = path.indexOf(fromStep);
  const distanceAt = (i: number) => Math.hypot(
    path.x[i]! - system.bodyX(body, path.start + i), path.y[i]! - system.bodyY(body, path.start + i),
  );

  let best = first;
  let bestDistance = Infinity;
  for (let i = first; i <= last; i += COARSE) {
    const d = distanceAt(i);
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    } else if (bestDistance < body.influence * 0.9 && d > bestDistance * 1.15 + 10) {
      break;
    }
  }
  const impact = path.hitBody === body && path.length - 1 - best <= COARSE;
  if (impact) best = last;
  else {
    const from = Math.max(first, best - COARSE);
    const to = Math.min(last, best + COARSE);
    for (let i = from; i <= to; i++) {
      const d = distanceAt(i);
      if (d < bestDistance) {
        bestDistance = d;
        best = i;
      }
    }
  }
  const step = path.start + best;
  const velocity = { x: 0, y: 0 };
  system.bodyVelocity(body, step, velocity);
  return {
    body, step, impact,
    altitude: impact ? 0 : bestDistance - body.radius - SHIP_FOOT,
    relativeSpeed: Math.hypot(path.vx[best]! - velocity.x, path.vy[best]! - velocity.y),
  };
}

export function secondsUntil(encounter: Encounter, step: number): number {
  return (encounter.step - step) * DT;
}
