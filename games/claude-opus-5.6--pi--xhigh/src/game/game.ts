import { clamp, TAU, wrapAngle } from '../core/math.ts';
import { Emitter } from '../core/emitter.ts';
import { Rng } from '../core/rng.ts';
import { generateSystem, HOME_PAD_ANGLE } from '../gen/systemGen.ts';
import { Director, followCue } from '../nav/director.ts';
import { relativeState, type RelativeState } from '../nav/relative.ts';
import { isStellar, surfaceAngle, surfaceGravity, type Body } from '../sim/body.ts';
import { DT, SHIP_FOOT, STEPS_PER_SECOND } from '../sim/constants.ts';
import { insideSling, Stepper, type Contact } from '../sim/motion.ts';
import {
  maxAcceleration, operateShip, touchdownDamage, type FlightCommand, type Ship,
} from '../sim/ship.ts';
import type { StarSystem } from '../sim/system.ts';
import { Trajectory } from '../sim/trajectory.ts';
import { Universe } from '../sim/universe.ts';
import type { GameEvents, Message } from './events.ts';
import { measureExposure, rockDamage, secondsToFlare, type Exposure, type HazardKind } from './hazards.ts';
import { payFactor } from './missionGen.ts';
import { MissionLog } from './missionLog.ts';
import { currentStep } from './missions.ts';
import { PortServices } from './portServices.ts';
import {
  EPITAPHS, PORT_GREETINGS, ROUGH_LANDINGS, SOFT_LANDINGS, TOBY_LINES, WELCOME,
} from './story.ts';
import { Tanker } from './tanker.ts';
import {
  heaviestPart, install, isInstalled, MODULE_BAYS, remove, shipStats, startingLoadout, upgrade, type Loadout,
} from './upgrades.ts';

/** What the player holds down right now. */
export interface PilotInput {
  left: boolean;
  right: boolean;
  prograde: boolean;
  retrograde: boolean;
  engine: boolean;
  warp: boolean;
}

export const WARP_FACTOR = 5;
const STARTING_MONEY = 150;

/** How far ahead the path is computed, in seconds. The almanac computer doubles it. */
const PATH_SECONDS = 150;

/** A ship that is too heavy to lift vents fuel at this rate, in tonnes per second, down to the last bit. */
const VENT_RATE = 1.5;
const LAST_FUEL = 0.6;

/** A body becomes the reference when the ship is about to hit it within this time. */
const IMPACT_REFERENCE_SECONDS = 14;

export interface RunStats {
  landings: number;
  softLandings: number;
  missions: number;
  stars: number;
  topSpeed: number;
  bestAssist: number;
}

/** One run, from the first launch to the loss of the ship. Knows nothing about the screen. */
export class Game {
  readonly events = new Emitter<GameEvents>();
  readonly universe: Universe;
  readonly path: Trajectory;
  readonly director: Director;
  readonly ship: Ship;
  readonly log: MissionLog;
  readonly services = new PortServices(this);
  readonly stats: RunStats = {
    landings: 0, softLandings: 0, missions: 0, stars: 1, topSpeed: 0, bestAssist: 0,
  };

  loadout: Loadout = startingLoadout();
  money = STARTING_MONEY;
  score = 0;
  /** Physics steps since the start of the run. */
  step = 0;
  /** Progress between the last two steps, for drawing. */
  alpha = 0;
  warp = 1;
  over: { cause: string; epitaph: string } | null = null;

  system: StarSystem;
  /** Body whose gravity rules at the ship. Null in open space. */
  region: Body | null = null;
  /** Body that speeds and the secondary guidance refer to. Null means the star. */
  reference: Body | null = null;
  exposure: Exposure = { total: 0, worst: null, glow: 0 };
  autopilot = false;
  tanker: Tanker | null = null;

  readonly visited = new Set<string>();
  readonly addressBook = new Set<string>();

  /** State one step ago, for smooth drawing between steps. */
  readonly previous = { x: 0, y: 0, angle: 0 };

