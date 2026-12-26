/**
 * The flight coach: one short instruction that fits the moment. Each lesson
 * goes quiet after the pilot has seen it a few times.
 *
 * `{name}` in a text stands for a control. The interface shows it as a key or
 * as a button, whichever the player uses.
 */
import { wrapAngle } from '../core/math.ts';
import type { Game } from './game.ts';

export interface Hint {
  /** Lesson that the hint belongs to. */
  id: string;
  text: string;
}

/** Times a lesson is shown before the coach trusts the pilot with it. */
const REPEATS = 5;
/** A lesson counts when it was on the screen this long. */
const READ_TIME = 2;

export class Coach {
  private game: Game;
  private shown: Hint | null = null;
  private next: Hint | null = null;
  private nextAge = 0;
  private age = 0;
  private known: Record<string, number>;

  constructor(game: Game) {
    this.game = game;
    this.known = game.records.lessons;
  }

  get hint(): Hint | null {
    return this.game.settings.coach ? this.shown : null;
  }

  /** Starts all lessons again. */
  reset(): void {
    for (const key of Object.keys(this.known)) delete this.known[key];
  }

  update(dt: number): void {
    const found = this.find();
    const hint = found && (this.known[found.id] ?? 0) >= REPEATS ? null : found;
    this.age += dt;
    // A new hint has to hold for a moment, so the line does not flicker.
    if (hint?.id !== this.next?.id) this.nextAge = 0;
    this.next = hint;
    this.nextAge += dt;
    if (hint?.id === this.shown?.id) {
      this.shown = hint;
      return;
    }
    if (this.nextAge < 0.3 || (this.shown && this.age < 0.9)) return;
    if (this.shown && this.age > READ_TIME) this.known[this.shown.id] = (this.known[this.shown.id] ?? 0) + 1;
    this.shown = hint;
    this.age = 0;
  }

  private find(): Hint | null {
    const { game } = this;
    const { ship, nav, flight, run, target } = game;
    if (flight.destroyed) return null;
    if (game.autopilotOn) return { id: 'auto', text: 'Autopilot is flying. Any flight control gives you the ship back.' };
    const name = target?.body?.name ?? target?.name ?? '';
    const off = nav.cue ? Math.abs(wrapAngle(ship.angle - nav.cue.angle)) : 0;
    const firing = ship.power > 0.1;

    if (ship.landed) {
      if (run.tally.landings === 0) return { id: 'liftoff', text: `Hold {engine} to lift off. ${name} is marked in magenta.` };
      if (game.station) return { id: 'station', text: 'Press {station} for fuel, repairs, and work. Hold {engine} to leave.' };
      return { id: 'leave', text: `Hold {engine} to lift off for ${name}.` };
    }
    if (ship.fuel < 1.5 && game.droneAvailable) return { id: 'empty', text: 'No fuel. Call the tanker drone with {drone}, or drift.' };
    if (nav.fuelShort && game.droneAvailable) return { id: 'short', text: 'Too little fuel to stop there. Call the tanker drone with {drone}.' };
    if (nav.threat && nav.cue && nav.phase !== 'burn') return { id: 'threat', text: `${nav.threat.name} is in the way. Turn to the pointer and burn.` };

    switch (nav.phase) {
      case 'climb':
        return off > 0.3
          ? { id: 'climb-turn', text: 'Keep climbing, and turn to the magenta pointer with {turn}.' }
          : { id: 'climb', text: 'Hold {engine} and follow the magenta pointer.' };
      case 'burn':
        if (off > 0.2) return { id: 'burn-turn', text: 'Turn with {turn} until the nose meets the magenta pointer.' };
        return { id: 'burn', text: `Hold {engine} until the magenta arc closes. That is the way to ${name}.` };
      case 'coast':
        if (firing) return { id: 'cut', text: 'On course. Let go of {engine}.' };
        return { id: 'coast', text: 'On course. Hold {warp} to run time faster.' };
      case 'ride':
        return { id: 'ride', text: 'The current carries you. Hold {warp} and enjoy the view.' };
      case 'approach':
        if (game.intent.kind === 'land') return { id: 'approach', text: 'Hold {retro} to point backward. Burn at the BRAKE mark.' };
        return { id: 'approach-orbit', text: 'Turn to the pointer and wait. You will burn at the band.' };
      case 'brake':
        if (nav.altitude < 45) return { id: 'touchdown', text: `Nose up. Tap {engine} to stay under ${Math.round(flight.stats.safeSpeed)} m/s, and touch down.` };
        return { id: 'brake', text: 'Hold {retro} and {engine} until the magenta arc closes.' };
      case 'capture':
        return { id: 'capture', text: 'Turn to the pointer and hold {engine} to enter the orbit.' };
      case 'orbit':
        return { id: 'orbit', text: 'You are in orbit. Engine off, the orbit does the rest. {warp} helps.' };
      case 'match':
        if (!nav.cue) return { id: 'hold', text: 'Hold it there. The hook reels it in.' };
        return { id: 'match', text: 'Follow the pointer with short burns until you drift along with it.' };
      case 'free':
        return { id: 'free', text: 'Choose a place to go with {map}.' };
      default:
        return null;
    }
  }
}
