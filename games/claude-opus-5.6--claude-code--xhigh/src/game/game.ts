/**
 * The game itself: one run from the first pad to the last landing. It owns the
 * flight, the guidance, the missions, and the money, and knows nothing about
 * the screen. The user interface reads from it and calls its methods.
 */
import { TAU, clamp, damp, lerp, motion, wrapAngle, type Motion } from '../core/math.ts';
import { duration, money, speed as speedText } from '../core/format.ts';
import { Rng, hashSeed } from '../core/rng.ts';
import { Autopilot } from '../guidance/autopilot.ts';
import { Navigator, type Intent } from '../guidance/navigator.ts';
import { bodyPlace, type Place } from '../guidance/place.ts';
import { Flight, type DamageCause, type FlightEvent } from '../sim/flight.ts';
import { createShip, type Command } from '../sim/ship.ts';
import { TICK, WARP_FACTOR } from '../sim/tuning.ts';
import type { Station, StarSystem } from '../universe/types.ts';
import { Universe } from '../universe/universe.ts';
import { whaleAt } from '../universe/whale.ts';
import { findAlerts, type Alert } from './alerts.ts';
import {
  FREE_RATION, dronePrice, fuelPrice, modulePrice, nextLevel, portStock, repairPrice, sellPrice, slotPrice,
} from './economy.ts';
import { Messages } from './messages.ts';
import { MissionDesk, currentStep, stepIntent, stepPlace, visitIntent, wayTo, type Mission } from './missions.ts';
import { buildLoadout, moduleDef, type Loadout, type ModuleId } from './modules.ts';
import { WHALE_STAMP, makeWreck, newRun, pleasantStart, type Records, type Run, type SaveGame, type Settings } from './run.ts';
import { SlingshotWatch } from './slingshot.ts';
import { ARRIVALS, DRONE_COMING, DRONE_DONE, FINALE, HINT_EMPTY_TANK, LANDING_REMARKS, LETTERS, REGISTERED, WHALE_SEEN, opening } from './story.ts';
import { Tanker } from './tanker.ts';

/** Keys and buttons that are held down right now. */
export interface PilotInput {
  left: boolean;
  right: boolean;
  prograde: boolean;
  retrograde: boolean;
  engine: boolean;
  warp: boolean;
}

export type Selection = { kind: 'mission'; id: string } | { kind: 'body'; bodyId: string } | { kind: 'system'; systemId: string };

/** A result that stays on the screen for a few seconds. */
export interface Notice {
  id: number;
  tone: 'good' | 'plain' | 'bad';
  title: string;
  lines: { label: string; value?: string }[];
  total?: string;
  ttl: number;
}

export type GameSignal =
  | { type: 'touchdown'; speed: number; damage: number }
  | { type: 'liftoff' } | { type: 'bounce'; damage: number } | { type: 'rock'; damage: number } | { type: 'flare'; damage: number }
  | { type: 'destroyed' } | { type: 'paid' } | { type: 'step' } | { type: 'target' } | { type: 'assist' } | { type: 'grab' }
  | { type: 'buy' } | { type: 'deny' } | { type: 'accept' } | { type: 'arrive' };

export interface EndReport {
  courier: number;
  cause: DamageCause | 'hole' | 'scuttled';
  where: string;
  score: number;
  best: number;
  isBest: boolean;
}

/** The ship as it is drawn: between two ticks, so motion is smooth at any frame rate. */
export interface ViewState {
  t: number;
  ship: Motion & { angle: number };
}

export class Game {
  readonly universe: Universe;
  readonly run: Run;
  readonly flight: Flight;
  readonly nav: Navigator;
  readonly desk: MissionDesk;
  readonly messages = new Messages();
  readonly signals: GameSignal[] = [];
  readonly notices: Notice[] = [];
  readonly alerts: Alert[] = [];
  readonly records: Records;
  readonly settings: Settings;
  readonly view: ViewState = { t: 0, ship: { ...motion(), angle: 0 } };
  loadout: Loadout;
  selection: Selection;
  /** Where to fly now, and what to do there. */
  target: Place | null = null;
  intent: Intent = { kind: 'land' };
  /** The place that the selection is about, even in another system. */
  destination: Place | null = null;
  warp = 1;
  autopilotOn = false;
  /** The tanker drone, while one is on its way. */
  tanker: Tanker | null = null;
  /** Seconds since the ship was lost, or -1. */
  sinceLoss = -1;
  end: EndReport | null = null;
  /** Called after each landing with the state to store. */
  onSave: (save: SaveGame) => void = () => {};
  /** Called once when the run is over. */
  onEnd: (records: Records) => void = () => {};

