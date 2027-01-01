export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const moveToward = (v, target, amount) =>
  v < target ? Math.min(v + amount, target) : Math.max(v - amount, target);
export const length = (v) => Math.hypot(v.x, v.y);
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const dot = (a, b) => a.x * b.x + a.y * b.y;
export const norm = (v) => {
  const d = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / d, y: v.y / d };
};
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (v, n) => ({ x: v.x * n, y: v.y * n });
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const fmt = (n, digits = 1) =>
  Number.isFinite(n) ? n.toFixed(digits) : "—";
export const formatDistance = (km) =>
  km >= 10000
    ? `${fmt(km / 1000, 1)} Mm`
    : km >= 1000
      ? `${fmt(km, 0)} km`
      : `${fmt(km, 1)} km`;
export const formatTime = (seconds) => {
  if (!Number.isFinite(seconds)) return "—";
  const s = Math.max(0, Math.floor(seconds));
  return s >= 3600
    ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`
    : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
export const hashString = (text) => {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};
export class RNG {
  constructor(seed) {
    this.state =
      (typeof seed === "string" ? hashString(seed) : seed) >>> 0 || 0x6d2b79f5;
  }
  next() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) {
    return a + (b - a) * this.next();
  }
  int(a, b) {
    return Math.floor(this.range(a, b + 1));
  }
  pick(list) {
    return list[Math.floor(this.next() * list.length)];
  }
}
export const kepler = (mean, eccentricity) => {
  let E = mean;
  for (let i = 0; i < 5; i++)
    E -=
      (E - eccentricity * Math.sin(E) - mean) /
      (1 - eccentricity * Math.cos(E));
  return E;
};
export const segmentCircleHit = (a, b, radius) => {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? clamp(-(a.x * dx + a.y * dy) / l2, 0, 1) : 0;
  const x = a.x + dx * t,
    y = a.y + dy * t;
  return x * x + y * y <= radius * radius ? t : null;
};
