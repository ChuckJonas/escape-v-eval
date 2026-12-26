/** Notices a slingshot: faster after a flyby, without having burned for it. */
import type { Flight } from '../sim/flight.ts';
import type { Body } from '../universe/types.ts';

/** Smallest gain in m/s that counts, and the burn that is still allowed on the way. */
const LEAST_GAIN = 12;
const MOST_BURN = 10;
/** A flyby begins above this height, so a takeoff is none. */
const LEAST_HEIGHT = 90;

export class SlingshotWatch {
  private pass: { body: Body; speed: number; burned: number } | null = null;

  reset(): void {
    this.pass = null;
  }

  /** `burn` is the speed change by the engine since the last call. */
  update(flight: Flight, altitude: number, burn: number): { body: Body; gain: number } | null {
    const { leader, ship, system } = flight;
    const planet = leader.kind === 'star' ? null : leader.parent ?? leader;
    const speed = Math.hypot(ship.vx, ship.vy);
    const { pass } = this;
    let found = null;
    if (pass) {
      pass.burned += burn;
      if (pass.body !== planet) {
        const gain = speed - pass.speed;
        if (gain > LEAST_GAIN && pass.burned < MOST_BURN && system.planets.includes(pass.body)) found = { body: pass.body, gain };
        this.pass = null;
      }
    }
    if (!this.pass && planet && !ship.landed && altitude > LEAST_HEIGHT) this.pass = { body: planet, speed, burned: 0 };
    return found;
  }
}
