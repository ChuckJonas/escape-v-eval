import { clamp, wrapAngle } from '../core/math.ts';
import { surfaceGravity, type Body } from '../sim/body.ts';
import { DT, SHIP_FOOT } from '../sim/constants.ts';
import { maxAcceleration, remainingDeltaV, type FlightCommand, type Ship } from '../sim/ship.ts';
import type { Trajectory } from '../sim/trajectory.ts';
import type { Universe } from '../sim/universe.ts';
import { CourseSolver, SAFE_AFTER_PASS, type Goal, type Power } from './courseSolver.ts';
import { findEncounter, secondsUntil } from './encounter.ts';
import { pathDamage } from './pathDamage.ts';
import { orbitShape, relativeState, type RelativeState } from './relative.ts';

export type CuePhase =
  /** Nothing to do: no goal, or the ship already stands on it. */
  | 'none'
  /** On the ground, ready to lift off. `heavy`: too heavy, the ship has to vent fuel first. */
  | 'launch' | 'heavy'
  /** Straight up, away from the ground, before turning. */
  | 'climb'
  /** Turn to the needle and burn. */
  | 'burn'
  /** Something is in the way. Burn sideways to miss it. */
  | 'avoid'
  /** On course, engine off. The countdown runs to the next action. */
  | 'coast'
  /** Slow down now. */
  | 'brake'
  /** Slow, upright descent. */
  | 'descend'
  /** Turn a pass into an orbit. */
  | 'circularize'
  /** In the wanted orbit. */
  | 'orbiting'
  /** No course from here. Hold a safe orbit and wait for one. */
  | 'wait';

/** What a good pilot would do right now. The needle shows it, and the autopilot flies it. */
export interface Cue {
  phase: CuePhase;
  /** Where to point the nose, in world angle. */
  heading: number | null;
  /** Speed change to go. */
  deltaV: number;
  /** Engine power that a good pilot would use now. 0 means engine off. */
  throttle: number;
  /** Seconds until the next thing happens, or Infinity, and what that is. */
  countdown: number;
  awaiting: 'braking' | 'burn' | 'pass' | 'arrival' | null;
}

/** Share of the engine's power that braking plans rely on. The rest is margin for the pilot. */
const BRAKE_MARGIN = 0.7;
/** Seconds that it takes to turn around and bring the engine up. */
const BRAKE_LEAD = 0.8;
const TOUCHDOWN_SPEED = 5;
const CLIMB_ALTITUDE = 26;
const DETOUR_STEPS = 40;
/** How far the needle leaves retrograde while braking, to steer. */
const BRAKE_SWAY = 0.35;
/** Orbits are flown at least this far above the ground or the air. */
const ORBIT_CLEARANCE = 8;

/** Lowest altitude that is safe to orbit or pass at. */
export function clearAltitude(body: Body): number {
  return (body.atmosphere?.height ?? 0) + ORBIT_CLEARANCE;
}

export class Director {
  cue: Cue = idle();
  readonly solver: CourseSolver;

  private readonly universe: Universe;
  private goal: Goal | null = null;
  private braking = false;
  private burning = false;
  /** The final approach has begun. */
  private terminal = false;
  private settling = false;
  /** An evasive burn that lasts a little longer than the danger. */
  private detour: { heading: number; until: number; side: number } | null = null;

  constructor(universe: Universe) {
    this.universe = universe;
    this.solver = new CourseSolver(universe);
  }

  setGoal(goal: Goal | null): void {
    const same = goal && this.goal && goal.body === this.goal.body
      && goal.mode === this.goal.mode && goal.altitude === this.goal.altitude
      && goal.ceiling === this.goal.ceiling;
    if (same) return;
    this.goal = goal;
    this.solver.reset(goal);
    this.braking = false;
    this.burning = false;
    this.terminal = false;
    this.settling = false;
    this.detour = null;
  }

