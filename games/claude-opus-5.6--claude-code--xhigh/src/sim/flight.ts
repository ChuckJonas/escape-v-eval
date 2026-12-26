/**
 * One ship in one universe, advanced tick by tick. No drawing, no input, no
 * money: the game listens to the events and does the rest.
 */
import { motion, smoothstep, wrapAngle, type Motion } from '../core/math.ts';
import type { Body, Lane, StarSystem } from '../universe/types.ts';
import type { Universe } from '../universe/universe.ts';
import { Ephemeris, groundHeight, spinAngle } from './ephemeris.ts';
import { airDensity, Flow, hitRock, insideLane, nearestSurface, type Contact } from './flow.ts';
import { exposureAt, FLARE_SPEED, inShadow, type Exposure, type Hazard } from './hazards.ts';
import { leadingBody } from './leading.ts';
import { rateLanding, runEngine, steer, touchdownDamage, type Command, type LandingRating, type Ship, type ShipStats } from './ship.ts';
import { SHIP_FOOT, TICK } from './tuning.ts';

export type DamageCause = Hazard | 'landing' | 'rock' | 'crushed';

export type FlightEvent =
  | { type: 'liftoff'; body: Body }
  | { type: 'touchdown'; body: Body; speed: number; damage: number; rating: LandingRating; padDistance: number }
  | { type: 'bounce'; body: Body; speed: number; damage: number }
  | { type: 'rock'; speed: number; damage: number }
  | { type: 'flare'; damage: number; shelter: Body | null }
  | { type: 'destroyed'; cause: DamageCause; body: Body | null; speed: number };

/** Something whose motion the ship's own motion is measured against. */
export interface Frame {
  id: string;
  name: string;
  /** Set when the frame is a body with ground to stand on. */
  body: Body | null;
  motion(t: number, out: Motion): Motion;
}

export class Flight {
  readonly universe: Universe;
  readonly flow: Flow;
  readonly eph = new Ephemeris();
  readonly events: FlightEvent[] = [];
  readonly contact: Contact = { body: null, altitude: 0 };
  readonly exposure: Exposure = { heat: 0, radiation: 0, friction: 0, beam: 0, ground: 0 };
  ship: Ship;
  stats: ShipStats;
  t: number;
  system: StarSystem;
  leader: Body;
  /** The current that carries the ship, if any. */
  lane: Lane | null = null;
  /** The body the ship stood on last. */
  lastGround: Body | null = null;
  destroyed = false;
  /** Safe from hazards while standing at a station. */
  sheltered = false;
  private rockGrace = 0;

  constructor(universe: Universe, ship: Ship, stats: ShipStats, t: number) {
    this.universe = universe;
    this.flow = new Flow(universe);
    this.ship = ship;
    this.stats = stats;
    this.t = t;
    this.system = universe.systemAt(ship.x, ship.y);
    this.leader = this.system.stars[0]!;
    this.refresh();
  }

  /** Puts the ship on the ground. Used to start and to load a run. */
  placeOn(system: StarSystem, body: Body, longitude: number): void {
    this.system = system;
    this.ship.landed = { body, longitude, tilt: 0 };
    this.followGround();
    this.refresh();
  }

  /**
   * Advances the world by one tick. `warp` tells how much faster the world runs
   * than the pilot. Turning and engine power follow the pilot's clock, so a
   * key press changes the flight by the same amount at any warp.
   */
  tick(command: Command, warp = 1): void {
    if (this.destroyed) {
      this.t += TICK;
      this.refresh();
      return;
    }
    const pilotDt = TICK / warp;
    const { ship, stats } = this;
    runEngine(ship, stats, command, pilotDt);
    if (ship.landed) {
      this.stand(pilotDt);
      this.refresh();
    } else {
      this.fly(command, pilotDt);
      this.refresh();
      this.touch();
    }
    this.suffer(TICK);
  }

  private stand(pilotDt: number): void {
    const { ship, stats } = this;
    const { body } = ship.landed!;
    ship.landed!.tilt *= Math.exp(-7 * pilotDt);
    ship.rcs = 0;
    this.t += TICK;
    this.eph.compute(this.system, this.t);
    this.followGround();
    // Under warp the push is weaker, exactly as in flight.
    const push = (ship.power * stats.thrust * pilotDt) / TICK;
    if (push > 0 && push > this.weightOnGround(body) * 1.02) {
      // The ship already moves with the ground, so it simply rises from it.
      ship.landed = null;
      ship.idleTurn = 1;
      this.events.push({ type: 'liftoff', body });
    }
  }

