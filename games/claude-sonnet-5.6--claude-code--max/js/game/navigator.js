// The navigation computer. It looks at the target and the flight path and
// suggests the next thing to do, usually "burn this way by this much". It never
// touches the controls.
//
// Simple situations (climb out, brake, land, orbit) are rules. Transfers are
// solved: find the change of velocity that makes the coasting path, gravity and
// moving bodies included, pass the target after a chosen flight time. The
// solver is a generator advanced one trial path per frame, so it never stalls
// the game, and several flight times compete for the cheapest sensible one.

import { wrapAngle, clamp } from '../core/math.js';
import { EphemerisCache } from '../world/system.js';
import { createMotion, copyMotion, step, worldState, SHIP_RADIUS } from '../sim/physics.js';
import { IGNITION_POWER, RAMP_PER_SECOND } from '../sim/ship.js';
import { landingLimits } from '../sim/landing.js';
import { hazardRates } from '../sim/hazards.js';
import { brakingProfile } from './readouts.js';
import { orbitElements } from '../sim/orbit.js';
import { lambert } from '../sim/lambert.js';
import { JUMP_CHARGE, JUMP_WINDOW } from './game.js';

const SOLVER_DT = 1 / 20;
const RULES_EVERY = 0.12; // seconds between rule updates
const LET_GO_TIME = 0.35; // what it takes to get off the key, until measured
const REACTION_TIME = 0.3; // and to start on a new call
const ROCK_SINK = 6; // closing speed on a body too small to pull the ship in
const PLOTTING = 'Plotting a course';
const SETTLE = 5; // seconds after braking before a course may ask for speed
const ITERATIONS = 4;
const probe = createMotion();

export class Navigator {
  constructor(game) {
    this.game = game;
    /** Total thrust Δv applied, so a solution can shrink as you burn. */
    this.thrustX = 0;
    this.thrustY = 0;
    this.rates = {};
    /** How long this pilot takes to let go when told to. */
    this.reaction = LET_GO_TIME;
    this.reset();
  }

  reset() {
    this.cue = null;
    this.timer = 0;
    this.job = null;
    this.solution = null; // { x, y, markX, markY, time, score }
    this.candidate = 0;
    this.cache = null;
    this.failures = 0;
    this.climbing = false;
    this.braking = false;
    this.burning = true;
    this.hopping = false;
    this.rounding = false;
    this.easing = false;
    this.letting = false;
    this.matching = false;
    this.trimming = false;
    this.waited = 0;
    this.braked = -Infinity;
    this.dest = null;
    this.bend = 0;
    this.avoiding = null; // the body being steered round
  }

  /** Called by the game whenever the engine adds velocity. */
  noteThrust(dvx, dvy) {
    this.thrustX += dvx;
    this.thrustY += dvy;
  }

  /**
   * Times how long the engine runs on after "let go", so that the next call
   * comes early enough for this pilot.
   */
  timeRelease(dt) {
    if (!this.letting) return;
    if (this.game.ship.thrusting) {
      this.late += dt;
      return;
    }
    // Holding on well past the call was meant, and says nothing about reflexes.
    if (this.late < 1.2) this.reaction = clamp(this.reaction * 0.6 + this.late * 0.4, 0.2, 0.65);
    this.letting = false;
    // Whatever is left over has to be worth turning round for.
    this.burning = this.matching = this.trimming = false;
  }

  /**
   * The smallest burn worth asking for: asking for less than this pilot can
   * give by pressing and letting go only earns a burn back the other way.
   */
  get worthwhile() {
    const r = this.reaction;
    return this.game.stats.accel * (IGNITION_POWER * r + (RAMP_PER_SECOND * r * r) / 2) * 0.8;
  }

  update(dt) {
    this.timeRelease(dt);
    if (this.job) {
      const next = this.job.next();
      if (next.done) {
        this.job = null;
        this.adopt(next.value);
        this.timer = 0;
      }
    }
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = RULES_EVERY;
    const next = this.letGo(this.guard(this.verified(this.compute())));
    // A course is usually plotted in a blink: not worth flashing a notice over
    // the climb that is still going on.
    if (next?.text === PLOTTING && this.cue?.mode === 'climb' && this.waited < 0.5) {
      this.waited += RULES_EVERY;
      return;
    }
    this.waited = 0;
    this.cue = next;
  }

  /**
   * The engine pushes on for as long as it takes to get off the key, so a burn
   * is called off that much early. Without this a small correction overshoots,
   * and the next call turns the ship round to undo it, again and again.
   */
  letGo(advice) {
    const { ship, stats } = this.game;
    if (!ship.thrusting || this.game.autopilot) {
      this.letting = false;
    } else if (!this.letting && advice?.toGo !== undefined && Math.cos(advice.angle - ship.angle) > 0.8) {
      this.letting = advice.toGo - stats.accel * ship.power * this.reaction < 1.5;
      this.late = 0;
    }
    // It stays up until the key is up, whatever the sums say in between.
    const covered = advice?.toGo !== undefined || advice?.mode === 'coast';
    return this.letting && covered ? cue('release', null, null, 'Let go of the engine') : advice;
  }

  /**
   * Burns are planned as if they were instant. Fly the real one ahead, and
   * swing the heading if it would hit something on the way.
   */
  verified(advice) {
    if (advice?.mode !== 'burn' || advice.amount === null || advice.amount < 8) return advice;
    const target = this.game.resolveTarget();
    const goal = this.dest?.index ?? null;
    const angle = this.clearPath(advice.angle, advice.amount, goal);
    if (angle !== null) return { ...advice, angle };
    // Every way of making this burn hits something. Unless a hit is coming
    // anyway, wait for the worlds to move.
    const hit = this.game.trajectory.impact;
    if (!hit || hit.t - this.game.ship.motion.t > 10) return cue('coast', null, null, 'Wait for a clear line');
    return advice;
  }