  /** @param region the body whose gravity rules at the ship, if any */
  update(ship: Ship, step: number, region: Body | null, path: Trajectory): void {
    const goal = this.goal;
    if (!goal) {
      this.cue = idle();
      return;
    }
    if (ship.landed) {
      this.terminal = false;
      this.settling = false;
      this.cue = this.onTheGround(ship, step, goal);
      return;
    }
    // Brushing past a small moon does not end an orbit around the planet.
    const inside = region === goal.body || (goal.mode === 'orbit' && region?.parent === goal.body
      && relativeState(this.universe, ship, goal.body, step).altitude < goal.ceiling);
    if (goal.mode === 'land') {
      const hits = path.hitBody === goal.body && this.isGoodArrival(ship, step, path);
      const urgent = hits && this.burning && path.timeToContact(step) < 12
        && this.secondsToBraking(step, goal.body, path, maxAcceleration(ship)) < 0.5;
      if (inside || this.terminal || urgent || (hits && !this.burning)) this.cue = this.approach(ship, step, goal, path);
      else this.cue = this.transfer(ship, step, region, path, hits);
      return;
    }
    if (goal.mode === 'orbit' && inside) {
      const small = path.contact?.body?.star ? null : this.avoid(step, path, 6, null);
      this.cue = small ?? this.enterOrbit(ship, step, goal, path);
    } else {
      const pass = findEncounter(this.universe, path, goal.body, step);
      const good = pass !== null && !pass.impact
        && path.timeToContact(step) > secondsUntil(pass, step) + SAFE_AFTER_PASS * 0.8
        && pass.altitude > clearAltitude(goal.body) * 0.5
        && pass.altitude < goal.ceiling * 0.95
        && (goal.mode === 'flyby' || pass.altitude < goal.body.influence * 0.75 - goal.body.radius);
      if (good && !this.burning) this.cue = coast(secondsUntil(pass, step), 'pass');
      else this.cue = this.transfer(ship, step, region, path, good);
    }
  }

  private onTheGround(ship: Ship, step: number, goal: Goal): Cue {
    const body = this.universe.body(ship.landed!.bodyId);
    if (body === goal.body && goal.mode === 'land') return idle();
    const state = relativeState(this.universe, ship, body, step);
    const heading = Math.atan2(state.upY, state.upX);
    if (maxAcceleration(ship) < surfaceGravity(body) * 1.04) return { ...idle(), phase: 'heavy', heading, throttle: 1 };
    this.solver.update(ship, step, enginePower(ship), false, 2);
    return { phase: 'launch', heading, deltaV: 0, throttle: 1, countdown: Infinity, awaiting: null };
  }

  /** From anywhere to a path that meets the goal. */
  private transfer(
    ship: Ship, step: number, region: Body | null, path: Trajectory, onCourse: boolean,
  ): Cue {
    this.solver.update(ship, step, enginePower(ship), this.burning, 2);
    this.braking = false;
    const state = region ? relativeState(this.universe, ship, region, step) : null;
    const up = state ? Math.atan2(state.upY, state.upX) : ship.angle;
    if (state && state.altitude < CLIMB_ALTITUDE && path.hitBody === region) {
      return { phase: 'climb', heading: up, deltaV: 0, throttle: 1, countdown: Infinity, awaiting: null };
    }
    const course = this.solver.course;
    const accel = maxAcceleration(ship);
    // The burn itself often clears the way. Step in only when there is no time for that.
    const horizon = course ? clamp(3 + (course.dv / accel) * 0.6, 3, 7) : 8;
    const detour = this.avoid(step, path, horizon, region);
    if (detour) return detour;
    if (!course) {
      if (state) return this.holdOrbit(ship, state, up);
      return this.leaveHeat(ship, step, path) ?? { ...idle(), phase: 'wait' };
    }

    // Far from the target a small error can wait. It is still small later, and trimming it now would only
    // send the needle back and forth.
    const patience = (course.arrivalStep - step) * DT;
    const enough = this.burning ? 0.7 + patience * 0.015 : 1.4 + patience * 0.05;
    this.burning = course.dv > enough && !(onCourse && course.dv < 5);
    if (!this.burning) return coast((course.arrivalStep - step) * DT, 'arrival');

    let heading = Math.atan2(course.dvy, course.dvx);
    if (state) heading = this.keepClear(ship, state, up, heading, path, step);
    return {
      phase: 'burn',
      heading,
      deltaV: course.dv,
      throttle: clamp(course.dv / (accel * 0.35), 0.12, 1),
      countdown: Infinity,
      awaiting: null,
    };
  }