  private pilot: Autopilot;
  private command: Command = { turn: 0, aim: null, throttle: 0 };
  private backlog = 0;
  private before = { ...motion(), angle: 0 };
  private lastOrbitAngle: number | null = null;
  private grabHold = 0;
  private slingshots = new SlingshotWatch();
  private noticeId = 0;
  private emptyWarned = false;
  /** The legs cut the engine at touchdown. It fires again after the key is released. */
  private engineLocked = false;
  private wreckOffered = false;

  constructor(records: Records, settings: Settings, save: SaveGame | null, seed: number) {
    this.records = records;
    this.settings = settings;
    this.messages.storyOn = settings.story;
    this.run = save ? save.run : newRun(seed, records.runs + 1);
    this.universe = new Universe(this.run.seed);
    this.desk = new MissionDesk(this.universe);
    this.loadout = buildLoadout(this.run.modules);

    const home = this.universe.system(0, 0);
    const start = home.planets[1]!;
    const body = save ? this.universe.body(save.berth.bodyId) : start;
    const system = this.universe.systemById(body.id.split('/')[0]!);
    const time = save ? save.run.time : pleasantStart(start);
    this.flight = new Flight(this.universe, createShip(this.loadout), this.loadout, time);
    this.flight.placeOn(system, body, save ? save.berth.longitude : start.station!.longitude);
    if (save) {
      this.flight.ship.fuel = save.berth.fuel;
      this.flight.ship.hull = save.berth.hull;
    }
    this.nav = new Navigator(this.flight);
    this.pilot = new Autopilot(this.flight, this.nav);

    if (!save) {
      this.run.startedAt = time;
      this.run.visitedSystems.push(home.id);
      this.run.stamps.push(start.id);
      this.run.visits[start.id] = 1;
      this.assignMain();
      this.messages.say(opening(this.run.courier));
    }
    this.selection = { kind: 'mission', id: this.run.missions[0]!.id };
    this.flight.sheltered = this.station !== null;
    this.board(system);
    this.resolveTarget();
    this.nav.update(this.target, this.intent);
    this.remember();
    this.interpolate();
  }

  // --- Shortcuts -------------------------------------------------------------

  get ship() {
    return this.flight.ship;
  }

  get system(): StarSystem {
    return this.flight.system;
  }

  /** The station at the ship's feet, if it stands at one. */
  get station(): Station | null {
    return this.flight.ship.landed?.body.station ?? null;
  }

  get mainMission(): Mission {
    return this.run.missions[0]!;
  }

  get activeMission(): Mission | null {
    const { selection } = this;
    return selection.kind === 'mission' ? this.run.missions.find((m) => m.id === selection.id) ?? null : null;
  }

  get canAutopilot(): boolean {
    return this.loadout.autoCourse || this.loadout.autoLand;
  }

  get moduleCount(): number {
    return Object.values(this.run.modules).filter((l) => (l ?? 0) > 0).length;
  }

  // --- The frame -------------------------------------------------------------

  /** Advances the game by `dt` seconds of the player's time. */
  update(dt: number, input: PilotInput): void {
    this.messages.update(dt);
    for (const n of this.notices) n.ttl -= dt;
    while (this.notices[0] && this.notices[0].ttl <= 0) this.notices.shift();

    const { flight } = this;
    this.updateWarp(dt, input);
    this.readControls(input);
    this.backlog += dt * this.warp;
    const burn = flight.stats.thrust * flight.ship.power * dt;

    const holding = this.command.aim !== null && !this.autopilotOn;
    while (this.backlog >= TICK) {
      this.backlog -= TICK;
      this.remember();
      if (holding) this.command.aim = this.nav.holdAngle(input.retrograde);
      flight.tick(this.command, this.warp);
      for (const event of flight.events) this.handle(event);
      flight.events.length = 0;
      if (!flight.destroyed) this.advanceStep(TICK);
    }
    if (flight.destroyed) {
      this.sinceLoss += dt;
      this.interpolate();
      return;
    }
    this.checkSystem();
    this.checkSlingshot(burn);
    this.checkWhale();
    this.updateTanker(dt * this.warp);
    this.resolveTarget();
    this.nav.update(this.target, this.intent, this.loadout.antenna ? 1.6 : 1);
    findAlerts(flight, this.nav, this.loadout, this.intent.kind === 'dive', this.alerts);
    this.checkTank();
    this.interpolate();
  }

