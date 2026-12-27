/**
 * The live simulation of one star system: time, bodies, and the ship.
 *
 * `step` advances the world by one rendered frame.  Game time is split into
 * small fixed-size sub-steps, so the result does not depend on the frame
 * rate.  With time warp, more game time passes per frame, but the controls
 * act in real time: a second of engine burn or of turning has the same effect
 * on the flight at any warp.  Warp is for coasting, and eases off while the
 * main engine fires.
 */

import { angleDiff, approach } from '../core/math';
import { SHIP_CONTACT, SIM_STEP } from './constants';
import { Field } from './field';
import { Hazards, type DebrisState } from './hazards';
import { rk4Step } from './integrate';
import { FlightControl, fullThrust, type AutoCommand, type Controls, type Ship, type ShipSpec } from './ship';
import { Ephemeris, contactRadius, type Body, type StarSystem } from './system';

export type DeathCause = 'crash' | 'star' | 'crushed' | 'hole' | 'heat' | 'entry' | 'radiation' | 'debris';

export type WorldEvent =
  | { type: 'landed'; body: number; speed: number; tilt: number; quality: 'safe' | 'rough'; damage: number }
  | { type: 'destroyed'; cause: DeathCause; body: number }
  | { type: 'liftoff'; body: number }
  | { type: 'debris'; damage: number }
  | { type: 'ref'; from: number; to: number }
  /** Beyond the fold limit and faster than escape speed: the drive folds. */
  | { type: 'fold'; speed: number; escapeSpeed: number; bearing: number }
  /** The fold limit was crossed outward, but too slowly to fold. */
  | { type: 'limit'; speed: number; escapeSpeed: number }
  | { type: 'fuelOut' }
  | { type: 'atmo'; body: number; entering: boolean };

/** Flight data derived from the ship state once per frame. */
export interface Telemetry {
  /**
   * Reference body: what speed and direction of travel are measured against.
   * Normally the sphere of influence the ship is in (-1 = the star system);
   * during a landing approach, the body the ship is coming down on.
   */
  ref: number;
  /** The sphere of influence the ship is in (-1 = the star system). */
  sphere: number;
  /** Velocity relative to the reference body. */
  relVx: number;
  relVy: number;
  speed: number;
  /** Direction of travel relative to the reference, or null when at rest. */
  travelAngle: number | null;
  /** Body with the lowest altitude, and that altitude. */
  nearest: number;
  altitude: number;
  /**
   * Altitude and climb rate over the reference body, which is what the pilot
   * flies by; the same as `altitude` and `vertSpeed` when the nearest body is
   * the reference, or when the reference is the star system.
   */
  refAltitude: number;
  refVertSpeed: number;
  /** Speed towards (-) or away from (+) the nearest body, and along its surface. */
  vertSpeed: number;
  horizSpeed: number;
  /** Direction and strength of the pull of the nearest body. */
  gravAngle: number;
  gravity: number;
  /** Distance from the system barycentre. */
  radius: number;
  /** Hazard levels: 1 is the hull's limit. */
  heat: number;
  aero: number;
  radiation: number;
  shadow: number;
  /** Deterministic hull damage per second right now. */
  dps: number;
  debris: DebrisState;
  /** Body whose atmosphere the ship is in (-1: none) and the air density. */
  atmoBody: number;
  rho: number;
  /** Fuel per second gained by the scoop. */
  scooping: number;
  /** Seconds to the next stellar flare (0 during one, Infinity if none). */
  flareIn: number;
}

/** Above this tilt a touchdown starts to count as rough. */
export const TILT_SAFE = (32 * Math.PI) / 180;
/** Highest time warp factor. */
export const WARP_MAX = 6;
/** ...and beyond the fold limit, where there is nothing to hit and a long way to fall. */
export const WARP_DEEP = 24;
/**
 * Fuel units per second gained per unit of (density * airspeed) when scooping.
 * Drag takes density * airspeed² at the same time, so a skim yields about
 * 900 / airspeed units of fuel for every m/s it costs: ten to one at the
 * 90 m/s of a pass by a giant.  A shallow pass brings a third of a stock
 * tank; a deep one brings more and may not come out again.
 */
export const SCOOP_RATE = 900;

