/**
 * The run: money, missions, sectors, the ship, and the fixed-step clock.
 *
 * The renderer and the menus read from this object. They change the run only through the
 * methods below (advance, acceptOffer, buyFuel, jumpThrough, ...).
 */

import { SIM, SHIP, ECONOMY, STORAGE_KEY } from '../core/config.js';
import { hashSeed, RNG } from '../core/rng.js';
import { generateSystem } from '../sim/universe.js';
import { Flight } from '../sim/flight.js';
import { createShip } from '../sim/ship.js';
import { Predictor } from '../sim/predictor.js';
import { Integrator } from '../sim/physics.js';
import { KIND } from '../sim/system.js';
import { baseLevels, deriveStats, FAMILIES, shipyardOffers, sellValue } from './upgrades.js';
import { offersAt, advanceMission, rewardFor } from './missions.js';
import { TUTORIAL, nextMainStep, StoryQueue, NOTES } from './story.js';
import { Guidance } from './guidance.js';

const WARN_COOLDOWN_S = 20;
const MAX_STEPS_PER_FRAME = 64;

export class Game {
  /** @param {number} [seed] seed for the first run; each new run derives its own seed */
  constructor(seed = Date.now() >>> 0) {
    this.best = loadBest();
    this.nextSeed = seed >>> 0;
    this.systems = new Map();
    this.story = new StoryQueue();
    this.run = null;
    this.flight = null;
    this.predictor = null;
    this.system = null;
    this.guide = new Guidance(this);
    this.paused = false;
    this.over = false;
    this.endReason = '';
    this.accumulator = 0;
    this.warp = 1;
    this.elapsed = 0;
    this.stepsThisFrame = 0;
    /** Set when a gate objective completes; the next objective is queued after the jump. */
    this.jumpPending = false;
    /** Sound cues raised since the last read (the view plays and clears them). */
    this.sfx = [];
    /** Controls sampled by the input layer every frame. */
    this.controls = { left: false, right: false, prograde: false, retro: false, engine: false, stab: true };
    this._statsKey = null;
    this._stats = null;
  }

  // ---------------------------------------------------------------------------
  // Run lifecycle

  /** Start a run. The ship begins landed at Outpost Halo in sector 0, the safe start. */
  startRun(seed = this.nextSeed) {
    this.nextSeed = (seed * 31 + 7919) >>> 0;
    this.systems.clear();
    this.over = false;
    this.paused = false;
    this.endReason = '';
    this.elapsed = 0;
    this.accumulator = 0;
    this.warp = 1;
    this.run = {
      seed,
      money: ECONOMY.START_MONEY,
      earned: 0,
      levels: baseLevels(),
      active: [],
      offers: new Map(),
      accepted: new Set(),
      mainStep: 0,
      target: null,
      sector: 0,
      stats: { landings: 0, gates: 0, missions: 0, damage: 0, rough: 0 },
      warnUntil: {},
      fuelEmpty: false,
      tankerIn: null,
    };
    this.story = new StoryQueue();
    this._statsKey = null;
    this.jumpPending = false;

    const system = this.getSystem(0);
    const halo = system.indexOf('halo');
    const stats = this.stats();
    const bodies = new Float64Array(4 * system.count);
    system.evaluate(0, bodies);
    const angle = 0.3;
    const R = system.radius[halo];
    const ship = createShip(
      {
        x: bodies[4 * halo] + R * Math.cos(angle),
        y: bodies[4 * halo + 1] + R * Math.sin(angle),
        vx: bodies[4 * halo + 2],
        vy: bodies[4 * halo + 3],
        t: 0,
        heading: angle,
        landed: { body: halo, angle },
      },
      stats,
    );
    this.attachFlight(system, ship);
    this.run.active.push(this.tutorialMission(0));
    this.run.target = { type: 'mission', id: this.run.active[0].id };
    this.story.push('intro');
    this.story.note(`Run started in sector 0, ${system.name}.`);
    return this.run;
  }

  /** Build the flight objects for a system and a ship. */
  attachFlight(system, ship) {
    this.system = system;
    this.flight = new Flight(system, this.stats(), ship, this.run.seed);
    // The predictor has its own integrator: its steps must not overwrite the flight's buffers.
    this.predictor = new Predictor(new Integrator(system));
    this.guide.reset();
  }

