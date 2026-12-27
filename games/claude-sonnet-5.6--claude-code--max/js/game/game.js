// One run of the game: the ship, the current system, money, missions, target
// and the simulation loop. No DOM access here; the UI listens to events.

import { Emitter } from '../core/emitter.js';
import { Rng, hashSeed } from '../core/rng.js';
import { approach, clamp, wrapAngle } from '../core/math.js';
import { Galaxy, HOME } from '../world/galaxy.js';
import { EphemerisCache } from '../world/system.js';
import { SHIP_NAMES } from '../world/names.js';
import { createShip, updateAttitude, updateEngine } from '../sim/ship.js';
import { step, stepSize, worldState, setReference, createMotion, SHIP_RADIUS } from '../sim/physics.js';
import { predict, Trajectory } from '../sim/predict.js';
import { landingLimits, dockingLimits, gradeTouchdown } from '../sim/landing.js';
import { hazardRates, accumulateHazards } from '../sim/hazards.js';
import { circularise, autoland, rendezvous } from '../sim/autopilot.js';
import { UPGRADES, startingLevels, computeStats, sellValue, sells } from './upgrades.js';
import { MissionLog, cometTailPoint } from './missions.js';
import { Encounters } from './encounters.js';
import { Navigator } from './navigator.js';

const noTaps = () => ({ turn: 0, prograde: false, retrograde: false, throttle: false });

export const WARP_MAX = 6;
const STEP_LIMIT = 900;
/** Fuel (m/s of Δv) the ram scoop gathers per second of skimming. */
const SCOOP_RATE = 160;
/** Fuel (m/s of Δv) a jump costs per light year. */
export const JUMP_FUEL_PER_LY = 28;
/** What an off-course jump tries to leave in a short tank. */
const JUMP_RESERVE = 150;
/** The target is worked out again each time the fuel crosses one of these steps. */
const FUEL_STEP = 10;
/**
 * Leaving within this angle of the destination (the gold arc) halves the
 * jump's fuel: the drive has less turning to do.
 */
export const JUMP_WINDOW = Math.PI / 4;
/** Seconds the drive takes to spool up once the path is good. */
export const JUMP_CHARGE = 3;
// The rendezvous computer finishes a trip; it cannot fly a long one.
export const RENDEZVOUS_RANGE = 900;
/** How far from its destination the drive drops the ship, and how fast. */
const ARRIVAL_DISTANCE = 4800;
const ARRIVAL_SPEED = 150;
/** Distances to try, as multiples of that, when the usual one is crowded. */
const ARRIVAL_REACHES = [1, 1.35, 0.75];
/** Sides to arrive from, as angles from the direction away from the star. */
const ARRIVAL_ANGLES = [0.5, -0.5, 1.1, -1.1, 1.7, -1.7, 0, 2.4, -2.4, Math.PI];
/** The same for a ship passing through: multiples of the jump ring, and angles
    either side of the next star's bearing that still earn the half price. */
const RING_REACHES = [1.02, 1.12, 1.25, 1.4];
const RING_ANGLES = [0, 0.2, -0.2, 0.4, -0.4, 0.65, -0.65];
/** Seconds after arriving in which the coasting ship must meet nothing. */
const ARRIVAL_GRACE = 24;

export class Game {
  constructor({ seed, save, persist = () => {} }) {
    this.seed = seed;
    this.save = save;
    this.persist = persist;
    this.events = new Emitter();
    this.rng = new Rng(hashSeed(seed, 'run'));
    this.galaxy = new Galaxy(seed);
    this.levels = startingLevels();
    this.stats = computeStats(this.levels);
    this.money = 200;
    this.score = 0;
    this.assistBonus = 0;
    this.shipName = this.rng.pick(SHIP_NAMES);
    this.systemId = HOME;
    this.visited = new Set([HOME]);
    this.enterSystem(this.galaxy.system(HOME));
    this.ship = createShip(this.stats);
    this.trajectory = new Trajectory();
    this.lerp = { ref: 0, ax: 0, ay: 0, bx: 0, by: 0, ta: 0, tb: 0, angleA: 0, angleB: 0 };
    this.clock = 0;
    this.playTime = 0;
    this.warp = 1;
    this.warpLimit = WARP_MAX;
    this.status = 'playing'; // 'playing' | 'jumping' | 'dying' | 'over'
    this.statusTimer = 0;
    this.autopilot = null;
    this.hazard = { heat: 0, aero: 0, radiation: 0, tidal: 0, debrisRate: 0, debrisHit: 0 };
    this.engineLatch = false;
    this.tapped = noTaps();
    this.dirty = true;
    this.predictTimer = 0;
    this.thrustedSinceRef = false;
    this.soiEntry = null;
    this.scooping = false;
    this.jumpHint = null;
    this.jumpCharge = 0;
    this.flightStats = { distance: 0, landings: 0, missions: 0, deepest: 0, jumps: 0 };

    const home = this.system.body('hearth');
    this.placeLanded(home, home.station.padAngle);
    this.ship.angle = home.station.padAngle;
    this.encounters = new Encounters(this);
    this.missions = new MissionLog(this);
    this.navigator = new Navigator(this);
    this.target = null;
    this.missions.begin();
    this.setTarget({ type: 'mission', id: this.missions.main.id });
    this.snapshot();
  }

  enterSystem(system) {
    this.system = system;
    this.cache = new EphemerisCache(system);
    this.predictCache = new EphemerisCache(system);
    this.viewCache = new EphemerisCache(system);
    this.queryCache = new EphemerisCache(system);
    // A course half solved, or solved, for the last system means nothing here.
    this.navigator?.reset();
  }

  get body() {
    return this.system.bodies[this.ship.motion.ref];
  }

  get landedBody() {
    return this.ship.mode === 'landed' ? this.system.body(this.ship.landed.body) : null;
  }

  /** The station here, if the ship is landed or docked at one. */
  currentStation() {
    const body = this.landedBody;
    return body?.station ? { body, station: body.station } : null;
  }

  // ---------------------------------------------------------------- the loop

