/**
 * One run: from lift-off at Meridian Port until the ship is lost.
 *
 * The run owns everything that is not physics: money and score, the fitted
 * upgrades, missions, the current target, jumps between systems, towing,
 * and what the ship's computer says.  The physics lives in `World`; the run
 * steps it once per frame and reacts to what happened.
 */

import { DEG, angleDiff } from '../core/math';
import { Rng, hashSeed } from '../core/rng';
import { Galaxy, HOME_ID } from '../gen/galaxy';
import type { Controls, Ship } from '../sim/ship';
import { contactRadius, type Body, type StarSystem, type Station } from '../sim/system';
import { World, type DeathCause } from '../sim/world';
import { currentAlert, type Alert } from './alerts';
import { placeArrival, type Lane } from './arrival';
import { Autopilot } from './autopilot';
import {
  BOARD_REFRESH,
  BOOSTER_MAX,
  BOOSTER_PRICE,
  BOOST_THRUST,
  BOOST_TIME,
  FOLD_DURATION,
  FOLD_SHEAR_PER_RAD,
  FUEL_PRICE,
  ARRIVAL_LOCK_KEEP,
  ARRIVAL_LOCK_TIME,
  NAV_LOCK_BURNING,
  NAV_LOCK_HOLD,
  NAV_LOCK_KEEP,
  NAV_LOCK_TIME,
  REPAIR_PRICE,
  START_MONEY,
  TOW_BASE_FEE,
  TOW_CALL_BELOW,
  TOW_CREDIT,
  TOW_DELAY,
  TOW_FEE_STEP,
  TOW_FUEL_FRACTION,
  SHAKEDOWN_FUEL,
} from './balance';
import { Coach } from './coach';
import { Guidance } from './guidance';
import { liftCaution, stranded } from './lift';
import { Messages } from './messages';
import { KIND_NAMES, currentStep, generateOffers, type Mission, type Step } from './missions';
import { FIRST_JUMP_STAGE, OPAL, SCHOOL_STAGES, VETERAN_INTRO, mainMission, type Line } from './story';
import { gateAt, type Target } from './targets';
import { buy, buyCheck, canSell, fit, getItem, sell, stockLoadout, type Fittings, type Loadout } from './upgrades';
import { launchWindow, transferWindow } from './windows';

/** Things that happened this frame, for sound and screen effects. */
export type Signal =
  | 'liftoff'
  | 'landed'
  | 'rough'
  | 'destroyed'
  | 'hit'
  | 'mission'
  | 'fail'
  | 'jump'
  | 'arrive'
  | 'ref'
  | 'buy'
  | 'sell'
  | 'refuel'
  | 'accept'
  | 'target'
  | 'tow'
  | 'boost'
  | 'auto'
  | 'denied';

export interface RunEnd {
  title: string;
  text: string;
}

export interface RunStats {
  jumps: number;
  liftoffs: number;
  landings: number;
  missions: number;
  /** Most jumps from home reached. */
  deepest: number;
}

interface Board {
  system: string;
  body: number;
  time: number;
  offers: Mission[];
}

const TULLY = 'Tully';
/** Landing further than this from a port (metres along the ground) is worth a word about the crawler. */
const PORT_CRAWLER_RANGE = 40;
export class Run {
  readonly galaxy: Galaxy;
  world: World;
  readonly ship: Ship;
  readonly guidance = new Guidance();
  readonly messages = new Messages();
  readonly autopilot = new Autopilot();
  readonly loadout: Loadout = stockLoadout();
  fittings: Fittings;

  money = START_MONEY;
  /** All money earned from missions, spent or not. */
  score = 0;
  /** Active missions; the main objective is always the first. */
  missions: Mission[] = [];
  stage = 0;

  target: Target = { kind: 'body', body: 0 };
  targetName = '';
  /** Mission the target follows, or -1 when the player picked the target by hand. */
  targetMission = -1;

  /** Jump in progress. */
  fold: { t: number; to: string; from: string; swapped: boolean } | null = null;
  /** The lane the last jump set the ship down on: a coasting path to a port. Null without one, and once the ship has landed. */
  lane: Lane | null = null;
  ended: RunEnd | null = null;
  /** Seconds since the ship was lost. */
  wreckAge = -1;
  /** 0..1, decays: recent hull damage. */
  hurt = 0;
  alert: Alert | null = null;
  readonly signals: Signal[] = [];
  readonly stats: RunStats = { jumps: 0, liftoffs: 0, landings: 0, missions: 0, deepest: 0 };
  readonly visited = new Set<string>([HOME_ID]);

  readonly tow = { phase: 'none' as 'none' | 'inbound' | 'pumping', timer: 0, amount: 0, calls: 0 };
  boosters = 0;
  /** Seconds of booster burn left. */
  boostLeft = 0;

  board: Board | null = null;