  /** The star system with this index in the current run (generated on first use). */
  getSystem(index) {
    let sys = this.systems.get(index);
    if (!sys) {
      sys = generateSystem(this.run.seed, index);
      this.systems.set(index, sys);
      if (this.systems.size > 6) this.trimSystems(index);
    }
    return sys;
  }

  /** Keep the cache small by dropping the system farthest from the current sector. */
  trimSystems(keep) {
    const here = this.run.sector;
    let far = null;
    for (const k of this.systems.keys()) {
      if (k === keep || k === here) continue;
      if (far === null || Math.abs(k - here) > Math.abs(far - here)) far = k;
    }
    if (far !== null) this.systems.delete(far);
  }

  /** Derived ship stats, recomputed only when upgrade levels change. */
  stats() {
    const levels = this.run ? this.run.levels : baseLevels();
    const key = Object.values(levels).join(',');
    if (key !== this._statsKey) {
      this._stats = deriveStats(levels);
      this._statsKey = key;
    }
    return this._stats;
  }

  get ship() {
    return this.flight ? this.flight.ship : null;
  }

  // ---------------------------------------------------------------------------
  // Clock

  /**
   * Advance the simulation by real time dt seconds. Time warp multiplies the sim clock but not
   * the controls: the ship responds exactly as it does at normal speed, per unit of game time.
   */
  advance(dt, warping) {
    if (!this.run || this.paused || this.over) return;
    const target = warping ? SIM.WARP_MAX : 1;
    this.warp += (target - this.warp) * Math.min(1, dt * 4);
    this.accumulator += Math.min(dt, SIM.MAX_FRAME_DT) * this.warp;
    let steps = 0;
    while (this.accumulator >= SIM.STEP && steps < MAX_STEPS_PER_FRAME) {
      this.accumulator -= SIM.STEP;
      this.stepOnce();
      steps++;
      if (this.over) break;
    }
    if (steps >= MAX_STEPS_PER_FRAME) this.accumulator = 0;
    this.stepsThisFrame = steps;
    this.elapsed += steps * SIM.STEP;
    if (!this.over) this.updatePrediction();
    this.guide.update(dt);
  }

  /** One fixed physics step, then everything that reacts to it. */
  stepOnce() {
    const flight = this.flight;
    const ship = flight.ship;
    flight.events.length = 0;
    flight.step(this.controls);
    const events = flight.events;
    const system = this.system;
    let crossed = null;

    for (const e of events) {
      switch (e.type) {
        case 'land':
          this.onLanded(e);
          break;
        case 'rough':
          this.run.stats.rough += 1;
          this.run.stats.damage += e.damage;
          this.story.push('rough-landing');
          this.story.note(NOTES['touch-rough']);
          this.sfx.push('rough');
          break;
        case 'crash':
          this.sfx.push('crash');
          this.endRun('crashed into a body');
          return;
        case 'hazard-death':
          this.sfx.push('crash');
          this.endRun('destroyed by a hazard');
          return;
        case 'liftoff':
          this.story.note(NOTES.liftoff);
          break;
        case 'debris':
          this.run.stats.damage += e.damage;
          this.warnOnce('debris-note', null, NOTES['debris-hit']);
          break;
        case 'gate':
          crossed = e.gate;
          this.sfx.push('gate');
          break;
        default:
          break;
      }
    }

    this.hazardWarnings(flight, ship);
    this.checkMissions(events, flight, system);
    // The jump comes last, so gate missions see the crossing in their own sector.
    if (crossed && !this.over) this.jumpThrough(crossed);
  }

  hazardWarnings(flight, ship) {
    const hz = flight.lastHazard;
    if (hz.heat > 0.5) this.warnOnce('heat', 'heat-warning');
    if (hz.radiation) this.warnOnce('radiation', 'radiation-warning');
    if (hz.debris) this.warnOnce('debris', 'debris-warning');
    if (hz.scoop) this.warnOnce('scoop', null, NOTES['scoop-on']);
    this.fuelWatch(ship);
    if (!ship.dead && ship.hull / this.stats().hullMax < SHIP.HULL_WARN) {
      this.warnOnce('hull', null, 'Hull critical. Land at a depot to repair.');
    }
  }