  private readonly stepper: Stepper;
  private readonly talk: Rng;
  private readonly command: FlightCommand = { turn: 0, engine: false, aim: null, throttle: 1 };
  private readonly thrust = { x: 0, y: 0 };
  private accumulator = 0;
  private pathDirty = true;
  private droneCalls = 0;
  private dryTime = 0;
  private flareWarned = false;
  private wasEscaping = false;
  private wasInSling = false;
  private flyby: { body: Body; entrySpeed: number; burned: boolean } | null = null;
  private heavyWarned = false;

  /** @param notesFound notes by E. V. that earlier runs have found. The story goes on from there. */
  constructor(seed: number, notesFound = 0) {
    this.universe = new Universe(seed, generateSystem);
    this.stepper = new Stepper(this.universe);
    this.path = new Trajectory(this.universe);
    this.director = new Director(this.universe);
    this.talk = new Rng(seed, 'talk');
    this.log = new MissionLog(this, notesFound);
    this.system = this.universe.systemAt(0, 0);
    this.visited.add(this.system.id);

    const home = this.system.gateway;
    const stats = shipStats(this.loadout);
    this.ship = {
      x: 0, y: 0, vx: 0, vy: 0, angle: 0, spin: 0,
      fuel: stats.fuelCapacity, hull: stats.maxHull,
      power: 0, torque: 0, stabilizer: true, sinceTurn: 1, cargoMass: 0, stats,
      landed: { bodyId: home.id, offset: HOME_PAD_ANGLE - surfaceAngle(home, 0, 0) },
    };
    this.addressBook.add(home.id);
    this.placeOnGround(true);
    this.region = home;
    this.reference = home;
    this.previous.x = this.ship.x;
    this.previous.y = this.ship.y;
    this.previous.angle = this.ship.angle;
    this.log.giveMain();
  }

  /** Called once the screen listens, so that the first words are not lost. */
  greet(touch: boolean): void {
    this.say({ speaker: 'mags', text: touch ? WELCOME.firstTouch : WELCOME.first, story: true });
  }

  get time(): number {
    return this.step * DT;
  }

  get landedOn(): Body | null {
    return this.ship.landed ? this.universe.body(this.ship.landed.bodyId) : null;
  }

  /** The port that the ship stands at, if any. */
  get port(): Body | null {
    const body = this.landedOn;
    return body?.port ? body : null;
  }

  has(module: string): boolean {
    return isInstalled(this.loadout, module);
  }

  // ---------------------------------------------------------------- time

  /** Advances the run by the real time that passed since the last frame. */
  frame(realSeconds: number, input: PilotInput): void {
    const dt = Math.min(realSeconds, 0.1);
    this.warp = this.nextWarp(dt, input);
    this.accumulator += dt * this.warp * STEPS_PER_SECOND;
    while (this.accumulator >= 1) {
      this.accumulator -= 1;
      this.tick(input);
    }
    this.alpha = this.accumulator;
    this.refreshPath();
    if (!this.over) this.director.update(this.ship, this.step, this.region, this.path);
  }

  /**
   * The controls always work at normal speed: while the ship turns or burns,
   * time warp waits. It also eases off before anything that needs the pilot.
   */
  private nextWarp(dt: number, input: PilotInput): number {
    const busy = input.left || input.right || input.engine || Math.abs(this.ship.spin) > 0.3
      || (this.autopilot && this.command.engine);
    if (!input.warp || busy || this.over) return 1;
    const cue = this.director.cue;
    const untilAction = Math.min(
      this.path.timeToContact(this.step), cue.phase === 'coast' ? cue.countdown : Infinity,
    );
    const limit = this.ship.landed ? WARP_FACTOR : clamp(untilAction / 1.6, 1, WARP_FACTOR);
    return Math.min(limit, this.warp + dt * 14);
  }

