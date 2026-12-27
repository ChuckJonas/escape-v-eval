/**
 * Autopilots.
 *
 * Both are ordinary pilots: they read the same telemetry and guidance the
 * player sees, and all they can do is ask the flight control for a heading
 * (turned to with the RCS) and a throttle (the main engine).  Nothing here
 * touches the ship's position or velocity.
 *
 *  - Autoland: deorbits if needed, coasts pointing backwards, starts the
 *    braking burn at the braking point and sets the ship down upright.
 *  - Orbit computer: burns until the orbit is circular at the present height.
 */

import { angleDiff, clamp } from '../core/math';
import { SHIP_CONTACT } from '../sim/constants';
import { fullThrust, type AutoCommand } from '../sim/ship';
import type { World } from '../sim/world';
import type { Guidance } from './guidance';

export type AutoMode = 'off' | 'land' | 'orbit';

/** Below this altitude (metres) the landing switches from braking to the final descent. */
const TERMINAL_ALTITUDE = 14;
/** ...and only when the ship drifts sideways slower than this, m/s. */
const TERMINAL_DRIFT = 2.5;
/**
 * The deorbit burn goes on until the low point of the orbit lies this deep
 * inside the body, as a share of its radius from the centre: a path that
 * only grazes the ground comes in fast and flat, or misses.
 */
const DEORBIT_DEPTH = 0.5;
/**
 * The braking mark is gone as soon as the gear can just take the touchdown.
 * The autopilot wants better: within this many seconds of the ground it
 * brakes on, down to this share of the safe touchdown speed.
 */
const GENTLE_TIME = 3;
const GENTLE_SHARE = 0.5;
/**
 * The orbit computer is satisfied when this little is left to correct: a
 * share of the circular speed (the high and the low point of the orbit then
 * differ by under a fiftieth of its radius), but no less than a few
 * centimetres a second, which is as fine as the engine can be throttled.
 */
const ORBIT_DONE_SHARE = 0.004;
const ORBIT_DONE_LEAST = 0.06;

export class Autopilot {
  mode: AutoMode = 'off';
  /** What it is doing, for the HUD. */
  status = '';
  /** Set when it switched itself off this frame: why. */
  finished: string | null = null;
  private readonly cmd: AutoCommand = { heading: null, throttle: null };
  private body = -1;

  /** Switch on. Returns the reason if it cannot. */
  engage(mode: 'land' | 'orbit', world: World): string | null {
    const { tele, system, spec, ship } = world;
    if (ship.landed >= 0) return 'Take off first.';
    if (ship.fuel <= 0) return 'No fuel.';
    if (mode === 'land') {
      const b = tele.ref >= 0 && system.bodies[tele.ref]!.landable ? tele.ref : tele.nearest;
      const body = system.bodies[b]!;
      if (!body.landable) return `Nothing to land on: ${body.name} has no surface.`;
      const g = body.gm / (body.radius * body.radius);
      if (fullThrust(spec) < g * 1.15) return `Engine too weak for a powered landing on ${body.name}.`;
      this.body = b;
    } else {
      if (tele.sphere < 0) return 'Enter the sphere of a planet or moon first.';
      const body = system.bodies[tele.sphere]!;
      const air = body.atmosphere ? body.atmosphere.height : 0;
      if (tele.nearest === tele.sphere && tele.altitude < air + 4) return 'Too low: climb above the air first.';
      this.body = tele.sphere;
    }
    this.mode = mode;
    this.status = '';
    this.finished = null;
    return null;
  }

  disengage(): void {
    this.mode = 'off';
    this.status = '';
  }

  private stop(reason: string): null {
    this.mode = 'off';
    this.status = '';
    this.finished = reason;
    return null;
  }

  /** The command for this frame, or null when off. */
  update(world: World, g: Guidance): AutoCommand | null {
    this.finished = null;
    if (this.mode === 'off') return null;
    const { ship, tele } = world;
    if (world.dead) return this.stop('');
    if (ship.landed >= 0) return this.stop(this.mode === 'land' ? 'Touchdown. Autoland off.' : 'Autopilot off.');
    if (ship.fuel <= 0) return this.stop('Autopilot off: no fuel.');
    if (this.mode === 'orbit' && tele.sphere !== this.body) return this.stop('Autopilot off: left the sphere.');
    return this.mode === 'land' ? this.land(world, g) : this.orbit(world);
  }

