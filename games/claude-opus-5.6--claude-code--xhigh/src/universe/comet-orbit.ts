/** Turns a comet's orbit so that the comet never flies through a planet or a moon. */
import { TAU, clamp } from '../core/math.ts';
import { hashSeed, Rng } from '../core/rng.ts';
import { bodyMotion } from '../sim/ephemeris.ts';
import type { Body, StarSystem } from './types.ts';

/** The way is clear for this many seconds of flight. No run lasts as long. */
const CLEAR_TIME = 10_000;
/** Free height over planets and moons, in metres. A ship may be standing on the comet. */
const PLANET_ROOM = 150;
const MOON_ROOM = 60;
const TRIES = 600;
/** Steps toward the closest point of a pass. */
const LOOKS = 4;

/**
 * The comet crosses the orbit of every planet twice per round. Most turns of
 * the orbit lead to a collision sooner or later, so this tries many of them and
 * takes the first that stays clear, or else the best one.
 */
export function clearCometOrbit(system: StarSystem, comet: Body): void {
  const rng = new Rng(hashSeed(comet.seed, 31));
  const orbit = comet.orbit!;
  let best = { peri: orbit.peri, phase: orbit.phase, room: -Infinity };
  for (let n = 0; n < TRIES && best.room < 0; n++) {
    if (n > 0) {
      orbit.peri = rng.range(0, TAU);
      orbit.phase = rng.range(0, TAU);
    }
    const room = spareRoom(system, comet, best.room);
    if (room > best.room) best = { peri: orbit.peri, phase: orbit.phase, room };
  }
  orbit.peri = best.peri;
  orbit.phase = best.phase;
}

/** Smallest distance beyond the wanted room over all passes. Stops early once it is not above `enough`. */
function spareRoom(system: StarSystem, comet: Body, enough: number): number {
  let room = Infinity;
  for (const planet of system.planets) {
    if (planet.kind !== 'planet') continue;
    // Near the ends of its orbit the comet runs along beside a planet for a while. One look at the crossing is not enough.
    for (const side of [0, -1, 1]) {
      for (const t of crossings(comet, planet.orbit!.a + side * (planet.radius + PLANET_ROOM))) {
        room = Math.min(room, roomOnPass(system, comet, planet, t));
        if (room <= enough) return room;
      }
    }
  }
  return room;
}

/** The times at which the comet is at `distance` from the star, from shortly before the start of a run. */
function* crossings(comet: Body, distance: number): Generator<number> {
  const { a, e, phase, rate } = comet.orbit!;
  // A planet just beyond the end of the orbit counts as well: the turning point is then the closest one.
  const cosE = clamp((1 - distance / a) / e, -1, 1);
  const period = TAU / Math.abs(rate);
  for (const E of [Math.acos(cosE), -Math.acos(cosE)]) {
    const first = (E - e * Math.sin(E) - phase) / rate;
    for (let t = first - period * Math.floor((first + 60) / period); t < CLEAR_TIME; t += period) yield t;
  }
}

const c = { x: 0, y: 0, vx: 0, vy: 0 };
const p = { x: 0, y: 0, vx: 0, vy: 0 };

function roomOnPass(system: StarSystem, comet: Body, planet: Body, middle: number): number {
  bodyMotion(system, comet, middle, c);
  bodyMotion(system, planet, middle, p);
  const reach = planet.zone + planet.orbit!.a * planet.orbit!.e * 2 + PLANET_ROOM;
  if (Math.hypot(c.x - p.x, c.y - p.y) > reach) return Infinity;
  let room = nearest(system, comet, planet, middle) - PLANET_ROOM;
  for (const moon of planet.moons) room = Math.min(room, nearest(system, comet, moon, middle) - MOON_ROOM);
  return room;
}

/** Free height at the closest approach near time `t`. Each look aims at the closest point as seen from the last one. */
function nearest(system: StarSystem, comet: Body, body: Body, t: number): number {
  let free = Infinity;
  for (let look = 0; look < LOOKS; look++) {
    bodyMotion(system, comet, t, c);
    bodyMotion(system, body, t, p);
    const x = c.x - p.x;
    const y = c.y - p.y;
    const vx = c.vx - p.vx;
    const vy = c.vy - p.vy;
    free = Math.min(free, Math.hypot(x, y) - body.radius - comet.radius);
    t -= (x * vx + y * vy) / Math.max(400, vx * vx + vy * vy);
  }
  return free;
}
