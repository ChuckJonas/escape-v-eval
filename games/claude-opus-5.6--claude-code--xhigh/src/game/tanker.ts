/** The tanker drone: a point that comes to the ship, pumps, and goes away again. */
import { DRONE_FUEL } from './economy.ts';

const INBOUND = 9;
const PUMPING = 3;
const AWAY = 6;
/** Length of the hose. */
const HOSE = 22;

export class Tanker {
  /** Direction it comes from. */
  readonly angle: number;
  private age = 0;

  constructor(angle: number) {
    this.angle = angle;
  }

  /** Distance from the ship. */
  get distance(): number {
    if (this.age < INBOUND) return HOSE + 1500 * (1 - this.age / INBOUND) ** 2;
    if (this.age < INBOUND + PUMPING) return HOSE;
    return HOSE + 60 * (this.age - INBOUND - PUMPING) ** 2;
  }

  get pumping(): boolean {
    return this.age >= INBOUND && this.age < INBOUND + PUMPING;
  }

  get gone(): boolean {
    return this.age > INBOUND + PUMPING + AWAY;
  }

  /** Returns the fuel that flows in this time. */
  update(dt: number): number {
    const fuel = this.pumping ? (DRONE_FUEL / PUMPING) * dt : 0;
    this.age += dt;
    return fuel;
  }
}
