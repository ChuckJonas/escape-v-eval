// Flight laws. Each returns the acceleration the engine should produce ("cmd").
// The navigator shows that vector as a cue; the autopilots fly it with the RCS and engine.
import { clamp, hypot, wrapAngle } from '../util.js';

/** Descend to a safe touchdown on `body`, optionally at surface angle `site`. */
export function descentLaw(ship, body, thrust, safeSpeed, site = null) {
  const b = ship.sys.bodies[body], r = ship.relative(body);
  const g = b.mu / (r.d * r.d);
  const alt = Math.max(0, r.alt);
  const brake = Math.max(4, (thrust - b.mu / (b.R * b.R)) * 0.35);
  // Fastest sink rate that still leaves room to turn, spool up and stop.
  const room = Math.max(0, alt - 8 - Math.max(0, -r.vr) * 0.6);
  let vr = -Math.min(45, Math.sqrt(2 * brake * room) * 0.7 + Math.min(safeSpeed * 0.35, 3 + alt * 0.1));
  let vt = 0;
  if (site !== null) {
    const arc = wrapAngle(site - Math.atan2(r.uy, r.ux)) * b.R;
    vt = clamp(arc * 0.14, -18, 18);
    // Far from the site: hop there at a comfortable height first.
    const cruise = clamp(Math.abs(arc) * 0.25, 0, 60);
    if (Math.abs(arc) > 14) vr = clamp((cruise - alt) * 0.5, vr, 16);
  } else if (Math.abs(r.vt) > 12 && alt < 60) vr = Math.max(vr, -3);
  const dvr = vr - r.vr, dvt = vt - r.vt;
  // Acceleration wanted, plus what it takes to hold the ship up (less the orbital "lift").
  const up = dvr * 1.8 + g - (r.vt * r.vt) / r.d;
  // Holding the sink rate comes first; sideways corrections get what thrust is left.
  const spare = Math.sqrt(Math.max(thrust * thrust * 0.12, thrust * thrust - up * up));
  const side = clamp(dvt * 1.1, -spare, spare);
  return { x: r.ux * up - r.uy * side, y: r.uy * up + r.ux * side, error: hypot(dvr, dvt), push: hypot(up, side) };
}

/** Circularise around `body` in the current direction of travel. */
export function orbitLaw(ship, body) {
  const b = ship.sys.bodies[body], r = ship.relative(body);
  const floor = b.R * 1.3 + (b.atmo || 0);
  const dir = r.vt >= 0 ? 1 : -1;
  const vc = Math.sqrt(b.mu / r.d);
  let vr = r.d < floor ? clamp((floor - r.d) * 0.3, 0, 30) : 0;
  let vt = dir * vc;
  if (r.d > b.soiIn) {
    // Still far out: fall in towards the body first, without building up too much speed.
    vr = -Math.min(35, Math.sqrt(2 * 8 * (r.d - b.soiIn * 0.8)));
    vt *= 0.8;
  }
  const dvr = vr - r.vr, dvt = vt - r.vt;
  const low = r.d < floor ? b.mu / (r.d * r.d) - (r.vt * r.vt) / r.d : 0;
  return { x: r.ux * (dvr + low) - r.uy * dvt, y: r.uy * (dvr + low) + r.ux * dvt, error: hypot(dvr, dvt) };
}

/** Close on a free-flying object and match its velocity. */
export function rendezvousLaw(ship, target, thrust) {
  const dx = target.x - ship.x, dy = target.y - ship.y, d = hypot(dx, dy) || 1;
  const speed = Math.min(40, Math.sqrt(2 * thrust * 0.12 * Math.max(0, d - 35)));
  const vx = target.vx + (dx / d) * speed - ship.vx, vy = target.vy + (dy / d) * speed - ship.vy;
  return { x: vx, y: vy, error: hypot(vx, vy) };
}

/** Turn a commanded acceleration into RCS aim and throttle. */
export function flyCommand(ship, cmd, thrust, deadband = 1.5) {
  const mag = hypot(cmd.x, cmd.y);
  if (mag < deadband) return { aim: null, throttle: 0 };
  const aim = Math.atan2(cmd.y, cmd.x);
  const aligned = Math.abs(wrapAngle(aim - ship.angle)) < 0.22;
  return { aim, throttle: aligned ? clamp(mag / thrust, 0, 1) : 0 };
}
