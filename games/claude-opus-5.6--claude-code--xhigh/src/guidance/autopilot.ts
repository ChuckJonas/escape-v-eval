/**
 * Flies the ship with the same controls as the player: it asks for a heading
 * and for engine power, and nothing else.
 */
import { clamp, wrapAngle } from '../core/math.ts';
import type { Flight } from '../sim/flight.ts';
import type { Command } from '../sim/ship.ts';
import { descentLimit, surfaceGravity } from './descent.ts';
import type { Navigator } from './navigator.ts';

export interface AutopilotSkills {
  /** Can leave a planet and fly to the target. */
  course: boolean;
  /** Can brake and land, and hold an orbit. */
  landing: boolean;
}

export class Autopilot {
  private flight: Flight;
  private nav: Navigator;

  constructor(flight: Flight, nav: Navigator) {
    this.flight = flight;
    this.nav = nav;
  }

  /** Writes the next command. Returns false when the pilot has to take over. */
  steer(skills: AutopilotSkills, out: Command): boolean {
    out.turn = 0;
    out.aim = null;
    out.throttle = 0;
    const { nav, flight } = this;
    const { phase, cue, threat } = nav;
    // Any planned burn already moves the path away. Dodge only while coasting.
    if (threat && (phase === 'coast' || phase === 'approach') && (skills.course || skills.landing)) {
      this.burn(threat.escape, 1, out, 0.5);
      return true;
    }
    switch (phase) {
      case 'ground':
        if (!skills.course) return false;
        out.throttle = 1;
        return true;
      case 'climb':
      case 'burn':
        if (!skills.course) return false;
        this.burn(cue!.angle, phase === 'climb' ? 1 : cue!.dv / (flight.stats.thrust * 0.35), out);
        return true;
      case 'coast':
      case 'ride':
        return skills.course || phase === 'ride';
      case 'approach':
        if (skills.landing) out.aim = cue!.angle;
        return skills.landing;
      case 'brake':
        if (!skills.landing) return false;
        if (nav.sidestep) this.burn(cue!.angle, 1, out, 0.4);
        else this.land(out);
        return true;
      case 'capture':
      case 'match':
        if (!skills.landing) return false;
        if (cue) this.burn(cue.angle, cue.dv / (flight.stats.thrust * 0.5), out);
        return true;
      case 'orbit':
        return skills.landing;
      case 'free':
        return false;
    }
  }

  private burn(angle: number, power: number, out: Command, tolerance = 0.12): void {
    out.aim = angle;
    const off = Math.abs(wrapAngle(angle - this.flight.ship.angle));
    out.throttle = off < tolerance ? clamp(power, 0.12, 1) : 0;
  }

  /**
   * Burns against the motion so that the speed follows the landing limit down
   * to the ground. That removes sideways drift and sink rate together. Over the
   * last metres the nose stays up and only a small lean corrects the drift.
   */
  private land(out: Command): void {
    const { flight, nav } = this;
    const { stats } = flight;
    const body = nav.frame.body!;
    const { x, y, vx, vy } = nav.travel;
    const d = Math.hypot(x, y) || 1;
    const ux = x / d;
    const uy = y / d;
    const up = Math.atan2(uy, ux);
    const speed = Math.hypot(vx, vy) || 0.01;
    const height = Math.max(0, d - body.radius - 8);
    const near = Math.min(height, nav.altitude);
    const limit = descentLimit(body, near, stats) * 0.85;
    const g = surfaceGravity(body) * (body.radius / d) ** 2;

    const sink = -(vx * ux + vy * uy);
    const drift = -vx * uy + vy * ux;
    if (near < 22 && Math.abs(drift) < 7 && sink < 24) {
      const radial = Math.max(0, g + (sink - Math.min(limit, 4 + near * 0.35)) / 0.35);
      const lateral = clamp(-drift / 0.6, -0.4 * g - 1, 0.4 * g + 1);
      const lean = near > 3 ? Math.atan2(lateral, Math.max(radial, g)) : 0;
      this.push(up + lean, radial, out);
      return;
    }
    const orbiting = nav.impact?.body !== body;
    // Fast enough sideways to tip over on touchdown: stop the drift, whatever the limit says.
    const drifting = near < 30 && Math.abs(drift) > 6;
    if (speed < limit * 0.92 && !orbiting && !drifting) {
      out.aim = speed > 8 ? Math.atan2(-vy, -vx) : up;
      return;
    }
    // Slowing down along the limit curve needs a steady push. The rest corrects the error.
    const planned = 0.62 * Math.max(2, 0.72 * stats.thrust - g);
    const brake = Math.max(orbiting ? stats.thrust * 0.5 : drifting ? planned * 0.6 : 0, planned + (speed - limit) / 0.3);
    const ax = (-vx / speed) * brake + ux * g;
    const ay = (-vy / speed) * brake + uy * g;
    this.push(Math.atan2(ay, ax), Math.hypot(ax, ay), out);
  }

  /** Points the nose and asks for an acceleration in m/s². */
  private push(angle: number, acceleration: number, out: Command): void {
    out.aim = angle;
    const off = Math.abs(wrapAngle(angle - this.flight.ship.angle));
    out.throttle = off < 0.4 ? clamp(acceleration / this.flight.stats.thrust, 0, 1) : 0;
  }
}
