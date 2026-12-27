/**
 * Escape-V — Deterministic PRNG, 2D Vector Math, Angle Utilities & Formatting
 */

export const TAU = Math.PI * 2;

/**
 * Mulberry32 deterministic PRNG for procedural star systems and missions.
 */
export function createRng(seed) {
  let a = seed >>> 0;
  return {
    next() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    range(min, max) {
      return min + (max - min) * this.next();
    },
    int(min, maxInclusive) {
      return Math.floor(this.range(min, maxInclusive + 0.999999));
    },
    pick(arr) {
      return arr[Math.floor(this.next() * arr.length)];
    },
    chance(prob) {
      return this.next() < prob;
    },
  };
}

export function hashCoords(ix, iy, runSeed) {
  let h = (runSeed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (ix * 374761393), 668265263);
  h = Math.imul(h ^ (iy * 1274126177), 2246822519);
  h ^= h >>> 15;
  return h >>> 0;
}

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function wrapAngle(rad) {
  let a = rad % TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
}

export function lerpAngle(a, b, t) {
  return a + wrapAngle(b - a) * t;
}

export function hypot2(dx, dy) {
  return Math.sqrt(dx * dx + dy * dy);
}

export function dist2(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return Math.sqrt(dx * dx + dy * dy);
}

export function formatDistance(meters) {
  const abs = Math.abs(meters);
  if (abs >= 10000) return `${(meters / 1000).toFixed(1)} km`;
  if (abs >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

export function formatSpeed(mps) {
  const abs = Math.abs(mps);
  if (abs >= 100) return `${Math.round(mps)} m/s`;
  return `${mps.toFixed(1)} m/s`;
}

export function formatMass(mu) {
  // Display intuitive standardized planetary mass units (1.0 M = starter planet 3.63e6)
  const rel = mu / 3.63e6;
  if (rel >= 100) return `${Math.round(rel)} M⊕`;
  if (rel >= 10) return `${rel.toFixed(1)} M⊕`;
  if (rel >= 0.1) return `${rel.toFixed(2)} M⊕`;
  return `${(rel * 100).toFixed(1)} cM`;
}
