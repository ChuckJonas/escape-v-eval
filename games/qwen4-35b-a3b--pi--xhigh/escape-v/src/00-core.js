// ============================================================================
// ESCAPE-V :: 00-core.js
// Configuration, math helpers, random numbers, formatting.
// Everything in this file is pure and side-effect free so it can be unit
// tested in Node without a DOM.
// ============================================================================

// ---------------------------------------------------------------------------
// All tunable numbers live here. Design reasoning is documented in DESIGN.md.
// ---------------------------------------------------------------------------
const CONFIG = {
  // -- simulation -------------------------------------------------------
  DT: 1 / 60,             // fixed physics timestep, in simulated seconds
  MAX_STEPS_PER_FRAME: 900,// safety valve: 15 simulated seconds per frame
  GRAV_CUTOFF: 90000,     // bodies farther than this (world units) do not pull
  WARP_MAX: 24,            // fastest time warp, multiplier on simulated time
  WARP_RAMP: 2.6,          // how fast the warp multiplier climbs while held

  // -- ship ----------------------------------------------------------------
  SHIP_RADIUS: 5,          // collision radius of the hull, world units
  THRUST_BASE: 9.0,        // acceleration at full power, units/s^2
  THRUST_LEVEL: 0.25,      // +25% thrust per engine upgrade level
  THRUST_SPOOL: 0.35,      // seconds to spool up to full power
  THRUST_CUT: 0.10,        // seconds to cut power after release
  FUEL_CAPACITY: 100,      // base tank size (displayed as a percentage)
  FUEL_LEVEL: 0.30,        // +30% tank per fuel upgrade level
  FUEL_BURN: 1.9,          // fuel consumed per simulated second at full power
  HULL_BASE: 100,          // base hull strength
  HULL_LEVEL: 0.30,        // +30% hull per hull upgrade level
  TURN_ACCEL: 5.0,          // RCS angular acceleration, rad/s^2
  TURN_MAX: 2.6,            // RCS angular speed limit, rad/s (~150 deg/s)
  TURN_LEVEL: 0.22,         // +22% turn rate per RCS upgrade level
  STAB_DELAY: 0.12,         // seconds after release before the stabilizer fires
  STAB_BRAKE: 9.0,          // angular deceleration used by the stabilizer

  // -- collisions & landing -------------------------------------------------
  LAND_SAFE: 14,            // impact speed (units/s) below this is a safe landing
  LAND_ROUGH: 38,           // below this a rough landing still damages the hull
  LAND_UPRIGHT: 0.35,       // min dot(nose, outward) for a "safe" touchdown
  HULL_PER_IMPACT: 0.55,    // hull lost per unit/s of impact speed above safe

  // -- hazards -----------------------------------------------------------------
  HEAT_RATE: 6.0,           // hull/s at the deepest heat level
  RAD_RATE: 3.0,            // hull/s inside a radiation belt
  DEBRIS_HIT: 0.9,          // hull lost per unit/s of debris impact speed

  // -- economy -------------------------------------------------------------------
  FUEL_PRICE: 1.1,          // credits per fuel unit at depth 0
  REPAIR_PRICE: 2.2,        // credits per hull point at depth 0
  DEPTH_PRICE: 0.35,        // price multiplier growth per system depth
  MISSION_BASE: 220,        // base payout of a mission at depth 0
  MISSION_DIST: 0.9,        // payout growth per 1000 units of distance
  SALVAGE_VALUE: 6,         // credits per unit of collected debris

  // -- view ------------------------------------------------------------------------
  ZOOM_MIN: 0.00035,        // pixels per world unit at the widest zoom
  ZOOM_MAX: 6.0,            // pixels per world unit at the closest zoom
  CAM_LERP: 9.0,            // camera follow stiffness (1/s)
  ZOOM_LERP: 5.0,           // zoom easing stiffness (1/s)

  // -- guidance ------------------------------------------------------------------
  PREDICT_HORIZON: 300,     // simulated seconds of predicted path to keep
  PREDICT_BUDGET_MS: 2.2,   // ms per frame spent extending the predicted path
  MARK_EVERY: 10,           // simulated seconds between path time marks
};

// ---------------------------------------------------------------------------
// Small math helpers
// ---------------------------------------------------------------------------
const TAU = Math.PI * 2;

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
// Frame-rate independent exponential approach.
function approach(cur, target, rate, dt) {
  if (dt <= 0) return cur;
  return target + (cur - target) * Math.exp(-rate * dt);
}
function smoothstep(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
// Shortest signed difference between two angles, result in (-PI, PI].
function angleDelta(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}
function hypot(x, y) { return Math.sqrt(x * x + y * y); }

// ---------------------------------------------------------------------------
// Deterministic random numbers (mulberry32) + string hashing for seeds
// ---------------------------------------------------------------------------
function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function makeRNG(seed) {
  let a = seed >>> 0;
  const rng = function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.range = (lo, hi) => lo + rng() * (hi - lo);
  rng.int = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  rng.pick = (arr) => arr[Math.floor(rng() * arr.length)];
  rng.chance = (p) => rng() < p;
  return rng;
}

// ---------------------------------------------------------------------------
// Formatting helpers used all over the HUD
// ---------------------------------------------------------------------------
function fmtDist(d) {
  if (d < 1000) return d.toFixed(0) + ' m';
  if (d < 1e6) return (d / 1000).toFixed(d < 1e4 ? 2 : 1) + ' km';
  return (d / 1e6).toFixed(2) + ' Mm';
}
function fmtSpeed(v) {
  if (v < 100) return v.toFixed(1);
  if (v < 10000) return v.toFixed(0);
  return (v / 1000).toFixed(1) + 'k';
}
function fmtTime(s) {
  if (s < 0) s = 0;
  if (s < 60) return s.toFixed(s < 10 ? 1 : 0) + 's';
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  if (m < 60) return m + 'm ' + (r < 10 ? '0' : '') + r + 's';
  const h = Math.floor(m / 60);
  return h + 'h ' + (m % 60) + 'm';
}
function fmtMoney(n) {
  n = Math.round(n);
  if (n < 10000) return '' + n;
  if (n < 1e6) return (n / 1000).toFixed(n < 1e5 ? 1 : 0) + 'k';
  return (n / 1e6).toFixed(2) + 'M';
}
function fmtPct(v) { return Math.round(v * 100) + '%'; }

// ---------------------------------------------------------------------------
// Named colour palettes for body types (calm retro-technical style)
// ---------------------------------------------------------------------------
const PALETTE = {
  star: ['#ffd27a', '#ffb454', '#ff8a5c', '#fff3c4'],
  rock: ['#8a8f9c', '#a58e7a', '#7d8a8f', '#9c8a8a', '#6f7d8c'],
  ice: ['#bfe3ef', '#9fd4e8', '#d7f0f7'],
  gas: ['#d9b38c', '#c98f6e', '#e0c9a6', '#b7a4d6'],
  exotic: ['#c48aff', '#7affd9', '#ff7ad9'],
};