  private tick(input: PilotInput): void {
    const { ship } = this;
    this.previous.x = ship.x;
    this.previous.y = ship.y;
    this.previous.angle = ship.angle;
    if (this.over) {
      this.step++;
      return;
    }
    this.readControls(input);
    operateShip(ship, this.command, this.thrust);
    const thrusting = this.thrust.x !== 0 || this.thrust.y !== 0;

    if (ship.landed) {
      if (thrusting && this.canLift()) this.liftOff();
      else {
        this.step++;
        this.placeOnGround(false);
        this.afterStep(thrusting);
        return;
      }
    }
    const touched = this.stepper.step(ship, this.step, this.thrust.x, this.thrust.y);
    this.step++;
    if (thrusting) {
      this.pathDirty = true;
      this.director.solver.noteThrust(this.thrust.x * DT, this.thrust.y * DT);
    }
    if (touched) this.touch(this.stepper.contact!);
    if (!this.over) this.afterStep(thrusting);
  }

  /** Turns keys, or the autopilot's wishes, into a command. */
  private readControls(input: PilotInput): void {
    const { command, ship } = this;
    const manual = input.left || input.right || input.engine || input.prograde || input.retrograde;
    if (this.autopilot && manual) this.setAutopilot(false);
    if (this.autopilot) {
      followCue(ship, this.director.cue, command);
      return;
    }
    command.turn = input.left === input.right ? 0 : input.left ? -1 : 1;
    command.engine = input.engine;
    command.throttle = 1;
    command.aim = null;
    if (input.prograde !== input.retrograde) {
      const v = this.travelVelocity();
      const speed = Math.hypot(v.x, v.y);
      const sign = input.prograde ? 1 : -1;
      if (speed > 0.5) command.aim = Math.atan2(v.y * sign, v.x * sign);
    }
  }

  /**
   * The direction of travel as the guidance shows it: relative to the surface
   * of the reference body, or to the star in open space.
   */
  travelVelocity(): { x: number; y: number } {
    if (!this.reference) return { x: this.ship.vx, y: this.ship.vy };
    const state = relativeState(this.universe, this.ship, this.reference, this.step);
    if (state.altitude > 120) return { x: state.vx, y: state.vy };
    // Close to the ground, count against the surface, and let the last bit of motion point upright.
    const settle = clamp(1 - state.surfaceSpeed / 4, 0, 1) * 4;
    return {
      x: (state.climb - settle) * state.upX - state.drift * state.upY,
      y: (state.climb - settle) * state.upY + state.drift * state.upX,
    };
  }

  stateRelativeTo(body: Body): RelativeState {
    return relativeState(this.universe, this.ship, body, this.step);
  }

  private afterStep(thrusting: boolean): void {
    const { ship, step } = this;
    if (step % 6 === 0) {
      const system = this.universe.closestSystem(ship.x, ship.y);
      if (system !== this.system && Math.hypot(ship.x - system.x, ship.y - system.y) < system.radius) {
        this.enterSystem(system);
      }
    }
    this.updateRegion(thrusting);
    this.suffer();
    if (this.over) return;
    this.tend();
    this.updateTanker();
    this.log.check();
    if (step % 6 === 0) this.watchSky();
    if (step % 1200 === 0) this.universe.forgetBefore(step);
  }

  // ---------------------------------------------------------------- ground

  /** Keeps a landed ship on its spot of the turning, moving surface. */
  private placeOnGround(atOnce: boolean): void {
    const { ship } = this;
    const body = this.universe.body(ship.landed!.bodyId);
    const system = this.universe.systemOf(body);
    const angle = surfaceAngle(body, ship.landed!.offset, this.step * DT);
    const r = body.radius + SHIP_FOOT;
    const v = { x: 0, y: 0 };
    system.bodyVelocity(body, this.step, v);
    ship.x = system.bodyX(body, this.step) + Math.cos(angle) * r;
    ship.y = system.bodyY(body, this.step) + Math.sin(angle) * r;
    ship.vx = v.x - Math.sin(angle) * body.spin * r;
    ship.vy = v.y + Math.cos(angle) * body.spin * r;
    ship.spin = 0;
    // The legs level the ship out.
    ship.angle = atOnce ? angle : wrapAngle(ship.angle + wrapAngle(angle - ship.angle) * 0.12);
  }

  private canLift(): boolean {
    const body = this.landedOn!;
    const state = relativeState(this.universe, this.ship, body, this.step);
    const upward = this.thrust.x * state.upX + this.thrust.y * state.upY;
    const g = body.mu / (state.distance * state.distance);
    if (upward > g) return true;
    if (this.ship.power > 0.98) this.strainOnGround(g);
    return false;
  }