  /**
   * An impact with something we are not heading for overrides the advice: early
   * when the advice was to sit back, late when a burn is already under way.
   */
  guard(advice) {
    const game = this.game;
    if (!advice || game.ship.mode !== 'flying') return advice;
    const target = game.resolveTarget();
    const star = target && this.headingIntoStar(target, advice.mode === 'coast' ? 14 : 6);
    // A burn that is already taking the ship round it needs no second opinion.
    if (star && !(advice.mode === 'burn' && advice.text === `Go round ${star.name}`)) return this.avoidCue(star);
    const hit = game.trajectory.impact;
    // The jump takes the ship away before anything is hit: swerving for what
    // lies beyond would only spoil it.
    if (advice.leaves !== undefined && (!hit || hit.t > advice.leaves + 0.5)) {
      this.avoiding = null;
      return advice;
    }
    const held = this.holdClear(advice, target);
    if (held) return held;
    if (!hit) return advice;
    const m = game.ship.motion;
    // The jump will take the ship away first: swerving would only spoil it.
    if (game.jumpCharge > 0 && hit.t - m.t > (1 - game.jumpCharge) * JUMP_CHARGE + 0.5) return advice;
    // Climbing already deals with the world underneath, though not with others.
    if (advice.mode === 'climb' && hit.body === m.ref) return advice;
    const altitude = game.altitudeAboveRef() - SHIP_RADIUS;
    // A burn in progress is usually what fixes the path, so it gets the benefit
    // of the doubt. Braking can steer into things: allow time to get out.
    let notice = 5;
    if (advice.mode === 'coast') notice = 9;
    else if (advice.mode === 'brake') notice = Math.max(5, (hit.speed * 2) / game.stats.accel + 1.5);
    if (!target || hit.t - m.t > notice || !this.dangerous(hit, target, altitude)) return advice;
    const body = game.system.bodies[hit.body];
    // Braking that stops short of the thing is the way out: let it finish.
    if (advice.mode === 'brake' && this.canStopShort(body)) return advice;
    if (body.kind !== 'star') this.avoiding = body;
    return this.avoidCue(body);
  }

  /**
   * Once steering clear of something, see it through. Stopping as soon as the
   * path only just misses would turn the ship straight back towards it.
   */
  holdClear(advice, target) {
    const body = this.avoiding;
    if (!body) return null;
    const ours = this.game.system.bodies[body.index] === body && body !== this.dest;
    const m = this.game.ship.motion;
    const leaving = advice.mode === 'climb' && body.index === m.ref;
    const hit = this.game.trajectory.impact;
    const stillHeading = hit?.body === body.index && hit.t - m.t < 12;
    if (ours && !leaving && (stillHeading || this.passesClose(body))) return this.avoidCue(body);
    this.avoiding = null;
    return null;
  }

  passesClose(body) {
    const rel = this.relativeTo(body);
    const closing = -(rel.x * rel.vx + rel.y * rel.vy);
    if (closing <= 0) return false;
    const when = closing / (rel.vx * rel.vx + rel.vy * rel.vy);
    return when < 4 && Math.hypot(rel.x + rel.vx * when, rel.y + rel.vy * when) < body.solidRadius * 1.3 + 40;
  }

  canStopShort(body) {
    const rel = this.relativeTo(body);
    const inward = -(rel.x * rel.vx + rel.y * rel.vy) / rel.r;
    const g = body.mu / (body.radius * body.radius);
    const decel = Math.max(this.game.stats.accel * 0.9 - g, 1);
    return (inward * inward) / (2 * decel) + inward < rel.r - body.radius - SHIP_RADIUS;
  }

  compute() {
    const game = this.game;
    const ship = game.ship;
    if (ship.mode === 'dead' || game.status !== 'playing') return null;
    const target = game.resolveTarget();
    const mission = game.target?.type === 'mission' ? game.missions.get(game.target.id) : null;
    // On a detour (fuel, a better drive) the mission's own rules are on hold.
    const stage = target?.need ? null : mission?.stages[mission.stage];
    this.dest = target ? destination(target, stage) : null;
    if (ship.mode === 'landed') return this.onGround(target, stage);
    if (!target) return null;

    const m = ship.motion;
    const body = game.body;
    const r = Math.hypot(m.x, m.y) || 1;
    const altitude = body.radius > 1 ? r - body.radius - SHIP_RADIUS : Infinity;
    const up = Math.atan2(m.y, m.x);

    // A fall that started short of the mark is for the landing rules: brake.
    const vr = (m.x * m.vx + m.y * m.vy) / r;
    if (stage?.goal === 'hop' && !mission.data.high && body === target.body && vr > -6) {
      // Enough speed already: the rest of the climb is free. While the engine
      // burns, the call comes early by the time it takes to let go.
      const top = climbTop(altitude, vr, body.mu / (r * r), ship.thrusting ? game.stats.accel * ship.power : 0, ship.thrusting ? this.reaction : 0);
      if (ship.thrusting && top > stage.altitude) return cue('release', null, null, 'Let go and coast up');
      if (!ship.thrusting && vr > 0 && top > stage.altitude + 3) return cue('coast', null, null, 'Engine off. Coasting up');
      return cue('climb', up, null, `Climb above ${stage.altitude} m`);
    }
    if (stage?.goal === 'orbit' && target.body === body) return this.orbitCue(stage, mission, body);
    if (target.kind === 'system') return this.departureCue(target, body, altitude, up);

    // A world picked from the map is reached by setting down on it.
    const landing = target.kind === 'surface' || stage?.goal === 'land' || stage?.goal === 'wait' || (!stage && target.kind === 'body');
    if (landing && target.body?.landable && target.body.mu) {
      const rel = this.relativeTo(target.body);
      // Down by one of the target's moons, that moon is what needs care first.
      const byMoon = body.mu && body.parentIndex === target.body.index;
      if (body === target.body || (rel.r < target.body.soi && !byMoon)) return this.landingCue(target, stage, rel);
    }

    // Not yet clear of the world we are leaving: go up first.
    if (body.radius > 1 && body !== this.dest && body.kind !== 'star' && altitude < Math.min(60, body.radius * 0.3)) {
      return cue('climb', up, null, 'Climb clear');
    }
    return this.transferCue(target, stage);
  }

  dangerous(hit, target, altitude) {
    const body = this.game.system.bodies[hit.body];
    if (body === this.dest) return false;
    // Just off the ground every path falls back: the climb rules handle that.
    const m = this.game.ship.motion;
    const rising = m.x * m.vx + m.y * m.vy > 0;
    if (body === this.game.body && rising && altitude < Math.min(140, body.radius * 0.6)) return false;
    return !body.landable || hit.speed > landingLimits(this.game.stats.legs).safeVn;
  }

  /**
   * A star's heat kills long before its surface does, and close to one the
   * engine can barely beat its pull, so this warning comes early.
   */
  headingIntoStar(target, notice) {
    const { system, trajectory: path, ship } = this.game;
    const now = ship.motion.t;
    for (const star of system.bodies) {
      if (star.kind !== 'star' || star === target.body) continue;
      const limit = hotZone(star) * 1.05;
      // Falling fast enough that stopping short will soon be out of reach.
      const rel = this.relativeTo(star);
      const falling = -(rel.x * rel.vx + rel.y * rel.vy) / rel.r;
      const across = (rel.x * rel.vy - rel.y * rel.vx) / rel.r;
      const need = (falling * falling) / (2 * Math.max(rel.r - limit, 40)) + star.mu / (rel.r * rel.r) - (across * across) / rel.r;
      if (falling > 20 && need > this.game.stats.accel * 0.35) return star;
      let last = Infinity;
      for (let i = 0; i < path.n && path.t[i] - now < notice; i += 6) {
        const eph = this.pathCache(system).at(path.t[i]);
        const d = Math.hypot(path.x[i] - eph.x[star.index], path.y[i] - eph.y[star.index]);
        // Only while closing in: on the way out the danger is over.
        if (d < limit && d < last) return star;
        last = d;
      }
    }
    return null;
  }

