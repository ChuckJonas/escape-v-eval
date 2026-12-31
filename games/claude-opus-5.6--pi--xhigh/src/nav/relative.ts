import type { Body } from '../sim/body.ts';
import { SHIP_FOOT } from '../sim/constants.ts';
import type { Motion } from '../sim/motion.ts';
import type { Universe } from '../sim/universe.ts';

/** How the ship stands and moves relative to one body. */
export interface RelativeState {
  body: Body;
  dx: number;
  dy: number;
  distance: number;
  /** Height of the ship's feet above the surface. */
  altitude: number;
  upX: number;
  upY: number;
  /** Velocity relative to the body's centre. */
  vx: number;
  vy: number;
  speed: number;
  /** Velocity relative to the turning surface: upward, and sideways (positive is growing angle). */
  climb: number;
  drift: number;
  surfaceSpeed: number;
}

export function relativeState(universe: Universe, m: Motion, body: Body, step: number): RelativeState {
  const system = universe.systemOf(body);
  const velocity = { x: 0, y: 0 };
  system.bodyVelocity(body, step, velocity);
  const dx = m.x - system.bodyX(body, step);
  const dy = m.y - system.bodyY(body, step);
  const distance = Math.max(1e-6, Math.hypot(dx, dy));
  const vx = m.vx - velocity.x;
  const vy = m.vy - velocity.y;
  const upX = dx / distance;
  const upY = dy / distance;
  const climb = vx * upX + vy * upY;
  const drift = -vx * upY + vy * upX - body.spin * distance;
  return {
    body, dx, dy, distance, altitude: distance - body.radius - SHIP_FOOT,
    upX, upY, vx, vy, speed: Math.hypot(vx, vy),
    climb, drift, surfaceSpeed: Math.hypot(climb, drift),
  };
}

/** The two-body orbit that the ship is on right now, as altitudes above the surface. */
export interface OrbitShape {
  periapsis: number;
  /** Infinity for an escape. */
  apoapsis: number;
}

export function orbitShape(state: RelativeState): OrbitShape {
  const { body, dx, dy, vx, vy, distance, speed } = state;
  const { mu } = body;
  const h = dx * vy - dy * vx;
  const energy = (speed * speed) / 2 - mu / distance;
  const eccentricity = Math.hypot((vy * h) / mu - dx / distance, (-vx * h) / mu - dy / distance);
  const ground = body.radius + SHIP_FOOT;
  return {
    periapsis: (h * h) / mu / (1 + eccentricity) - ground,
    apoapsis: energy < 0 ? (-mu / (2 * energy)) * (1 + eccentricity) - ground : Infinity,
  };
}