  /**
   * When something other than the goal is in the way, pushes the path aside, on
   * the side where it already passes, until a moment after the way is free.
   * @param leaving a body that the ship is just leaving, which is no obstacle
   */
  private avoid(step: number, path: Trajectory, horizon: number, leaving: Body | null, slow = false): Cue | null {
    const contact = path.contact;
    const inTheWay = contact !== null
      && (contact.body === null || (contact.body !== this.goal!.body && contact.body !== leaving));
    // A star takes longer to steer around than a moon.
    const reach = contact?.body?.star ? horizon * 1.8 : horizon;
    if (inTheWay && path.timeToContact(step) < reach) {
      const speed = Math.max(1, Math.hypot(contact.relVx, contact.relVy));
      const vx = contact.relVx / speed;
      const vy = contact.relVy / speed;
      const outX = Math.cos(contact.angle);
      const outY = Math.sin(contact.angle);
      // Stay with the first choice of side. Turning back and forth between two rocks hits both.
      const side = this.detour?.side ?? (outX * -vy + outY * vx >= 0 ? 1 : -1);
      const back = slow ? 0.8 : 0;
      this.detour = {
        heading: Math.atan2(vx * side - vy * back, -vy * side - vx * back),
        until: step + DETOUR_STEPS,
        side,
      };
    }
    if (this.detour && step >= this.detour.until) this.detour = null;
    if (!this.detour) return null;
    return {
      phase: 'avoid', heading: this.detour.heading, deltaV: 20, throttle: 1, countdown: Infinity,
      awaiting: null,
    };
  }

  /**
   * A path may reach the target by a long detour, or straight through the glare
   * of a star. Only a cool path that arrives about when planned is good.
   */
  private isGoodArrival(ship: Ship, step: number, path: Trajectory): boolean {
    const { course } = this.solver;
    if (course && path.end - step > (course.arrivalStep - step) * 1.25 + 180) return false;
    return pathDamage(this.universe, path, step, ship.stats.heatFactor) < 15;
  }

  /** Without a course and on the way into the heat of a star: raise the low point of the path. */
  private leaveHeat(ship: Ship, step: number, path: Trajectory): Cue | null {
    if (pathDamage(this.universe, path, step, ship.stats.heatFactor) < 5) return null;
    const system = this.universe.closestSystem(ship.x, ship.y);
    const state = relativeState(this.universe, ship, system.stars[0]!, step);
    const along = (state.dx * state.vx + state.dy * state.vy) / Math.max(1, state.speed ** 2);
    return {
      phase: 'avoid',
      heading: Math.atan2(state.dy - state.vy * along, state.dx - state.vx * along),
      deltaV: 20, throttle: 1, countdown: Infinity, awaiting: null,
    };
  }

  /** Limits the lean while the ship is still low or about to fall back. */
  private keepClear(
    ship: Ship, state: RelativeState, up: number, heading: number, path: Trajectory, step: number,
  ): number {
    const falling = path.hitBody === state.body && path.timeToContact(step) < 2.6;
    if (state.altitude > 45 && !falling) return heading;
    const spare = 1 - surfaceGravity(state.body) / maxAcceleration(ship);
    const lean = falling ? 0.7 * spare : 0.5 + (state.altitude / 45) * 1.1;
    return up + clamp(wrapAngle(heading - up), -lean, lean);
  }

  /** Flies toward a safe circular orbit around the nearby body. */
  private holdOrbit(ship: Ship, state: RelativeState, up: number): Cue {
    const altitude = clearAltitude(state.body) + state.body.radius * 0.3;
    const cue = this.steerToOrbit(ship, state, altitude);
    if (state.altitude < 30) cue.heading = up + clamp(wrapAngle(cue.heading! - up), -0.8, 0.8);
    if (cue.deltaV < 4) return { ...idle(), phase: 'wait' };
    return { ...cue, phase: 'climb' };
  }

  /** From the last part of the flight down to the ground. Once begun, it lasts until the landing. */
  private approach(ship: Ship, step: number, goal: Goal, path: Trajectory): Cue {
    this.burning = false;
    const { body } = goal;
    const state = relativeState(this.universe, ship, body, step);
    const accel = maxAcceleration(ship);
    const allowed = this.allowedSpeed(state.altitude, accel, body);
    const speed = state.surfaceSpeed;
    const hits = path.hitBody === body && (this.terminal || this.isGoodArrival(ship, step, path));

    const sinking = state.climb < -1 || state.altitude < 10;
    this.settling = sinking && (this.settling
      ? state.altitude < 90 && speed < 34
      : state.altitude < 60 && speed < 26);
    if (this.settling) {
      this.terminal = true;
      return this.settle(state, accel, allowed);
    }

    const secondsToGoal = state.altitude / Math.max(1, speed);
    // Braking moves the ship off its coasting path, so only what is really close counts then.
    const horizon = this.braking ? 1.3 : Math.min(7, secondsToGoal);
    const detour = this.avoid(step, path, horizon, null, speed > allowed * 0.5);
    if (detour) return detour;

    const wait = hits ? this.secondsToBraking(step, body, path, accel) : 0;
    if (hits ? wait <= 0 : speed > allowed) this.braking = true;
    else if (speed < Math.max(TOUCHDOWN_SPEED, allowed * 0.6)) this.braking = false;
    if (hits && !this.braking) return { ...coast(wait, 'braking'), heading: retrograde(state) };

    // Steer the relative velocity toward the target, at a speed that the engine can still stop.
    this.terminal = true;
    const closing = -state.climb;
    const wanted = Math.min(allowed * 0.6, Math.max(closing, 10 + state.altitude * 0.06));
    // The steady deceleration that ends at walking pace just above the ground.
    const g = body.mu / (state.distance * state.distance);
    const stopping = (speed * speed) / (2 * Math.max(4, state.altitude - 5)) + g;
    const errUp = -wanted - state.climb;
    const errSide = this.sidestep(state, step) - state.drift;
    let heading = Math.atan2(
      errUp * state.upY + errSide * state.upX,
      errUp * state.upX - errSide * state.upY,
    );
    if (this.braking) {
      // Slowing down comes first. The needle stays so close to retrograde that one key can fly the whole burn.
      const back = retrograde(state);
      heading = back + clamp(wrapAngle(heading - back), -BRAKE_SWAY, BRAKE_SWAY);
    }
    return {
      phase: 'brake',
      heading,
      deltaV: Math.hypot(errUp, errSide),
      throttle: clamp((this.braking ? stopping * 1.05 : Math.hypot(errUp, errSide) * 2.5) / accel, 0.12, 1),
      countdown: Infinity,
      awaiting: null,
    };
  }

