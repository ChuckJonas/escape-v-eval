"use strict";
/* ============================================================================
   ESCAPE-V  —  a 2D space roguelike with a real gravity simulation.
   ----------------------------------------------------------------------------
   Architecture (single file, organized top-to-bottom):
     1.  Math / RNG helpers
     2.  CONFIG — all tunable numbers in one place
     3.  Universe — deterministic sector generation, analytic body motion
     4.  Physics — RK4 integrator, adaptive timestep, trajectory prediction
     5.  Ship — state, flight control (RCS, stabilizer, prograde, engine)
     6.  Missions / economy / upgrades
     7.  Camera
     8.  Input — keyboard, mouse wheel, multitouch
     9.  Audio — procedural WebAudio
    10.  Render — world, guidance, HUD, menus
    11.  Game — state machine, fixed-step loop, save/load
   The world is drawn on <canvas>; HUD text, menus and touch buttons are DOM
   so they stay crisp at any resolution and multitouch is reliable.
   Angles: forward = (cos a, sin a) in a y-down world. Turning left is
   counter-clockwise on screen (decreasing angle).
   ========================================================================== */

/* ============================== 1. MATH / RNG ============================= */
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);
const len = (x, y) => Math.hypot(x, y);
const wrapAngle = (a) => { a %= TAU; if (a > Math.PI) a -= TAU; else if (a < -Math.PI) a += TAU; return a; };
// shortest signed angle from a to b
const angDiff = (a, b) => wrapAngle(b - a);
// move current toward target by at most maxStep (framerate independent via dt outside)
function approach(cur, target, maxDelta) {
  const d = target - cur;
  if (Math.abs(d) <= maxDelta) return target;
  return cur + Math.sign(d) * maxDelta;
}
function expApproach(cur, target, rate, dt) { // smooth exponential easing, dt-correct
  return cur + (target - cur) * (1 - Math.exp(-rate * dt));
}

// FNV-ish integer hash -> uint32
function hash32(...vals) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < vals.length; i++) {
    let v = vals[i] | 0;
    h ^= v & 0xff; h = Math.imul(h, 16777619);
    h ^= (v >>> 8) & 0xff; h = Math.imul(h, 16777619);
    h ^= (v >>> 16) & 0xff; h = Math.imul(h, 16777619);
    h ^= (v >>> 24) & 0xff; h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13; h = Math.imul(h, 16777619); h ^= h >>> 16;
  return h >>> 0;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Small seeded RNG object.
function RNG(seed) {
  const f = mulberry32(seed >>> 0);
  return {
    next: f,
    range: (a, b) => a + (b - a) * f(),
    int: (a, b) => Math.floor(a + (b - a + 1) * f()),
    pick: (arr) => arr[Math.floor(f() * arr.length)],
    chance: (p) => f() < p,
    gauss: () => { // Box-Muller-ish, cheap
      let s = 0; for (let i = 0; i < 3; i++) s += f(); return (s - 1.5) / 0.866;
    },
  };
}

/* ================================ 2. CONFIG ============================== */
const CFG = {
  // World scale: distances in "units", masses as standard gravitational
  // parameter mu = G*M (all the simulation needs). Tuned for a small, fast,
  // close-packed solar system where the player is rarely waiting.
  SECTOR: 30000,          // size of a universe cell; one star system may live in each
  STAR_JITTER: 2500,      // star offset from sector center
  MAX_ORBIT: 11000,       // outermost planet orbit radius
  G_EPS: 1.0,             // gravity softening (prevents singularities)

  // Ship
  SHIP_LEN: 20,           // visual length (units)
  SHIP_R: 7,              // collision radius
  THRUST: 54,             // base main-engine acceleration at full power (u/s^2)
  THRUST_RAMP: 3.2,       // how fast engine power builds while held (per second)
  RCS_ACC: 7.2,           // angular acceleration from RCS (rad/s^2)
  RCS_MAXSPIN: 2.6,       // comfortable max turn rate (rad/s)
  STAB_DELAY: 0.18,       // seconds after releasing turn before stabilizer acts
  FUEL_MAX: 100,
  FUEL_BURN: 3.1,         // fuel per second at full thrust
  HULL_MAX: 100,

  // Landing tolerances (base; improved by landing-gear upgrade)
  LAND_SAFE_V: 14,        // <= this relative speed is a clean landing
  LAND_RISK_V: 34,        // between safe and this = damage; above = fatal
  LAND_TILT: 0.42,        // radians from upright still counted as a good landing (~24deg)

  // Time warp
  WARP_MAX: 60,
  WARP_RAMP: 2.4,         // how fast warp factor ramps while W held

  // Physics stepping
  DT_LIVE: 1 / 120,       // max sim step for the live ship
  DT_PRED: 0.05,          // max sim step for prediction (grows in empty space)
  DT_MIN: 0.0016,
  PRED_HORIZON: 170,      // seconds of trajectory to predict
  PRED_MAX_STEPS: 2200,
  LIVE_MAX_STEPS: 600,    // per frame safety cap

  // Camera
  ZOOM_MIN: 0.0025,       // most zoomed out (px per unit)
  ZOOM_MAX: 3.2,          // most zoomed in
  ZOOM_KEY_RATE: 1.9,     // zoom per second while holding -/=

  // Economy
  START_MONEY: 0,
};

/* ================================ 3. UNIVERSE =========================== */
// A body: star / planet / moon. Bodies move on fixed circular orbits around
// their parent, so any body's position & velocity at any time t is analytic
// (O(1)). This keeps orbits perfectly stable and lets trajectory prediction
// sample the future exactly — essential for guidance the player can trust.

const BODY_TYPES = {
  // visual + gameplay archetypes
};

let TMP = { x: 0, y: 0, vx: 0, vy: 0 };
// Recursively compute a body's world position & velocity at time t.
function bodyStateInto(b, t, out) {
  if (!b.parent) { out.x = b.x0; out.y = b.y0; out.vx = 0; out.vy = 0; return out; }
  bodyStateInto(b.parent, t, out);
  const th = b.phase + b.w * t;
  const c = Math.cos(th), s = Math.sin(th);
  out.x += b.orbit * c; out.y += b.orbit * s;
  out.vx += -b.orbit * b.w * s; out.vy += b.orbit * b.w * c;
  return out;
}
function bodyPos(b, t) { const o = { x: 0, y: 0, vx: 0, vy: 0 }; bodyStateInto(b, t, o); return o; }

// Anomalies: bonus discoveries scattered through the universe. They reuse the
// analytic body motion (orbit a parent, or drift fixed in deep space).
const ANOM = {
  names: { derelict: 'Derelict hulk', cache: 'Fuel cache', beacon: 'Data beacon' },
  icon: { derelict: '\u25C6', cache: '\u25A3', beacon: '\u25C9' },
  color: { derelict: '#c7b3ff', cache: '#7fe0c8', beacon: '#5cd6ff' },
  lore: {
    derelict: ['A silent hull, long cold. Something valuable still rattles inside.',
      'Scorch marks and an open airlock. You take what the void left behind.',
      'Registry dead for a century. Salvage rights are yours out here.'],
    cache: ['An old supply drop, tanks still pressurized.',
      "A smuggler's stash nobody came back for. Their loss.",
      'Emergency fuel, bless whoever left it.'],
    beacon: ['A survey beacon pinging into the dark \u2014 its logs fetch a good price.',
      'Pre-collapse star charts. Haven will pay well for these.',
      'A data core humming with forgotten telemetry.'],
  },
};
function makeAnomaly(rng, kind, parent, tier, label, idx) {
  const orbit = parent ? (parent.kind === 'star' ? rng.range(2600, CFG.MAX_ORBIT) : parent.radius + rng.range(240, 560)) : 0;
  const w = parent && orbit ? Math.sqrt(parent.mu / (orbit * orbit * orbit)) * (rng.chance(0.5) ? 1 : -1) : 0;
  const reward = Math.round((kind === 'beacon' ? 130 : kind === 'derelict' ? 95 : 35) + tier * 55 + rng.range(0, 70));
  return {
    id: label + '#' + idx + '@' + (parent ? parent.id : 'void'), kind, parent, orbit, phase: rng.range(0, TAU), w,
    x0: 0, y0: 0, reward, fuel: kind === 'cache' ? rng.range(28, 64) : 0,
    name: ANOM.names[kind], icon: ANOM.icon[kind], color: ANOM.color[kind], lore: rng.pick(ANOM.lore[kind]),
  };
}

const Universe = {
  seed: 1,
  sectors: new Map(),   // "si,sj" -> {bodies:[], si,sj, empty}
  allNamed: new Map(),  // id -> body (for targets/missions)

  reset(seed) {
    this.seed = seed >>> 0;
    this.sectors.clear();
    this.allNamed.clear();
  },

  sectorKey(si, sj) { return si + "," + sj; },

  // Difficulty / interest increases with distance from the origin.
  tierAt(si, sj) { return Math.max(Math.abs(si), Math.abs(sj)); },

  sector(si, sj) {
    const key = this.sectorKey(si, sj);
    let s = this.sectors.get(key);
    if (s) return s;
    s = this.genSector(si, sj);
    this.sectors.set(key, s);
    for (const b of s.bodies) if (b.named) this.allNamed.set(b.id, b);
    return s;
  },

  genSector(si, sj) {
    const rng = RNG(hash32(this.seed, si, sj, 0x51ec7));
    const isOrigin = (si === 0 && sj === 0);
    const tier = this.tierAt(si, sj);
    // Deep-space gaps between systems (never at origin) — may hide a derelict.
    if (!isOrigin && rng.next() > 0.74) {
      const anoms = [];
      if (rng.chance(0.28)) {
        const a = makeAnomaly(rng, 'derelict', null, tier, 'VOID-' + si + '-' + sj, 0);
        a.x0 = si * CFG.SECTOR + rng.range(-CFG.SECTOR * 0.4, CFG.SECTOR * 0.4);
        a.y0 = sj * CFG.SECTOR + rng.range(-CFG.SECTOR * 0.4, CFG.SECTOR * 0.4);
        anoms.push(a);
      }
      return { si, sj, bodies: [], empty: true, anoms };
    }

    const cx = si * CFG.SECTOR + (isOrigin ? 0 : rng.range(-CFG.STAR_JITTER, CFG.STAR_JITTER));
    const cy = sj * CFG.SECTOR + (isOrigin ? 0 : rng.range(-CFG.STAR_JITTER, CFG.STAR_JITTER));
    const bodies = [];
    const sysName = this.systemName(si, sj);

    // ----- Star -----
    const starClass = isOrigin ? 1 : rng.int(0, STAR_CLASSES.length - 1);
    const sc = STAR_CLASSES[starClass];
    const starR = rng.range(sc.rMin, sc.rMax);
    const starMu = sc.mu * (starR / sc.rMin) * (starR / sc.rMin);
    const star = {
      id: sysName, kind: "star", named: true, name: sysName, sysName,
      parent: null, x0: cx, y0: cy, radius: starR, mu: starMu,
      color: sc.color, glow: sc.glow, cls: sc.name,
      si, sj, hazard: { heat: sc.heat }, landable: false, tier,
    };
    bodies.push(star);

    // ----- Planets -----
    const nP = isOrigin ? 4 : clamp(2 + Math.floor(rng.range(0, 4) + tier * 0.25), 2, 7);
    let orbit = rng.range(2900, 3600);
    const roman = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
    for (let i = 0; i < nP; i++) {
      const homePlanet = isOrigin && i === 0;
      let pr = rng.range(74, 150) * (rng.chance(0.18) ? 1.9 : 1); // occasional gas giant
      if (homePlanet) pr = 118;                 // a comfortable, familiar home world
      const isGiant = pr > 180;
      let density = isGiant ? rng.range(0.55, 0.8) : rng.range(0.9, 1.45);
      if (homePlanet) density = 1.0;             // easy to leave
      const mu = 0.23 * density * pr * pr * pr;  // surface gravity ~ 0.23*density*radius
      const w = Math.sqrt(starMu / (orbit * orbit * orbit)) * (rng.chance(0.5) ? 1 : -1);
      let ptype = pickPlanetType(rng, tier, isGiant, i, star.hazard.heat, orbit);
      if (homePlanet) ptype = PLANET_TYPES.find(p => p.key === 'verdant'); // safe, no hazard
      const planet = {
        id: sysName + " " + roman[i], kind: "planet", named: true, name: sysName + " " + roman[i], sysName,
        parent: star, orbit, phase: rng.range(0, TAU), w,
        radius: pr, mu, color: ptype.color, color2: ptype.color2, type: ptype.key, typeName: ptype.name,
        landable: ptype.landable, hazard: ptype.hazard, atmo: ptype.atmo, ring: isGiant && rng.chance(0.4),
        si, sj, tier, star, isGiant,
      };
      assignServices(planet, rng, tier, isOrigin && i === 0);
      bodies.push(planet);

      // ----- Moons -----
      let nM = isGiant ? rng.int(1, 3) : (rng.chance(0.5) ? rng.int(1, 2) : 0);
      if (isOrigin && i === 0) nM = Math.max(nM, 1);
      let mo = pr + rng.range(260, 460);
      for (let m = 0; m < nM; m++) {
        const mr = rng.range(26, Math.min(58, pr * 0.6));
        const mmu = 0.23 * rng.range(0.85, 1.25) * mr * mr * mr;
        const mw = Math.sqrt(mu / (mo * mo * mo)) * (rng.chance(0.5) ? 1 : -1);
        const mtype = pickMoonType(rng, tier);
        const moon = {
          id: planet.name + " " + String.fromCharCode(97 + m), kind: "moon", named: true,
          name: planet.name + String.fromCharCode(97 + m), sysName,
          parent: planet, orbit: mo, phase: rng.range(0, TAU), w: mw,
          radius: mr, mu: mmu, color: mtype.color, color2: mtype.color2, type: mtype.key, typeName: mtype.name,
          landable: true, hazard: mtype.hazard, atmo: 0, si, sj, tier, star,
        };
        assignServices(moon, rng, tier, false);
        bodies.push(moon);
        mo += rng.range(mr * 2 + 160, mr * 2 + 420);
      }
      orbit += rng.range(1900, 3100) + i * 320;
      if (orbit > CFG.MAX_ORBIT) orbit = CFG.MAX_ORBIT - rng.range(0, 600);
    }

    // ----- Anomalies (bonus discoveries) -----
    const anoms = [];
    const planets = bodies.filter(b => b.kind !== 'star');
    const nA = isOrigin ? 1 : (rng.chance(0.62) ? rng.int(1, 2) : 0);
    const kinds = ['derelict', 'cache', 'beacon', 'cache'];
    for (let i = 0; i < nA; i++) {
      const kind = isOrigin ? 'cache' : rng.pick(kinds);
      const parent = (rng.chance(0.45) && planets.length) ? rng.pick(planets) : star;
      anoms.push(makeAnomaly(rng, kind, parent, tier, sysName, i));
    }
    return { si, sj, bodies, empty: false, name: sysName, star, anoms };
  },

  // gather anomalies near a point (same 3x3 block as gravity)
  gatherAnoms(x, y, out) {
    out.length = 0;
    const si = Math.round(x / CFG.SECTOR), sj = Math.round(y / CFG.SECTOR);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const s = this.sector(si + a, sj + b);
      if (s.anoms) for (const an of s.anoms) out.push(an);
    }
    return out;
  },

  systemName(si, sj) {
    const r = RNG(hash32(this.seed, si, sj, 0x9a71));
    if (si === 0 && sj === 0) return "SOL-0";
    const L = "ABCDEFGHJKLMNPRSTVXYZ";
    return L[r.int(0, L.length - 1)] + L[r.int(0, L.length - 1)] + "-" +
      r.int(10, 99) + (r.chance(0.5) ? L[r.int(0, L.length - 1)] : "");
  },

  // Gather bodies whose gravity could matter near (x,y). Only include a body if
  // the ship is within ~0.8 sectors of that body's (fixed) parent star — this
  // keeps it to the local system (far systems contribute negligibly), which is
  // both accurate enough and cheap. Filtering by the star's fixed position (not
  // the body's moving one) keeps the set stable over a prediction pass.
  gather(x, y, out) {
    out.length = 0;
    const si = Math.round(x / CFG.SECTOR), sj = Math.round(y / CFG.SECTOR);
    const cut = CFG.SECTOR * 0.8, cut2 = cut * cut;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const s = this.sector(si + a, sj + b);
      for (const bod of s.bodies) {
        const star = bod.kind === 'star' ? bod : bod.star;
        const dx = x - star.x0, dy = y - star.y0;
        if (dx * dx + dy * dy < cut2) out.push(bod);
      }
    }
    return out;
  },

  // The body with the strongest gravitational influence on a point (the
  // reference frame for secondary guidance), plus nearest-surface info.
  dominant(x, y, t, bodies) {
    let best = null, bestA = 0, nearest = null, nearestGap = Infinity;
    for (const b of bodies) {
      bodyStateInto(b, t, TMP);
      const dx = x - TMP.x, dy = y - TMP.y;
      const r2 = dx * dx + dy * dy;
      const a = b.mu / r2;
      if (a > bestA) { bestA = a; best = b; }
      const gap = Math.sqrt(r2) - b.radius;
      if (gap < nearestGap) { nearestGap = gap; nearest = b; }
    }
    return { body: best, acc: bestA, nearest, nearestGap };
  },
};

// Stars are deliberately light relative to planets so planets keep a generous
// sphere of influence (stable low orbits) while still clearly moving.
const STAR_CLASSES = [
  { name: "red dwarf", color: "#ff7a56", glow: "#ff5a3a", mu: 2.0e7, rMin: 320, rMax: 430, heat: 0.7 },
  { name: "yellow", color: "#ffe9a8", glow: "#ffd257", mu: 3.3e7, rMin: 420, rMax: 560, heat: 1.0 },
  { name: "white", color: "#dff0ff", glow: "#a9d8ff", mu: 4.3e7, rMin: 500, rMax: 650, heat: 1.35 },
  { name: "blue giant", color: "#bcd4ff", glow: "#6aa0ff", mu: 6.2e7, rMin: 640, rMax: 820, heat: 1.9 },
];

