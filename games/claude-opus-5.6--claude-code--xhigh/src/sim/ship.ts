/** The ship: its state, what it can do, and how it turns. */
import { approach, clamp, lerp, wrapAngle, type Motion } from '../core/math.ts';
import type { Body } from '../universe/types.ts';
import { ENGINE_SPOOL, STABILIZER_DELAY, TURN_RAMP, TURN_START } from './tuning.ts';

/** Everything that upgrades can change. */
export interface ShipStats {
  /** Main engine acceleration at full power, m/s². */
  thrust: number;
  /** Fuel units per second at full power. */
  burn: number;
  tank: number;
  hull: number;
  /** RCS angular acceleration, rad/s². */
  turnPower: number;
  turnLimit: number;
  /** Touchdowns up to this speed do no damage. */
  safeSpeed: number;
  /** Shares of damage that shields absorb, 0..1. */
  heatShield: number;
  radShield: number;
  /** Fuel units per second from a gas giant's upper air. 0 without a scoop. */
  scoop: number;
  /** Reach and highest closing speed of the parcel hook. */
  hookRange: number;
  hookSpeed: number;
}

export const BASE_STATS: Readonly<ShipStats> = {
  thrust: 30,
  burn: 2.4,
  tank: 100,
  hull: 100,
  turnPower: 6,
  turnLimit: 2.7,
  safeSpeed: 9,
  heatShield: 0,
  radShield: 0,
  scoop: 0,
  hookRange: 70,
  hookSpeed: 16,
};

export interface Landing {
  body: Body;
  /** Position on the ground, in the body's own turning frame. */
  longitude: number;
  /** Leftover tilt that the legs level out after touchdown. */
  tilt: number;
}

export interface Ship extends Motion {
  angle: number;
  spin: number;
  /** Main engine power, 0..1. */
  power: number;
  /** RCS torque in use, -1 (counter-clockwise) .. 1 (clockwise). */
  rcs: number;
  fuel: number;
  hull: number;
  landed: Landing | null;
  stabilizer: boolean;
  /** Seconds since the last turn command. */
  idleTurn: number;
  /** Seconds that a turn key has been held. */
  heldTurn: number;
}

/** What the pilot, or the autopilot, asks for during one tick. */
export interface Command {
  /** -1 left, 1 right. */
  turn: number;
  /** Heading to turn to and hold, or null. */
  aim: number | null;
  /** Requested engine power. The player's key gives 1. */
  throttle: number;
}

export function createShip(stats: ShipStats): Ship {
  return {
    x: 0, y: 0, vx: 0, vy: 0, angle: -Math.PI / 2, spin: 0, power: 0, rcs: 0,
    fuel: stats.tank, hull: stats.hull, landed: null, stabilizer: true, idleTurn: 1, heldTurn: 0,
  };
}

/** Turns the ship with the RCS. `dt` is the pilot's time, not the warped time. */
export function steer(ship: Ship, stats: ShipStats, command: Command, dt: number): void {
  let torque = 0;
  if (command.turn === 0) ship.heldTurn = 0;
  if (command.turn !== 0) {
    ship.idleTurn = 0;
    ship.heldTurn += dt;
    const wanted = command.turn * stats.turnLimit;
    const pushing = command.turn > 0 ? ship.spin < wanted : ship.spin > wanted;
    // Against the present spin the thrusters help with full power at once.
    const share = ship.spin * command.turn < 0 ? 1 : lerp(TURN_START, 1, Math.min(1, ship.heldTurn / TURN_RAMP));
    torque = pushing ? clamp(spinToward(ship.spin, wanted, stats, dt), -share, share) : 0;
  } else if (command.aim !== null) {
    ship.idleTurn = 0;
    const error = wrapAngle(command.aim - ship.angle);
    // The fastest spin that can still stop in time.
    const braking = Math.sqrt(2 * stats.turnPower * 0.7 * Math.abs(error));
    const wanted = Math.sign(error) * Math.min(stats.turnLimit, braking, Math.abs(error) * 9);
    torque = spinToward(ship.spin, wanted, stats, dt);
  } else {
    ship.idleTurn += dt;
    if (ship.stabilizer && ship.idleTurn > STABILIZER_DELAY && ship.spin !== 0) {
      torque = spinToward(ship.spin, 0, stats, dt);
    }
  }
  ship.spin += torque * stats.turnPower * dt;
  if (Math.abs(ship.spin) < 1e-6) ship.spin = 0;
  ship.angle = wrapAngle(ship.angle + ship.spin * dt);
  ship.rcs = torque;
}

/** Torque share that brings `spin` to `wanted` as fast as the RCS allows. */
function spinToward(spin: number, wanted: number, stats: ShipStats, dt: number): number {
  return clamp((wanted - spin) / (stats.turnPower * dt), -1, 1);
}

/** Lets the engine spool up, or cuts it, and burns fuel. */
export function runEngine(ship: Ship, stats: ShipStats, command: Command, dt: number): void {
  const wanted = ship.fuel > 0 ? clamp(command.throttle, 0, 1) : 0;
  ship.power = wanted < ship.power ? wanted : approach(ship.power, wanted, dt / ENGINE_SPOOL);
  ship.fuel = Math.max(0, ship.fuel - ship.power * stats.burn * dt);
}

export type LandingRating = 'safe' | 'risky' | 'fatal';

/** Speed above the safe limit at which a full, unarmoured hull breaks. */
const CRUSH_MARGIN = 24;

/** Hull damage of a touchdown. `tilt` is the angle from upright in radians. */
export function touchdownDamage(stats: ShipStats, speed: number, tilt: number): number {
  const lean = Math.max(0, Math.abs(tilt) - 0.45) * 14;
  const excess = Math.max(0, speed - stats.safeSpeed) + lean * clamp(speed / 6, 0.2, 1);
  return excess <= 0 ? 0 : 4 + 96 * (excess / CRUSH_MARGIN) ** 1.25;
}

export function rateLanding(stats: ShipStats, hull: number, speed: number, tilt = 0): LandingRating {
  const damage = touchdownDamage(stats, speed, tilt);
  return damage <= 0 ? 'safe' : damage < hull ? 'risky' : 'fatal';
}