  /**
   * Out of propellant the run goes on: after a delay a tanker tops the ship up, for a fee
   * that is limited by the money the player has. A depot visit before then cancels it.
   */
  fuelWatch(ship) {
    const run = this.run;
    if (ship.fuel > 0) {
      run.fuelEmpty = false;
      run.tankerIn = null;
      return;
    }
    if (!run.fuelEmpty) {
      run.fuelEmpty = true;
      run.tankerIn = ECONOMY.TANKER_DELAY_S;
      this.story.push('fuel-empty');
    }
    if (run.tankerIn !== null) {
      run.tankerIn -= SIM.STEP;
      if (run.tankerIn <= 0) this.callTanker();
    }
  }

  callTanker() {
    const units = Math.ceil(this.stats().tank * ECONOMY.TANKER_FILL);
    const price = Math.ceil(units * ECONOMY.FUEL_PRICE * ECONOMY.TANKER_PRICE_MULT);
    const fee = Math.min(price, this.run.money);
    this.run.money -= fee;
    this.ship.fuel = units;
    this.run.tankerIn = null;
    this.run.fuelEmpty = false;
    this.story.note(`Tanker topped up ${units} units for ${fee} cr${fee < price ? ', all you had' : ''}.`);
  }

  /** Show a warning at most once per cooldown (sim time). */
  warnOnce(key, storyKey, text) {
    const until = this.run.warnUntil[key] || -1;
    if (this.elapsed < until) return;
    this.run.warnUntil[key] = this.elapsed + WARN_COOLDOWN_S;
    if (storyKey) this.story.push(storyKey);
    else if (text) this.story.note(text);
  }

  // ---------------------------------------------------------------------------
  // Missions

  /** Tutorial objective i, as a mission object. */
  tutorialMission(i) {
    const def = TUTORIAL[i];
    const target = this.system.indexOf(def.target);
    return {
      id: `tut-${def.id}`,
      kind: def.kind,
      sector: 0,
      target,
      assist: null,
      reward: 0,
      main: true,
      step: i,
      title: def.title,
      text: def.text,
      progress: { timer: 0, assist: false },
    };
  }

  /** Main objective number k (k >= 3): alternating gate and delivery steps. */
  mainObjective(k) {
    const sector = this.run.sector;
    const system = this.system;
    const step = nextMainStep(k);
    if (step.kind === 'gate') {
      return {
        id: `main-gate-${k}`,
        kind: 'gate',
        sector,
        target: -1,
        assist: null,
        reward: 0,
        main: true,
        step: k,
        title: 'Take the outbound gate',
        text: `Fly through the gate at the edge of sector ${sector} (${system.name}). Sector ${sector + 1} lies beyond.`,
        progress: { timer: 0, assist: false },
      };
    }
    const rng = new RNG(hashSeed(this.run.seed, 'main-deliver', k, sector));
    const candidates = system.bodies.map((b, i) => ({ b, i })).filter(({ b }) => b.landable && b.depot);
    const pick = candidates.length ? rng.pick(candidates) : { i: 0, b: system.bodies[0] };
    // Paid like any delivery: the fare grows with the distance from the ship to the drop.
    const o = 4 * pick.i;
    const distance = Math.hypot(this.flight.ship.x - this.flight.now[o], this.flight.ship.y - this.flight.now[o + 1]);
    return {
      id: `main-deliver-${k}`,
      kind: 'deliver',
      sector,
      target: pick.i,
      assist: null,
      reward: rewardFor('deliver', sector, distance, system.danger),
      main: true,
      step: k,
      title: `Deliver to ${pick.b.name}`,
      text: `The next courier run lands on ${pick.b.name} in sector ${sector}. Upright and slow.`,
      progress: { timer: 0, assist: false },
    };
  }

  /** Put the next main objective on the board. */
  queueNextMain() {
    const r = this.run;
    if (r.mainStep < TUTORIAL.length) {
      r.active.unshift(this.tutorialMission(r.mainStep));
    } else {
      r.active.unshift(this.mainObjective(r.mainStep));
    }
  }

  /** Check every active mission against this step's events and state. */
  checkMissions(events, flight, system) {
    if (!this.run.active.length) return;
    const ctx = { system, flight, ship: flight.ship, bodies: flight.now, h: SIM.STEP, events };
    const done = [];
    for (const m of this.run.active) {
      if (m.kind === 'gate') {
        if (m.sector === system.index && events.some((e) => e.type === 'gate' && e.gate.kind === 'out')) done.push(m);
      } else if (m.sector === system.index && advanceMission(m, ctx)) {
        done.push(m);
      }
    }
    for (const m of done) this.completeMission(m);
  }