  private fly(command: Command, pilotDt: number): void {
    const { ship, stats } = this;
    steer(ship, stats, command, pilotDt);
    const push = (ship.power * stats.thrust * pilotDt) / TICK;
    this.flow.step(ship, this.t, TICK, Math.cos(ship.angle) * push, Math.sin(ship.angle) * push);
    this.t += TICK;
  }

  /** Push needed to rise from the ground, from every force that acts here and now. */
  private weightOnGround(body: Body): number {
    const { ship, eph, flow, system } = this;
    const k = body.index;
    flow.accelerate(system, eph, ship.x, ship.y, ship.vx, ship.vy);
    const dx = ship.x - eph.x[k]!;
    const dy = ship.y - eph.y[k]!;
    const d = Math.hypot(dx, dy);
    const down = ((eph.ax[k]! - flow.ax) * dx + (eph.ay[k]! - flow.ay) * dy) / d;
    return down - body.spin * body.spin * d;
  }

  /** Copies the motion of the ground to a standing ship. */
  private followGround(): void {
    const { ship, eph, system } = this;
    const { body, longitude, tilt } = ship.landed!;
    eph.compute(system, this.t);
    const k = body.index;
    const angle = longitude + spinAngle(body, this.t);
    const r = body.radius + groundHeight(body, angle, this.t) + SHIP_FOOT;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    ship.x = eph.x[k]! + r * c;
    ship.y = eph.y[k]! + r * s;
    ship.vx = eph.vx[k]! - body.spin * r * s;
    ship.vy = eph.vy[k]! + body.spin * r * c;
    ship.angle = wrapAngle(angle + tilt);
    ship.spin = 0;
  }

  private refresh(): void {
    const { ship } = this;
    this.system = this.flow.locate(ship.x, ship.y);
    this.eph.compute(this.system, this.t);
    nearestSurface(this.system, this.eph, ship.x, ship.y, this.contact);
    this.lane = this.system.lanes.find((lane) => insideLane(lane, ship.x, ship.y)) ?? null;
    if (ship.landed) this.lastGround = ship.landed.body;
    this.leader = ship.landed ? ship.landed.body : leadingBody(this.system, this.eph, ship.x, ship.y, this.leader);
  }

  /** Motion of the ground (or air) of `body` next to the ship. Fades to the body's own motion. */
  groundMotion(body: Body, out: Motion): Motion {
    this.eph.motion(body, out);
    const dx = this.ship.x - out.x;
    const dy = this.ship.y - out.y;
    const near = 1 - smoothstep(body.radius * 1.25, body.radius * 1.8, Math.hypot(dx, dy));
    out.vx -= body.spin * dy * near;
    out.vy += body.spin * dx * near;
    return out;
  }

  private touch(): void {
    const { ship, stats, contact } = this;
    if (this.rockGrace > 0) this.rockGrace -= TICK;
    else {
      const hit = hitRock(this.system, this.eph, ship, TICK);
      if (hit) this.strikeRock(hit);
    }
    const body = contact.body;
    if (!body || contact.altitude > 0 || this.destroyed) return;

    if (!body.solid) {
      this.destroy('crushed', body, 0);
      return;
    }
    const k = body.index;
    const dx = ship.x - this.eph.x[k]!;
    const dy = ship.y - this.eph.y[k]!;
    const d = Math.hypot(dx, dy);
    const ux = dx / d;
    const uy = dy / d;
    const wx = ship.vx - this.eph.vx[k]! + body.spin * dy;
    const wy = ship.vy - this.eph.vy[k]! - body.spin * dx;
    const rising = wx * ux + wy * uy;
    // A ship that climbs away has already left, whatever the last digit says.
    if (rising >= 0) return;

    const speed = Math.hypot(wx, wy);
    const up = Math.atan2(dy, dx);
    const tilt = wrapAngle(ship.angle - up);
    const damage = touchdownDamage(stats, speed, tilt);
    const rating = rateLanding(stats, ship.hull, speed, tilt);
    ship.hull -= damage;
    if (ship.hull <= 0) {
      this.destroy('landing', body, speed);
      return;
    }
    const upright = Math.abs(tilt) < 1.15;
    if (upright || speed < 4) {
      ship.landed = { body, longitude: up - spinAngle(body, this.t), tilt };
      ship.power = 0;
      this.lastGround = body;
      this.followGround();
      this.events.push({ type: 'touchdown', body, speed, damage, rating, padDistance: this.padDistance(body, ship.landed.longitude) });
      return;
    }
    // Hit on its side: the ship bounces and tumbles upright.
    const slide = -wx * uy + wy * ux;
    const out = -rising * 0.35 + 3;
    ship.vx = this.eph.vx[k]! - body.spin * dy + ux * out - uy * slide * 0.55;
    ship.vy = this.eph.vy[k]! + body.spin * dx + uy * out + ux * slide * 0.55;
    ship.spin = -Math.sign(tilt) * Math.min(stats.turnLimit, 1.2 + Math.abs(tilt) * 0.5);
    ship.x += ux * -contact.altitude;
    ship.y += uy * -contact.altitude;
    this.events.push({ type: 'bounce', body, speed, damage });
  }