  private outro: Line[] = [];
  /** The first flight of flight school: only a splash of fuel aboard (see SHAKEDOWN_FUEL). */
  private shakedown = false;
  private ids = 1;
  private readonly coach = new Coach(this);
  private lastDebrisWarn = -100;
  /** Seconds the landing lock is kept after the path stopped meeting the ground. */
  private lockHold = 0;

  /** Dice for what is random in flight (debris strikes): seeded, so a run with a given seed and the same inputs repeats exactly. */
  private readonly chance: () => number;

  constructor(
    readonly seed: number,
    /** Wording of hints: touch buttons instead of keys. */
    readonly touch: boolean,
    /** Begin with flight school (the first two stages); a pilot who has passed it starts after it. */
    readonly school = true,
  ) {
    this.galaxy = new Galaxy(seed);
    const dice = new Rng(hashSeed(seed, 'chance'));
    this.chance = () => dice.next();
    const home = this.galaxy.system(HOME_ID);
    this.fittings = fit(this.loadout);
    const spec = this.fittings.spec;
    this.ship = {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      angle: Math.PI / 2,
      spin: 0,
      fuel: spec.fuelCap,
      hull: spec.hullMax,
      power: 0,
      rcs: 0,
      landed: -1,
      landAngle: 0,
    };
    this.world = new World(home, this.ship, spec, 0);
    this.world.random = this.chance;
    const start = home.bodies.find((b) => b.station && b.station.shipyard && b.kind === 'planet') ?? home.bodies.find((b) => b.station)!;
    this.world.land(start.index, start.station!.angle);
    this.world.events.length = 0;
    this.shakedown = school;
    this.refit();
    if (school) {
      this.startStage(0);
    } else {
      for (const line of VETERAN_INTRO) this.messages.say(line.who, line.text);
      this.startStage(SCHOOL_STAGES);
    }
    this.openBoard(start.index);
    this.guidance.update(this.world, this.target, 0);
  }

  get clock(): number {
    return this.world.time;
  }

  /** On the first flight of flight school, with only a splash of fuel aboard. */
  get onShakedown(): boolean {
    return this.shakedown;
  }

  /** The one simple thing to do right now ("HOLD SPACE TO LIFT OFF"), or null. */
  get cue(): string | null {
    return this.ended || this.fold ? null : this.coach.cue;
  }

  get system(): StarSystem {
    return this.world.system;
  }

  // -------------------------------------------------------------------------
  // The frame

  /** Advance the run by `dt` seconds of real time. */
  update(dt: number, controls: Controls): void {
    this.messages.update(dt);
    this.hurt = Math.max(0, this.hurt - dt * 1.4);
    if (this.ended) {
      this.wreckAge += dt;
      return;
    }
    if (this.fold) {
      this.updateFold(dt);
      return;
    }

    // Any flight input from the pilot takes the ship back from the autopilot.
    const ap = this.autopilot;
    if (ap.mode !== 'off' && (controls.turn !== 0 || controls.engine || controls.prograde || controls.retrograde)) {
      ap.disengage();
      this.messages.info('Autopilot off. You have control.');
    }
    const auto = ap.update(this.world, this.guidance);
    if (ap.finished) this.messages.info(ap.finished);

    const world = this.world;
    const ship = this.ship;
    const hullBefore = ship.hull;
    const timeBefore = world.time;
    world.step(dt, controls, auto, this.guidance.warpLimit);
    const gameDt = world.time - timeBefore;

    this.handleEvents();
    if (this.ended || this.fold) return;
    if (ship.hull < hullBefore - 1e-6) this.hurt = Math.min(1, this.hurt + (hullBefore - ship.hull) / 12 + dt * 0.8);

    this.guidance.update(world, this.target, dt);
    this.updateNavLock(dt);
    this.updateMissions();
    this.updateTow(gameDt);
    if (this.boostLeft > 0) {
      this.boostLeft -= dt;
      if (this.boostLeft <= 0) {
        this.boostLeft = 0;
        this.refit();
        this.messages.info('Booster burnt out.');
      }
    }
    this.coach.update(dt, controls);
    this.alert = currentAlert(this);
  }