  update(realDt, input) {
    const dt = Math.min(realDt, 0.1);
    if (this.status === 'jumping') {
      this.statusTimer -= dt;
      if (this.statusTimer <= 0) this.arrive();
      return;
    }
    if (this.status === 'dying') {
      this.clock += dt * 0.5;
      this.statusTimer -= dt;
      if (this.statusTimer <= 0) {
        this.status = 'over';
        this.events.emit('runover', this.summary());
      }
      return;
    }
    if (this.status === 'over') return;
    this.playTime += dt;
    this.noteTaps(input);
    if (!input.throttle) this.engineLatch = false;
    this.applyWarp(dt, input);
    this.clock += dt * this.warp;
    let steps = 0;
    while (this.ship.motion.t < this.clock && this.status === 'playing' && steps++ < STEP_LIMIT) this.simStep(input);
    if (steps >= STEP_LIMIT) this.clock = this.ship.motion.t;
    if (this.status !== 'playing') return;
    this.encounters.update(dt, dt * this.warp);
    this.missions.update(dt * this.warp);
    this.updateTarget();
    this.updatePrediction(dt);
    this.checkJump(dt);
    this.navigator.update(dt);
  }

  /**
   * A frame can be shorter than a physics step: remember presses until a step
   * has seen them, so a quick tap does the same at any frame rate.
   */
  noteTaps(input) {
    const tapped = this.tapped;
    tapped.turn ||= input.turn;
    tapped.prograde ||= input.prograde;
    tapped.retrograde ||= input.retrograde;
    if (!this.engineLatch) tapped.throttle ||= input.throttle;
  }

  /** The controls for one step: what is held, and what was tapped before it. */
  takeInput(input) {
    const tapped = this.tapped;
    this.tapped = noTaps();
    return {
      turn: input.turn || tapped.turn,
      prograde: input.prograde || tapped.prograde,
      retrograde: input.retrograde || tapped.retrograde,
      throttle: input.throttle || tapped.throttle,
    };
  }

  applyWarp(dt, input) {
    const ship = this.ship;
    let limit = WARP_MAX;
    let reason = null;
    if (this.autopilot) {
      limit = 1;
      reason = 'autopilot';
    } else if (ship.mode === 'flying') {
      const impact = this.trajectory.impact;
      if (impact) {
        const soft = Math.max(1, (impact.t - ship.motion.t) / 2.5);
        if (soft < limit) {
          limit = soft;
          reason = 'impact';
        }
      }
      if (ship.thrusting && this.altitudeAboveRef() < Math.max(200, this.body.radius || 0)) {
        limit = 1;
        reason = 'surface';
      }
    } else if (ship.thrusting) {
      limit = 1;
      reason = 'surface';
    }
    this.warpLimit = limit;
    this.warpReason = reason;
    const want = input.warp ? limit : 1;
    this.warp = want <= this.warp ? want : approach(this.warp, want, dt * 25);
  }

  altitudeAboveRef() {
    const m = this.ship.motion;
    const body = this.body;
    return body.radius > 1 ? Math.hypot(m.x, m.y) - body.radius : Infinity;
  }

  /** One fixed step of game time, with the player's controls applied. */
  simStep(input) {
    const ship = this.ship;
    const m = ship.motion;
    const eph = this.cache.at(m.t);
    const before = worldState(m, eph);
    const ta = m.t;
    const angleA = ship.angle;
    const landed = ship.mode === 'landed';
    const dt = landed ? 1 / 60 : stepSize(this.system, m, eph);
    const pdt = dt / this.warp; // the controls run in the player's time
    const cmd = this.command(this.takeInput(input), eph);

    if (landed) {
      const body = this.landedBody;
      if (body.kind === 'station') this.swingToPort(body, eph, pdt);
      const up = ship.landed.angle;
      ship.angle = wrapAngle(ship.angle + clamp(wrapAngle(up - ship.angle), -2.5 * pdt, 2.5 * pdt));
      ship.spin = 0;
      ship.rcs = 0;
      const accel = updateEngine(ship, cmd.throttle, pdt, this.stats);
      const g = body.mu / (body.radius * body.radius);
      if (accel * Math.cos(wrapAngle(ship.angle - up)) > g + 0.4) this.liftOff(body);
      else {
        m.t += dt;
        m.gt = NaN;
      }
    }
    if (ship.mode === 'flying') {
      updateAttitude(ship, cmd, pdt, this.stats);
      const accel = updateEngine(ship, cmd.throttle, pdt, this.stats);
      if (accel > 0) {
        const dvx = Math.cos(ship.angle) * accel * pdt;
        const dvy = Math.sin(ship.angle) * accel * pdt;
        m.vx += dvx;
        m.vy += dvy;
        this.navigator.noteThrust(dvx, dvy);
        this.dirty = true;
        this.thrustedSinceRef = true;
      }
      const refBefore = m.ref;
      const contact = step(this.system, m, dt, this.cache);
      if (contact) this.handleContact(contact);
      else if (m.ref !== refBefore) this.referenceChanged(refBefore, m.ref);
      if (ship.mode === 'flying') {
        this.applyHazards(dt);
        this.applyScoop(dt);
      }
    }

    this.recordLerp(before, ta, angleA);
  }

  /** Keeps the last two states so rendering can interpolate between steps. */
  recordLerp(before, ta, angleA) {
    const m = this.ship.motion;
    const l = this.lerp;
    const a = this.queryCache.at(ta);
    l.ref = m.ref;
    l.ax = before.x - a.x[m.ref];
    l.ay = before.y - a.y[m.ref];
    l.ta = ta;
    l.tb = m.t;
    l.bx = m.x;
    l.by = m.y;
    l.angleA = angleA;
    l.angleB = this.ship.angle;
  }

  snapshot() {
    const m = this.ship.motion;
    const eph = this.cache.at(m.t);
    this.recordLerp(worldState(m, eph), m.t, this.ship.angle);
  }

  /** Where to draw the ship: its state at the render clock. */
  renderState(out = {}) {
    const l = this.lerp;
    const t = this.status === 'playing' ? clamp(this.clock, l.ta, l.tb) : l.tb;
    const f = l.tb > l.ta ? (t - l.ta) / (l.tb - l.ta) : 1;
    const eph = this.viewCache.at(t);
    const rx = l.ax + (l.bx - l.ax) * f;
    const ry = l.ay + (l.by - l.ay) * f;
    out.t = t;
    out.ref = l.ref;
    out.rx = rx;
    out.ry = ry;
    out.x = eph.x[l.ref] + rx;
    out.y = eph.y[l.ref] + ry;
    out.vx = eph.vx[this.ship.motion.ref] + this.ship.motion.vx;
    out.vy = eph.vy[this.ship.motion.ref] + this.ship.motion.vy;
    out.angle = l.angleA + wrapAngle(l.angleB - l.angleA) * f;
    out.eph = eph;
    return out;
  }