  /** Distance along the ground to the landing pad, or Infinity without one. */
  padDistance(body: Body, longitude: number): number {
    return body.station ? Math.abs(wrapAngle(longitude - body.station.longitude)) * body.radius : Infinity;
  }

  private strikeRock(hit: { rock: { size: number }; x: number; y: number; vx: number; vy: number }): void {
    const { ship } = this;
    const wx = ship.vx - hit.vx;
    const wy = ship.vy - hit.vy;
    const speed = Math.hypot(wx, wy);
    // Big rocks hurt more, but one hit alone does not end a healthy ship.
    const damage = Math.min(70, Math.max(1, (speed - 6) * 0.3 * Math.min(1.3, 0.6 + hit.rock.size / 35)));
    const nx = ship.x - hit.x;
    const ny = ship.y - hit.y;
    const n = Math.hypot(nx, ny) || 1;
    const into = (wx * nx + wy * ny) / n;
    if (into < 0) {
      ship.vx -= (nx / n) * into * 1.5;
      ship.vy -= (ny / n) * into * 1.5;
    }
    ship.spin += (wx * ny - wy * nx > 0 ? 1 : -1) * Math.min(2, speed * 0.03);
    this.rockGrace = 0.6;
    ship.hull -= damage;
    this.events.push({ type: 'rock', speed, damage });
    if (ship.hull <= 0) this.destroy('rock', null, speed);
  }

  private suffer(dt: number): void {
    const { ship, stats, system, eph, exposure } = this;
    if (this.destroyed) return;
    if (this.sheltered) {
      exposure.heat = exposure.radiation = exposure.friction = exposure.beam = exposure.ground = 0;
    } else {
      exposureAt(system, eph, ship, this.t, stats, exposure);
      if (ship.landed) exposure.ground = ship.landed.body.groundHeat * (1 - stats.heatShield);
    }
    for (const cause of ['heat', 'radiation', 'friction', 'beam', 'ground'] as const) {
      if (exposure[cause] <= 0) continue;
      ship.hull -= exposure[cause] * dt;
      if (ship.hull <= 0) return this.destroy(cause, this.leader, 0);
    }
    if (system.flare) this.flareWave(dt);
    if (stats.scoop > 0) ship.fuel = Math.min(stats.tank, ship.fuel + this.scoopRate() * dt);
  }

  private flareWave(dt: number): void {
    const { system, ship, stats } = this;
    const flare = system.flare!;
    if (this.t < flare.offset) return;
    const wave = ((this.t - flare.offset) % flare.period) * FLARE_SPEED;
    const d = Math.hypot(ship.x - system.x, ship.y - system.y);
    if (d > system.edge || wave < d || wave - FLARE_SPEED * dt >= d) return;
    const shelter = this.sheltered ? this.leader : inShadow(system, this.eph, ship.x, ship.y);
    const damage = shelter ? 0 : flare.damage * (1 - stats.radShield) * Math.min(1.4, Math.sqrt(3500 / d));
    ship.hull -= damage;
    this.events.push({ type: 'flare', damage, shelter });
    if (ship.hull <= 0) this.destroy('flare', null, 0);
  }

  /** Fuel per second that a scoop collects here. */
  scoopRate(): number {
    const { leader, ship, stats } = this;
    if (leader.surface !== 'gas' || ship.landed) return 0;
    const altitude = Math.hypot(ship.x - this.eph.x[leader.index]!, ship.y - this.eph.y[leader.index]!) - leader.radius;
    return stats.scoop * Math.min(1, airDensity(leader, altitude) * 2.5);
  }

  /** Ends the flight. The wreck stops with the body it hit. */
  destroy(cause: DamageCause, body: Body | null, speed: number): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ship.hull = 0;
    this.ship.power = 0;
    this.ship.rcs = 0;
    const m = motion();
    if (body) this.eph.motion(body, m);
    this.ship.vx = m.vx;
    this.ship.vy = m.vy;
    this.events.push({ type: 'destroyed', cause, body, speed });
  }
}