  private handleEvents(): void {
    const world = this.world;
    const bodies = world.system.bodies;
    const events = world.events.splice(0);
    for (const e of events) {
      switch (e.type) {
        case 'landed': {
          const body = bodies[e.body]!;
          this.stats.landings++;
          if (e.quality === 'safe') {
            this.signals.push('landed');
            this.messages.good(`Touchdown on ${body.name} at ${e.speed.toFixed(1)} m/s.`);
          } else {
            this.signals.push('rough');
            this.hurt = 1;
            this.messages.warn(`Rough landing on ${body.name}: ${e.speed.toFixed(1)} m/s cost ${Math.round(e.damage)} hull.`);
          }
          this.lane = null;
          if (this.ship.hull > 0) {
            this.onLanded(e.body, this.ship.landAngle);
            if (body.station) {
              this.openBoard(e.body);
              // Any landing on a world with a port counts: the port comes out to the ship.
              const walk = Math.abs(angleDiff(body.station.angle, this.ship.landAngle)) * body.radius;
              if (walk > PORT_CRAWLER_RANGE) this.messages.info(`${body.station.name} is ${Math.round(walk)} m away. Its crawler is coming out: port services are open.`);
            }
          }
          break;
        }
        case 'liftoff':
          this.stats.liftoffs++;
          this.signals.push('liftoff');
          break;
        case 'destroyed':
          this.end(e.cause, e.body);
          return;
        case 'debris':
          this.signals.push('hit');
          this.hurt = Math.min(1, this.hurt + 0.5);
          if (this.clock - this.lastDebrisWarn > 4) {
            this.lastDebrisWarn = this.clock;
            this.messages.warn(`Debris strike: ${e.damage.toFixed(1)} hull lost. Slow down relative to the debris, or get out.`);
          }
          break;
        case 'ref':
          this.signals.push('ref');
          this.messages.info(`Reference body: ${e.to >= 0 ? bodies[e.to]!.name : `${world.system.name} system`}.`);
          break;
        case 'fold':
          this.onFold(e.bearing);
          if (this.ended) return;
          break;
        case 'limit':
          this.messages.info(`Fold limit crossed at ${e.speed.toFixed(0)} m/s, below escape speed (${e.escapeSpeed.toFixed(0)} m/s): no jump. Out here the drive folds as soon as ESC-V reaches 100%.`);
          break;
        case 'fuelOut':
          this.messages.warn('The tank is empty.');
          break;
        case 'atmo':
          if (e.entering) this.messages.info(`Entering the air of ${bodies[e.body]!.name}.`);
          break;
      }
    }
  }

  /**
   * Landing lock: once the path comes down on a body the ship can land on,
   * that body becomes the reference, well before the ship is inside its
   * sphere of influence.  Arrival lock: the same for the world the pilot is
   * heading for, shortly before the ship enters its sphere on a path that
   * passes it by.
   */
  private updateNavLock(dt: number): void {
    const world = this.world;
    const imp = this.guidance.impact;
    const arrival = this.guidance.arrival;
    let lock = -1;
    if (this.ship.landed < 0 && imp && world.system.bodies[imp.impact.body]!.landable) {
      const kept = world.navLock === imp.impact.body;
      // A running engine sweeps the path across the sky: no new reference
      // until the path is steady, or the ground is close.
      const steady = kept || this.ship.power === 0 || imp.eta < NAV_LOCK_BURNING;
      if (imp.eta < (kept ? NAV_LOCK_KEEP : NAV_LOCK_TIME) && steady) lock = imp.impact.body;
    }
    if (lock < 0 && this.ship.landed < 0 && arrival && arrival.eta > 0) {
      const kept = world.navLock === arrival.body;
      if (arrival.eta < (kept ? ARRIVAL_LOCK_KEEP : ARRIVAL_LOCK_TIME) && (kept || this.ship.power === 0)) lock = arrival.body;
    }
    if (lock >= 0) {
      this.lockHold = NAV_LOCK_HOLD;
    } else if (world.navLock >= 0 && this.ship.landed < 0) {
      this.lockHold -= dt;
      if (this.lockHold > 0) lock = world.navLock;
    }
    world.navLock = lock;
  }

  // -------------------------------------------------------------------------
  // Fittings

  /** Recompute what the loadout does and apply it to the ship. */
  private refit(): void {
    this.fittings = fit(this.loadout);
    const spec = this.fittings.spec;
    if (this.boostLeft > 0) spec.boost = BOOST_THRUST;
    // The first flight carries a ferry load.  `fittings` keeps the real tank:
    // what the map says about leaving a world is said for a full one.
    const flown = this.shakedown ? { ...spec, fuelCap: Math.min(spec.fuelCap, SHAKEDOWN_FUEL) } : spec;
    this.world.applySpec(flown);
    Object.assign(this.world.hazards.tolerance, this.fittings.tolerance);
    this.ship.fuel = Math.min(this.ship.fuel, flown.fuelCap);
    this.ship.hull = Math.min(this.ship.hull, spec.hullMax);
  }

  // -------------------------------------------------------------------------
  // Missions

  private nextId(): number {
    return this.ids++;
  }

  get mainMission(): Mission {
    return this.missions[0]!;
  }

  /** Side contracts carried now, and how many the ship can carry. */
  get contracts(): number {
    return this.missions.length - 1;
  }

  /** Begin stage `stage` of the main objective. */
  private startStage(stage: number): void {
    this.stage = stage;
    const st = mainMission(stage, this.galaxy.system(HOME_ID));
    st.mission.id = this.nextId();
    this.missions.unshift(st.mission);
    this.outro = st.outro;
    for (const line of st.intro) this.messages.say(line.who, line.text);
    if (this.targetMission < 0 || !this.missions.some((m) => m.id === this.targetMission)) this.follow(st.mission);
  }

