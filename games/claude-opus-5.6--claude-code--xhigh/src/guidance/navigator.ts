/**
 * Turns the state of the flight into what the pilot needs to know. The
 * instruments, the markers in the world, the flight coach, and the autopilot
 * all read the same `Navigator`, so they always agree.
 */
import { clamp, lerp, motion, smoothstep, wrapAngle, type Motion } from '../core/math.ts';
import { bodyMotion } from '../sim/ephemeris.ts';
import type { Flight, Frame } from '../sim/flight.ts';
import { heatRadius } from '../sim/hazards.ts';
import { rateLanding, type LandingRating } from '../sim/ship.ts';
import { Trajectory } from '../sim/trajectory.ts';
import type { Body } from '../universe/types.ts';
import { climbHeading, CoursePlotter, detourHeading, LANDING_RESERVE, type CourseSolution } from './course.ts';
import { brakingBlocked, descentLimit, landingBrake, matchBrake, surfaceGravity, type BrakePoint } from './descent.ts';
import { findEncounter, findFlybys, type Encounter, type Flyby } from './encounter.ts';
import { orbitAround, type OrbitState } from './orbit.ts';
import type { Place } from './place.ts';

/** What the pilot wants to do at the target. */
export type Intent =
  | { kind: 'land' }
  | { kind: 'orbit'; low: number; high: number }
  | { kind: 'dive'; low: number; high: number }
  | { kind: 'grab' }
  | { kind: 'pass' };

export type Phase =
  | 'ground' // standing on a body
  | 'climb' // leaving a body
  | 'burn' // changing course
  | 'coast' // on course
  | 'approach' // on the way down to the target, before the braking burn
  | 'brake' // braking for a landing
  | 'capture' // burning into an orbit
  | 'orbit' // in the wanted orbit
  | 'match' // stopping next to a drifting craft
  | 'ride' // carried by a current
  | 'free'; // no target

/** A burn that the guidance suggests: turn here, burn this much. */
export interface Cue {
  angle: number;
  dv: number;
}

export interface Impact {
  body: Body;
  t: number;
  speed: number;
  rating: LandingRating;
  longitude: number;
}

/** Something on the path that is not the target, and soon. */
export interface Threat {
  name: string;
  t: number;
  /** Heading that leads around it. */
  escape: number;
  body: Body | null;
  /** Direction in which the ship meets it. */
  course: number;
  /** Which way round the obstacle: 1 or -1. */
  side: 1 | -1;
}

const DEFAULT_HORIZON = 150;
/** Seconds before a collision at which it becomes a warning. */
const THREAT_TIME = 9;
/** This close to a collision even a planned burn is not trusted to clear it. */
const DODGE_TIME = 4.5;
/** Metres by which a sidestep has to clear the obstacle. */
const CLEARANCE = 25;
/** The same for a burn that passes a rock, from the middle of the rock. */
const ROCK_CLEARANCE = 40;
/** Seconds before a point on the way around the sun is replaced by the next. */
const DETOUR_AHEAD = 4;
/** Share of a sidestep that points away from the obstacle. */
const ESCAPE_BRAKE = 0.7;
/** An evasive burn goes on for this long after the path is clear, or the ship would hover at the edge of danger. */
const EVASION = 1.5;
/** Turns of a braking burn, in radians, that are tried when a body is in its way. */
const LEANS = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2];
/** Seconds before a braking burn at which its way is checked, and for which a changed burn is kept. */
const LEAN_AHEAD = 4;
const LEAN_HOLD = 1;
/** Speed away from the star, in m/s, while no course is known. */
const RISE_SPEED = 110;

export class Navigator {
  readonly path = new Trajectory();
  phase: Phase = 'free';
  cue: Cue | null = null;
  course: CourseSolution | null = null;
  encounter: Encounter | null = null;
  flybys: Flyby[] = [];
  impact: Impact | null = null;
  brake: BrakePoint | null = null;
  threat: Threat | null = null;
  /** A braking burn that starts early or leans over, because a body is in the way of the normal one. */
  sidestep: { lean: number; until: number } | null = null;
  /** The meeting that the plan counts on. A rock on the path hides it from the forecast, but does not cancel it. */
  private arrival: { id: string; meeting: Encounter } | null = null;
  /** An evasive burn under way: away from a body, or along a fixed heading around a rock. */
  private evading: { body: Body | null; heading: number; until: number } | null = null;
  /** Reference for speed, prograde, and retrograde. */
  frame: Frame;
  /** Ship motion relative to the frame (and its ground, when close). */
  readonly travel: Motion = motion();
  orbit: OrbitState | null = null;
  readonly leaderMotion: Motion = motion();
  readonly targetMotion: Motion = motion();
  /** Speed at which the ship gets closer to the target. */
  closing = 0;
  targetDistance = 0;
  /** Height above ground, vertical and sideways speed over the leading body. */
  altitude = 0;
  verticalSpeed = 0;
  lateralSpeed = 0;
  /** Highest advisable sink rate at this height. */
  sinkLimit = 0;