  pathCache(system) {
    if (!this.cache || this.cache.system !== system) this.cache = new EphemerisCache(system);
    return this.cache;
  }

  /** Push sideways and away from a body in the way. */
  avoidCue(body) {
    const rel = this.relativeTo(body);
    const ux = rel.x / rel.r;
    const uy = rel.y / rel.r;
    const name = `Steer clear of ${body.name}`;
    if (body.kind === 'star') {
      // Too strong to push straight away from: speed sideways is what saves.
      const side = rel.x * rel.vy - rel.y * rel.vx < 0 ? -1 : 1;
      const orbit = Math.sqrt(body.mu / rel.r) * 1.15;
      const dx = -uy * side * orbit + ux * 40 - rel.vx;
      const dy = ux * side * orbit + uy * 40 - rel.vy;
      return burn(Math.atan2(dy, dx), Math.hypot(dx, dy), name);
    }
    const speed = Math.hypot(rel.vx, rel.vy) || 1;
    let nx = -rel.vy / speed;
    let ny = rel.vx / speed;
    if (nx * ux + ny * uy < 0) {
      nx = -nx;
      ny = -ny;
    }
    return cue('burn', Math.atan2(ny + uy * 0.7, nx + ux * 0.7), null, name);
  }

  onGround(target, stage) {
    const game = this.game;
    const body = game.landedBody;
    if (!target || !body) return null;
    if (target.need && target.body === body) {
      if (target.need.label === 'fuel') return cue('wait', null, null, 'Refuel here first');
      if (game.money >= target.need.price) return cue('wait', null, null, `Buy the ${target.need.label} here`);
      return cue('wait', null, null, body.station.offers.includes('jobs') ? 'Short of money: take a job here' : 'Short of money: earn more first');
    }
    if (stage?.goal === 'hop') return cue('liftoff', null, null, 'Lift off');
    if (target.body === body && (!stage || stage.goal === 'land' || stage.goal === 'wait')) {
      const off = target.kind === 'surface' ? Math.abs(wrapAngle(target.angle - game.ship.landed.angle)) * body.radius : 0;
      if (stage?.near && off > stage.near) return cue('liftoff', null, null, 'Hop closer to the beacon');
      return stage?.goal === 'wait' ? cue('wait', null, null, 'Stay put') : null;
    }
    return cue('liftoff', null, null, 'Lift off');
  }

  orbitCue(stage, mission, body) {
    if (mission.data.inOrbit) return cue('coast', null, null, 'Orbit holding. Engine off');
    const m = this.game.ship.motion;
    const r = Math.hypot(m.x, m.y);
    const ux = m.x / r;
    const uy = m.y / r;
    const dir = m.x * m.vy - m.y * m.vx < 0 ? -1 : 1;
    const floor = Math.max(body.atmo?.top ?? body.radius, body.radius + (stage.minAlt ?? 0)) + 50;
    const target = clamp(r, floor, Math.max(floor, body.soi * 0.45));
    const circ = Math.sqrt(body.mu / r);
    const climb = clamp((target - r) * 0.3, -Math.min(20, circ / 2), Math.min(40, circ * 2));
    const dx = -uy * dir * circ + ux * climb - m.vx;
    const dy = ux * dir * circ + uy * climb - m.vy;
    const amount = Math.hypot(dx, dy);
    if (r < floor - 20 && m.x * m.vx + m.y * m.vy < 10) return cue('climb', Math.atan2(uy, ux), null, 'Climb higher');
    // Orbits of small moons are slow, and need trimming more finely.
    if (amount > clamp(circ * 0.15, 3, Math.max(3, this.worthwhile))) this.trimming = true;
    else if (amount < 3) this.trimming = false;
    if (!this.trimming) return cue('coast', null, null, 'Nearly round. Engine off');
    return burn(Math.atan2(dy, dx), amount, 'Build orbit speed');
  }

  /** The ship's position and velocity relative to a body. */
  relativeTo(body) {
    const m = this.game.ship.motion;
    const eph = this.game.cache.at(m.t);
    const i = body.index;
    const x = eph.x[m.ref] + m.x - eph.x[i];
    const y = eph.y[m.ref] + m.y - eph.y[i];
    return { x, y, r: Math.hypot(x, y) || 1, vx: eph.vx[m.ref] + m.vx - eph.vx[i], vy: eph.vy[m.ref] + m.vy - eph.vy[i] };
  }