const PLANET_TYPES = [
  { key: "rock", name: "rocky", color: "#9a8d7a", color2: "#6d6354", landable: true, atmo: 0, hazard: {} },
  { key: "ocean", name: "ocean", color: "#3f7ea8", color2: "#2b5c80", landable: true, atmo: 0.4, hazard: {} },
  { key: "verdant", name: "verdant", color: "#5fa06a", color2: "#3f7a52", landable: true, atmo: 0.5, hazard: {} },
  { key: "desert", name: "desert", color: "#c9a36a", color2: "#a37c47", landable: true, atmo: 0.2, hazard: {} },
  { key: "ice", name: "ice", color: "#bfe4ef", color2: "#8fb6cf", landable: true, atmo: 0.2, hazard: { cold: 0.3 } },
  { key: "lava", name: "volcanic", color: "#d85a3a", color2: "#7a2a1a", landable: true, atmo: 0.3, hazard: { heat: 0.8 } },
  { key: "toxic", name: "toxic", color: "#9ab84a", color2: "#6a8a2a", landable: true, atmo: 0.7, hazard: { rad: 0.3 } },
  { key: "gas", name: "gas giant", color: "#c8a06a", color2: "#9a7248", landable: false, atmo: 1, hazard: { rad: 0.4 } },
];
function pickPlanetType(rng, tier, isGiant, idx, starHeat, orbit) {
  if (isGiant) { const g = PLANET_TYPES[7]; return g; }
  // inner planets hotter
  const inner = orbit < 3600;
  let pool;
  if (inner) pool = ["rock", "lava", "desert", "toxic"];
  else if (orbit > 7000) pool = ["ice", "rock", "ocean", "verdant"];
  else pool = ["rock", "ocean", "verdant", "desert", "toxic", "ice"];
  const key = rng.pick(pool);
  return PLANET_TYPES.find(p => p.key === key);
}
const MOON_TYPES = [
  { key: "rock", name: "rocky moon", color: "#8d8577", color2: "#5f584c", hazard: {} },
  { key: "ice", name: "ice moon", color: "#cfe9f2", color2: "#9ab8c4", hazard: { cold: 0.2 } },
  { key: "ash", name: "ashen moon", color: "#6a6660", color2: "#403d39", hazard: {} },
  { key: "ore", name: "ore moon", color: "#b79b6a", color2: "#7d6540", hazard: {} },
];
function pickMoonType(rng, tier) { return rng.pick(MOON_TYPES); }

// Decide which services a landable body offers (fuel/repair/shop). Services get
// richer closer to the origin for safety early, but outer worlds hide the best
// upgrades to reward exploration.
function assignServices(body, rng, tier, forceHome) {
  body.services = { fuel: false, repair: false, shop: false, home: false };
  if (!body.landable) return;
  if (forceHome) { body.services = { fuel: true, repair: true, shop: true, home: true }; body.station = "Haven Station"; return; }
  const hasStation = rng.chance(0.5 + Math.min(0.25, tier * 0.03));
  if (hasStation) {
    body.services.fuel = true;
    body.services.repair = rng.chance(0.8);
    body.services.shop = rng.chance(0.45 + Math.min(0.3, tier * 0.04));
    body.station = STATION_NAMES[Math.floor(rng.next() * STATION_NAMES.length)];
  }
}
const STATION_NAMES = ["Relay", "Outpost", "Depot", "Dock", "Waypoint", "Terminus", "Yard", "Beacon", "Platform", "Anchorage"];

/* ================================ 4. PHYSICS ============================= */
// Shared, pure-ish integration used for BOTH the live ship and prediction so a
// coasting ship follows its drawn path exactly.

const Physics = {
  _p0: new Float64Array(0), _pm: new Float64Array(0), _p1: new Float64Array(0),
  _acc: { ax: 0, ay: 0 },

  ensure(n) {
    if (this._p0.length < n * 3) {
      this._p0 = new Float64Array(n * 3); this._pm = new Float64Array(n * 3); this._p1 = new Float64Array(n * 3);
    }
  },
  fillPos(bodies, t, arr) {
    for (let i = 0; i < bodies.length; i++) {
      bodyStateInto(bodies[i], t, TMP);
      arr[i * 3] = TMP.x; arr[i * 3 + 1] = TMP.y; arr[i * 3 + 2] = bodies[i].mu;
    }
  },
  accelAt(x, y, arr, n, out) {
    let ax = 0, ay = 0;
    for (let i = 0; i < n; i++) {
      const bx = arr[i * 3], by = arr[i * 3 + 1], mu = arr[i * 3 + 2];
      const dx = bx - x, dy = by - y;
      const r2 = dx * dx + dy * dy + CFG.G_EPS;
      const inv = 1 / Math.sqrt(r2);
      const f = mu * inv / r2;
      ax += f * dx; ay += f * dy;
    }
    out.ax = ax; out.ay = ay;
  },

  // Adaptive timestep: small near bodies / at high speed / high accel, capped.
  chooseDt(x, y, vx, vy, bodies, t, cap) {
    let gap = Infinity, aMag2 = 0;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      bodyStateInto(b, t, TMP);
      const dx = x - TMP.x, dy = y - TMP.y;
      const r = Math.sqrt(dx * dx + dy * dy);
      const g = r - b.radius; if (g < gap) gap = g;
    }
    const v = Math.sqrt(vx * vx + vy * vy) + 1e-6;
    const dtDist = 0.08 * (Math.max(gap, 4)) / v;   // move <=8% of gap to nearest surface
    let dt = Math.min(cap, dtDist);
    return clamp(dt, CFG.DT_MIN, cap);
  },

  // One RK4 step of (x,y,vx,vy) under gravity(bodies@time) + constant thrust.
  // Bodies are sampled once at the mid-step time (they move negligibly within a
  // sub-step); live and prediction use this identically so paths stay exact.
  step(s, h, t, thx, thy, bodies) {
    const n = bodies.length;
    this.ensure(n);
    const pm = this._pm, acc = this._acc;
    this.fillPos(bodies, t + h * 0.5, pm);
    const x = s.x, y = s.y, vx = s.vx, vy = s.vy;

    this.accelAt(x, y, pm, n, acc);
    const k1x = vx, k1y = vy, k1vx = acc.ax + thx, k1vy = acc.ay + thy;

    this.accelAt(x + 0.5 * h * k1x, y + 0.5 * h * k1y, pm, n, acc);
    const k2x = vx + 0.5 * h * k1vx, k2y = vy + 0.5 * h * k1vy, k2vx = acc.ax + thx, k2vy = acc.ay + thy;

    this.accelAt(x + 0.5 * h * k2x, y + 0.5 * h * k2y, pm, n, acc);
    const k3x = vx + 0.5 * h * k2vx, k3y = vy + 0.5 * h * k2vy, k3vx = acc.ax + thx, k3vy = acc.ay + thy;

    this.accelAt(x + h * k3x, y + h * k3y, pm, n, acc);
    const k4x = vx + h * k3vx, k4y = vy + h * k3vy, k4vx = acc.ax + thx, k4vy = acc.ay + thy;

    const h6 = h / 6;
    s.x = x + h6 * (k1x + 2 * k2x + 2 * k3x + k4x);
    s.y = y + h6 * (k1y + 2 * k2y + 2 * k3y + k4y);
    s.vx = vx + h6 * (k1vx + 2 * k2vx + 2 * k3vx + k4vx);
    s.vy = vy + h6 * (k1vy + 2 * k2vy + 2 * k3vy + k4vy);
  },

  // Predict a coasting trajectory with the same integrator the live ship uses,
  // so a coasting ship follows this path exactly. Returns points (+time), the
  // first impact, the true closest approach to a moving target, and the
  // periapsis/apoapsis relative to the reference (dominant) body. Closed orbits
  // are cut off after ~one lap to keep the line clean.
  predict(x, y, vx, vy, t0, bodies, target, shipR, refBody, horizon) {
    const pts = [];
    const s = { x, y, vx, vy };
    let t = 0, steps = 0;
    let impact = null, closest = null, closestD = Infinity;
    let peri = null, apo = null, periD = Infinity, apoD = -Infinity;
    const sr = shipR || CFG.SHIP_R;
    const H = horizon || CFG.PRED_HORIZON;
    let lastSampleT = -1, swept = 0, prevAng = 0, closed = false;
    let rx0 = 0, ry0 = 0;
    if (refBody) { bodyStateInto(refBody, t0, TMP); rx0 = TMP.x; ry0 = TMP.y; prevAng = Math.atan2(y - ry0, x - rx0); }
    pts.push({ x: s.x, y: s.y, t: 0 });
    while (t < H && steps < CFG.PRED_MAX_STEPS) {
      const h = this.chooseDt(s.x, s.y, s.vx, s.vy, bodies, t0 + t, CFG.DT_PRED);
      this.step(s, h, t0 + t, 0, 0, bodies);
      t += h; steps++;
      const tt = t0 + t;
      // impact test
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        bodyStateInto(b, tt, TMP);
        const dx = s.x - TMP.x, dy = s.y - TMP.y;
        const rr = b.radius + sr * 0.4;
        if (dx * dx + dy * dy <= rr * rr) {
          impact = { body: b, x: s.x, y: s.y, t, speed: len(s.vx - TMP.vx, s.vy - TMP.vy), bx: TMP.x, by: TMP.y };
          break;
        }
      }
      // reference-body relative tracking (swept angle, peri/apo)
      if (refBody) {
        bodyStateInto(refBody, tt, TMP);
        const dx = s.x - TMP.x, dy = s.y - TMP.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < periD) { periD = d; peri = { x: s.x, y: s.y, t, alt: d - refBody.radius, bx: TMP.x, by: TMP.y }; }
        if (d > apoD) { apoD = d; apo = { x: s.x, y: s.y, t, alt: d - refBody.radius, bx: TMP.x, by: TMP.y }; }
        const ang = Math.atan2(dy, dx);
        swept += wrapAngle(ang - prevAng); prevAng = ang;
        if (Math.abs(swept) > TAU * 1.06 && t > 0.5) { closed = true; }
      }
      // closest approach to a (moving) target
      if (target) {
        bodyStateInto(target, tt, TMP);
        const dd = len(s.x - TMP.x, s.y - TMP.y) - target.radius;
        if (dd < closestD) { closestD = dd; closest = { x: s.x, y: s.y, t, tx: TMP.x, ty: TMP.y, gap: dd }; }
      }
      if (t - lastSampleT > 0.12 || impact) { pts.push({ x: s.x, y: s.y, t }); lastSampleT = t; }
      if (impact) break;
      if (closed) break;
    }
    if (!closed) apo = null; // only a meaningful apoapsis on a closed orbit
    return { pts, impact, closest, peri, apo, endT: t, closed, refBody };
  },
};

/* ================================ 5. SHIP =============================== */
// Flight control: the ship is a point mass flown by RCS (rotation) + a main
// engine (thrust along heading). Every aid works through real physics.

function makeShip() {
  return {
    x: 0, y: 0, vx: 0, vy: 0,
    angle: -Math.PI / 2, angVel: 0,
    enginePower: 0,
    fuel: CFG.FUEL_MAX, hull: CFG.HULL_MAX,
    landed: null, landAngle: 0,
    stabilizer: true,
    pointMode: null,       // null | 'pro' | 'retro'
    lastTurn: -99,
    alive: true,
    rcsFx: 0,              // visual: which side RCS fired last (-1,0,1)
    rcsAmt: 0,
    thax: 0, thay: 0,      // current thrust acceleration (world)
  };
}

const Ship = {
  stats: null,  // filled from upgrades each frame

  // Per-substep control + rotation + engine. Sets ship.thax/thay thrust accel.
  control(sh, h, t, bodies, ref, input) {
    const st = this.stats;
    // ---- Rotation ----
    const turning = input.left || input.right;
    if (turning) {
      const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      sh.angVel += dir * st.rcsAcc * h;
      sh.angVel = clamp(sh.angVel, -st.rcsMaxSpin, st.rcsMaxSpin);
      sh.lastTurn = t;
      sh.rcsFx = dir; sh.rcsAmt = 1;
      sh.pointMode = null;
    } else if ((input.pro || input.retro) && ref) {
      // Point prograde/retrograde relative to the reference body's frame.
      sh.pointMode = input.pro ? 'pro' : 'retro';
      bodyStateInto(ref, t, TMP);
      let rvx = sh.vx - TMP.vx, rvy = sh.vy - TMP.vy;
      if (len(rvx, rvy) < 0.5) { rvx = Math.cos(sh.angle); rvy = Math.sin(sh.angle); }
      let desired = Math.atan2(rvy, rvx);
      if (sh.pointMode === 'retro') desired += Math.PI;
      this.pointTo(sh, desired, h, st);
    } else if (sh.stabilizer && (t - sh.lastTurn) > CFG.STAB_DELAY) {
      // Stabilizer: null the rotation (no chosen direction).
      const maxStep = st.rcsAcc * h;
      if (Math.abs(sh.angVel) <= maxStep) { sh.angVel = 0; }
      else { sh.angVel -= Math.sign(sh.angVel) * maxStep; sh.rcsFx = -Math.sign(sh.angVel); sh.rcsAmt = 0.6; }
    }
    sh.angle = wrapAngle(sh.angle + sh.angVel * h);
    sh.rcsAmt *= Math.exp(-h * 9);

    // ---- Main engine ----
    const wantThrust = input.thrust && sh.fuel > 0;
    sh.enginePower = expApproach(sh.enginePower, wantThrust ? 1 : 0, CFG.THRUST_RAMP, h);
    if (sh.enginePower < 0.02 && !wantThrust) sh.enginePower = 0;
    const acc = sh.enginePower * st.thrust;
    sh.thax = Math.cos(sh.angle) * acc;
    sh.thay = Math.sin(sh.angle) * acc;
    if (sh.enginePower > 0.01 && sh.fuel > 0) {
      sh.fuel -= sh.enginePower * st.fuelBurn * h;
      if (sh.fuel < 0) sh.fuel = 0;
    }
  },

  // PD controller that turns the ship toward a heading using the RCS.
  pointTo(sh, desired, h, st) {
    const err = angDiff(sh.angle, desired);
    // target angular velocity proportional to error, capped; then accel toward it
    const want = clamp(err * 4.5, -st.rcsMaxSpin, st.rcsMaxSpin);
    const dv = want - sh.angVel;
    const maxStep = st.rcsAcc * h;
    sh.angVel += clamp(dv, -maxStep, maxStep);
    sh.rcsFx = Math.sign(dv) || 0; sh.rcsAmt = Math.min(1, Math.abs(dv) / (maxStep + 1e-6));
  },
};

/* =============================== 7. CAMERA ============================== */
const Camera = {
  cx: 0, cy: 0, zoom: 1,
  targetZoom: 1, userZoom: null, userZoomT: -99,
  shake: 0, shx: 0, shy: 0,
  vw: 800, vh: 600,

  w2sx(wx) { return (wx - this.cx) * this.zoom + this.vw / 2 + this.shx; },
  w2sy(wy) { return (wy - this.cy) * this.zoom + this.vh / 2 + this.shy; },
  s2wx(sx) { return (sx - this.vw / 2 - this.shx) / this.zoom + this.cx; },
  s2wy(sy) { return (sy - this.vh / 2 - this.shy) / this.zoom + this.cy; },

  update(dt, G) {
    const sh = G.ship;
    // ---- Target follow point: ship, nudged toward target / velocity lead ----
    let fx = sh.x, fy = sh.y;
    this.cx = expApproach(this.cx, fx, 10, dt);
    this.cy = expApproach(this.cy, fy, 10, dt);

    // ---- Zoom ----
    let tz;
    if (G.input.sysView) {
      tz = this.systemZoom(G);
    } else if (this.userZoom != null) {
      tz = this.userZoom;
    } else {
      tz = this.autoZoom(G);
    }
    tz = clamp(tz, CFG.ZOOM_MIN, CFG.ZOOM_MAX);
    this.zoom = Math.exp(expApproach(Math.log(this.zoom), Math.log(tz), 7, dt));

    // ---- Shake ----
    if (this.shake > 0.001) {
      this.shake *= Math.exp(-dt * 6);
      this.shx = (Math.random() - 0.5) * this.shake;
      this.shy = (Math.random() - 0.5) * this.shake;
    } else { this.shx = this.shy = 0; }
  },

  autoZoom(G) {
    const sh = G.ship;
    // Frame the ship and either the current target or the nearest body,
    // and zoom in when close to a surface (landing/impact imminent).
    const near = G.nearest;
    let focusX = sh.x, focusY = sh.y, needPx = 150;
    // nearest body surface awareness
    if (near.body) {
      bodyStateInto(near.body, G.time, TMP);
      const gap = near.gap;
      if (gap < near.body.radius * 1.3 || G.impactSoon) {
        // close view: show ship + nearby surface tightly
        const want = clamp(1 / Math.max(0.5, (gap + near.body.radius * 0.5) / (this.vh * 0.42)), CFG.ZOOM_MIN, CFG.ZOOM_MAX);
        return want;
      }
    }
    // frame target if present & not too far
    const tgt = G.targetBody;
    let d = 0;
    if (tgt) { bodyStateInto(tgt, G.time, TMP); d = len(sh.x - TMP.x, sh.y - TMP.y); }
    // choose zoom so ship + a reference distance fits
    const refD = tgt ? Math.min(d, 20000) : (near.body ? near.gap + near.body.radius * 1.4 : 4000);
    const fit = Math.min(this.vw, this.vh) * 0.42 / Math.max(300, refD);
    return clamp(fit, CFG.ZOOM_MIN, CFG.ZOOM_MAX);
  },

  systemZoom(G) {
    // Fit the whole current star system.
    const sys = G.currentSystem;
    if (!sys || !sys.star) return 0.02;
    let maxR = 1000;
    for (const b of sys.bodies) {
      if (b.parent === sys.star) maxR = Math.max(maxR, b.orbit + b.radius);
    }
    return Math.min(this.vw, this.vh) * 0.46 / (maxR * 1.08);
  },

  setUserZoom(z) { this.userZoom = clamp(z, CFG.ZOOM_MIN, CFG.ZOOM_MAX); this.userZoomT = performance.now(); },
  clearUserZoom() { this.userZoom = null; },
  addShake(a) { this.shake = Math.max(this.shake, a); },
};