  private flight: Flight;
  private plotter: CoursePlotter;
  /** Plans the way around a sun, while one is in the way. */
  private detour: CoursePlotter;
  private detourPoint: Place | null = null;
  /** True once a takeoff has turned from straight up toward its course. */
  private leaning = false;
  private space: Frame;
  private flybyVersion = -1;
  private flybyTime = 0;
  private scratch = motion();

  constructor(flight: Flight) {
    this.flight = flight;
    this.plotter = new CoursePlotter(flight.universe);
    this.detour = new CoursePlotter(flight.universe);
    this.space = this.makeSpace();
    this.frame = this.space;
  }

  /** Speed change that the fuel in the tank can buy. */
  get dvLeft(): number {
    const { ship, stats } = this.flight;
    return (ship.fuel / stats.burn) * stats.thrust;
  }

  update(place: Place | null, intent: Intent, horizonBoost = 1): void {
    const { flight } = this;
    const { ship, t } = flight;
    const coasting = ship.power <= 0;

    if (ship.landed) this.path.clear();
    else {
      const wanted = this.course && place ? (this.course.t - t) * 1.25 + 15 : 0;
      this.path.update(flight.flow, ship, t, clamp(wanted, DEFAULT_HORIZON, 260) * horizonBoost, coasting);
    }
    this.encounter = place && !ship.landed ? findEncounter(this.path, place, t, 260 * horizonBoost) : null;
    this.updateArrival(place);
    this.updateFlybys(t);
    this.updateTarget(place, t);
    this.updateFrame(place, t);
    this.updateMotion();
    this.updateImpact();
    this.updateThreat(place, intent, t);
    if (this.sidestep && t >= this.sidestep.until) this.sidestep = null;
    this.decide(place, intent, t);
    this.dodge(t);
  }

  private updateArrival(place: Place | null): void {
    const { encounter, arrival } = this;
    const { end } = this.path;
    if (!place || !encounter) this.arrival = null;
    else if (end.kind === 'rock' && arrival?.id === place.id && arrival.meeting.t > end.t && arrival.meeting.distance < encounter.distance) return;
    else this.arrival = { id: place.id, meeting: encounter };
  }

  /** An obstacle close ahead comes before every other plan. */
  private dodge(t: number): void {
    const { threat, phase } = this;
    const burning = phase === 'burn' || phase === 'climb';
    // A star pulls so hard that the way out has to begin early.
    const margin = threat?.body?.kind === 'star' ? THREAT_TIME : DODGE_TIME;
    if (threat && burning && threat.t - t < margin && !this.burnClears(threat, t)) {
      const { body } = threat;
      if (body || !this.evading) this.evading = { body, heading: threat.escape, until: t + EVASION };
    } else if (threat && (phase === 'coast' || phase === 'approach')) this.cue = { angle: threat.escape, dv: 40 };
    const { evading } = this;
    if (!evading) return;
    const { body, heading, until } = evading;
    if (burning && t < until && (!body || this.flight.system.bodies.includes(body))) this.cue = { angle: body ? this.wayUp(body, t) : heading, dv: 50 };
    else this.evading = null;
  }

  /** Halfway through a burn the path may still lead into something. True if the rest of the burn takes it away in time. */
  private burnClears(threat: Threat, t: number): boolean {
    const { course, cue, phase } = this;
    if (!cue) return false;
    const { ship, stats } = this.flight;
    const turning = Math.abs(wrapAngle(cue.angle - ship.angle)) / (stats.turnLimit * 0.6);
    if (!threat.body) {
      // A rock is small. Any push across the path moves the ship clear of it.
      const time = Math.max(0, threat.t - t - turning - 0.2);
      return 0.5 * stats.thrust * time * time * Math.abs(Math.sin(cue.angle - threat.course)) > ROCK_CLEARANCE;
    }
    if (phase !== 'burn' || !course || course.blocked) return false;
    return turning + (course.dv / stats.thrust) * 1.3 + 0.5 < threat.t - t;
  }

