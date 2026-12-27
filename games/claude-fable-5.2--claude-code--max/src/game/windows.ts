/**
 * Windows: when to leave, and which way.
 *
 * Bodies move, so most flights have a right moment to begin.  Two cases are
 * simple enough to work out exactly and are counted down on the target line:
 *
 *  - the launch window, from the ground of a planet to one of its moons:
 *    lift off straight up at that moment and the moon arrives overhead just
 *    as the ship reaches its orbit;
 *  - the transfer window, from one planet to another (or to its moons):
 *    leave at that moment and the cheapest path, half an ellipse around the
 *    star, ends where the other planet will be.
 *
 * A window is advice, not a gate: the ship can leave at any time and pay for
 * it in fuel.
 */

import { clamp, wrapPi, wrapTau } from '../core/math';
import { Ephemeris, type Body, type StarSystem } from '../sim/system';
import type { World } from '../sim/world';
import type { Target } from './targets';

/**
 * Allowance in the launch window for the powered part of the climb, plus a
 * margin: the ship gets there a little before the moon, so the moon comes to
 * the ship, at its lowest closing speed and with the most warning.  Found by
 * flying it: see tests/guidance.test.ts.
 */
const LAUNCH_BURN_TIME = 3.2;
/** A window reads "NOW" from this many seconds before its moment. */
export const LAUNCH_NOW = 2.5;
/** Allowance in the transfer window for getting off the ground and out of the planet's sphere. */
const DEPARTURE_TIME = 20;
/**
 * A transfer window counts as open this long before and after its moment
 * (seconds).  It is a planning aid, not a cue: half a minute either way
 * costs a few m/s of correction.
 */
export const TRANSFER_OPEN = 30;
/** Orbits more eccentric than this are no target for a simple transfer (comets). */
const MAX_TRANSFER_ECC = 0.25;

/** The planet a body belongs to: itself, or the planet it is a moon of.  -1 for a star or no body. */
function planetOf(system: StarSystem, body: number): number {
  const b = system.bodies[body];
  if (!b || b.kind === 'star') return -1;
  return b.kind === 'moon' ? b.parent : b.index;
}

function angleOf(eph: Ephemeris, body: number, around: number): number {
  const ox = around >= 0 ? eph.px[around]! : 0;
  const oy = around >= 0 ? eph.py[around]! : 0;
  return Math.atan2(eph.py[body]! - oy, eph.px[body]! - ox);
}

/**
 * Landed on a planet with one of its moons as the target: seconds until the
 * moment to lift off straight up and meet the moon as it passes overhead.
 * Null when there is no such window.
 */
export function launchWindow(world: World, target: Target): number | null {
  const ship = world.ship;
  if (ship.landed < 0 || target.kind === 'gate') return null;
  const { system, eph } = world;
  const moon = system.bodies[target.body]!;
  const planet = system.bodies[ship.landed]!;
  if (moon.kind !== 'moon' || moon.parent !== planet.index || !moon.orbit) return null;
  // A coasting climb straight up, just reaching the moon's orbit, takes this long.
  const a = moon.orbit.a / 2;
  const phase = (r: number): number => {
    const x = Math.acos(clamp(1 - r / a, -1, 1));
    return x - Math.sin(x);
  };
  const climb = Math.sqrt((a * a * a) / planet.gm) * (phase(moon.orbit.a - moon.radius) - phase(planet.radius)) + LAUNCH_BURN_TIME;
  // The moon must be `climb` seconds of its motion short of the point above the pad.
  const rate = moon.orbit.n;
  const gap = ship.landAngle - angleOf(eph, moon.index, planet.index) - rate * climb;
  return wrapTau(rate > 0 ? gap : -gap) / Math.abs(rate);
}

/** The two planets of a transfer: where the ship is, and where the target is. */
function transferEnds(world: World, target: Target): { from: Body; to: Body } | null {
  if (target.kind === 'gate') return null;
  const { system, ship, tele } = world;
  const here = planetOf(system, ship.landed >= 0 ? ship.landed : tele.sphere);
  const there = planetOf(system, target.body);
  if (here < 0 || there < 0 || here === there) return null;
  const from = system.bodies[here]!;
  const to = system.bodies[there]!;
  if (!from.orbit || !to.orbit || from.parent !== to.parent) return null;
  // Both must go round the same way, on orbits that are nearly circles.
  if (from.orbit.n * to.orbit.n <= 0 || from.orbit.e > MAX_TRANSFER_ECC || to.orbit.e > MAX_TRANSFER_ECC) return null;
  return { from, to };
}

/** A planned transfer: the moment to leave one planet for another. */
interface TransferPlan {
  system: StarSystem;
  from: number;
  to: number;
  /** The plan is the first chance to leave from this game time on... */
  earliest: number;
  /** ...and this is the game time at which the ship should be on its way. */
  depart: number;
}

/** The last transfer worked out: the answer stays good until its window has closed. */
let lastPlan: TransferPlan | null = null;
/** A private ephemeris for looking ahead (the world's own must stay at the present). */
let lookahead: Ephemeris | null = null;