  /**
   * Full power, and the ship stays down. Then it vents fuel until it is light
   * enough. If it would be too heavy even with a dry tank, it leaves a part
   * behind. So no landing is a dead end.
   */
  private strainOnGround(g: number): void {
    const { ship } = this;
    const bareMass = ship.stats.dryMass + ship.cargoMass + LAST_FUEL;
    if (ship.stats.thrust / bareMass > g) {
      ship.fuel = Math.max(LAST_FUEL, ship.fuel - VENT_RATE * DT);
      if (this.heavyWarned) return;
      this.heavyWarned = true;
      this.say({ speaker: 'ship', text: 'Too heavy for this world. Venting fuel until we lift.' });
      return;
    }
    const id = heaviestPart(this.loadout);
    if (!id) return;
    remove(this.loadout, id);
    this.applyLoadout();
    this.say({
      speaker: 'mags',
      text: `Too heavy, even with a dry tank. Leave the ${upgrade(id).name} there. TOBY will find it a good home.`,
    });
  }

  private liftOff(): void {
    const body = this.landedOn!;
    this.placeOnGround(false);
    this.ship.landed = null;
    this.ship.sinceTurn = 1;
    this.heavyWarned = false;
    this.pathDirty = true;
    this.events.emit('liftoff', { body });
  }

  private touch(contact: Contact): void {
    const { ship } = this;
    const speed = Math.hypot(contact.relVx, contact.relVy);
    if (contact.rock) {
      const damage = rockDamage(ship.stats, speed, contact.rock.radius);
      const nx = Math.cos(contact.angle);
      const ny = Math.sin(contact.angle);
      const into = Math.min(0, contact.relVx * nx + contact.relVy * ny);
      ship.vx -= nx * into * 1.3;
      ship.vy -= ny * into * 1.3;
      ship.spin += (contact.rock.shape % 2 ? 1 : -1) * Math.min(2.5, speed * 0.03);
      if (speed > 25) this.universe.shatteredRocks.add(contact.rock.id);
      this.pathDirty = true;
      if (damage > 0) this.damage(damage, 'Flew into a rock. The rock had been there for four billion years.');
      this.events.emit('hit', { damage });
      return;
    }

    const body = contact.body!;
    if (!body.landable) {
      ship.hull = 0;
      this.destroy(CONTACT_CAUSES[body.kind] ?? `Fell into ${body.name}.`);
      return;
    }
    const damage = touchdownDamage(ship.stats, speed, wrapAngle(ship.angle - contact.angle));
    ship.landed = {
      bodyId: body.id,
      offset: contact.angle - surfaceAngle(body, 0, this.step * DT),
    };
    ship.power = 0;
    this.pathDirty = true;
    if (damage > 0) {
      this.damage(damage, `Hit ${body.name} at ${Math.round(speed)} m/s. ${body.name} won.`);
      this.events.emit('hit', { damage });
    }
    if (!this.over) this.settleDown(body, speed, damage);
  }

  private settleDown(body: Body, speed: number, damage: number): void {
    this.stats.landings++;
    if (damage === 0 && speed < 8) this.stats.softLandings++;
    if (this.reference !== body) this.setReference(body);
    this.region = body;
    this.events.emit('landed', { body, speed, damage });
    if (damage > 8) this.say({ speaker: 'mags', text: this.talk.pick(ROUGH_LANDINGS), story: true });
    else if (speed < 4 && this.talk.chance(0.3)) {
      this.say({ speaker: 'mags', text: this.talk.pick(SOFT_LANDINGS), story: true });
    }
    if (!this.addressBook.has(body.id)) this.recordAddress(body);
    for (const mission of [...this.log.active]) {
      const step = currentStep(mission);
      if (step.kind === 'land' && step.bodyId === body.id) this.log.completeStep(mission);
    }
    if (body.port) {
      this.log.fillBoard(body);
      if (this.talk.chance(0.4)) {
        this.say({
          speaker: 'port', name: body.port.name, story: true,
          text: this.talk.pick(PORT_GREETINGS).replace('{port}', body.port.name),
        });
      }
    }
    if (this.log.target?.kind === 'place' && this.log.target.bodyId === body.id) this.log.targetNext();
  }