  landingCue(target, stage, rel) {
    const game = this.game;
    const body = target.body;
    const altitude = rel.r - body.radius - SHIP_RADIUS;
    const up = Math.atan2(rel.y, rel.x);
    const vr = (rel.x * rel.vx + rel.y * rel.vy) / rel.r;
    const vt = (rel.x * rel.vy - rel.y * rel.vx) / rel.r;
    const speed = Math.hypot(rel.vx, rel.vy);
    const retro = Math.atan2(rel.vy, rel.vx) + Math.PI;
    // Rising more than sliding: gravity is braking already, and "backwards"
    // would be nose down.
    const rising = vr > 1 && Math.abs(vt) < 2 * vr;
    if (vr > 6 && altitude > 30) {
      // Going up. Either it comes back by itself or it has to be slowed.
      const o = orbitElements(body.mu, rel.x, rel.y, rel.vx, rel.vy);
      if (o.energy < 0 && o.apoapsis < body.radius * 2.2) return cue('coast', null, null, 'Coasting up. Wait for the fall');
      return cue('burn', retro, speed * 0.6, 'Flying off: slow down');
    }
    const gravity = body.mu / (body.radius * body.radius);
    // A rock or a comet barely pulls: see below for how to get down on one.
    const slight = gravity < 2;
    const inOrbit = Math.abs(vr) < 8 && speed * speed > (0.55 * body.mu) / rel.r && altitude > 30;
    // Down to a speed that falls, rather than circles, at this height.
    if (inOrbit && !slight) return burn(retro, speed - Math.sqrt((0.4 * body.mu) / rel.r), 'Slow down to descend');
    const { turnTime, limit } = brakingProfile(game, body, altitude, retro, speed);
    // Left alone, would it already touch down safely? Then there is nothing to
    // brake, and one more burst could throw the ship off a light world again.
    const limits = landingLimits(game.stats.legs);
    const softAt = (sink, drift) => sink * sink + 2 * gravity * Math.max(altitude, 0) < (limits.safeVn * 0.85) ** 2 && Math.abs(drift) < limits.safeVt * 0.9;
    const soft = softAt(vr, vt);
    // Too fast for this height: brake, and keep braking until comfortably under.
    // The call to stop goes out early, by what the engine will still add while
    // the pilot gets off the key.
    const thrust = game.ship.thrusting ? game.stats.accel * game.ship.power : 0;
    const lean = game.ship.angle - up;
    const nextVr = vr + thrust * Math.cos(lean) * this.reaction;
    const nextVt = vt + thrust * Math.sin(lean) * this.reaction;
    const spent = Math.hypot(nextVr, nextVt) < limit * 0.75 || (nextVr > 1 && Math.abs(nextVt) < 2 * nextVr) || softAt(nextVr, nextVt);
    if (this.braking && (spent || rising)) this.braking = false;
    if (speed > limit && !soft && !rising && (vr < -3 || altitude < 60)) this.braking = true;
    // Coming down to land, straight back is right even if nothing looks better.
    if (this.braking) return cue('brake', (altitude > 140 ? this.clearBrake(retro, target) : null) ?? retro, speed, 'Brake now');
    // A beacon has to be reached, not just its world: drift across to it. (A
    // station pad is only worth a bonus, so the pilot is left to aim for it.)
    if (target.kind === 'surface' && stage?.near && altitude < 220) {
      const miss = wrapAngle(target.angle - up) * body.radius;
      if (Math.abs(miss) > stage.near * 0.7) {
        // Right off the ground: straight up before drifting across.
        if (altitude < 14) return cue('climb', up, null, 'Hop to the beacon');
        return this.hopCue(body, rel, miss, altitude, limit);
      }
    }
    // Waiting to fall onto a rock would take all day: stop drifting, push in.
    if (slight && altitude > 40) {
      const wx = -(rel.x / rel.r) * ROCK_SINK - rel.vx;
      const wy = -(rel.y / rel.r) * ROCK_SINK - rel.vy;
      const amount = Math.hypot(wx, wy);
      if (amount > this.worthwhile) this.easing = true;
      else if (amount < 2) this.easing = false;
      if (this.easing) return burn(Math.atan2(wy, wx), amount, 'Ease in gently');
    }
    if (rising) return cue('coast', null, null, 'Coasting up. Wait for the fall');
    if (!soft && speed > limit * 0.7 && altitude < speed * (turnTime + 3) && Math.abs(wrapAngle(retro - game.ship.angle)) > 0.35) {
      return cue('brake', retro, speed, 'Point retrograde');
    }
    if (altitude < 140) {
      // Nearly stopped or right over the ground: stand the ship upright.
      const upright = altitude < 14 || speed < 4 || soft;
      const text = altitude < 14 ? 'Upright, touch down gently' : upright ? 'Stay upright' : 'Ease down';
      return cue('descend', upright ? up : retro, null, text);
    }
    return cue('coast', null, null, 'Coast down');
  }

  /** Low flight along the ground towards a spot `miss` metres round the body. */
  hopCue(body, rel, miss, altitude, limit) {
    const ux = rel.x / rel.r;
    const uy = rel.y / rel.r;
    const vr = rel.vx * ux + rel.vy * uy;
    const vt = rel.vy * ux - rel.vx * uy;
    const top = Math.min(16, limit * 0.6);
    const alongWant = clamp(miss * 0.2, -top, top);
    const riseWant = clamp((clamp(Math.abs(miss) * 0.25, 40, 80) - altitude) * 0.5, -6, 14);
    const along = alongWant - vt;
    const rise = riseWant - vr + (0.8 * body.mu) / (rel.r * rel.r);
    const dx = -uy * along + ux * rise;
    const dy = ux * along + uy * rise;
    const amount = Math.hypot(dx, dy);
    // Start late and stop early, so the advice does not flicker.
    if (amount > 9) this.hopping = true;
    else if (amount < 4) this.hopping = false;
    if (!this.hopping) return cue('coast', null, null, 'Drifting to the beacon');
    return cue('burn', Math.atan2(dy, dx), amount, 'Drift to the beacon');
  }

  departureCue(target, body, altitude, up) {
    const game = this.game;
    if (body.kind !== 'star' && body.radius > 1 && altitude < Math.min(100, body.radius * 0.4)) {
      return cue('climb', up, null, 'Climb clear');
    }
    if (target.unreachable) return cue('coast', null, null, 'Out of jump range');
    const check = game.jumpCheck(target);
    if (game.ship.fuel < check.cost) return cue('coast', null, null, 'Not enough fuel to jump: refuel');
    // Does the coasting path already leave the system, and soon enough?
    const traj = game.trajectory;
    const ring = game.system.jumpRadius;
    const mu = starMu(game.system);
    for (let i = 0; i < traj.n; i++) {
      const r = Math.hypot(traj.x[i], traj.y[i]);
      // The drive only fires beyond the ring and on the way out.
      if (r < ring || traj.x[i] * traj.vx[i] + traj.y[i] * traj.vy[i] <= 0) continue;
      if ((traj.vx[i] ** 2 + traj.vy[i] ** 2) / 2 < mu / r) break;
      if (traj.t[i] - traj.t[0] > 45) break;
      // The drive needs a few seconds beyond the ring before anything is hit.
      if (traj.impact && traj.impact.t < traj.t[i] + JUMP_CHARGE + 2) break;
      const aligned = Math.abs(wrapAngle(Math.atan2(traj.y[i], traj.x[i]) - check.bearing)) < JUMP_WINDOW;
      const plan = cue('coast', null, null, aligned ? 'On course: gold arc' : 'On course for the jump');
      plan.leaves = traj.t[i] + JUMP_CHARGE;
      return plan;
    }
    // Burn forwards and a little outwards until the path escapes.
    const m = game.ship.motion;
    const eph = game.cache.at(m.t);
    const x = eph.x[m.ref] + m.x;
    const y = eph.y[m.ref] + m.y;
    const vx = eph.vx[m.ref] + m.vx;
    const vy = eph.vy[m.ref] + m.vy;
    const soon = traj.impact && game.system.bodies[traj.impact.body] === body ? traj.impact.t - m.t : Infinity;
    // Straight up is for the world being left. Closing fast on another from
    // well above it, turning round to climb would take too long.
    const sinking = (m.x * m.vx + m.y * m.vy) / Math.hypot(m.x, m.y);
    this.climbing = body.radius > 1 && soon < (this.climbing ? 25 : 12) && (altitude < body.radius || sinking > -20);
    if (this.climbing) return cue('climb', up, null, 'Climb clear');
    const r = Math.hypot(x, y) || 1;
    const speed = Math.hypot(vx, vy) || 1;
    const dirX = vx / speed + (x / r) * 0.6;
    const dirY = vy / speed + (y / r) * 0.6;
    const len = Math.hypot(dirX, dirY) || 1;
    const want = Math.max(Math.sqrt((2 * mu) / r) * 1.25, 330);
    const dx = (dirX / len) * want - vx;
    const dy = (dirY / len) * want - vy;
    const amount = Math.hypot(dx, dy) || 1;
    let ax = dx / amount;
    let ay = dy / amount;
    // Close to a world, never burn into it: keep the nose above the horizon.
    if (body.kind !== 'star' && body.radius > 1 && altitude < body.radius * 1.5) {
      const lift = ax * Math.cos(up) + ay * Math.sin(up);
      if (lift < 0.35) {
        ax += Math.cos(up) * (0.35 - lift) * 1.6;
        ay += Math.sin(up) * (0.35 - lift) * 1.6;
      }
    }
    return cue('burn', this.clearOfBody(Math.atan2(ay, ax)), amount, 'Burn to escape');
  }

