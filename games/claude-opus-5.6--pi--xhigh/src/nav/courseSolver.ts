import { clamp } from '../core/math.ts';
import { heatDamage, type Body } from '../sim/body.ts';
import { DT, SHIP_FOOT, STEPS_PER_SECOND } from '../sim/constants.ts';
import { GravityField } from '../sim/gravity.ts';
import type { Motion } from '../sim/motion.ts';
import type { Universe } from '../sim/universe.ts';
import { departureVelocity, solveLambert } from './lambert.ts';

/** What the ship wants to do at the target. */
export type GoalMode = 'land' | 'orbit' | 'flyby';

export interface Goal {
  body: Body;
  mode: GoalMode;
  /** Wanted altitude of the pass, for orbits and flybys. */
  altitude: number;
  /** Highest altitude that still counts. */
  ceiling: number;
}

/** What the ship can do. */
export interface Power {
  /** Speed change that the fuel allows. */
  budget: number;
  /** Acceleration at full power. */
  acceleration: number;
  /** Seconds until the engine can push in a new direction. */
  delay: number;
  /** Share of a star's heat that gets through to the hull. */
  heatFactor: number;
}

/** A burn that leads to the target. */
export interface Course {
  /** Velocity change to make now. */
  dvx: number;
  dvy: number;
  dv: number;
  arrivalStep: number;
  /** Speed relative to the target on arrival, before the target's gravity adds to it. */
  arrivalSpeed: number;
  cost: number;
}

interface Attempt {
  flightSeconds: number;
  growingAngle: boolean;
  /** Which side of the target to pass on, for orbits and flybys. */
  side: 1 | -1;
}

interface Solution extends Course, Attempt {}

/** The target as it will be on arrival. */
interface ArrivalTarget {
  goal: Goal;
  side: 1 | -1;
  x: number;
  y: number;
  velocity: { x: number; y: number };
}

/** Flight times to try, as multiples of the natural one for the distance. */
const TIME_FACTORS = [0.35, 0.5, 0.7, 0.9, 1.15, 1.5, 2, 2.8];

/** Integration strides: short near bodies, long in open space. */
const STRIDE_NEAR = 4;
const STRIDE_OPEN = 15;
const STRIDE_STELLAR = 30;

/** Speed change that one point of hull is worth, and the most hull that a course may cost. */
const HULL_COST = 40;
const MAX_HULL_LOSS = 12;

const MAX_NEWTON_ROUNDS = 5;

/** Extra cost of a course that skims another body. A late burn there ends badly, so it has to be worth it. */
const CLOSE_PASS_COST = 110;

/** Seconds after a pass during which the path must stay clear. */
export const SAFE_AFTER_PASS = 18;

/** Updates for which a course outlives its last successful check. */
const MAX_STALE_UPDATES = 45;

/**
 * Finds the burn that takes the ship from where it is to a moving target.
 *
 * A textbook two-body solution gives the first guess. Then the solver flies
 * the guess through the real gravity field with coarse steps, looks at the
 * miss, and corrects the guess until it arrives. It keeps scanning other
 * flight times in the background, a little in every frame.
 */
export class CourseSolver {
  /** Best course so far, or null while there is none. */
  course: Course | null = null;

  private readonly universe: Universe;
  private readonly field: GravityField;
  private goal: Goal | null = null;
  private solution: Solution | null = null;
  private scanIndex = 0;
  private scanBest: Solution | null = null;
  private staleUpdates = 0;

  /** Share of the usual distance to keep from bodies along the way. */
  private caution = 1;

  // Results of the last simulated flight.
  private endX = 0;
  private endY = 0;
  private endVx = 0;
  private endVy = 0;

  constructor(universe: Universe) {
    this.universe = universe;
    this.field = new GravityField(universe);
  }

  reset(goal: Goal | null): void {
    this.goal = goal;
    this.solution = null;
    this.course = null;
    this.scanIndex = 0;
    this.scanBest = null;
  }