  /** The Union pays for every new address. A standing mission in every run. */
  private recordAddress(body: Body): void {
    this.addressBook.add(body.id);
    const odd = body.kind === 'comet' || body.kind === 'derelict' || body.surfaceHeat > 0 || body.terrain === 'iron';
    const pay = Math.round((25 * payFactor(this.system.tier) * (odd ? 2.5 : 1)) / 5) * 5;
    this.earn(pay);
    this.events.emit('addressBook', { body, pay });
    if (body.kind === 'derelict') this.searchWreck(body);
  }

  private searchWreck(body: Body): void {
    const rng = new Rng(this.universe.seed, body.id, 'wreck');
    const parts = ['legs', 'gyros', 'computer', 'heatshield', 'deflector', 'scoop', 'melter', 'hull']
      .filter((id) => !this.has(id));
    if (parts.length > 0 && this.loadout.modules.length < MODULE_BAYS && rng.chance(0.45)) {
      const id = rng.pick(parts);
      install(this.loadout, id);
      this.applyLoadout();
      this.say({ speaker: 'ship', text: `Found in the wreck: ${upgrade(id).name}. Still in its box. It fits.` });
    } else {
      const fuel = Math.min(this.ship.stats.fuelCapacity - this.ship.fuel, this.ship.stats.fuelCapacity * 0.5);
      this.ship.fuel += fuel;
      this.say({ speaker: 'ship', text: `The wreck still had fuel in its tanks. Took ${fuel.toFixed(1)} t. It will not mind.` });
    }
  }

  // ---------------------------------------------------------------- space

  private updateRegion(thrusting: boolean): void {
    const field = this.stepper.field;
    const { ship } = this;
    let region: Body | null;
    if (ship.landed) region = this.universe.body(ship.landed.bodyId);
    else region = field.moon ?? field.planet;
    if (region !== this.region) {
      this.leaveRegion(this.region, region);
      this.region = region;
    }
    if (this.flyby && thrusting) this.flyby.burned = true;

    // The reference is the body whose gravity rules, or the one that the ship is about to meet.
    let reference = region;
    const hit = this.path.hitBody;
    if (!ship.landed && hit && !isStellar(hit) && this.path.timeToContact(this.step) < IMPACT_REFERENCE_SECONDS) {
      reference = hit;
    }
    if (reference !== this.reference) this.setReference(reference);
  }

  private setReference(to: Body | null): void {
    const from = this.reference;
    this.reference = to;
    this.events.emit('referenceChanged', { from, to });
  }

  /** Watches passes by planets, to pay for slingshots. */
  private leaveRegion(from: Body | null, to: Body | null): void {
    const planetOf = (b: Body | null) => (b ? b.parent ?? b : null);
    const before = planetOf(from);
    const after = planetOf(to);
    if (before === after) return;
    const speed = Math.hypot(this.ship.vx, this.ship.vy);
    if (this.flyby && this.flyby.body === before && !this.flyby.burned && !this.ship.landed) {
      const gain = speed - this.flyby.entrySpeed;
      if (gain > 12) {
        this.stats.bestAssist = Math.max(this.stats.bestAssist, gain);
        this.events.emit('assist', { body: before!, gain });
      }
      for (const mission of [...this.log.active]) {
        const step = currentStep(mission);
        if (step.kind === 'assist' && step.bodyId === before!.id && gain >= step.gain) this.log.completeStep(mission);
      }
    }
    this.flyby = after && !this.ship.landed ? { body: after, entrySpeed: speed, burned: false } : null;
  }

  /** Speed that the ship had when it entered the influence of the current planet, if it still coasts. */
  get assistEntry(): { body: Body; entrySpeed: number } | null {
    return this.flyby && !this.flyby.burned ? this.flyby : null;
  }