/* =============================== 8. INPUT =============================== */
const Input = {
  keys: {},
  init(G) {
    addEventListener('keydown', (e) => this.onKey(e, true, G), { passive: false });
    addEventListener('keyup', (e) => this.onKey(e, false, G), { passive: false });
    addEventListener('wheel', (e) => {
      e.preventDefault();
      const f = Math.exp(-e.deltaY * 0.0012);
      Camera.setUserZoom((Camera.userZoom ?? Camera.zoom) * f);
    }, { passive: false });
    addEventListener('blur', () => { this.keys = {}; this.syncHold(G); });
  },
  onKey(e, down, G) {
    const c = e.code;
    const handled = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'KeyS', 'KeyW',
      'Minus', 'Equal', 'Tab', 'KeyT', 'KeyV', 'Enter', 'Escape', 'NumpadSubtract', 'NumpadAdd'].includes(c);
    if (handled) e.preventDefault();
    if (e.repeat) return;
    this.keys[c] = down;
    this.syncHold(G);
    if (down) this.onPress(c, G);
  },
  syncHold(G) {
    const k = this.keys, i = G.input;
    i.left = !!k.ArrowLeft; i.right = !!k.ArrowRight;
    i.pro = !!k.ArrowUp; i.retro = !!k.ArrowDown;
    i.thrust = !!k.Space;
    i.warp = !!k.KeyW;
    i.sysView = !!k.KeyV;
    i.zoomOut = !!(k.Minus || k.NumpadSubtract); i.zoomIn = !!(k.Equal || k.NumpadAdd);
  },
  onPress(c, G) {
    if (G.state !== 'fly') { // menus handle their own keys except Escape
      if (c === 'Escape') UI.escape(G);
      if (c === 'KeyT' && G.state === 'map') UI.close(G);
      return;
    }
    switch (c) {
      case 'KeyS': G.toggleStabilizer(); break;
      case 'Tab': G.nextTarget(); break;
      case 'KeyT': UI.openMap(G); break;
      case 'Enter': G.tryOpenStation(); break;
      case 'Escape': UI.openPause(G); break;
    }
  },
};