  /**
   * The nearest heading to `angle` along which a burn of `dv` does not end in
   * a collision. It sticks with its last choice while that stays clear.
   */
  clearPath(angle, dv, goal = null) {
    for (const bend of [this.bend, 0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1]) {
      if (this.burnCollides(angle + bend, dv, goal)) continue;
      this.bend = bend;
      return angle + bend;
    }
    return null;
  }

  /**
   * Braking changes the path, and moons move: swings the braking heading if
   * slowing down on it would run into something on the way. Null if every
   * heading would.
   */
  clearBrake(angle, target) {
    for (const bend of [0, 0.4, -0.4, 0.8, -0.8]) {
      if (!this.brakeCollides(bend, target)) return angle + bend;
    }
    return null;
  }

  brakeCollides(bend, target) {
    const { system, ship, stats } = this.game;
    this.pathCache(system);
    copyMotion(ship.motion, probe);
    const goal = target.bodyIndex;
    const arriving = this.dest?.index;
    const end = probe.t + 9;
    const dt = 1 / 20;
    let turning = null;
    for (let n = 0; probe.t < end; n++) {
      const eph = this.cache.at(probe.t);
      const vx = eph.vx[probe.ref] + probe.vx - eph.vx[goal];
      const vy = eph.vy[probe.ref] + probe.vy - eph.vy[goal];
      const speed = Math.hypot(vx, vy);
      // The engine only helps once the ship has swung round.
      turning ??= probe.t + 2 * Math.sqrt(Math.abs(wrapAngle(Math.atan2(-vy, -vx) + bend - ship.angle)) / stats.turnAccel);
      if (speed > 8 && probe.t >= turning) {
        const angle = Math.atan2(-vy, -vx) + bend;
        probe.vx += Math.cos(angle) * stats.accel * dt;
        probe.vy += Math.sin(angle) * stats.accel * dt;
      }
      step(system, probe, dt, this.cache, { ignoreAll: true });
      // Arriving at the target slowly is the point; anything else is not.
      const hit = (n & 3) === 0 ? insideBody(system, this.cache, probe) : null;
      if (hit !== null && (hit !== arriving || speed > 30)) return true;
    }
    return false;
  }

  /** Heat, air friction and radiation on the hull at a point, per second. */
  exposure(m) {
    const { system, stats } = this.game;
    const eph = this.cache.at(m.t);
    const rates = hazardRates(system, eph, eph.x[m.ref] + m.x, eph.y[m.ref] + m.y, eph.vx[m.ref] + m.vx, eph.vy[m.ref] + m.vy, stats, this.rates);
    return rates.heat + rates.aero + rates.radiation + rates.tidal;
  }

  /** Flies ahead as if the burn were made now. Reaching `goal` is the idea. */
  burnCollides(angle, dv, goal = null) {
    const { system, ship, stats } = this.game;
    this.pathCache(system);
    copyMotion(ship.motion, probe);
    const end = probe.t + 30;
    // As it would really happen: the ship comes round first, then the engine
    // spools up. A second of coasting can put a moon in the way.
    const turn = Math.abs(wrapAngle(angle - ship.angle));
    const start = probe.t + (ship.thrusting ? 0 : turnTime(turn, stats) + REACTION_TIME);
    let power = ship.thrusting ? ship.power : IGNITION_POWER;
    let left = dv;
    for (let n = 0; probe.t < end; n++) {
      const dt = 1 / 20;
      if (probe.t >= start && left > 0) {
        const push = Math.min(left, stats.accel * power * dt);
        probe.vx += Math.cos(angle) * push;
        probe.vy += Math.sin(angle) * push;
        left -= push;
        power = Math.min(1, power + RAMP_PER_SECOND * dt);
      }
      step(system, probe, dt, this.cache, { ignoreAll: true });
      if (n & 1) continue;
      const hit = insideBody(system, this.cache, probe);
      if (hit !== null) return hit !== goal;
    }
    return false;
  }

  transferCue(target, stage) {
    const game = this.game;
    const m = game.ship.motion;
    const ship = worldState(m, game.cache.at(m.t), {});
    const goal = game.targetState(target, m.t, {});
    const dx = goal.x - ship.x;
    const dy = goal.y - ship.y;
    const d = Math.hypot(dx, dy) || 1;
    const rvx = ship.vx - goal.vx;
    const rvy = ship.vy - goal.vy;
    const closing = (rvx * dx + rvy * dy) / d;
    const standoff = standoffFor(target, stage);
    const accel = game.stats.accel;
    let gap = Math.max(d - standoff, 0);
    // A spot on a world may be round the far side: the ground comes first.
    if (target.body.radius > 1 && target.body.kind !== 'star' && (target.kind === 'surface' || target.kind === 'body')) {
      const centre = this.relativeTo(target.body).r;
      gap = Math.min(gap, Math.max(centre - target.body.radius - 90, 0));
    }
    // Gravity to be braked against: the target's own, or its host's.
    const host = target.body.mu ? target.body : game.system.bodies[target.body.parentIndex];
    const pull = host?.mu && host.kind !== 'star' ? host.mu / (host.radius * host.radius) : 0;
    const decel = Math.max(accel * 0.65 - pull, accel * 0.25);
    const brakeDistance = (closing * closing) / (2 * decel) + closing * 1.6;
    const small = target.kind === 'object' || target.kind === 'station' || target.kind === 'tail';

    if (small && d < 350) return this.finalApproach(ship, goal, target, stage);
    if (closing > 30 && gap < brakeDistance * (this.braking ? 1.3 : 1)) {
      let angle = this.clearBrake(Math.atan2(-rvy, -rvx), target);
      this.braking = angle !== null;
      // Stopping here would end in the ground: keep the speed and come back.
      if (angle === null) {
        this.solution = null;
        return cue('coast', null, null, 'Too fast to stop here: swing past');
      }
      if (game.body !== this.dest) angle = this.clearOfBody(angle);
      // The plan was made at speed: after braking it would only ask for it back.
      this.solution = null;
      this.job = null;
      this.braked = m.t;
      return cue('brake', angle, Math.hypot(rvx, rvy), 'Brake now');
    }
    this.braking = false;
    // Just braked: whoever held on a moment long should not be told to go again.
    const towards = Math.atan2(dy, dx);
    const settling = closing > 10 && m.t - this.braked < SETTLE;

    const round = this.roundTheStar(ship, goal, target);
    if (round) {
      this.solution = null;
      return round;
    }
    if (!this.job) this.job = this.solve(target, standoff, d);
    const s = this.solution;
    if (!s) {
      // Better to wait a moment than to burn on a guess.
      const hit = game.trajectory.impact;
      // Already bearing down on it: more speed is the last thing wanted.
      if (settling || closing > 30 || (this.failures < 4 && !(hit && hit.t - m.t < 12))) return cue('coast', null, null, PLOTTING);
      const heading = Math.atan2(dy / d - rvy / 200, dx / d - rvx / 200);
      return cue('burn', this.aboveHorizon(heading, target), null, 'Head for the target');
    }
    const x = s.x - (this.thrustX - s.markX);
    const y = s.y - (this.thrustY - s.markY);
    const amount = Math.hypot(x, y);
    // Start a correction only when it matters, then finish it properly.
    const threshold = Math.max(5, d * 0.0015);
    if (amount > Math.max(threshold * 1.6, this.worthwhile)) this.burning = true;
    else if (amount < threshold * 0.5) this.burning = false;
    const faster = Math.cos(Math.atan2(y, x) - towards) > 0.3;
    if (!this.burning || (settling && faster)) return cue('coast', null, null, 'On course');
    let angle = this.aboveHorizon(Math.atan2(y, x), target);
    if (this.game.body !== this.dest) angle = this.clearOfBody(angle);
    return burn(angle, amount, 'Burn to intercept');
  }

