/**
 * The ship: state, RCS attitude control, the main engine, and the stabilizer.
 *
 * Everything here acts through forces and torques. Nothing sets position or velocity
 * directly, so every flight aid (the autopilot included) obeys the same physics.
 */

import { SHIP, HAZARD } from '../core/config.js';


/** Wrap an angle to (-pi, pi]. */
export function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * @param {object} init  x, y, vx, vy, t, heading, and optionally landed { body, angle }
 * @param {object} stats derived ship stats (see game/upgrades.js)
 */
export function createShip(init, stats) {
  return {
    x: init.x,
    y: init.y,
    vx: init.vx,
    vy: init.vy,
    t: init.t,
    step: init.step || 0,
    heading: init.heading,
    omega: 0,
    alpha: 0,          // RCS angular acceleration applied last step (for drawing thrusters)
    power: 0,          // main engine power, 0..1
    thrustNow: 0,      // engine power actually applied last step (for drawing the flame)
    fuel: stats.tank,
    hull: stats.hullMax,
    shield: stats.shieldPool,
    shieldQuiet: 0,    // seconds since last hit (shield recharge timer)
    stabTimer: 0,      // seconds since turn keys were released
    landed: init.landed || null,
    ref: -1,           // reference body index, chosen by the game from sphere of influence
    dead: false,
  };
}

/** Total ship mass: dry hull, fitted upgrades, and propellant. */
export function massOf(ship, stats) {
  return SHIP.DRY_MASS + stats.upMass + SHIP.MASS_PER_FUEL * ship.fuel;
}

/** Engine acceleration vector at the current power, km/s^2. Zero when out of propellant. */
export function thrustAccel(ship, stats, out) {
  if (ship.power <= 0 || ship.fuel <= 0) {
    out[0] = 0;
    out[1] = 0;
    return out;
  }
  const a = (stats.thrust * ship.power) / massOf(ship, stats);
  out[0] = a * Math.cos(ship.heading);
  out[1] = a * Math.sin(ship.heading);
  return out;
}

/** Engine power follows the key: it builds while held and stops on release. */
export function updatePower(ship, engineHeld, h) {
  if (engineHeld && ship.fuel > 0) {
    ship.power = Math.min(1, ship.power + h / SHIP.ENGINE_RISE);
  } else {
    ship.power = Math.max(0, ship.power - h / SHIP.ENGINE_FALL);
  }
}

/** Burn propellant for this step's engine power. */
export function burnFuel(ship, h) {
  ship.fuel = Math.max(0, ship.fuel - SHIP.FUEL_BURN * ship.power * h);
}

/**
 * RCS attitude control for one major step.
 *
 * Priority: turn keys > prograde/retrograde tracking > stabilizer > free drift.
 * - Turn keys fire the RCS at a constant angular acceleration until the rate limit.
 * - Tracking is a PD controller on heading against the velocity direction relative to the
 *   reference frame (refVx, refVy). It uses the same RCS authority as a turn key.
 * - The stabilizer only opposes rotation. It never chooses a direction. With it off, a
 *   spinning ship keeps spinning.
 *
 * @param {object} ship
 * @param {{left:boolean,right:boolean,prograde:boolean,retro:boolean,stab:boolean}} input
 * @param {object} stats  needs rcsAlpha, rcsRate
 * @param {number} h      step, seconds
 * @param {number} refVx  velocity of the ship relative to the reference frame
 * @param {number} refVy
 */
export function updateAttitude(ship, input, stats, h, refVx, refVy) {
  const A = stats.rcsAlpha;
  const turnDir = input.left === input.right ? 0 : input.left ? 1 : -1;
  let alpha = 0;

  if (turnDir !== 0) {
    ship.stabTimer = 0;
    alpha = turnDir * A;
    if ((turnDir > 0 && ship.omega >= stats.rcsRate) || (turnDir < 0 && ship.omega <= -stats.rcsRate)) {
      alpha = 0;
    }
  } else {
    ship.stabTimer += h;
    if (input.prograde || input.retro) {
      const speed = Math.hypot(refVx, refVy);
      if (speed > 1e-6) {
        const target = Math.atan2(refVy, refVx) + (input.retro ? Math.PI : 0);
        const err = wrapAngle(target - ship.heading);
        alpha = clamp(SHIP.TRACK_KP * err - SHIP.TRACK_KD * ship.omega, -A, A);
      }
    } else if (input.stab && ship.stabTimer >= SHIP.STAB_DELAY) {
      alpha = clamp(-SHIP.STAB_GAIN * ship.omega, -A, A);
      if (Math.abs(ship.omega) < 1e-3 && Math.abs(alpha) < 1e-3) {
        ship.omega = 0;
        alpha = 0;
      }
    }
  }

  ship.heading = wrapAngle(ship.heading + (ship.omega + 0.5 * alpha * h) * h);
  ship.omega += alpha * h;
  ship.alpha = alpha;
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Shield recharges after a quiet period. */
export function updateShield(ship, stats, h) {
  if (!stats.shieldPool) return;
  ship.shieldQuiet += h;
  if (ship.shieldQuiet > HAZARD.SHIELD_DELAY && ship.shield < stats.shieldPool) {
    ship.shield = Math.min(stats.shieldPool, ship.shield + HAZARD.SHIELD_RECHARGE * h);
  }
}

/** Apply damage to the hull, using the shield first. Returns the damage that got through. */
export function applyDamage(ship, amount, stats) {
  if (amount <= 0 || ship.dead) return 0;
  let remaining = amount;
  if (ship.shield > 0) {
    const absorbed = Math.min(ship.shield, remaining);
    ship.shield -= absorbed;
    remaining -= absorbed;
    ship.shieldQuiet = 0;
  }
  ship.hull = Math.max(0, ship.hull - remaining);
  if (ship.hull <= 0) ship.dead = true;
  return remaining;
}