  /**
   * Heading away from a body that the ship is falling to: up, as long as the
   * engine can stop the fall, and the more sideways the less it can. It changes
   * smoothly, so a pilot can follow it.
   */
  private wayUp(body: Body, t: number): number {
    const { system, ship, stats } = this.flight;
    const at = bodyMotion(system, body, t, this.scratch);
    const dx = ship.x - at.x;
    const dy = ship.y - at.y;
    const vx = ship.vx - at.vx;
    const vy = ship.vy - at.vy;
    const d = Math.hypot(dx, dy) || 1;
    const sink = Math.max(0, -(vx * dx + vy * dy) / d);
    const brake = Math.max(1, stats.thrust * 0.8 - surfaceGravity(body));
    const urgency = (sink * sink) / (2 * brake * Math.max(1, d - body.radius));
    const side = Math.sign(dx * vy - dy * vx) || 1;
    return Math.atan2(dy, dx) + side * lerp(0.15, 1, smoothstep(0.6, 1.3, urgency));
  }

  private updateThreat(place: Place | null, intent: Intent, t: number): void {
    const { end } = this.path;
    const before = this.threat;
    this.threat = null;
    const atTarget = end.kind === 'impact' && end.body === place?.body;
    if (end.kind === 'open' || atTarget || end.t - t > THREAT_TIME) {
      if (before?.body && before.body !== place?.body) this.threat = this.nearMiss(before, before.body, t);
      return;
    }
    if (this.stopsBefore(end.t, place, intent)) return;
    const { leader, lastGround } = this.flight;
    // Falling back during a takeoff is no obstacle. The climb deals with it.
    const leaving = this.phase === 'ground' || (this.phase === 'climb' && this.verticalSpeed > -5);
    if (end.kind === 'impact' && leaving && end.body === leader && leader === lastGround) return;
    // Sidestep at a right angle to the approach, and brake a little on the way.
    const p = this.path.at(end.t, this.scratch);
    const name = end.kind === 'rock' ? 'Debris' : end.body.name;
    let dx: number;
    let dy: number;
    let vx = p.vx;
    let vy = p.vy;
    if (end.kind === 'rock') {
      dx = p.x - end.x;
      dy = p.y - end.y;
    } else {
      const at = bodyMotion(end.system, end.body, end.t, { x: 0, y: 0, vx: 0, vy: 0 });
      dx = p.x - at.x;
      dy = p.y - at.y;
      vx -= at.vx;
      vy -= at.vy;
    }
    const v = Math.hypot(vx, vy) || 1;
    const d = Math.hypot(dx, dy) || 1;
    // The sine of the angle between approach and offset: near zero for a head-on hit, where either side will do.
    const offset = (vx * dy - vy * dx) / (v * d);
    const side = before?.name === name && Math.abs(offset) < 0.3 ? before.side : offset >= 0 ? 1 : -1;
    const escape = Math.atan2((vx * side) / v + (dy / d) * ESCAPE_BRAKE, (-vy * side) / v + (dx / d) * ESCAPE_BRAKE);
    this.threat = { name, body: end.kind === 'impact' ? end.body : null, t: end.t, course: Math.atan2(vy, vx), side, escape };
  }

  /** True when the ship brakes for its target first, and never gets to the end of the coasting path. */
  private stopsBefore(end: number, place: Place | null, intent: Intent): boolean {
    const e = this.arrival?.meeting;
    if (!place || !e || intent.kind === 'pass' || this.frame.id !== place.id) return false;
    return e.t < end - 0.5 && e.distance < (place.body?.zone ?? 60);
  }

  /** A sidestep goes on until the path clears the obstacle by a good margin. */
  private nearMiss(threat: Threat, body: Body, t: number): Threat | null {
    const { path } = this;
    const { system } = this.flight;
    if (!system.bodies.includes(body)) return null;
    let nearest = Infinity;
    let when = t;
    let escape = threat.escape;
    for (let k = 0; k <= THREAT_TIME * 4; k++) {
      const at = t + k / 4;
      if (path.end.kind !== 'open' && at > path.end.t) break;
      const p = path.at(at, this.scratch);
      const { x, y } = p;
      const o = bodyMotion(system, body, at, this.scratch);
      const d = Math.hypot(x - o.x, y - o.y) - body.radius;
      if (d >= nearest) continue;
      nearest = d;
      when = at;
      escape = Math.atan2(y - o.y, x - o.x);
    }
    return when > t && nearest < CLEARANCE + body.radius * 0.15 ? { ...threat, t: when, escape } : null;
  }

