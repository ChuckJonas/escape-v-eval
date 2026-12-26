/**
 * The timetable: what a flight to the target costs if the ship leaves the
 * ground now, in six seconds, in twelve, and so on. Everything moves, so
 * waiting for the right moment can save half the fuel.
 */
import type { Flight } from '../sim/flight.ts';
import type { Intent } from './navigator.ts';
import type { Place } from './place.ts';
import { Rehearsal } from './rehearsal.ts';

export interface Departure {
  /** Time of leaving the ground. */
  t: number;
  /** Fuel for the whole trip, landing included. */
  fuel: number;
  /** Seconds from leaving to arriving. */
  duration: number;
}

/** Seconds between two departures, and their number. */
export const TIMETABLE_STEP = 6;
export const TIMETABLE_SLOTS = 20;

export class Timetable {
  private flight: Flight;
  private slots = new Map<number, Departure | null>();
  private key = '';
  private rehearsal: Rehearsal | null = null;
  private slot = 0;

  constructor(flight: Flight) {
    this.flight = flight;
  }

  /** Departures from now on, in order. `undefined` is not known yet, `null` has no way. */
  get rows(): (Departure | null | undefined)[] {
    const first = this.firstSlot;
    return Array.from({ length: TIMETABLE_SLOTS }, (_, k) => this.slots.get(first + k));
  }

  /** The cheapest departure known so far. */
  get best(): Departure | null {
    let best: Departure | null = null;
    // A later departure has to earn the wait.
    const price = (d: Departure): number => d.fuel + (d.t - this.flight.t) * 0.06 + d.duration * 0.08;
    for (const row of this.rows) if (row && (!best || price(row) < price(best))) best = row;
    return best;
  }

  private get firstSlot(): number {
    return Math.ceil(this.flight.t / TIMETABLE_STEP);
  }

  /** Works on the table for about `budget` milliseconds. Call it every frame while the ship stands. */
  advance(place: Place, intent: Intent, budget: number): void {
    const { ship, stats } = this.flight;
    if (!ship.landed) return;
    const key = `${place.id}|${intent.kind}|${ship.landed.body.id}|${stats.thrust}|${stats.tank}`;
    if (key !== this.key) {
      this.key = key;
      this.slots.clear();
      this.rehearsal = null;
    }
    const first = this.firstSlot;
    for (const slot of this.slots.keys()) if (slot < first) this.slots.delete(slot);
    if (!this.rehearsal || this.slot < first) {
      const next = this.nextSlot(first);
      if (next === null) return;
      this.slot = next;
      this.rehearsal = new Rehearsal(this.flight, next * TIMETABLE_STEP, place, intent);
    }
    const { rehearsal } = this;
    if (rehearsal.advance(performance.now() + budget) === 'flying') return;
    this.slots.set(this.slot, rehearsal.outcome === 'arrived'
      ? { t: this.slot * TIMETABLE_STEP, fuel: rehearsal.fuel, duration: rehearsal.seconds }
      : null);
    this.rehearsal = null;
  }

  /** The next two departures first, then the widest gap, so the picture gets finer everywhere at once. */
  private nextSlot(first: number): number | null {
    for (const next of [first, first + 1]) if (!this.slots.has(next)) return next;
    let widest = 0;
    let found: number | null = null;
    for (let k = 0; k < TIMETABLE_SLOTS; k++) {
      if (this.slots.has(first + k)) continue;
      let gap = 1;
      while (gap < TIMETABLE_SLOTS && !this.slots.has(first + k - gap) && !this.slots.has(first + k + gap)) gap++;
      if (gap <= widest) continue;
      widest = gap;
      found = first + k;
    }
    return found;
  }
}