  completeMission(m) {
    const r = this.run;
    r.active = r.active.filter((x) => x !== m);
    if (m.main) {
      r.mainStep = m.step + 1;
      if (m.id === 'tut-scan-tess') this.story.push('scan-tess-done');
      if (m.id === 'tut-land-marrow') this.story.push('marrow-landed');
      if (m.id === 'tut-return-halo') this.story.push('halo-docked');
    }
    this.sfx.push('mission');
    if (m.reward > 0) {
      r.money += m.reward;
      r.earned += m.reward;
      r.stats.missions += 1;
      this.story.push('mission-done');
      this.story.note(`${m.title}: +${m.reward} cr.`);
    } else {
      this.story.note(`Objective complete: ${m.title}.`);
    }
    // A gate objective is followed by the next objective in the sector beyond the gate, so
    // that one is queued after the jump (see jumpThrough).
    if (m.main) {
      if (m.kind === 'gate') this.jumpPending = true;
      else this.queueNextMain();
    }
    const t = r.target;
    if (t && t.type === 'mission' && t.id === m.id) this.pickDefaultTarget();
  }

  /** Next target when the current one is done: first active mission, else the outbound gate. */
  pickDefaultTarget() {
    const first = this.missionList()[0];
    if (first) this.run.target = { type: 'mission', id: first.id };
    else this.run.target = { type: 'gate', sector: this.run.sector };
  }

  onLanded(e) {
    const r = this.run;
    r.stats.landings += 1;
    this.sfx.push('land');
    if (e.damage === 0) this.story.note(NOTES['touch-safe']);
    const t = r.target;
    if (t && t.type === 'body' && t.index === e.body) this.pickDefaultTarget();
  }

  // ---------------------------------------------------------------------------
  // Sectors

  /** Fly through a gate. Arrive at the matching gate of the next sector, in a stable orbit. */
  jumpThrough(gate) {
    const from = this.run.sector;
    const to = gate.toIndex;
    if (to < 0) return;
    const system = this.getSystem(to);
    const arrival = system.gates.find((g) => g.kind === (gate.kind === 'out' ? 'in' : 'out'));
    const old = this.flight.ship;
    // Arrive just inside the gate ring, moving at circular-orbit speed around the star.
    const R = arrival.radius * 0.93;
    const th = arrival.angle;
    const mu = system.mu[0];
    const v = Math.sqrt(mu / R);
    const ship = createShip(
      {
        x: R * Math.cos(th),
        y: R * Math.sin(th),
        vx: -v * Math.sin(th),
        vy: v * Math.cos(th),
        t: old.t,
        step: old.step,
        heading: th + Math.PI / 2,
      },
      this.stats(),
    );
    ship.hull = old.hull;
    ship.fuel = old.fuel;
    ship.shield = old.shield;
    this.run.sector = to;
    this.attachFlight(system, ship);
    this.run.stats.gates += 1;
    if (this.jumpPending) {
      this.jumpPending = false;
      this.queueNextMain();
    }
    // Targets from the old sector mean nothing here: fall back to the main objective.
    this.pickDefaultTarget();
    if (to > from) {
      this.story.push(from === 0 ? 'first-gate' : 'gate-arrival');
      this.story.note(`Sector ${to}: ${system.name}.`);
    } else {
      this.story.push('gate-arrival');
      this.story.note(`Back in sector ${to}: ${system.name}.`);
    }
  }

  // ---------------------------------------------------------------------------
  // Depot and shipyard (only while landed on a body that has one)

  landedBody() {
    const ship = this.ship;
    if (!ship || !ship.landed) return null;
    return this.system.bodies[ship.landed.body];
  }

  /** Open jobs posted at a depot body. Generated once per run, sector and body. */
  offersFor(body) {
    const key = `${this.system.index}:${body.id}`;
    if (!this.run.offers.has(key)) {
      const bodyState = new Float64Array(4 * this.system.count);
      this.system.evaluate(this.ship.t, bodyState);
      const list = offersAt(this.run.seed, this.system, body.index, this.stats().grapple, bodyState);
      this.run.offers.set(key, list);
    }
    return this.run.offers.get(key).filter((o) => !this.run.accepted.has(o.id));
  }