export class World {
  time = 0;
  readonly field: Field;
  /** Ephemeris for game logic and rendering; `update` leaves every body computed for `time`. */
  readonly eph: Ephemeris;
  readonly hazards: Hazards;
  readonly control = new FlightControl();
  readonly events: WorldEvent[] = [];
  warp = 1;
  dead = false;
  /**
   * Landing lock, set by the guidance: a body the ship is about to come down
   * on.  It becomes the reference body before the ship is inside its sphere,
   * so that speed, direction of travel and the retrograde hold all refer to
   * the ground ahead.  -1: none.
   */
  navLock = -1;
  readonly tele: Telemetry = {
    ref: -1,
    sphere: -1,
    relVx: 0,
    relVy: 0,
    speed: 0,
    travelAngle: null,
    nearest: 0,
    altitude: 0,
    refAltitude: 0,
    refVertSpeed: 0,
    vertSpeed: 0,
    horizSpeed: 0,
    gravAngle: 0,
    gravity: 0,
    radius: 0,
    heat: 0,
    aero: 0,
    radiation: 0,
    shadow: 0,
    dps: 0,
    debris: { rate: 0, relSpeed: 0 },
    atmoBody: -1,
    rho: 0,
    scooping: 0,
    flareIn: Infinity,
  };
  /** Random source for debris hits; injected so tests can make it deterministic. */
  random: () => number = Math.random;

  private fuelWasEmpty = false;
  private lastRadius = 0;
  private wasInAtmo = -1;

  constructor(
    readonly system: StarSystem,
    readonly ship: Ship,
    public spec: ShipSpec,
    time = 0,
  ) {
    this.time = time;
    this.field = new Field(system);
    this.eph = new Ephemeris(system);
    this.hazards = new Hazards(system);
    this.applySpec(spec);
    this.eph.all(time);
    if (ship.landed >= 0) this.placeLanded();
    this.lastRadius = Math.hypot(ship.x, ship.y);
    this.refresh(0);
  }

  /** Call after the ship specification changed (upgrades bought or sold). */
  applySpec(spec: ShipSpec): void {
    this.spec = spec;
    this.field.chute = spec.chute ? CHUTE_EXTRA_DRAG : 0;
  }

  get bodies(): Body[] {
    return this.system.bodies;
  }

  /** Put the ship on the surface of `body` at `angle`, at rest. */
  land(body: number, angle: number): void {
    const s = this.ship;
    s.landed = body;
    s.landAngle = angle;
    s.spin = 0;
    s.power = 0;
    this.eph.all(this.time);
    this.placeLanded();
    this.refresh(0);
  }

  /** Pin a landed ship to its spot on the (moving) body. */
  private placeLanded(): void {
    const s = this.ship;
    const b = s.landed;
    const eph = this.eph;
    const r = this.bodies[b]!.radius + SHIP_CONTACT;
    s.x = eph.px[b]! + r * Math.cos(s.landAngle);
    s.y = eph.py[b]! + r * Math.sin(s.landAngle);
    s.vx = eph.vx[b]!;
    s.vy = eph.vy[b]!;
    s.angle = s.landAngle;
    s.spin = 0;
  }

