/** Flies one leg with the autopilot, without a screen. */
import { Autopilot } from '../src/guidance/autopilot.ts';
import { Navigator, type Intent, type Phase } from '../src/guidance/navigator.ts';
import type { Place } from '../src/guidance/place.ts';
import type { Flight } from '../src/sim/flight.ts';
import type { Command } from '../src/sim/ship.ts';
import { TICK } from '../src/sim/tuning.ts';

const SKILLS = { course: true, landing: true };

export interface LegResult {
  ok: boolean;
  reason: string;
  seconds: number;
  fuel: number;
  damage: number;
  speed: number;
}

/** `done` decides when the leg is complete, for goals other than a landing. */
export function flyLeg(flight: Flight, place: Place, intent: Intent, limit = 400, done?: () => boolean, log?: (nav: Navigator) => void): LegResult {
  const nav = new Navigator(flight);
  const pilot = new Autopilot(flight, nav);
  const command: Command = { turn: 0, aim: null, throttle: 0 };
  const { fuel, hull } = flight.ship;
  const start = flight.t;
  const result = (ok: boolean, reason: string, speed = 0): LegResult => ({
    ok, reason, seconds: flight.t - start, fuel: fuel - flight.ship.fuel, damage: hull - flight.ship.hull, speed,
  });
  flight.events.length = 0;
  let phase: Phase | null = null;
  for (let k = 0; k * TICK < limit; k++) {
    if (k % 4 === 0) {
      nav.update(place, intent);
      pilot.steer(SKILLS, command);
      if (log && nav.phase !== phase) {
        phase = nav.phase;
        log(nav);
      }
    }
    flight.tick(command);
    for (const e of flight.events) {
      if (e.type === 'destroyed') return result(false, `destroyed by ${e.cause} ${e.body?.name ?? ''} at ${e.speed.toFixed(0)}`);
      if (e.type === 'touchdown') return result(e.body === place.body && intent.kind === 'land', `landed on ${e.body.name}`, e.speed);
    }
    flight.events.length = 0;
    if (done?.()) return result(true, 'done');
  }
  return result(false, `timeout in ${nav.phase}`);
}