  private makeSpace(): Frame {
    const { flight } = this;
    return {
      id: 'space', name: '', body: null,
      motion: (_t, out) => {
        out.x = flight.system.x;
        out.y = flight.system.y;
        out.vx = out.vy = 0;
        return out;
      },
    };
  }

  private updateFlybys(t: number): void {
    if (this.path.empty) {
      this.flybys = [];
      return;
    }
    // The list changes slowly. Four looks per second are enough.
    if (this.path.version !== this.flybyVersion || Math.abs(t - this.flybyTime) > 0.25) {
      this.flybys = findFlybys(this.path);
      this.flybyVersion = this.path.version;
      this.flybyTime = t;
    }
  }

  private updateTarget(place: Place | null, t: number): void {
    if (!place) {
      this.closing = this.targetDistance = 0;
      return;
    }
    const { ship } = this.flight;
    const p = place.motion(t, this.targetMotion);
    const dx = p.x - ship.x;
    const dy = p.y - ship.y;
    const d = Math.hypot(dx, dy) || 1;
    this.targetDistance = Math.max(0, d - place.radius);
    this.closing = ((ship.vx - p.vx) * dx + (ship.vy - p.vy) * dy) / d;
  }

  /**
   * The frame is the leading body. The target takes over a little earlier when
   * the ship is on its way in and soon has to brake for it.
   */
  private updateFrame(place: Place | null, t: number): void {
    const { flight } = this;
    const { leader, ship } = flight;
    if (place && !ship.landed && place.kind !== 'gate' && this.targetTakesOver(place, t)) {
      if (this.frame.id !== place.id) this.frame = { id: place.id, name: place.body?.name ?? place.name, body: place.body, motion: place.motion };
      return;
    }
    if (flight.lane || leader.kind === 'star') {
      this.frame = this.space;
      this.space.name = flight.system.name;
      return;
    }
    if (this.frame.body !== leader || this.frame.id !== leader.id) {
      const { system } = flight;
      this.frame = { id: leader.id, name: leader.name, body: leader, motion: (at, out) => (system === flight.system ? flight.eph.compute(system, at).motion(leader, out) : out) };
    }
  }

  private targetTakesOver(place: Place, t: number): boolean {
    const { leader, lastGround, stats } = this.flight;
    if (place.body && place.body === leader) return true;
    // First get away from the ground that the ship has just left.
    const { end } = this.path;
    if (place.body && leader === lastGround && (this.altitude < this.climbHeight || (end.kind === 'impact' && end.body === leader))) return false;
    const active = this.frame.id === place.id;
    if (active && this.phase === 'brake' && this.targetDistance < 1500) return true;
    const e = this.arrival?.meeting;
    if (!e) return false;
    const reach = place.body ? place.body.zone : 160;
    if (e.distance > reach) return false;
    const stopping = (e.speed * e.speed) / (2 * stats.thrust * 0.6);
    // Standing between planet and moon, the moon must not take over from its host too soon.
    if (this.targetDistance > Math.max(3500, stopping * 1.3) * (active ? 1.2 : 1)) return false;
    const lead = Math.max(5, (stopping / Math.max(e.speed, 1)) * 2.2) * (active ? 1.35 : 1);
    if (place.kind === 'craft' && this.targetDistance < (active ? 420 : 320)) return true;
    return e.t - t < lead;
  }

  private updateMotion(): void {
    const { flight, travel, frame } = this;
    const { ship, leader, contact } = flight;
    if (frame.body && frame.body === (contact.body ?? null)) flight.groundMotion(frame.body, travel);
    else frame.motion(flight.t, travel);
    travel.vx = ship.vx - travel.vx;
    travel.vy = ship.vy - travel.vy;
    travel.x = ship.x - travel.x;
    travel.y = ship.y - travel.y;

    flight.eph.motion(leader, this.leaderMotion);
    this.orbit = orbitAround(leader, ship, this.leaderMotion);
    const near = contact.body ?? leader;
    this.altitude = Math.max(0, contact.altitude);
    const g = flight.groundMotion(near, this.scratch);
    const dx = ship.x - g.x;
    const dy = ship.y - g.y;
    const d = Math.hypot(dx, dy) || 1;
    const vx = ship.vx - g.vx;
    const vy = ship.vy - g.vy;
    this.verticalSpeed = (vx * dx + vy * dy) / d;
    this.lateralSpeed = (dx * vy - dy * vx) / d;
    this.sinkLimit = near.solid ? descentLimit(near, this.altitude, flight.stats) : 0;
  }