  private land(world: World, g: Guidance): AutoCommand | null {
    const { ship, spec, system, eph } = world;
    const cmd = this.cmd;
    const b = this.body;
    const body = system.bodies[b]!;
    const rx = ship.x - eph.px[b]!;
    const ry = ship.y - eph.py[b]!;
    const d = Math.hypot(rx, ry);
    if (d > body.soiOut * 1.2 && body.soiOut > 0) return this.stop(`Autoland off: too far from ${body.name}.`);
    const ux = rx / d;
    const uy = ry / d;
    const vx = ship.vx - eph.vx[b]!;
    const vy = ship.vy - eph.vy[b]!;
    const speed = Math.hypot(vx, vy);
    const vertical = vx * ux + vy * uy;
    const sideways = -vx * uy + vy * ux;
    const altitude = d - body.radius - SHIP_CONTACT;
    const gravity = body.gm / (d * d);
    const up = Math.atan2(uy, ux);
    const retro = speed > 0.3 ? Math.atan2(-vy, -vx) : up;

    // Final descent: upright, leaning against any sideways drift, sinking at a safe rate.
    // Only once the sideways speed is nearly gone: a ship still circling a small moon
    // at low height has to brake first.
    if (altitude < TERMINAL_ALTITUDE && speed < 0.8 * spec.gearCrash && Math.abs(sideways) < TERMINAL_DRIFT) {
      const lean = clamp((1.3 * sideways) / Math.max(gravity, 5), -0.4, 0.4);
      const sink = -clamp(0.9 + 0.22 * altitude, 1.2, 0.55 * spec.gearSafe);
      cmd.heading = up - lean;
      cmd.throttle = clamp((gravity + 2 * (sink - vertical)) / fullThrust(spec), 0, 1);
      this.status = 'Autoland: final descent';
      return cmd;
    }

    const impact = g.impact && g.impact.impact.body === b ? g.impact : null;
    cmd.heading = retro;
    const aligned = Math.abs(angleDiff(ship.angle, retro)) < 0.2;
    // The low point of the present orbit around the body, from its centre.
    const h = rx * vy - ry * vx;
    const energy = (speed * speed) / 2 - body.gm / d;
    const ecc = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (body.gm * body.gm)));
    const lowPoint = (h * h) / body.gm / (1 + ecc);
    if (!impact || lowPoint > DEORBIT_DEPTH * body.radius) {
      // In orbit, rising, or on a path that only grazes the ground: burn against
      // the motion until the path comes down, and steeply enough.
      cmd.throttle = aligned ? clamp(speed / (fullThrust(spec) * 0.5), 0.08, 1) : 0;
      this.status = 'Autoland: deorbit burn';
      return cmd;
    }
    const brake = g.brake && g.brake.body === b ? g.brake : null;
    if (!brake) {
      // The path ends in a touchdown the gear can take.  Only just, perhaps: close to the
      // ground, take off more speed, down to a gentle one.  Otherwise just arrive upright.
      const excess = impact.impact.speed - GENTLE_SHARE * spec.gearSafe;
      if (excess > 0 && impact.eta < GENTLE_TIME) {
        cmd.throttle = aligned ? clamp(excess / (fullThrust(spec) * 0.25), 0.05, 1) : 0;
        this.status = 'Autoland: braking';
        return cmd;
      }
      if (impact.eta < 4) cmd.heading = up;
      cmd.throttle = 0;
      this.status = 'Autoland: coasting';
      return cmd;
    }
    // Ride the braking limit: full power at the braking point, less when ahead of it.
    const lead = brake.tooLate ? 0 : brake.eta;
    cmd.throttle = aligned || lead <= 0 ? clamp(1 - (lead - 0.15) / 0.7, 0, 1) : 0;
    this.status = cmd.throttle > 0 ? 'Autoland: braking' : 'Autoland: coasting to the braking point';
    return cmd;
  }

  private orbit(world: World): AutoCommand | null {
    const { ship, spec, system, eph } = world;
    const cmd = this.cmd;
    const b = this.body;
    const body = system.bodies[b]!;
    const rx = ship.x - eph.px[b]!;
    const ry = ship.y - eph.py[b]!;
    const d = Math.hypot(rx, ry);
    const vx = ship.vx - eph.vx[b]!;
    const vy = ship.vy - eph.vy[b]!;
    // The circular velocity here, in the direction the ship already goes around.
    const turn = rx * vy - ry * vx >= 0 ? 1 : -1;
    const circular = Math.sqrt(body.gm / d);
    const dvx = (-ry / d) * circular * turn - vx;
    const dvy = (rx / d) * circular * turn - vy;
    const dv = Math.hypot(dvx, dvy);
    if (dv < Math.max(ORBIT_DONE_LEAST, ORBIT_DONE_SHARE * circular)) {
      return this.stop(`Orbit circular, ${Math.round(d - body.radius)} m above ${body.name}. Autopilot off.`);
    }
    const heading = Math.atan2(dvy, dvx);
    cmd.heading = heading;
    const aligned = Math.abs(angleDiff(ship.angle, heading)) < 0.15;
    cmd.throttle = aligned ? clamp(dv / (fullThrust(spec) * 0.6), 0.01, 1) : 0;
    this.status = `Orbit computer: ${dv.toFixed(1)} m/s to go`;
    return cmd;
  }
}
