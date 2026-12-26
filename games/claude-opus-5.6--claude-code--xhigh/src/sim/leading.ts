/** Which body leads the flight: the innermost zone that contains the craft. */
import type { Body, StarSystem } from '../universe/types.ts';
import type { Ephemeris } from './ephemeris.ts';

/** A body keeps the lead a little beyond its zone, so the reference never flickers. */
const HYSTERESIS = 1.06;
/** Share of a comet's zone that counts as standing on it. */
const COMET_GROUND = 0.5;

/** `keep` is the body that leads now. Pass null when there is no history. */
export function leadingBody(system: StarSystem, eph: Ephemeris, x: number, y: number, keep: Body | null): Body {
  let best: Body | null = null;
  for (const planet of system.planets) {
    const share = zoneShare(planet, eph, x, y, keep);
    // A comet can cross the zone of a planet. There it leads only close to its ground.
    if (planet.kind === 'comet' && share < COMET_GROUND) return planet;
    if (share < 1 && !(best && planet.kind === 'comet')) best = planet;
  }
  if (best) {
    for (const moon of best.moons) if (zoneShare(moon, eph, x, y, keep) < 1) return moon;
    return best;
  }
  return strongestStar(system, eph, x, y);
}

function zoneShare(body: Body, eph: Ephemeris, x: number, y: number, keep: Body | null): number {
  const reach = body === keep || body.moons.includes(keep!) ? body.zone * HYSTERESIS : body.zone;
  return Math.hypot(x - eph.x[body.index]!, y - eph.y[body.index]!) / reach;
}

function strongestStar(system: StarSystem, eph: Ephemeris, x: number, y: number): Body {
  let best = system.stars[0]!;
  let bestPull = 0;
  for (const star of system.stars) {
    const pull = star.mu / ((x - eph.x[star.index]!) ** 2 + (y - eph.y[star.index]!) ** 2 + 1);
    if (pull > bestPull) {
      best = star;
      bestPull = pull;
    }
  }
  return best;
}