  private enterSystem(system: StarSystem): void {
    const first = !this.visited.has(system.id);
    this.visited.add(system.id);
    this.system = system;
    this.flareWarned = false;
    this.wasEscaping = true;
    if (first) this.stats.stars++;
    this.events.emit('systemEntered', { system, first });
    if (first) this.log.arriveAt(system);
    else this.log.returnTo(system);
  }

  private watchSky(): void {
    const { ship, system } = this;
    const speed = Math.hypot(ship.vx, ship.vy);
    this.stats.topSpeed = Math.max(this.stats.topSpeed, ship.landed ? 0 : speed);
    const distance = Math.hypot(ship.x - system.x, ship.y - system.y);

    const escaping = !ship.landed && !this.region && speed > Math.sqrt((2 * system.mu) / distance);
    if (escaping && !this.wasEscaping) this.events.emit('escaped', { system });
    if (escaping || this.region === null) this.wasEscaping = escaping;

    const inSling = system.slings.some((s) => insideSling(s, ship.x, ship.y));
    if (inSling && !this.wasInSling) {
      const outward = (ship.x - system.x) * ship.vx + (ship.y - system.y) * ship.vy > 0;
      this.events.emit('slingEntered', { outbound: outward });
    }
    this.wasInSling = inSling;

    if (system.flare && distance < system.radius) {
      const seconds = secondsToFlare(system, distance, this.step);
      if (seconds < 12 && !this.flareWarned) this.events.emit('flareWarning', { seconds });
      this.flareWarned = seconds < 12;
    }
    // Every few minutes somebody somewhere needs something.
    if (this.step % (STEPS_PER_SECOND * 150) === 0 && this.step > 0) this.log.addRadioOffer();
  }

  // ---------------------------------------------------------------- hull and fuel

  private suffer(): void {
    const { ship } = this;
    this.exposure = measureExposure(
      this.system, this.region, ship.stats, ship.x, ship.y, ship.vx, ship.vy, this.step, this.landedOn,
    );
    if (this.exposure.total <= 0) return;
    this.damage(this.exposure.total * DT, HAZARD_CAUSES[this.exposure.worst ?? 'heat']);
  }

  private damage(amount: number, cause: string): void {
    this.ship.hull -= amount;
    if (this.ship.hull <= 0) this.destroy(cause);
  }

  giveUp(): void {
    this.destroy('Pressed the button that nobody is supposed to press.');
  }

  private destroy(cause: string): void {
    if (this.over) return;
    this.ship.hull = 0;
    this.ship.power = 0;
    this.ship.torque = 0;
    this.autopilot = false;
    this.over = { cause, epitaph: this.talk.pick(EPITAPHS) };
    this.events.emit('destroyed', { cause });
  }

  /** Slow, steady gains: scooping, melting, and mending. */
  private tend(): void {
    const { ship, region } = this;
    const { stats } = ship;
    let flow = 0;
    if (ship.landed) {
      if (this.landedOn!.terrain === 'ice') flow = stats.melterRate;
    } else if (stats.scoopRate > 0 && region?.kind === 'giant' && region.atmosphere) {
      const altitude = relativeState(this.universe, ship, region, this.step).altitude;
      if (altitude < region.atmosphere.height) flow = stats.scoopRate;
    }
    if (flow > 0) ship.fuel = Math.min(stats.fuelCapacity, ship.fuel + flow * DT);
    if (stats.selfRepair > 0) ship.hull = Math.min(stats.maxHull, ship.hull + stats.selfRepair * DT);
  }

  /** Whether fuel is flowing into the tank right now, from any source but a port. */
  get refuelling(): boolean {
    const { ship } = this;
    if (ship.fuel >= ship.stats.fuelCapacity) return false;
    if (this.tanker?.phase === 'pumping') return true;
    if (ship.landed) return ship.stats.melterRate > 0 && this.landedOn!.terrain === 'ice';
    return ship.stats.scoopRate > 0 && this.region?.kind === 'giant'
      && this.stateRelativeTo(this.region).altitude < (this.region.atmosphere?.height ?? 0);
  }