  /** Swings a heading clear of the disc of the world it would fly into. */
  clearOfBody(angle) {
    const body = this.game.body;
    const m = this.game.ship.motion;
    const r = Math.hypot(m.x, m.y);
    if (body.kind === 'star' || body.radius <= 1 || r > body.soi) return angle;
    const down = Math.atan2(-m.y, -m.x);
    const half = Math.asin(Math.min(1, (body.radius * 1.15 + 25) / r));
    const off = wrapAngle(angle - down);
    return Math.abs(off) < half ? down + (off < 0 ? -half : half) : angle;
  }

  /** The last few hundred metres to a station or a derelict. */
  finalApproach(ship, goal, target, stage) {
    const dx = goal.x - ship.x;
    const dy = goal.y - ship.y;
    const d = Math.hypot(dx, dy) || 1;
    const rvx = ship.vx - goal.vx;
    const rvy = ship.vy - goal.vy;
    const world = this.worldInTheWay(ship, goal, target);
    if (world) return this.goRound(ship, goal, world, world.solidRadius + 60);
    // A station is for docking with, so the approach goes all the way in.
    const dock = target.kind === 'station';
    const gap = Math.max(d - (dock ? target.body.solidRadius + SHIP_RADIUS : standoffFor(target, stage)), 0);
    const accel = this.game.stats.accel;
    const want = dock
      ? Math.min(Math.sqrt(2 * accel * 0.25 * gap), 30, gap * 0.3 + 5)
      : Math.min(Math.sqrt(2 * accel * 0.3 * gap), 40, gap * 0.4 + 2);
    const wx = (dx / d) * want - rvx;
    const wy = (dy / d) * want - rvy;
    const amount = Math.hypot(wx, wy);
    const hold = target.kind === 'tail' ? 'Hold here and scoop ice' : 'Hold here';
    const settled = dock ? 'Drifting in to dock' : gap < 40 ? hold : 'Drifting in';
    // Start late and stop early: a tap of the engine is worth several m/s.
    if (amount > this.worthwhile) this.matching = true;
    else if (amount < 3) this.matching = false;
    if (!this.matching) return cue('coast', null, null, settled);
    const closing = (rvx * dx + rvy * dy) / d;
    const text = closing > want + 8 ? 'Match speed' : dock ? 'Dock gently' : 'Close in';
    return burn(Math.atan2(wy, wx), amount, text);
  }

  /** A planet or moon standing between the ship and a nearby goal. */
  worldInTheWay(ship, goal, target) {
    const eph = this.game.cache.at(this.game.ship.motion.t);
    return this.game.system.bodies.find(
      (b) => b.mu && b.kind !== 'star' && b !== this.dest && segmentDistance(ship, goal, eph.x[b.index], eph.y[b.index]) < b.solidRadius + 25
    );
  }

  /**
   * When the straight way to the target runs through a star, the way round its
   * flank comes first: sideways to the sun at about orbit speed.
   */
  roundTheStar(ship, goal, target) {
    if (target.body.kind === 'star') return null;
    const eph = this.game.cache.at(this.game.ship.motion.t);
    const star = this.game.system.bodies.find(
      (b) => b.kind === 'star' && segmentDistance(ship, goal, eph.x[b.index], eph.y[b.index]) <= hotZone(b) * 1.25
    );
    return star ? this.goRound(ship, goal, star, hotZone(star) * 1.25) : null;
  }

  /** Burn to circle a body towards the goal, leaning outwards when close. */
  goRound(ship, goal, body, clear) {
    const eph = this.game.cache.at(this.game.ship.motion.t);
    const i = body.index;
    const x = ship.x - eph.x[i];
    const y = ship.y - eph.y[i];
    const r = Math.hypot(x, y) || 1;
    const side = x * (goal.y - ship.y) - y * (goal.x - ship.x) < 0 ? -1 : 1;
    const lean = clamp((clear * 1.6 - r) / clear, 0, 0.9);
    const heading = Math.atan2(y, x) + side * (Math.PI / 2) * (1 - lean);
    const speed = Math.sqrt(body.mu / r) * (body.kind === 'star' ? 1.1 : 1) + (body.kind === 'star' ? 0 : 8);
    const vx = eph.vx[i] + Math.cos(heading) * speed - ship.vx;
    const vy = eph.vy[i] + Math.sin(heading) * speed - ship.vy;
    const amount = Math.hypot(vx, vy);
    const name = `Go round ${body.name}`;
    // The same hysteresis as for corrections.
    const scale = body.kind === 'star' ? 1 : 0.3;
    if (amount > 45 * scale) this.rounding = true;
    else if (amount < 18 * scale) this.rounding = false;
    if (!this.rounding) return cue('coast', null, null, name);
    return burn(this.clearOfBody(Math.atan2(vy, vx)), amount, name);
  }

  /** Tilts a heading up if following it would fly into the world below. */
  aboveHorizon(angle, target) {
    const body = this.game.body;
    const m = this.game.ship.motion;
    const r = Math.hypot(m.x, m.y);
    if (body.kind === 'star' || body.radius <= 1 || body === this.dest || r > body.radius * 2.5) return angle;
    const up = Math.atan2(m.y, m.x);
    // No steeper than just below level: go round the world, not into it.
    return up + clamp(wrapAngle(angle - up), -1.65, 1.65);
  }