  /**
   * Sideways speed that keeps the descent clear of the target's own moons and
   * stations. Zero when none of them will be near when the ship comes by.
   */
  private sidestep(state: RelativeState, step: number): number {
    const { body, distance } = state;
    const system = this.universe.systemOf(body);
    for (const moon of body.children) {
      const orbit = moon.orbit!.a;
      const room = moon.radius + 60;
      if (distance < orbit - room) continue;
      const eta = Math.max(0, distance - orbit) / Math.max(12, -state.climb * 0.8);
      if (eta > 14) continue;
      const then = step + Math.round(eta / DT);
      const moonAngle = Math.atan2(
        system.bodyY(moon, then) - system.bodyY(body, then), system.bodyX(moon, then) - system.bodyX(body, then),
      );
      const shipAngle = Math.atan2(state.dy, state.dx) + (state.drift * eta) / distance;
      const gap = wrapAngle(shipAngle - moonAngle) * orbit;
      if (Math.abs(gap) < room) {
        return (gap < 0 ? -1 : 1) * clamp(((room + 15 - Math.abs(gap)) * 1.6) / Math.max(1, eta), 8, 45);
      }
    }
    return 0;
  }

  /** The last metres: a sinking speed that shrinks with the altitude, and no sideways motion. */
  private settle(state: RelativeState, accel: number, allowed: number): Cue {
    const g = state.body.mu / (state.distance * state.distance);
    const sink = -state.climb;
    let wantedSink = clamp(2.5 + state.altitude * 0.22, 3, allowed * 0.8);
    // Do not touch down while still sliding sideways.
    if (Math.abs(state.drift) > 5) wantedSink = Math.min(wantedSink, state.altitude * 0.15);
    const lift = Math.max(0.2 * g, g + (sink - wantedSink) * 1.6);
    const side = clamp(-state.drift * 1.5, -accel * 0.6, accel * 0.6);
    const maxLean = clamp(0.06 + state.altitude / 30, 0.06, 1.1);
    const lean = clamp(Math.atan2(side, lift), -maxLean, maxLean);
    const needed = sink > wantedSink * 0.92 || (Math.abs(state.drift) > 3 && state.altitude > 4);
    return {
      phase: 'descend',
      heading: wrapAngle(Math.atan2(state.upY, state.upX) + lean),
      deltaV: Math.max(0, state.surfaceSpeed - Math.max(3, wantedSink)),
      throttle: needed ? clamp(Math.hypot(lift, side) / accel, 0.1, 1) : 0,
      countdown: Infinity,
      awaiting: null,
    };
  }

  /** The highest speed from which the ship can still stop above the ground. */
  private allowedSpeed(altitude: number, accel: number, body: Body): number {
    const net = Math.max(1.5, accel * BRAKE_MARGIN - surfaceGravity(body));
    return Math.sqrt(TOUCHDOWN_SPEED ** 2 + 2 * net * Math.max(0, altitude - 5));
  }

