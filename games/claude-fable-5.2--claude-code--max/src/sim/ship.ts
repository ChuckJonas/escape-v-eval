/**
 * The ship: its state, its specification (what upgrades change) and the
 * flight control that turns player input into thruster commands.
 *
 * Flight control is strictly physical.  The player, the stabilizer and the
 * autopilots all act through the same two actuators: the reaction control
 * thrusters (a torque) and the main engine (a force along the ship's axis).
 * Nothing sets the attitude or the velocity directly.
 */

import { angleDiff, clamp } from '../core/math';
import { SHIP_DRAG } from './constants';

/** Everything about the ship that upgrades can change. */
export interface ShipSpec {
  /** Main engine acceleration at full power, m/s². */
  thrust: number;
  /**
   * Extra acceleration from a burning launch booster, m/s².  It fires with
   * the main engine and in proportion to its power, but burns its own
   * propellant: the tank is not drained any faster.
   */
  boost: number;
  /** Delta-v delivered per unit of fuel, m/s. */
  efficiency: number;
  fuelCap: number;
  /** Angular acceleration of the reaction control system, rad/s². */
  rcsAccel: number;
  /** The RCS stops adding spin beyond this rate, rad/s. */
  rcsMaxRate: number;
  hullMax: number;
  /** Touchdown speed that is still safe, m/s. */
  gearSafe: number;
  /** Touchdown speed that destroys the ship, m/s. */
  gearCrash: number;
  dragK: number;
  /** Drogue chute fitted: extra drag at low speed inside an atmosphere. */
  chute: boolean;
  /** Fuel scoop fitted: harvests gas giant atmospheres. */
  scoop: boolean;
}

export function baseShipSpec(): ShipSpec {
  return {
    thrust: 30,
    boost: 0,
    efficiency: 1,
    fuelCap: 400,
    rcsAccel: 5,
    rcsMaxRate: 2.6,
    hullMax: 100,
    gearSafe: 8,
    gearCrash: 20,
    dragK: SHIP_DRAG,
    chute: false,
    scoop: false,
  };
}

/** Acceleration at full power with everything that is burning: the engine, and a lit booster. */
export function fullThrust(spec: ShipSpec): number {
  return spec.thrust + spec.boost;
}

export interface Ship {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Heading in radians, counter-clockwise from +x. */
  angle: number;
  /** Angular velocity, rad/s (positive = counter-clockwise). */
  spin: number;
  fuel: number;
  hull: number;
  /** Main engine power 0..1 right now. */
  power: number;
  /** RCS torque command actually applied, -1..1 (for drawing and sound). */
  rcs: number;
  /** Body the ship stands on, or -1 in flight. */
  landed: number;
  /** Where on that body: angle from the body centre. */
  landAngle: number;
}

/** What the pilot (or an autopilot) is asking for this instant. */
export interface Controls {
  /** +1 = turn left (counter-clockwise), -1 = turn right. */
  turn: number;
  prograde: boolean;
  retrograde: boolean;
  engine: boolean;
  stabilizer: boolean;
  warp: boolean;
}

export function neutralControls(): Controls {
  return { turn: 0, prograde: false, retrograde: false, engine: false, stabilizer: true, warp: false };
}

/** An autopilot's request: a heading to hold and a throttle, either may be absent. */
export interface AutoCommand {
  heading: number | null;
  throttle: number | null;
}

/** Engine power right after ignition; it then climbs to 1 over ENGINE_RAMP seconds. */
export const ENGINE_IDLE = 0.12;
export const ENGINE_RAMP = 0.8;
/** The stabilizer waits this long after the turn keys are released. */
export const STABILIZER_DELAY = 0.12;

export class FlightControl {
  /**
   * Mean engine power over the step just taken.  Thrust and fuel flow are
   * computed from this, not from the power at the end of the step, so that a
   * burn delivers the same impulse whatever the length of the steps.
   */
  effort = 0;
  /**
   * Mean heading over the step just taken: the direction the engine pushed
   * in.  Like `effort`, it makes a burn during a turn independent of the
   * step length.
   */
  aim = 0;
  /** Seconds until the stabilizer may fire. */
  private stabWait = 0;

