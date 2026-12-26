/** Braking and landing: how fast is still safe, and when a burn has to start. */
import { motion, smoothstep, type Motion } from '../core/math.ts';
import { bodyMotion } from '../sim/ephemeris.ts';
import type { ShipStats } from '../sim/ship.ts';
import type { Trajectory } from '../sim/trajectory.ts';
import { SHIELD_FULL, SHIP_FOOT } from '../sim/tuning.ts';
import type { Body, StarSystem } from '../universe/types.ts';
import type { Place } from './place.ts';

/** Share of the engine that the guidance plans with. The rest is the pilot's reserve. */
const PLANNED_POWER = 0.7;
/** Height at which a planned braking burn should end. */
const STOP_HEIGHT = 20;
/** Height that a braking ship should keep for each m/s when it passes the ground sideways. */
const PASS_MARGIN = 0.2;

/** Time step and free height, in seconds and metres, of the search for bodies in the way of a braking burn. */
const BLOCK_STEP = 0.12;
const BLOCK_MARGIN = 25;

export const surfaceGravity = (body: Body): number => body.mu / (body.radius * body.radius);

/** Highest speed at `altitude` from which the engine can still make a soft landing. */
export function descentLimit(body: Body, altitude: number, stats: ShipStats): number {
  const net = Math.max(1.5, 0.72 * stats.thrust - surfaceGravity(body));
  return 4.5 + Math.sqrt(2 * net * Math.max(0, altitude - 5));
}

export interface BrakePoint {
  /** Latest moment to start a full retrograde burn. */
  t: number;
  /** Too late to stop completely. */
  late: boolean;
  /** Length of the burn in seconds. */
  duration: number;
}

const a = motion();
const b = motion();

/**
 * Burns retrograde from the state `s` relative to the body, which itself is at
 * `at`. Returns the height that is left at the lowest point, or -1 after a
 * crash. A fast pass close to the ground counts as lower than it is. Outside
 * the body's zone the star pulls the two apart, or together.
 */
function stopHeight(system: StarSystem, body: Body, s: Motion, at: Motion, push: number): { height: number; time: number } {
  const ground = body.radius + SHIP_FOOT + 3;
  let { x, y, vx, vy } = s;
  const sunX = system.x - at.x;
  const sunY = system.y - at.y;
  const sunPull = system.mu / Math.hypot(sunX, sunY) ** 3;
  let time = 0;
  let height = Infinity;
  for (let n = 0; n < 400; n++) {
    const v = Math.hypot(vx, vy);
    const d = Math.hypot(x, y);
    if (d < ground) return { height: -1, time };
    height = Math.min(height, d - ground - v * PASS_MARGIN);
    if (v < 5) break;
    const h = Math.min(0.25, Math.max(0.03, (v / push) * 0.06));
    const g = body.mu / (d * d * d);
    let ax = -g * x - (push * vx) / v;
    let ay = -g * y - (push * vy) / v;
    const open = smoothstep(body.zone * SHIELD_FULL, body.zone, d);
    if (open > 0) {
      const dx = sunX - at.vx * time - x;
      const dy = sunY - at.vy * time - y;
      const pull = system.mu / Math.max(300, Math.hypot(dx, dy)) ** 3;
      ax += (pull * dx - sunPull * sunX) * open;
      ay += (pull * dy - sunPull * sunY) * open;
    }
    vx += ax * h;
    vy += ay * h;
    x += vx * h;
    y += vy * h;
    time += h;
  }
  return { height, time };
}

/** The last moment to brake for a landing at the end of an impact path. */
export function landingBrake(path: Trajectory, system: StarSystem, body: Body, now: number, impact: number, stats: ShipStats): BrakePoint {
  const push = stats.thrust * PLANNED_POWER;
  const from = (t: number): { height: number; time: number } => {
    path.at(t, a);
    bodyMotion(system, body, t, b);
    return stopHeight(system, body, relative(a, b, a), b, push);
  };
  const first = from(now);
  if (first.height < STOP_HEIGHT) return { t: now, late: first.height < 0, duration: first.time };
  let lo = now;
  let hi = impact;
  let duration = first.time;
  for (let n = 0; n < 14; n++) {
    const mid = (lo + hi) / 2;
    const result = from(mid);
    if (result.height >= STOP_HEIGHT) {
      lo = mid;
      duration = result.time;
    } else hi = mid;
  }
  return { t: lo, late: false, duration };
}

/**
 * True if another body gets in the way of a braking burn that starts at `from`.
 * The burn takes the ship off the coasting path, so that path alone does not
 * show it. `lean` turns the push away from straight retrograde.
 */
export function brakingBlocked(path: Trajectory, system: StarSystem, body: Body, from: number, stats: ShipStats, lean: number): boolean {
  const push = stats.thrust * PLANNED_POWER;
  const others = system.bodies.filter((other) => other !== body && other.kind !== 'star');
  path.at(from, a);
  bodyMotion(system, body, from, b);
  let { x, y, vx, vy } = relative(a, b, a);
  for (let t = from; t < from + 15; t += BLOCK_STEP) {
    const v = Math.hypot(vx, vy);
    const d = Math.hypot(x, y);
    if (v < 10 || d < body.radius + STOP_HEIGHT) return false;
    bodyMotion(system, body, t, b);
    const px = b.x + x;
    const py = b.y + y;
    for (const other of others) {
      bodyMotion(system, other, t, b);
      if (Math.hypot(px - b.x, py - b.y) < other.radius + SHIP_FOOT + BLOCK_MARGIN) return true;
    }
    const g = body.mu / (d * d * d);
    const angle = Math.atan2(-vy, -vx) + lean;
    vx += (Math.cos(angle) * push - g * x) * BLOCK_STEP;
    vy += (Math.sin(angle) * push - g * y) * BLOCK_STEP;
    x += vx * BLOCK_STEP;
    y += vy * BLOCK_STEP;
  }
  return false;
}

/** The last moment to brake so that the ship stops next to a drifting target. */
export function matchBrake(path: Trajectory, place: Place, now: number, meet: number, stats: ShipStats): BrakePoint {
  path.at(meet, a);
  place.motion(meet, b);
  const v = Math.hypot(a.vx - b.vx, a.vy - b.vy);
  const duration = v / (stats.thrust * PLANNED_POWER);
  const t = meet - duration / 2 - 0.4;
  return { t: Math.max(now, t), late: t < now - 1.5, duration };
}

/** Relative motion of `ship` around `at`. */
export function relative(ship: Motion, at: Motion, out: Motion): Motion {
  out.x = ship.x - at.x;
  out.y = ship.y - at.y;
  out.vx = ship.vx - at.vx;
  out.vy = ship.vy - at.vy;
  return out;
}
