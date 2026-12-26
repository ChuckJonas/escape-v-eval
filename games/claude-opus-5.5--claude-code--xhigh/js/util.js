/* Escape-V — small shared helpers: math, seeded random numbers, formatting.
 * Every file registers itself on the global EV namespace so the game runs as
 * plain <script> tags (no build step, works from any folder or file://). */
(function (EV) {
  'use strict';

  const TAU = Math.PI * 2;

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  /** Wrap an angle to (-PI, PI]. */
  const wrapAngle = (a) => {
    a = (a + Math.PI) % TAU;
    if (a < 0) a += TAU;
    return a - Math.PI;
  };
  /** Exponential smoothing factor for a time constant, frame-rate independent. */
  const ease = (dt, tau) => 1 - Math.exp(-dt / Math.max(1e-6, tau));

  /** mulberry32: tiny, fast, good-enough seeded PRNG. */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Hash any number of integers into a 32-bit seed. */
  function hashInts(...xs) {
    let h = 0x811c9dc5;
    for (const x of xs) {
      h ^= x | 0;
      h = Math.imul(h, 0x01000193);
      h ^= h >>> 13;
      h = Math.imul(h, 0x5bd1e995);
      h ^= h >>> 15;
    }
    return h >>> 0;
  }

  class RNG {
    constructor(seed) { this.next = mulberry32(seed); }
    range(a, b) { return a + (b - a) * this.next(); }
    int(a, b) { return Math.floor(this.range(a, b + 1)); }
    chance(p) { return this.next() < p; }
    pick(arr) { return arr[Math.floor(this.next() * arr.length)]; }
    /** Pick from [[weight, value], ...]. */
    weighted(pairs) {
      let total = 0;
      for (const p of pairs) total += p[0];
      let r = this.next() * total;
      for (const p of pairs) { if ((r -= p[0]) <= 0) return p[1]; }
      return pairs[pairs.length - 1][1];
    }
    shuffle(arr) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(this.next() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    }
  }

  // ---------- formatting ----------
  function fmtDist(m) {
    const a = Math.abs(m);
    if (a < 1000) return `${Math.round(m)} m`;
    if (a < 100000) return `${(m / 1000).toFixed(a < 10000 ? 2 : 1)} km`;
    return `${Math.round(m / 1000)} km`;
  }
  function fmtSpeed(v) {
    const a = Math.abs(v);
    return `${a < 100 ? v.toFixed(1) : Math.round(v)} m/s`;
  }
  function fmtTime(s) {
    if (!isFinite(s)) return '—';
    s = Math.max(0, s);
    if (s < 60) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
    const m = Math.floor(s / 60);
    const r = Math.round(s - m * 60);
    return `${m}:${String(r).padStart(2, '0')}`;
  }
  function fmtMoney(c) { return `₵${Math.round(c).toLocaleString('en-US')}`; }
  const SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻' };
  /** 6.0e15 -> "6.0×10¹⁵ kg" */
  function fmtMass(kg) {
    const e = Math.floor(Math.log10(kg));
    const m = kg / Math.pow(10, e);
    return `${m.toFixed(1)}×10${String(e).split('').map((c) => SUP[c]).join('')} kg`;
  }

  EV.U = {
    TAU, clamp, lerp, smoothstep, wrapAngle, ease, mulberry32, hashInts, RNG,
    fmtDist, fmtSpeed, fmtTime, fmtMoney, fmtMass,
  };
})(window.EV = window.EV || {});