  adopt(solution) {
    if (!solution) {
      if (++this.failures > 4) this.solution = null;
      return;
    }
    this.failures = 0;
    this.solution = solution;
  }

  /**
   * Generator: tries one new flight time (and re-checks the current favourite),
   * yielding after each trial path. Returns the better of the two, or null.
   */
  *solve(target, standoff, distance) {
    const game = this.game;
    const times = [distance / 330, distance / 240, distance / 170, distance / 110, distance / 70].map((t) => clamp(t, 4, 130));
    this.candidate = (this.candidate + 1) % times.length;
    let best = null;
    const previous = this.solution;
    if (previous && previous.time - game.ship.motion.t > 3) {
      best = yield* this.intercept(target, standoff, previous.time - game.ship.motion.t, previous);
    }
    const fresh = yield* this.intercept(target, standoff, times[this.candidate], null);
    if (fresh && (!best || fresh.score < best.score - 8)) best = fresh;
    return best;
  }

  /** Newton's method on the flight: find the Δv that reaches the aim point at now + t. */
  *intercept(target, standoff, t, warm) {
    const game = this.game;
    const system = game.system;
    this.pathCache(system);
    const start = createMotion();
    copyMotion(game.ship.motion, start);
    const markX = this.thrustX;
    const markY = this.thrustY;
    const eph = game.cache.at(start.t);
    const from = worldState(start, eph, {});
    const goal = game.targetState(target, start.t + t, {});

    // Aim just short of the target, on the side we are coming from.
    let ox = from.x - goal.x;
    let oy = from.y - goal.y;
    if (target.kind === 'surface') {
      ox = Math.cos(target.angle);
      oy = Math.sin(target.angle);
    }
    const o = Math.hypot(ox, oy) || 1;
    const aimX = goal.x + (ox / o) * standoff;
    const aimY = goal.y + (oy / o) * standoff;

    let vx;
    let vy;
    let end = null;
    if (warm) {
      vx = warm.x - (markX - warm.markX);
      vy = warm.y - (markY - warm.markY);
      end = this.fly(start, t, vx, vy);
      yield;
    } else {
      // Either way round the sun may be the good one: fly both, keep the nearer.
      let nearest = Infinity;
      for (const way of [1, -1]) {
        const [gx, gy] = firstGuess(system, this.cache, target, game.body, start, from, aimX, aimY, t, way);
        const flown = this.fly(start, t, gx, gy);
        yield;
        const off = Math.hypot(aimX - flown.x, aimY - flown.y) + Math.max(0, 1.5 - flown.sunward) * 20000 + Math.hypot(gx, gy) * 4;
        if (off >= nearest) continue;
        nearest = off;
        [vx, vy, end] = [gx, gy, flown];
      }
    }

    let miss = Math.hypot(aimX - end.x, aimY - end.y);
    const tolerance = Math.max(20, standoff * 0.4);
    for (let i = 0; i < (warm ? ITERATIONS : ITERATIONS * 2) && miss > tolerance; i++) {
      const eps = 1;
      const px = this.fly(start, t, vx + eps, vy);
      yield;
      const py = this.fly(start, t, vx, vy + eps);
      yield;
      const a = (px.x - end.x) / eps;
      const b = (py.x - end.x) / eps;
      const c = (px.y - end.y) / eps;
      const d = (py.y - end.y) / eps;
      const det = a * d - b * c;
      if (Math.abs(det) < 1e-3) return null;
      let sx = (d * (aimX - end.x) - b * (aimY - end.y)) / det;
      let sy = (a * (aimY - end.y) - c * (aimX - end.x)) / det;
      const size = Math.hypot(sx, sy);
      if (size > 150) {
        sx *= 150 / size;
        sy *= 150 / size;
      }
      // Backtrack if the full step overshoots.
      let improved = false;
      for (let k = 0; k < 3; k++) {
        const trial = this.fly(start, t, vx + sx, vy + sy);
        yield;
        const trialMiss = Math.hypot(aimX - trial.x, aimY - trial.y);
        if (trialMiss < miss) {
          vx += sx;
          vy += sy;
          end = trial;
          miss = trialMiss;
          improved = true;
          break;
        }
        sx *= 0.4;
        sy *= 0.4;
      }
      if (!improved) break;
    }
    if (miss > Math.max(250, standoff * 1.5)) return null;
    // A course through a star is no course at all, and a grazing one is poor.
    const grazing = target.body.kind === 'star' ? 0 : Math.max(0, 2 - end.sunward);
    if (grazing > 0.85) return null;
    const amount = Math.hypot(vx, vy);
    // The plan treats the burn as instant. One that would take many seconds
    // flies a different path altogether, so it is no plan.
    if (amount > game.stats.accel * 9) return null;
    const arrival = Math.hypot(end.vx - goal.vx, end.vy - goal.vy);
    // Time matters in an arcade, so spend some fuel to get there sooner, but
    // never plan a trip the tank cannot finish (leaving and then braking), or
    // one that arrives too fast to stop with any comfort.
    let score = amount + arrival * 0.7 + t * 7 + Math.max(0, arrival - 110) * 3;
    score += Math.max(0, amount + arrival - game.ship.fuel * 0.8) * 4;
    if (end.hit !== null && end.hit !== this.dest?.index) score += 2000;
    score += grazing * 500;
    // A way round a radiation belt is worth a longer trip.
    score += end.harm * 12;
    return { x: vx, y: vy, markX, markY, time: start.t + t, score };
  }

  /** Coasts a copy of `start` for t seconds after a velocity change. */
  fly(start, t, dvx, dvy) {
    const system = this.game.system;
    copyMotion(start, probe);
    probe.vx += dvx;
    probe.vy += dvy;
    const end = probe.t + t;
    let hit = null;
    // Closest pass to any star, in hot-zone radii.
    let sunward = Infinity;
    // Hull the trip would cost to heat and radiation.
    let harm = 0;
    let n = 0;
    while (probe.t < end - 1e-6) {
      step(system, probe, Math.min(SOLVER_DT, end - probe.t), this.cache, { ignoreAll: true });
      if ((n++ & 3) !== 0) continue;
      hit ??= insideBody(system, this.cache, probe);
      sunward = Math.min(sunward, starRange(system, this.cache, probe));
      if ((n & 7) === 1) harm += this.exposure(probe) * SOLVER_DT * 8;
    }
    const out = worldState(probe, this.cache.at(probe.t), {});
    out.hit = hit;
    out.sunward = sunward;
    out.harm = harm;
    return out;
  }
}

const starMu = (system) => system.bodies.filter((b) => b.kind === 'star').reduce((s, b) => s + b.mu, 0);

/** How close to a star is too close. */
const hotZone = (star) => Math.max(star.heat?.radius ?? 0, star.tidal?.radius ?? 0, star.radius * 1.5);

/**
 * A two-body estimate of the burn: Lambert's problem round whatever both ends
 * of the trip belong to, plus the climb out of the world we start from.
 */