  private readControls(input: PilotInput): void {
    const { command } = this;
    const manual = input.left || input.right || input.prograde || input.retrograde || input.engine;
    if (this.autopilotOn && manual) this.setAutopilot(false);
    if (this.autopilotOn) {
      const skills = { course: this.loadout.autoCourse, landing: this.loadout.autoLand };
      if (this.pilot.steer(skills, command)) return;
      this.setAutopilot(false);
      this.notify('plain', 'Autopilot off', [{ label: 'You have the controls.' }], 3);
    }
    command.turn = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const hold = (input.prograde || input.retrograde) && command.turn === 0;
    command.aim = hold ? this.nav.holdAngle(input.retrograde) : null;
    if (!input.engine) this.engineLocked = false;
    command.throttle = input.engine && !this.engineLocked ? 1 : 0;
  }

  /**
   * Time runs faster only while the key is held. It eases back on its own when
   * the engine needs its full strength against gravity, before the braking
   * point, and before an impact.
   */
  private updateWarp(dt: number, input: PilotInput): void {
    const { nav, flight } = this;
    let wanted = input.warp && !flight.destroyed ? WARP_FACTOR : 1;
    if (wanted > 1) {
      const { ship, stats, t } = flight;
      const firing = input.engine || (this.autopilotOn && this.command.throttle > 0) || ship.power > 0;
      if (firing) wanted = ship.landed ? 1 : clamp(stats.thrust / (2 * Math.max(nav.localGravity, 0.1)), 1, wanted);
      if (nav.impact) {
        wanted = Math.min(wanted, clamp((nav.impact.t - t) / 3, 1, WARP_FACTOR));
        if (nav.brake && nav.impact.body.solid) wanted = Math.min(wanted, clamp(1 + (nav.brake.t - t - 1.5) / 1.2, 1, WARP_FACTOR));
      }
      if (nav.threat) wanted = Math.min(wanted, clamp((nav.threat.t - t) / 3, 1, WARP_FACTOR));
      if (this.autopilotOn && nav.phase !== 'coast' && nav.phase !== 'ride' && nav.phase !== 'approach' && nav.phase !== 'orbit' && !ship.landed) wanted = 1;
    }
    this.warp = wanted < this.warp ? Math.max(wanted, damp(this.warp, wanted * 0.9, 14, dt)) : damp(this.warp, wanted, 5, dt);
    if (Math.abs(this.warp - wanted) < 0.03) this.warp = wanted;
  }

  private remember(): void {
    const { ship } = this.flight;
    this.before.x = ship.x;
    this.before.y = ship.y;
    this.before.angle = ship.angle;
  }

  private interpolate(): void {
    const { ship, t } = this.flight;
    const f = clamp(this.backlog / TICK, 0, 1);
    this.view.t = t - TICK * (1 - f);
    this.view.ship.x = lerp(this.before.x, ship.x, f);
    this.view.ship.y = lerp(this.before.y, ship.y, f);
    this.view.ship.vx = ship.vx;
    this.view.ship.vy = ship.vy;
    this.view.ship.angle = this.before.angle + wrapAngle(ship.angle - this.before.angle) * f;
  }

  // --- Events of the flight ---------------------------------------------------

  private handle(event: FlightEvent): void {
    switch (event.type) {
      case 'liftoff':
        this.flight.sheltered = false;
        this.slingshots.reset();
        this.signals.push({ type: 'liftoff' });
        break;
      case 'touchdown':
        this.landed(event);
        break;
      case 'bounce':
        this.signals.push({ type: 'bounce', damage: event.damage });
        this.remark('bounce');
        break;
      case 'rock':
        this.signals.push({ type: 'rock', damage: event.damage });
        this.notify('bad', 'Debris hit', [{ label: 'Hull', value: `−${Math.ceil(event.damage)}` }], 3);
        break;
      case 'flare':
        this.signals.push({ type: 'flare', damage: event.damage });
        if (event.shelter) this.notify('good', 'Flare passed', [{ label: `Sheltered by ${event.shelter.name}` }], 4);
        else this.notify('bad', 'Flare hit', [{ label: 'Hull', value: `−${Math.ceil(event.damage)}` }], 4);
        break;
      case 'destroyed': {
        const surface = event.body?.surface;
        const cause = event.cause === 'crushed' ? (surface === 'void' ? 'hole' : surface === 'gas' ? 'crushed' : 'heat') : event.cause;
        this.finish(cause, event.body?.name ?? this.system.name);
        break;
      }
    }
  }

