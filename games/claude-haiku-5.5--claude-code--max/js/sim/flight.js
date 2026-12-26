/**
 * One major physics step of the ship: controls, engine, landed state, free flight, contacts,
 * hazards and gates. The game loop calls step() once per fixed step; the predictor reuses the
 * same integrator, so coasting paths match the real flight exactly.
 */

import { SIM, SHIP, HAZARD, UNIVERSE } from '../core/config.js';
import { RNG, hashSeed } from '../core/rng.js';
import { Integrator, findContact, judgeTouchdown, tiltDegrees, liftsOff, gateCrossed } from './physics.js';
import { KIND } from './system.js';
import {
  createShip,
  updateAttitude,
  updatePower,
  thrustAccel,
  burnFuel,
  updateShield,
  applyDamage,
  wrapAngle,
} from './ship.js';

/** Liftoff nudge above the surface, km. Keeps the first step clear of the body it leaves. */
const LIFT_CLEARANCE = 0.02;
const LIFT_SPEED = 0.02;

export class Flight {
  /**
   * @param {import('./system.js').StarSystem} system
   * @param {object} stats  derived ship stats (see game/upgrades.js)
   * @param {object} ship   a ship state from createShip()
   * @param {number} seed   run seed, used for the deterministic debris rolls
   */
  constructor(system, stats, ship, seed = 1) {
    this.system = system;
    this.stats = stats;
    this.ship = ship;
    this.integ = new Integrator(system);
    this.events = [];
    this.thrust = [0, 0];
    this.debrisRng = new RNG(hashSeed(seed, 'debris', system.index));
    this.gateHalfWidth = UNIVERSE.GATE_HALF_WIDTH;
    this.lastHazard = { heat: 0, radiation: false, tidal: false, debris: false, scoop: false };
    this.s0 = { x: 0, y: 0, vx: 0, vy: 0, t: 0 };
    /**
     * Every body's state at the ship's current time. Readers (HUD, guidance, missions) use
     * this, never integ.last: the predictor's own integrator is separate, but the flight's
     * buffers are only valid at ship.t.
     */
    this.now = new Float64Array(4 * system.count);
    system.evaluate(ship.t, this.now);
  }

  /** Reference frame for attitude tracking: the sphere of influence we are in, else the star. */
  referenceVelocity(bodies) {
    const sys = this.system;
    const ship = this.ship;
    const B = this.integ.influenceAt(bodies, ship.x, ship.y);
    ship.ref = B;
    if (B < 0) return [ship.vx - bodies[2], ship.vy - bodies[3]];
    return [ship.vx - bodies[4 * B + 2], ship.vy - bodies[4 * B + 3]];
  }

  /**
   * Advance one major step.
   * @param {{left:boolean,right:boolean,prograde:boolean,retro:boolean,stab:boolean,engine:boolean}} input
   */
  step(input) {
    const h = SIM.STEP;
    const ship = this.ship;
    const sys = this.system;
    const integ = this.integ;
    const stats = this.stats;
    if (ship.dead) return;

    const bodies = this.now; // bodies at ship.t
    const [refVx, refVy] = this.referenceVelocity(bodies);
    updateAttitude(ship, input, stats, h, refVx, refVy);
    updatePower(ship, input.engine, h);
    thrustAccel(ship, stats, this.thrust);
    const tx = this.thrust[0];
    const ty = this.thrust[1];
    updateShield(ship, stats, h);

    if (ship.landed) {
      const L = ship.landed;
      if (!liftsOff(integ, sys, bodies, L.body, L.angle, tx, ty)) {
        // Still on the ground. Move to the end of the step first, then sit on the surface
        // where the body is at that time: the surface moves with the body.
        ship.t += h;
        ship.step += 1;
        integ.bodiesAt(ship.t, this.now);
        this.placeOnSurface(this.now);
        burnFuel(ship, h);
        this.hazards(this.now, h);
        return;
      }
      // Lift off: leave the surface with the body's velocity and a tiny outward push.
      const nx = Math.cos(L.angle);
      const ny = Math.sin(L.angle);
      const o = 4 * L.body;
      ship.x = bodies[o] + (sys.radius[L.body] + LIFT_CLEARANCE) * nx;
      ship.y = bodies[o + 1] + (sys.radius[L.body] + LIFT_CLEARANCE) * ny;
      ship.vx = bodies[o + 2] + LIFT_SPEED * nx;
      ship.vy = bodies[o + 3] + LIFT_SPEED * ny;
      ship.landed = null;
      this.events.push({ type: 'liftoff', body: L.body });
    }

    // Free flight.
    const s0 = this.s0;
    s0.x = ship.x;
    s0.y = ship.y;
    s0.vx = ship.vx;
    s0.vy = ship.vy;
    s0.t = ship.t;
    integ.step(ship, h, tx, ty);
    this.now.set(integ.last); // the step ended at ship.t
    ship.step += 1;
    burnFuel(ship, h);

    const hit = findContact(sys, integ, s0, ship);
    if (hit) {
      this.touchdown(hit);
    }

    if (!ship.landed && !ship.dead) {
      const g = gateCrossed(sys, s0.x, s0.y, ship.x, ship.y, this.gateHalfWidth);
      if (g) this.events.push({ type: 'gate', gate: g });
    }

    this.hazards(this.now, h);
  }

