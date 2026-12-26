/**
 * A beginner who only uses the baseline keys. The cadet sees the instruments
 * with a delay, decides ten times per second, and does what the coach says:
 * turn to the pointer, burn while the arc is open, hold retrograde, and brake
 * until the sink rate is low enough for the height.
 */
import { wrapAngle } from '../src/core/math.ts';
import { Game, type PilotInput } from '../src/game/game.ts';

export const FRAME = 1 / 60;
const REACTION = 0.2;
const DECISION = 0.1;

interface Sight {
  at: number;
  phase: Game['nav']['phase'];
  cue: number | null;
  dv: number;
  angle: number;
  spin: number;
  speed: number;
  sink: number;
  limit: number;
  altitude: number;
  threat: boolean;
}

export const quietGame = (seed: number): Game =>
  new Game({ bestScore: 0, bestCourier: 0, runs: 0, wreck: null, lessons: {} }, { sound: false, music: false, coach: false, story: false }, null, seed);

export class Cadet {
  readonly keys: PilotInput = { left: false, right: false, prograde: false, retrograde: false, engine: false, warp: false };
  private memory: Sight[] = [];
  private clock = 0;
  private decideIn = 0;
  private game: Game;
  /** Decisions to wait before the next short tap, to see what the last one did. */
  private patience = 0;

  constructor(game: Game) {
    this.game = game;
  }

  /** Plays one frame. */
  step(): void {
    const { game } = this;
    this.look();
    this.clock += FRAME;
    this.decideIn -= FRAME;
    if (this.decideIn <= 0) {
      this.decideIn = DECISION;
      const seen = this.memory.find((s) => s.at >= this.clock - REACTION) ?? this.memory[0]!;
      this.decide(seen);
    }
    game.update(FRAME, this.keys);
    game.signals.length = 0;
  }

  private look(): void {
    const { nav, ship } = this.game;
    this.memory.push({
      at: this.clock, phase: nav.phase, cue: nav.cue?.angle ?? null, dv: nav.cue?.dv ?? 0, angle: ship.angle, spin: ship.spin,
      speed: Math.hypot(nav.travel.vx, nav.travel.vy), sink: -nav.verticalSpeed, limit: nav.sinkLimit, altitude: nav.altitude, threat: nav.threat !== null,
    });
    if (this.memory.length > 30) this.memory.shift();
  }

  private decide(s: Sight): void {
    const { keys, game } = this;
    const wasBurning = keys.engine;
    keys.left = keys.right = keys.prograde = keys.retrograde = keys.engine = keys.warp = false;
    if (game.ship.landed) {
      if (game.station) {
        if (game.ship.fuel < game.loadout.tank - 5) game.buyFuel(999);
        if (game.ship.hull < game.loadout.hull * 0.8 && game.canRepair) game.repair(999);
      }
      // One frame without the key unlocks the engine after a landing.
      keys.engine = !wasBurning || game.ship.power > 0;
      return;
    }
    if (game.droneAvailable && game.ship.fuel < 1) game.callDrone();
    switch (s.phase) {
      case 'ground':
        keys.engine = true;
        return;
      case 'coast': case 'ride': case 'orbit':
        if (s.threat && s.cue !== null) this.follow(s, wasBurning);
        else keys.warp = true;
        return;
      case 'approach':
        if (this.game.intent.kind === 'land') keys.retrograde = true;
        else this.follow({ ...s, dv: 0 }, false);
        keys.warp = !s.threat && s.altitude > 500;
        return;
      case 'brake': {
        keys.retrograde = true;
        const allowed = s.altitude < 45 ? Math.min(s.limit, 3 + s.altitude * 0.22) : s.limit;
        const speed = s.altitude < 45 ? s.sink : s.speed;
        keys.engine = speed > allowed * (wasBurning ? 0.7 : 0.92);
        return;
      }
      default:
        this.follow(s, wasBurning);
    }
  }

  /** Holds the arrow keys for big turns, and taps and waits for small ones. */
  private follow(s: Sight, wasBurning: boolean): void {
    if (s.cue === null) return;
    const { keys } = this;
    const off = wrapAngle(s.cue - s.angle);
    // Lets go early, because the ship turns on for a moment.
    const coming = wrapAngle(s.cue - (s.angle + s.spin * 0.45));
    this.patience--;
    if (Math.abs(coming) > 0.55 && coming * off > 0) this.press(off);
    else if (Math.abs(off) > 0.1 && Math.abs(s.spin) < 0.25 && this.patience <= 0) {
      this.press(off);
      this.patience = 5;
    }
    keys.engine = Math.abs(off) < (wasBurning ? 0.4 : 0.22) && s.dv > 2;
  }

  private press(off: number): void {
    this.keys.left = off < 0;
    this.keys.right = off > 0;
  }
}