  private updateImpact(): void {
    const { end } = this.path;
    const { ship, stats } = this.flight;
    this.brake = null;
    if (end.kind !== 'impact') {
      this.impact = null;
      return;
    }
    this.impact = {
      body: end.body, t: end.t, speed: end.speed, longitude: end.longitude,
      rating: end.body.solid ? rateLanding(stats, ship.hull, end.speed) : 'fatal',
    };
  }

  // --- What to do next -------------------------------------------------------

  private decide(place: Place | null, intent: Intent, t: number): void {
    const { flight } = this;
    const { ship, stats } = flight;
    this.cue = null;
    if (ship.landed) return this.set('ground');
    const { impact } = this;
    if (impact && impact.body.solid) {
      this.brake = landingBrake(this.path, flight.system, impact.body, t, impact.t, stats);
    }
    if (flight.lane && Math.hypot(ship.vx, ship.vy) > 60) {
      this.plotter.reset();
      this.course = null;
      return this.set('ride');
    }
    if (!place) return this.set('free');

    const arriving = this.frame.id === place.id;
    if (arriving && place.kind === 'craft' && this.clearView()) return this.decideMatch(place, t);
    if (arriving && intent.kind === 'land' && this.decideLanding(place, t)) return;
    if (arriving && (intent.kind === 'orbit' || intent.kind === 'dive') && this.decideOrbit(place, intent)) return;
    this.decideTransfer(place, intent, t);
  }

  private set(phase: Phase, cue: Cue | null = null): void {
    this.phase = phase;
    this.cue = cue;
  }

  private decideTransfer(place: Place, intent: Intent, t: number): void {
    const { flight } = this;
    const { ship, stats, leader } = flight;
    const offset = intent.kind === 'orbit' || intent.kind === 'dive' ? (intent.low + intent.high) / 2 : 0;
    const gentle = intent.kind === 'pass' ? 0 : 1;
    const leaving = leader.kind !== 'star' && leader !== place.body;
    const up = Math.atan2(ship.y - this.leaderMotion.y, ship.x - this.leaderMotion.x);
    const low = leaving && this.orbit!.distance < leader.radius * 2;
    const around = this.aroundSun(place, t);
    this.course = this.plotter.solve(ship, t, { place, offset, gentle, up: low ? up : null }, this.dvLeft, stats);
    // A course that waits for the target to come round the sun beats a way around.
    if (around && (!this.course || this.course.blocked || this.course.unsafe)) {
      this.course = this.detour.solve(ship, t, { place: around, offset: 0, gentle: 0, up: low ? up : null }, this.dvLeft * 0.6, stats) ?? this.course;
    }

    const { course, climbHeight } = this;
    const floor = this.phase === 'climb' || this.phase === 'ground' ? climbHeight : climbHeight * 0.4;
    // The straight climb ends once, at a height or at a speed. After that the ship leans into its course.
    if (this.altitude < 5) this.leaning = false;
    if (leaving && this.altitude < floor && this.verticalSpeed < (this.leaning ? 25 : 45)) {
      return this.set('climb', { angle: up, dv: 50 });
    }
    this.leaning = true;
    if (leaving && (!course || course.blocked === leader)) {
      const share = 0.35 + 0.5 * smoothstep(climbHeight, leader.radius * 1.2, this.altitude);
      return this.set('climb', { angle: climbHeading(ship, this.leaderMotion, this.targetMotion, share), dv: 50 });
    }
    if (course?.blocked?.kind === 'star') {
      // Falling past a star with no clear way: gain speed along the orbit and rise.
      const sx = ship.x - flight.system.x;
      const sy = ship.y - flight.system.y;
      const turn = Math.sign(sx * ship.vy - sy * ship.vx) || 1;
      return this.set('burn', { angle: Math.atan2(sy, sx) + turn * 1.25, dv: Math.min(course.dv, 120) });
    }
    if (course?.blocked && course.dv > 8) {
      const obstacle = bodyMotion(flight.system, course.blocked, t, this.scratch);
      const near = Math.hypot(obstacle.x - ship.x, obstacle.y - ship.y) < course.blocked.radius + 500;
      if (near) {
        const wanted = Math.atan2(course.dvy, course.dvx);
        return this.set('burn', { angle: detourHeading(ship, obstacle, course.blocked.radius, wanted), dv: course.dv });
      }
    }
    if (!course) return this.riseFromSun();
    // A small error matters when the path grazes something and the corrected course does not.
    const grazing = this.threat?.body && !course.blocked;
    const tolerance = grazing ? 0.6 : this.phase === 'burn' ? 1.2 : 3 + 0.02 * Math.max(0, course.t - t);
    if (course.dv < tolerance) this.set('coast');
    else this.set('burn', { angle: Math.atan2(course.dvy, course.dvx), dv: course.dv });
  }

