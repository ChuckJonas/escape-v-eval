/**
 * The course plotter answers one question: which change of velocity, made now,
 * brings the ship to the target? It fires virtual ships through the real
 * gravity of the system and corrects the aim until one of them arrives.
 *
 * It keeps the arrival time steady while the pilot burns, so the marker on the
 * screen moves smoothly and the remaining burn counts down to zero.
 */
import { clamp, motion, wrapAngle, type Motion } from '../core/math.ts';
import type { Ephemeris } from '../sim/ephemeris.ts';
import { Flow, hitRock, nearBelt } from '../sim/flow.ts';
import { heatRadius } from '../sim/hazards.ts';
import type { Ship, ShipStats } from '../sim/ship.ts';
import type { Body } from '../universe/types.ts';
import type { Universe } from '../universe/universe.ts';
import type { Place } from './place.ts';

export interface CourseGoal {
  place: Place;
  /** Passing distance from the centre. 0 aims straight at the target. */
  offset: number;
  /** How much a slow arrival is worth: 1 for landings, 0 for flying through. */
  gentle: number;
  /** Direction away from the ground, while the ship is still low over a body. */
  up: number | null;
}

export interface CourseSolution {
  /** Velocity change still to make. */
  dvx: number;
  dvy: number;
  dv: number;
  /** Arrival time. */
  t: number;
  /** Speed relative to the target on arrival. */
  arrivalSpeed: number;
  /** A body on the way, if the course does not clear it. */
  blocked: Body | null;
  /** Leads through heat, radiation, or debris. */
  unsafe: boolean;
}

interface Shot {
  missX: number;
  missY: number;
  speed: number;
  blocked: Body | null;
  /** Passes through heat, radiation, or a rock. */
  unsafe: boolean;
}

interface Aim {
  vx: number;
  vy: number;
  t: number;
  cost: number;
  shot: Shot;
}

const CANDIDATES = 9;
const MAX_SHOT_STEPS = 260;
/** A virtual ship that gets faster than this has dived through a star or thick air. The steps are too coarse for that. */
const WILD_SPEED = 6000;
/** Speed change kept for the last part of a landing, in m/s. */
export const LANDING_RESERVE = 70;

/** Added to the cost of an aim that still misses by far. It is not a course yet, but a start to work on. */
const UNFINISHED = 1e5;
/** The result of a shot that went astray: a miss that no plan would choose. */
const LOST_SHOT: Shot = { missX: 1e7, missY: 1e7, speed: WILD_SPEED, blocked: null, unsafe: true };

export class CoursePlotter {
  private flow: Flow;
  private best: Aim | null = null;
  private goalId = '';
  private side = 1;
  /** Candidate that the background search tries next. */
  private cursor = 0;
  private heatShield = 0;
  /** Value of one second of travel in m/s of fuel. */
  private haste = 2.7;
  private thrust = 30;
  private dvLeft = 1000;
  private heading = 0;
  private turnRate = 2;

  constructor(universe: Universe) {
    this.flow = new Flow(universe);
  }

  reset(): void {
    this.best = null;
  }

  /** `dvLeft` is the speed change that the remaining fuel can buy. */
  solve(ship: Ship, t: number, goal: CourseGoal, dvLeft: number, stats: ShipStats): CourseSolution | null {
    const id = `${goal.place.id}:${goal.offset.toFixed(0)}`;
    const { thrust } = stats;
    this.heatShield = stats.heatShield;
    this.thrust = thrust;
    this.dvLeft = dvLeft;
    this.heading = ship.angle;
    this.turnRate = stats.turnLimit * 0.8;
    this.haste = 2.7 * (thrust / 30) * clamp(dvLeft / 750, 0.35, 1);
    if (id !== this.goalId) {
      this.goalId = id;
      this.best = null;
    }
    if (this.best && this.best.t - t < 1.2) this.best = null;
    if (!this.best) {
      this.pickSide(ship, t, goal);
      for (let k = 0; k < CANDIDATES; k++) this.consider(ship, t, goal, k);
    } else {
      this.best = this.refine(ship, t, goal, this.best, 2);
      const dv = Math.hypot(this.best.vx - ship.vx, this.best.vy - ship.vy);
      // On course: leave it alone. Otherwise keep looking for something better.
      if (dv > 6 || this.best.shot.blocked || this.best.shot.unsafe) {
        this.consider(ship, t, goal, this.cursor);
        this.cursor = (this.cursor + 1) % CANDIDATES;
      }
    }
    const best = this.best as Aim | null;
    if (!best || best.cost >= UNFINISHED) return null;
    const dvx = best.vx - ship.vx;
    const dvy = best.vy - ship.vy;
    return { dvx, dvy, dv: Math.hypot(dvx, dvy), t: best.t, arrivalSpeed: best.shot.speed, blocked: best.shot.blocked, unsafe: best.shot.unsafe };
  }