  private get droneFee(): number {
    const flat = 100 * payFactor(this.system.tier) * (1 + 0.25 * this.droneCalls);
    return Math.round(Math.max(flat, this.money * 0.25) / 10) * 10;
  }

  private updateTanker(): void {
    const { ship } = this;
    if (!this.tanker) {
      if (ship.fuel > 0 || this.port) {
        this.dryTime = 0;
        return;
      }
      if (this.dryTime === 0) this.events.emit('fuelOut', {});
      this.dryTime += DT;
      if (this.dryTime < 2) return;
      this.tanker = new Tanker(this.talk.range(0, TAU), this.droneFee);
      this.say({
        speaker: 'mags',
        text: `Tank is dry. I have sent TOBY with fuel. It will cost you ${this.tanker.fee} credits. Hold still, in a manner of speaking.`,
      });
      return;
    }
    // At a port there is fuel, and no need for a drone.
    if (this.port && this.tanker.phase === 'incoming') this.tanker.turnBack();
    const pumping = this.tanker.step();
    if (pumping) {
      const flow = (ship.stats.fuelCapacity * 0.4) / Tanker.refuelSeconds;
      ship.fuel = Math.min(ship.stats.fuelCapacity, ship.fuel + flow * DT);
      if (this.dryTime > 0) {
        this.dryTime = 0;
        const { fee } = this.tanker;
        this.money -= fee;
        this.say({ speaker: 'toby', text: TOBY_LINES[Math.min(this.droneCalls, TOBY_LINES.length - 1)]! });
        this.droneCalls++;
        this.events.emit('droneArrived', { fee });
      }
    }
    if (this.tanker.phase === 'gone') this.tanker = null;
  }

  setAutopilot(on: boolean): void {
    if (on && (!this.has('autopilot') || this.over)) return;
    if (this.autopilot === on) return;
    this.autopilot = on;
    this.events.emit('autopilot', { engaged: on });
  }

  /** Brings the ship in line with the parts that are installed. */
  applyLoadout(): void {
    const { ship } = this;
    const before = ship.stats.maxHull;
    ship.stats = shipStats(this.loadout);
    // New plating comes whole. Sold plating takes its share along.
    ship.hull = clamp(ship.hull + ship.stats.maxHull - before, 1, ship.stats.maxHull);
    ship.fuel = Math.min(ship.fuel, ship.stats.fuelCapacity);
    if (!this.has('autopilot')) this.setAutopilot(false);
    this.pathDirty = true;
  }

  /** Thrust at full power against the gravity of a body. Below 1 the ship cannot leave it. */
  liftRatio(body: Body): number {
    return maxAcceleration(this.ship) / surfaceGravity(body);
  }

  /** Money from missions. It counts for the score, too. */
  earn(amount: number): void {
    this.money += amount;
    this.score += amount;
  }

  // ---------------------------------------------------------------- helpers

  get pathHorizon(): number {
    return PATH_SECONDS * (this.has('computer') ? 2 : 1) * STEPS_PER_SECOND;
  }

  private refreshPath(): void {
    const still = this.over !== null || this.ship.landed !== null;
    if (this.pathDirty || still) this.path.restart(this.ship, this.step);
    this.pathDirty = false;
    if (still) return;
    this.path.extend(this.step, this.pathHorizon);
  }

  say(message: Message): void {
    this.events.emit('message', message);
  }
}

const HAZARD_CAUSES: Record<HazardKind, string> = {
  heat: 'Flew too close to a star. A classic, really.',
  friction: 'Entered the air too fast. The ship was briefly very bright.',
  radiation: 'Stayed too long in a radiation belt.',
  flare: 'Caught in the open by a stellar flare.',
  beam: 'Swept away by a pulsar.',
  ground: 'Melted into the ground, slowly and then quickly.',
};

const CONTACT_CAUSES: Partial<Record<Body['kind'], string>> = {
  star: 'Fell into a star. It did not notice.',
  blackhole: 'Crossed the horizon of a black hole. Technically, still falling.',
  pulsar: 'Landed on a pulsar. There is nothing to land on.',
  giant: 'Sank into a gas giant. There was no bottom, and then there was.',
};
