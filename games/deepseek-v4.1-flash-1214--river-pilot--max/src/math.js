// Small math helpers and deterministic random numbers shared by every module.

export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
export const easeOut = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

/** Wrap an angle to (-PI, PI]. */
export function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

/** Shortest signed rotation from angle a to angle b. */
export function angleTo(a, b) {
  return wrapAngle(b - a);
}

export function len(x, y) {
  return Math.hypot(x, y);
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Format a number with a fixed sensible precision for telemetry. */
export function fmt(v, digits = 1) {
  if (!Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 1000) return Math.round(v).toLocaleString('en-US');
  return v.toFixed(digits);
}

export function fmtDist(km) {
  if (!Number.isFinite(km)) return '—';
  const a = Math.abs(km);
  if (a >= 1000) return `${(km / 1000).toFixed(2)}k km`;
  if (a >= 100) return `${km.toFixed(0)} km`;
  if (a >= 10) return `${km.toFixed(1)} km`;
  return `${km.toFixed(2)} km`;
}

export function fmtTime(s) {
  if (!Number.isFinite(s)) return '—';
  const a = Math.abs(s);
  if (a < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(a / 60);
  const r = Math.floor(a % 60);
  return `${m}:${pad2(r)}`;
}

/** 32-bit string hash. */
export function hashStr(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function hashInts(a, b) {
  let h = (a ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (b + 0x85ebca6b), 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  return h >>> 0;
}

/** Deterministic PRNG with a compact, readable API. */
export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = {
    next,
    range: (a, b) => a + (b - a) * next(),
    int: (a, b) => Math.floor(a + (b - a + 1) * next()),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    sign: () => (next() < 0.5 ? -1 : 1),
    shuffle(arr) {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    },
  };
  return rng;
}

/** Pick a random element using a supplied rng. */
export function pickWith(rng, arr) {
  return arr[Math.floor(rng.next() * arr.length)];
}