  /** Passes the target on the side that the ship already leans to. */
  private pickSide(ship: Motion, t: number, goal: CourseGoal): void {
    const p = goal.place.motion(t, scratch);
    const turn = (ship.x - p.x) * (ship.vy - p.vy) - (ship.y - p.y) * (ship.vx - p.vx);
    this.side = turn >= 0 ? 1 : -1;
  }

  private consider(ship: Motion, t: number, goal: CourseGoal, k: number): void {
    const p = goal.place.motion(t, scratch);
    const d = Math.max(60, Math.hypot(p.x - ship.x, p.y - ship.y));
    const base = Math.sqrt((1.6 * d) / this.haste);
    const flightTime = base * 0.45 * 1.32 ** k;
    const arrival = goal.place.motion(t + flightTime, scratch);
    const start: Aim = {
      vx: (arrival.x - ship.x) / flightTime, vy: (arrival.y - ship.y) / flightTime,
      t: t + flightTime, cost: Infinity, shot: NO_SHOT,
    };
    const aim = this.refine(ship, t, goal, start, 7);
    // Change plans only for a clear gain.
    if (!this.best || aim.cost < this.best.cost * 0.88 - 3) this.best = aim;
  }

  /** Quasi-Newton shooting: `rounds` corrections of the launch velocity. */
  private refine(ship: Motion, t: number, goal: CourseGoal, from: Aim, rounds: number): Aim {
    const flightTime = from.t - t;
    let { vx, vy } = from;
    // How the arrival point answers to the launch velocity. Starts as free flight.
    let jxx = flightTime;
    let jxy = 0;
    let jyx = 0;
    let jyy = flightTime;
    let shot = this.shoot(ship, vx, vy, t, from.t, goal);
    let bestShot = shot;
    let bestVx = vx;
    let bestVy = vy;
    const size = (s: Shot): number => Math.hypot(s.missX, s.missY);
    const close = Math.max(3, goal.place.radius * 0.04);
    for (let n = 0; n < rounds && size(shot) > close; n++) {
      const det = jxx * jyy - jxy * jyx;
      if (Math.abs(det) < 1e-6) break;
      let sx = -(jyy * shot.missX - jxy * shot.missY) / det;
      let sy = -(jxx * shot.missY - jyx * shot.missX) / det;
      const step = Math.hypot(sx, sy);
      const limit = 60;
      if (step > limit) {
        sx *= limit / step;
        sy *= limit / step;
      }
      vx += sx;
      vy += sy;
      const next = this.shoot(ship, vx, vy, t, from.t, goal);
      // Broyden update of the answer matrix.
      const s2 = sx * sx + sy * sy;
      if (s2 > 1e-9) {
        const ex = next.missX - shot.missX - (jxx * sx + jxy * sy);
        const ey = next.missY - shot.missY - (jyx * sx + jyy * sy);
        jxx += (ex * sx) / s2;
        jxy += (ex * sy) / s2;
        jyx += (ey * sx) / s2;
        jyy += (ey * sy) / s2;
      }
      shot = next;
      if (size(shot) < size(bestShot)) {
        bestShot = shot;
        bestVx = vx;
        bestVy = vy;
      }
    }
    const miss = size(bestShot);
    const allowed = Math.max(40, goal.place.radius * 0.6);
    const dv = Math.hypot(bestVx - ship.vx, bestVy - ship.vy);
    // Low over a body, a burn toward the ground is a poor plan.
    const down = goal.up !== null && dv > 8 && Math.cos(Math.atan2(bestVy - ship.vy, bestVx - ship.vx) - goal.up) < -0.25;
    // Fuel for the burn, the stop, and the landing has to be in the tank.
    const need = dv + goal.gentle * (bestShot.speed * 1.2 + LANDING_RESERVE);
    const short = Math.max(0, need - this.dvLeft * 0.9);
    const cost = miss > allowed * 6 ? UNFINISHED + miss
      : (down ? 200 : 0) + short * 4 + dv + goal.gentle * 0.6 * bestShot.speed + this.haste * flightTime
        + (miss > allowed ? 60 : 0) + (bestShot.blocked ? 400 : 0) + (bestShot.unsafe ? 180 : 0);
    return { vx: bestVx, vy: bestVy, t: from.t, cost, shot: bestShot };
  }