  /** Every open job in this sector, from all depots (for the map). */
  boardOffers() {
    return this.system.bodies.filter((b) => b.depot).flatMap((b) => this.offersFor(b));
  }

  /** Distance from the ship to a body's centre, km. */
  distanceTo(index) {
    const s = this.flight.now;
    return Math.hypot(s[4 * index] - this.ship.x, s[4 * index + 1] - this.ship.y);
  }

  /** Everything the station screen shows, or null when there is no depot here. */
  stationState() {
    const b = this.landedBody();
    if (!b || !b.depot) return null;
    const ship = this.ship;
    const stats = this.stats();
    const jobs = this.offersFor(b);
    return {
      body: b,
      fuel: ship.fuel,
      tank: stats.tank,
      hull: ship.hull,
      hullMax: stats.hullMax,
      fuelPrice: b.depot.fuelPrice,
      repairPrice: b.depot.repairPrice,
      money: this.run.money,
      jobs,
      yard: b.depot.shipyard
        ? shipyardOffers(this.run.seed, this.system.index, b.id, this.run.levels).map((o) => ({
            ...o,
            owned: this.run.levels[o.family] || 0,
          }))
        : null,
      levels: this.run.levels,
    };
  }

  buyFuel(units) {
    const st = this.stationState();
    if (!st) return false;
    const ship = this.ship;
    const amount = Math.min(st.tank - ship.fuel, units);
    const cost = Math.ceil(amount * st.fuelPrice);
    if (amount <= 0 || cost > this.run.money) return false;
    this.run.money -= cost;
    ship.fuel += amount;
    this.run.fuelEmpty = false;
    return true;
  }

  repairHull() {
    const st = this.stationState();
    if (!st) return false;
    const ship = this.ship;
    const missing = st.hullMax - ship.hull;
    if (missing <= 0) return false;
    const affordable = Math.min(missing, Math.floor(this.run.money / st.repairPrice));
    if (affordable <= 0) return false;
    // Repairs are paid per point, so a partial repair is still a repair.
    this.run.money -= Math.ceil(affordable * st.repairPrice);
    ship.hull += affordable;
    return true;
  }

  buyUpgrade(offer) {
    const st = this.stationState();
    if (!st || !st.yard) return false;
    if (offer.price > this.run.money) return false;
    const current = this.run.levels[offer.family] || 0;
    if (current + 1 !== offer.to) return false;
    this.run.money -= offer.price;
    this.run.levels[offer.family] = offer.to;
    this.clampToStats();
    this.story.note(`Fitted ${offer.name}.`);
    return true;
  }

  /** Sell the top level of an upgrade family for part of its price. */
  sellUpgrade(family) {
    const lvl = this.run.levels[family] || 0;
    if (lvl <= 0) return 0;
    const value = sellValue(family, lvl);
    this.run.levels[family] = lvl - 1;
    this.run.money += value;
    this.clampToStats();
    this.story.note(`Sold ${FAMILIES[family].name} ${FAMILIES[family].levels[lvl].label} for ${value} cr.`);
    return value;
  }

  /** After a level change, keep fuel and hull within the new limits. */
  clampToStats() {
    const stats = this.stats();
    const ship = this.ship;
    ship.fuel = Math.min(ship.fuel, stats.tank);
    ship.hull = Math.min(ship.hull, stats.hullMax);
  }

  /** Accept a job offer. It becomes an active mission, and Tab can target it. */
  acceptOffer(offer) {
    if (this.run.accepted.has(offer.id)) return false;
    if (offer.kind === 'retrieve' && !this.stats().grapple) return false;
    this.run.accepted.add(offer.id);
    this.run.active.push({ ...offer, progress: { timer: 0, assist: false } });
    for (const list of this.run.offers.values()) {
      const i = list.findIndex((o) => o.id === offer.id);
      if (i >= 0) list.splice(i, 1);
    }
    this.story.note(`Accepted: ${offer.title}.`);
    return true;
  }

  // ---------------------------------------------------------------------------
  // Targets

