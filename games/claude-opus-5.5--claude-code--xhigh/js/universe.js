/* Escape-V — procedural universe.
 * Galaxy: an endless grid of star systems around the home system at (0,0);
 *         depth (light-years from home) drives danger and reward.
 * System: a star (or two, or a black hole), planets on circular orbits, moons,
 *         stations, survey sites and asteroid belts. Everything is generated
 *         from a seed, so a system is identical every time it is visited. */
(function (EV) {
  'use strict';
  const { RNG, hashInts, clamp, TAU } = EV.U;

  // ---------------------------------------------------------------- names
  const SYL_A = ['ka', 've', 'lo', 'mi', 'tor', 'an', 'sel', 'ru', 'dra', 'is', 'ne', 'ost', 'qua', 'ber', 'ly', 'thi', 'cor', 'ze', 'pha', 'vin', 'gal', 'ea', 'mor', 'tu', 'xi', 'rho', 'sa', 'el', 'ko', 'nym'];
  const SYL_B = ['ra', 'nis', 'ta', 'lon', 'mir', 'dor', 'sa', 'ven', 'thea', 'ris', 'cus', 'ne', 'la', 'rax', 'ion', 'del', 'por', 'ka', 'vi', 'sto', 'mar', 'zen', 'bel', 'ix'];
  const GREEK = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta', 'Kappa', 'Lambda', 'Sigma', 'Tau', 'Omicron'];
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  // syllable soup occasionally lands on a famous name; skip those
  const RESERVED = new Set(['Mordor', 'Tatooine', 'Vulcan', 'Arrakis', 'Krypton', 'Gallifrey', 'Hoth', 'Naboo', 'Endor', 'Dagobah', 'Kobol', 'Caprica', 'Romulus', 'Pandora', 'Solaris', 'Terminus', 'Trantor', 'Corus', 'Gondor', 'Rohan', 'Narnia']);

  function makeName(rng, used) {
    for (let tries = 0; tries < 40; tries++) {
      let n = rng.pick(SYL_A) + rng.pick(SYL_B);
      if (rng.chance(0.35)) n += rng.pick(['', 'a', 'o', 'is', 'en', 'ar']);
      n = cap(n);
      if (n.length >= 4 && !RESERVED.has(n) && !(used && used.has(n))) { if (used) used.add(n); return n; }
    }
    return cap(rng.pick(SYL_A) + rng.pick(SYL_B)) + rng.int(2, 9);
  }

  // ---------------------------------------------------------------- star types
  // mu = G*M in m^3/s^2. heatR: radius where heat damage begins.
  const STAR_TYPES = {
    yellow: { label: 'Yellow dwarf', R: 700, mu: 6.0e8, heatR: 2200, color: '#ffe3a0', glow: '#ffcf6a' },
    red: { label: 'Red dwarf', R: 480, mu: 3.6e8, heatR: 1150, color: '#ff9c72', glow: '#ff6e45' },
    white: { label: 'White dwarf', R: 140, mu: 4.6e8, heatR: 1000, color: '#eef3ff', glow: '#b9ccff' },
    blue: { label: 'Blue giant', R: 1250, mu: 1.1e9, heatR: 5200, color: '#b4d0ff', glow: '#7aa6ff' },
    binary: { label: 'Binary pair', R: 520, mu: 8.0e8, heatR: 1500, color: '#ffd9a0', glow: '#ffb46a' },
    pulsar: { label: 'Pulsar', R: 55, mu: 5.0e8, heatR: 700, color: '#e3d8ff', glow: '#a58bff' },
    blackhole: { label: 'Black hole', R: 80, mu: 1.5e9, heatR: 1900, color: '#000000', glow: '#ffae6a' },
  };

  // ---------------------------------------------------------------- body types
  const PLANET_TYPES = {
    lava: { label: 'Lava world', R: [90, 160], g: [6, 10], rough: 0.05, colors: ['#5e2f24', '#2b1511', '#94503a'], hot: true },
    rocky: { label: 'Rocky world', R: [130, 250], g: [7, 13], rough: 0.055, colors: ['#857a6d', '#37312b', '#b5a893'] },
    ocean: { label: 'Ocean world', R: [160, 250], g: [8, 12], rough: 0.022, colors: ['#3f6f8e', '#18303f', '#7fb2c9'], atmo: '#6fb6ff' },
    desert: { label: 'Desert world', R: [110, 220], g: [5, 11], rough: 0.04, colors: ['#a98556', '#4a3823', '#d6b27c'], atmo: '#e3b980' },
    ice: { label: 'Ice world', R: [90, 200], g: [4, 8], rough: 0.03, colors: ['#a9c4cf', '#3d5560', '#e2f0f5'] },
    gas: { label: 'Gas giant', R: [400, 640], g: [16, 26], rough: 0, colors: ['#c29c68', '#5c4630', '#e5c792'], gas: true },
    gasblue: { label: 'Ice giant', R: [360, 560], g: [14, 22], rough: 0, colors: ['#6f97b8', '#273c52', '#a9c9e2'], gas: true },
  };
  const MOON_TYPES = {
    rock: { label: 'Rocky moon', R: [42, 95], g: [1.6, 3.6], rough: 0.08, colors: ['#8c8883', '#3a3836', '#bdb9b2'] },
    ice: { label: 'Ice moon', R: [40, 90], g: [1.2, 3.0], rough: 0.05, colors: ['#bccfd6', '#4c5c63', '#eef8fb'] },
    lava: { label: 'Volcanic moon', R: [45, 85], g: [2.0, 4.0], rough: 0.07, colors: ['#6b3b2b', '#2c1712', '#a35a3d'], hot: true },
    crystal: { label: 'Crystal moon', R: [38, 70], g: [1.5, 3.2], rough: 0.09, colors: ['#6fb7b0', '#244744', '#b7efe8'] },
  };

  // ---------------------------------------------------------------- galaxy
  class Galaxy {
    constructor(seed) {
      this.seed = seed >>> 0;
      this.cache = new Map();
    }

    /** System descriptor in a 1-ly grid cell, or null when the cell is empty. */
    cell(cx, cy) {
      const key = `${cx},${cy}`;
      if (this.cache.has(key)) return this.cache.get(key);
      const seed = hashInts(this.seed, cx, cy, 77);
      const rng = new RNG(seed);
      let desc = null;
      const home = cx === 0 && cy === 0;
      if (home || rng.chance(0.6)) {
        const x = home ? 0 : cx + rng.range(-0.32, 0.32);
        const y = home ? 0 : cy + rng.range(-0.32, 0.32);
        const depth = Math.hypot(x, y);
        const type = home ? 'yellow' : rng.weighted([
          [3, 'yellow'], [3, 'red'],
          [depth > 0.8 ? 1.2 : 0, 'white'],
          [depth > 1.5 ? 1.2 : 0, 'blue'],
          [depth > 1.8 ? 1.5 : 0, 'binary'],
          [depth > 2.8 ? 1.0 : 0, 'pulsar'],
          [depth > 4.5 ? 0.9 : 0, 'blackhole'],
        ]);
        const typeDanger = { yellow: 0, red: 0, white: 0.5, blue: 1, binary: 1, pulsar: 1.5, blackhole: 2 }[type];
        desc = {
          key, cx, cy, x, y, depth, seed, type,
          name: home ? null : makeName(new RNG(seed ^ 0x5bd1), null) + (rng.chance(0.3) ? ' ' + rng.pick(GREEK) : ''),
          danger: clamp(Math.round(1 + depth / 1.6 + typeDanger), 1, 5),
          home,
        };
      }
      this.cache.set(key, desc);
      return desc;
    }

    /** Systems within `range` ly of desc, nearest first. */
    neighbors(desc, range) {
      const out = [];
      const r = Math.ceil(range) + 1;
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          const d = this.cell(desc.cx + dx, desc.cy + dy);
          if (!d || d === desc) continue;
          const dist = Math.hypot(d.x - desc.x, d.y - desc.y);
          if (dist <= range) out.push({ desc: d, dist });
        }
      }
      out.sort((a, b) => a.dist - b.dist);
      return out;
    }
  }

  // ---------------------------------------------------------------- system
  function makeTerrain(rng, R, rough) {
    if (!rough) return null;
    const ks = [];
    const as = [];
    const ps = [];
    const modes = [2, 3, 5, 7, 11, 17, 23, 31, 43, 59];
    let total = 0;
    for (const k of modes) {
      const a = rng.range(0.4, 1.0) / Math.pow(k, 0.75);
      ks.push(k); as.push(a); ps.push(rng.range(0, TAU));
      total += a;
    }
    const scale = (rough * R) / total;
    for (let i = 0; i < as.length; i++) as[i] *= scale;
    return { k: ks, a: as, p: ps, max: rough * R };
  }

  /** Builds a body record. Orbits are circular around `parent` (-1 = barycentre). */
  function makeBody(sys, o) {
    const b = Object.assign({
      i: sys.bodies.length, parent: -1, dist: 0, omega: 0, phase: 0,
      soi: 0, landable: false, terrain: null, flats: [], children: [],
      stations: [], sites: [], rings: null, radBelt: null, beam: null,
    }, o);
    b.g = b.mu / (b.R * b.R);
    sys.bodies.push(b);
    if (b.parent >= 0) sys.bodies[b.parent].children.push(b.i);
    return b;
  }

  /** Surface radius at body-frame angle `ang` (terrain + flattened pads). */
  function surfaceR(b, ang) {
    const t = b.terrain;
    if (!t) return b.R;
    let h = 0;
    for (let j = 0; j < t.k.length; j++) h += t.a[j] * Math.sin(t.k[j] * ang + t.p[j]);
    for (const f of b.flats) {
      let d = Math.abs(EV.U.wrapAngle(ang - f.ang));
      if (d < f.half * 2.2) {
        const w = d <= f.half ? 1 : 1 - EV.U.smoothstep(f.half, f.half * 2.2, d);
        h = h + (f.h - h) * w;
      }
    }
    return b.R + h;
  }

  function addFlat(b, ang, halfMeters) {
    const half = halfMeters / b.R;
    const f = { ang, half, h: 0 };
    // pad height = raw terrain height at its centre (computed before flats exist)
    const saved = b.flats;
    b.flats = [];
    f.h = surfaceR(b, ang) - b.R;
    b.flats = saved;
    b.flats.push(f);
    return f;
  }

  /** Picks an angle on body b at least `sep` radians from existing flats. */
  function freeAngle(rng, b, sep) {
    for (let tries = 0; tries < 50; tries++) {
      const a = rng.range(-Math.PI, Math.PI);
      if (b.flats.every((f) => Math.abs(EV.U.wrapAngle(a - f.ang)) > sep + f.half * 2.2)) return a;
    }
    return rng.range(-Math.PI, Math.PI);
  }

  const STATION_SUFFIX = ['Port', 'Station', 'Outpost', 'Depot', 'Landing', 'Works', 'Base', 'Relay Yard', 'Rest'];
  const KEEPERS = ['Ada Okonkwo', 'Bram Holt', 'Cyra Lindqvist', 'Dov Ferreira', 'Esme Tal', 'Faro Quint', 'Gil Amari', 'Hana Brecht',
    'Ivo Mensah', 'Juno Okafor', 'Kit Sorensen', 'Lio Varga', 'Mags Pellow', 'Nico Ruiz', 'Odile Fenn', 'Pim Achterberg',
    'Quill Moreau', 'Rasa Ilunga', 'Sol Petrakis', 'Tove Ng', 'Uma Castell', 'Vik Dunmore', 'Wren Ayodele', 'Yara Coelho'];
  const MOODS = ['cheerful', 'gruff', 'tired', 'nervous', 'poetic', 'bureaucratic'];

  function addStation(sys, rng, b, opts) {
    opts = opts || {};
    const ang = opts.ang !== undefined ? opts.ang : freeAngle(rng, b, 0.5);
    addFlat(b, ang, 30);
    const depth = sys.depth;
    const st = {
      id: `${sys.key}#st${sys.stations.length}`,
      name: opts.name || `${b.name} ${rng.pick(STATION_SUFFIX)}`,
      body: b.i, ang,
      fuelPrice: Math.round(EV.CFG.ECON.fuelPrice * (1 + 0.12 * depth) * rng.range(0.85, 1.3) * 10) / 10,
      repairPrice: Math.round(EV.CFG.ECON.repairPrice * (1 + 0.1 * depth) * rng.range(0.85, 1.25) * 10) / 10,
      repair: opts.repair !== undefined ? opts.repair : rng.chance(0.8),
      shipyard: opts.shipyard !== undefined ? opts.shipyard : rng.chance(0.45),
      shop: [],
      keeper: { name: rng.pick(KEEPERS), mood: rng.pick(MOODS) },
    };
    if (st.shipyard) {
      const ids = EV.Upgrades.LIST.map((u) => u.id);
      rng.shuffle(ids);
      st.shop = opts.shop || ids.slice(0, rng.int(4, 7));
    }
    sys.stations.push(st);
    b.stations.push(sys.stations.length - 1);
    return st;
  }

  function addSites(sys, rng, b, n) {
    for (let j = 0; j < n; j++) {
      const ang = freeAngle(rng, b, 0.45);
      addFlat(b, ang, 20);
      sys.sites.push({ id: `${sys.key}#site${sys.sites.length}`, body: b.i, ang, used: false });
      b.sites.push(sys.sites.length - 1);
    }
  }

  /** Creates a planet with moons. Returns the planet. */
  function makePlanet(sys, rng, typeKey, a, k, gScale, used, opts) {
    opts = opts || {};
    const T = PLANET_TYPES[typeKey];
    const R = opts.R || rng.range(T.R[0], T.R[1]) * Math.sqrt(k);
    const g = opts.g || rng.range(T.g[0], T.g[1]) * gScale;
    const p = makeBody(sys, {
      kind: 'planet', type: typeKey, label: T.label, name: opts.name || makeName(rng, used),
      R, mu: g * R * R, dist: a, phase: opts.phase !== undefined ? opts.phase : rng.range(0, TAU),
      colors: T.colors, atmo: T.atmo || null, hot: !!T.hot, gas: !!T.gas,
      landable: !T.gas,
    });
    p.terrain = makeTerrain(rng, R, T.rough);
    if (T.gas) {
      p.bands = [];
      const nb = rng.int(5, 9);
      for (let j = 0; j < nb; j++) p.bands.push({ y: rng.range(-1, 1), h: rng.range(0.05, 0.22), c: rng.chance(0.5) ? T.colors[2] : T.colors[1], a: rng.range(0.15, 0.4) });
      if (rng.chance(0.55)) p.rings = { r1: R * rng.range(1.25, 1.4), r2: R * rng.range(1.6, 1.95), color: T.colors[2] };
      if (opts.radBelt || (sys.depth > 0.5 && rng.chance(0.45))) p.radBelt = { r1: R * 1.35, r2: R * 2.3 };
    }
    // moons
    const nMoons = opts.moons !== undefined ? opts.moons : T.gas ? rng.int(1, 3) : rng.weighted([[5, 0], [4, 1], [1.5, 2]]);
    let d = R * (T.gas ? 2.0 : 1.8);
    const moons = [];
    for (let j = 0; j < nMoons; j++) {
      const mt = (opts.moonTypes && opts.moonTypes[j]) || rng.weighted([[4, 'rock'], [3, 'ice'], [sys.depth > 1 ? 1.5 : 0.4, 'lava'], [sys.depth > 2 ? 1 : 0, 'crystal']]);
      const MT = MOON_TYPES[mt];
      const mR = rng.range(MT.R[0], MT.R[1]);
      const mg = rng.range(MT.g[0], MT.g[1]) * Math.sqrt(gScale);
      const mSoi = Math.max(mR * 3.4, 170);
      d += mSoi * 1.1;
      const m = makeBody(sys, {
        kind: 'moon', type: mt, label: MT.label, name: makeName(rng, used), parent: p.i,
        R: mR, mu: mg * mR * mR, dist: d, phase: rng.range(0, TAU),
        colors: MT.colors, hot: !!MT.hot, landable: true, soi: mSoi,
        retro: sys.depth > 2 && rng.chance(0.15),
      });
      m.terrain = makeTerrain(rng, mR, MT.rough);
      moons.push(m);
      d += mSoi * 1.1 + rng.range(40, 180);
    }
    const lastMoon = moons[moons.length - 1];
    const need = lastMoon ? (lastMoon.dist + lastMoon.soi) / (EV.CFG.SOI_CORE - 0.03) : 0;
    p.soi = Math.max(R * (T.gas ? 5.2 : 5.6), need);
    for (const m of moons) {
      m.omega = Math.sqrt(p.mu / (m.dist ** 3)) * (m.retro ? -1 : 1);
    }
    return p;
  }

  function finishPlanetOrbits(sys) {
    const muC = sys.muCentral;
    for (const i of sys.planets) {
      const p = sys.bodies[i];
      p.omega = Math.sqrt(muC / (p.dist ** 3));
    }
    const last = sys.bodies[sys.planets[sys.planets.length - 1]];
    sys.radius = last.dist + last.soi;
    sys.edgeR = sys.radius * 1.25;
  }

  function addBelt(sys, rng, r1, r2, n) {
    const rocks = [];
    for (let j = 0; j < n; j++) rocks.push({ r: rng.range(r1, r2), ang: rng.range(-Math.PI, Math.PI), size: rng.range(5, 20), alive: true, spin: rng.range(-1, 1), shape: rng.int(0, 1e6) });
    rocks.sort((a, b) => a.ang - b.ang);
    const rm = (r1 + r2) / 2;
    const belt = { r1, r2, omega: Math.sqrt(sys.muCentral / rm ** 3), rocks, bins: null, nb: 180 };
    buildBeltBins(belt);
    sys.belts.push(belt);
  }

  /** Angular bins (in the belt's rotating frame) for fast collision lookup. */
  function buildBeltBins(belt) {
    belt.bins = Array.from({ length: belt.nb }, () => []);
    belt.rocks.forEach((r, idx) => {
      if (!r.alive) return;
      const bi = Math.floor(((r.ang + Math.PI) / TAU) * belt.nb) % belt.nb;
      belt.bins[bi].push(idx);
    });
  }

  function newSystem(desc) {
    return {
      key: desc.key, desc, name: desc.name, depth: desc.depth, seed: desc.seed,
      bodies: [], stars: [], planets: [], stations: [], sites: [], belts: [], objects: [],
      muCentral: 0, radius: 0, edgeR: 0, gateway: -1,
    };
  }

  function makeStars(sys, rng, type, k) {
    const S = STAR_TYPES[type];
    const massScale = k * k * k * rng.range(0.88, 1.12);
    if (type === 'binary') {
      const muT = S.mu * massScale;
      const q = rng.range(0.45, 0.8);  // mass ratio of the companion
      const mu1 = muT / (1 + q);
      const mu2 = muT - mu1;
      const sep = rng.range(2300, 2900) * k;
      const omega = Math.sqrt(muT / sep ** 3);
      const ph = rng.range(0, TAU);
      const a = makeBody(sys, { kind: 'star', type: 'yellow', label: 'Primary star', name: sys.name + ' A', R: S.R * k, mu: mu1, dist: sep * q / (1 + q), omega, phase: ph, colors: [STAR_TYPES.yellow.color], glow: STAR_TYPES.yellow.glow, heatR: S.heatR * k });
      const b = makeBody(sys, { kind: 'star', type: 'red', label: 'Companion star', name: sys.name + ' B', R: S.R * 0.7 * k, mu: mu2, dist: sep / (1 + q), omega, phase: ph + Math.PI, colors: [STAR_TYPES.red.color], glow: STAR_TYPES.red.glow, heatR: S.heatR * 0.7 * k });
      sys.stars.push(a.i, b.i);
      sys.muCentral = muT;
      sys.innerR = sep * 2.6;
    } else {
      const s = makeBody(sys, {
        kind: 'star', type, label: S.label, name: sys.name, R: S.R * (type === 'blackhole' || type === 'pulsar' ? 1 : k), mu: S.mu * massScale,
        colors: [S.color], glow: S.glow, heatR: S.heatR * k,
      });
      if (type === 'pulsar') s.beam = { omega: rng.range(0.35, 0.6) * (rng.chance(0.5) ? 1 : -1), width: 0.07, range: 0 };
      if (type === 'blackhole') s.disk = { r1: s.R * 2.2, r2: s.R * 9 };
      sys.stars.push(s.i);
      sys.muCentral = s.mu;
      sys.innerR = Math.max(s.heatR * 1.35, s.R * 3);
    }
  }

  // ----- home system: hand-shaped so a new pilot learns in a safe place -----
  function generateHome(desc, runSeed) {
    const rng = new RNG(hashInts(runSeed, 4242));
    const sys = newSystem(desc);
    const used = new Set();
    sys.name = desc.name = makeName(rng, used);
    makeStars(sys, rng, 'yellow', 1);
    // 1: hot inner world, 2: home world with a gentle moon, 3: cold world, 4: gas giant
    const p1 = makePlanet(sys, rng, 'lava', 0, 1, 1, used, { moons: 0, R: rng.range(105, 125), g: rng.range(6.5, 7.5) });
    const p2 = makePlanet(sys, rng, rng.pick(['rocky', 'ocean']), 0, 1, 1, used, { moons: 1, R: rng.range(195, 210), g: 10, moonTypes: ['rock'] });
    const p3 = makePlanet(sys, rng, rng.pick(['ice', 'desert']), 0, 1, 1, used, { moons: rng.chance(0.5) ? 1 : 0, R: rng.range(140, 170), g: rng.range(5.5, 7) });
    const g4 = makePlanet(sys, rng, 'gas', 0, 1, 1, used, { moons: 2, R: rng.range(470, 530), g: rng.range(17, 20), moonTypes: ['ice', 'rock'], radBelt: false });
    p1.dist = rng.range(3200, 3450);
    p2.dist = p1.dist + p1.soi + p2.soi + rng.range(1200, 1500);
    p3.dist = p2.dist + p2.soi + p3.soi + rng.range(1400, 1800);
    g4.dist = p3.dist + p3.soi + g4.soi + rng.range(1800, 2300);
    sys.planets = [p1.i, p2.i, p3.i, g4.i];
    finishPlanetOrbits(sys);
    // place the home planet and its moon so the first flight is easy to read
    const moon = sys.bodies[p2.children[0]];
    moon.R = 62; moon.mu = 2.4 * 62 * 62; moon.g = 2.4; moon.terrain = makeTerrain(rng, 62, 0.07);
    // stations
    addStation(sys, rng, p2, { name: `${p2.name} Port`, ang: Math.PI / 2, repair: true, shipyard: true, shop: ['tank', 'struts', 'gyro', 'engine2', 'armor'] });
    addStation(sys, rng, p1, { repair: true, shipyard: true, shop: ['heat', 'nozzle', 'computer', 'tank'] });
    addStation(sys, rng, p3, { repair: true, shipyard: false });
    addStation(sys, rng, sys.bodies[g4.children[0]], { repair: true, shipyard: true, shop: ['rad', 'scanner', 'cryo', 'engine2', 'tank'] });
    for (const b of sys.bodies) if (b.landable) addSites(sys, rng, b, b.kind === 'moon' ? 2 : 2);
    sys.gateway = p2.i;
    sys.home = { planet: p2.i, moon: moon.i, inner: p1.i, cold: p3.i, giant: g4.i };
    return sys;
  }

  function generateSystem(desc, runSeed) {
    if (desc.home) return generateHome(desc, runSeed);
    const rng = new RNG(hashInts(desc.seed, runSeed, 99));
    const sys = newSystem(desc);
    const used = new Set();
    const depth = desc.depth;
    const k = 1 + 0.14 * depth;                    // spatial scale
    const gScale = Math.min(1 + 0.07 * depth, 1.9); // heavier worlds farther out
    makeStars(sys, rng, desc.type, k);
    const nPlanets = rng.int(3, 5) + (depth > 3 ? 1 : 0);
    let a = sys.innerR + rng.range(500, 1500) * k;
    let prev = null;
    for (let j = 0; j < nPlanets; j++) {
      const frac = j / Math.max(1, nPlanets - 1);
      const type = frac < 0.3
        ? rng.weighted([[3, 'lava'], [3, 'rocky'], [2, 'desert']])
        : frac < 0.7
          ? rng.weighted([[3, 'rocky'], [2, 'ocean'], [2, 'desert'], [1.5, 'ice'], [2, 'gas']])
          : rng.weighted([[2.5, 'ice'], [3, 'gas'], [1.5, 'gasblue'], [1, 'rocky']]);
      const p = makePlanet(sys, rng, type, 0, k, gScale, used, {});
      a = (prev ? prev.dist + prev.soi : a) + p.soi + rng.range(900, 2600) * k;
      p.dist = a;
      sys.planets.push(p.i);
      prev = p;
    }
    finishPlanetOrbits(sys);
    // asteroid belt in the widest gap
    if (depth > 0.9 && rng.chance(0.55)) {
      let best = null;
      for (let j = 0; j + 1 < sys.planets.length; j++) {
        const pA = sys.bodies[sys.planets[j]];
        const pB = sys.bodies[sys.planets[j + 1]];
        const gap = (pB.dist - pB.soi) - (pA.dist + pA.soi);
        if (!best || gap > best.gap) best = { gap, r0: pA.dist + pA.soi, r1: pB.dist - pB.soi };
      }
      if (best && best.gap > 1400) {
        const mid = (best.r0 + best.r1) / 2;
        const w = Math.min(best.gap * 0.35, 900 * k);
        addBelt(sys, rng, mid - w / 2, mid + w / 2, Math.round(rng.range(80, 140) * Math.sqrt(k)));
      }
    }
    // stations: fewer farther out, but always one on the gateway world
    const landables = sys.bodies.filter((b) => b.landable);
    const pStation = clamp(0.5 - 0.05 * depth, 0.22, 0.5);
    for (const b of landables) if (rng.chance(pStation)) addStation(sys, rng, b);
    const planetsLandable = sys.planets.map((i) => sys.bodies[i]).filter((b) => b.landable);
    const gw = planetsLandable.length ? planetsLandable[Math.floor(planetsLandable.length / 2)] : sys.bodies[sys.bodies[sys.planets[0]].children[0]] || landables[0];
    if (gw && gw.stations.length === 0) addStation(sys, rng, gw, { repair: true });
    sys.gateway = gw.kind === 'planet' ? gw.i : gw.parent;
    for (const b of landables) addSites(sys, rng, b, 2);
    return sys;
  }

  // ---------------------------------------------------------------- belts
  /** Returns the index of a rock that the point (x,y) at time t overlaps, or -1. */
  function beltHit(belt, x, y, t, pad) {
    const r = Math.hypot(x, y);
    if (r < belt.r1 - 30 || r > belt.r2 + 30) return -1;
    let ang = Math.atan2(y, x) - belt.omega * t;
    ang = EV.U.wrapAngle(ang);
    const nb = belt.nb;
    const bi = Math.floor(((ang + Math.PI) / TAU) * nb) % nb;
    for (let o = -1; o <= 1; o++) {
      const bin = belt.bins[(bi + o + nb) % nb];
      for (let j = 0; j < bin.length; j++) {
        const rock = belt.rocks[bin[j]];
        if (!rock.alive) continue;
        const a = rock.ang + belt.omega * t;
        const dx = x - rock.r * Math.cos(a);
        const dy = y - rock.r * Math.sin(a);
        const rr = rock.size + pad;
        if (dx * dx + dy * dy < rr * rr) return bin[j];
      }
    }
    return -1;
  }

  EV.Universe = {
    Galaxy, generateSystem, surfaceR, beltHit, buildBeltBins, makeName,
    STAR_TYPES, PLANET_TYPES, MOON_TYPES,
  };
})(window.EV = window.EV || {});