  private landed(event: Extract<FlightEvent, { type: 'touchdown' }>): void {
    const { run, flight } = this;
    const { body } = event;
    this.slingshots.reset();
    this.engineLocked = true;
    this.command.throttle = 0;
    this.setAutopilot(false);
    run.tally.landings++;
    run.tally.softest = Math.min(run.tally.softest, event.speed);
    flight.sheltered = body.station !== null;
    this.signals.push({ type: 'touchdown', speed: event.speed, damage: event.damage });
    this.tanker = null;
    if (!run.stamps.includes(body.id)) run.stamps.push(body.id);
    run.visits[body.id] = (run.visits[body.id] ?? 0) + 1;

    for (const mission of [...run.missions]) {
      const step = currentStep(mission);
      if (step.kind === 'land' && step.bodyId === body.id) this.completeStep(mission, event);
    }
    const { selection } = this;
    if (selection.kind === 'body' && selection.bodyId === body.id) this.selectMission(this.mainMission.id);

    if (event.damage > 0) this.remark('rough');
    else if (event.padDistance < 12) this.remark('bullseye');
    else if (event.speed < 2.5) this.remark('soft');
    if (body.station && this.ship.fuel < FREE_RATION) {
      this.ship.fuel = FREE_RATION;
      this.notify('plain', 'Postal ration', [{ label: `${body.station.name} fills the tank to ${FREE_RATION}, free of charge.` }], 6);
    }
    this.save();
  }

  private remark(kind: keyof typeof LANDING_REMARKS): void {
    const rng = new Rng(hashSeed(this.run.seed, this.run.tally.landings, 6));
    if (kind !== 'bounce' && !rng.chance(0.45)) return;
    this.messages.say({ voice: 'vee', text: rng.pick(LANDING_REMARKS[kind]) });
  }

  save(): void {
    const { landed, fuel, hull } = this.ship;
    if (!landed || this.flight.destroyed) return;
    this.run.time = this.flight.t;
    this.onSave({ version: 1, run: this.run, berth: { bodyId: landed.body.id, longitude: landed.longitude, fuel, hull } });
  }

  // --- Missions ----------------------------------------------------------------

  private assignMain(): void {
    const { run } = this;
    const standing = this.ship?.landed?.body ?? null;
    const mission = this.desk.main(run.mainIndex, this.flight.system, standing);
    run.mainIndex++;
    if (mission.express) mission.express.startedAt = this.flight.t;
    if (run.missions[0]?.main) run.missions[0] = mission;
    else run.missions.unshift(mission);
    const text = mission.kind === 'registered' ? REGISTERED[mission.letter!]!.send : mission.kind === 'finale' ? FINALE.send : null;
    if (text) this.messages.say({ voice: 'odile', text });
    else if (run.mainIndex > 1) this.messages.say({ voice: 'odile', text: `Next: ${mission.title.toLowerCase()}. ${mission.brief}` });
  }

  /** Board of a system. Filled when the ship first gets there. */
  board(system: StarSystem): Mission[] {
    const { boards } = this.run;
    let board = boards[system.id];
    if (!board) {
      board = { round: 0, offers: this.desk.offers(system, 0, this.ship?.landed?.body ?? null) };
      boards[system.id] = board;
    }
    return board.offers;
  }

  /** Every job the player can take now. */
  get offers(): Mission[] {
    const list = [...this.board(this.system)];
    if (this.loadout.antenna) {
      for (const lane of this.system.lanes) {
        const other = lane.a === this.system.id ? lane.b : lane.a;
        list.push(...this.board(this.universe.systemById(other)).slice(0, 2));
      }
    }
    return list;
  }

  get freeContracts(): number {
    return this.loadout.contracts - (this.run.missions.length - 1);
  }

  accept(id: string): boolean {
    const mission = this.offers.find((m) => m.id === id);
    if (!mission || this.freeContracts <= 0) {
      this.signals.push({ type: 'deny' });
      return false;
    }
    for (const board of Object.values(this.run.boards)) {
      const k = board.offers.findIndex((m) => m.id === id);
      if (k < 0) continue;
      board.offers.splice(k, 1);
      if (board.offers.length < 2) {
        board.round++;
        const system = this.universe.systemById(id.split(':')[0]!);
        board.offers.push(...this.desk.offers(system, board.round, this.ship.landed?.body ?? null).slice(0, 3));
      }
    }
    if (mission.express) mission.express.startedAt = this.flight.t;
    this.run.missions.push(mission);
    this.signals.push({ type: 'accept' });
    this.save();
    return true;
  }