  /** Is the place a step refers to in the system the ship is in? */
  private stepIsHere(step: Step): boolean {
    const system = this.world.system;
    return step.system !== null ? step.system === system.id : system.depth >= step.depth;
  }

  private updateMissions(): void {
    const { ship, eph, system } = this.world;
    for (const m of [...this.missions]) {
      const step = currentStep(m);
      if (step.deadline !== null && this.clock > step.deadline) {
        this.fail(m, 'out of time');
        continue;
      }
      if (!this.stepIsHere(step)) continue;
      if (step.kind === 'reach') {
        this.advance(m);
      } else if ((step.kind === 'flyby' || step.kind === 'climb') && ship.landed < 0) {
        const body = system.bodies[step.body]!;
        // The altitude the flight panel shows: above where the landing gear would touch.
        const altitude = Math.hypot(ship.x - eph.px[step.body]!, ship.y - eph.py[step.body]!) - contactRadius(body);
        if (step.kind === 'flyby' ? altitude <= step.altitude : altitude >= step.altitude) this.advance(m);
      }
    }
  }

  private onLanded(body: number, angle: number): void {
    const bodies = this.world.system.bodies;
    for (const m of [...this.missions]) {
      const step = currentStep(m);
      if (!this.stepIsHere(step)) continue;
      if (step.kind === 'land' && step.body === body) {
        this.advance(m);
      } else if (step.kind === 'port' && bodies[body]!.station) {
        this.advance(m);
      } else if (step.kind === 'site' && step.body === body) {
        const off = Math.abs(angleDiff(step.angle, angle)) * bodies[body]!.radius;
        if (off <= step.radius) {
          m.precise = off <= step.radius / 3;
          this.advance(m);
        } else {
          this.messages.info(`${step.label} is ${Math.round(off)} m away along the ground. Land within ${Math.round(step.radius)} m of it.`);
        }
      }
    }
  }

  /** A step is done: go on to the next, or finish the mission. */
  private advance(m: Mission): void {
    m.step++;
    if (m.step >= m.steps.length) {
      this.complete(m);
      return;
    }
    const next = currentStep(m);
    if (next.kind === 'site' && next.system === null) this.assignWreck(next);
    this.messages.good(`${m.title}: ${next.text}.`);
    if (this.targetMission === m.id) this.follow(m);
    // The next step may be satisfied on the spot (already deep enough).
    if (next.kind === 'reach' && this.stepIsHere(next)) this.advance(m);
  }

  private complete(m: Mission): void {
    const bonus = m.precise ? m.precisionBonus : 0;
    const reward = m.reward + bonus;
    this.money += reward;
    this.score += reward;
    this.stats.missions++;
    this.signals.push('mission');
    this.messages.good(`${m.title} complete: +${reward} credits${bonus > 0 ? ` (${bonus} for a precise landing)` : ''}.`);
    this.missions = this.missions.filter((x) => x !== m);
    const followed = this.targetMission === m.id;
    if (m.kind === 'main') {
      // Whatever was still to be said about this stage is out of date now.
      this.messages.dropTalk();
      if (this.shakedown) {
        // The shakedown is done: the Line fills the tank and mends the hull before the first job.
        this.shakedown = false;
        this.refit();
        this.ship.fuel = this.world.spec.fuelCap;
        this.ship.hull = this.world.spec.hullMax;
      }
      for (const line of this.outro) this.messages.say(line.who, line.text);
      if (followed) this.targetMission = -1;
      this.startStage(this.stage + 1);
    } else if (followed) {
      this.follow(this.mainMission);
    }
  }

  private fail(m: Mission, why: string): void {
    this.missions = this.missions.filter((x) => x !== m);
    this.signals.push('fail');
    this.messages.warn(`Contract failed (${why}): ${m.title}.`);
    if (this.targetMission === m.id) this.follow(this.mainMission);
  }

  /** Choose where in this system a wreck lies: a landable body without a port, a moon if possible. */
  private assignWreck(step: Step): void {
    const system = this.world.system;
    const rng = new Rng(hashSeed(system.seed, 'wreck'));
    const landable = system.bodies.filter((b) => b.landable);
    const quiet = landable.filter((b) => !b.station);
    const moons = quiet.filter((b) => b.kind === 'moon');
    const pool = moons.length > 0 ? moons : quiet.length > 0 ? quiet : landable;
    const body = rng.pick(pool);
    step.system = system.id;
    step.body = body.index;
    step.angle = rng.range(0, Math.PI * 2);
    step.radius = Math.min(40, body.radius * 0.7);
    step.text = `Land within ${Math.round(step.radius)} m of the wreck of ${step.label} on ${body.name}`;
  }