  /**
   * Refines the current course and tries some alternatives.
   * @param power what the engine and the fuel allow
   * @param settled true when the player follows the course already. Then the
   *   solver keeps it unless something much better turns up.
   */
  update(ship: Motion, step: number, power: Power, settled: boolean, attempts = 1): void {
    const goal = this.goal;
    if (!goal) return;
    if (this.solution) {
      const refined = this.refine(ship, step, goal, this.solution, power);
      if (refined) {
        this.solution = refined;
        this.staleUpdates = 0;
      } else if (++this.staleUpdates > MAX_STALE_UPDATES) {
        this.solution = null;
      } else {
        // Keep pointing the same way over a short gap, so that the needle stays calm.
        this.solution.dv = Math.hypot(this.solution.dvx, this.solution.dvy);
      }
    }
    for (let i = 0; i < attempts; i++) this.scan(ship, step, goal, power, settled);
    this.course = this.solution;
  }

  /** Tells the solver that the engine changed the velocity since the last update. */
  noteThrust(dvx: number, dvy: number): void {
    if (!this.solution) return;
    this.solution.dvx -= dvx;
    this.solution.dvy -= dvy;
  }

  private scan(ship: Motion, step: number, goal: Goal, power: Power, settled: boolean): void {
    const sides = goal.mode === 'land' ? 1 : 2;
    const variants = 2 * sides;
    const total = TIME_FACTORS.length * variants;
    const factor = TIME_FACTORS[Math.floor(this.scanIndex / variants)]!;
    const variant = this.scanIndex % variants;
    const found = this.attempt(ship, step, goal, power, {
      flightSeconds: clamp(this.naturalTime(ship, step, goal, power) * factor, 4, 300),
      growingAngle: variant % 2 === 0,
      side: variant < 2 ? 1 : -1,
    });
    if (found && (!this.scanBest || found.cost < this.scanBest.cost)) this.scanBest = found;
    if (++this.scanIndex < total) return;
    this.scanIndex = 0;
    const best = this.scanBest;
    this.scanBest = null;
    if (!best) return;
    const current = this.solution;
    const margin = settled ? 0.6 : 0.88;
    if (!current || best.cost < current.cost * margin - 4) {
      this.solution = best;
      this.staleUpdates = 0;
    }
  }

  /** The flight time that balances fuel against patience. */
  private naturalTime(ship: Motion, step: number, goal: Goal, power: Power): number {
    const system = this.universe.systemOf(goal.body);
    const distance = Math.hypot(
      system.bodyX(goal.body, step) - ship.x, system.bodyY(goal.body, step) - ship.y,
    );
    return Math.sqrt((2 * Math.max(distance, 60)) / this.secondPrice(ship, goal, power));
  }

  /** Speed change that one second of flight time is worth. Rich tanks fly faster, and nobody likes a long void. */
  private secondPrice(ship: Motion, goal: Goal, power: Power): number {
    const goalSystem = this.universe.systemOf(goal.body);
    const voyage = Math.hypot(ship.x - goalSystem.x, ship.y - goalSystem.y) > goalSystem.radius * 1.1;
    return clamp((power.budget / 170) * (voyage ? 1.4 : 1), 1.5, 18);
  }

  private attempt(
    ship: Motion, step: number, goal: Goal, power: Power, attempt: Attempt,
  ): Solution | null {
    const arrivalStep = step + Math.round(attempt.flightSeconds * STEPS_PER_SECOND);
    const guess = this.firstGuess(ship, step, arrivalStep, goal, attempt.growingAngle);
    if (!guess) return null;
    this.caution = 1;
    return this.converge(ship, step, goal, power, attempt, arrivalStep, guess.x - ship.vx, guess.y - ship.vy, MAX_NEWTON_ROUNDS);
  }

