// The ship: its state and how the actuators behave. The RCS only changes the
// spin rate and the main engine only adds velocity along the nose, whether a
// human or a flight computer is in command.

import { clamp, wrapAngle, TAU } from '../core/math.js';
import { createMotion } from './physics.js';

/** Seconds after releasing a turn key before the stabilizer acts. */
export const STAB_DELAY = 0.1;
/** Power of the engine the instant the key is pressed (ramps to 1). */
export const IGNITION_POWER = 0.3;
export const RAMP_PER_SECOND = 1.3;

export function createShip(stats) {
  return {
    motion: createMotion(),
    angle: Math.PI / 2,
    spin: 0,
    power: 0,
    fuel: stats.fuelMax,
    hull: stats.hullMax,
    mode: 'landed', // 'landed' | 'flying' | 'dead'
    landed: { body: 0, angle: Math.PI / 2 },
    stabilizer: true,
    releaseTimer: 0,
    /** Thrust of a strapped-on booster, m/s² (0 without one). */
    booster: 0,
    /** Signed RCS output this step, -1..1 (positive turns counter-clockwise). */
    rcs: 0,
    thrusting: false,
  };
}

/**
 * Rotation for one step. cmd: { turn: -1|0|1, aim: angle|null }
 * dt is in the player's time: controls never get stronger under time warp.
 */
export function updateAttitude(ship, cmd, dt, stats) {
  const alpha = stats.turnAccel;
  let torque = 0;
  if (cmd.turn !== 0) {
    const want = cmd.turn * stats.spinMax;
    torque = clamp((want - ship.spin) / dt, -alpha, alpha);
    ship.releaseTimer = STAB_DELAY;
  } else if (cmd.aim !== null && cmd.aim !== undefined) {
    const err = wrapAngle(cmd.aim - ship.angle);
    const mag = Math.abs(err);
    // Fastest rate we can still brake from, gentle for the last few degrees.
    const rate = Math.min(stats.spinMax, Math.sqrt(2 * alpha * 0.75 * mag), mag * 7);
    const want = Math.sign(err) * rate;
    torque = clamp((want - ship.spin) * Math.min(22, 0.85 / dt), -alpha * 1.3, alpha * 1.3);
    ship.releaseTimer = STAB_DELAY;
  } else if (ship.stabilizer) {
    if (ship.releaseTimer > 0) ship.releaseTimer -= dt;
    else if (ship.spin !== 0) {
      const strong = alpha * 1.6;
      torque = clamp(-ship.spin / dt, -strong, strong);
    }
  }
  ship.spin += torque * dt;
  if (Math.abs(ship.spin) < 1e-6) ship.spin = 0;
  ship.angle = wrapAngle(ship.angle + ship.spin * dt);
  ship.rcs = clamp(torque / alpha, -1, 1);
}

/**
 * Spools the main engine towards the requested level (0..1). Releasing stops
 * it at once. Returns the acceleration along the nose, m/s².
 */
export function updateEngine(ship, request, dt, stats) {
  if (request > 0 && ship.fuel > 0) {
    const from = Math.max(ship.power, IGNITION_POWER * request);
    ship.power = Math.min(request, from + RAMP_PER_SECOND * dt);
  } else {
    ship.power = 0;
  }
  ship.thrusting = ship.power > 0;
  const accel = Math.max(stats.accel, ship.booster) * ship.power;
  if (accel > 0) ship.fuel = Math.max(0, ship.fuel - accel * dt * stats.fuelRate);
  return accel;
}

/** Keeps angles tidy for display. */
export function headingDegrees(angle) {
  let d = ((Math.PI / 2 - angle) % TAU) / TAU;
  if (d < 0) d += 1;
  return Math.round(d * 360) % 360;
}