  command(input, eph) {
    const ship = this.ship;
    const throttle = input.throttle && !this.engineLatch ? 1 : 0;
    const manual = input.turn || input.prograde || input.retrograde || input.throttle;
    if (this.autopilot && manual) this.stopAid('manual control');
    if (this.autopilot) {
      const out = this.runAutopilot(eph);
      if (out) return { turn: 0, aim: out.aim, throttle: out.throttle };
    }
    let aim = null;
    if (input.prograde || input.retrograde) {
      const v = this.relativeVelocity(eph);
      if (Math.hypot(v.x, v.y) > 1.2) aim = Math.atan2(v.y, v.x) + (input.retrograde ? Math.PI : 0);
      else aim = ship.angle;
    }
    return { turn: input.turn, aim, throttle };
  }

  /**
   * What prograde and retrograde mean right now: motion relative to the body
   * whose sphere of influence we are in, or to a nearby station or derelict
   * that is the current target.
   */
  pointingReference(eph = this.cache.at(this.ship.motion.t)) {
    const m = this.ship.motion;
    const target = this.resolveTarget();
    // Small things pull too weakly to take over, so being the target does it.
    if (target?.kind === 'object' || target?.kind === 'station' || target?.kind === 'tail') {
      const i = target.bodyIndex;
      const b = this.system.bodies[i];
      const reach = target.kind === 'tail' ? 700 : 500;
      if (!b.mu || target.kind === 'tail') {
        const dx = eph.x[i] - (eph.x[m.ref] + m.x);
        const dy = eph.y[i] - (eph.y[m.ref] + m.y);
        if (dx * dx + dy * dy < reach * reach) return { index: i, name: b.name, isTarget: true };
      }
    }
    return { index: m.ref, name: this.system.bodies[m.ref].name, isTarget: false };
  }

  relativeVelocity(eph) {
    const m = this.ship.motion;
    const i = this.pointingReference(eph).index;
    return { x: eph.vx[m.ref] + m.vx - eph.vx[i], y: eph.vy[m.ref] + m.vy - eph.vy[i] };
  }

  /**
   * A dock swings a berthed ship round to its forward port, so that leaving
   * always climbs: a push backwards or downwards in orbit would end in the
   * planet below.
   */
  swingToPort(station, eph, dt) {
    const i = station.index;
    const host = station.parentIndex;
    const port = Math.atan2(eph.vy[i] - eph.vy[host], eph.vx[i] - eph.vx[host]);
    const turn = clamp(wrapAngle(port - this.ship.landed.angle), -3 * dt, 3 * dt);
    const angle = wrapAngle(this.ship.landed.angle + turn);
    const R = station.radius + SHIP_RADIUS;
    this.ship.landed.angle = angle;
    this.ship.motion.x = Math.cos(angle) * R;
    this.ship.motion.y = Math.sin(angle) * R;
  }

  liftOff(body) {
    const m = this.ship.motion;
    const R = body.radius + SHIP_RADIUS + 0.25;
    const up = this.ship.landed.angle;
    m.ref = body.index;
    m.x = Math.cos(up) * R;
    m.y = Math.sin(up) * R;
    m.vx = 0;
    m.vy = 0;
    m.gt = NaN;
    this.ship.mode = 'flying';
    this.dirty = true;
    this.thrustedSinceRef = true;
    this.navigator.timer = 0;
    this.events.emit('liftoff', { body });
  }

  placeLanded(body, angle) {
    const m = this.ship.motion;
    m.ref = body.index;
    const R = body.radius + SHIP_RADIUS;
    m.x = Math.cos(angle) * R;
    m.y = Math.sin(angle) * R;
    m.vx = 0;
    m.vy = 0;
    m.gt = NaN;
    this.ship.mode = 'landed';
    this.ship.landed = { body: body.id, angle };
    this.ship.spin = 0;
    this.dirty = true;
  }

  handleContact(contact) {
    const body = this.system.bodies[contact.body];
    const ship = this.ship;
    if (body.kind === 'star') {
      this.destroy(body.type === 'blackhole' ? `Fell into ${body.name}` : `Burned up in ${body.name}`);
      return;
    }
    if (!body.landable) {
      this.destroy(`Crushed in the depths of ${body.name}`);
      return;
    }
    const normal = Math.atan2(contact.ny, contact.nx);
    const tilt = wrapAngle(ship.angle - normal);
    const limits = body.kind === 'station' ? dockingLimits(this.stats.legs) : landingLimits(this.stats.legs);
    const result = gradeTouchdown(contact.vn, contact.vt, tilt, limits);
    const speed = contact.speed;
    if (result.grade === 'fatal') {
      this.destroy(`${body.kind === 'station' ? 'Slammed into' : 'Hard landing on'} ${body.name} at ${Math.round(speed)} m/s`);
      return;
    }
    if (result.damage) this.damage(result.damage, `Rough landing on ${body.name}`);
    if (this.status !== 'playing') return;
    this.ship.motion.t = contact.t;
    this.ship.booster = 0;
    this.placeLanded(body, normal);
    ship.power = 0;
    ship.thrusting = false;
    this.engineLatch = true;
    this.autopilot = null;
    this.flightStats.landings++;
    this.navigator.timer = 0;
    this.events.emit('landed', { body, grade: result.grade, damage: result.damage, cause: result.cause, speed, vn: contact.vn, vt: contact.vt, tilt });
  }

  referenceChanged(from, to) {
    const bodies = this.system.bodies;
    const eph = this.cache.at(this.ship.motion.t);
    const m = this.ship.motion;
    const speed = Math.hypot(eph.vx[m.ref] + m.vx, eph.vy[m.ref] + m.vy);
    const planetOf = (i) => (bodies[i].kind === 'moon' ? bodies[i].parentIndex : i);
    const isWorld = (i) => ['planet', 'moon'].includes(bodies[i].kind);
    // Gravity assist: speed gained relative to the star by swinging past a
    // planet without touching the engine.
    if (isWorld(to) && !isWorld(from)) {
      this.soiEntry = { planet: planetOf(to), speed };
      this.thrustedSinceRef = false;
    } else if (!isWorld(to) && this.soiEntry && planetOf(from) === this.soiEntry.planet) {
      const gain = speed - this.soiEntry.speed;
      if (!this.thrustedSinceRef && gain > 25) {
        const bonus = Math.round(gain * (1 + this.system.tier * 0.5));
        this.assistBonus += bonus;
        this.events.emit('assist', { gain, bonus, body: bodies[this.soiEntry.planet] });
      }
      this.soiEntry = null;
    }
    this.events.emit('reference', { body: bodies[to] });
  }