  private refine(ship: Motion, step: number, goal: Goal, old: Solution, power: Power): Solution | null {
    if (old.arrivalStep - step < STEPS_PER_SECOND) return null;
    // A course that is already flown may come closer to things than a new one.
    this.caution = 0.25;
    return this.converge(
      ship, step, goal, power, old, old.arrivalStep, old.dvx, old.dvy, 3,
    );
  }

  /** Newton's method on the miss distance. */
  private converge(
    ship: Motion, step: number, goal: Goal, power: Power, attempt: Attempt,
    arrivalStep: number, dvx: number, dvy: number, rounds: number,
  ): Solution | null {
    const body = goal.body;
    const system = this.universe.systemOf(body);
    const target: ArrivalTarget = {
      goal,
      side: attempt.side,
      x: system.bodyX(body, arrivalStep),
      y: system.bodyY(body, arrivalStep),
      velocity: { x: 0, y: 0 },
    };
    system.bodyVelocity(body, arrivalStep, target.velocity);
    const tolerance = Math.max(4, body.radius * 0.12);
    const miss = { x: 0, y: 0 };
    const missX = { x: 0, y: 0 };
    const missY = { x: 0, y: 0 };

    for (let round = 0; round <= rounds; round++) {
      const danger = this.missOf(ship, dvx, dvy, power, step, arrivalStep, target, miss);
      if (Math.hypot(miss.x, miss.y) < tolerance) {
        if (danger === Infinity) return null;
        const approach = Math.hypot(this.endVx - target.velocity.x, this.endVy - target.velocity.y);
        // A pass must not end in the next thing behind it.
        const beyond = arrivalStep + SAFE_AFTER_PASS * STEPS_PER_SECOND;
        if (goal.mode !== 'land' && this.fly(ship, dvx, dvy, power, step, beyond, goal) === Infinity) return null;
        const dv = Math.hypot(dvx, dvy);
        const fuel = dv + arrivalCost(goal, approach);
        const seconds = (arrivalStep - step) * DT;
        const overspend = Math.max(0, fuel - power.budget * 0.9);
        // The plan assumes short burns. Keep away from trips that would be mostly burning.
        const haste = Math.max(0, fuel / power.acceleration - seconds * 0.45);
        return {
          ...attempt, dvx, dvy, dv, arrivalStep, arrivalSpeed: approach,
          cost: fuel + seconds * this.secondPrice(ship, goal, power) + overspend * 3 + haste * 60 + danger,
        };
      }
      if (round === rounds) break;

      const h = 0.4;
      this.missOf(ship, dvx + h, dvy, power, step, arrivalStep, target, missX);
      this.missOf(ship, dvx, dvy + h, power, step, arrivalStep, target, missY);
      const a = (missX.x - miss.x) / h;
      const c = (missX.y - miss.y) / h;
      const b = (missY.x - miss.x) / h;
      const d = (missY.y - miss.y) / h;
      const det = a * d - b * c;
      if (Math.abs(det) < 1e-6) return null;
      let stepX = -(d * miss.x - b * miss.y) / det;
      let stepY = -(a * miss.y - c * miss.x) / det;
      const size = Math.hypot(stepX, stepY);
      const limit = 25 + 0.35 * Math.hypot(ship.vx + dvx, ship.vy + dvy);
      if (size > limit) {
        stepX *= limit / size;
        stepY *= limit / size;
      }
      dvx += stepX;
      dvy += stepY;
    }
    return null;
  }

  /**
   * How far from the aim point a burn leads. To land, the aim is
   * the centre of the target. To pass, it is the place where the ship is at the
   * wanted distance and moves neither closer nor away. Returns the danger on
   * the way, see fly().
   */
  private missOf(
    ship: Motion, dvx: number, dvy: number, power: Power, step: number, arrivalStep: number,
    target: ArrivalTarget, out: { x: number; y: number },
  ): number {
    const { goal } = target;
    const danger = this.fly(ship, dvx, dvy, power, step, arrivalStep, goal);
    out.x = this.endX - target.x;
    out.y = this.endY - target.y;
    if (goal.mode !== 'land') {
      const relVx = this.endVx - target.velocity.x;
      const relVy = this.endVy - target.velocity.y;
      const speed = Math.max(1e-3, Math.hypot(relVx, relVy));
      const pass = (goal.body.radius + goal.altitude) * target.side;
      out.x -= (-relVy / speed) * pass;
      out.y -= (relVx / speed) * pass;
    }
    return danger;
  }