  /** Flies a virtual ship to the arrival time and measures by how much it misses. */
  private shoot(ship: Motion, vx: number, vy: number, t0: number, t1: number, goal: CourseGoal): Shot {
    const { flow } = this;
    const target = goal.place.body;
    flow.softened = target;
    const s: Motion = { x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy };
    // A long burn is not a kick: the virtual ship accelerates like the real one.
    const dvx = vx - ship.vx;
    const dvy = vy - ship.vy;
    const dv = Math.hypot(dvx, dvy);
    // First it has to turn. Short burns skip this, or the aim would never settle.
    const turn = dv > 8 ? Math.abs(wrapAngle(Math.atan2(dvy, dvx) - this.heading)) / this.turnRate + 0.15 : 0;
    const burnStart = Math.min(t0 + turn, t0 + (t1 - t0) * 0.4);
    const burnEnd = Math.min(burnStart + dv / this.thrust, t1);
    const push = burnEnd > burnStart ? dv / (burnEnd - burnStart) : 0;
    const px = dv > 0 ? (dvx / dv) * push : 0;
    const py = dv > 0 ? (dvy / dv) * push : 0;
    let t = t0;
    let blocked: Body | null = null;
    let unsafe = false;
    /** Step length at which the nearest obstacle is still seen clearly. */
    let clear = 1;
    for (let n = 0; n < MAX_SHOT_STEPS && t < t1 - 1e-6; n++) {
      const system = flow.locate(s.x, s.y);
      const eph = flow.after.compute(system, t);
      flow.accelerate(system, eph, s.x, s.y, s.vx, s.vy);
      const burning = t >= burnStart - 1e-6 && t < burnEnd - 1e-6;
      const next = t < burnStart - 1e-6 ? burnStart : burning ? burnEnd : t1;
      const inBelt = nearBelt(system, eph, s, 260);
      const h = Math.min(next - t, inBelt ? 0.5 : burning ? 0.7 : 2.5, 0.14 / Math.sqrt(flow.gradient), clear);
      flow.step(s, t, h, burning ? px : 0, burning ? py : 0);
      t += h;
      const after = flow.after;
      clear = 2.5;
      const speed = Math.hypot(s.vx, s.vy) + 60;
      if (!(speed < WILD_SPEED)) {
        flow.softened = null;
        return LOST_SHOT;
      }
      for (const body of system.bodies) {
        if (body === target) continue;
        const d = sweptDistance(s, after, body, h);
        clear = Math.min(clear, Math.max(0.2, (0.5 * (d - body.radius) + 30) / speed));
        if (d < body.radius * 1.1 + 15) blocked = body;
        if (body.heat && d < heatRadius(body, this.heatShield)) unsafe = true;
        if (body.radiation && d < body.radiation.outer * 1.02 && d > body.radiation.inner) unsafe ||= t - t0 > 6;
      }
      if (inBelt && hitRock(system, after, s, h)) unsafe = true;
    }
    flow.softened = null;

    const p = goal.place.motion(t1, scratch);
    let ax = p.x;
    let ay = p.y;
    if (goal.offset > 0) {
      // Aim beside the target, at a right angle to the way in.
      const dx = s.vx - p.vx;
      const dy = s.vy - p.vy;
      const d = Math.hypot(dx, dy) || 1;
      ax += (dy / d) * goal.offset * this.side;
      ay -= (dx / d) * goal.offset * this.side;
    }
    return { missX: s.x - ax, missY: s.y - ay, speed: Math.hypot(s.vx - p.vx, s.vy - p.vy), blocked, unsafe };
  }
}

/** Smallest distance to the body's centre during the last `h` seconds. */
function sweptDistance(s: Motion, eph: Ephemeris, body: Body, h: number): number {
  const k = body.index;
  const dx = s.x - eph.x[k]!;
  const dy = s.y - eph.y[k]!;
  const wx = s.vx - eph.vx[k]!;
  const wy = s.vy - eph.vy[k]!;
  const back = clamp((dx * wx + dy * wy) / (wx * wx + wy * wy + 1e-9), 0, h);
  return Math.hypot(dx - wx * back, dy - wy * back);
}

const NO_SHOT: Shot = { missX: 0, missY: 0, speed: 0, blocked: null, unsafe: false };
const scratch = motion();

/** Direction that leaves `body` and leads around it toward the target. */
export function climbHeading(ship: Motion, bodyAt: Motion, targetAt: Motion, share: number): number {
  const up = Math.atan2(ship.y - bodyAt.y, ship.x - bodyAt.x);
  const cross = Math.cos(up) * (targetAt.y - bodyAt.y) - Math.sin(up) * (targetAt.x - bodyAt.x);
  return up + Math.sign(cross || 1) * share * (Math.PI / 2);
}

/** Direction that passes `obstacle` on the side that the wanted heading lies on. */
export function detourHeading(ship: Motion, at: Motion, radius: number, wanted: number): number {
  const dx = at.x - ship.x;
  const dy = at.y - ship.y;
  const d = Math.hypot(dx, dy);
  const toward = Math.atan2(dy, dx);
  const halfWidth = Math.asin(clamp((radius * 1.3 + 30) / Math.max(d, 1), 0, 1));
  const drift = Math.atan2(ship.vy - at.vy, ship.vx - at.vx);
  // The motion the ship already has says which way is shorter.
  const lean = wrapAngle(drift - toward) + 0.35 * wrapAngle(wanted - toward);
  return toward + Math.sign(lean || 1) * (halfWidth + 1.1);
}
