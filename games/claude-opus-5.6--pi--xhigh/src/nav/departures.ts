import type { Game } from '../game/game.ts';
import { DT, STEPS_PER_SECOND } from '../sim/constants.ts';
import { CourseSolver, type Goal } from './courseSolver.ts';
import { enginePower } from './director.ts';
import { FULL_SCAN, tripDeltaV, tripStarts, type TripStart } from './estimate.ts';

/** Departure times are this many seconds apart. */
export const SLOT_SECONDS = 6;
export const SLOT_COUNT = 18;
const SLOT_STEPS = SLOT_SECONDS * STEPS_PER_SECOND;

const ATTEMPTS_PER_FRAME = 4;

export interface DepartureSlot {
  step: number;
  /** Speed change for the whole trip, or Infinity when there is no way from there. Null until worked out. */
  deltaV: number | null;
}

/**
 * The almanac: what the trip to the target costs when the ship leaves now, a
 * little later, or in two minutes. Planets move, so patience often saves fuel.
 * The work is spread over many frames.
 */
export class DeparturePlanner {
  slots: DepartureSlot[] = [];
  private goalKey = '';
  private solver: CourseSolver | null = null;
  private working: DepartureSlot | null = null;
  private attempts = 0;
  /** Starts of the current slot that are still to be tried, and the best result so far. */
  private starts: TripStart[] = [];
  private found = Infinity;

  /** Slots only make sense while the ship stands on a body or circles one. */
  update(game: Game, goal: Goal): void {
    const key = `${goal.body.id}:${goal.mode}:${game.ship.landed?.bodyId ?? game.region?.id ?? ''}`;
    if (key !== this.goalKey) {
      this.goalKey = key;
      this.slots = [];
      this.working = null;
    }
    const first = Math.ceil(game.step / SLOT_STEPS) * SLOT_STEPS;
    this.slots = this.slots.filter((s) => s.step >= first);
    while (this.slots.length < SLOT_COUNT) {
      this.slots.push({ step: (this.slots.at(-1)?.step ?? first - SLOT_STEPS) + SLOT_STEPS, deltaV: null });
    }
    this.work(game, goal);
  }

  /** The cheapest slot worked out so far. */
  get best(): DepartureSlot | null {
    let best: DepartureSlot | null = null;
    for (const slot of this.slots) {
      if (slot.deltaV !== null && slot.deltaV < (best?.deltaV ?? Infinity)) best = slot;
    }
    return best;
  }

  secondsTo(slot: DepartureSlot, step: number): number {
    return (slot.step - step) * DT;
  }

  private work(game: Game, goal: Goal): void {
    if (!this.working || !this.slots.includes(this.working)) {
      this.working = this.slots.find((s) => s.deltaV === null) ?? null;
      if (!this.working) return;
      this.starts = tripStarts(game, this.working.step);
      this.found = Infinity;
      this.solver = null;
    }
    const start = this.starts[0];
    if (!start) {
      this.working.deltaV = this.found;
      this.working = null;
      return;
    }
    if (!this.solver) {
      this.solver = new CourseSolver(game.universe);
      this.solver.reset(goal);
      this.attempts = 0;
    }
    this.solver.update(start, this.working.step, enginePower(game.ship), false, ATTEMPTS_PER_FRAME);
    this.attempts += ATTEMPTS_PER_FRAME;
    if (this.attempts < FULL_SCAN) return;
    const { course } = this.solver;
    if (course) this.found = Math.min(this.found, tripDeltaV(start, course, goal));
    this.starts.shift();
    this.solver = null;
  }
}