  /**
   * Burns, then coasts to the arrival step, with coarse steps. For a landing
   * the target's own gravity is left out, so that its centre is a point like
   * any other. Returns the danger on the way as an extra cost: 0 for a clear
   * path, more for a hot one, and Infinity when it hits something.
   */
  private fly(
    ship: Motion, dvx: number, dvy: number, power: Power, step: number, arrivalStep: number, goal: Goal,
  ): number {
    const { field } = this;
    let { x, y, vx, vy } = ship;
    const dv = Math.hypot(dvx, dvy);
    let burnFrom = power.delay;
    let toBurn = dv;
    const target = goal.body;
    const massless = goal.mode === 'land' ? target : null;
    let danger = 0;
    /** 0 far from everything on the way, 1 at the closest pass that is allowed. */
    let closeness = 0;
    field.evaluate(x, y, step, massless);
    // The ship may start low. It only must not come down from there.
    const origin = field.moon ?? field.planet;
    const lowest = origin ? this.distanceTo(origin, x, y, step) - 5 : 0;
    let lastBody = origin;
    let lastDistance = lowest;
    while (step < arrivalStep) {
      const near = field.planet !== null;
      const wide = field.system || toBurn > 0 ? STRIDE_OPEN : STRIDE_STELLAR;
      const stride = Math.min(arrivalStep - step, near ? STRIDE_NEAR : wide);
      const dt = stride * DT;
      vx += field.ax * dt * 0.5;
      vy += field.ay * dt * 0.5;
      x += vx * dt;
      y += vy * dt;
      step += stride;
      field.evaluate(x, y, step, massless);
      vx += field.ax * dt * 0.5;
      vy += field.ay * dt * 0.5;
      if (toBurn > 0) {
        const push = Math.min(toBurn, power.acceleration * Math.max(0, dt - burnFrom));
        burnFrom = Math.max(0, burnFrom - dt);
        toBurn -= push;
        vx += (dvx / dv) * push;
        vy += (dvy / dv) * push;
      }

      const system = field.system;
      if (!system) continue;
      const body = field.moon ?? field.planet;
      if (body) {
        if (body === target) continue;
        const distance = this.distanceTo(body, x, y, step);
        const berth = body.radius * 0.12 + (body.parent ? 10 : 45) + (body.landable ? 0 : 25);
        const ground = body.radius + SHIP_FOOT + 5;
        const limit = Math.min(ground + berth * this.caution, body === origin ? Math.max(ground, lowest) : Infinity);
        const sinking = body !== lastBody || distance < lastDistance;
        if (distance < limit && sinking) danger = Infinity;
        if (body !== origin) closeness = Math.max(closeness, 1 - (distance - limit) / body.radius);
        lastBody = body;
        lastDistance = distance;
      } else {
        for (const star of system.stars) {
          if (star === target) continue;
          const distance = Math.hypot(x - system.bodyX(star, step), y - system.bodyY(star, step));
          if (distance < star.radius * 1.2 + 30) danger = Infinity;
          else if (distance < star.star!.heatRadius) {
            danger += heatDamage(star, distance) * power.heatFactor * dt * HULL_COST;
          }
        }
      }
    }
    this.endX = x;
    this.endY = y;
    this.endVx = vx;
    this.endVy = vy;
    return danger > MAX_HULL_LOSS * HULL_COST ? Infinity : danger + closeness * CLOSE_PASS_COST;
  }

  private distanceTo(body: Body, x: number, y: number, step: number): number {
    const system = this.universe.systemOf(body);
    return Math.hypot(x - system.bodyX(body, step), y - system.bodyY(body, step));
  }

