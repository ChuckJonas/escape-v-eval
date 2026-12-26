/**
 * Small math helpers shared by every layer.
 *
 * World axes match the screen: x points right, y points DOWN, and positive
 * angles turn CLOCKWISE. A ship standing upright on top of a planet has the
 * heading -PI/2.
 */

export const TAU = Math.PI * 2;

export interface Vec {
  x: number;
  y: number;
}

/** Position and velocity of anything that moves. */
export interface Motion extends Vec {
  vx: number;
  vy: number;
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;

/** Smooth 0..1 ramp between two edges. */
export function smoothstep(edge0: number, edge1: number, v: number): number {
  const f = clamp((v - edge0) / (edge1 - edge0), 0, 1);
  return f * f * (3 - 2 * f);
}

/** Wraps an angle to (-PI, PI]. */
export function wrapAngle(a: number): number {
  const r = a - TAU * Math.floor((a + Math.PI) / TAU);
  return r === -Math.PI ? Math.PI : r;
}

/** Moves `v` toward `target` by at most `step`. */
export function approach(v: number, target: number, step: number): number {
  return v < target ? Math.min(v + step, target) : Math.max(v - step, target);
}

/** Frame-rate independent exponential smoothing. `rate` is in 1/s. */
export function damp(v: number, target: number, rate: number, dt: number): number {
  return target + (v - target) * Math.exp(-rate * dt);
}

/** `damp` for angles: always takes the short way around. */
export function dampAngle(v: number, target: number, rate: number, dt: number): number {
  return v + wrapAngle(target - v) * (1 - Math.exp(-rate * dt));
}

export const motion = (): Motion => ({ x: 0, y: 0, vx: 0, vy: 0 });