  /**
   * Update attitude and engine power over `dt` seconds of real time.
   * `travelAngle` is the direction of travel relative to the reference body,
   * or null when the ship is not moving relative to it.
   */
  update(
    ship: Ship,
    spec: ShipSpec,
    c: Controls,
    auto: AutoCommand | null,
    travelAngle: number | null,
    dt: number,
  ): void {
    // --- main engine
    const wantThrottle = auto && auto.throttle !== null ? auto.throttle : c.engine ? 1 : 0;
    if (wantThrottle > 0 && ship.fuel > 0) {
      // Ignition starts at idle power, then power builds up while the engine is held.
      // An autopilot may ask for partial thrust; the pilot's key always asks for full.
      const from = ship.power <= 0 ? Math.min(ENGINE_IDLE, wantThrottle) : ship.power;
      // Seconds of this step during which the power is still rising.
      const rising = clamp((wantThrottle - from) * ENGINE_RAMP, 0, dt);
      ship.power = rising < dt ? wantThrottle : from + rising / ENGINE_RAMP;
      this.effort = dt > 0 ? ship.power - ((ship.power - from) * rising) / (2 * dt) : ship.power;
    } else {
      ship.power = 0;
      this.effort = 0;
    }

    // --- attitude
    this.aim = ship.angle;
    if (ship.landed >= 0) {
      ship.rcs = 0;
      ship.spin = 0;
      return;
    }
    let cmd = 0;
    let hold: number | null = null;
    if (c.turn !== 0) {
      cmd = c.turn;
      this.stabWait = STABILIZER_DELAY;
    } else if (c.prograde && travelAngle !== null) {
      hold = travelAngle;
    } else if (c.retrograde && travelAngle !== null) {
      hold = travelAngle + Math.PI;
    } else if (auto && auto.heading !== null) {
      hold = auto.heading;
    } else if (c.stabilizer || c.prograde || c.retrograde) {
      // The stabilizer fires once its delay has run out, part-way through the step if need be.
      const active = dt - this.stabWait;
      this.stabWait = Math.max(0, -active);
      if (active > 0) cmd = clamp(-ship.spin / (spec.rcsAccel * active), -1, 1) * (active / dt);
    }
    if (hold !== null) {
      cmd = steer(ship, spec, hold, dt);
      this.stabWait = 0;
    }
    // The RCS will not spin the ship up beyond its rate limit.
    if (cmd !== 0 && Math.sign(cmd) !== -Math.sign(ship.spin)) {
      const room = (spec.rcsMaxRate - Math.abs(ship.spin)) / (spec.rcsAccel * Math.max(dt, 1e-6));
      cmd = Math.sign(cmd) * Math.min(Math.abs(cmd), Math.max(0, room));
    }
    ship.rcs = cmd;
    // Constant torque over the step: exact, so turning does not depend on the step length.
    const torque = cmd * spec.rcsAccel;
    this.aim = ship.angle + 0.5 * ship.spin * dt + (torque * dt * dt) / 6;
    ship.angle += ship.spin * dt + 0.5 * torque * dt * dt;
    ship.spin += torque * dt;
    if (ship.angle > Math.PI * 4 || ship.angle < -Math.PI * 4) ship.angle = angleDiff(0, ship.angle);
  }
}

/**
 * RCS command (-1..1) that turns the ship towards `target` and stops there:
 * accelerate towards it, then brake so that the spin reaches zero on arrival.
 */
export function steer(ship: Ship, spec: ShipSpec, target: number, dt: number): number {
  const err = angleDiff(ship.angle, target);
  const absErr = Math.abs(err);
  if (absErr < 0.0015 && Math.abs(ship.spin) < 0.01) return clamp(-ship.spin / (spec.rcsAccel * Math.max(dt, 1e-4)), -1, 1);
  // Spin from which the RCS can still stop exactly on target, with a margin.
  const brake = Math.sqrt(2 * spec.rcsAccel * absErr) * 0.85;
  const wanted = Math.sign(err) * Math.min(spec.rcsMaxRate, brake);
  return clamp((wanted - ship.spin) / (spec.rcsAccel * Math.max(dt, 0.02)), -1, 1);
}