  /** Gives a side contract back. */
  drop(id: string): void {
    const k = this.run.missions.findIndex((m) => m.id === id && !m.main);
    if (k < 0) return;
    this.run.missions.splice(k, 1);
    if (this.selection.kind === 'mission' && this.selection.id === id) this.selectMission(this.mainMission.id);
    this.save();
  }

  /** Progress of steps that need time instead of a landing. */
  private advanceStep(dt: number): void {
    const { flight, ship } = this;
    if (ship.landed) {
      this.lastOrbitAngle = null;
      return;
    }
    for (const mission of this.run.missions) {
      const step = currentStep(mission);
      if (step.kind === 'land') continue;
      if (step.kind === 'grab') {
        if (mission === this.activeMission && step.craft.systemId === flight.system.id) this.tryGrab(mission, dt);
        continue;
      }
      const body = this.universe.body(step.bodyId);
      if (!flight.system.bodies.includes(body)) continue;
      const dx = ship.x - flight.eph.x[body.index]!;
      const dy = ship.y - flight.eph.y[body.index]!;
      const d = Math.hypot(dx, dy);
      const inside = d >= step.low && d <= step.high;
      if (step.kind === 'dive') {
        if (inside) mission.progress += dt / step.seconds;
      } else {
        const angle = Math.atan2(dy, dx);
        if (inside && this.lastOrbitAngle !== null) mission.progress += Math.abs(wrapAngle(angle - this.lastOrbitAngle)) / TAU;
        if (mission === this.activeMission || inside) this.lastOrbitAngle = inside ? angle : null;
      }
      if (mission.progress >= 1) {
        this.lastOrbitAngle = null;
        this.completeStep(mission, null);
        return;
      }
    }
  }

  private tryGrab(mission: Mission, dt: number): void {
    const { flight, loadout } = this;
    const place = stepPlace(this.universe, currentStep(mission));
    const p = place.motion(flight.t, motion());
    const d = Math.hypot(p.x - this.ship.x, p.y - this.ship.y);
    const v = Math.hypot(p.vx - this.ship.vx, p.vy - this.ship.vy);
    this.grabHold = d < loadout.hookRange && v < loadout.hookSpeed ? this.grabHold + dt : 0;
    mission.progress = clamp(this.grabHold / 0.7, 0, 0.99);
    if (this.grabHold < 0.7) return;
    this.grabHold = 0;
    this.signals.push({ type: 'grab' });
    if (mission.kind === 'finale') this.messages.say({ voice: 'letter', as: 'ILSE VANE', text: FINALE.grab });
    this.completeStep(mission, null);
  }

  private completeStep(mission: Mission, touchdown: Extract<FlightEvent, { type: 'touchdown' }> | null): void {
    const step = currentStep(mission);
    if (mission.fragile && touchdown && touchdown.speed > mission.fragile.limit) mission.fragile.broken = true;
    mission.at++;
    mission.progress = 0;
    if (mission.at < mission.steps.length) {
      this.signals.push({ type: 'step' });
      this.notify('good', 'Step done', [{ label: currentStep(mission).label }], 5);
      return;
    }
    this.pay(mission, step.kind === 'land' ? touchdown : null, step.kind === 'land' ? step.longitude : undefined);
  }

  private pay(mission: Mission, touchdown: Extract<FlightEvent, { type: 'touchdown' }> | null, mark: number | undefined): void {
    const { run } = this;
    const lines: Notice['lines'] = [{ label: mission.title, value: money(mission.pay) }];
    let total = mission.pay;
    const add = (label: string, amount: number): void => {
      const value = Math.round(amount / 5) * 5;
      if (value === 0) return;
      total += value;
      lines.push({ label, value: `${value > 0 ? '+' : ''}${money(value)}` });
    };
    if (mission.fragile?.broken) add('It rattles now', -mission.pay * 0.5);
    if (mission.express?.startedAt != null) {
      const used = this.flight.t - mission.express.startedAt;
      const share = clamp(1 - (used - mission.express.limit * 0.5) / (mission.express.limit * 0.5), 0, 1);
      add(`Express, ${duration(used)}`, mission.express.bonus * share);
    }
    if (touchdown) {
      const distance = mark === undefined ? touchdown.padDistance
        : Math.abs(wrapAngle(this.ship.landed!.longitude - mark)) * touchdown.body.radius;
      if (distance < 14) add('Bullseye', mission.pay * 0.3);
      else if (distance < 45) add('Close to the mark', mission.pay * 0.15);
      if (touchdown.speed < 3) add('Soft touchdown', mission.pay * 0.1);
    }
    add('Slingshot', mission.flair);
    run.money += total;
    run.score += total;
    run.tally.missions++;
    if (mission.gift) this.receiveGift(mission.gift, lines);
    if (mission.kind === 'recorder') run.recorderFound = true;
    this.notify('good', 'Delivered', lines, 9, `+${money(total)}`);
    this.signals.push({ type: 'paid' });

    const k = run.missions.indexOf(mission);
    const wasTarget = this.activeMission === mission;
    if (mission.main) {
      this.tellStory(mission);
      this.assignMain();
    } else {
      run.missions.splice(k, 1);
      this.maybeReadLetter(mission);
    }
    if (wasTarget) this.selectMission(run.missions[0]!.id);
  }