  /**
   * Advance by `dt` seconds of real time.
   * `warpLimit` caps the time warp (the game lowers it when an impact is near).
   */
  step(dt: number, c: Controls, auto: AutoCommand | null, warpLimit = WARP_MAX): void {
    if (this.dead) return;
    const ship = this.ship;
    const spec = this.spec;

    // Time warp eases in while the key is held and drops quickly on release.
    // It is for coasting: it also drops while the main engine fires, so that
    // a burn always works against gravity at its full strength.
    const firing = ship.fuel > 0 && (auto && auto.throttle !== null ? auto.throttle > 0 : c.engine);
    const want = c.warp && !firing ? Math.min(WARP_DEEP, Math.max(1, warpLimit)) : 1;
    this.warp = approach(this.warp, want, want > this.warp ? 2 + 0.6 * this.warp : 9 + 2 * this.warp, dt);
    if (Math.abs(this.warp - want) < 0.02) this.warp = want;
    const warp = this.warp;

    const gameDt = dt * warp;
    const n = Math.max(1, Math.ceil(gameDt / SIM_STEP));
    const h = gameDt / n;
    const hr = dt / n;
    const burn = spec.thrust / spec.efficiency;
    const eph = this.field.eph;

    for (let k = 0; k < n && !this.dead; k++) {
      // Direction of travel relative to the reference body, for prograde hold.
      let travel: number | null = null;
      if (ship.landed < 0) {
        let rvx = ship.vx;
        let rvy = ship.vy;
        const ref = this.tele.ref;
        if (ref >= 0) {
          eph.setTime(this.time);
          eph.ensure(ref);
          rvx -= eph.vx[ref]!;
          rvy -= eph.vy[ref]!;
        }
        if (rvx * rvx + rvy * rvy > 0.04) travel = Math.atan2(rvy, rvx);
      }
      this.control.update(ship, spec, c, auto, travel, hr);

      let power = this.control.effort;
      if (power > 0) {
        const need = burn * power * hr;
        if (need < ship.fuel) {
          ship.fuel -= need;
        } else {
          // The tank runs dry part-way through the step.
          power *= ship.fuel / need;
          ship.fuel = 0;
          ship.power = 0;
        }
      }
      // Thrust acts in real time: under warp it is spread over more game time.
      const accel = (fullThrust(spec) * power) / warp;

      if (ship.landed >= 0) {
        const body = this.bodies[ship.landed]!;
        const r = body.radius + SHIP_CONTACT;
        const g = body.gm / (r * r);
        if (accel <= g) {
          this.time += h;
          continue;
        }
        // Lift-off: release the ship with the velocity of the ground under it.
        eph.setTime(this.time);
        eph.ensure(ship.landed);
        const lift = r + 0.02;
        ship.x = eph.px[ship.landed]! + lift * Math.cos(ship.landAngle);
        ship.y = eph.py[ship.landed]! + lift * Math.sin(ship.landAngle);
        ship.vx = eph.vx[ship.landed]!;
        ship.vy = eph.vy[ship.landed]!;
        ship.angle = ship.landAngle;
        this.events.push({ type: 'liftoff', body: ship.landed });
        ship.landed = -1;
      }

      const aim = this.control.aim;
      rk4Step(this.field, ship, this.time, h, accel * Math.cos(aim), accel * Math.sin(aim), spec.dragK);
      this.time += h;
      this.contact();
    }

    this.refresh(gameDt);
  }

  /** Check for touching a surface after a sub-step, and land or crash. */
  private contact(): void {
    const field = this.field;
    const eph = field.eph;
    const ship = this.ship;
    const bodies = this.bodies;
    eph.setTime(this.time);
    for (const s of this.system.stars) {
      eph.ensure(s);
      const star = bodies[s]!;
      if (Math.hypot(ship.x - eph.px[s]!, ship.y - eph.py[s]!) < star.radius) {
        this.destroy(star.cls === 'hole' ? 'hole' : 'star', s);
        return;
      }
    }
    for (const c of this.system.minors) if (this.touch(c)) return;
    const planet = field.planet;
    if (planet < 0) return;
    if (this.touch(planet)) return;
    for (const m of bodies[planet]!.children) if (this.touch(m)) return;
  }

  private touch(b: number): boolean {
    const eph = this.field.eph;
    const ship = this.ship;
    const body = this.bodies[b]!;
    eph.ensure(b);
    const rx = ship.x - eph.px[b]!;
    const ry = ship.y - eph.py[b]!;
    const d = Math.hypot(rx, ry);
    const limit = contactRadius(body);
    if (d >= limit) return false;
    if (!body.landable) {
      this.destroy('crushed', b);
      return true;
    }
    const nx = rx / d;
    const ny = ry / d;
    const rvx = ship.vx - eph.vx[b]!;
    const rvy = ship.vy - eph.vy[b]!;
    const vn = -(rvx * nx + rvy * ny);
    if (vn <= 0) {
      // Moving away (just lifted off): keep the ship out of the ground.
      ship.x = eph.px[b]! + nx * limit;
      ship.y = eph.py[b]! + ny * limit;
      return false;
    }
    const speed = Math.hypot(rvx, rvy);
    const surface = Math.atan2(ry, rx);
    const tilt = Math.abs(angleDiff(ship.angle, surface));
    const spec = this.spec;
    const effective = speed + tiltPenalty(tilt, spec);
    if (effective >= spec.gearCrash) {
      this.destroy('crash', b);
      return true;
    }
    let damage = 0;
    let quality: 'safe' | 'rough' = 'safe';
    if (effective > spec.gearSafe) {
      quality = 'rough';
      damage = roughLandingDamage(effective, spec);
      ship.hull -= damage;
    }
    ship.landed = b;
    ship.landAngle = surface;
    ship.spin = 0;
    ship.rcs = 0;
    this.events.push({ type: 'landed', body: b, speed, tilt, quality, damage });
    if (ship.hull <= 0) {
      this.destroy('crash', b);
      return true;
    }
    // Pin to the surface for the rest of this frame.
    ship.x = eph.px[b]! + nx * limit;
    ship.y = eph.py[b]! + ny * limit;
    ship.vx = eph.vx[b]!;
    ship.vy = eph.vy[b]!;
    ship.angle = surface;
    return true;
  }

