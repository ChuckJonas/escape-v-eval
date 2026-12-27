// Shared math, angle, formatting, and geometry helpers.

export const TAU = Math.PI * 2;
export const PI = Math.PI;
export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothDamp(current, target, rate, dt) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

export function wrapAngle(a) {
  a = a % TAU;
  if (a > PI) a -= TAU;
  if (a <= -PI) a += TAU;
  return a;
}

export function distSq(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

export function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

export function dot(ax, ay, bx, by) {
  return ax * bx + ay * by;
}

export function cross(ax, ay, bx, by) {
  return ax * by - ay * bx;
}

// Formats distances cleanly: meters below 1000, kilometers above.
export function formatDist(d) {
  if (!Number.isFinite(d)) return '--';
  const ad = Math.abs(d);
  if (ad >= 10000) return `${(d / 1000).toFixed(1)} km`;
  if (ad >= 1000) return `${(d / 1000).toFixed(2)} km`;
  if (ad >= 100) return `${Math.round(d)} m`;
  return `${d.toFixed(0)} m`;
}

export function formatSpeed(s) {
  if (!Number.isFinite(s)) return '--';
  const as = Math.abs(s);
  if (as >= 100) return `${Math.round(s)} m/s`;
  return `${s.toFixed(1)} m/s`;
}

export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '--';
  if (sec < 10) return `${sec.toFixed(1)}s`;
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function formatMoney(amount) {
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}

export function formatMass(mu) {
  // Normalized relative to Haven's mu (266,200) -> 1.00 M
  const m = mu / 266200;
  if (m >= 100) return `${m.toFixed(0)}M`;
  if (m >= 10) return `${m.toFixed(1)}M`;
  if (m >= 1) return `${m.toFixed(2)}M`;
  if (m >= 0.05) return `${m.toFixed(2)}M`;
  return `${m.toFixed(3)}M`;
}

// Compute shortest distance from point (px, py) to segment (ax, ay)-(bx, by)
export function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-12) return distSq(px, py, ax, ay);
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  return distSq(px, py, cx, cy);
}

// Hex color parsing and mixing helpers for crisp procedural atmosphere shading
export function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(hex, alpha) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function mixHex(a, b, t) {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const r = Math.round(lerp(ar, br, t));
  const g = Math.round(lerp(ag, bg, t));
  const bl = Math.round(lerp(ab, bb, t));
  return `rgb(${r},${g},${bl})`;
}