  /** No way found yet: gain height above the star, toward the side of the target, until the plotter sees one. */
  private riseFromSun(): void {
    const { system, ship } = this.flight;
    const x = ship.x - system.x;
    const y = ship.y - system.y;
    const height = Math.hypot(x, y) || 1;
    const rising = (x * ship.vx + y * ship.vy) / height;
    if (height > system.radius * 0.8 || rising > RISE_SPEED) return this.set('coast');
    const angle = climbHeading(ship, this.space.motion(0, this.scratch), this.targetMotion, 0.4);
    this.set('burn', { angle, dv: RISE_SPEED - rising });
  }

  /** A point beside the sun, when the straight way leads through its heat. */
  private aroundSun(place: Place, t: number): Place | null {
    const { system, ship, stats } = this.flight;
    if (place.body?.kind === 'star') return null;
    let reach = 0;
    for (const star of system.stars) reach = Math.max(reach, heatRadius(star, stats.heatShield) + (star.orbit?.a ?? 0));
    const sx = ship.x - system.x;
    const sy = ship.y - system.y;
    if (Math.hypot(sx, sy) < reach) return (this.detourPoint = null);
    const p = place.motion(this.course?.t ?? t + 30, this.scratch);
    const dx = p.x - ship.x;
    const dy = p.y - ship.y;
    const f = clamp(-(sx * dx + sy * dy) / (dx * dx + dy * dy), 0, 1);
    let nx = sx + dx * f;
    let ny = sy + dy * f;
    const miss = Math.hypot(nx, ny);
    // A detour that has begun ends only when the way is clearly open.
    // Gravity bends the way inward, so the danger is wider than the hot zone itself.
    const pull = Math.sqrt(1 + (2 * system.mu) / (reach * 150 * 150));
    const margin = reach * pull * (this.detourPoint ? 1.15 : 1);
    const wide = Math.min(margin, Math.hypot(sx, sy) * 0.85, Math.hypot(sx + dx, sy + dy) * 0.85);
    if (f <= 0 || f >= 1 || miss > wide) return (this.detourPoint = null);
    if (this.detourPoint) {
      const point = this.detourPoint.motion(t, this.scratch);
      // Close to the point, the next one farther round takes over. The ship never stops there.
      if (Math.hypot(point.x - ship.x, point.y - ship.y) > DETOUR_AHEAD * Math.hypot(ship.vx, ship.vy) + reach * 0.2) return this.detourPoint;
    }
    if (miss < reach * 0.1) {
      const turn = Math.sign(sx * ship.vy - sy * ship.vx) || 1;
      nx = -dy * turn;
      ny = dx * turn;
      if (nx * ship.vx + ny * ship.vy < 0) {
        nx = -nx;
        ny = -ny;
      }
    }
    const n = Math.hypot(nx, ny);
    const x = system.x + (nx / n) * wide * 1.35;
    const y = system.y + (ny / n) * wide * 1.35;
    this.detourPoint = {
      id: `detour:${x.toFixed(0)}:${y.toFixed(0)}`, name: 'Way around', kind: 'gate', system, body: null, radius: 0,
      motion: (_t, out) => {
        out.x = x;
        out.y = y;
        out.vx = out.vy = 0;
        return out;
      },
    };
    return this.detourPoint;
  }

  /** Height above the leading body at which the straight climb ends. */
  private get climbHeight(): number {
    return Math.min(70, this.flight.leader.radius * 0.45);
  }

  /** Fuel that the rest of the plan needs: burn, stop, and touch down. */
  get fuelNeeded(): number {
    const { stats, ship } = this.flight;
    if (ship.landed) return 0;
    const perSpeed = stats.burn / stats.thrust;
    if (this.course) return (this.course.dv + this.course.arrivalSpeed * 1.2 + LANDING_RESERVE) * perSpeed;
    if (this.impact?.body.solid) return (this.impact.speed * 1.25 + 15) * perSpeed;
    return 0;
  }

