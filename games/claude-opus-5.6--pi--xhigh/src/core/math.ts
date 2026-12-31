/** Small math helpers shared by the simulation and the renderer. */

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export interface Vec2 {
  x: number;
  y: number;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Hermite ramp from 0 at `lo` to 1 at `hi`. */
export function smoothstep(lo: number, hi: number, v: number): number {
  const t = clamp((v - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Wraps an angle to (-PI, PI]. */
export function wrapAngle(a: number): number {
  a = a % TAU;
  if (a > Math.PI) a -= TAU;
  else if (a <= -Math.PI) a += TAU;
  return a;
}

/**
 * Frame-rate independent smoothing factor: moving `value` toward a goal by
 * this fraction each frame closes the gap with the given time constant.
 */
export function easeFactor(dt: number, timeConstant: number): number {
  return 1 - Math.exp(-dt / timeConstant);
}

/** Shortest distance from the origin to the segment a→b, and where along it. */
export function segmentClosestToOrigin(
  ax: number, ay: number, bx: number, by: number,
): { distance: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? clamp(-(ax * dx + ay * dy) / len2, 0, 1) : 0;
  return { distance: Math.hypot(ax + dx * t, ay + dy * t), t };
}
