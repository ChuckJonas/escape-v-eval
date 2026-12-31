import { DT } from './constants.ts';
import type { Body } from './body.ts';
import { Stepper, type Contact, type Motion } from './motion.ts';
import type { Universe } from './universe.ts';

/** The most steps of future that a path can hold. */
const CAPACITY = 60 * 420;

/**
 * The path that the ship will take if nobody touches the controls. It is
 * computed with the same steps as the flight, so a coasting ship is always
 * exactly on it. While coasting, only the far end has to be extended.
 */
export class Trajectory {
  readonly x = new Float64Array(CAPACITY);
  readonly y = new Float64Array(CAPACITY);
  readonly vx = new Float64Array(CAPACITY);
  readonly vy = new Float64Array(CAPACITY);
  /** Influence at each point: index of the body in its system, or -1 in open space. */
  readonly region = new Int16Array(CAPACITY);
  /** Simulation step of the first point, and the number of points. */
  start = 0;
  length = 0;
  /** What the ship hits at the last point, if it hits something. */
  contact: Contact | null = null;
  /** The body involved, kept with the contact for quick checks. */
  hitBody: Body | null = null;

  private readonly stepper: Stepper;
  private readonly tail: Motion = { x: 0, y: 0, vx: 0, vy: 0 };

  constructor(universe: Universe) {
    this.stepper = new Stepper(universe);
  }

  /** Step of the last point. */
  get end(): number {
    return this.start + this.length - 1;
  }

  /** Seconds from the given step to the impact, or Infinity. */
  timeToContact(step: number): number {
    return this.contact ? (this.end - step) * DT : Infinity;
  }

  restart(from: Motion, step: number): void {
    this.start = step;
    this.length = 0;
    this.contact = null;
    this.hitBody = null;
    this.tail.x = from.x;
    this.tail.y = from.y;
    this.tail.vx = from.vx;
    this.tail.vy = from.vy;
    this.push(from, -1);
  }

  /** Computes more of the path, until it covers `horizon` steps after `now` or hits something. */
  extend(now: number, horizon: number): void {
    if (this.contact) return;
    if (now + horizon - this.start >= CAPACITY) this.dropBefore(now);
    const goal = Math.min(now + horizon - this.start + 1, CAPACITY);
    const { stepper, tail } = this;
    while (this.length < goal) {
      const hit = stepper.step(tail, this.end);
      const field = stepper.field;
      this.push(tail, (field.moon ?? field.planet)?.index ?? -1);
      if (hit) {
        this.contact = stepper.contact;
        this.hitBody = stepper.contact!.body;
        return;
      }
    }
  }

  /** Index of a step, clamped to the path. */
  indexOf(step: number): number {
    const i = step - this.start;
    return i < 0 ? 0 : i >= this.length ? this.length - 1 : i;
  }

  private push(m: Motion, region: number): void {
    const i = this.length++;
    this.x[i] = m.x;
    this.y[i] = m.y;
    this.vx[i] = m.vx;
    this.vy[i] = m.vy;
    this.region[i] = region;
  }

  private dropBefore(step: number): void {
    const n = Math.min(step - this.start, this.length - 1);
    if (n <= 0) return;
    for (const a of [this.x, this.y, this.vx, this.vy, this.region]) a.copyWithin(0, n, this.length);
    this.start += n;
    this.length -= n;
  }
}