  /** True when the ship drifts toward a place at which it can no longer stop. */
  get fuelShort(): boolean {
    const drifting = this.phase === 'coast' || this.phase === 'approach';
    return drifting && this.fuelNeeded * 0.85 > this.flight.ship.fuel;
  }

  /** Returns false while a course correction is the better advice. */
  private decideLanding(place: Place, t: number): boolean {
    const body = place.body!;
    const { stats } = this.flight;
    const { travel } = this;
    const distance = Math.hypot(travel.x, travel.y);
    const speed = Math.hypot(travel.vx, travel.vy);
    const retro = Math.atan2(-travel.vy, -travel.vx);
    const up = Math.atan2(travel.y, travel.x);
    const hits = this.impact?.body === body;
    if (!hits) {
      const e = this.arrival?.meeting;
      // A braking burn that has begun is finished, even if the path swings off the target.
      const committed = this.phase === 'brake' && speed > 18;
      if (!committed && distance > body.radius * 2.4 && this.closing > 0 && e) {
        // Heading past the target. Correct the course while there is time, then brake anyway.
        this.brake = matchBrake(this.path, place, t, e.t, stats);
        if (this.brake.t - t > 1.5) return false;
      } else if (!committed && distance > body.radius * 2.4) return false;
      // Passing or circling low: burn against the motion until the path meets the ground.
      this.course = null;
      this.set('brake', { angle: speed > 3 ? retro : up, dv: Math.max(5, speed * 0.5) });
      return true;
    }
    this.course = null;
    const brake = this.brake!;
    const lean = this.brakingLean(body, brake.t, t);
    if (lean !== null) {
      this.set('brake', { angle: retro + lean, dv: speed });
      return true;
    }
    // Low and slow, the nose belongs up, whatever the drift.
    const slow = this.altitude < 40 && speed < 12;
    if (!slow && brake.t - t > 0.35 && !(this.phase === 'brake' && brake.t - t < 1.2)) {
      this.set('approach', { angle: retro, dv: 0 });
      return true;
    }
    this.set('brake', { angle: slow ? up : retro, dv: Math.max(0, -this.verticalSpeed - this.sinkLimit * 0.6) });
    return true;
  }

  /** The turn of a braking burn that has to start now because a body gets in the way of the normal one, or null. */
  private brakingLean(body: Body, start: number, t: number): number | null {
    const { path } = this;
    const { system, stats } = this.flight;
    if (this.sidestep) return this.sidestep.lean;
    if (start - t > LEAN_AHEAD || !brakingBlocked(path, system, body, start, stats, 0)) return null;
    const lean = LEANS.find((angle) => !brakingBlocked(path, system, body, t, stats, angle));
    if (lean === undefined) return null;
    this.sidestep = { lean, until: t + LEAN_HOLD };
    return lean;
  }

  private decideOrbit(place: Place, intent: { low: number; high: number }): boolean {
    const body = place.body!;
    const leading = this.flight.leader === body;
    const orbit = leading ? this.orbit! : orbitAround(body, this.flight.ship, this.targetMotion);
    const middle = (intent.low + intent.high) / 2;
    const { distance } = orbit;
    const inBand = orbit.periapsis > intent.low * 0.985 && orbit.apoapsis < intent.high * 1.015;
    if (inBand) {
      this.course = null;
      this.set('orbit');
      return true;
    }
    const spin = Math.sign(orbit.tangentialSpeed) || 1;
    const ux = this.travel.x / distance;
    const uy = this.travel.y / distance;
    const up = Math.atan2(uy, ux);
    const { stats, ship } = this.flight;
    // What the ship's own speed does not carry yet, in m/s².
    const weight = Math.max(0, body.mu / distance ** 2 - orbit.tangentialSpeed ** 2 / distance);
    // From the ground: climb, lean over early, and stop when the top of the path is high enough.
    if (distance < intent.low && orbit.apoapsis < middle) {
      this.course = null;
      // On a heavy world most of the push has to carry the weight. Lean only as far as the ship still rises.
      const lift = clamp((weight + (12 - orbit.radialSpeed) / 0.8) / stats.thrust, 0, 1);
      const lean = Math.min(1.25 * smoothstep(12, intent.low - body.radius, this.altitude), Math.acos(lift));
      this.set('climb', { angle: up + spin * lean, dv: 50 });
      return true;
    }
    if (distance < intent.low && orbit.radialSpeed > 4) {
      this.course = null;
      this.set('approach', { angle: up + (spin * Math.PI) / 2, dv: 0 });
      return true;
    }
    const wantedRadial = clamp((middle - distance) * 0.22, -14, 14);
    const m = this.targetMotion;
    // Too slow to stay up yet: part of the push has to carry the weight for as long as the burn lasts.
    const sideways = Math.sqrt(Math.max(stats.thrust ** 2 - weight ** 2, (stats.thrust * 0.3) ** 2));
    const sag = weight * Math.max(0.8, Math.abs(orbit.circularSpeed - Math.abs(orbit.tangentialSpeed)) / sideways);
    const dvx = -uy * spin * orbit.circularSpeed + ux * (wantedRadial + sag) - (ship.vx - m.vx);
    const dvy = ux * spin * orbit.circularSpeed + uy * (wantedRadial + sag) - (ship.vy - m.vy);
    const dv = Math.hypot(dvx, dvy);
    const falling = orbit.radialSpeed < 0;
    const committed = this.phase === 'capture' && distance < body.zone;
    const timeToBand = (distance - middle) / Math.max(1, -orbit.radialSpeed);
    const lowPoint = Math.abs(orbit.radialSpeed) < 12 && distance < intent.high * 1.5;
    const reached = committed || lowPoint || distance < intent.high * 1.06 || (falling && timeToBand < (dv / stats.thrust) * 0.75 + 0.4);
    if (!reached) {
      // Still on the way in: correct the course until the low point fits.
      if (!leading || !falling || orbit.periapsis < intent.low * 0.94 || orbit.periapsis > intent.high * 1.05) return false;
      this.course = null;
      this.set('approach', { angle: Math.atan2(dvy, dvx), dv: 0 });
      return true;
    }
    this.course = null;
    this.set('capture', { angle: Math.atan2(dvy, dvx), dv });
    return true;
  }