  /** Resolve a contact: fatal crash, or a landing (safe or rough). */
  touchdown(hit) {
    const ship = this.ship;
    const sys = this.system;
    const body = sys.bodies[hit.index];
    const tilt = tiltDegrees(ship.heading, hit.nx, hit.ny);
    const verdict = judgeTouchdown(body, hit.speed, tilt, this.stats.legs);
    if (verdict.outcome === 'fatal') {
      ship.hull = 0;
      ship.dead = true;
      this.events.push({ type: 'crash', body: hit.index, speed: hit.speed, tilt });
      return;
    }
    const angle = Math.atan2(hit.ny, hit.nx);
    ship.landed = { body: hit.index, angle };
    ship.heading = wrapAngle(angle); // settles upright on the ground
    ship.omega = 0;
    ship.power = 0;
    const damage = verdict.damage;
    if (damage > 0) applyDamage(ship, damage, this.stats);
    this.events.push({
      type: verdict.outcome === 'safe' ? 'land' : 'rough',
      body: hit.index,
      speed: hit.speed,
      tilt,
      damage,
    });
    this.placeOnSurface(this.now);
  }

  /** Put a landed ship on its body's surface at the body's current position. */
  placeOnSurface(bodyState) {
    const ship = this.ship;
    const L = ship.landed;
    if (!L || !bodyState) return;
    const sys = this.system;
    const o = 4 * L.body;
    const R = sys.radius[L.body];
    ship.x = bodyState[o] + R * Math.cos(L.angle);
    ship.y = bodyState[o + 1] + R * Math.sin(L.angle);
    ship.vx = bodyState[o + 2];
    ship.vy = bodyState[o + 3];
  }

  /** Damage from heat, radiation, black holes and debris; fuel scooping. Once per step. */
  hazards(bodyState, h) {
    const ship = this.ship;
    if (ship.dead || !bodyState) return;
    const sys = this.system;
    const stats = this.stats;
    let rate = 0;
    const hz = this.lastHazard;
    hz.heat = 0;
    hz.radiation = false;
    hz.tidal = false;
    hz.debris = false;
    hz.scoop = false;

    for (let i = 0; i < sys.count; i++) {
      const b = sys.bodies[i];
      const dx = ship.x - bodyState[4 * i];
      const dy = ship.y - bodyState[4 * i + 1];
      const d = Math.hypot(dx, dy);
      if (b.kind === KIND.STAR) {
        const zone = HAZARD.HEAT_ZONE_MULT * b.radius;
        if (d < zone) {
          const k = Math.max(d, b.radius) / zone;
          const heat = (1 / (k * k)) * HAZARD.HEAT_RATE * stats.heatMult;
          rate += heat;
          hz.heat = Math.max(hz.heat, heat);
        }
      } else if (b.kind === KIND.BLACKHOLE) {
        if (d < HAZARD.TIDAL_MULT * b.radius) {
          hz.tidal = true;
          rate += HAZARD.TIDAL_RATE;
        }
      } else if (b.kind === KIND.GASGIANT) {
        if (d > HAZARD.RAD_INNER * b.radius && d < HAZARD.RAD_OUTER * b.radius) {
          hz.radiation = true;
          rate += HAZARD.RAD_RATE * stats.radMult;
        }
        if (d > 1.15 * b.radius && d < 1.5 * b.radius && stats.scoop) {
          const rvx = ship.vx - bodyState[4 * i + 2];
          const rvy = ship.vy - bodyState[4 * i + 3];
          if (Math.hypot(rvx, rvy) < 90 && ship.fuel < stats.tank) {
            hz.scoop = true;
            ship.fuel = Math.min(stats.tank, ship.fuel + HAZARD.SCOOP_RATE * h);
          }
        }
      }
    }

    // Debris belts: deterministic per step, so predictions never see them (they are not
    // part of the coast path), and a replay of the same inputs gives the same hits.
    const r = Math.hypot(ship.x, ship.y);
    for (const belt of sys.belts) {
      if (r > belt.r0 && r < belt.r1) {
        hz.debris = true;
        if (this.debrisRng.next() < HAZARD.DEBRIS_HITS_PER_S * belt.rate * h) {
          const dmg = this.debrisRng.range(HAZARD.DEBRIS_DAMAGE_MIN, HAZARD.DEBRIS_DAMAGE_MAX);
          this.events.push({ type: 'debris', damage: dmg });
          applyDamage(ship, dmg, stats);
        }
      }
    }

    if (rate > 0) {
      const before = ship.hull;
      applyDamage(ship, rate * h, stats);
      if (ship.hull < before) ship.shieldQuiet = 0;
    }
    // A debris hit can destroy the ship on its own, so this check covers both kinds of damage.
    if (ship.dead) this.events.push({ type: 'hazard-death' });
  }
}

export { createShip };
