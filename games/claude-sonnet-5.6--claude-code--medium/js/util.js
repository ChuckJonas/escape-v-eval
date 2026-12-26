// Small math, random-number and formatting helpers shared by every module.
export const TAU = Math.PI * 2;
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (k) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
export const wrapAngle = (a) => a - TAU * Math.round(a / TAU);
export const hypot = (x, y) => Math.sqrt(x * x + y * y);
/** Frame-rate independent approach factor. */
export const approach = (rate, dt) => 1 - Math.exp(-rate * dt);

export function makeRng(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.range = (a, b) => a + (b - a) * next();
  next.int = (a, b) => Math.floor(a + (b - a + 1) * next());
  next.pick = (list) => list[Math.floor(next() * list.length)];
  next.chance = (p) => next() < p;
  return next;
}

export function hashSeed(...parts) {
  let h = 2166136261;
  for (const p of parts) {
    for (const c of String(p)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    h = Math.imul(h ^ 31, 16777619);
  }
  return h >>> 0;
}

export function fmtDist(d) {
  if (d < 1000) return `${Math.round(d)} m`;
  return `${(d / 1000).toFixed(d < 10000 ? 2 : 1)} km`;
}

export function fmtTime(s) {
  if (!isFinite(s)) return '—';
  if (s < 10) return `${Math.max(0, s).toFixed(1)}s`;
  if (s < 90) return `${Math.round(s)}s`;
  return `${Math.floor(s / 60)}m ${String(Math.floor(s % 60)).padStart(2, '0')}s`;
}

export const fmtMoney = (m) => `$${Math.round(m).toLocaleString('en-US')}`;