  private secondsToBraking(step: number, body: Body, path: Trajectory, accel: number): number {
    if (path.hitBody !== body) return Infinity;
    const system = this.universe.systemOf(body);
    const velocity = { x: 0, y: 0 };
    const now = path.indexOf(step);
    // Walk back from the impact to the last moment at which the speed is still allowed.
    for (let i = path.length - 1; i > now; i -= 4) {
      const at = path.start + i;
      system.bodyVelocity(body, at, velocity);
      const distance = Math.hypot(path.x[i]! - system.bodyX(body, at), path.y[i]! - system.bodyY(body, at));
      const speed = Math.hypot(path.vx[i]! - velocity.x, path.vy[i]! - velocity.y);
      if (speed <= this.allowedSpeed(distance - body.radius - SHIP_FOOT, accel, body)) {
        return (at - step) * DT - BRAKE_LEAD;
      }
    }
    return 0;
  }

  private enterOrbit(ship: Ship, step: number, goal: Goal, path: Trajectory): Cue {
    this.burning = false;
    const { body } = goal;
    const state = relativeState(this.universe, ship, body, step);
    const orbit = orbitShape(state);
    const floor = clearAltitude(body) * 0.6;
    const ceiling = goal.ceiling * 0.96;
    const steady = orbit.periapsis > floor && orbit.apoapsis < ceiling;
    if (steady && !this.braking) return { ...idle(), phase: 'orbiting' };

    const pass = findEncounter(this.universe, path, body, step);
    const steer = this.steerToOrbit(ship, state, goal.altitude);
    if (steady && steer.deltaV < 2.5) {
      this.braking = false;
      return { ...idle(), phase: 'orbiting' };
    }
    // Coast down to the lowest point when that lies where the orbit should be.
    if (!this.braking && pass && !pass.impact && pass.altitude > floor && pass.altitude < ceiling) {
      const circular = Math.sqrt(body.mu / (body.radius + pass.altitude + SHIP_FOOT));
      const burnTime = Math.abs(pass.relativeSpeed - circular) / (maxAcceleration(ship) * 0.8);
      const wait = secondsUntil(pass, step) - burnTime * 0.5 - 0.4;
      if (wait > 0) return { ...coast(wait, 'burn'), heading: retrograde(state) };
    }
    this.braking = true;
    return steer;
  }

  /** The burn toward a circular orbit at the given altitude, in the current direction. */
  private steerToOrbit(ship: Ship, state: RelativeState, altitude: number): Cue {
    const { body, distance, upX, upY } = state;
    const circular = Math.sqrt(body.mu / distance);
    const direction = state.dx * state.vy - state.dy * state.vx >= 0 ? 1 : -1;
    const climb = clamp((altitude - state.altitude) * 0.4, -circular * 0.5, circular * 0.5);
    const errX = -upY * direction * circular + upX * climb - state.vx;
    const errY = upX * direction * circular + upY * climb - state.vy;
    const dv = Math.hypot(errX, errY);
    return {
      phase: 'circularize', heading: Math.atan2(errY, errX), deltaV: dv,
      throttle: clamp(dv / (maxAcceleration(ship) * 0.3), 0.1, 1), countdown: Infinity,
      awaiting: null,
    };
  }
}

function retrograde(state: RelativeState): number {
  // Relative to the turning surface, so that the last metres end upright.
  const vx = state.climb * state.upX - state.drift * state.upY;
  const vy = state.climb * state.upY + state.drift * state.upX;
  return Math.atan2(-vy, -vx);
}

export function enginePower(ship: Ship): Power {
  return {
    budget: remainingDeltaV(ship),
    acceleration: maxAcceleration(ship),
    delay: ship.power > 0 ? 0.3 * (1 - ship.power) : 1.1,
    heatFactor: ship.stats.heatFactor,
  };
}

function idle(): Cue {
  return { phase: 'none', heading: null, deltaV: 0, throttle: 0, countdown: Infinity, awaiting: null };
}

function coast(countdown: number, awaiting: Cue['awaiting']): Cue {
  return { ...idle(), phase: 'coast', countdown, awaiting };
}

/** How far the nose may be off the needle for the engine to make sense. */
export function aligned(ship: Ship, cue: Cue): boolean {
  if (cue.heading === null) return false;
  const loose = cue.phase === 'brake' || cue.phase === 'descend' || cue.phase === 'avoid';
  const limit = loose ? 0.45 : 0.2;
  return Math.abs(wrapAngle(cue.heading - ship.angle)) < limit;
}

/** Turns a cue into commands. Unlike the player, the autopilot may hold the engine at part of its power. */
export function followCue(ship: Ship, cue: Cue, command: FlightCommand): void {
  command.turn = 0;
  command.aim = cue.heading;
  command.engine = cue.throttle > 0 && (aligned(ship, cue) || ship.landed !== null);
  command.throttle = cue.throttle;
}
