/**
 * Deterministic PRNG, angle wrapping, vector math, and smoothing utilities.
 */

export const TWO_PI = Math.PI * 2;

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function wrapAngle(a) {
  let r = (a + Math.PI) % TWO_PI;
  if (r < 0) r += TWO_PI;
  return r - Math.PI;
}

export function angleDiff(target, current) {
  return wrapAngle(target - current);
}

export function hypot(dx, dy) {
  return Math.sqrt(dx * dx + dy * dy);
}

export function dot(ax, ay, bx, by) {
  return ax * bx + ay * by;
}

/**
 * Seeded 32-bit PRNG (Mulberry32). Produces values in [0, 1).
 */
export function createRng(seed) {
  let s = seed >>> 0;
  return function rng() {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashCoords(a, b, c = 0) {
  let h = 2166136261 >>> 0;
  const mix = (n) => {
    h ^= n | 0;
    h = Math.imul(h, 16777619);
  };
  mix(a);
  mix(b);
  mix(c);
  return h >>> 0;
}

export function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

export function randRange(rng, min, max) {
  return min + rng() * (max - min);
}

export function randInt(rng, min, max) {
  return Math.floor(min + rng() * (max - min + 1));
}

export function formatDistance(dist) {
  if (!Number.isFinite(dist)) return '---';
  const abs = Math.abs(dist);
  if (abs >= 10000) return `${(dist / 1000).toFixed(1)}k`;
  if (abs >= 1000) return `${(dist / 1000).toFixed(2)}k`;
  return `${Math.round(dist)}m`;
}

export function formatSpeed(spd) {
  if (!Number.isFinite(spd)) return '0';
  return `${Math.round(spd)}`;
}
