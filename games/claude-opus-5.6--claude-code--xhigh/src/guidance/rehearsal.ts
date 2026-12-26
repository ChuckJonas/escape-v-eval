/**
 * Flies a trip before the player does: a virtual ship, the real physics, and
 * the autopilot, a few milliseconds at a time. What comes out is what the trip
 * costs a pilot who follows the guidance.
 */
import { Flight } from '../sim/flight.ts';
import type { Command } from '../sim/ship.ts';
import { Autopilot } from './autopilot.ts';
import { Navigator, type Intent } from './navigator.ts';
import type { Place } from './place.ts';

/** Ticks between two looks at the instruments: while there is something to do, and while the ship only coasts. */
const LOOK_BUSY = 8;
const LOOK_CALM = 48;
/** Longest trip that is still worth a rehearsal, in seconds. */
const LONGEST = 260;
const SKILLS = { course: true, landing: true };

export type Outcome = 'flying' | 'arrived' | 'failed';

export class Rehearsal {
  outcome: Outcome = 'flying';
  private flight: Flight;
  private nav: Navigator;
  private pilot: Autopilot;
  private command: Command = { turn: 0, aim: null, throttle: 0 };
  private place: Place;
  private intent: Intent;
  private start: number;
  private tank: number;
  private untilLook = 0;

  /** Starts from the place where the ship of `from` stands, but at the time `t` and with a full tank. */
  constructor(from: Flight, t: number, place: Place, intent: Intent) {
    const { ship, stats, universe, system } = from;
    const { body, longitude } = ship.landed!;
    this.flight = new Flight(universe, { ...ship, fuel: stats.tank }, stats, t);
    this.flight.placeOn(system, body, longitude);
    this.nav = new Navigator(this.flight);
    this.pilot = new Autopilot(this.flight, this.nav);
    this.place = place;
    this.intent = intent;
    this.start = t;
    this.tank = stats.tank;
  }

  get fuel(): number {
    return this.tank - this.flight.ship.fuel;
  }

  get seconds(): number {
    return this.flight.t - this.start;
  }

  /** Flies on until the trip ends or `deadline`, a time of `performance.now()`, has passed. */
  advance(deadline: number): Outcome {
    const { flight, nav, pilot, command } = this;
    while (this.outcome === 'flying') {
      if (this.untilLook === 0) {
        if (performance.now() > deadline) break;
        nav.update(this.place, this.intent);
        pilot.steer(SKILLS, command);
        this.untilLook = this.calm ? LOOK_CALM : LOOK_BUSY;
      }
      this.untilLook--;
      flight.tick(command);
      this.outcome = this.judge();
      flight.events.length = 0;
    }
    return this.outcome;
  }

  /** Nothing to do for the next seconds. */
  private get calm(): boolean {
    const { nav, flight } = this;
    if (nav.threat || (nav.phase !== 'coast' && nav.phase !== 'approach')) return false;
    return Math.min(nav.brake?.t ?? Infinity, nav.impact?.t ?? Infinity) - flight.t > 2;
  }

  private judge(): Outcome {
    const { flight, intent, place, nav } = this;
    if (flight.destroyed || this.seconds > LONGEST) return 'failed';
    for (const event of flight.events) {
      if (event.type === 'touchdown') return intent.kind === 'land' && event.body === place.body ? 'arrived' : 'failed';
    }
    const there =
      intent.kind === 'pass' ? flight.lane !== null
      : intent.kind === 'orbit' ? nav.phase === 'orbit'
      : intent.kind === 'dive' ? flight.leader === place.body && nav.altitude < intent.high - place.radius
      : intent.kind === 'grab' ? nav.frame.id === place.id && nav.targetDistance < 60
      : false;
    return there ? 'arrived' : 'flying';
  }
}