  applyHazards(dt) {
    const m = this.ship.motion;
    const eph = this.cache.at(m.t);
    const h = hazardRates(this.system, eph, eph.x[m.ref] + m.x, eph.y[m.ref] + m.y, eph.vx[m.ref] + m.vx, eph.vy[m.ref] + m.vy, this.stats, this.hazard);
    const rate = h.heat + h.aero + h.radiation + h.tidal;
    if (rate > 0) {
      const worst = Math.max(h.heat, h.aero, h.radiation, h.tidal);
      const cause = worst === h.tidal ? 'Torn apart by tides' : worst === h.radiation ? 'Cooked by radiation' : worst === h.aero ? 'Burned up in an atmosphere' : 'Melted by the heat';
      this.damage(rate * dt, cause);
    }
    if (h.debrisRate > 0 && this.rng.next() < h.debrisRate * dt) {
      this.ship.spin += this.rng.range(-0.6, 0.6);
      this.events.emit('debris', {});
      this.damage(h.debrisHit, 'Shredded by debris');
    }
  }

  /** With a ram scoop, skimming a gas giant's cloud tops fills the tank. */
  applyScoop(dt) {
    const m = this.ship.motion;
    const body = this.body;
    const skimming =
      this.stats.scoop && body.type === 'gas' && this.ship.fuel < this.stats.fuelMax && Math.hypot(m.x, m.y) < body.atmo.top && Math.hypot(m.vx, m.vy) > 40;
    if (skimming) this.ship.fuel = Math.min(this.stats.fuelMax, this.ship.fuel + SCOOP_RATE * dt);
    if (skimming && !this.scooping) this.events.emit('scoop', { body });
    this.scooping = skimming;
  }

  damage(amount, cause) {
    if (this.status !== 'playing') return;
    this.ship.hull -= amount;
    if (amount >= 1) this.events.emit('damage', { amount, cause });
    if (this.ship.hull <= 0) this.destroy(cause);
  }

  destroy(cause) {
    if (this.status !== 'playing') return;
    this.ship.hull = 0;
    this.ship.mode = 'dead';
    this.ship.power = 0;
    this.ship.rcs = 0;
    this.status = 'dying';
    this.statusTimer = 2.4;
    this.autopilot = null;
    this.deathCause = cause;
    this.recordRunEnd(cause);
    this.events.emit('destroyed', { cause });
  }

  recordRunEnd(cause) {
    this.previousBest = this.save.best;
    this.save.best = Math.max(this.save.best, this.score);
    this.save.runs++;
    this.save.wreck = { name: this.shipName, sector: this.system.tier, system: this.system.name, cause };
    this.persist(this.save);
  }

  summary() {
    return {
      cause: this.deathCause,
      score: this.score,
      best: this.save.best,
      newBest: this.score > this.previousBest && this.score > 0,
      ship: this.shipName,
      missions: this.flightStats.missions,
      jumps: this.flightStats.jumps,
      deepest: this.flightStats.deepest,
      landings: this.flightStats.landings,
      time: this.playTime,
    };
  }

  // ------------------------------------------------------------- prediction

  updatePrediction(dt) {
    this.predictTimer -= dt;
    if (!this.dirty && this.predictTimer > 0) return;
    this.predictTimer = 0.2;
    this.dirty = false;
    const traj = this.trajectory;
    if (this.ship.mode !== 'flying') {
      traj.n = 0;
      traj.impact = null;
      return;
    }
    predict(this.system, this.ship.motion, this.predictCache, traj, this.stats.horizon, {
      hazard: accumulateHazards(this.system, this.predictCache, this.stats),
    });
  }

  // ----------------------------------------------------------------- jumps

  /** Conditions for the jump drive, in the order the player can fix them. */
  jumpCheck(target) {
    const m = this.ship.motion;
    const eph = this.cache.at(m.t);
    const x = eph.x[m.ref] + m.x;
    const y = eph.y[m.ref] + m.y;
    const vx = eph.vx[m.ref] + m.vx;
    const vy = eph.vy[m.ref] + m.vy;
    const r = Math.hypot(x, y);
    const ly = this.galaxy.distance(this.systemId, target.to);
    const outward = (x * vx + y * vy) / r;
    const mu = this.system.bodies.filter((b) => b.kind === 'star').reduce((s, b) => s + b.mu, 0);
    const escaping = (vx * vx + vy * vy) / 2 - mu / r > 0;
    const bearing = this.galaxy.bearing(this.systemId, target.to);
    const window = Math.abs(wrapAngle(Math.atan2(y, x) - bearing));
    const aligned = window < JUMP_WINDOW;
    const cost = this.jumpCost(ly, aligned, this.ship.fuel);
    let problem = null;
    if (ly > this.stats.range + 0.01) problem = `out of range (${ly.toFixed(1)} ly, drive reaches ${this.stats.range} ly)`;
    else if (this.ship.fuel < cost) problem = `needs ${cost} m/s of fuel`;
    else if (!escaping || outward <= 0) problem = 'burn outward to reach escape speed';
    return { ly, cost, r, outward, escaping, window, aligned, bearing, problem };
  }

  /**
   * Half price through the gold arc. Off it the full price, but a tank short of
   * that is not turned away: it gives what it has above a small reserve, and
   * never less than the gold-arc price.
   */
  jumpCost(ly, aligned, fuel = Infinity) {
    const gold = Math.round(ly * JUMP_FUEL_PER_LY * 0.5);
    if (aligned) return gold;
    const full = Math.round(ly * JUMP_FUEL_PER_LY);
    return Math.round(Math.min(full, Math.max(gold, fuel - JUMP_RESERVE)));
  }

  /**
   * The drive engages by itself: beyond the jump ring, on an escape path, with
   * another system as the target. It spools up first, so the pilot can still
   * call it off by braking or picking another target.
   */
  checkJump(dt) {
    this.jumpHint = null;
    const target = this.ship.mode === 'flying' && this.status === 'playing' ? this.resolveTarget() : null;
    const m = this.ship.motion;
    const eph = this.cache.at(m.t);
    const r = Math.hypot(eph.x[m.ref] + m.x, eph.y[m.ref] + m.y);
    if (target?.kind !== 'system' || r < this.system.jumpRadius) {
      this.jumpCharge = 0;
      return;
    }
    const check = this.jumpCheck(target);
    if (check.problem) {
      this.jumpHint = `Jump drive: ${check.problem}`;
      this.jumpCharge = 0;
      return;
    }
    if (this.jumpCharge === 0) this.events.emit('jumpCharge', { name: this.galaxy.system(target.to).name, cost: check.cost });
    this.jumpCharge += dt / JUMP_CHARGE;
    if (this.jumpCharge >= 1) this.startJump(target.to, check);
  }