  private destroy(cause: DeathCause, body: number): void {
    if (this.dead) return;
    this.dead = true;
    this.ship.hull = 0;
    this.ship.power = 0;
    this.ship.rcs = 0;
    this.events.push({ type: 'destroyed', cause, body });
  }

  /** Per-frame bookkeeping: pin a landed ship, hazards, reference body, telemetry. */
  private refresh(gameDt: number): void {
    const ship = this.ship;
    const spec = this.spec;
    const eph = this.eph.all(this.time);
    const bodies = this.bodies;
    const tele = this.tele;
    if (ship.landed >= 0) this.placeLanded();

    // Evaluate the field at the ship: which spheres it is in, the air around it.
    const field = this.field;
    field.accel(this.time, ship.x, ship.y, ship.vx, ship.vy, spec.dragK);

    // --- reference body, with a little hysteresis so it cannot flicker
    tele.sphere = field.sphere;
    let candidate = field.sphere;
    const locked = this.navLock >= 0 && ship.landed < 0;
    if (locked) candidate = this.navLock;
    if (ship.landed >= 0) candidate = ship.landed;
    if (candidate !== tele.ref) {
      let accept = true;
      const deeper = candidate >= 0 && (tele.ref < 0 || bodies[candidate]!.parent === tele.ref);
      if (deeper && ship.landed < 0 && !locked) {
        const d = Math.hypot(ship.x - eph.px[candidate]!, ship.y - eph.py[candidate]!);
        accept = d < bodies[candidate]!.soiOut * 0.97;
      }
      if (accept) {
        this.events.push({ type: 'ref', from: tele.ref, to: candidate });
        tele.ref = candidate;
      }
    }

    // --- hazards
    if (!this.dead) {
      const dps = this.hazards.rate(field, this.time, ship.x, ship.y, ship.vx, ship.vy);
      tele.dps = dps;
      tele.heat = this.hazards.flux / this.hazards.tolerance.heat;
      tele.aero = this.hazards.aero / this.hazards.tolerance.heat;
      tele.radiation = this.hazards.radiation;
      tele.shadow = this.hazards.shadow;
      if (dps > 0 && gameDt > 0) {
        ship.hull -= dps * gameDt;
        if (ship.hull <= 0) {
          const heatPart = Math.max(0, tele.heat - 1);
          const aeroPart = Math.max(0, tele.aero - 1);
          const cause: DeathCause =
            aeroPart > heatPart && aeroPart > 0 ? 'entry' : heatPart > 0 ? 'heat' : 'radiation';
          this.destroy(cause, field.atmoBody);
        }
      }
      this.hazards.debris(eph, this.time, ship.x, ship.y, ship.vx, ship.vy, field.planet, tele.debris);
      if (ship.landed < 0 && tele.debris.rate > 0 && gameDt > 0 && this.random() < tele.debris.rate * gameDt) {
        const damage =
          (tele.debris.relSpeed / 100) * DEBRIS_HIT_DAMAGE * this.hazards.tolerance.debris * (0.6 + 0.8 * this.random());
        ship.hull -= damage;
        this.events.push({ type: 'debris', damage });
        if (ship.hull <= 0) this.destroy('debris', -1);
      }
    }

    // --- atmosphere and scoop
    tele.atmoBody = field.atmoBody;
    tele.rho = field.rho;
    if (field.atmoBody !== this.wasInAtmo) {
      if (field.atmoBody >= 0) this.events.push({ type: 'atmo', body: field.atmoBody, entering: true });
      else this.events.push({ type: 'atmo', body: this.wasInAtmo, entering: false });
      this.wasInAtmo = field.atmoBody;
    }
    tele.scooping = 0;
    if (spec.scoop && field.rho > 0 && ship.landed < 0 && bodies[field.atmoBody]!.atmosphere!.scoopable) {
      const b = field.atmoBody;
      const air = Math.hypot(ship.vx - eph.vx[b]!, ship.vy - eph.vy[b]!);
      tele.scooping = SCOOP_RATE * field.rho * air;
      ship.fuel = Math.min(spec.fuelCap, ship.fuel + tele.scooping * gameDt);
    }

    // --- fuel
    if (ship.fuel <= 0 && !this.fuelWasEmpty) this.events.push({ type: 'fuelOut' });
    this.fuelWasEmpty = ship.fuel <= 0;

    // --- fold limit: beyond it, the drive folds as soon as the ship moves
    // outward faster than escape speed.  A ship that crosses the limit too
    // slowly can still speed up out there, or fall back in.
    const radius = Math.hypot(ship.x, ship.y);
    if (radius >= this.system.foldRadius) {
      const speed = Math.hypot(ship.vx, ship.vy);
      const escapeSpeed = this.systemEscapeSpeed(radius);
      const outward = ship.x * ship.vx + ship.y * ship.vy > 0;
      if (outward && speed >= escapeSpeed) {
        this.events.push({ type: 'fold', speed, escapeSpeed, bearing: Math.atan2(ship.y, ship.x) });
      } else if (this.lastRadius < this.system.foldRadius) {
        this.events.push({ type: 'limit', speed, escapeSpeed });
      }
    }
    this.lastRadius = radius;
    tele.radius = radius;

    // --- telemetry
    const ref = tele.ref;
    tele.relVx = ship.vx - (ref >= 0 ? eph.vx[ref]! : 0);
    tele.relVy = ship.vy - (ref >= 0 ? eph.vy[ref]! : 0);
    tele.speed = Math.hypot(tele.relVx, tele.relVy);
    tele.travelAngle = tele.speed > 0.2 ? Math.atan2(tele.relVy, tele.relVx) : null;

    let nearest = 0;
    let best = Infinity;
    for (const body of bodies) {
      const alt = Math.hypot(ship.x - eph.px[body.index]!, ship.y - eph.py[body.index]!) - body.radius;
      if (alt < best) {
        best = alt;
        nearest = body.index;
      }
    }
    tele.nearest = nearest;
    const nb = bodies[nearest]!;
    const contact = nb.landable ? SHIP_CONTACT : 0;
    tele.altitude = Math.max(0, best - contact);
    const nx = ship.x - eph.px[nearest]!;
    const ny = ship.y - eph.py[nearest]!;
    const nd = Math.max(1e-6, Math.hypot(nx, ny));
    const nvx = ship.vx - eph.vx[nearest]!;
    const nvy = ship.vy - eph.vy[nearest]!;
    tele.vertSpeed = (nvx * nx + nvy * ny) / nd;
    tele.horizSpeed = (-nvx * ny + nvy * nx) / nd;
    if (ref >= 0 && ref !== nearest) {
      const rb = bodies[ref]!;
      const rx = ship.x - eph.px[ref]!;
      const ry = ship.y - eph.py[ref]!;
      const rd = Math.max(1e-6, Math.hypot(rx, ry));
      tele.refAltitude = Math.max(0, rd - contactRadius(rb));
      tele.refVertSpeed = (tele.relVx * rx + tele.relVy * ry) / rd;
    } else {
      tele.refAltitude = tele.altitude;
      tele.refVertSpeed = tele.vertSpeed;
    }
    tele.gravAngle = Math.atan2(-ny, -nx);
    tele.gravity = nb.gm / (nd * nd);
    tele.flareIn = this.hazards.timeToFlare(this.time);
  }

