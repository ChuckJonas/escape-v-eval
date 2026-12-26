/* ==========================================================================
 * ESCAPE-V — util.js
 * Math, deterministic randomness, formatting and storage helpers.
 * ========================================================================== */

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

// Simulation cadence. The universe advances in fixed 1/60 s simulation ticks;
// rendering may run at any frame rate. Controls are integrated over real time.
const H = 1 / 60;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const sign = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);

function normAngle(a) {
  a %= TAU;
  return a < 0 ? a + TAU : a;
}
// Shortest signed angle from b to a (a - b), in [-PI, PI].
function angleDiff(a, b) {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}
function angleLerp(a, b, t) {
  return a + angleDiff(b, a) * t;
}
function dist(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

// Frame-rate independent exponential smoothing factor.
function expSmooth(rate, dt) {
  return 1 - Math.exp(-rate * dt);
}

/* ---------- deterministic randomness ---------- */

function hash32(a, b, c) {
  let h = (a | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h ^= (b | 0) + 0x7f4a7c15 + (h << 6) + (h >>> 2);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= (c | 0) + 0x165667b1 + (h << 6) + (h >>> 2);
  h = Math.imul(h ^ (h >>> 16), 0x27d4eb2f);
  h ^= h >>> 15;
  return h >>> 0;
}
function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
// mulberry32 PRNG
function makeRng(seed) {
  let a = seed >>> 0;
  const rng = function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.range = (lo, hi) => lo + (hi - lo) * rng();
  rng.int = (lo, hi) => Math.floor(rng.range(lo, hi + 1));
  rng.pick = (arr) => arr[Math.floor(rng() * arr.length)];
  rng.chance = (p) => rng() < p;
  rng.sign = () => (rng() < 0.5 ? -1 : 1);
  return rng;
}

/* ---------- formatting ---------- */

function fmtDist(km) {
  km = Math.max(0, km);
  if (km < 9.95) return km.toFixed(1) + ' km';
  if (km < 999.5) return Math.round(km) + ' km';
  if (km < 99950) return (km / 1000).toFixed(2) + 'k km';
  return Math.round(km / 1000) + 'k km';
}
function fmtShortDist(km) {
  km = Math.max(0, km);
  if (km < 100) return km.toFixed(1);
  return Math.round(km).toLocaleString('en-US');
}
function fmtSpeed(v) {
  v = Math.abs(v);
  if (v < 10) return v.toFixed(2);
  if (v < 100) return v.toFixed(1);
  return v.toFixed(0);
}
function fmtMass(mu) {
  if (mu >= 1e6) return (mu / 1e6).toFixed(2) + 'e6';
  if (mu >= 1e4) return (mu / 1e3).toFixed(1) + 'e3';
  if (mu >= 1e3) return (mu / 1e3).toFixed(2) + 'e3';
  return Math.round(mu).toString();
}
function fmtCredits(n) {
  return Math.round(n).toLocaleString('en-US');
}
function fmtTime(sec) {
  sec = Math.max(0, sec);
  if (sec < 60) return sec.toFixed(sec < 10 ? 1 : 0) + 's';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + 'm ' + (s < 10 ? '0' : '') + s + 's';
}
function fmtClock(sec) {
  sec = Math.max(0, Math.floor(sec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
}
function roundTo(n, step) {
  return Math.round(n / step) * step;
}
function roman(n) {
  const map = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
  return map[n] || String(n);
}

/* ---------- safe local storage ---------- */

const Store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem('escapev.' + key);
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem('escapev.' + key, JSON.stringify(value));
    } catch (e) {
      /* private mode / file:// — saving is best-effort */
    }
  },
};

/* ---------- tiny DOM helper ---------- */

function $(sel, root) {
  return (root || document).querySelector(sel);
}
function $all(sel, root) {
  return Array.from((root || document).querySelectorAll(sel));
}
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