  startJump(to, check) {
    this.ship.fuel -= check.cost;
    this.jumpCharge = 0;
    this.status = 'jumping';
    this.statusTimer = 3.2;
    const m = this.ship.motion;
    const eph = this.cache.at(m.t);
    this.jump = { from: this.systemId, to, ly: check.ly, aligned: check.aligned };
    this.autopilot = null;
    this.ship.power = 0;
    this.ship.rcs = 0;
    this.events.emit('jumpStart', { to, name: this.galaxy.system(to).name, ly: check.ly, cost: check.cost, aligned: check.aligned });
  }

  arrive() {
    const { from, to } = this.jump;
    this.systemId = to;
    this.visited.add(to);
    this.flightStats.jumps++;
    const system = this.galaxy.system(to);
    this.enterSystem(system);
    this.missions.populate(system);
    this.flightStats.deepest = Math.max(this.flightStats.deepest, system.tier);

    const { x, y, vx, vy, heading } = this.arrivalCourse(system);
    const m = this.ship.motion;
    const eph = this.cache.at(m.t);
    m.ref = system.root;
    m.x = x - eph.x[m.ref];
    m.y = y - eph.y[m.ref];
    m.vx = vx - eph.vx[m.ref];
    m.vy = vy - eph.vy[m.ref];
    m.gt = NaN;
    setReference(m, eph, system.referenceAt(x, y, eph, system.root));
    this.ship.angle = heading;
    this.ship.spin = 0;
    this.ship.mode = 'flying';
    this.clock = m.t;
    this.status = 'playing';
    this.dirty = true;
    this.soiEntry = null;
    this.snapshot();
    this.events.emit('arrived', { system, from });
    this.missions.onArrive(system);
    this.updateTarget();
  }

  /**
   * Where the drive drops the ship. It homes on what the pilot came for: a
   * short flight away, moving with it, on a closing course. A system that is
   * only a stop on the way is entered at the jump ring, already heading on.
   */
  arrivalCourse(system) {
    const goal = this.resolveSpec(this.targetSpec()) ?? this.landmark(system);
    const mu = system.bodies.filter((b) => b.kind === 'star').reduce((s, b) => s + b.mu, 0);
    const t = this.ship.motion.t;
    const eph = this.cache.at(t);
    let fallback = null;
    const open = (course) => {
      fallback ??= course;
      return this.clearSpace(system, eph, course.x, course.y) && this.openCourse(system, course, goal);
    };
    if (goal.kind === 'system') {
      // Passing through: out on the jump ring, heading for the next star, at
      // the nearest point to that bearing with nothing in the way.
      const bearing = this.galaxy.bearing(system.id, goal.to);
      for (const reach of RING_REACHES) {
        for (const offset of RING_ANGLES) {
          const r = system.jumpRadius * reach;
          const speed = Math.max(Math.sqrt((2 * mu) / r) * 1.15, 220);
          const course = { x: Math.cos(bearing + offset) * r, y: Math.sin(bearing + offset) * r, vx: Math.cos(bearing) * speed, vy: Math.sin(bearing) * speed, heading: bearing };
          if (open(course)) return course;
        }
      }
      return fallback;
    }
    const at = this.targetState(goal, t, {});
    // Come in from the side away from the star, in open space, on a course
    // that leaves time to act: arriving should never be a trap.
    const outward = Math.atan2(at.y, at.x);
    const side = this.rng.sign();
    for (const reach of ARRIVAL_REACHES) {
      for (const offset of ARRIVAL_ANGLES) {
        const x = at.x + Math.cos(outward + side * offset) * ARRIVAL_DISTANCE * reach;
        const y = at.y + Math.sin(outward + side * offset) * ARRIVAL_DISTANCE * reach;
        const heading = Math.atan2(at.y - y, at.x - x);
        const course = { x, y, vx: at.vx + Math.cos(heading) * ARRIVAL_SPEED, vy: at.vy + Math.sin(heading) * ARRIVAL_SPEED, heading };
        if (open(course)) return course;
      }
    }
    return fallback;
  }

  /** True if coasting along an arrival course meets nothing for a while. */
  openCourse(system, course, goal) {
    const t = this.ship.motion.t;
    const eph = this.cache.at(t);
    const m = createMotion();
    m.t = t;
    m.ref = system.root;
    m.x = course.x - eph.x[m.ref];
    m.y = course.y - eph.y[m.ref];
    m.vx = course.vx - eph.vx[m.ref];
    m.vy = course.vy - eph.vy[m.ref];
    setReference(m, eph, system.referenceAt(course.x, course.y, eph, system.root));
    const path = predict(system, m, this.predictCache, new Trajectory(), ARRIVAL_GRACE + 6);
    // Running into the destination itself is fine, if not too soon.
    if (path.impact && (path.impact.body !== goal.bodyIndex || path.impact.t - t < ARRIVAL_GRACE)) return false;
    // Nor may it run through a star's heat on the way.
    return system.bodies.every((star) => {
      if (star.kind !== 'star' || !star.heat || star.index === goal.bodyIndex) return true;
      for (let i = 0; i < path.n; i++) {
        const sky = this.predictCache.at(path.t[i]);
        if (Math.hypot(path.x[i] - sky.x[star.index], path.y[i] - sky.y[star.index]) < star.heat.radius) return false;
      }
      return true;
    });
  }

  /** Open space: outside every sphere of influence and away from hazards. */
  clearSpace(system, eph, x, y) {
    for (const b of system.bodies) {
      if (b.kind === 'barycenter') continue;
      const d = Math.hypot(x - eph.x[b.index], y - eph.y[b.index]);
      if (b.kind === 'star') {
        if (d < Math.max(b.heat?.radius ?? 0, b.tidal?.radius ?? 0, b.disk?.r2 ?? 0, b.radius) + 900) return false;
      } else if (b.mu && d < b.soi + 250) return false;
    }
    return !system.belts.some((belt) => {
      const r = Math.hypot(x, y);
      return r > belt.r1 - 200 && r < belt.r2 + 200;
    });
  }

