import { clamp, DEG, wrapAngle } from '../core/math.ts';
import { DT } from './constants.ts';
import type { Motion } from './motion.ts';

/** Everything about the ship that upgrades can change. */
export interface ShipStats {
  /** Tonnes, without fuel and cargo. */
  dryMass: number;
  /** Tonnes of fuel in a full tank. */
  fuelCapacity: number;
  /** Kilonewtons at full power. */
  thrust: number;
  /** Metres per second. Higher values make the same fuel last longer. */
  exhaustSpeed: number;
  /** Radians per second² from the reaction control thrusters. */
  turnRate: number;
  maxHull: number;
  /** Touchdown speed without damage. */
  safeLanding: number;
  /** Touchdown speed that costs 100 points of hull. */
  hardLanding: number;
  /** Fractions of heat, air friction, radiation, and rock damage that get through. */
  heatFactor: number;
  frictionFactor: number;
  radiationFactor: number;
  rockFactor: number;
  /** Tonnes of fuel per second. */
  scoopRate: number;
  melterRate: number;
  /** Hull points per second. */
  selfRepair: number;
}

export interface Landing {
  bodyId: string;
  /** Position on the surface, in the body's own rotating frame. */
  offset: number;
}

export interface Ship extends Motion {
  /** Direction of the nose in world angle. Screen y points down, so left turns are negative. */
  angle: number;
  spin: number;
  fuel: number;
  hull: number;
  /** Main engine power, 0 to 1. */
  power: number;
  /** Reaction control torque, -1 (left) to 1 (right). */
  torque: number;
  stabilizer: boolean;
  /** Seconds since the player last turned the ship by hand. */
  sinceTurn: number;
  landed: Landing | null;
  cargoMass: number;
  stats: ShipStats;
}

/** What the player, or the autopilot, asks of the ship during a step. */
export interface FlightCommand {
  turn: -1 | 0 | 1;
  engine: boolean;
  /** Direction to point at and hold, or null. */
  aim: number | null;
  /** Upper limit of the engine power. Only the autopilot throttles. */
  throttle: number;
}

/** Fastest rotation that the thrusters build up. */
const MAX_SPIN = 3;
const STABILIZER_DELAY = 0.1;
/** The engine starts at this power, and builds up from there. */
const IGNITION_POWER = 0.18;
const POWER_RISE = 1.3;

/** Below this lean a touchdown counts as upright. */
export const SAFE_LEAN = 28 * DEG;

export function shipMass(ship: Ship): number {
  return ship.stats.dryMass + ship.fuel + ship.cargoMass;
}

/** Acceleration at full power, right now. */
export function maxAcceleration(ship: Ship): number {
  return ship.stats.thrust / shipMass(ship);
}

/** Speed change that the remaining fuel allows. */
export function remainingDeltaV(ship: Ship): number {
  const empty = ship.stats.dryMass + ship.cargoMass;
  return ship.stats.exhaustSpeed * Math.log((empty + ship.fuel) / empty);
}

/** Torque that turns the ship to an angle and holds it there, without overshoot. */
export function attitudeTorque(ship: Ship, target: number): number {
  const error = wrapAngle(target - ship.angle);
  const accel = ship.stats.turnRate;
  const size = Math.abs(error);
  if (size < 0.004 && Math.abs(ship.spin) < 0.02) return clamp(-ship.spin / (accel * DT), -1, 1);
  const wanted = Math.sign(error) * Math.min(MAX_SPIN, size * 9, Math.sqrt(1.3 * accel * size));
  return clamp((wanted - ship.spin) / (accel * DT), -1, 1);
}

/** Turns the ship and runs its engine for one step. Returns the thrust acceleration. */
export function operateShip(ship: Ship, command: FlightCommand, out: { x: number; y: number }): void {
  const accel = ship.stats.turnRate;
  ship.torque = 0;
  if (!ship.landed) {
    if (command.turn !== 0) {
      ship.sinceTurn = 0;
      if (ship.spin * command.turn < MAX_SPIN) ship.torque = command.turn;
    } else {
      ship.sinceTurn += DT;
      if (command.aim !== null) ship.torque = attitudeTorque(ship, command.aim);
      else if (ship.stabilizer && ship.sinceTurn > STABILIZER_DELAY && ship.spin !== 0) {
        ship.torque = clamp(-ship.spin / (accel * DT), -1, 1);
      }
    }
    ship.spin += ship.torque * accel * DT;
    if (Math.abs(ship.spin) < 1e-6) ship.spin = 0;
    ship.angle = wrapAngle(ship.angle + ship.spin * DT);
  }

  if (command.engine && ship.fuel > 0) {
    ship.power = Math.min(command.throttle, Math.max(ship.power, IGNITION_POWER) + POWER_RISE * DT);
  } else {
    ship.power = 0;
  }
  const force = ship.stats.thrust * ship.power;
  const a = force / shipMass(ship);
  ship.fuel = Math.max(0, ship.fuel - (force / ship.stats.exhaustSpeed) * DT);
  out.x = Math.cos(ship.angle) * a;
  out.y = Math.sin(ship.angle) * a;
}

export type TouchdownRating = 'safe' | 'risky' | 'fatal';

/** Hull damage of a touchdown on solid ground. */
export function touchdownDamage(stats: ShipStats, speed: number, lean = 0): number {
  const overLean = Math.max(0, Math.abs(lean) - SAFE_LEAN);
  // Leaning over makes every metre per second count for more.
  const effective = speed * (1 + overLean * 0.9) + overLean * 6;
  if (effective <= stats.safeLanding) return 0;
  const t = (effective - stats.safeLanding) / (stats.hardLanding - stats.safeLanding);
  return 4 + 96 * Math.pow(t, 1.25);
}

export function rateDamage(damage: number, hull: number): TouchdownRating {
  if (damage <= 0) return 'safe';
  return damage >= hull ? 'fatal' : 'risky';
}