  private receiveGift(gift: { module: ModuleId; level: number }, lines: Notice['lines']): void {
    const { run } = this;
    const def = moduleDef(gift.module);
    const owned = run.modules[gift.module] ?? 0;
    if (owned >= gift.level || (owned === 0 && this.moduleCount >= run.slots)) {
      const value = sellPrice(gift.module, gift.level);
      run.money += value;
      lines.push({ label: `${def.name}, sold for parts`, value: money(value) });
      return;
    }
    run.modules[gift.module] = gift.level;
    this.refit();
    lines.push({ label: `Installed: ${def.name} ${'I'.repeat(gift.level)}` });
  }

  private tellStory(mission: Mission): void {
    if (mission.letter !== undefined) this.messages.say({ voice: 'letter', as: 'REGISTERED LETTER', text: REGISTERED[mission.letter]!.body });
    else if (mission.kind === 'finale') this.messages.say(FINALE.done);
    else this.maybeReadLetter(mission);
  }

  private maybeReadLetter(mission: Mission): void {
    if (!['delivery', 'express', 'fragile', 'site'].includes(mission.kind)) return;
    const order = (hashSeed(this.run.seed, 12) + this.run.lettersRead * 7) % LETTERS.length;
    this.run.lettersRead++;
    this.messages.say({ voice: 'letter', text: LETTERS[order]! });
  }

  // --- Target ------------------------------------------------------------------

  selectMission(id: string): void {
    this.selection = { kind: 'mission', id };
    this.resolveTarget();
    this.signals.push({ type: 'target' });
  }

  select(selection: Selection): void {
    this.selection = selection;
    this.resolveTarget();
    this.signals.push({ type: 'target' });
  }

  /** Steps through the accepted missions. */
  nextMission(): void {
    const { missions } = this.run;
    const { selection } = this;
    const k = selection.kind === 'mission' ? missions.findIndex((m) => m.id === selection.id) : -1;
    this.selectMission(missions[(k + 1) % missions.length]!.id);
  }

  private resolveTarget(): void {
    const { universe, selection, system } = this;
    if (selection.kind === 'mission') {
      const mission = this.activeMission ?? this.mainMission;
      const step = currentStep(mission);
      this.destination = stepPlace(universe, step);
      this.intent = stepIntent(step);
    } else if (selection.kind === 'body') {
      const body = universe.body(selection.bodyId);
      this.destination = bodyPlace(universe.systemById(selection.bodyId.split('/')[0]!), body);
      this.intent = visitIntent(body);
      const { orbit } = this.nav ?? {};
      const there = orbit && !body.solid && this.flight.leader === body && this.intent.kind === 'orbit' && orbit.distance < this.intent.high;
      if (there) return this.selectMission(this.mainMission.id);
    } else {
      const other = universe.systemById(selection.systemId);
      if (other === system) return this.selectMission(this.mainMission.id);
      this.destination = bodyPlace(other, other.stars[0]!);
      this.intent = { kind: 'pass' };
    }
    const next = wayTo(universe, this.systemAhead, this.destination);
    if (next !== this.destination) this.intent = { kind: 'pass' };
    if (this.target?.id !== next.id) this.target = next;
  }

  /** The system that the next target lies in. Riding a current, that is the one at its far end. */
  private get systemAhead(): StarSystem {
    const { system, ship, lane } = this.flight;
    if (!lane) return system;
    const away = (ship.vx * lane.ux + ship.vy * lane.uy) * (lane.a === system.id ? 1 : -1);
    const side = this.target?.system === system ? 1 : -1;
    // Turning around in the current needs a clear decision before the target changes.
    return away > 200 * side && lane.a !== lane.b && this.nav.phase === 'ride' ? this.universe.systemById(lane.a === system.id ? lane.b : lane.a) : system;
  }