  // -------------------------------------------------------------------------
  // Targets

  /** Point the target at the current step of mission `m`. */
  follow(m: Mission): void {
    const t = this.stepTarget(currentStep(m));
    this.target = t.target;
    this.targetName = t.name;
    this.targetMission = m.id;
  }

  /** Pick a target by hand. */
  setTarget(target: Target, name: string, mission = -1): void {
    this.target = target;
    this.targetName = name;
    this.targetMission = mission;
    this.signals.push('target');
  }

  /** Step to the next mission and make its place the target. */
  nextMissionTarget(): void {
    const i = this.missions.findIndex((m) => m.id === this.targetMission);
    const next = this.missions[(i + 1) % this.missions.length]!;
    this.follow(next);
    this.signals.push('target');
    this.messages.info(`Target: ${this.targetName}. ${KIND_NAMES[next.kind]}: ${next.title}.`);
  }

  /** The mission the target follows, if any. */
  get followed(): Mission | null {
    return this.missions.find((m) => m.id === this.targetMission) ?? null;
  }

  gateName(route: number): string {
    return `Gate to ${this.galaxy.node(this.world.system.routes[route]!.to).name}`;
  }

  /** The route that leads towards system `id`. */
  private routeToward(id: string): number {
    const system = this.world.system;
    const next = this.galaxy.path(system.id, id)[0];
    const k = system.routes.findIndex((r) => r.to === next);
    return k >= 0 ? k : 0;
  }

  /** A route that leads further from home: the one already targeted, or the first. */
  private outwardRoute(): number {
    const routes = this.world.system.routes;
    if (this.target.kind === 'gate' && routes[this.target.route] && !routes[this.target.route]!.back) return this.target.route;
    const k = routes.findIndex((r) => !r.back);
    return k >= 0 ? k : 0;
  }

