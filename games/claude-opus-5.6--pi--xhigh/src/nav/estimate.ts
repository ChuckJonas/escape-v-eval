import { TAU } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import type { Mission } from '../game/missions.ts';
import { DT, SHIP_FOOT } from '../sim/constants.ts';
import { surfaceAngle, type Body } from '../sim/body.ts';
import type { Motion } from '../sim/motion.ts';
import { remainingDeltaV } from '../sim/ship.ts';
import { CourseSolver, type Course, type Goal } from './courseSolver.ts';
import { enginePower } from './director.ts';

/** What a trip would take, if the ship left soon. */
export interface TripEstimate {
  deltaV: number;
  seconds: number;
  /** Share of the fuel on board that the trip needs. Above 1 it is out of reach. */
  fuelShare: number;
}

/** Attempts of the solver for one start: every flight time, both ways around, both sides of the target. */
export const FULL_SCAN = 32;
const START_ALTITUDE = 35;
const SIDES = 4;

export interface TripStart extends Motion {
  /** Speed change that the climb to this place has cost. */
  climb: number;
}

/**
 * The places from which a trip can begin at a step. A ship on the ground can
 * leave in any direction after a short climb, so several sides of the body
 * count. A flying ship starts from its path. Empty when the path ends before.
 */
export function tripStarts(game: Game, step: number): TripStart[] {
  const { ship, universe, path } = game;
  const ground = game.landedOn;
  if (!ground) {
    if (step <= game.step) return [{ x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy, climb: 0 }];
    if (step > path.end || path.contact) return [];
    const i = path.indexOf(step);
    return [{ x: path.x[i]!, y: path.y[i]!, vx: path.vx[i]!, vy: path.vy[i]!, climb: 0 }];
  }
  const system = universe.systemOf(ground);
  const v = { x: 0, y: 0 };
  system.bodyVelocity(ground, step, v);
  const r = ground.radius + SHIP_FOOT + START_ALTITUDE + (ground.atmosphere?.height ?? 0) * 0.5;
  const climb = Math.sqrt((2 * ground.mu * START_ALTITUDE) / (ground.radius * r)) * 1.3;
  const pad = surfaceAngle(ground, ship.landed!.offset, step * DT);
  return Array.from({ length: SIDES }, (_, i) => {
    const a = pad + (i / SIDES) * TAU;
    return {
      x: system.bodyX(ground, step) + Math.cos(a) * r, y: system.bodyY(ground, step) + Math.sin(a) * r,
      vx: v.x, vy: v.y, climb,
    };
  });
}

/** Speed change for the whole trip: climb, departure, and arrival. */
export function tripDeltaV(start: TripStart, course: Course, goal: Goal): number {
  const { body } = goal;
  const landing = goal.mode === 'land'
    ? Math.hypot(course.arrivalSpeed, Math.sqrt((2 * body.mu) / body.radius)) * 1.15 : 0;
  return start.climb + course.dv + landing;
}

/** Plans a trip without flying it. */
export function estimateTrip(game: Game, body: Body, mission: Mission | null): TripEstimate | null {
  const { ship, universe, step } = game;
  if (ship.landed?.bodyId === body.id) return null;
  const goal = game.log.goalFor(body, mission);
  let best: TripEstimate | null = null;
  let bestCost = Infinity;
  for (const start of tripStarts(game, step)) {
    const solver = new CourseSolver(universe);
    solver.reset(goal);
    solver.update(start, step, enginePower(ship), false, FULL_SCAN);
    const { course } = solver;
    if (!course || course.cost >= bestCost) continue;
    bestCost = course.cost;
    const deltaV = tripDeltaV(start, course, goal);
    best = {
      deltaV, seconds: (course.arrivalStep - step) * DT,
      fuelShare: deltaV / Math.max(1, remainingDeltaV(ship)),
    };
  }
  return best;
}