  /**
   * Resolve the current target to a point in this sector.
   * Returns { type: 'body'|'gate', index?, gate?, label, mission? } or null.
   */
  resolveTarget() {
    const t = this.run.target;
    if (!t) return null;
    const system = this.system;
    if (t.type === 'mission') {
      const m = this.run.active.find((x) => x.id === t.id);
      if (!m) {
        this.pickDefaultTarget();
        return this.resolveTarget();
      }
      if (m.kind === 'gate') {
        if (m.sector !== system.index) return this.gateToward(m.sector, m);
        return { type: 'gate', gate: system.gates.find((x) => x.kind === 'out'), label: 'Outbound gate', mission: m };
      }
      if (m.sector !== system.index) return this.gateToward(m.sector, m);
      return { type: 'body', index: m.target, label: system.bodies[m.target].name, mission: m };
    }
    if (t.type === 'body') return { type: 'body', index: t.index, label: system.bodies[t.index].name };
    if (t.type === 'gate') {
      return { type: 'gate', gate: system.gates.find((x) => x.kind === 'out'), label: `Outbound gate to sector ${this.run.sector + 1}` };
    }
    return null;
  }

  /** The gate that leads from this sector toward another one. */
  gateToward(sector, mission) {
    const kind = sector > this.run.sector ? 'out' : 'in';
    const gate = this.system.gates.find((g) => g.kind === kind);
    return { type: 'gate', gate, label: `Sector ${sector} (via gate)`, mission };
  }

  /** Places in this sector the player can navigate to (for the map). */
  places() {
    const system = this.system;
    const ship = this.ship;
    const state = this.flight.now;
    const out = [];
    for (let i = 1; i < system.count; i++) {
      const b = system.bodies[i];
      const d = Math.hypot(state[4 * i] - ship.x, state[4 * i + 1] - ship.y);
      out.push({ type: 'body', index: i, name: b.name, kind: b.kind, distance: d, mu: b.mu, depot: b.depot });
    }
    for (const g of system.gates) {
      const d = Math.hypot(g.radius * Math.cos(g.angle) - ship.x, g.radius * Math.sin(g.angle) - ship.y);
      out.push({
        type: 'gate',
        gate: g,
        name: g.kind === 'out' ? `Outbound gate to sector ${g.toIndex}` : `Inbound gate to sector ${g.toIndex}`,
        kind: 'gate',
        distance: d,
      });
    }
    return out;
  }

  /** Missions with the main objective first. */
  missionList() {
    return [...this.run.active].sort((a, b) => (b.main ? 1 : 0) - (a.main ? 1 : 0));
  }

  /** Tab: step to the next active mission. */
  cycleTarget() {
    const list = this.missionList();
    if (!list.length) return;
    const t = this.run.target;
    const i = list.findIndex((m) => t && t.type === 'mission' && t.id === m.id);
    const next = list[(i + 1) % list.length];
    this.run.target = { type: 'mission', id: next.id };
    this.story.note(`Target: ${next.title}`);
  }

  setTarget(ref) {
    this.run.target = ref;
  }

  // ---------------------------------------------------------------------------
  // Prediction and end of run

  /** Keep the coast prediction current. It is reused while the ship coasts exactly along it. */
  updatePrediction() {
    const ship = this.flight.ship;
    const p = this.predictor;
    if (ship.landed || ship.dead) {
      p.n = 0;
      p.done = true;
      p.end = null;
      return;
    }
    // While the engine fires, show "if you cut the engine now", with a shorter horizon.
    const thrusting = this.controls.engine && ship.power > 0;
    const horizon = thrusting ? Math.min(SIM.HORIZON, 90) : this.stats().horizon;
    if (thrusting || !p.matches(ship) || p.horizon !== horizon) {
      p.reset(ship, { horizon, gateHalfWidth: this.flight.gateHalfWidth, legs: this.stats().legs });
    }
    p.sync(ship);
    p.extend(this.system, SIM.PREDICT_BUDGET_MS);
  }

  endRun(reason) {
    if (this.over) return;
    this.over = true;
    this.endReason = reason;
    this.run.stats.damage = Math.round(this.run.stats.damage);
    if (this.run.earned > this.best) {
      this.best = this.run.earned;
      saveBest(this.best);
    }
    this.story.push('run-over');
  }

  /** Money earned in this run. This is the score: payouts only, spent or not. */
  score() {
    return this.run ? this.run.earned : 0;
  }
}

function loadBest() {
  try {
    const v = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

function saveBest(v) {
  try {
    localStorage.setItem(STORAGE_KEY, String(Math.round(v)));
  } catch {
    // Storage disabled: the best score just is not kept between sessions.
  }
}
