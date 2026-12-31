import { clamp } from '../core/math.ts';
import { DT } from '../sim/constants.ts';

const TRAVEL_SECONDS = 14;
const START_DISTANCE = 1400;
const REFUEL_SECONDS = 4;

/**
 * TOBY, the fuel drone. It flies to a ship that ran dry, pumps some fuel, and
 * leaves. Its place is kept relative to the ship, because that is what it steers by.
 */
export class Tanker {
  phase: 'incoming' | 'pumping' | 'leaving' | 'gone' = 'incoming';
  /** Position relative to the ship. */
  x = 0;
  y = 0;
  /** Agreed when it was called. */
  readonly fee: number;
  private readonly angle: number;
  private time = 0;
  /** How far it had come when it was sent back, 1 for all the way out. */
  private leaveFrom = 0;

  constructor(angle: number, fee: number) {
    this.angle = angle;
    this.fee = fee;
    this.place(1);
  }

  /** Called off before it arrived. It is not offended. */
  turnBack(): void {
    this.leaveFrom = (1 - this.time / TRAVEL_SECONDS) ** 2.2;
    this.next('leaving');
  }

  /** Advances one step. Returns true while fuel flows. */
  step(): boolean {
    this.time += DT;
    if (this.phase === 'incoming') {
      const t = clamp(this.time / TRAVEL_SECONDS, 0, 1);
      this.place((1 - t) ** 2.2);
      if (t >= 1) this.next('pumping');
    } else if (this.phase === 'pumping') {
      if (this.time >= REFUEL_SECONDS) this.next('leaving');
      return true;
    } else if (this.phase === 'leaving') {
      const t = this.time / TRAVEL_SECONDS;
      this.place(this.leaveFrom + t ** 2.2);
      if (t >= 0.7) this.phase = 'gone';
    }
    return false;
  }

  /** Its thruster brakes on the way in and pushes on the way out, both away from the ship. */
  get thrust(): { angle: number; power: number } {
    const power = this.phase === 'incoming' ? clamp(1 - this.time / TRAVEL_SECONDS, 0.15, 1)
      : this.phase === 'leaving' ? clamp(this.time / 3, 0, 1) : 0;
    return { angle: this.angle, power };
  }

  get secondsToArrival(): number {
    return this.phase === 'incoming' ? TRAVEL_SECONDS - this.time : 0;
  }

  static get refuelSeconds(): number {
    return REFUEL_SECONDS;
  }

  private next(phase: Tanker['phase']): void {
    this.phase = phase;
    this.time = 0;
  }

  private place(far: number): void {
    const d = 24 + START_DISTANCE * far;
    this.x = Math.cos(this.angle) * d;
    this.y = Math.sin(this.angle) * d;
  }
}
