import { heatDamage } from '../sim/body.ts';
import { DT } from '../sim/constants.ts';
import type { Trajectory } from '../sim/trajectory.ts';
import type { Universe } from '../sim/universe.ts';

const STRIDE = 20;

/** Hull points that the heat of the stars will cost along a path. */
export function pathDamage(universe: Universe, path: Trajectory, fromStep: number, heatFactor: number): number {
  let sum = 0;
  for (let i = path.indexOf(fromStep); i < path.length; i += STRIDE) {
    if (path.region[i]! >= 0) continue;
    const x = path.x[i]!;
    const y = path.y[i]!;
    for (const system of universe.systemsNear(x, y)) {
      for (const star of system.stars) {
        const step = path.start + i;
        sum += heatDamage(star, Math.hypot(x - system.bodyX(star, step), y - system.bodyY(star, step)));
      }
    }
  }
  return sum * STRIDE * DT * heatFactor;
}
