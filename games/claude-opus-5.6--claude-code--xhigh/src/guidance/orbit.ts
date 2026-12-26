/** Two-body numbers for the instruments: how the ship moves around the leading body. */
import type { Motion } from '../core/math.ts';
import { TAU } from '../core/math.ts';
import type { Body } from '../universe/types.ts';

export type OrbitKind = 'orbit' | 'suborbital' | 'escape';

export interface OrbitState {
  kind: OrbitKind;
  distance: number;
  /** Speed around the body's centre, without the turning ground. */
  speed: number;
  radialSpeed: number;
  tangentialSpeed: number;
  circularSpeed: number;
  escapeSpeed: number;
  /** Distances from the centre. `apoapsis` is Infinity on an escape path. */
  periapsis: number;
  apoapsis: number;
  eccentricity: number;
  period: number;
}

export function orbitAround(body: Body, ship: Motion, at: Motion): OrbitState {
  const x = ship.x - at.x;
  const y = ship.y - at.y;
  const vx = ship.vx - at.vx;
  const vy = ship.vy - at.vy;
  const d = Math.max(1, Math.hypot(x, y));
  const v2 = vx * vx + vy * vy;
  const momentum = x * vy - y * vx;
  const energy = v2 / 2 - body.mu / d;
  const eccentricity = Math.sqrt(Math.max(0, 1 + (2 * energy * momentum * momentum) / (body.mu * body.mu)));
  const periapsis = (momentum * momentum) / (body.mu * (1 + eccentricity));
  const bound = energy < 0;
  const a = -body.mu / (2 * energy);
  return {
    kind: periapsis < body.radius ? (bound ? 'suborbital' : 'escape') : bound ? 'orbit' : 'escape',
    distance: d,
    speed: Math.sqrt(v2),
    radialSpeed: (x * vx + y * vy) / d,
    tangentialSpeed: momentum / d,
    circularSpeed: Math.sqrt(body.mu / d),
    escapeSpeed: Math.sqrt((2 * body.mu) / d),
    periapsis,
    apoapsis: bound ? a * (1 + eccentricity) : Infinity,
    eccentricity,
    period: bound ? TAU * Math.sqrt(a ** 3 / body.mu) : Infinity,
  };
}