function firstGuess(system, cache, target, body, motion, from, aimX, aimY, t, way) {
  const eph = cache.at(motion.t);
  const planetOf = (b) => (b.kind === 'moon' ? system.bodies[b.parentIndex] : b);
  const home = planetOf(body);
  // A trip between a planet and its moons is flown round that planet.
  const local = home.kind === 'planet' && planetOf(target.body) === home;
  const c = local ? home.index : system.root;
  const x1 = from.x - (local ? eph.x[c] : 0);
  const y1 = from.y - (local ? eph.y[c] : 0);
  const cvx = local ? eph.vx[c] : 0;
  const cvy = local ? eph.vy[c] : 0;
  const later = local ? cache.at(motion.t + t) : null;
  const x2 = aimX - (local ? later.x[c] : 0);
  const y2 = aimY - (local ? later.y[c] : 0);
  // Keep going the way we are already circling; otherwise the way worlds go.
  const turning = x1 * (from.vy - cvy) - y1 * (from.vx - cvx);
  const dir = local && turning < -0.2 * Math.hypot(x1, y1) * Math.sqrt(home.mu / Math.hypot(x1, y1)) ? -1 : 1;
  const mu = local ? home.mu : starMu(system);
  const v = lambert(mu, x1, y1, x2, y2, t, dir * way);

  const now = cache.at(motion.t);
  let needX = v ? v[0] + cvx : (aimX - from.x) / t;
  let needY = v ? v[1] + cvy : (aimY - from.y) / t;
  // Still deep in a world's well: take the path from here that leaves it with
  // that velocity to spare, swinging round the world rather than through it.
  const well = local && body === home ? null : body;
  if (well && well.kind !== 'star' && well.mu && well.radius > 1) {
    const i = well.index;
    const [ux, uy] = departure(well.mu, from.x - now.x[i], from.y - now.y[i], needX - now.vx[i], needY - now.vy[i], well.solidRadius + 40);
    needX = now.vx[i] + ux;
    needY = now.vy[i] + uy;
  }
  return [needX - from.vx, needY - from.vy];
}

/**
 * The velocity needed at (x, y) from a world's centre to end up leaving it with
 * velocity (vx, vy): the hyperbola through here with that asymptote. If that
 * would go through the world (nearer than `clear`), the way out is bent round.
 */
function departure(mu, x, y, vx, vy, clear) {
  const r = Math.hypot(x, y) || 1;
  const ox = x / r;
  const oy = y / r;
  const speed = Math.max(Math.hypot(vx, vy), 1);
  let ex = vx / speed;
  let ey = vy / speed;
  // The most that the way out may point back past the world's centre.
  const back = -Math.sqrt(Math.max(1 - (clear / r) ** 2, 0));
  let lean = ox * ex + oy * ey;
  if (lean < back) {
    const side = ox * ey - oy * ex < 0 ? -1 : 1;
    lean = back;
    const across = Math.sqrt(1 - lean * lean) * side;
    ex = ox * lean - oy * across;
    ey = oy * lean + ox * across;
  }
  const d = Math.sqrt(1 + (4 * mu) / (speed * speed * r * Math.max(1 + lean, 0.15)));
  return [(speed / 2) * ((d + 1) * ex + (d - 1) * ox), (speed / 2) * ((d + 1) * ey + (d - 1) * oy)];
}

function insideBody(system, cache, m) {
  const eph = cache.at(m.t);
  const x = eph.x[m.ref] + m.x;
  const y = eph.y[m.ref] + m.y;
  for (const i of system.solids) {
    const b = system.bodies[i];
    const dx = x - eph.x[i];
    const dy = y - eph.y[i];
    const R = (b.kind === 'star' ? hotZone(b) : b.solidRadius) + 8;
    if (dx * dx + dy * dy < R * R) return i;
  }
  return null;
}

/**
 * How near a point comes to the way from the ship to the goal, not counting
 * the very ends: either may lie close to the thing in question.
 */
function segmentDistance(ship, goal, x, y) {
  const dx = goal.x - ship.x;
  const dy = goal.y - ship.y;
  const along = ((x - ship.x) * dx + (y - ship.y) * dy) / (dx * dx + dy * dy || 1);
  if (along <= 0.02 || along >= 0.98) return Infinity;
  return Math.hypot(ship.x + dx * along - x, ship.y + dy * along - y);
}

/** Distance to the nearest star, measured in its hot-zone radius. */
function starRange(system, cache, m) {
  const eph = cache.at(m.t);
  const x = eph.x[m.ref] + m.x;
  const y = eph.y[m.ref] + m.y;
  let nearest = Infinity;
  for (const b of system.bodies) {
    if (b.kind !== 'star') continue;
    nearest = Math.min(nearest, Math.hypot(x - eph.x[b.index], y - eph.y[b.index]) / hotZone(b));
  }
  return nearest;
}

/**
 * The body a course may end on: none when the job is to circle it or to pass by
 * it, when nothing can set down on it, or when the place only lies near it.
 * (Passing by a star is meant to go into its heat, which counts as touching.)
 */
function destination(target, stage) {
  if (target.kind === 'tail' || stage?.goal === 'orbit') return null;
  const { body } = target;
  if (!body) return null; // another star: nothing here to end on
  if (body.kind === 'star') return body;
  return stage?.goal === 'flyby' || body.type === 'gas' ? null : body;
}

/** How close to the target's centre the transfer should aim. */
export function standoffFor(target, stage) {
  if (target.kind === 'surface') return 90;
  if (target.kind === 'station') return 60;
  if (target.kind === 'object') return 40;
  if (target.kind === 'tail') return 30;
  const body = target.body;
  if (stage?.goal === 'flyby') return (stage.radius ?? body.radius * 1.4) * 0.8;
  if (body.kind === 'comet') return 120;
  if (body.kind === 'star') return (body.heat?.radius ?? body.radius * 2) * 1.2;
  return body.radius + Math.max(70, body.radius * 0.45);
}

/** How high the ship gets if it goes on burning for `time` and then coasts. */
function climbTop(altitude, speed, g, thrust, time) {
  const later = speed + (thrust - g) * time;
  const height = altitude + ((speed + later) / 2) * time;
  return later > 0 ? height + (later * later) / (2 * g) : height;
}

function cue(mode, angle, amount, text) {
  return { mode, angle, amount, text };
}

/** A burn with a known change of speed to go. */
function burn(angle, amount, text) {
  return { mode: 'burn', angle, amount, text, toGo: amount };
}

/** Seconds to swing the ship round by `angle`: spin up, hold, and stop. */
function turnTime(angle, { turnAccel, spinMax }) {
  if (angle * turnAccel < spinMax * spinMax) return 2 * Math.sqrt(angle / turnAccel);
  return angle / spinMax + spinMax / turnAccel;
}