  /** A two-body estimate of the velocity to leave with. */
  private firstGuess(
    ship: Motion, step: number, arrivalStep: number, goal: Goal, growingAngle: boolean,
  ): { x: number; y: number } | null {
    const { universe, field } = this;
    const seconds = (arrivalStep - step) * DT;
    const targetSystem = universe.systemOf(goal.body);
    const targetX = targetSystem.bodyX(goal.body, arrivalStep);
    const targetY = targetSystem.bodyY(goal.body, arrivalStep);
    field.evaluate(ship.x, ship.y, step);
    const { system, planet, moon } = field;
    const targetPlanet = goal.body.parent ?? goal.body;
    const v = { x: 0, y: 0 };
    const frame = { x: 0, y: 0 };

    if (system && planet && planet === targetPlanet) {
      // A trip around one planet, between its moons, or around the target itself.
      const center = moon === goal.body ? moon : planet;
      system.bodyVelocity(center, step, frame);
      const x1 = ship.x - system.bodyX(center, step);
      const y1 = ship.y - system.bodyY(center, step);
      let x2 = targetX - system.bodyX(center, arrivalStep);
      let y2 = targetY - system.bodyY(center, arrivalStep);
      if (goal.body === center) {
        const angle = Math.atan2(y1, x1) + (growingAngle ? 1.8 : -1.8);
        const pass = goal.mode === 'land' ? center.radius * 0.8 : center.radius + goal.altitude;
        x2 = Math.cos(angle) * pass;
        y2 = Math.sin(angle) * pass;
      }
      if (!solveLambert(x1, y1, x2, y2, seconds, center.mu, growingAngle, v)) return null;
      v.x += frame.x;
      v.y += frame.y;
    } else {
      if (system && system === targetSystem) {
        const x1 = ship.x - system.x;
        const y1 = ship.y - system.y;
        let x2 = targetX - system.x;
        let y2 = targetY - system.y;
        if (goal.body.star) {
          const angle = Math.atan2(y1, x1) + (growingAngle ? 2 : -2);
          x2 += Math.cos(angle) * (goal.body.radius + goal.altitude);
          y2 += Math.sin(angle) * (goal.body.radius + goal.altitude);
        }
        if (!solveLambert(x1, y1, x2, y2, seconds, system.mu, growingAngle, v)) return null;
      } else {
        // Between the stars gravity is weak, and the way is straight.
        if (!growingAngle) return null;
        v.x = (targetX - ship.x) / seconds;
        v.y = (targetY - ship.y) / seconds;
        if (system) {
          departureVelocity(ship.x - system.x, ship.y - system.y, v.x, v.y, system.mu, v);
        }
      }
      if (system && planet) this.leaveWell(ship, step, planet, v);
    }
    if (system && moon && moon !== goal.body) this.leaveWell(ship, step, moon, v);
    return v;
  }

  /** Adds what it takes to climb out of a body's well with the given velocity left over. */
  private leaveWell(ship: Motion, step: number, body: Body, v: { x: number; y: number }): void {
    const system = this.universe.systemOf(body);
    const frame = { x: 0, y: 0 };
    system.bodyVelocity(body, step, frame);
    departureVelocity(
      ship.x - system.bodyX(body, step), ship.y - system.bodyY(body, step),
      v.x - frame.x, v.y - frame.y, body.mu, v,
    );
    v.x += frame.x;
    v.y += frame.y;
  }
}

/** Speed change that the ship needs at the target. */
function arrivalCost(goal: Goal, approach: number): number {
  const { body } = goal;
  if (goal.mode === 'flyby') return 0;
  const r = body.radius + goal.altitude;
  const atSurface = Math.sqrt(approach * approach + (2 * body.mu) / r);
  return goal.mode === 'land' ? atSurface * 1.15 : Math.max(0, atSurface - Math.sqrt(body.mu / r));
}