  /** Somewhere worth arriving at when there is no target in the system. */
  landmark(system) {
    const body = system.bodies.find((b) => b.station) ?? system.bodies.find((b) => b.kind === 'planet') ?? system.bodies[0];
    return this.resolveSpec({ system: system.id, body: body.id });
  }

  // ---------------------------------------------------------------- target

  setTarget(target) {
    this.target = target;
    this.cachedTarget = undefined;
    this.navigator?.reset();
    this.events.emit('target', { target });
  }

  /** The pilot picked somewhere else to go. */
  chooseTarget(target) {
    if (this.autopilot?.kind === 'approach') this.stopAid('new target');
    this.setTarget(target);
  }

  /** Tab: step through the missions. */
  nextTarget() {
    const list = this.missions.active;
    if (!list.length) return;
    const i = this.target?.type === 'mission' ? list.findIndex((m) => m.id === this.target.id) : -1;
    const next = list[(i + 1) % list.length];
    this.chooseTarget({ type: 'mission', id: next.id });
  }

  targetSpec() {
    const t = this.target;
    if (!t) return null;
    if (t.type === 'mission') {
      const mission = this.missions.get(t.id);
      return mission ? this.missions.stageTarget(mission) : null;
    }
    return t.spec;
  }

  /**
   * The navigation target in the current system: where to fly now. Targets in
   * other systems resolve to the next jump on the way there.
   */
  resolveTarget() {
    if (this.cachedTarget !== undefined && this.cachedKey === this.targetKey()) return this.cachedTarget;
    this.cachedKey = this.targetKey();
    const spec = this.targetSpec();
    this.cachedTarget = this.resolveSpec(spec);
    if (this.cachedTarget) this.cachedTarget.warn = this.shieldAdvice(spec.system);
    return this.cachedTarget;
  }

  targetKey() {
    const t = this.target;
    if (!t) return '';
    const stage = t.type === 'mission' ? this.missions.get(t.id)?.stage : '';
    const tank = `${Math.floor(this.ship.fuel / FUEL_STEP)}${this.ship.mode}${this.levels.rad}`;
    return `${t.type}:${t.id ?? ''}:${stage}:${this.systemId}:${this.stats.range}:${tank}:${this.system.version}:${JSON.stringify(t.spec ?? '')}`;
  }

  resolveSpec(spec) {
    if (!spec) return null;
    if (spec.system !== this.systemId) {
      const route = this.galaxy.route(this.systemId, spec.system, this.stats.range);
      if (!route) return this.detourToShipyard(spec);
      const to = route[0];
      const next = this.galaxy.system(to);
      const pump = this.detourToFuel(spec, this.galaxy.distance(this.systemId, to));
      if (pump) return pump;
      return {
        kind: 'system',
        to,
        final: spec.system,
        hops: route.length,
        name: `${next.name} system`,
        spec,
      };
    }
    if (!spec.body) return null;
    const body = this.system.body(spec.body);
    if (!body || body.removed) return null;
    const surface = spec.angle !== undefined && spec.angle !== null;
    const stationName = surface && body.station && spec.station ? body.station.name : null;
    let kind = 'body';
    // A tail is a place beside its comet, not the comet itself.
    if (spec.tail) kind = 'tail';
    else if (surface) kind = 'surface';
    else if (body.kind === 'station') kind = 'station';
    else if (body.kind === 'derelict' || body.kind === 'leviathan') kind = 'object';
    const plain = body.kind === 'station' ? body.station.name : body.name;
    const name = spec.name ?? stationName ?? (spec.tail ? `Tail of ${plain}` : plain);
    return { kind, body, bodyIndex: body.index, angle: spec.angle, name, spec };
  }

  /**
   * Not enough in the tank for the next jump: aim for the nearest fuel first.
   * On the ground it also allows for the burn out of the system.
   */
  detourToFuel(spec, ly) {
    const ship = this.ship;
    // In flight the step is added so a stale answer can never be short of the price.
    const needed = ship.mode === 'landed' ? this.jumpCost(ly, false) + 200 : this.jumpCost(ly, true) + FUEL_STEP;
    if (ship.fuel >= Math.min(needed, this.stats.fuelMax)) return null;
    const m = ship.motion;
    const eph = this.cache.at(m.t);
    const x = eph.x[m.ref] + m.x;
    const y = eph.y[m.ref] + m.y;
    let best = null;
    let near = Infinity;
    for (const body of this.system.bodies) {
      if (!body.station?.offers.includes('fuel')) continue;
      const d = Math.hypot(eph.x[body.index] - x, eph.y[body.index] - y);
      if (d < near) {
        near = d;
        best = body;
      }
    }
    if (!best) return null;
    const local = this.resolveSpec({ system: this.systemId, body: best.id, angle: best.kind === 'station' ? undefined : best.station.padAngle, station: true });
    return { ...local, need: { label: 'fuel', at: best.station.name }, spec };
  }

  /**
   * The destination is beyond the jump drive: aim for the nearest shipyard that
   * sells a longer one instead, however many jumps away, and say so.
   */
  detourToShipyard(spec) {
    const next = this.levels.drive + 1;
    const drive = UPGRADES.drive.levels[next];
    const shop = drive && this.galaxy.nearest(this.systemId, this.stats.range,
      (system) => system.bodies.find((body) => sells(body.station, 'drive', next)));
    if (!shop) {
      return { kind: 'system', to: spec.system, final: spec.system, unreachable: true, name: `${this.galaxy.system(spec.system).name} system`, need: null, spec };
    }
    const need = { label: drive.label, price: drive.price, at: shop.found.station.name };
    if (shop.id !== this.systemId) {
      const to = shop.path[0];
      need.at += ` in ${this.galaxy.system(shop.id).name}`;
      const pump = this.detourToFuel(spec, this.galaxy.distance(this.systemId, to));
      return pump ?? { kind: 'system', to, final: spec.system, hops: shop.path.length, name: `${this.galaxy.system(to).name} system`, need, spec };
    }
    const body = shop.found;
    const local = this.resolveSpec({ system: this.systemId, body: body.id, angle: body.kind === 'station' ? undefined : body.station.padAngle, station: true });
    return { ...local, need, spec };
  }

