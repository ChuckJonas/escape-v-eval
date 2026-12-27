/** Small numeric helpers shared by the simulation, the renderer and the UI. */

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Inverse of lerp, clamped to 0..1. */
export function unlerp(a: number, b: number, v: number): number {
  return clamp01((v - a) / (b - a));
}

/** Hermite smoothstep on an already normalised 0..1 input. */
export function smooth01(x: number): number {
  x = clamp01(x);
  return x * x * (3 - 2 * x);
}

/** Smoothstep between two edges. */
export function smoothstep(edge0: number, edge1: number, v: number): number {
  return smooth01((v - edge0) / (edge1 - edge0));
}

/** Wrap an angle to (-PI, PI]. */
export function wrapPi(a: number): number {
  a = a % TAU;
  if (a > Math.PI) a -= TAU;
  else if (a <= -Math.PI) a += TAU;
  return a;
}

/** Wrap an angle to [0, TAU). */
export function wrapTau(a: number): number {
  a = a % TAU;
  return a < 0 ? a + TAU : a;
}

/** Signed shortest difference `to - from`, in (-PI, PI]. */
export function angleDiff(from: number, to: number): number {
  return wrapPi(to - from);
}

/**
 * Frame-rate independent exponential approach: moves `current` towards
 * `target` so that the remaining distance shrinks by 1/e every 1/rate seconds.
 */
export function approach(current: number, target: number, rate: number, dt: number): number {
  return target + (current - target) * Math.exp(-rate * dt);
}

/** Move `current` towards `target` by at most `maxStep`. */
export function moveToward(current: number, target: number, maxStep: number): number {
  const d = target - current;
  if (Math.abs(d) <= maxStep) return target;
  return current + Math.sign(d) * maxStep;
}

export function sign(v: number): number {
  return v < 0 ? -1 : 1;
}

/** Round to a "nice" step (5, 10, 25 ...) for prices and rewards. */
export function roundTo(v: number, step: number): number {
  return Math.round(v / step) * step;
}