  /** True when no ground lies between the ship and the target, and the ship is not just taking off. */
  private clearView(): boolean {
    const { leader, ship } = this.flight;
    if (leader.kind === 'star') return true;
    if (this.altitude < 40 && this.verticalSpeed < 20) return false;
    const { leaderMotion: at, targetMotion: to } = this;
    const dx = to.x - ship.x;
    const dy = to.y - ship.y;
    const f = clamp(((at.x - ship.x) * dx + (at.y - ship.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    return Math.hypot(ship.x + dx * f - at.x, ship.y + dy * f - at.y) > leader.radius * 1.05 + 10;
  }

  private decideMatch(place: Place, t: number): void {
    const { travel } = this;
    const e = this.encounter;
    this.course = null;
    const incoming = e !== null && e.distance < 60 && e.t - t > 0.5;
    if (incoming) {
      this.brake = matchBrake(this.path, place, t, e.t, this.flight.stats);
      if (this.brake.t - t > 0.3) return this.set('approach', { angle: Math.atan2(-travel.vy, -travel.vx), dv: 0 });
    }
    // Fly at the target with a speed that can still be braked.
    const d = Math.hypot(travel.x, travel.y) || 1;
    const wanted = clamp(Math.sqrt(2 * this.flight.stats.thrust * 0.35 * Math.max(0, d - 18)), 0, 60);
    const dvx = (-travel.x / d) * wanted - travel.vx;
    const dvy = (-travel.y / d) * wanted - travel.vy;
    const dv = Math.hypot(dvx, dvy);
    this.set('match', dv > 2.5 ? { angle: Math.atan2(dvy, dvx), dv } : null);
  }

  /**
   * Heading for the prograde and retrograde keys. Close to the ground and
   * almost at rest there is no clear direction of travel, so the nose goes up.
   */
  holdAngle(retrograde: boolean): number {
    const { flight, travel, frame } = this;
    const { ship } = flight;
    if (frame.body && flight.contact.body === frame.body) flight.groundMotion(frame.body, this.scratch);
    else frame.motion(flight.t, this.scratch);
    const vx = ship.vx - this.scratch.vx;
    const vy = ship.vy - this.scratch.vy;
    const along = Math.atan2(vy, vx) + (retrograde ? Math.PI : 0);
    if (!frame.body || this.altitude > 60) return along;
    const up = Math.atan2(travel.y, travel.x);
    const calm = 1 - smoothstep(2, 9, Math.hypot(vx, vy));
    return up + wrapAngle(along - up) * (1 - calm);
  }

  /** Pull of the leading body here, in m/s². */
  get localGravity(): number {
    const { leader, contact } = this.flight;
    return contact.body === leader && this.altitude < 1 ? surfaceGravity(leader) : leader.mu / Math.max(1, this.orbit?.distance ?? 1) ** 2;
  }
}