  /**
   * A pulsar cooks a bare hull within minutes. Before the ship goes to one, say
   * what would help and where it is sold; going without is the pilot's choice.
   */
  shieldAdvice(destination) {
    if (this.levels.rad > 0 || !this.galaxy.system(destination).hazards.includes('pulsar')) return null;
    const shop = this.galaxy.nearest(this.systemId, this.stats.range,
      (system) => system.bodies.find((body) => sells(body.station, 'rad', 1)));
    if (!shop) return null;
    const elsewhere = shop.id === this.systemId ? '' : ` in ${this.galaxy.system(shop.id).name}`;
    const { label, price } = UPGRADES.rad.levels[1];
    return { label, price, at: `${shop.found.station.name}${elsewhere}` };
  }

  /** World position (and velocity) of a resolved target at time t. */
  targetState(target, t, out = {}, cache = this.queryCache) {
    if (!target) return null;
    if (target.kind === 'system') {
      const bearing = this.galaxy.bearing(this.systemId, target.to);
      const r = this.system.jumpRadius;
      out.x = Math.cos(bearing) * r;
      out.y = Math.sin(bearing) * r;
      out.vx = 0;
      out.vy = 0;
      return out;
    }
    const eph = cache.at(t);
    const i = target.bodyIndex;
    if (target.kind === 'tail') return cometTailPoint(target.body, eph, out);
    let x = eph.x[i];
    let y = eph.y[i];
    if (target.kind === 'surface') {
      const R = target.body.radius;
      x += Math.cos(target.angle) * R;
      y += Math.sin(target.angle) * R;
    }
    out.x = x;
    out.y = y;
    out.vx = eph.vx[i];
    out.vy = eph.vy[i];
    return out;
  }

  /** Switches away from a finished or reached target. */
  updateTarget() {
    const t = this.target;
    if (t?.type === 'mission' && !this.missions.get(t.id)) {
      this.setTarget({ type: 'mission', id: this.missions.main.id });
      return;
    }
    if (!t) {
      this.setTarget({ type: 'mission', id: this.missions.main.id });
      return;
    }
    if (t.type === 'place' && this.reached(this.resolveTarget(), t.spec)) {
      this.events.emit('reached', { name: this.resolveTarget()?.name ?? `the ${this.system.name} system` });
      this.setTarget({ type: 'mission', id: this.missions.main.id });
    }
  }

  reached(target, spec) {
    if (spec.system !== this.systemId) return false;
    // A chosen star is reached on arrival; a vanished body leaves nothing to fly to.
    if (!spec.body || !target) return true;
    const body = target.body;
    const landed = this.landedBody;
    if (landed === body) return true;
    const eph = this.cache.at(this.ship.motion.t);
    const m = this.ship.motion;
    const dx = eph.x[m.ref] + m.x - eph.x[body.index];
    const dy = eph.y[m.ref] + m.y - eph.y[body.index];
    const d = Math.hypot(dx, dy);
    if (target.kind === 'object') return d < 60;
    if (body.kind === 'planet' && !body.landable) return m.ref === body.index && d < body.radius * 2.2;
    if (body.kind === 'star') return d < body.radius * 3;
    return false;
  }

  // -------------------------------------------------------------- autopilot

  toggleAid(kind) {
    const owned = { orbit: this.stats.orbitAssist, land: this.stats.autoland, approach: this.stats.approach }[kind];
    if (!owned) return;
    if (this.autopilot?.kind === kind) {
      this.stopAid('switched off');
      return;
    }
    if (kind === 'land' && (this.ship.mode !== 'flying' || !this.body.landable || !this.body.mu)) {
      this.events.emit('aidRefused', { text: 'Landing computer needs a solid world below' });
      return;
    }
    if (kind === 'orbit' && !this.body.mu) return;
    if (kind === 'approach') {
      const target = this.resolveTarget();
      if (!target || target.kind === 'system' || this.ship.mode !== 'flying') {
        this.events.emit('aidRefused', { text: 'Rendezvous computer needs a nearby target in flight' });
        return;
      }
      const m = this.ship.motion;
      const eph = this.cache.at(m.t);
      const goal = this.targetState(target, m.t, {});
      if (Math.hypot(goal.x - eph.x[m.ref] - m.x, goal.y - eph.y[m.ref] - m.y) > RENDEZVOUS_RANGE) {
        this.events.emit('aidRefused', { text: `Rendezvous computer: get within ${RENDEZVOUS_RANGE} m of the target first` });
        return;
      }
    }
    this.autopilot = { kind, memory: {}, status: '' };
    this.events.emit('aidOn', { kind });
  }

  stopAid(reason) {
    if (!this.autopilot) return;
    const kind = this.autopilot.kind;
    this.autopilot = null;
    this.events.emit('aidOff', { kind, reason });
  }

  runAutopilot(eph) {
    const ship = this.ship;
    const m = ship.motion;
    const { kind, memory } = this.autopilot;
    // The landing computer stays with the world it was switched on over.
    if (kind === 'land') memory.body ??= m.ref;
    const body = kind === 'land' ? this.system.bodies[memory.body] : this.body;
    const i = body.index;
    const state = {
      x: eph.x[m.ref] + m.x - eph.x[i],
      y: eph.y[m.ref] + m.y - eph.y[i],
      vx: eph.vx[m.ref] + m.vx - eph.vx[i],
      vy: eph.vy[m.ref] + m.vy - eph.vy[i],
      mu: body.mu,
      radius: body.radius,
      atmoTop: body.atmo?.top ?? body.heat?.radius ?? body.radius,
      soi: body.soi,
      accel: this.stats.accel,
      angle: ship.angle,
    };
    let out;
    if (kind === 'land' && Math.hypot(state.x, state.y) > body.soi * 1.3) {
      this.stopAid('the ground is out of reach');
      return null;
    }
    if (kind === 'orbit') out = circularise(state, memory);
    else if (kind === 'land') out = autoland(state, memory);
    else {
      // Finish the trip it was asked for, even if arriving changes the target.
      const target = (memory.target ??= this.resolveTarget());
      if (!target || target.kind === 'system' || target.body.removed) {
        this.stopAid('nothing to fly to');
        return null;
      }
      const goal = this.targetState(target, m.t, {}, this.cache);
      const b = target.body;
      let standoff = 30;
      if (target.kind === 'station') standoff = b.radius + SHIP_RADIUS - 3;
      if (target.kind === 'body') standoff = b.radius * 1.6 + 60;
      if (target.kind === 'surface') {
        goal.x += Math.cos(target.angle) * 120;
        goal.y += Math.sin(target.angle) * 120;
        standoff = 30;
      }
      const x = eph.x[m.ref] + m.x;
      const y = eph.y[m.ref] + m.y;
      const pull = this.system.gravity(x, y, eph, {});
      const vx = eph.vx[m.ref] + m.vx;
      const vy = eph.vy[m.ref] + m.vy;
      out = rendezvous({
        dx: goal.x - x,
        dy: goal.y - y,
        dvx: vx - goal.vx,
        dvy: vy - goal.vy,
        gx: pull.x - eph.ax[target.bodyIndex],
        gy: pull.y - eph.ay[target.bodyIndex],
        accel: this.stats.accel,
        angle: ship.angle,
        standoff,
        hold: target.kind === 'surface' || target.kind === 'body',
        // The destination is no obstacle, unless the place is only beside it.
        obstacles: this.system.solids.filter((i) => i !== target.bodyIndex || target.kind === 'surface' || target.kind === 'tail').map((i) => {
          const o = this.system.bodies[i];
          return {
            x: eph.x[i] - x,
            y: eph.y[i] - y,
            dvx: vx - eph.vx[i],
            dvy: vy - eph.vy[i],
            gx: pull.x - eph.ax[i],
            gy: pull.y - eph.ay[i],
            r: Math.max(o.solidRadius + 50, o.heat?.radius ?? 0, o.tidal?.radius ?? 0),
            circled: (target.kind === 'object' || target.kind === 'station') && b.parent === o.id,
          };
        }),
      }, memory);
    }
    this.autopilot.status = out.status;
    if (out.done) {
      this.autopilot = null;
      this.events.emit('aidDone', { kind, status: out.status });
      return null;
    }
    return out;
  }