  get targetName(): string {
    const { target } = this;
    if (!target) return '';
    const step = this.activeMission ? currentStep(this.activeMission) : null;
    const station = target.body?.station;
    if (step?.kind === 'land' && target === this.destination && station && step.longitude === undefined) return `${station.name}, ${target.name}`;
    return target.name;
  }

  // --- Discoveries and the tanker --------------------------------------------

  private checkSystem(): void {
    const { system, run } = this;
    const inside = Math.hypot(this.ship.x - system.x, this.ship.y - system.y) < system.edge * 1.05;
    if (!inside) return;
    if (!run.visitedSystems.includes(system.id)) {
      run.visitedSystems.push(system.id);
      run.tally.farthest = Math.max(run.tally.farthest, system.ring);
      this.signals.push({ type: 'arrive' });
      this.notify('plain', system.name, [{ label: `${system.planets.length} worlds, ${system.ring} jump${system.ring === 1 ? '' : 's'} from home` }], 6);
      const line = ARRIVALS[system.archetype];
      if (line) this.messages.say({ voice: 'vee', text: line });
    }
    this.offerWreck(system);
  }

  /** The wreck of the last courier waits on the way that the letters lead. */
  private offerWreck(system: StarSystem): void {
    const { wreck } = this.records;
    const { run } = this;
    if (this.wreckOffered || run.recorderFound || !wreck || wreck.courier >= run.courier) return;
    const [i, j] = this.desk.pathSector(Math.min(wreck.ring, 5));
    if (system.i !== i || system.j !== j) return;
    this.wreckOffered = true;
    const board = this.board(system);
    const mission = this.desk.recorder(system, wreck.courier, wreck.gift);
    if (board.some((m) => m.id === mission.id) || run.missions.some((m) => m.id === mission.id)) return;
    board.unshift(mission);
    this.messages.say({ voice: 'vee', text: `I am receiving a flight recorder. Courier No. ${wreck.courier}. It is in the job list, if you want to stop.` });
  }

  private checkSlingshot(burn: number): void {
    const found = this.slingshots.update(this.flight, this.nav.altitude, burn);
    if (!found) return;
    const bonus = Math.round((found.gain * 0.9 * (1 + 0.55 * this.system.ring)) / 5) * 5;
    (this.activeMission ?? this.mainMission).flair += bonus;
    this.run.tally.assists++;
    this.signals.push({ type: 'assist' });
    this.notify('good', 'Slingshot', [
      { label: `${found.body.name} gave you`, value: `+${speedText(found.gain)}` }, { label: 'Bonus on delivery', value: money(bonus) },
    ], 6);
  }

  /** Meeting a whale is worth nothing at all, except everything. */
  private checkWhale(): void {
    const { lane, ship, t } = this.flight;
    if (!lane?.whale || this.run.sawWhale) return;
    const whale = whaleAt(lane, t);
    if (Math.hypot(whale.x - ship.x, whale.y - ship.y) > 1500) return;
    this.run.sawWhale = true;
    this.run.stamps.push(WHALE_STAMP);
    this.messages.say(WHALE_SEEN);
    this.signals.push({ type: 'assist' });
    this.notify('good', 'New stamp', [{ label: 'Balaena stellaris, the whale of the currents' }], 6);
  }

  /** The tanker comes when the tank is nearly empty, or when the plan needs more than is left. */
  get droneAvailable(): boolean {
    const { fuel } = this.ship;
    return !this.tanker && !this.station && !this.flight.destroyed && (fuel < this.loadout.tank * 0.15 || this.nav.fuelShort);
  }

  get dronePrice(): number {
    return dronePrice(this.system.ring);
  }

  callDrone(): void {
    if (!this.droneAvailable) return;
    this.run.money -= this.dronePrice;
    const { system, ship } = this;
    const away = ship.landed ? ship.angle + 0.5 : Math.atan2(system.y - ship.y, system.x - ship.x) + 0.4;
    this.tanker = new Tanker(away);
    this.messages.say({ voice: 'vee', text: DRONE_COMING }, true);
  }

  private updateTanker(dt: number): void {
    const { tanker, ship } = this;
    if (!tanker) return;
    const pumped = tanker.pumping;
    ship.fuel = Math.min(this.loadout.tank, ship.fuel + tanker.update(dt));
    if (pumped && !tanker.pumping) this.messages.say({ voice: 'vee', text: DRONE_DONE }, true);
    if (tanker.gone) this.tanker = null;
  }