  private nearestPort(): Body | null {
    const { system, eph, ship } = this.world;
    let best: Body | null = null;
    let bestD = Infinity;
    for (const b of system.bodies) {
      if (!b.station) continue;
      const d = Math.hypot(eph.px[b.index]! - ship.x, eph.py[b.index]! - ship.y);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  /** Where a mission step sends the ship from here: the place itself, or the gate that leads to it. */
  stepTarget(step: Step): { target: Target; name: string } {
    if (this.stepIsHere(step)) {
      if (step.kind === 'port' || step.kind === 'reach') {
        // The port the lane leads to, if the ship came in on one; else the nearest.
        const port = this.lane ? this.world.system.bodies[this.lane.port]! : this.nearestPort();
        if (port) return { target: { kind: 'body', body: port.index }, name: port.station!.name };
      } else if (step.kind === 'site') {
        return { target: { kind: 'site', body: step.body, angle: step.angle, label: step.label }, name: step.label };
      } else {
        return { target: { kind: 'body', body: step.body }, name: step.label };
      }
    }
    const route = step.system !== null ? this.routeToward(step.system) : this.outwardRoute();
    return { target: { kind: 'gate', route }, name: this.gateName(route) };
  }

  /** The objective shown at the top of the screen. */
  objective(): { tag: string; title: string; text: string; timeLeft: number | null } {
    const m = this.followed ?? this.mainMission;
    const step = currentStep(m);
    return {
      tag: m.kind === 'main' ? 'MAIN' : KIND_NAMES[m.kind].toUpperCase(),
      title: m.title,
      text: step.text,
      timeLeft: step.deadline !== null ? step.deadline - this.clock : null,
    };
  }

  /** Marked sites of active missions in this system, for the renderer. */
  sites(): Array<{ body: number; angle: number; label: string; kind: 'beacon' | 'crew' | 'wreck' | 'cache' }> {
    const out: Array<{ body: number; angle: number; label: string; kind: 'beacon' | 'crew' | 'wreck' | 'cache' }> = [];
    for (const m of this.missions) {
      const step = currentStep(m);
      if (step.kind !== 'site' || step.system !== this.world.system.id) continue;
      const wreck = m.kind === 'main' && this.stage > FIRST_JUMP_STAGE;
      const kind = wreck ? 'wreck' : m.kind === 'rescue' ? 'crew' : m.kind === 'retrieve' ? 'cache' : 'beacon';
      out.push({ body: step.body, angle: step.angle, label: step.label, kind });
    }
    return out;
  }

  routeNames(): string[] {
    return this.world.system.routes.map((r) => this.galaxy.node(r.to).name);
  }

  /** A warning about taking off again from body `b` with the ship as it is fitted, or ''. */
  liftCaution(b: Body): string {
    return liftCaution(b, this.fittings.spec);
  }

  // -------------------------------------------------------------------------
  // Ports

  /** The port the ship stands at, if any. */
  port(): { body: Body; station: Station } | null {
    if (this.ship.landed < 0 || this.ended) return null;
    const body = this.world.system.bodies[this.ship.landed]!;
    return body.station ? { body, station: body.station } : null;
  }

  private openBoard(body: number): void {
    const system = this.world.system;
    const b = this.board;
    if (b && b.system === system.id && b.body === body && this.clock - b.time < BOARD_REFRESH) return;
    const epoch = Math.floor(this.clock / BOARD_REFRESH);
    this.board = {
      system: system.id,
      body,
      time: this.clock,
      offers: generateOffers({
        galaxy: this.galaxy,
        system,
        origin: body,
        eph: this.world.eph,
        clock: this.clock,
        rng: new Rng(hashSeed(system.seed, 'board', body, epoch, this.stats.missions)),
        nextId: () => this.nextId(),
      }),
    };
  }

  /** Contracts on offer at the port the ship stands at. */
  offers(): Mission[] {
    const p = this.port();
    const b = this.board;
    return p && b && b.system === this.world.system.id && b.body === p.body.index ? b.offers : [];
  }

  /** Take a contract from the board. Returns why not, or null. */
  accept(id: number): string | null {
    const b = this.board;
    const offer = b?.offers.find((m) => m.id === id);
    if (!b || !offer) return 'That contract is gone.';
    if (this.contracts >= this.fittings.cargo) return `The ship carries ${this.fittings.cargo} contracts at a time. A cargo rack adds two.`;
    b.offers = b.offers.filter((m) => m !== offer);
    // The clock of a timed contract starts when it is accepted.
    for (const s of offer.steps) if (s.deadline !== null) s.deadline += this.clock - b.time;
    this.missions.push(offer);
    this.signals.push('accept');
    this.follow(offer);
    this.messages.good(`Contract accepted: ${offer.title}.`);
    return null;
  }

  /** Give up a contract. The main objective cannot be dropped. */
  abandon(id: number): void {
    const m = this.missions.find((x) => x.id === id);
    if (!m || m.kind === 'main') return;
    this.missions = this.missions.filter((x) => x !== m);
    this.messages.info(`Contract dropped: ${m.title}.`);
    if (this.targetMission === id) this.follow(this.mainMission);
  }

  /** Price of one unit of fuel and of one hull point at this port. */
  prices(): { fuel: number; repair: number } {
    const p = this.port();
    const mul = p ? p.station.priceMul : 1;
    return { fuel: FUEL_PRICE * mul, repair: REPAIR_PRICE * mul };
  }

  /** Buy up to `units` of fuel, as far as the money goes. Returns the units bought. */
  refuel(units: number): number {
    const p = this.port();
    if (!p || !p.station.fuel) return 0;
    const price = this.prices().fuel;
    const room = this.world.spec.fuelCap - this.ship.fuel;
    const bought = Math.max(0, Math.min(units, room, Math.floor(Math.max(0, this.money) / price)));
    if (bought <= 0) {
      this.signals.push('denied');
      return 0;
    }
    this.money -= Math.ceil(bought * price);
    this.ship.fuel += bought;
    this.signals.push('refuel');
    return bought;
  }

  /** Repair up to `points` of hull, as far as the money goes. Returns the points repaired. */
  repair(points: number): number {
    const p = this.port();
    if (!p || !p.station.repair) return 0;
    const price = this.prices().repair;
    const room = this.world.spec.hullMax - this.ship.hull;
    const done = Math.max(0, Math.min(points, room, Math.floor(Math.max(0, this.money) / price)));
    if (done <= 0) {
      this.signals.push('denied');
      return 0;
    }
    this.money -= Math.ceil(done * price);
    this.ship.hull += done;
    this.signals.push('refuel');
    return done;
  }

  /** Why upgrade `id` cannot be fitted here and now, or null when it can. */
  buyBlock(id: string): string | null {
    const p = this.port();
    if (!p || !p.station.shipyard) return 'No shipyard here';
    if (getItem(id).tier > p.station.tier) return 'Not stocked at this yard';
    const check = buyCheck(this.loadout, id, this.money);
    return check.ok ? null : check.reason;
  }

  /** Fit an upgrade at a shipyard. Returns why not, or null. */
  buyItem(id: string): string | null {
    const block = this.buyBlock(id);
    if (block) {
      this.signals.push('denied');
      return block;
    }
    this.money -= buy(this.loadout, id);
    this.refit();
    this.signals.push('buy');
    return null;
  }

  /** Sell a fitted upgrade: any port buys parts, shipyard or not. */
  sellItem(id: string): void {
    if (!this.port() || !canSell(this.loadout, id)) return;
    this.money += sell(this.loadout, id);
    this.refit();
    this.signals.push('sell');
  }

  buyBooster(): string | null {
    if (this.boosters >= BOOSTER_MAX) return 'No room for another booster.';
    const price = Math.round(BOOSTER_PRICE * (this.port()?.station.priceMul ?? 1));
    if (this.money < price) {
      this.signals.push('denied');
      return 'Not enough money.';
    }
    this.money -= price;
    this.boosters++;
    this.signals.push('buy');
    return null;
  }

  /** Light a launch booster: extra thrust on the main engine for a few seconds. */
  fireBooster(): void {
    if (this.boosters <= 0 || this.boostLeft > 0 || this.ended || this.fold) return;
    this.boosters--;
    this.boostLeft = BOOST_TIME;
    this.refit();
    this.signals.push('boost');
    this.messages.info(`Booster lit: ${BOOST_THRUST} m/s² more thrust for ${BOOST_TIME} s. Fire the engine.`);
  }

  // -------------------------------------------------------------------------
  // Tully's Towing

  /** The ship stands on a world its engine cannot get it away from, even on a full tank. */
  heldDown(): boolean {
    return this.ship.landed >= 0 && stranded(this.world.system.bodies[this.ship.landed]!, this.fittings.spec);
  }

  /** Held down, and no booster aboard to change that. */
  private grounded(): boolean {
    return this.boosters === 0 && this.boostLeft <= 0 && this.heldDown();
  }

  towFee(): number {
    const base = (TOW_BASE_FEE + TOW_FEE_STEP * this.tow.calls) * (1 + 0.35 * this.world.system.depth);
    return Math.round((base + (this.grounded() ? BOOSTER_PRICE * 2 : 0)) / 5) * 5;
  }

  /** Why the tanker cannot be called right now, or null when it can. */
  towBlock(): string | null {
    if (this.ended || this.fold) return 'Not now.';
    if (this.shakedown) return 'No need: the chute brings her down, and the tank is filled when she is back.';
    if (this.tow.phase !== 'none') return 'Tully is already on the way.';
    if (this.ship.fuel > TOW_CALL_BELOW * this.world.spec.fuelCap && !this.grounded()) return 'Tully only comes out for a nearly empty tank.';
    if (this.money - this.towFee() < -TOW_CREDIT) return 'Tully has stopped giving credit.';
    return null;
  }

  /** Call the tanker. It takes a while to arrive, and it is never cheap. */
  callTow(): void {
    const block = this.towBlock();
    if (block) {
      this.messages.info(block, TULLY);
      this.signals.push('denied');
      return;
    }
    const fee = this.towFee();
    this.money -= fee;
    this.tow.phase = 'inbound';
    this.tow.timer = TOW_DELAY;
    this.tow.calls++;
    this.signals.push('tow');
    this.messages.say(TULLY, `Tully's Towing! Tanker inbound, ${TOW_DELAY} seconds. That is ${fee} credits${this.money < 0 ? ', on your tab' : ''}.`);
    this.messages.info(`Tanker called for ${fee} credits.`);
  }

  private updateTow(gameDt: number): void {
    const tow = this.tow;
    if (tow.phase === 'none') return;
    const cap = this.world.spec.fuelCap;
    tow.timer -= gameDt;
    if (tow.phase === 'inbound') {
      if (tow.timer <= 0) {
        tow.phase = 'pumping';
        tow.timer = 2.5;
        tow.amount = Math.max(150, cap * TOW_FUEL_FRACTION);
        if (this.grounded()) {
          this.boosters++;
          this.messages.say(TULLY, 'You will need a kick to get off this rock. One booster, on the bill.');
        }
      }
      return;
    }
    this.ship.fuel = Math.min(cap, this.ship.fuel + (tow.amount * Math.min(gameDt, tow.timer + gameDt)) / 2.5);
    if (tow.timer <= 0) {
      tow.phase = 'none';
      this.signals.push('refuel');
      this.messages.say(TULLY, 'There you go. Fly careful. Or do not: I get paid either way.');
    }
  }

  // -------------------------------------------------------------------------
  // Autopilots

  /** Switch an autopilot on, or off if it is on. */
  toggleAutopilot(mode: 'land' | 'orbit'): void {
    const ap = this.autopilot;
    if (ap.mode === mode) {
      ap.disengage();
      this.messages.info('Autopilot off.');
      return;
    }
    const fitted = mode === 'land' ? this.fittings.autoland : this.fittings.orbiter;
    if (!fitted) {
      this.messages.info(mode === 'land' ? 'No autoland computer fitted. Shipyards sell one.' : 'No orbit computer fitted. Shipyards sell one.');
      this.signals.push('denied');
      return;
    }
    const refusal = ap.engage(mode, this.world);
    if (refusal) {
      this.messages.info(refusal, OPAL);
      this.signals.push('denied');
      return;
    }
    this.signals.push('auto');
    this.messages.info(mode === 'land' ? 'Autoland on. Touch any flight control to take over.' : 'Orbit computer on. Touch any flight control to take over.');
  }

  // -------------------------------------------------------------------------
  // Jumps

  /** The ship crossed the fold limit outward, faster than escape speed. */
  private onFold(bearing: number): void {
    const system = this.world.system;
    const gate = gateAt(system, bearing, this.target.kind === 'gate' ? this.target.route : -1);
    const route = system.routes[gate.route]!;
    const shear = gate.off * FOLD_SHEAR_PER_RAD;
    if (shear > 0) {
      this.ship.hull -= shear;
      this.hurt = 1;
      if (this.ship.hull <= 0) {
        this.end('shear', -1);
        return;
      }
      this.messages.warn(`Jumped ${Math.round(gate.off / DEG)}° off the gate: the fold tore ${Math.round(shear)} points off the hull.`);
    }
    this.fold = { t: 0, to: route.to, from: system.id, swapped: false };
    this.autopilot.disengage();
    this.tow.phase = 'none';
    this.ship.power = 0;
    this.ship.rcs = 0;
    this.signals.push('jump');
  }

  private updateFold(dt: number): void {
    const f = this.fold!;
    f.t += dt / FOLD_DURATION;
    if (!f.swapped && f.t >= 0.5) {
      f.swapped = true;
      this.enterSystem(f.to, f.from);
    }
    if (f.t >= 1) {
      this.fold = null;
      const system = this.world.system;
      const sum = this.galaxy.summary(system.id);
      const notable = sum.traits.filter((x) => !['home', 'comet', 'no shipyard'].includes(x));
      this.signals.push('arrive');
      this.messages.good(`Arrived: ${system.name} system, ${system.depth} ${system.depth === 1 ? 'jump' : 'jumps'} from home.${notable.length > 0 ? ` Charts say: ${notable.join(', ')}.` : ''}`);
      const lane = this.lane;
      if (lane) {
        const port = system.bodies[lane.port]!;
        const world = system.bodies[lane.world]!;
        const where = port === world ? `${port.station!.name} on ${world.name}` : `${port.station!.name} on ${port.name}, a moon of ${world.name}`;
        this.messages.info(`The lane leads to ${where}: we pass ${world.name} in ${Math.max(0, Math.round(lane.time - this.clock))} s.`, OPAL);
      }
    }
  }

  /** Replace the world by system `id`, with the ship arriving from system `from`. */
  private enterSystem(id: string, from: string): void {
    const system = this.galaxy.system(id);
    const back = system.routes.find((r) => r.to === from) ?? system.routes[0]!;
    const time = this.world.time;
    this.lane = placeArrival(system, back.bearing, this.ship, time, this.fittings.spec, this.fittings.tolerance);
    this.world = new World(system, this.ship, this.fittings.spec, time);
    this.world.random = this.chance;
    this.world.events.length = 0;
    this.refit();
    this.visited.add(id);
    this.stats.jumps++;
    this.stats.deepest = Math.max(this.stats.deepest, system.depth);
    this.board = null;
    this.updateMissions();
    this.follow(this.followed ?? this.mainMission);
    this.guidance.update(this.world, this.target, 0);
  }

  // -------------------------------------------------------------------------
  // The end

  private end(cause: DeathCause | 'shear' | 'abandoned', body: number): void {
    if (this.ended) return;
    const system = this.world.system;
    const name = body >= 0 ? system.bodies[body]!.name : system.name;
    const texts: Record<string, string> = {
      crash: `ESCAPE-V came down too hard on ${name}.`,
      star: `ESCAPE-V fell into ${name}.`,
      hole: `ESCAPE-V crossed the horizon of ${name}. No log survives.`,
      crushed: `ESCAPE-V sank into ${name} and was crushed.`,
      heat: 'The hull burned through in the light of the star.',
      entry: `ESCAPE-V burned up in the air of ${name}.`,
      radiation: 'Radiation finished what was left of the hull.',
      debris: 'A piece of debris went through the hull.',
      shear: 'The hull tore apart in the fold, far off the gate.',
      abandoned: `ESCAPE-V was abandoned in the ${system.name} system.`,
    };
    this.ship.hull = 0;
    this.ship.power = 0;
    this.ended = { title: cause === 'abandoned' ? 'Run abandoned' : 'ESCAPE-V is lost', text: texts[cause] ?? 'ESCAPE-V is lost.' };
    this.wreckAge = 0;
    this.alert = null;
    this.autopilot.disengage();
    this.signals.push('destroyed');
  }

  /** Give the ship up: ends the run. */
  abandonRun(): void {
    this.end('abandoned', -1);
  }

  // -------------------------------------------------------------------------
  // Windows (see windows.ts)

  /** Seconds until the launch window to the targeted moon of the planet the ship stands on, or null. */
  launchWindow(): number | null {
    return launchWindow(this.world, this.target);
  }

  /** Seconds until the transfer window to a target at another planet (negative: just passed, still open), or null. */
  transferWindow(): number | null {
    return transferWindow(this.world, this.target);
  }
}