  // ---------------------------------------------------------------- station

  fuelPrice(station) {
    return 0.09 * station.priceFactor;
  }

  repairPrice(station) {
    return 3.5 * station.priceFactor;
  }

  refuelQuote(station) {
    const need = this.stats.fuelMax - this.ship.fuel;
    const full = Math.ceil(need * this.fuelPrice(station));
    const cost = Math.min(full, Math.floor(this.money));
    const amount = full > 0 ? Math.min(need, cost / this.fuelPrice(station)) : 0;
    return { need, cost, amount, full };
  }

  repairQuote(station) {
    const need = this.stats.hullMax - this.ship.hull;
    const full = Math.ceil(need * this.repairPrice(station));
    const cost = Math.min(full, Math.floor(this.money));
    const amount = full > 0 ? Math.min(need, cost / this.repairPrice(station)) : 0;
    return { need, cost, amount, full };
  }

  refuel() {
    const here = this.currentStation();
    if (!here?.station.offers.includes('fuel')) return false;
    const q = this.refuelQuote(here.station);
    if (q.cost <= 0 && q.need > 0) return false;
    this.money -= q.cost;
    this.ship.fuel = Math.min(this.stats.fuelMax, this.ship.fuel + q.amount);
    this.events.emit('bought', { what: 'fuel' });
    return true;
  }

  repair() {
    const here = this.currentStation();
    if (!here?.station.offers.includes('repair')) return false;
    const q = this.repairQuote(here.station);
    if (q.cost <= 0 && q.need > 0) return false;
    this.money -= q.cost;
    this.ship.hull = Math.min(this.stats.hullMax, this.ship.hull + q.amount);
    this.events.emit('bought', { what: 'repair' });
    return true;
  }

  /** Upgrades on sale here: the next level of each stocked line. */
  shopList() {
    const here = this.currentStation();
    if (!here?.station.offers.includes('shipyard')) return [];
    return here.station.stock.map((entry) => {
      const [key, max] = entry.split(':');
      const next = this.levels[key] + 1;
      const level = next <= Number(max) ? UPGRADES[key].levels[next] : null;
      return { key, name: UPGRADES[key].name, next, level, max: Number(max), owned: this.levels[key] };
    });
  }

  buyUpgrade(key) {
    const item = this.shopList().find((i) => i.key === key);
    if (!item?.level || this.money < item.level.price) return false;
    this.money -= item.level.price;
    this.setLevel(key, item.next);
    this.events.emit('bought', { what: key, label: item.level.label });
    return true;
  }

  /**
   * Why an upgrade cannot be sold right now, or null if it can. Any station
   * takes parts, so that a pilot short of cash can always pay for fuel.
   */
  sellProblem(key) {
    if (this.levels[key] <= 0) return 'not fitted';
    if (!this.currentStation()) return 'only at a station';
    if (key === 'engine') {
      const body = this.landedBody;
      const g = body.mu / (body.radius * body.radius);
      const weaker = computeStats({ ...this.levels, engine: this.levels.engine - 1 }).accel;
      if (weaker < g * 1.1 + 2) return 'you could not take off without it';
    }
    if (key === 'drive' && !this.canReplaceDrive()) return 'no shipyard would be in reach without it';
    return null;
  }

  /**
   * With the drive one step shorter, can the ship still get to a shipyard that
   * sells it again? If not, selling it would strand the pilot for good.
   */
  canReplaceDrive() {
    const level = this.levels.drive;
    const key = `${this.systemId}:${level}`;
    if (this.replacement?.key !== key) {
      const range = UPGRADES.drive.levels[level - 1].range;
      const seller = this.galaxy.nearest(this.systemId, range,
        (system) => system.bodies.find((body) => sells(body.station, 'drive', level)));
      this.replacement = { key, found: !!seller };
    }
    return this.replacement.found;
  }

  sellUpgrade(key) {
    if (this.sellProblem(key)) return false;
    const value = sellValue(key, this.levels[key]);
    this.money += value;
    this.setLevel(key, this.levels[key] - 1);
    this.events.emit('sold', { what: key, value });
    return true;
  }

  setLevel(key, level) {
    const before = this.stats;
    this.levels[key] = level;
    this.stats = computeStats(this.levels);
    this.ship.hull = clamp(this.ship.hull + Math.max(0, this.stats.hullMax - before.hullMax), 0, this.stats.hullMax);
    this.ship.fuel = clamp(this.ship.fuel, 0, this.stats.fuelMax);
    this.cachedTarget = undefined;
    this.dirty = true;
    if (this.autopilot && !this.stats[{ orbit: 'orbitAssist', land: 'autoland', approach: 'approach' }[this.autopilot.kind]]) this.autopilot = null;
  }

  earn(amount) {
    this.money += amount;
    this.score += amount;
  }
}