/* =============================== 10. RENDER ============================= */
const Render = {
  canvas: null, ctx: null, dpr: 1, stars: [],
  init() {
    this.canvas = document.getElementById('view');
    this.ctx = this.canvas.getContext('2d');
    addEventListener('resize', () => this.resize());
    this.resize();
  },
  resize() {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    this.dpr = dpr;
    const w = window.innerWidth, h = window.innerHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    Camera.vw = w; Camera.vh = h;
    this.genStars();
    if (typeof Touch !== 'undefined' && Touch.root) Touch.layout();
  },
  genStars() {
    const n = Math.round(Camera.vw * Camera.vh / 5200);
    this.stars = [];
    const r = RNG(12345);
    for (let i = 0; i < n; i++) {
      const depth = r.range(0.015, 0.22);
      this.stars.push({
        bx: r.range(0, Camera.vw), by: r.range(0, Camera.vh),
        depth, size: r.range(0.5, 1.6) * (depth > 0.15 ? 1.4 : 1),
        tw: r.range(0, TAU), hue: r.pick(['#cfe3ff', '#ffffff', '#ffe6cf', '#d8d0ff']),
      });
    }
  },

  frame(G) {
    const ctx = this.ctx, vw = Camera.vw, vh = Camera.vh;
    ctx.clearRect(0, 0, vw, vh);
    ctx.fillStyle = '#05070d'; ctx.fillRect(0, 0, vw, vh);
    this.drawStars(G);
    // orbits (faint) then bodies
    this.drawOrbits(G);
    for (const b of G.bodies) this.drawBody(ctx, b, G);
    this.drawAnomalies(G);
    Guide.draw(ctx, G);           // in-world guidance (paths, markers)
    this.drawShipWorld(ctx, G);
    Fx.draw(ctx);
    this.drawInset(ctx, G);
    Guide.drawScreen(ctx, G);     // screen-space markers (target edge arrow, etc.)
    this.drawVignette(G);
    HUD.update(G);
  },

  // edge vignette for hazards / critical hull — a calm, readable warning
  drawVignette(G) {
    const ctx = this.ctx, vw = Camera.vw, vh = Camera.vh, sh = G.ship;
    let color = null, strength = 0;
    if (G.hazard && G.hazard.active) { color = '255,70,70'; strength = clamp(0.25 + (G.hazard.level - 1) * 0.3, 0.2, 0.6) * (0.6 + 0.4 * Math.sin(G.now * 0.012)); }
    else if (sh.alive && Ship.stats && sh.hull / Ship.stats.hullMax < 0.22) { color = '255,70,70'; strength = 0.18 * (0.6 + 0.4 * Math.sin(G.now * 0.006)); }
    if (!color) return;
    const g = ctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.35, vw / 2, vh / 2, Math.max(vw, vh) * 0.62);
    g.addColorStop(0, `rgba(${color},0)`); g.addColorStop(1, `rgba(${color},${strength})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, vw, vh);
  },

  drawStars(G) {
    const ctx = this.ctx, vw = Camera.vw, vh = Camera.vh;
    const tms = G.now * 0.001;
    for (const s of this.stars) {
      let x = (s.bx - Camera.cx * s.depth) % vw; if (x < 0) x += vw;
      let y = (s.by - Camera.cy * s.depth) % vh; if (y < 0) y += vh;
      const tw = 0.6 + 0.4 * Math.sin(tms * 1.5 + s.tw);
      ctx.globalAlpha = (0.3 + s.depth * 2.2) * tw;
      ctx.fillStyle = s.hue;
      ctx.fillRect(x, y, s.size, s.size);
    }
    ctx.globalAlpha = 1;
  },

  // discoverable anomaly markers; the scanner upgrade reveals them farther out
  drawAnomalies(G) {
    const ctx = this.ctx;
    if (!G.anoms) return;
    const disc = 1900 + (Ship.stats ? Ship.stats.scan * 2600 : 0);
    for (const an of G.anoms) {
      if (G.collected.has(an.id)) continue;
      bodyStateInto(an, G.time, TMP);
      const d = len(G.ship.x - TMP.x, G.ship.y - TMP.y);
      if (d > disc) continue;
      const sx = Camera.w2sx(TMP.x), sy = Camera.w2sy(TMP.y);
      if (sx < -30 || sx > Camera.vw + 30 || sy < -30 || sy > Camera.vh + 30) continue;
      const pulse = 0.55 + 0.45 * Math.sin(G.now * 0.006 + an.phase);
      ctx.save();
      ctx.globalAlpha = pulse; ctx.strokeStyle = an.color; ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; const px = sx + Math.cos(a) * 7, py = sy + Math.sin(a) * 7; k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
      ctx.closePath(); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = an.color; ctx.font = '11px ui-monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(an.icon + ' ' + an.name, sx, sy - 10);
      ctx.fillStyle = 'rgba(180,200,220,0.65)'; ctx.font = '9px ui-monospace'; ctx.textBaseline = 'top';
      ctx.fillText(fmtDist(d), sx, sy + 14);
      ctx.restore();
    }
  },

  drawOrbits(G) {
    const ctx = this.ctx;
    if (Camera.zoom < 0.004) return;
    ctx.save();
    ctx.lineWidth = 1;
    for (const b of G.bodies) {
      if (!b.parent) continue;
      bodyStateInto(b.parent, G.time, TMP);
      const cx = Camera.w2sx(TMP.x), cy = Camera.w2sy(TMP.y);
      const rr = b.orbit * Camera.zoom;
      if (rr < 14 || rr > (Camera.vw + Camera.vh) * 2) continue;
      ctx.strokeStyle = b.kind === 'moon' ? 'rgba(120,160,200,0.08)' : 'rgba(120,170,220,0.11)';
      ctx.beginPath(); ctx.arc(cx, cy, rr, 0, TAU); ctx.stroke();
    }
    ctx.restore();
  },

  drawBody(ctx, b, G) {
    bodyStateInto(b, G.time, TMP);
    const sx = Camera.w2sx(TMP.x), sy = Camera.w2sy(TMP.y);
    let R = b.radius * Camera.zoom;
    const margin = R + 80;
    if (sx < -margin || sx > Camera.vw + margin || sy < -margin || sy > Camera.vh + margin) {
      // still draw tiny far dot? skip if fully off
      if (sx < -margin * 3 || sx > Camera.vw + margin * 3 || sy < -margin * 3 || sy > Camera.vh + margin * 3) return;
    }
    if (b.kind === 'star') { this.drawStar(ctx, b, sx, sy, R, G); return; }

    // light direction from the system star
    let lx = -0.5, ly = -0.5;
    if (b.star) { bodyStateInto(b.star, G.time, this._s || (this._s = {})); const s = this._s; const dx = s.x - TMP.x, dy = s.y - TMP.y; const l = len(dx, dy) || 1; lx = dx / l; ly = dy / l; }

    if (R < 2.2) {
      ctx.globalAlpha = 0.9; ctx.fillStyle = b.color;
      ctx.beginPath(); ctx.arc(sx, sy, Math.max(1.2, R), 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
      this.bodyLabel(ctx, b, sx, sy, Math.max(2, R), G);
      return;
    }
    // rings behind
    if (b.ring) this.drawRing(ctx, b, sx, sy, R, lx, ly, true);
    // atmosphere halo
    if (b.atmo > 0.05) {
      const g = ctx.createRadialGradient(sx, sy, R * 0.9, sx, sy, R * (1 + 0.28 * b.atmo));
      g.addColorStop(0, hexA(b.color, 0.22 * b.atmo));
      g.addColorStop(1, hexA(b.color, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, R * (1 + 0.3 * b.atmo), 0, TAU); ctx.fill();
    }
    // disk with light shading
    const gx = sx - lx * R * 0.5, gy = sy - ly * R * 0.5;
    const grad = ctx.createRadialGradient(gx, gy, R * 0.1, sx, sy, R * 1.05);
    grad.addColorStop(0, lighten(b.color, 0.25));
    grad.addColorStop(0.62, b.color);
    grad.addColorStop(1, b.color2 || darken(b.color, 0.4));
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(sx, sy, R, 0, TAU); ctx.fill();
    // surface detail
    this.bodyDetail(ctx, b, sx, sy, R);
    // terminator shadow (night side)
    const sg = ctx.createRadialGradient(sx + lx * R * 1.1, sy + ly * R * 1.1, R * 0.2, sx + lx * R * 0.3, sy + ly * R * 0.3, R * 1.9);
    sg.addColorStop(0, 'rgba(2,4,8,0)'); sg.addColorStop(0.5, 'rgba(2,4,8,0.0)'); sg.addColorStop(1, 'rgba(2,4,8,0.82)');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, R, 0, TAU); ctx.fill();
    // rim light
    ctx.strokeStyle = hexA(lighten(b.color, 0.4), 0.5); ctx.lineWidth = Math.max(0.6, R * 0.02);
    ctx.beginPath(); ctx.arc(sx, sy, R - ctx.lineWidth, 0, TAU); ctx.stroke();
    if (b.ring) this.drawRing(ctx, b, sx, sy, R, lx, ly, false);

    // station marker
    if (b.services && (b.services.fuel || b.services.shop) && R > 3) {
      ctx.fillStyle = 'rgba(120,230,200,0.9)';
      const mx = sx + Math.cos(-0.6) * (R + 7), my = sy + Math.sin(-0.6) * (R + 7);
      ctx.save(); ctx.translate(sx, sy - R - 7);
      ctx.fillStyle = b.services.shop ? '#ffcf5c' : '#7fe0c8';
      ctx.font = '10px ui-monospace'; ctx.textAlign = 'center';
      ctx.fillText(b.services.home ? '\u2302' : (b.services.shop ? '\u25C8' : '\u25A3'), 0, 0);
      ctx.restore();
    }
    this.bodyLabel(ctx, b, sx, sy, R, G);
  },

  bodyDetail(ctx, b, sx, sy, R) {
    ctx.save();
    ctx.beginPath(); ctx.arc(sx, sy, R, 0, TAU); ctx.clip();
    const rr = RNG(hash32(b.id.length, Math.floor(b.radius * 7), (b.name.charCodeAt(0) || 65)));
    if (b.isGiant || b.type === 'gas') {
      // horizontal bands
      for (let i = 0; i < 6; i++) {
        const yy = sy - R + (i + rr.range(0, 1)) * R * 2 / 6;
        ctx.strokeStyle = hexA(i % 2 ? b.color2 : lighten(b.color, 0.1), 0.35);
        ctx.lineWidth = R * rr.range(0.08, 0.2);
        ctx.beginPath(); ctx.moveTo(sx - R, yy); ctx.lineTo(sx + R, yy); ctx.stroke();
      }
    } else {
      // craters / continents
      const n = Math.round(clamp(R * 0.5, 3, 10));
      for (let i = 0; i < n; i++) {
        const a = rr.range(0, TAU), rad = rr.range(0.2, 0.86) * R;
        const px = sx + Math.cos(a) * rad, py = sy + Math.sin(a) * rad;
        const cr = rr.range(0.08, 0.26) * R;
        ctx.fillStyle = hexA(rr.chance(0.5) ? darken(b.color, 0.25) : lighten(b.color, 0.16), 0.5);
        ctx.beginPath(); ctx.arc(px, py, cr, 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
  },

  drawRing(ctx, b, sx, sy, R, lx, ly, back) {
    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(1, 0.34);
    for (let i = 0; i < 3; i++) {
      const rr = R * (1.5 + i * 0.28);
      ctx.strokeStyle = hexA(i % 2 ? '#d8c69a' : '#b49a68', back ? 0.35 : 0.6);
      ctx.lineWidth = R * 0.16;
      ctx.beginPath();
      if (back) ctx.arc(0, 0, rr, Math.PI, TAU);
      else ctx.arc(0, 0, rr, 0, Math.PI);
      ctx.stroke();
    }
    ctx.restore();
  },

  drawStar(ctx, b, sx, sy, R, G) {
    const pulse = 1 + 0.03 * Math.sin(G.now * 0.0017 + b.x0);
    R *= pulse;
    const halo = ctx.createRadialGradient(sx, sy, R * 0.4, sx, sy, R * 4.5);
    halo.addColorStop(0, hexA(b.glow, 0.5)); halo.addColorStop(0.2, hexA(b.glow, 0.22));
    halo.addColorStop(1, hexA(b.glow, 0));
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(sx, sy, R * 4.5, 0, TAU); ctx.fill();
    const core = ctx.createRadialGradient(sx, sy, R * 0.2, sx, sy, R);
    core.addColorStop(0, '#ffffff'); core.addColorStop(0.5, b.color); core.addColorStop(1, b.glow);
    ctx.fillStyle = core; ctx.beginPath(); ctx.arc(sx, sy, R, 0, TAU); ctx.fill();
    if (R > 6) this.bodyLabel(ctx, b, sx, sy, R, G);
  },

  bodyLabel(ctx, b, sx, sy, R, G) {
    if (Camera.zoom < 0.006 && b.kind !== 'star') return;
    const isTarget = (G.targetBody === b);
    if (!isTarget && R < 7 && b.kind !== 'star') return;
    ctx.font = (isTarget ? 'bold ' : '') + '11px ui-monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillStyle = isTarget ? '#5cd6ff' : 'rgba(150,185,215,0.6)';
    ctx.fillText(b.name, sx, sy + R + 4);
  },

  // ---------- Ship (shared by world view and inset) ----------
  drawShip(ctx, cx, cy, scale, sh, G, detail) {
    const L = CFG.SHIP_LEN * scale;
    const a = sh.angle, ca = Math.cos(a), sa = Math.sin(a);
    const T = (lx, ly) => [cx + lx * ca - ly * sa, cy + lx * sa + ly * ca];
    // main engine flame
    if (sh.enginePower > 0.02) {
      const pw = sh.enginePower;
      const flick = 0.78 + 0.22 * Math.sin(G.now * 0.05) + (Math.random() - 0.5) * 0.12;
      const fl = L * (0.6 + 1.5 * pw) * flick;
      const [bx, by] = T(-L * 0.52, 0);
      const [tx, ty] = T(-L * 0.52 - fl / scale, 0);
      const fw = L * 0.17 * (0.6 + pw * 0.7);
      const [p1x, p1y] = T(-L * 0.52, -fw / scale);
      const [p2x, p2y] = T(-L * 0.52, fw / scale);
      const g = ctx.createLinearGradient(bx, by, tx, ty);
      g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.35, 'rgba(120,200,255,0.9)');
      g.addColorStop(1, 'rgba(60,120,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(p1x, p1y); ctx.lineTo(tx, ty); ctx.lineTo(p2x, p2y); ctx.closePath(); ctx.fill();
    }
    // RCS puffs
    if (sh.rcsAmt > 0.05) {
      const amt = sh.rcsAmt, dir = sh.rcsFx;
      this.rcsPuff(ctx, T, L, scale, 0.4, -dir, amt);   // nose
      this.rcsPuff(ctx, T, L, scale, -0.4, dir, amt);   // tail
    }
    // hull
    ctx.lineJoin = 'round';
    const bodyPts = [T(L * 0.6, 0), T(L * 0.12, -L * 0.26), T(-L * 0.42, -L * 0.24),
      T(-L * 0.52, 0), T(-L * 0.42, L * 0.24), T(L * 0.12, L * 0.26)];
    ctx.beginPath(); ctx.moveTo(bodyPts[0][0], bodyPts[0][1]);
    for (let i = 1; i < bodyPts.length; i++) ctx.lineTo(bodyPts[i][0], bodyPts[i][1]);
    ctx.closePath();
    const hg = ctx.createLinearGradient(...T(0, -L * 0.3), ...T(0, L * 0.3));
    hg.addColorStop(0, '#e8f2fb'); hg.addColorStop(0.5, '#aebfcf'); hg.addColorStop(1, '#6b7b8c');
    ctx.fillStyle = hg; ctx.fill();
    ctx.strokeStyle = '#2b3744'; ctx.lineWidth = Math.max(0.6, L * 0.03); ctx.stroke();
    // cockpit
    const [ccx, ccy] = T(L * 0.22, 0);
    ctx.fillStyle = '#5cd6ff'; ctx.beginPath(); ctx.arc(ccx, ccy, L * 0.11, 0, TAU); ctx.fill();
    // fins
    ctx.fillStyle = '#8a3b3b';
    this.tri(ctx, T(-L * 0.42, -L * 0.24), T(-L * 0.56, -L * 0.42), T(-L * 0.3, -L * 0.24));
    this.tri(ctx, T(-L * 0.42, L * 0.24), T(-L * 0.56, L * 0.42), T(-L * 0.3, L * 0.24));
    // landing legs when near/landed
    if (sh.landed || (G.nearest.body && G.nearest.gap < 60 && len(sh.vx, sh.vy) < 40)) {
      ctx.strokeStyle = '#9fb0c0'; ctx.lineWidth = Math.max(0.8, L * 0.035);
      ctx.beginPath(); const l1 = T(-L * 0.38, -L * 0.2), l1b = T(-L * 0.5, -L * 0.42);
      ctx.moveTo(l1[0], l1[1]); ctx.lineTo(l1b[0], l1b[1]);
      const l2 = T(-L * 0.38, L * 0.2), l2b = T(-L * 0.5, L * 0.42);
      ctx.moveTo(l2[0], l2[1]); ctx.lineTo(l2b[0], l2b[1]); ctx.stroke();
    }
  },
  rcsPuff(ctx, T, L, scale, along, side, amt) {
    const [ox, oy] = T(along * L, side >= 0 ? L * 0.22 : -L * 0.22);
    ctx.fillStyle = 'rgba(200,235,255,' + (0.5 * amt) + ')';
    ctx.beginPath(); ctx.arc(ox, oy, L * 0.1 * (0.5 + amt), 0, TAU); ctx.fill();
  },
  tri(ctx, a, b, c) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.closePath(); ctx.fill(); },

  drawShipWorld(ctx, G) {
    const sh = G.ship;
    if (!sh.alive) return;
    const sx = Camera.w2sx(sh.x), sy = Camera.w2sy(sh.y);
    const scale = Camera.zoom;
    if (CFG.SHIP_LEN * scale < 3) {
      // too small — draw a marker; inset shows detail
      ctx.fillStyle = '#eaf4ff'; ctx.beginPath(); ctx.arc(sx, sy, 2.5, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(140,210,255,0.7)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(sx, sy, 6, 0, TAU); ctx.stroke();
      // heading tick
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + Math.cos(sh.angle) * 10, sy + Math.sin(sh.angle) * 10); ctx.stroke();
      return;
    }
    this.drawShip(ctx, sx, sy, scale, sh, G, true);
  },

  // close-view inset when the ship is too small to read in the main view
  drawInset(ctx, G) {
    const sh = G.ship;
    if (!sh.alive) return;
    if (CFG.SHIP_LEN * Camera.zoom >= 26) return; // big enough already
    const vw = Camera.vw, vh = Camera.vh;
    const size = Math.min(150, Math.max(110, Math.min(vw, vh) * 0.22));
    const pad = 10;
    // sit just below the top-right readout panel (its real bottom edge, which
    // differs between desktop top:10 and the mobile top:60 cluster).
    const trBottom = HUD.topRightBottom || (pad + (HUD.topRightH || 0));
    const ix = vw - size - pad, iy = trBottom + 6;
    ctx.save();
    ctx.beginPath(); roundRect(ctx, ix, iy, size, size, 8); ctx.clip();
    ctx.fillStyle = 'rgba(6,11,20,0.82)'; ctx.fillRect(ix, iy, size, size);
    // starfield hint
    ctx.fillStyle = 'rgba(120,150,190,0.25)';
    for (let i = 0; i < 12; i++) ctx.fillRect(ix + (i * 53 % size), iy + (i * 29 % size), 1, 1);
    const ccx = ix + size / 2, ccy = iy + size / 2;
    const insScale = (size * 0.3) / CFG.SHIP_LEN;
    // nearby surface
    const nb = G.nearest.body;
    if (nb && G.nearest.gap < nb.radius * 2 + 400) {
      bodyStateInto(nb, G.time, TMP);
      const dx = TMP.x - sh.x, dy = TMP.y - sh.y;
      const bsx = ccx + dx * insScale, bsy = ccy + dy * insScale;
      const br = nb.radius * insScale;
      ctx.fillStyle = hexA(nb.color || '#888', 0.85);
      ctx.beginPath(); ctx.arc(bsx, bsy, br, 0, TAU); ctx.fill();
    }
    // velocity vector
    const vmag = len(sh.vx, sh.vy);
    if (vmag > 0.5) {
      const vl = clamp(vmag * 0.6, 12, size * 0.4);
      ctx.strokeStyle = '#ffcf5c'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(ccx, ccy); ctx.lineTo(ccx + sh.vx / vmag * vl, ccy + sh.vy / vmag * vl); ctx.stroke();
    }
    this.drawShip(ctx, ccx, ccy, insScale, sh, G, true);
    ctx.restore();
    ctx.strokeStyle = 'rgba(96,170,220,0.4)'; ctx.lineWidth = 1;
    ctx.beginPath(); roundRect(ctx, ix, iy, size, size, 8); ctx.stroke();
    ctx.fillStyle = 'rgba(150,185,215,0.6)'; ctx.font = '9px ui-monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('CLOSE VIEW', ix + 6, iy + 5);
    G.insetRect = { x: ix, y: iy, w: size, h: size };
  },
};

// color helpers
function hexA(hex, a) {
  if (hex[0] !== '#') return hex;
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return `rgba(${r},${g},${b},${a})`;
}
function lighten(hex, t) { return mix(hex, '#ffffff', t); }
function darken(hex, t) { return mix(hex, '#000000', t); }
function mix(h1, h2, t) {
  const a = parseInt(h1.slice(1), 16), b = parseInt(h2.slice(1), 16);
  const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, t));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, t));
  const bl = Math.round(lerp(a & 255, b & 255, t));
  return `rgb(${r},${g},${bl})`;
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

/* ===================== 11. GAME — state & main loop ==================== */
const Game = {
  state: 'fly',  // 'fly' | 'map' | 'pause' | 'station' | 'dead' | 'title'
  ship: null,
  time: 0, now: 0, warp: 1, warpTarget: 1,
  input: { left: 0, right: 0, pro: 0, retro: 0, thrust: 0, warp: 0, sysView: 0, zoomOut: 0, zoomIn: 0 },
  bodies: [], _gatherBuf: [],
  nearest: { body: null, gap: Infinity }, dominant: { body: null, acc: 0 },
  targetBody: null, currentSystem: null,
  money: 0, score: 0, best: 0,
  pred: null, impactSoon: false,
  msgs: [], alert: null,
  paused: false,

  init() {
    this.best = +(localStorage.getItem('escapev_best') || 0);
    Render.init();
    Input.init(this);
    Touch.init(this);
    Audio.init();
    UI.init(this);
    const params = new URLSearchParams(location.search);
    if (params.has('seed')) this.forcedSeed = (+params.get('seed')) >>> 0;
    this.newRun();          // build a live world to sit behind the title
    if (params.has('play')) { this.state = 'fly'; UI.close(this); }
    else UI.openTitle(this);
    let last = performance.now();
    const loop = (now) => {
      this.now = now;
      let dt = (now - last) / 1000; last = now;
      if (dt > 0.05) dt = 0.05;       // clamp (tab-away / slow frames)
      if (!isFinite(dt) || dt < 0) dt = 0;
      const t0 = performance.now();
      try { this.frame(dt); } catch (e) { showErr(e); }
      this.workMs = lerp(this.workMs || 0, performance.now() - t0, 0.12);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  },

  frame(dt) {
    if (this.state === 'fly') this.update(dt);
    else { // menus: keep camera gently alive, no sim
      this.gather();
      this.computeNearest();
      Camera.update(dt, this);
    }
    Fx.update(dt);
    Render.frame(this);
  },

  gather() {
    this.bodies = Universe.gather(this.ship.x, this.ship.y, this._gatherBuf);
    this.anoms = Universe.gatherAnoms(this.ship.x, this.ship.y, this._anomBuf || (this._anomBuf = []));
    const si = Math.round(this.ship.x / CFG.SECTOR), sj = Math.round(this.ship.y / CFG.SECTOR);
    const sec = Universe.sector(si, sj);
    this.currentSystem = sec.empty ? this.nearestSystem() : sec;
  },
  nearestSystem() {
    // nearest non-empty sector system (for system view when in deep space)
    let best = this.currentSystem, bd = Infinity;
    const si = Math.round(this.ship.x / CFG.SECTOR), sj = Math.round(this.ship.y / CFG.SECTOR);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const s = Universe.sector(si + a, sj + b);
      if (s.empty) continue;
      const d = len((si + a) * CFG.SECTOR - this.ship.x, (sj + b) * CFG.SECTOR - this.ship.y);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  },

  computeNearest() {
    const sh = this.ship;
    const d = Universe.dominant(sh.x, sh.y, this.time, this.bodies);
    this.dominant = { body: d.body, acc: d.acc };
    this.nearest = { body: d.nearest, gap: d.nearestGap };
  },

  update(dt) {
    const sh = this.ship;
    if (!sh.alive) return;
    this.gather();
    this.computeNearest();
    const ref = this.dominant.body;

    // ---- time warp target (with safety cap near bodies) ----
    let wt = this.input.warp ? CFG.WARP_MAX : 1;
    const nb = this.nearest.body;
    if (nb && !sh.landed) {
      const g = this.nearest.gap;
      if (g < nb.radius * 0.8) wt = 1;
      else if (g < nb.radius * 3) wt = Math.min(wt, 4);
      else if (g < nb.radius * 9) wt = Math.min(wt, 14);
    }
    if (this.impactSoon) wt = 1;
    this.warp = clamp(expApproach(this.warp, wt, 5, dt), 1, CFG.WARP_MAX);
    if (this.warp < 1.02) this.warp = 1;

    // ---- fixed-ish substep integration (framerate independent) ----
    let budget = dt * this.warp;
    let steps = 0;
    while (budget > 1e-6 && steps < CFG.LIVE_MAX_STEPS && sh.alive) {
      let h = sh.landed ? Math.min(budget, CFG.DT_LIVE * 4)
        : Math.min(budget, Physics.chooseDt(sh.x, sh.y, sh.vx, sh.vy, this.bodies, this.time, CFG.DT_LIVE));
      Ship.control(sh, h, this.time, this.bodies, ref, this.input);
      if (sh.landed) this.updateLanded(sh, this.time);
      else {
        Physics.step(sh, h, this.time, sh.thax, sh.thay, this.bodies);
        this.checkContact(sh, this.time + h);
      }
      this.time += h; budget -= h; steps++;
    }

    // ---- post-step state ----
    this.computeNearest();
    // reference frame changed? let the player see it (secondary guidance)
    const nref = this.dominant.body;
    if (nref !== this._lastRef) {
      if (nref && this._lastRef && !sh.landed) this.flash('Reference \u2192 ' + nref.name, '#b89cff');
      this._lastRef = nref;
    }
    // Prediction is for display and barely changes frame-to-frame, so recompute
    // it at ~30 Hz (keeps high refresh rates cheap); the live sim steps every frame.
    if (sh.landed) this.predict();
    else if (!this._predT || this.now - this._predT > 33) { this.predict(); this._predT = this.now; }
    Mission.check(this);
    this.checkAnomalies();
    this.applyHazards(dt);
    // fuel-out is survivable: nudge the player toward recovery options
    if (sh.fuel < 1 && !sh.landed && !this._fuelOutMsg) {
      this.msg('HAVEN CONTROL', 'Out of fuel? Open the menu [' + (Touch.on ? '\u2630' : 'Esc') + '] to call a fuel tender \u2014 or sell gear for credits.', 9000);
      this._fuelOutMsg = true;
    }
    if (sh.fuel > 6) this._fuelOutMsg = false;
    Audio.updateEngine(sh);
    Camera.update(dt, this);
    this.updateZoomKeys(dt);
    this.updateMessages(dt);
  },

  updateZoomKeys(dt) {
    if (this.input.zoomOut) Camera.setUserZoom((Camera.userZoom ?? Camera.zoom) * Math.exp(-CFG.ZOOM_KEY_RATE * dt));
    if (this.input.zoomIn) Camera.setUserZoom((Camera.userZoom ?? Camera.zoom) * Math.exp(CFG.ZOOM_KEY_RATE * dt));
    // Return to auto-zoom a few seconds after the last manual zoom.
    if (Camera.userZoom != null && performance.now() - Camera.userZoomT > 4200 && !this.input.zoomIn && !this.input.zoomOut) {
      Camera.clearUserZoom();
    }
  },

  updateLanded(sh, t) {
    const b = sh.landed;
    bodyStateInto(b, t, TMP);
    const surfR = b.radius + CFG.SHIP_R * 0.55;
    const ca = Math.cos(sh.landAngle), sa = Math.sin(sh.landAngle);
    sh.x = TMP.x + ca * surfR; sh.y = TMP.y + sa * surfR;
    sh.vx = TMP.vx; sh.vy = TMP.vy;
    // Launch when radial thrust overcomes local gravity (robust on any side of
    // a moving body — relative radial velocity starts outward, never collides).
    const g = b.mu / (surfR * surfR);
    const radialThrust = sh.thax * ca + sh.thay * sa;
    if (sh.enginePower > 0.05 && radialThrust > g * 1.0) {
      sh.landed = null;
      sh.x += ca * 1.5; sh.y += sa * 1.5; // tiny clearance
      Audio.blip(520, 0.05);
      if (!this._tipLiftoff) {
        this._tipLiftoff = true;
        this.msg('FLIGHT TIP', 'Point ' + (Touch.on ? 'PRO' : '[\u2191]') + ' (prograde) to aim along your path and burn to go faster; ' + (Touch.on ? 'RETRO' : '[\u2193]') + ' then burn to slow down. Watch the blue line.', 9000);
      }
    }
  },

  checkContact(sh, t) {
    for (const b of this.bodies) {
      bodyStateInto(b, t, TMP);
      const dx = sh.x - TMP.x, dy = sh.y - TMP.y;
      const r = len(dx, dy);
      if (r > b.radius + CFG.SHIP_R * 0.5) continue;
      this.resolveContact(sh, b, t, dx, dy, r);
      return;
    }
  },

  resolveContact(sh, b, t, dx, dy, r) {
    const st = Ship.stats;
    const nx = dx / r, ny = dy / r;
    const relvx = sh.vx - TMP.vx, relvy = sh.vy - TMP.vy;
    const speed = len(relvx, relvy);
    const tilt = Math.abs(angDiff(sh.angle, Math.atan2(dy, dx)));
    if (!b.landable) { this.destroyShip('Lost into ' + b.name, b); return; }
    const safeV = st.landSafe, riskV = st.landRisk;
    if (speed > riskV) { this.destroyShip('Crashed into ' + b.name + ' at ' + Math.round(speed) + ' m/s', b); return; }
    // land (clean or rough)
    let dmg = 0;
    if (speed > safeV || tilt > CFG.LAND_TILT) {
      const sp = clamp((speed - safeV) / (riskV - safeV), 0, 1);
      const tp = clamp((tilt - CFG.LAND_TILT) / 1.0, 0, 1);
      dmg = sp * 55 + tp * 25;
    }
    sh.hull -= dmg;
    if (sh.hull <= 0) { this.destroyShip('Hull failed on ' + b.name, b); return; }
    // perform landing
    sh.landed = b; sh.landAngle = Math.atan2(dy, dx); sh.angle = sh.landAngle; sh.angVel = 0;
    sh.enginePower = 0;
    this.updateLanded(sh, t);
    if (dmg > 2) { this.flash('Rough landing  \u2212' + Math.round(dmg) + ' hull', '#ffcf5c'); Audio.thud(0.6 + dmg / 80); Camera.addShake(6 + dmg * 0.15); }
    else { this.flash('Clean landing', '#67e0a3'); Audio.thud(0.25); }
    Mission.onLand(this, b);
  },

  destroyShip(reason, b) {
    const sh = this.ship; if (!sh.alive) return;
    sh.alive = false; sh.enginePower = 0;
    this.deathReason = reason;
    Camera.addShake(26); Audio.explode();
    Fx.explosion(sh.x, sh.y);
    setTimeout(() => { this.endRun(reason); }, 1400);
  },

  // Environmental hazards: stellar heat, radiation (giants/toxic worlds) and
  // ring debris damage the hull; heat/rad shields raise the threshold. This is
  // why upgrades unlock new regions — the danger is the place, not a scaled foe.
  applyHazards(dt) {
    const sh = this.ship; if (!sh.alive) return;
    const st = Ship.stats;
    let heat = 0, rad = 0, debris = 0;
    for (const b of this.bodies) {
      const h = b.hazard;
      bodyStateInto(b, this.time, TMP);
      const d = Math.max(b.radius, len(sh.x - TMP.x, sh.y - TMP.y));
      const f2 = (b.radius / d) * (b.radius / d);
      if (h) { if (h.heat) heat += h.heat * f2; if (h.rad) rad += h.rad * f2; }
      // ring debris: inside a ringed giant's ring annulus
      if (b.ring) { const dd = len(sh.x - TMP.x, sh.y - TMP.y); if (dd > b.radius * 1.4 && dd < b.radius * 2.45) debris += 0.5; }
    }
    const heatCap = 0.10 + st.heat * 0.45, radCap = 0.10 + st.rad * 0.45;
    let dmg = 0, warn = null;
    if (heat > heatCap) { dmg += (heat - heatCap) * 55 * dt; warn = 'OVERHEATING'; }
    if (rad > radCap) { dmg += (rad - radCap) * 45 * dt; warn = warn ? 'HAZARD' : 'RADIATION'; }
    if (debris > 0) { dmg += debris * 6 * dt; warn = warn || 'DEBRIS'; }
    this.hazard = { level: Math.max(heat / heatCap, rad / radCap, debris), warn, active: dmg > 0 };
    if (dmg > 0) {
      sh.hull -= dmg;
      if (!this._hazT || performance.now() - this._hazT > 1000) { this.flash(warn + '  \u2212 hull', '#ff6b6b'); Audio.blip(190, 0.09); Camera.addShake(2); this._hazT = performance.now(); }
      if (sh.hull <= 0) this.destroyShip('Destroyed by ' + (warn === 'RADIATION' ? 'radiation' : warn === 'DEBRIS' ? 'debris' : 'stellar heat'));
    }
  },

  // Salvage anomalies on close approach — a free exploration reward. Salvage is
  // spendable money but is NOT mission income, so it does not add to the score.
  checkAnomalies() {
    const sh = this.ship; if (!sh.alive || sh.landed || !this.anoms) return;
    for (const an of this.anoms) {
      if (this.collected.has(an.id)) continue;
      bodyStateInto(an, this.time, TMP);
      if (len(sh.x - TMP.x, sh.y - TMP.y) < 240) this.collectAnom(an);
    }
  },
  collectAnom(an) {
    this.collected.add(an.id);
    bodyStateInto(an, this.time, TMP);
    const parts = [];
    if (an.fuel) { const add = Math.min(Ship.stats.fuelMax - this.ship.fuel, an.fuel); this.ship.fuel += Math.max(0, add); parts.push('+' + Math.round(an.fuel) + ' fuel'); }
    if (an.reward) { this.money += an.reward; parts.push('+' + an.reward + 'cr'); }
    this.flash('Salvaged ' + an.name + '  ' + parts.join('  '), an.color);
    this.msg(an.kind === 'beacon' ? 'DATA BEACON' : an.kind === 'derelict' ? 'SALVAGE' : 'SUPPLY', an.lore, 5500);
    Audio.chime(); Fx.sparkle(TMP.x, TMP.y, an.color);
  },

  predict() {
    const sh = this.ship;
    if (sh.landed) { this.pred = null; this.impactSoon = false; return; }
    const ref = this.dominant.body;
    this.pred = Physics.predict(sh.x, sh.y, sh.vx, sh.vy, this.time, this.bodies, this.targetBody, CFG.SHIP_R, ref, Ship.stats.predHorizon);
    const im = this.pred.impact;
    this.impactSoon = !!(im && im.t < 10 && im.speed > Ship.stats.landSafe);
  },

  // ---- targets ----
  setTarget(b) { this.targetBody = b; Camera.clearUserZoom(); if (b) this.flash('Target: ' + b.name, '#5cd6ff'); },
  nextTarget() { Mission.nextMainTarget(this); },

  toggleStabilizer() {
    this.ship.stabilizer = !this.ship.stabilizer;
    this.flash('Stabilizer ' + (this.ship.stabilizer ? 'ON' : 'OFF'), this.ship.stabilizer ? '#67e0a3' : '#ffcf5c');
    Audio.blip(this.ship.stabilizer ? 660 : 360, 0.04);
  },

  tryOpenStation() {
    const sh = this.ship;
    if (sh.landed && sh.landed.services && (sh.landed.services.fuel || sh.landed.services.shop || sh.landed.services.repair)) {
      UI.openStation(this, sh.landed);
    } else if (sh.landed) {
      this.flash('No station here', '#ffcf5c');
    } else {
      this.flash('Land on a body with a station first', '#ffcf5c');
    }
  },

  flash(text, color) { this.alert = { text, color, until: performance.now() + 2400 }; },
  msg(speaker, text, dur) { this.msgs.push({ speaker, text, until: performance.now() + (dur || 5200) }); if (this.msgs.length > 3) this.msgs.shift(); },
  updateMessages() {
    const now = performance.now();
    this.msgs = this.msgs.filter(m => m.until > now);
    if (this.alert && this.alert.until < now) this.alert = null;
  },

  // ---- run lifecycle ----
  newRun() {
    const seed = this.forcedSeed != null ? this.forcedSeed : ((Math.random() * 4294967296) >>> 0);
    Universe.reset(seed);
    this.time = 0; this.warp = 1; this.money = CFG.START_MONEY; this.score = 0;
    this.msgs = []; this.alert = null; this.deathReason = null;
    this.collected = new Set(); this.anoms = []; this._lastRef = null;
    this.ship = makeShip();
    Upgrades.reset();
    Ship.stats = Upgrades.compute();
    const sys = Universe.sector(0, 0);
    this.currentSystem = sys;
    const home = sys.bodies.find(b => b.services && b.services.home) || sys.bodies.find(b => b.landable);
    this.home = home;
    // place landed on home, pointing up
    const sh = this.ship;
    sh.landed = home; sh.landAngle = -Math.PI / 2; sh.angle = sh.landAngle;
    this.gather(); this.updateLanded(sh, 0); this.computeNearest();
    Mission.reset(this);
    this.state = 'fly';
    for (const k in this.input) this.input[k] = 0;   // drop any stale held keys
    this._tipLiftoff = false; this._fuelOutMsg = false;
    UI.close(this);
    Fx.clear();
    this.msg('HAVEN CONTROL', 'Welcome back, pilot. Hold ' + (Touch.on ? 'ENGINE' : '[Space]') + ' to lift off; your first contract is on the board \u2014 ' + (Touch.on ? 'tap [\u2630 MAP]' : 'press [Tab]') + ' to review it. Fly safe out there.', 10000);
  },

  endRun(reason) {
    if (this.state === 'dead') return;
    this.state = 'dead';
    if (this.score > this.best) { this.best = this.score; localStorage.setItem('escapev_best', String(Math.round(this.best))); }
    UI.openGameOver(this, reason);
  },

  addMoney(m) { this.money += m; if (m > 0) this.score += m; },
};

/* ---------- lightweight explosion / particle FX ---------- */
const Fx = {
  parts: [],
  clear() { this.parts.length = 0; },
  explosion(x, y) {
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * TAU, sp = Math.random() * 90 + 20;
      this.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, t: Math.random() * 0.5 + 0.6,
        c: ['#fff', '#ffd257', '#ff7a3a', '#ff5a3a'][Math.floor(Math.random() * 4)], r: Math.random() * 3 + 1.5 });
    }
  },
  sparkle(x, y, color) {
    for (let i = 0; i < 22; i++) {
      const a = Math.random() * TAU, sp = Math.random() * 45 + 10;
      this.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, t: Math.random() * 0.6 + 0.7,
        c: Math.random() < 0.5 ? (color || '#7fe0c8') : '#ffffff', r: Math.random() * 2 + 1 });
    }
  },
  update(dt) {
    for (const p of this.parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= (1 - dt * 1.4); p.vy *= (1 - dt * 1.4); p.life -= dt / p.t; }
    this.parts = this.parts.filter(p => p.life > 0);
  },
  draw(ctx) {
    for (const p of this.parts) {
      ctx.globalAlpha = clamp(p.life, 0, 1);
      ctx.fillStyle = p.c;
      const sx = Camera.w2sx(p.x), sy = Camera.w2sy(p.y);
      ctx.beginPath(); ctx.arc(sx, sy, p.r * Math.max(0.4, Camera.zoom) * 1.2, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  },
};

function showErr(e) {
  const el = document.getElementById('err');
  if (el) { el.style.display = 'block'; el.textContent = 'RUNTIME: ' + (e && (e.stack || e.message || e)); }
  console.error(e);
}

/* ============================ 6a. UPGRADES ============================= */
// Upgrades improve the ship so familiar areas get easier; difficulty comes
// from going farther, never from scaling enemies to the ship. Each creates a
// real choice: range vs. safety vs. capability. All can be sold in a pinch.
const Upgrades = {
  defs: [
    { key: 'engine', name: 'Engine', icon: '\u25B2', max: 5, base: 140, grow: 1.85,
      desc: (l) => 'Main-engine thrust +' + (30 * l) + '%  (faster climbs & burns)' },
    { key: 'tank', name: 'Fuel Tank', icon: '\u25A3', max: 5, base: 110, grow: 1.7,
      desc: (l) => 'Fuel capacity +' + (35 * l) + '%  (longer range)' },
    { key: 'eff', name: 'Injectors', icon: '\u2699', max: 4, base: 130, grow: 1.8,
      desc: (l) => 'Fuel burn \u2212' + (10 * l) + '%  (more range per tank)' },
    { key: 'hull', name: 'Hull Plating', icon: '\u25C9', max: 5, base: 130, grow: 1.8,
      desc: (l) => 'Hull integrity +' + (30 * l) + '%  (survive rough landings)' },
    { key: 'gear', name: 'Landing Gear', icon: '\u2531', max: 4, base: 120, grow: 1.8,
      desc: (l) => 'Safe landing speed +' + (28 * l) + '%  (forgiving touchdowns)' },
    { key: 'rcs', name: 'RCS Thrusters', icon: '\u21BB', max: 4, base: 100, grow: 1.7,
      desc: (l) => 'Turn authority +' + (22 * l) + '%  (snappier handling)' },
    { key: 'heat', name: 'Heat Shield', icon: '\u2668', max: 3, base: 220, grow: 2.1,
      desc: (l) => 'Withstand stellar heat (tier ' + l + ')  \u2014 reach hot worlds & stars' },
    { key: 'rad', name: 'Rad Shielding', icon: '\u2622', max: 3, base: 200, grow: 2.1,
      desc: (l) => 'Withstand radiation (tier ' + l + ')  \u2014 survive belts & giants' },
    { key: 'nav', name: 'Nav Computer', icon: '\u2316', max: 3, base: 180, grow: 2.0,
      desc: (l) => 'Prediction horizon +' + (40 * l) + '%, plan assists & transfers' },
    { key: 'scan', name: 'Deep Scanner', icon: '\u29BF', max: 3, base: 160, grow: 2.0,
      desc: (l) => 'Reveal bodies & richer contracts ' + (l + 1) + ' sectors out' },
  ],
  lvl: {},
  reset() { this.lvl = {}; for (const d of this.defs) this.lvl[d.key] = 0; },
  find(k) { return this.defs.find(d => d.key === k); },
  cost(k) { const d = this.find(k); return Math.round(d.base * Math.pow(d.grow, this.lvl[k])); },
  sellValue(k) { const d = this.find(k); let v = 0; for (let i = 0; i < this.lvl[k]; i++) v += d.base * Math.pow(d.grow, i); return Math.round(v * 0.55); },
  canBuy(k) { return this.lvl[k] < this.find(k).max; },
  compute() {
    const L = this.lvl;
    return {
      thrust: CFG.THRUST * (1 + 0.30 * L.engine),
      fuelBurn: CFG.FUEL_BURN * (1 - 0.10 * L.eff),
      fuelMax: CFG.FUEL_MAX * (1 + 0.35 * L.tank),
      hullMax: CFG.HULL_MAX * (1 + 0.30 * L.hull),
      rcsAcc: CFG.RCS_ACC * (1 + 0.22 * L.rcs),
      rcsMaxSpin: CFG.RCS_MAXSPIN * (1 + 0.12 * L.rcs),
      landSafe: CFG.LAND_SAFE_V * (1 + 0.28 * L.gear),
      landRisk: CFG.LAND_RISK_V * (1 + 0.28 * L.gear),
      heat: L.heat, rad: L.rad, nav: L.nav, scan: L.scan,
      predHorizon: CFG.PRED_HORIZON * (1 + 0.40 * L.nav),
    };
  },
  buy(G, k) {
    if (!this.canBuy(k)) return false;
    const c = this.cost(k);
    if (G.money < c) return false;
    const before = this.compute();
    G.money -= c; this.lvl[k]++;
    Ship.stats = this.compute();
    const after = Ship.stats;
    // top up the gains so the upgrade is felt immediately
    G.ship.fuel += Math.max(0, after.fuelMax - before.fuelMax);
    G.ship.hull += Math.max(0, after.hullMax - before.hullMax);
    G.ship.fuel = Math.min(G.ship.fuel, after.fuelMax);
    G.ship.hull = Math.min(G.ship.hull, after.hullMax);
    Audio.blip(720, 0.06);
    return true;
  },
  sell(G, k) {
    if (this.lvl[k] <= 0) return false;
    const v = this.sellValue(k);
    this.lvl[k]--; G.money += v;
    Ship.stats = this.compute();
    G.ship.fuel = Math.min(G.ship.fuel, Ship.stats.fuelMax);
    G.ship.hull = Math.min(G.ship.hull, Ship.stats.hullMax);
    Audio.blip(300, 0.06);
    return true;
  },
};

/* ============================ 6b. MISSIONS ============================= */
// There is always a main objective; completing it offers the next. Missions
// give reasons to land, orbit, take risks and change course. Rewards grow with
// distance and risk and pull the player outward.
const MISSION_TYPES = {
  deliver: { verb: 'Deliver cargo to', need: 'land', base: 70, rate: 0.030, risk: 42 },
  survey: { verb: 'Survey (orbit)', need: 'orbit', base: 110, rate: 0.034, risk: 60 },
  visit: { verb: 'Scan', need: 'near', base: 55, rate: 0.026, risk: 30 },
  rescue: { verb: 'Rescue crew from', need: 'land2', base: 130, rate: 0.040, risk: 80 },
};
const Mission = {
  available: [], main: null, index: 0, frontier: 1, done: 0,
  orbitTimer: 0, _lastCandidates: [],

  reset(G) {
    this.available = []; this.main = null; this.index = 0; this.frontier = 1; this.done = 0; this.orbitTimer = 0;
    // a gentle first contract: deliver to a nearby landable body
    const home = G.home;
    const first = this.pick(G, { minD: 220, maxD: 14000, need: 'land', easy: true, safe: true, exclude: this.onBoard() });
    if (first) this.available.push(this.make(G, 'deliver', first, home));
    for (let i = 0; i < 3; i++) this.addGenerated(G);
    this.main = this.available[0];
    if (this.main) G.targetBody = this.main.target;
  },

  // bodies already used by contracts on the board, so new ones vary
  onBoard() {
    const s = new Set();
    for (const m of this.available) { if (m.target) s.add(m.target.id); if (m.target2) s.add(m.target2.id); }
    return s;
  },

  make(G, type, target, from) {
    const T = MISSION_TYPES[type];
    bodyStateInto(target, G.time, TMP);
    const dist = len(G.ship.x - TMP.x, G.ship.y - TMP.y);
    const risk = (target.tier || 0) + this.hazardRisk(target) + (type === 'rescue' ? 1.4 : 0);
    const reward = Math.round(T.base + dist * T.rate + risk * T.risk);
    const m = {
      id: 'M' + (Math.random() * 1e6 | 0), type, target, from: from || null,
      stage: 0, reward, risk,
      title: T.verb + ' ' + target.name,
      target2: type === 'rescue' ? this.pick(G, { minD: 1000, maxD: 6000, need: 'land', near: target }) : null,
    };
    if (type === 'rescue' && !m.target2) m.target2 = G.home;
    return m;
  },

  hazardRisk(b) { const h = b.hazard || {}; return (h.heat || 0) * 2 + (h.rad || 0) * 2 + (h.cold || 0); },

  addGenerated(G) {
    const r = RNG(hash32(Universe.seed, this.done, this.available.length, (performance.now() | 0)));
    const types = ['deliver', 'visit', 'survey', 'deliver', 'rescue'];
    const type = types[r.int(0, types.length - 1)];
    const need = MISSION_TYPES[type].need;
    const landNeeded = need === 'land' || need === 'land2';
    const base = 2600 + this.frontier * 2600;
    const tgt = this.pick(G, { minD: base * 0.45, maxD: base * 1.9, need: landNeeded ? 'land' : 'any', safe: this.frontier <= 1, exclude: this.onBoard() });
    if (tgt) this.available.push(this.make(G, type, tgt));
  },

  // choose a candidate body near a desired distance band, avoiding duplicates.
  // If nothing sits in the band, fall back to the NEAREST fresh candidate (never
  // a body in a distant system) so contracts stay reachable.
  pick(G, opt) {
    const cands = this.candidates(G, opt);
    if (!cands.length) return null;
    const minD = opt.minD || 0, maxD = opt.maxD || 1e9;
    const fresh = (opt.exclude && opt.exclude.size) ? cands.filter(c => !opt.exclude.has(c.b.id)) : cands;
    const base = fresh.length ? fresh : cands;
    const inBand = base.filter(c => c.d >= minD && c.d <= maxD);
    if (inBand.length) {
      inBand.sort((a, b) => Math.abs(a.d - (minD + maxD) / 2) - Math.abs(b.d - (minD + maxD) / 2));
      const top = inBand.slice(0, Math.max(4, inBand.length >> 1));
      return top[Math.floor(Math.random() * top.length)].b;
    }
    // fallback: nearest fresh candidate (keeps the board reachable)
    base.sort((a, b) => a.d - b.d);
    const near = base.slice(0, Math.min(4, base.length));
    return near[Math.floor(Math.random() * near.length)].b;
  },

  candidates(G, opt) {
    const res = [];
    const seen = new Set();
    const cx = opt.near || G.ship;
    let ox, oy;
    if (opt.near) { bodyStateInto(opt.near, G.time, TMP); ox = TMP.x; oy = TMP.y; } else { ox = G.ship.x; oy = G.ship.y; }
    const si0 = Math.round(ox / CFG.SECTOR), sj0 = Math.round(oy / CFG.SECTOR);
    const R = 2 + this.frontier + (Ship.stats ? Ship.stats.scan : 0);
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
      const s = Universe.sector(si0 + a, sj0 + b);
      for (const bod of s.bodies) {
        if (bod === G.home && opt.easy) { /* allow */ }
        if (opt.need === 'land' && !bod.landable) continue;
        if (bod.kind === 'star') continue;
        if (opt.safe && this.hazardRisk(bod) > 0.5) continue; // spare new pilots
        if (seen.has(bod.id)) continue; seen.add(bod.id);
        bodyStateInto(bod, G.time, TMP);
        const d = len(ox - TMP.x, oy - TMP.y);
        if (d < 200) continue;              // skip the body we're basically on
        res.push({ b: bod, d });
      }
    }
    return res;
  },

  nextMainTarget(G) {
    if (!this.available.length) return;
    this.index = (this.index + 1) % this.available.length;
    this.main = this.available[this.index];
    G.targetBody = this.main.target;
    G.flash('Objective: ' + this.main.title, '#5cd6ff');
    Audio.blip(600, 0.04);
  },
  selectMain(G, m) {
    const i = this.available.indexOf(m);
    if (i < 0) return;
    this.index = i; this.main = m; G.targetBody = m.target;
  },

  check(G) {
    const m = this.main; if (!m) return;
    const sh = G.ship;
    const tgt = (m.type === 'rescue' && m.stage === 1) ? m.target2 : m.target;
    if (!tgt) return;
    const need = MISSION_TYPES[m.type].need;
    bodyStateInto(tgt, G.time, TMP);
    const d = len(sh.x - TMP.x, sh.y - TMP.y);
    if (need === 'near' || need === 'visit') {
      if (d < tgt.radius + 260) this.complete(G, m);
    } else if (need === 'orbit') {
      // actually orbiting: within band, bound (not escaping), not landed, for a bit
      const rel = len(sh.vx - TMP.vx, sh.vy - TMP.vy);
      const vc = Math.sqrt(tgt.mu / Math.max(d, tgt.radius));
      const inBand = d > tgt.radius * 1.08 && d < tgt.radius * 4.5;
      const orbiting = inBand && rel > vc * 0.45 && rel < vc * 1.35 && !sh.landed;
      if (orbiting) { this.orbitTimer += 1 / 60; if (this.orbitTimer > 3.5) this.complete(G, m); }
      else this.orbitTimer = Math.max(0, this.orbitTimer - 1 / 30);
    }
    // 'land'/'land2' handled in onLand
  },

  onLand(G, body) {
    const m = this.main; if (!m) return;
    const need = MISSION_TYPES[m.type].need;
    if (need === 'land' && body === m.target) this.complete(G, m);
    else if (need === 'land2') {
      if (m.stage === 0 && body === m.target) { m.stage = 1; G.targetBody = m.target2; G.flash('Crew aboard \u2014 deliver to ' + m.target2.name, '#67e0a3'); G.msg('RESCUEE', 'Thank you! Please get me to ' + m.target2.name + '.', 5000); }
      else if (m.stage === 1 && body === m.target2) this.complete(G, m);
    }
  },

  complete(G, m) {
    const i = this.available.indexOf(m);
    if (i >= 0) this.available.splice(i, 1);
    this.done++; this.orbitTimer = 0;
    this.frontier = 1 + Math.floor(this.done / 2);
    G.addMoney(m.reward);
    G.flash('Contract complete  +' + m.reward + 'cr', '#ffcf5c');
    G.msg('HAVEN CONTROL', this.flavorDone(), 5200);
    Audio.chime();
    // backfill the board and advance to the next contract
    this.addGenerated(G); this.addGenerated(G);
    this.index = 0; this.main = this.available[0] || null;
    if (this.main) G.targetBody = this.main.target;
  },
  flavorDone() {
    return Mission._flav[(Math.random() * Mission._flav.length) | 0];
  },
  _flav: [
    'Nice flying. Credits are in your account.',
    "That's one for the logs. Next board's loaded.",
    'Clean work. The frontier opens up a little more.',
    'Payment cleared. Try something farther out?',
  ],

  tickUI() {},
};

/* ============================ 10b. HUD ================================= */
const HUDImpl = {
  el: {},
  init() {
    this.el.tl = document.getElementById('hud-topleft');
    this.el.top = document.getElementById('hud-top');
    this.el.tr = document.getElementById('hud-topright');
    this.el.bottom = document.getElementById('hud-bottom');
    this.el.msg = document.getElementById('hud-msg');
    this.el.alert = document.getElementById('hud-alert');
  },
  // compact fuel/hull/engine bars folded into the flight panel on phones
  condBars(sh, st) {
    const b = (label, v, max, color, txt) => {
      const pct = clamp(v / max, 0, 1) * 100;
      return `<div class="lbl" style="display:flex;justify-content:space-between;margin-top:5px"><span>${label}</span><span class="val">${txt}</span></div>` +
        `<div class="bar"><div style="width:${pct}%;background:${color}"></div></div>`;
    };
    return `<div style="margin-top:4px;border-top:1px solid var(--line);padding-top:2px">` +
      b('FUEL', sh.fuel, st.fuelMax, '#7fe0c8', fmt(sh.fuel)) +
      b('HULL', sh.hull, st.hullMax, hullColor(sh.hull / st.hullMax), fmt(sh.hull)) +
      b('ENGINE', sh.enginePower * 100, 100, '#ffcf5c', (sh.enginePower * 100).toFixed(0) + '%') +
      `</div>`;
  },
  update(G) {
    if (!this.el.tl) this.init();
    const sh = G.ship;
    const ref = G.dominant.body;
    // speed relative to the active reference frame
    let rvx = sh.vx, rvy = sh.vy, refName = 'system';
    if (ref) { bodyStateInto(ref, G.time, TMP); rvx = sh.vx - TMP.vx; rvy = sh.vy - TMP.vy; refName = ref.name; }
    const speed = len(rvx, rvy);
    const nb = G.nearest.body;
    const alt = nb ? G.nearest.gap : 0;
    // vertical / horizontal speed vs nearest body
    let vspd = 0, hspd = 0;
    if (nb) {
      bodyStateInto(nb, G.time, TMP);
      const dx = sh.x - TMP.x, dy = sh.y - TMP.y, r = len(dx, dy) || 1;
      const ux = dx / r, uy = dy / r;
      const rvx2 = sh.vx - TMP.vx, rvy2 = sh.vy - TMP.vy;
      vspd = rvx2 * ux + rvy2 * uy;           // + = climbing
      hspd = Math.abs(rvx2 * -uy + rvy2 * ux);
    }
    // ---- top-left flight info ----
    this.el.tl.innerHTML =
      row('SPEED', fmt(speed) + ' <small>m/s</small>', 'big') +
      `<div class="lbl" style="margin:-1px 0 3px">rel ${esc(refName)}</div>` +
      row('ALT', nb ? fmtDist(alt) : '\u2014') +
      row('V.SPD', (vspd >= 0 ? '+' : '') + fmt(vspd)) +
      row('H.SPD', fmt(hspd)) +
      row('NEAREST', nb ? esc(nb.name) : '\u2014') +
      (nb ? `<div class="lbl" style="margin-top:2px">${esc(massTag(nb))}</div>` : '') +
      (Touch.on ? this.condBars(sh, Ship.stats) : '');

    // ---- objective (top center) ----
    const m = Mission.main;
    if (m) {
      const tgt = (m.type === 'rescue' && m.stage === 1) ? m.target2 : m.target;
      bodyStateInto(tgt, G.time, TMP);
      const td = len(sh.x - TMP.x, sh.y - TMP.y);
      const appr = approachSpeed(sh, TMP);
      this.el.top.innerHTML =
        `<div class="obj-title">${esc(m.title)}</div>` +
        `<div class="obj-sub">${esc(tgt.name)} \u00B7 ${fmtDist(Math.max(0, td - tgt.radius))} \u00B7 closing ${fmt(appr)} m/s \u00B7 +${m.reward}cr</div>`;
    } else this.el.top.innerHTML = `<div class="obj-sub">No active contract \u2014 open the board [${Touch.on ? '\u2630' : 'T'}]</div>`;

    // ---- top-right: score / money / status ----
    this.el.tr.innerHTML =
      row('SCORE', fmt(G.score) + 'cr') +
      row('MONEY', `<span class="money">${fmt(G.money)}cr</span>`) +
      row('BEST', fmt(G.best) + 'cr') +
      row('WARP', (G.warp > 1.05 ? '\u00D7' + G.warp.toFixed(0) : 'off')) +
      row('ZOOM', zoomLabel());
    HUD.topRightH = this.el.tr.offsetHeight;
    HUD.topRightBottom = this.el.tr.getBoundingClientRect().bottom;

    // ---- bottom: ship condition ----
    const st = Ship.stats;
    this.el.bottom.innerHTML =
      gauge('FUEL', sh.fuel, st.fuelMax, '#7fe0c8', fmt(sh.fuel)) +
      gauge('HULL', sh.hull, st.hullMax, hullColor(sh.hull / st.hullMax), fmt(sh.hull)) +
      gauge('ENGINE', sh.enginePower * 100, 100, '#ffcf5c', (sh.enginePower * 100).toFixed(0) + '%') +
      statChip('STAB', sh.stabilizer ? 'ON' : 'OFF', sh.stabilizer ? '#67e0a3' : '#ffcf5c') +
      statChip('WARP', G.warp > 1.05 ? '\u00D7' + G.warp.toFixed(0) : '\u2014', G.warp > 1.05 ? '#5cd6ff' : '#6c8aa6');

    // ---- messages / alert ----
    const now = performance.now();
    this.el.msg.innerHTML = G.msgs.filter(x => x.until > now).map(mm =>
      `<div class="msg-line"><span class="msg-speaker">${esc(mm.speaker)}</span> \u2014 ${esc(mm.text)}</div>`).join('');
    if (G.alert && G.alert.until > now) {
      this.el.alert.innerHTML = `<div class="alert-line" style="color:${G.alert.color};border-color:${G.alert.color};background:rgba(6,11,20,0.85)">${esc(G.alert.text)}</div>`;
      // On phones the top panels are tall; drop the transient flash just below
      // whichever is lower so it never overlaps the readouts.
      if (Touch.on) {
        const b = Math.max(this.el.tl.getBoundingClientRect().bottom, this.el.tr.getBoundingClientRect().bottom);
        this.el.alert.style.top = Math.round(b + 10) + 'px';
      } else if (this.el.alert.style.top) { this.el.alert.style.top = ''; }
    } else this.el.alert.innerHTML = '';
  },
};
function row(l, v, cls) { return `<div class="row"><span class="lbl">${l}</span><span class="val ${cls || ''}">${v}</span></div>`; }
function gauge(label, v, max, color, txt) {
  const pct = clamp(v / max, 0, 1) * 100;
  return `<div class="panel gauge"><div class="lbl"><span>${label}</span><span class="val">${txt}</span></div>` +
    `<div class="bar"><div style="width:${pct}%;background:${color}"></div></div></div>`;
}
function statChip(label, v, color) {
  return `<div class="panel" style="display:flex;flex-direction:column;justify-content:center;min-width:52px"><div class="lbl">${label}</div><div class="val" style="color:${color};text-align:center">${v}</div></div>`;
}
function hullColor(f) { return f > 0.5 ? '#ff9f6b' : f > 0.25 ? '#ffcf5c' : '#ff6b6b'; }
function massTag(b) {
  const g = b.mu / (b.radius * b.radius);  // surface gravity
  const mass = b.mu / 1000;                 // arbitrary display mass
  return 'mass ' + (mass >= 1000 ? (mass / 1000).toFixed(1) + 'k' : mass.toFixed(0)) + ' \u00B7 g ' + g.toFixed(0);
}
function approachSpeed(sh, bodyTMP) {
  const dx = bodyTMP.x - sh.x, dy = bodyTMP.y - sh.y, r = len(dx, dy) || 1;
  const rvx = sh.vx - (bodyTMP.vx || 0), rvy = sh.vy - (bodyTMP.vy || 0);
  return (rvx * dx + rvy * dy) / r; // + = closing
}
function zoomLabel() {
  const z = Camera.zoom;
  if (z >= 0.5) return 'close';
  if (z >= 0.05) return 'local';
  if (z >= 0.012) return 'system';
  return 'wide';
}
function fmt(n) { n = Math.round(n); return (Math.abs(n) >= 100000) ? (n / 1000).toFixed(0) + 'k' : String(n); }
function fmtDist(d) {
  d = Math.max(0, d);
  if (d < 1000) return Math.round(d) + ' m';
  if (d < 100000) return (d / 1000).toFixed(1) + ' km';
  return Math.round(d / 1000) + ' km';
}
function esc(s) { return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

/* ============================= 9. AUDIO =============================== */
// All sound is synthesized (no assets). Toggle in the pause menu.
const Audio = {
  ctx: null, master: null, muted: false, ready: false,
  engGain: null, engFilter: null, ambGain: null,
  init() {
    this.muted = localStorage.getItem('escapev_mute') === '1';
    const kick = () => this.resume();
    addEventListener('pointerdown', kick);
    addEventListener('keydown', kick);
    addEventListener('touchstart', kick);
  },
  resume() {
    if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); this.setup(); } catch (e) { return; } }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  setup() {
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.85; this.master.connect(c.destination);
    // engine: looped noise -> lowpass -> gain
    const buf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2; }
    const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
    this.engFilter = c.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 420;
    this.engGain = c.createGain(); this.engGain.gain.value = 0;
    src.connect(this.engFilter); this.engFilter.connect(this.engGain); this.engGain.connect(this.master); src.start();
    // ambient pad: two slow detuned sines
    this.ambGain = c.createGain(); this.ambGain.gain.value = 0.06; this.ambGain.connect(this.master);
    for (const f of [55, 82.5, 110.3]) {
      const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = c.createGain(); g.gain.value = 0.33; o.connect(g); g.connect(this.ambGain); o.start();
      const lfo = c.createOscillator(); lfo.frequency.value = 0.05 + Math.random() * 0.05;
      const lg = c.createGain(); lg.gain.value = 0.2; lfo.connect(lg); lg.connect(g.gain); lfo.start();
    }
    this.ready = true;
  },
  setMuted(m) { this.muted = m; localStorage.setItem('escapev_mute', m ? '1' : '0'); if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.05); },
  updateEngine(sh) {
    if (!this.ready) return;
    const p = sh.enginePower;
    this.engGain.gain.setTargetAtTime(p * 0.5, this.ctx.currentTime, 0.04);
    this.engFilter.frequency.setTargetAtTime(380 + p * 520, this.ctx.currentTime, 0.05);
  },
  tone(freq, dur, type, vol) {
    if (!this.ready) return;
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type || 'square'; o.frequency.value = freq;
    g.gain.value = 0; g.connect(this.master); o.connect(g);
    const t = c.currentTime;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime((vol || 0.18), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.start(t); o.stop(t + dur + 0.02);
  },
  blip(freq, dur) { this.tone(freq, dur || 0.05, 'square', 0.12); },
  chime() { this.tone(660, 0.18, 'sine', 0.16); setTimeout(() => this.tone(990, 0.26, 'sine', 0.14), 110); },
  thud(amt) {
    if (!this.ready) return;
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(150, c.currentTime); o.frequency.exponentialRampToValueAtTime(42, c.currentTime + 0.18);
    g.gain.setValueAtTime(Math.min(0.5, amt * 0.5), c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.3);
    o.connect(g); g.connect(this.master); o.start(); o.stop(c.currentTime + 0.32);
  },
  explode() {
    if (!this.ready) return;
    const c = this.ctx;
    const buf = c.createBuffer(1, c.sampleRate * 0.8, c.sampleRate);
    const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2);
    const s = c.createBufferSource(); s.buffer = buf; const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    const g = c.createGain(); g.gain.value = 0.6; g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.8);
    s.connect(f); f.connect(g); g.connect(this.master); s.start();
    this.thud(1);
  },
};

/* ============================= 8b. TOUCH ============================== */
// On-screen controls for phones. Multitouch via pointer events: several hold
// buttons (turn + engine) can be pressed at once.
const Touch = {
  on: false, root: null, G: null, btns: [], map: {}, forced: null,
  init(G) {
    this.G = G; this.root = document.getElementById('touch');
    this.forced = /[?&]touch=1/.test(location.search) ? true : (/[?&]touch=0/.test(location.search) ? false : null);
    this.on = this.forced != null ? this.forced : this.detect();
    document.body.classList.toggle('touch', this.on);
    if (this.on) this.root.classList.add('on');
    this.build();
    this.initPinch();
    this.layout();
  },
  detect() {
    return matchMedia('(pointer:coarse)').matches || ('ontouchstart' in window) || navigator.maxTouchPoints > 0 || window.innerWidth < 720;
  },
  def() {
    return [
      { id: 'turnL', t: 'hold', k: 'left', label: '\u25C0', cls: 'sym', zone: 'L' },
      { id: 'turnR', t: 'hold', k: 'right', label: '\u25B6', cls: 'sym', zone: 'L' },
      { id: 'pro', t: 'hold', k: 'pro', label: 'PRO<br>\u25B2', zone: 'L' },
      { id: 'retro', t: 'hold', k: 'retro', label: 'RETRO<br>\u25BC', zone: 'L' },
      { id: 'thrust', t: 'hold', k: 'thrust', label: '\u25B2<br>ENGINE', cls: 'sym', zone: 'R' },
      { id: 'warp', t: 'hold', k: 'warp', label: 'WARP<br>\u226B', zone: 'R' },
      { id: 'sys', t: 'hold', k: 'sysView', label: 'SYS', zone: 'R' },
      { id: 'stab', t: 'tap', fn: (G) => G.toggleStabilizer(), label: 'STAB', zone: 'R' },
      { id: 'zoomOut', t: 'hold', k: 'zoomOut', label: '\u2212', zone: 'E' },
      { id: 'zoomIn', t: 'hold', k: 'zoomIn', label: '+', zone: 'E' },
      { id: 'next', t: 'tap', fn: (G) => G.nextTarget(), label: 'NEXT\u21B9', zone: 'E' },
      { id: 'map', t: 'tap', fn: (G) => UI.openMap(G), label: '\u2630 MAP', zone: 'E' },
      { id: 'dock', t: 'tap', fn: (G) => G.tryOpenStation(), label: 'DOCK', zone: 'E' },
      { id: 'pause', t: 'tap', fn: (G) => UI.openPause(G), label: '\u2630', zone: 'T' },
    ];
  },
  build() {
    this.root.innerHTML = '';
    this.btns = []; this.map = {};
    for (const d of this.def()) {
      const el = document.createElement('div');
      el.className = 'tbtn ' + (d.cls || '');
      el.innerHTML = d.label.includes('<') ? d.label.replace(/<br>(.*)/, '<small>$1</small>') : d.label;
      el.dataset.id = d.id;
      this.root.appendChild(el);
      const b = { d, el, held: false };
      this.btns.push(b); this.map[d.id] = b;
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); this.press(b, true, e); try { el.setPointerCapture(e.pointerId); } catch (_) { } });
      el.addEventListener('pointerup', (e) => { e.preventDefault(); this.press(b, false, e); });
      el.addEventListener('pointercancel', (e) => { this.press(b, false, e); });
      el.addEventListener('pointerleave', (e) => { if (b.held && d.t === 'hold') this.press(b, false, e); });
    }
  },
  press(b, down, e) {
    const d = b.d, G = this.G;
    if (d.t === 'hold') {
      b.held = down; b.el.classList.toggle('held', down);
      G.input[d.k] = down ? 1 : 0;
    } else if (down) {
      b.el.classList.add('held'); setTimeout(() => b.el.classList.remove('held'), 120);
      Audio.resume();
      if (G.state === 'fly' || d.id === 'pause') d.fn(G);
    }
  },
  // place buttons for the current viewport (portrait-first). Left thumb steers,
  // right thumb is the engine; utilities sit on the edges clear of both.
  layout() {
    if (!this.on) return;
    const vw = Camera.vw, vh = Camera.vh;
    const land = vw > vh;
    const S = (id, x, y, w, h) => { const b = this.map[id]; if (!b) return; const e = b.el.style; e.left = Math.round(x) + 'px'; e.top = Math.round(y) + 'px'; e.width = Math.round(w) + 'px'; e.height = Math.round(h || w) + 'px'; e.fontSize = (w < 54 ? 11 : 13) + 'px'; };
    const big = Math.min(land ? 92 : 96, vw * (land ? 0.12 : 0.235));
    const mid = Math.min(land ? 64 : 62, vw * (land ? 0.085 : 0.158));
    const sm = Math.min(50, vw * (land ? 0.07 : 0.132));
    const b = 14;
    // right thumb: engine bottom-right; warp + sys to its left, stab above
    S('thrust', vw - big - 12, vh - big - b, big);
    S('warp', vw - big - 12 - mid - 6, vh - mid - 18, mid);
    S('sys', vw - big - 12 - mid - 6, vh - mid - 18 - sm - 6, sm);
    S('stab', vw - sm - 10, vh - big - b - sm - 6, sm);
    // left thumb: turn L/R bottom, pro/retro above
    S('turnL', 12, vh - mid - 18, mid);
    S('turnR', 12 + mid + 6, vh - mid - 18, mid);
    S('pro', 12, vh - mid - 18 - mid - 6, mid);
    S('retro', 12 + mid + 6, vh - mid - 18 - mid - 6, mid);
    // edge utilities, clear of the thumb zones
    const ey = vh * (land ? 0.3 : 0.44);
    S('map', 10, ey, 46);
    S('dock', 10, ey + 52, 46);
    S('zoomIn', vw - 46, ey - 4, 40);
    S('zoomOut', vw - 46, ey + 42, 40);
    S('next', vw - 48, ey + 88, 44);
    S('pause', vw - 46, 8, 38);
    for (const bb of this.btns) { const sym = bb.d.cls && bb.d.cls.includes('sym'); bb.el.classList.toggle('wide', !sym); }
  },
  initPinch() {
    const canvas = Render.canvas;
    const pts = new Map();
    let startDist = 0, startZoom = 1;
    const onDown = (e) => { if (e.target !== canvas) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) { const a = [...pts.values()]; startDist = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); startZoom = Camera.userZoom ?? Camera.zoom; } };
    const onMove = (e) => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) { const a = [...pts.values()]; const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); if (startDist > 0) Camera.setUserZoom(startZoom * d / startDist); } };
    const onUp = (e) => { pts.delete(e.pointerId); startDist = 0; };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
  },
};

/* ============================== 11b. UI =============================== */
const UI = {
  menu: null, sheet: null, G: null, screen: null,
  init(G) { this.G = G; this.menu = document.getElementById('menu'); this.sheet = document.getElementById('sheet'); HUDImpl.init(); },
  show(html, wire) { this.sheet.innerHTML = html; this.menu.classList.add('show'); this.sheet.scrollTop = 0; if (wire) wire(this.sheet); },
  close(G) { this.menu.classList.remove('show'); this.screen = null; if (G && G.state !== 'dead') G.state = 'fly'; },
  layoutTouch() { Touch.layout(); },
  escape(G) {
    if (G.state === 'dead' || G.state === 'title') return;
    if (G.state === 'pause') { this.close(G); return; }
    if (G.state === 'map' || G.state === 'station' || G.state === 'help' || G.state === 'settings') { this.close(G); return; }
    this.openPause(G);
  },

  openTitle(G) {
    G.state = 'title'; this.screen = 'title';
    this.show(
      `<h1>ESCAPE&middot;V</h1>
       <p class="muted">A roguelike of real gravity. Fly a small rocket out through an endless, procedurally built universe. Take contracts, slingshot past moons, land light, and go as far as your fuel and nerve allow. Every run is new; it ends when the ship is lost.</p>
       <div class="row" style="margin-top:8px"><span class="lbl">Best score</span><span class="scorebig" style="font-size:22px">${fmt(G.best)}cr</span></div>
       <div class="btnrow">
         <button id="start" class="btn-primary">\u25B6 Launch new run</button>
         <button id="howto">How to fly</button>
         <button id="settings">Settings</button>
       </div>
       <p class="muted" style="margin-top:14px;font-size:12px">${Touch.on ? 'Touch controls: left thumb steers, right thumb is the engine.' : 'Keys: <span class="kbd">\u2190</span><span class="kbd">\u2192</span> turn, <span class="kbd">\u2191</span>/<span class="kbd">\u2193</span> prograde/retrograde, <span class="kbd">Space</span> engine, <span class="kbd">S</span> stabilizer, <span class="kbd">W</span> warp, <span class="kbd">Tab</span> next target, <span class="kbd">T</span> map, <span class="kbd">V</span> system view, <span class="kbd">Esc</span> menu.'}</p>`,
      (s) => {
        s.querySelector('#start').onclick = () => { Audio.resume(); G.newRun(); };
        s.querySelector('#howto').onclick = () => this.openHelp(G, 'title');
        s.querySelector('#settings').onclick = () => this.openSettings(G, 'title');
      });
  },

  openHelp(G, back) {
    G.state = 'help'; this.screen = 'help';
    this.show(
      `<h1 style="font-size:22px">How to fly</h1>
       <p class="muted">Your heading and your path of travel are different things. Use <b>prograde</b> / <b>retrograde</b> to point along or against your motion, then burn. Gravity bends your path \u2014 watch the blue prediction line; a coasting ship follows it exactly.</p>
       <table class="keys">
        ${keyRow('\u2190 \u2192', 'Turn left / right (RCS)')}
        ${keyRow('\u2191 / \u2193', 'Point prograde / retrograde')}
        ${keyRow('Space', 'Main engine (hold \u2014 power builds up)')}
        ${keyRow('S', 'Stabilizer on/off (auto-stops spin)')}
        ${keyRow('W', 'Time warp (hold)')}
        ${keyRow('\u2212 / =  &middot; wheel', 'Zoom out / in')}
        ${keyRow('Tab', 'Next contract target')}
        ${keyRow('T', 'Map &amp; targets')}
        ${keyRow('V', 'Show whole star system (hold)')}
        ${keyRow('Enter', 'Open station (when landed)')}
        ${keyRow('Esc', 'Pause / settings')}
       </table>
       <h2>Landing</h2>
       <p class="muted">Come down slow and upright. The impact marker shows <span style="color:#67e0a3">safe</span>, <span style="color:#ffcf5c">risky</span>, or <span style="color:#ff6b6b">fatal</span> before you touch. Land on a station to refuel, repair and buy upgrades.</p>
       <div class="btnrow"><button id="back" class="btn-primary">Back</button></div>`,
      (s) => { s.querySelector('#back').onclick = () => back === 'title' ? this.openTitle(G) : (back === 'pause' ? this.openPause(G) : this.close(G)); });
  },

  openSettings(G, back) {
    G.state = 'settings'; this.screen = 'settings';
    this.show(
      `<h1 style="font-size:22px">Settings</h1>
       <div class="shop-item"><div class="info"><div class="name">Sound</div><div class="desc">Engine, effects and ambient tones</div></div><button id="snd">${Audio.muted ? 'OFF' : 'ON'}</button></div>
       <div class="shop-item"><div class="info"><div class="name">Touch controls</div><div class="desc">On-screen buttons (auto-detected)</div></div><button id="tc">${Touch.on ? 'ON' : 'OFF'}</button></div>
       <p class="muted">Best score ${fmt(G.best)}cr. <a id="reset" style="color:#ff6b6b;cursor:pointer;text-decoration:underline">reset</a></p>
       <div class="btnrow"><button id="back" class="btn-primary">Back</button></div>`,
      (s) => {
        s.querySelector('#snd').onclick = () => { Audio.resume(); Audio.setMuted(!Audio.muted); this.openSettings(G, back); };
        s.querySelector('#tc').onclick = () => { Touch.on = !Touch.on; document.body.classList.toggle('touch', Touch.on); Touch.root.classList.toggle('on', Touch.on); Touch.layout(); this.openSettings(G, back); };
        s.querySelector('#reset').onclick = () => { if (confirm('Reset best score?')) { G.best = 0; localStorage.removeItem('escapev_best'); this.openSettings(G, back); } };
        s.querySelector('#back').onclick = () => back === 'title' ? this.openTitle(G) : (back === 'pause' ? this.openPause(G) : this.close(G));
      });
  },

  openPause(G) {
    G.state = 'pause'; this.screen = 'pause';
    const st = Ship.stats, sh = G.ship;
    const dropUnits = Math.min(40, Math.ceil(st.fuelMax - sh.fuel));
    const dropPrice = Math.ceil(dropUnits * 2.6);
    const canDrop = dropUnits > 0 && G.money >= dropPrice;
    const stranded = sh.fuel < 1 && !sh.landed;
    this.show(
      `<h1 style="font-size:24px">Paused</h1>
       <div class="row"><span class="lbl">Score</span><span class="money">${fmt(G.score)}cr</span></div>
       <div class="row"><span class="lbl">Money</span><span class="money">${fmt(G.money)}cr</span></div>
       <div class="row"><span class="lbl">Contracts done</span><span class="val">${Mission.done}</span></div>
       <h2>Distress & Tender</h2>
       <p class="muted">Stranded? A tender can bring fuel anywhere, at a premium. Out of money? Sell an upgrade below or at any station.</p>
       <div class="shop-item"><div class="info"><div class="name">Emergency fuel drop</div><div class="desc">${dropUnits > 0 ? dropUnits + ' units delivered now' : 'Tank full'}</div></div>
         <button id="drop" ${canDrop ? '' : 'disabled'}>${dropUnits > 0 ? dropPrice + 'cr' : 'full'}</button></div>
       <div id="sellbox"></div>
       <div class="btnrow">
         <button id="resume" class="btn-primary">Resume</button>
         <button id="help">Controls</button>
         <button id="settings">Settings</button>
         <button id="abandon" class="btn-bad">Abandon run</button>
       </div>`,
      (s) => {
        // sell-upgrade shortcuts (only ones owned)
        const owned = Upgrades.defs.filter(d => Upgrades.lvl[d.key] > 0);
        s.querySelector('#sellbox').innerHTML = owned.length
          ? owned.map(d => `<div class="shop-item" style="padding:6px 9px"><div class="info"><div class="name" style="font-size:13px">${d.icon} ${esc(d.name)} \u00D7${Upgrades.lvl[d.key]}</div></div><button data-sell="${d.key}" style="font-size:12px">Sell +${Upgrades.sellValue(d.key)}cr</button></div>`).join('')
          : '<p class="muted" style="font-size:12px">No upgrades to sell.</p>';
        s.querySelectorAll('[data-sell]').forEach(el => el.onclick = () => { Upgrades.sell(G, el.dataset.sell); this.openPause(G); });
        s.querySelector('#drop').onclick = () => { const u = Math.min(40, Math.ceil(st.fuelMax - sh.fuel)); const p = Math.ceil(u * 2.6); if (G.money >= p) { G.money -= p; sh.fuel = Math.min(st.fuelMax, sh.fuel + u); Audio.chime(); } this.openPause(G); };
        s.querySelector('#resume').onclick = () => this.close(G);
        s.querySelector('#help').onclick = () => this.openHelp(G, 'pause');
        s.querySelector('#settings').onclick = () => this.openSettings(G, 'pause');
        s.querySelector('#abandon').onclick = () => { if (confirm('Abandon this run? Your score is kept.')) G.endRun('Abandoned'); };
      });
  },

  openMap(G) {
    G.state = 'map'; this.screen = 'map';
    const items = Mission.available.map((m, i) => {
      const tgt = (m.type === 'rescue' && m.stage === 1) ? m.target2 : m.target;
      bodyStateInto(tgt, G.time, TMP);
      const d = len(G.ship.x - TMP.x, G.ship.y - TMP.y);
      const riskCls = m.risk > 3 ? 'danger' : m.risk > 1.2 ? 'risk' : '';
      const sel = (m === Mission.main) ? 'sel' : '';
      return `<div class="list-item ${sel}" data-i="${i}">
        <div style="display:flex;justify-content:space-between;gap:8px">
          <span class="name">${esc(m.title)}</span><span class="money">+${m.reward}cr</span></div>
        <div class="desc muted">${esc(tgt.name)} \u00B7 ${fmtDist(d)} \u00B7 ${esc(svcText(tgt))}
          <span class="pill ${riskCls}">risk ${riskWord(m.risk)}</span></div></div>`;
    }).join('');
    this.show(
      `<h1 style="font-size:22px">Map &amp; Contracts</h1>
       <canvas id="minimap" style="width:100%;height:220px;border:1px solid var(--line);border-radius:8px;background:#05080f;display:block"></canvas>
       <h2>Contracts</h2>
       ${items || '<p class="muted">No contracts on the board.</p>'}
       <h2>Nearby places</h2>
       <div id="places"></div>
       <div class="btnrow"><button id="close" class="btn-primary">Fly</button></div>`,
      (s) => {
        const canvas = s.querySelector('#minimap');
        this.drawMiniMap(canvas, G);
        s.querySelectorAll('.list-item[data-i]').forEach(el => el.onclick = () => {
          Mission.selectMain(G, Mission.available[+el.dataset.i]); this.drawMiniMap(canvas, G);
          s.querySelectorAll('.list-item[data-i]').forEach(x => x.classList.remove('sel')); el.classList.add('sel');
        });
        // nearby places list (stations/landables)
        const places = this.nearbyPlaces(G);
        s.querySelector('#places').innerHTML = places.map((p, i) =>
          `<div class="list-item" data-p="${i}"><div style="display:flex;justify-content:space-between">
            <span class="name">${esc(p.b.name)}</span><span class="muted">${fmtDist(p.d)}</span></div>
            <div class="desc muted">${esc(p.b.typeName || p.b.kind)} \u00B7 g ${(p.b.mu / p.b.radius / p.b.radius).toFixed(0)} \u00B7 ${esc(svcText(p.b))}</div></div>`).join('') || '<p class="muted">Fly closer to reveal places.</p>';
        s.querySelectorAll('.list-item[data-p]').forEach(el => el.onclick = () => { G.setTarget(places[+el.dataset.p].b); this.drawMiniMap(canvas, G); });
        s.querySelector('#close').onclick = () => this.close(G);
      });
  },

  nearbyPlaces(G) {
    const res = []; const seen = new Set();
    const si = Math.round(G.ship.x / CFG.SECTOR), sj = Math.round(G.ship.y / CFG.SECTOR);
    const R = 1 + (Ship.stats ? Ship.stats.scan : 0);
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) {
      for (const bod of Universe.sector(si + a, sj + b).bodies) {
        if (bod.kind === 'star' || seen.has(bod.id)) continue; seen.add(bod.id);
        if (!(bod.services && (bod.services.fuel || bod.services.shop)) && bod.kind !== 'planet') continue;
        bodyStateInto(bod, G.time, TMP); res.push({ b: bod, d: len(G.ship.x - TMP.x, G.ship.y - TMP.y) });
      }
    }
    res.sort((a, b) => a.d - b.d); return res.slice(0, 10);
  },

  drawMiniMap(canvas, G) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth, h = 220;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#05080f'; ctx.fillRect(0, 0, w, h);
    // bounds: ship + mission targets + nearby stars
    const pts = [{ x: G.ship.x, y: G.ship.y }];
    const marks = [];
    for (const m of Mission.available) { const t = (m.type === 'rescue' && m.stage === 1) ? m.target2 : m.target; bodyStateInto(t, G.time, TMP); pts.push({ x: TMP.x, y: TMP.y }); marks.push({ x: TMP.x, y: TMP.y, kind: 'm', main: m === Mission.main, name: t.name }); }
    const si = Math.round(G.ship.x / CFG.SECTOR), sj = Math.round(G.ship.y / CFG.SECTOR);
    const R = 2 + (Ship.stats ? Ship.stats.scan : 0);
    const stars = [];
    for (let a = -R; a <= R; a++) for (let b = -R; b <= R; b++) { const sec = Universe.sector(si + a, sj + b); if (sec.empty) continue; bodyStateInto(sec.star, G.time, TMP); pts.push({ x: TMP.x, y: TMP.y }); stars.push({ x: TMP.x, y: TMP.y, r: sec.star.radius, name: sec.name, sec }); }
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of pts) { minx = Math.min(minx, p.x); miny = Math.min(miny, p.y); maxx = Math.max(maxx, p.x); maxy = Math.max(maxy, p.y); }
    const pad = 40; const sx = (w - pad * 2) / Math.max(1, maxx - minx), sy = (h - pad * 2) / Math.max(1, maxy - miny);
    const sc = Math.min(sx, sy); const ox = (w - (maxx - minx) * sc) / 2 - minx * sc, oy = (h - (maxy - miny) * sc) / 2 - miny * sc;
    const TX = (x) => x * sc + ox, TY = (y) => y * sc + oy;
    // stars + their planets
    for (const st of stars) {
      ctx.fillStyle = 'rgba(255,220,140,0.9)'; ctx.beginPath(); ctx.arc(TX(st.x), TY(st.y), 4, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(120,170,220,0.12)';
      for (const bod of st.sec.bodies) { if (bod.parent === st.sec.star) { ctx.beginPath(); ctx.arc(TX(st.x), TY(st.y), bod.orbit * sc, 0, TAU); ctx.stroke(); } }
      ctx.fillStyle = 'rgba(150,185,215,0.5)'; ctx.font = '9px ui-monospace'; ctx.textAlign = 'center'; ctx.fillText(st.name, TX(st.x), TY(st.y) - 7);
    }
    // mission markers
    for (const mk of marks) {
      ctx.strokeStyle = mk.main ? '#5cd6ff' : '#ffcf5c'; ctx.lineWidth = mk.main ? 2 : 1.3;
      ctx.beginPath(); ctx.arc(TX(mk.x), TY(mk.y), 7, 0, TAU); ctx.stroke();
      if (mk.main) { ctx.strokeStyle = 'rgba(92,214,255,0.5)'; ctx.beginPath(); ctx.moveTo(TX(G.ship.x), TY(G.ship.y)); ctx.lineTo(TX(mk.x), TY(mk.y)); ctx.stroke(); }
    }
    // ship
    ctx.fillStyle = '#eaf4ff'; const shx = TX(G.ship.x), shy = TY(G.ship.y);
    ctx.save(); ctx.translate(shx, shy); ctx.rotate(G.ship.angle);
    ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, -3.5); ctx.lineTo(-4, 3.5); ctx.closePath(); ctx.fill(); ctx.restore();
    ctx.fillStyle = 'rgba(150,185,215,0.6)'; ctx.font = '9px ui-monospace'; ctx.textAlign = 'left';
    ctx.fillText('you', shx + 8, shy + 3);
  },

  openStation(G, body) {
    G.state = 'station'; this.screen = 'station';
    const sv = body.services || {};
    const st = Ship.stats, sh = G.ship;
    const fuelNeed = Math.ceil(st.fuelMax - sh.fuel);
    const hullNeed = Math.ceil(st.hullMax - sh.hull);
    const fuelPrice = 1.4, repairPrice = 2.2;
    const shopHtml = sv.shop ? Upgrades.defs.map(d => {
      const lvl = Upgrades.lvl[d.key], maxed = lvl >= d.max, cost = Upgrades.cost(d.key);
      const can = !maxed && G.money >= cost;
      return `<div class="shop-item"><div class="info">
        <div class="name">${d.icon} ${esc(d.name)} <span class="lvl">${'\u25AE'.repeat(lvl)}${'\u25AF'.repeat(d.max - lvl)}</span></div>
        <div class="desc">${esc(d.desc(lvl + 1 > d.max ? lvl : lvl + 1))}</div></div>
        <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end">
        <button data-buy="${d.key}" ${can ? '' : 'disabled'}>${maxed ? 'MAX' : 'Buy ' + cost + 'cr'}</button>
        ${lvl > 0 ? `<button data-sell="${d.key}" style="font-size:11px;padding:3px 8px">Sell +${Upgrades.sellValue(d.key)}cr</button>` : ''}
        </div></div>`;
    }).join('') : '<p class="muted">No outfitter here \u2014 fuel and repairs only.</p>';
    this.show(
      `<h1 style="font-size:22px">${esc(body.station || 'Station')} <span class="muted" style="font-size:13px">\u00B7 ${esc(body.name)}</span></h1>
       <div class="row"><span class="lbl">Money</span><span class="money">${fmt(G.money)}cr</span></div>
       <h2>Services</h2>
       <div class="shop-item"><div class="info"><div class="name">Refuel</div><div class="desc">${fuelNeed > 0 ? fuelNeed + ' units @ ' + fuelPrice + 'cr' : 'Tank full'}</div></div>
         <button id="fuel" ${sv.fuel && fuelNeed > 0 && G.money > 0 ? '' : 'disabled'}>${sv.fuel ? 'Fill ' + Math.min(G.money, Math.ceil(fuelNeed * fuelPrice)) + 'cr' : 'n/a'}</button></div>
       <div class="shop-item"><div class="info"><div class="name">Repair hull</div><div class="desc">${hullNeed > 0 ? hullNeed + ' pts @ ' + repairPrice + 'cr' : 'Hull intact'}</div></div>
         <button id="repair" ${sv.repair && hullNeed > 0 && G.money > 0 ? '' : 'disabled'}>${sv.repair ? 'Repair ' + Math.min(G.money, Math.ceil(hullNeed * repairPrice)) + 'cr' : 'n/a'}</button></div>
       <h2>Outfitter</h2>
       ${shopHtml}
       <div class="btnrow"><button id="launch" class="btn-primary">\u25B2 Launch</button></div>`,
      (s) => {
        s.querySelector('#fuel').onclick = () => { this.buyFuel(G, fuelPrice); this.openStation(G, body); };
        s.querySelector('#repair').onclick = () => { this.buyRepair(G, repairPrice); this.openStation(G, body); };
        s.querySelectorAll('[data-buy]').forEach(el => el.onclick = () => { Upgrades.buy(G, el.dataset.buy); this.openStation(G, body); });
        s.querySelectorAll('[data-sell]').forEach(el => el.onclick = () => { Upgrades.sell(G, el.dataset.sell); this.openStation(G, body); });
        s.querySelector('#launch').onclick = () => this.close(G);
      });
  },
  buyFuel(G, price) {
    const st = Ship.stats, sh = G.ship;
    const need = st.fuelMax - sh.fuel; if (need <= 0) return;
    const afford = Math.min(need, G.money / price);
    sh.fuel += afford; G.money -= afford * price; G.money = Math.max(0, Math.round(G.money)); Audio.blip(640, 0.05);
  },
  buyRepair(G, price) {
    const st = Ship.stats, sh = G.ship;
    const need = st.hullMax - sh.hull; if (need <= 0) return;
    const afford = Math.min(need, G.money / price);
    sh.hull += afford; G.money -= afford * price; G.money = Math.max(0, Math.round(G.money)); Audio.blip(640, 0.05);
  },

  openGameOver(G, reason) {
    this.screen = 'dead';
    const record = G.score >= G.best && G.score > 0;
    this.show(
      `<h1 style="font-size:26px;color:#ff9f6b">Ship lost</h1>
       <p class="muted">${esc(reason || 'The run has ended.')}</p>
       <div class="scorebig">${fmt(G.score)}cr</div>
       <div class="row"><span class="lbl">Best</span><span class="val">${fmt(G.best)}cr ${record ? '<span class="tag">\u2605 NEW BEST</span>' : ''}</span></div>
       <div class="row"><span class="lbl">Contracts completed</span><span class="val">${Mission.done}</span></div>
       <div class="btnrow"><button id="again" class="btn-primary">\u25B6 Fly again</button><button id="title2">Title</button></div>`,
      (s) => {
        s.querySelector('#again').onclick = () => { Audio.resume(); G.newRun(); };
        s.querySelector('#title2').onclick = () => this.openTitle(G);
      });
  },
};
function keyRow(k, d) { return `<tr><td class="k"><span class="kbd">${k}</span></td><td class="d">${d}</td></tr>`; }
function svcText(b) {
  const s = b.services || {}; const parts = [];
  if (s.fuel) parts.push('fuel'); if (s.repair) parts.push('repair'); if (s.shop) parts.push('upgrades');
  if (!parts.length) return b.landable ? 'landable' : 'no landing';
  return parts.join(', ');
}
function riskWord(r) { return r > 3 ? 'high' : r > 1.2 ? 'med' : 'low'; }

/* ===================== 10c. GUIDE — flight guidance ==================== */
// Two systems: PRIMARY (travel across the system, relative to the star) draws
// the coast path with time marks and how it meets the target; SECONDARY (close
// to a body, relative to the strongest-gravity body) shows peri/apoapsis, the
// landing/impact verdict, and prograde/retrograde. Everything is drawn where
// the player is looking, nothing jumps.
const Guide = {
  W2S(x, y) { return [Camera.w2sx(x), Camera.w2sy(y)]; },

  draw(ctx, G) {
    if (!G.ship.alive || !G.pred || G.ship.landed) return;
    const p = G.pred, sh = G.ship;
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    this.drawPath(ctx, p, G);
    this.drawTicks(ctx, p);
    this.drawPeriApo(ctx, G, p);
    this.drawIntercept(ctx, G, p);
    this.drawImpact(ctx, G, p);
    this.drawVectors(ctx, G);
    ctx.restore();
  },

  drawPath(ctx, p, G) {
    const pts = p.pts; if (pts.length < 2) return;
    // Anchor the line to the live ship so it's always attached (prediction is
    // recomputed at ~30 Hz, so pts[0] can trail the ship slightly).
    const ax = Camera.w2sx(G.ship.x), ay = Camera.w2sy(G.ship.y);
    // base line (whole future, dim) then a brighter near-future head
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(92,214,255,0.26)';
    ctx.beginPath(); ctx.moveTo(ax, ay);
    for (let i = 0; i < pts.length; i++) ctx.lineTo(Camera.w2sx(pts[i].x), Camera.w2sy(pts[i].y));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(122,226,255,0.9)'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(ax, ay);
    const headT = Math.min(p.endT, 8);
    for (let i = 0; i < pts.length; i++) {
      ctx.lineTo(Camera.w2sx(pts[i].x), Camera.w2sy(pts[i].y));
      if (pts[i].t > headT) break;
    }
    ctx.stroke();
  },

  drawTicks(ctx, p) {
    const endT = p.endT; if (endT < 2) return;
    const interval = endT > 120 ? 30 : endT > 50 ? 15 : endT > 18 ? 5 : 2;
    ctx.fillStyle = '#9fdcff'; ctx.font = '10px ui-monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    let next = interval;
    for (let i = 1; i < p.pts.length; i++) {
      if (p.pts[i].t >= next) {
        const sx = Camera.w2sx(p.pts[i].x), sy = Camera.w2sy(p.pts[i].y);
        ctx.beginPath(); ctx.arc(sx, sy, 2.4, 0, TAU); ctx.fill();
        if (next % (interval * 2) === 0 || interval >= 15) { ctx.fillStyle = 'rgba(159,220,255,0.7)'; ctx.fillText(next + 's', sx, sy - 9); ctx.fillStyle = '#9fdcff'; }
        next += interval;
      }
    }
  },

  drawPeriApo(ctx, G, p) {
    const z = Camera.zoom;
    if (p.peri && p.peri.t > 0.4) this.mark(ctx, p.peri.x, p.peri.y, '#5cd6ff', 'Pe', fmtDist(Math.max(0, p.peri.alt)));
    if (p.apo && p.apo.t > 0.4) this.mark(ctx, p.apo.x, p.apo.y, '#b89cff', 'Ap', fmtDist(Math.max(0, p.apo.alt)));
  },
  mark(ctx, wx, wy, color, tag, sub) {
    const sx = Camera.w2sx(wx), sy = Camera.w2sy(wy);
    if (sx < -40 || sx > Camera.vw + 40 || sy < -40 || sy > Camera.vh + 40) return;
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(sx - 4, sy); ctx.lineTo(sx + 4, sy); ctx.moveTo(sx, sy - 4); ctx.lineTo(sx, sy + 4); ctx.stroke();
    ctx.beginPath(); ctx.arc(sx, sy, 3.2, 0, TAU); ctx.stroke();
    ctx.font = '10px ui-monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(tag + ' ' + sub, sx + 7, sy);
  },

  // How the primary path meets the target: show a ghost of the target where it
  // will be at closest approach, plus the ETA and the gap.
  drawIntercept(ctx, G, p) {
    const t = G.targetBody, c = p.closest; if (!t || !c) return;
    const [mx, my] = this.W2S(c.x, c.y);
    const [gx, gy] = this.W2S(c.tx, c.ty);
    const gr = Math.max(3, t.radius * Camera.zoom);
    ctx.save();
    ctx.setLineDash([3, 3]); ctx.strokeStyle = 'rgba(255,207,92,0.6)';
    ctx.beginPath(); ctx.arc(gx, gy, gr, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(gx, gy); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffcf5c';
    ctx.beginPath(); ctx.moveTo(mx, my - 4); ctx.lineTo(mx + 4, my); ctx.lineTo(mx, my + 4); ctx.lineTo(mx - 4, my); ctx.closePath(); ctx.fill();
    ctx.font = '10px ui-monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const mid = [(mx + gx) / 2, (my + gy) / 2];
    ctx.fillText('ETA ' + c.t.toFixed(0) + 's', mid[0] + 6, mid[1]);
    ctx.fillText('gap ' + fmtDist(Math.max(0, c.gap)), mid[0] + 6, mid[1] + 12);
    ctx.restore();
  },

  drawImpact(ctx, G, p) {
    const im = p.impact; if (!im) return;
    const [ix, iy] = this.W2S(im.x, im.y);
    const safe = Ship.stats.landSafe, risk = Ship.stats.landRisk;
    const verdict = im.speed <= safe ? 'SAFE' : im.speed <= risk ? 'RISKY' : 'FATAL';
    const color = im.speed <= safe ? '#67e0a3' : im.speed <= risk ? '#ffcf5c' : '#ff6b6b';
    const warn = G.impactSoon;
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = warn ? 2.4 : 1.6;
    ctx.globalAlpha = warn ? (0.6 + 0.4 * Math.sin(G.now * 0.012)) : 0.9;
    const r = warn ? 9 : 6;
    ctx.beginPath(); ctx.arc(ix, iy, r, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ix - r - 3, iy); ctx.lineTo(ix + r + 3, iy); ctx.moveTo(ix, iy - r - 3); ctx.lineTo(ix, iy + r + 3); ctx.stroke();
    ctx.globalAlpha = 1;
    // Label the impact only when meaningfully near — no alarms across the system.
    if (im.t < 25 || warn) {
      ctx.fillStyle = color; ctx.font = (warn ? 'bold ' : '') + '11px ui-monospace';
      ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillText(verdict + '  ' + im.t.toFixed(1) + 's  ' + Math.round(im.speed) + ' m/s', ix + r + 5, iy - 2);
    }
    ctx.restore();
  },

  // Prograde / retrograde reticles around the ship, in the active reference
  // frame — matches the "rel <body>" readout in the HUD.
  drawVectors(ctx, G) {
    const sh = G.ship, ref = G.dominant.body;
    let rvx = sh.vx, rvy = sh.vy;
    if (ref) { bodyStateInto(ref, G.time, TMP); rvx -= TMP.vx; rvy -= TMP.vy; }
    const sp = len(rvx, rvy);
    const [sx, sy] = this.W2S(sh.x, sh.y);
    const base = Math.max(26, CFG.SHIP_LEN * Camera.zoom * 1.4);
    if (sp > 0.4) {
      const ux = rvx / sp, uy = rvy / sp;
      // velocity vector line
      ctx.strokeStyle = 'rgba(255,207,92,0.45)'; ctx.lineWidth = 1.2;
      const vl = clamp(sp * Camera.zoom * 1.2, 10, 120);
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + ux * vl, sy + uy * vl); ctx.stroke();
      // prograde marker
      this.reticle(ctx, sx + ux * base, sy + uy * base, '#ffd257', 'pro');
      // retrograde marker
      this.reticle(ctx, sx - ux * base, sy - uy * base, 'rgba(255,210,87,0.5)', 'retro');
    }
  },
  reticle(ctx, x, y, color, kind) {
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.arc(x, y, 5, 0, TAU); ctx.stroke();
    if (kind === 'pro') {
      ctx.beginPath(); ctx.arc(x, y, 1.3, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x - 5, y); ctx.lineTo(x - 9, y); ctx.moveTo(x + 5, y); ctx.lineTo(x + 9, y); ctx.moveTo(x, y - 5); ctx.lineTo(x, y - 9); ctx.stroke();
    } else {
      ctx.beginPath(); ctx.moveTo(x - 3.3, y - 3.3); ctx.lineTo(x + 3.3, y + 3.3); ctx.moveTo(x + 3.3, y - 3.3); ctx.lineTo(x - 3.3, y + 3.3); ctx.stroke();
    }
  },

  // screen-space: target reticle on body, or an edge arrow + readout when off
  drawScreen(ctx, G) {
    const t = G.targetBody; if (!t || !G.ship.alive) return;
    bodyStateInto(t, G.time, TMP);
    const sx = Camera.w2sx(TMP.x), sy = Camera.w2sy(TMP.y);
    const onScreen = sx > -20 && sx < Camera.vw + 20 && sy > -20 && sy < Camera.vh + 20;
    ctx.save();
    if (onScreen) {
      const R = Math.max(12, t.radius * Camera.zoom + 10);
      ctx.strokeStyle = '#5cd6ff'; ctx.lineWidth = 1.5; ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.arc(sx, sy, R, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      // corner ticks
      for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; const c = Math.cos(a), s = Math.sin(a); ctx.beginPath(); ctx.moveTo(sx + c * R, sy + s * R); ctx.lineTo(sx + c * (R + 5), sy + s * (R + 5)); ctx.stroke(); }
    } else {
      const cx = Camera.vw / 2, cy = Camera.vh / 2;
      const a = Math.atan2(sy - cy, sx - cx);
      const rad = Math.min(Camera.vw, Camera.vh) / 2 - 54;
      const ex = cx + Math.cos(a) * rad, ey = cy + Math.sin(a) * rad;
      ctx.translate(ex, ey);
      ctx.save(); ctx.rotate(a); ctx.fillStyle = '#5cd6ff';
      ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-7, -7); ctx.lineTo(-7, 7); ctx.closePath(); ctx.fill(); ctx.restore();
      const d = len(G.ship.x - TMP.x, G.ship.y - TMP.y) - t.radius;
      ctx.fillStyle = '#9fdcff'; ctx.font = '11px ui-monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const lx = clamp(ex, 50, Camera.vw - 50), ly = clamp(ey + (Math.sin(a) > 0 ? -16 : 16), 30, Camera.vh - 30);
      ctx.fillText(t.name + '  ' + fmtDist(Math.max(0, d)), lx, ly);
    }
    ctx.restore();
  },
};
const HUD = { topRightH: 0, topRightBottom: 0, update(G) { HUDImpl.update(G); } };

window.GAME = { CFG, Universe, Physics, bodyPos, Ship, Camera, Input, Render, Game, Fx };
addEventListener('DOMContentLoaded', () => Game.init());