/**
 * How far the target planet will be from the far end of the transfer if the
 * ship leaves `from` at time `t` (radians, 0 = a meeting).  The transfer is
 * half an ellipse around the star: it starts at the planet the ship leaves
 * and ends on the opposite side of the star, at the distance where the
 * target then is.
 */
function transferMiss(eph: Ephemeris, from: Body, to: Body, gm: number, t: number): number {
  eph.setTime(t);
  eph.ensure(from.index);
  const ox = from.parent >= 0 ? eph.px[from.parent]! : 0;
  const oy = from.parent >= 0 ? eph.py[from.parent]! : 0;
  const x1 = eph.px[from.index]! - ox;
  const y1 = eph.py[from.index]! - oy;
  const r1 = Math.hypot(x1, y1);
  let r2 = to.orbit!.a;
  let x2 = 0;
  let y2 = 0;
  // The flight time depends on how far out the target is on arrival, and that on the flight time.
  for (let k = 0; k < 3; k++) {
    const semi = (r1 + r2) / 2;
    eph.setTime(t + Math.PI * Math.sqrt((semi * semi * semi) / gm));
    eph.ensure(to.index);
    x2 = eph.px[to.index]! - (to.parent >= 0 ? eph.px[to.parent]! : 0);
    y2 = eph.py[to.index]! - (to.parent >= 0 ? eph.py[to.parent]! : 0);
    r2 = Math.hypot(x2, y2);
  }
  return wrapPi(Math.atan2(y2, x2) - Math.atan2(y1, x1) - Math.PI);
}

/** The first moment at or after `earliest` to leave `from` for `to`, or null when the two never line up. */
function planTransfer(system: StarSystem, from: Body, to: Body, gm: number, earliest: number): number | null {
  if (!lookahead || lookahead.system !== system) lookahead = new Ephemeris(system);
  const eph = lookahead;
  const rate = Math.abs(to.orbit!.n - from.orbit!.n);
  if (rate < 1e-9) return null;
  // The planets line up once per synodic period: look that far ahead, and a little more.
  const step = (2 * Math.PI) / rate / 240;
  let t0 = earliest;
  let m0 = transferMiss(eph, from, to, gm, t0);
  for (let k = 0; k < 300; k++) {
    const t1 = t0 + step;
    const m1 = transferMiss(eph, from, to, gm, t1);
    // A change of sign that is a meeting, not the far side of the circle.
    if (m0 * m1 <= 0 && Math.abs(m0 - m1) < 1) {
      let lo = t0;
      let hi = t1;
      for (let i = 0; i < 12; i++) {
        const mid = 0.5 * (lo + hi);
        if (transferMiss(eph, from, to, gm, mid) * m0 > 0) lo = mid;
        else hi = mid;
      }
      return 0.5 * (lo + hi);
    }
    t0 = t1;
    m0 = m1;
  }
  return null;
}

/**
 * At a planet (on it, around it, or at one of its moons) with a target at
 * another planet: seconds until the transfer window.  Negative while the
 * window has only just passed (down to -TRANSFER_OPEN); null when there is
 * no such transfer.
 */
export function transferWindow(world: World, target: Target): number | null {
  const ends = transferEnds(world, target);
  if (!ends) return null;
  const { from, to } = ends;
  const system = world.system;
  // The window opens DEPARTURE_TIME before the ship has to be on its way,
  // and a window that has only just passed still counts.
  const earliest = world.time + DEPARTURE_TIME - TRANSFER_OPEN;
  let plan = lastPlan;
  if (!plan || plan.system !== system || plan.from !== from.index || plan.to !== to.index || earliest < plan.earliest || earliest > plan.depart) {
    const depart = planTransfer(system, from, to, world.starGm(), earliest);
    if (depart === null) return null;
    plan = lastPlan = { system, from: from.index, to: to.index, earliest, depart };
  }
  return plan.depart - DEPARTURE_TIME - world.time;
}

/**
 * The direction to leave a planet in: along its motion around the star to go
 * outward (or to build up speed for a jump), against it to go inward.  Null
 * when the ship is not in a planet's neighbourhood, or the target is here.
 */
export function departureAngle(world: World, target: Target): number | null {
  const { system, ship, tele, eph } = world;
  const here = planetOf(system, ship.landed >= 0 ? ship.landed : tele.sphere);
  if (here < 0) return null;
  const planet = system.bodies[here]!;
  if (!planet.orbit) return null;
  let outward = true;
  if (target.kind !== 'gate') {
    const there = planetOf(system, target.body);
    if (there === here) return null;
    const to = there >= 0 ? system.bodies[there]! : null;
    // The star itself, or a planet closer in: brake against the planet's motion.
    outward = to !== null && to.orbit !== null && to.orbit.a > planet.orbit.a;
  }
  // The planet's velocity relative to what it orbits.
  const vx = eph.vx[here]! - (planet.parent >= 0 ? eph.vx[planet.parent]! : 0);
  const vy = eph.vy[here]! - (planet.parent >= 0 ? eph.vy[planet.parent]! : 0);
  return Math.atan2(outward ? vy : -vy, outward ? vx : -vx);
}
