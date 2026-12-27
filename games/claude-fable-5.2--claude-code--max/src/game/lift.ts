/**
 * Heavy worlds: what it costs to take off again.
 *
 * Difficulty comes from where the pilot goes.  A world whose gravity is close
 * to the engine's thrust costs a great deal of fuel to leave, and one whose
 * gravity is above it cannot be left at all.  The game says so before the
 * pilot commits (map, contract offers), and the tow service knows the same
 * rule.
 */

import { SHIP_CONTACT } from '../sim/constants';
import { ENGINE_IDLE, ENGINE_RAMP, type ShipSpec } from '../sim/ship';
import { airDensity, type Body } from '../sim/system';

/** A world is too heavy to leave when the lift-off would take more than this share of a full tank. */
const STRANDED_TANK = 0.85;
/** ...and worth a word of caution from this share on. */
const HEAVY_TANK = 0.4;
/** Time step of the trial climb, s. */
const CLIMB_STEP = 0.05;
/** A climb that has not got away after this long never will, s. */
const CLIMB_LIMIT = 90;

/** Lift-off costs already worked out: per body, for the fitting last asked about. */
const known = new WeakMap<Body, { thrust: number; efficiency: number; dragK: number; fuel: number }>();

/**
 * Fuel a lift-off from body `b` costs: a climb straight up at full power, from
 * standing on the ground until the ship is fast enough to coast away for
 * good.  The climb is flown here in one dimension with the real engine (its
 * power builds up), the real fall-off of gravity with height and the real
 * air, so the figure the pilot is shown is the one the tank will show.
 * Infinity when the engine cannot lift the ship.
 */
export function liftFuel(b: Body, spec: ShipSpec): number {
  const seen = known.get(b);
  if (seen && seen.thrust === spec.thrust && seen.efficiency === spec.efficiency && seen.dragK === spec.dragK) return seen.fuel;
  const fuel = climb(b, spec);
  known.set(b, { thrust: spec.thrust, efficiency: spec.efficiency, dragK: spec.dragK, fuel });
  return fuel;
}

function climb(b: Body, spec: ShipSpec): number {
  const ground = b.radius + SHIP_CONTACT;
  if (b.gm / (ground * ground) >= spec.thrust) return Infinity;
  const flow = spec.thrust / spec.efficiency;
  let r = ground;
  let v = 0;
  let power = ENGINE_IDLE;
  let fuel = 0;
  for (let t = 0; t < CLIMB_LIMIT; t += CLIMB_STEP) {
    const next = Math.min(1, power + CLIMB_STEP / ENGINE_RAMP);
    const mean = (power + next) / 2;
    power = next;
    fuel += flow * mean * CLIMB_STEP;
    const drag = b.atmosphere ? spec.dragK * airDensity(b.atmosphere, r - b.radius) * v * v : 0;
    const a = spec.thrust * mean - b.gm / (r * r) - drag;
    // The ground holds the ship until the engine carries it.
    if (r <= ground && v + a * CLIMB_STEP <= 0) continue;
    r += v * CLIMB_STEP + 0.5 * a * CLIMB_STEP * CLIMB_STEP;
    v += a * CLIMB_STEP;
    // Fast enough to coast away, and above the air that would slow it again.
    if (0.5 * v * v >= b.gm / r && (!b.atmosphere || r - b.radius >= b.atmosphere.height)) return fuel;
  }
  return Infinity;
}

/** A ship with this fitting cannot get away from body `b`, even on a full tank. */
export function stranded(b: Body, spec: ShipSpec): boolean {
  return b.landable && liftFuel(b, spec) > spec.fuelCap * STRANDED_TANK;
}

/** A warning about taking off again from body `b`, or ''. */
export function liftCaution(b: Body, spec: ShipSpec): string {
  if (!b.landable) return '';
  const fuel = liftFuel(b, spec);
  if (fuel === Infinity) {
    // Air and a chute still let the ship down in one piece; nothing else does.
    return b.atmosphere && spec.chute ? 'too heavy: your engine cannot lift off there' : 'too heavy: your engine cannot land or lift off there';
  }
  if (stranded(b, spec)) return 'too heavy: getting away again takes more fuel than you carry';
  if (fuel > spec.fuelCap * HEAVY_TANK) return `heavy: lift-off costs about ${Math.round(fuel / 10) * 10} fuel`;
  return '';
}