  private checkTank(): void {
    if (this.ship.fuel > 1) this.emptyWarned = false;
    else if (!this.emptyWarned && !this.tanker && !this.station) {
      this.emptyWarned = true;
      this.messages.say({ voice: 'vee', text: HINT_EMPTY_TANK }, true);
    }
  }

  notify(tone: Notice['tone'], title: string, lines: Notice['lines'], ttl: number, total?: string): void {
    this.notices.push({ id: ++this.noticeId, tone, title, lines, ttl, ...(total ? { total } : {}) });
    if (this.notices.length > 3) this.notices.shift();
  }

  // --- Ship systems -----------------------------------------------------------------

  toggleStabilizer(): void {
    this.ship.stabilizer = !this.ship.stabilizer;
  }

  setAutopilot(on: boolean): void {
    this.autopilotOn = on && this.canAutopilot && !this.flight.destroyed;
  }

  private refit(): void {
    this.loadout = buildLoadout(this.run.modules);
    this.flight.stats = this.loadout;
    this.ship.fuel = Math.min(this.ship.fuel, this.loadout.tank);
    this.ship.hull = Math.min(this.ship.hull, this.loadout.hull);
  }

  // --- Station ------------------------------------------------------------------------

  get stationStock(): ModuleId[] {
    return this.station ? portStock(this.system, this.station) : [];
  }

  /** Units of fuel that the player can buy now. */
  buyFuel(units: number): void {
    const price = fuelPrice(this.system.ring);
    const amount = Math.min(units, this.loadout.tank - this.ship.fuel, Math.max(0, this.run.money) / price);
    if (amount <= 0) return this.deny();
    this.ship.fuel += amount;
    this.spend(amount * price);
  }

  /** Outposts only sell fuel. */
  get canRepair(): boolean {
    return !!this.station && this.station.tier !== 'outpost';
  }

  repair(points: number): void {
    if (!this.canRepair) return this.deny();
    const price = repairPrice(this.system.ring);
    const amount = Math.min(points, this.loadout.hull - this.ship.hull, Math.max(0, this.run.money) / price);
    if (amount <= 0) return this.deny();
    this.ship.hull += amount;
    this.spend(amount * price);
  }

  buyModule(id: ModuleId): void {
    const { run } = this;
    const level = nextLevel(id, run.modules, this.system.ring);
    const needsSlot = !run.modules[id];
    if (!level || !this.stationStock.includes(id) || (needsSlot && this.moduleCount >= run.slots) || run.money < modulePrice(id, level)) return this.deny();
    const before = this.loadout;
    run.modules[id] = level;
    this.refit();
    // New tanks and plates come filled and whole.
    this.ship.fuel += Math.max(0, this.loadout.tank - before.tank);
    this.ship.hull += Math.max(0, this.loadout.hull - before.hull);
    this.spend(modulePrice(id, level));
  }

  sellModule(id: ModuleId): void {
    const level = this.run.modules[id] ?? 0;
    if (!level || !this.station) return this.deny();
    delete this.run.modules[id];
    this.refit();
    this.spend(-sellPrice(id, level));
  }

  buySlot(): void {
    const price = slotPrice(this.run.slots);
    if (this.run.money < price || this.station?.tier !== 'port') return this.deny();
    this.run.slots++;
    this.spend(price);
  }

  private spend(amount: number): void {
    this.run.money = Math.round((this.run.money - amount) * 100) / 100;
    this.signals.push({ type: 'buy' });
    this.save();
  }

  private deny(): void {
    this.signals.push({ type: 'deny' });
  }

  // --- The end ---------------------------------------------------------------------------

  /** Gives the run up. */
  scuttle(): void {
    if (this.flight.destroyed) return;
    this.flight.destroy('landing', this.ship.landed?.body ?? null, 0);
    this.flight.events.length = 0;
    this.finish('scuttled', this.flight.leader.name);
    this.sinceLoss = 2;
  }

  private finish(cause: EndReport['cause'], where: string): void {
    const { run, records } = this;
    this.sinceLoss = 0;
    this.autopilotOn = false;
    this.warp = 1;
    this.alerts.length = 0;
    this.messages.skipAll();
    this.signals.push({ type: 'destroyed' });
    const isBest = run.score > records.bestScore;
    records.runs = Math.max(records.runs, run.courier);
    if (isBest) {
      records.bestScore = run.score;
      records.bestCourier = run.courier;
    }
    records.wreck = makeWreck(run, this.system.ring);
    this.end = { courier: run.courier, cause, where, score: run.score, best: records.bestScore, isBest };
    this.onEnd(records);
  }
}