  /** Total gravitational parameter of the system's stars. */
  starGm(): number {
    let gm = 0;
    for (const s of this.system.stars) gm += this.bodies[s]!.gm;
    return gm;
  }

  /** Speed needed at distance `r` from the barycentre to leave the system. */
  systemEscapeSpeed(r: number): number {
    return Math.sqrt((2 * this.starGm()) / Math.max(r, 1));
  }
}

/** Extra drag factor of an open drogue chute. */
export const CHUTE_EXTRA_DRAG = 8;
/** Hull damage of a debris hit at 100 m/s. */
export const DEBRIS_HIT_DAMAGE = 5;

/** Extra "speed" a tilted touchdown counts for. */
export function tiltPenalty(tilt: number, spec: ShipSpec): number {
  if (tilt <= TILT_SAFE) return 0;
  return ((tilt - TILT_SAFE) / (Math.PI / 3)) * (spec.gearCrash - spec.gearSafe) * 0.9;
}

/** Hull damage of a rough landing at an effective touchdown speed between safe and crash. */
export function roughLandingDamage(effective: number, spec: ShipSpec): number {
  const frac = (effective - spec.gearSafe) / (spec.gearCrash - spec.gearSafe);
  return 6 + 54 * Math.min(1, Math.max(0, frac));
}

/** How a touchdown at `speed` would end: for the guidance's impact prediction. */
export function classifyImpact(speed: number, spec: ShipSpec): 'safe' | 'risky' | 'fatal' {
  if (speed <= spec.gearSafe) return 'safe';
  if (speed < spec.gearCrash) return 'risky';
  return 'fatal';
}

