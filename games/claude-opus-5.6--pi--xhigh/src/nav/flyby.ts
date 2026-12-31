import type { Body } from '../sim/body.ts';
import type { StarSystem } from '../sim/system.ts';
import type { Trajectory } from '../sim/trajectory.ts';

/** A pass through the influence of a planet, and what it does to the speed around the star. */
export interface Flyby {
  body: Body;
  /** Indices on the path. */
  exit: number;
  gain: number;
}

const STRIDE = 20;

/**
 * Finds the first planet that the path passes and leaves again.
 * @param entered the planet that the ship is passing already, with its entry speed
 */
export function findFlyby(
  system: StarSystem, path: Trajectory, fromStep: number,
  entered: { body: Body; entrySpeed: number } | null,
): Flyby | null {
  let planet = entered?.body ?? null;
  let entrySpeed = entered?.entrySpeed ?? 0;
  const first = path.indexOf(fromStep);
  const planetAt = (i: number) => {
    const region = path.region[i]!;
    const body = region >= 0 ? system.bodies[region] : undefined;
    return body ? body.parent ?? body : null;
  };
  let started = entered !== null || planetAt(first) === null;
  for (let i = first; i < path.length; i += STRIDE) {
    // Beyond the edge of the system, the numbers of the bodies mean other bodies.
    if (Math.hypot(path.x[i]! - system.x, path.y[i]! - system.y) > system.radius * 1.05) return null;
    const here = planetAt(i);
    if (!started) {
      // Skip the planet that the ship is leaving under its own power.
      started = here === null;
      continue;
    }
    if (here === planet) continue;
    const speed = Math.hypot(path.vx[i]!, path.vy[i]!);
    if (planet) return { body: planet, exit: i, gain: speed - entrySpeed };
    planet = here;
    entrySpeed = speed;
  }
  return null;
}
