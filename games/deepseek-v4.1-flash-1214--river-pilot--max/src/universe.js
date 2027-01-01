// Procedural star systems for Escape-V.
//
// Every system is a pure function of (runSeed, index), cached for the run.
// Celestial bodies follow analytic Kepler orbits; gravity is patched-conic
// (see physics.js): every body in `attractors` owns the ship inside its
// sphere of influence (SOI), and the strongest influence is the one with the
// smallest distance/SOI ratio. Outside every SOI the star or binary
// barycentre pulls with `muCentral`.
import { TAU, clamp, makeRng, hashInts, pickWith } from './math.js';

const STAR_NAMES = [
  'Kepler', 'Vega', 'Rigel', 'Thalassa', 'Orin', 'Ceres', 'Morrow', 'Ixion',
  'Halcyon', 'Tabor', 'Erebus', 'Lyra', 'Sable', 'Corvus', 'Nadir', 'Ophir',
  'Pallas', 'Quasar', 'Rhea', 'Solis', 'Tycho', 'Umbra', 'Vespera', 'Wren',
];
const PLANET_NAMES = [
  'Thalos', 'Brine', 'Cinder', 'Marrow', 'Ostra', 'Vey', 'Lumen', 'Karr',
  'Sable', 'Ione', 'Tarn', 'Quill', 'Nix', 'Aurel', 'Harrow', 'Pell',
  'Sora', 'Dax', 'Umber', 'Fenn', 'Gale', 'Hesk', 'Juno', 'Kite',
  'Loam', 'Nero', 'Orra', 'Pyre', 'Rook', 'Silt', 'Tor', 'Ulla',
  'Vane', 'Wick', 'Yarrow', 'Zeph', 'Ash', 'Borr', 'Cove', 'Dell',
];
const DRONE_NAMES = ['Kite', 'Lark', 'Wisp', 'Echo', 'Mote', 'Tally', ' Finch', 'Rill'];

const STAR_COLORS = {
  yellow: { core: '#ffe6a6', mid: '#ffc66d', rim: '#e08a3c', glow: '255,198,109' },
  orange: { core: '#ffd0a0', mid: '#ff9f63', rim: '#c9603a', glow: '255,159,99' },
  blue: { core: '#e8f3ff', mid: '#a9c9ff', rim: '#5f86d6', glow: '169,201,255' },
  red: { core: '#ffc0a6', mid: '#ff8066', rim: '#a53f3c', glow: '255,128,102' },
  pulsar: { core: '#effffb', mid: '#9ff5e6', rim: '#3eaeb2', glow: '159,245,230' },
  blackhole: { core: '#0c0f18', mid: '#141826', rim: '#ffb07a', glow: '255,176,122' },
};

const PLANET_PALETTES = [
  { base: '#5f7f8f', dark: '#39505e', light: '#9bb8be', atmo: '126,190,205' },
  { base: '#b08a64', dark: '#73553d', light: '#ddb992', atmo: '221,185,146' },
  { base: '#6f8f72', dark: '#415a4b', light: '#a9c6a2', atmo: '150,200,165' },
  { base: '#8c6c8e', dark: '#58415d', light: '#c6a3c4', atmo: '190,150,200' },
  { base: '#a77b6e', dark: '#6a4a49', light: '#d9b0a0', atmo: '220,165,145' },
  { base: '#7b8496', dark: '#485064', light: '#b3bfd2', atmo: '160,180,220' },
];
const GAS_PALETTES = [
  { base: '#b78f6f', dark: '#7e5e50', light: '#e6c8a8', atmo: '230,200,168', ring: true },
  { base: '#7997a8', dark: '#4c637b', light: '#b9d2de', atmo: '160,205,225', ring: true },
  { base: '#a98a9d', dark: '#6d586c', light: '#d9bfd2', atmo: '215,180,210', ring: false },
  { base: '#a99569', dark: '#726244', light: '#dccb9d', atmo: '220,200,155', ring: true },
];
const MOON_PALETTE = { base: '#8b8f99', dark: '#565b68', light: '#c2c4ca', atmo: null };
const SCORCHED_PALETTE = { base: '#8a5c4c', dark: '#4c2f2c', light: '#d29a76', atmo: '255,140,90' };
const ASTEROID_PALETTE = { base: '#77736e', dark: '#494642', light: '#a9a39a', atmo: null };

function meanMotion(mu, a) {
  return Math.sqrt(mu / (a * a * a));
}

function makeOrbit(parentId, a, e, muParent, M0, peri, dir = 1) {
  return { parentId, a, e, n: meanMotion(muParent, a), M0, peri, dir };
}

function namePool(rng, list) {
  const picked = rng.shuffle(list);
  let i = 0;
  return () => picked[i++ % picked.length];
}

function makeAsteroidVerts(rng) {
  const count = rng.int(6, 9);
  const verts = [];
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * TAU + rng.range(-0.2, 0.2);
    const rr = rng.range(0.68, 1.0);
    verts.push({ x: Math.cos(ang) * rr, y: Math.sin(ang) * rr });
  }
  return verts;
}

// ---------------------------------------------------------------------------
// Fixed starting system: The Cradle
// ---------------------------------------------------------------------------

function buildCradle(seed) {
  const rng = makeRng(seed);
  const muCentral = 4000;
  const star = {
    id: 'star', name: 'Helios', kind: 'star', starClass: 'yellow',
    radius: 28, mu: muCentral, soi: 0, landable: false, dockable: false,
    heatR: 128, heatRate: 2.0,
    color: STAR_COLORS.yellow, seed: rng.int(1, 1e6),
    desc: 'Main-sequence star. Warm, steady, and not to be touched.',
  };

  const planets = [];
  const bodies = [star];
  const places = [];

  // Haven: home. Gentle gravity, a shipyard, and a short hop to the relay.
  const haven = {
    id: 'haven', name: 'Haven', kind: 'planet', radius: 24, g: 0.36, mu: 0.36 * 576,
    soi: 56, landable: true, yard: true, home: true, dockable: false,
    orbit: makeOrbit(null, 140, 0.015, muCentral, 0.4, 0.6, 1),
    palette: PLANET_PALETTES[0], atmo: PLANET_PALETTES[0].atmo, seed: rng.int(1, 1e6),
    moons: [], startPadAngle: 1.35,
    desc: 'Anchorage world. Home of the Kestrel and the last warm meal for a while.',
  };
  // The relay is in its own orbit just ahead of Haven: a clean first transfer.
  const relay = {
    id: 'relay', name: 'Helios Relay', kind: 'gate', radius: 4.6, mu: 0, soi: 0,
    landable: false, dockable: true, gate: true, yard: false, orbital: true,
    orbit: makeOrbit(null, 164, 0.02, muCentral, 1.3, 0.3, 1),
    color: { base: '#d9c7a3', accent: '#6fe3cc' }, seed: rng.int(1, 1e6),
    desc: 'Jump gate. Docks cleanly if you arrive slowly — the ring does the rest.',
  };
  const mica = {
    id: 'mica', name: 'Mica', kind: 'moon', radius: 9, g: 0.23, mu: 0.23 * 81,
    soi: 14.5, landable: true, yard: false, dockable: false,
    orbit: makeOrbit('haven', 55, 0.02, haven.mu, 1.35, 2.4, 1),
    palette: MOON_PALETTE, atmo: null, seed: rng.int(1, 1e6),
    desc: 'Haven’s tide-locked neighbour. Soft regolith, forgiving landings.',
  };
  haven.moons.push(mica);
  planets.push(haven);
  bodies.push(haven, relay, mica);
  places.push({ id: haven.id, body: haven, name: haven.name, kind: 'planet', yard: true, tags: [] });
  places.push({ id: relay.id, body: relay, name: relay.name, kind: 'gate', gate: true, tags: [] });
  places.push({ id: mica.id, body: mica, name: mica.name, kind: 'moon', tags: [] });

  const vesper = {
    id: 'vesper', name: 'Vesper', kind: 'planet', radius: 17, g: 0.38, mu: 0.38 * 289,
    soi: 38, landable: true, yard: false, dockable: false,
    orbit: makeOrbit(null, 202, 0.07, muCentral, 1.9, 2.4, 1),
    palette: PLANET_PALETTES[4], atmo: PLANET_PALETTES[4].atmo, seed: rng.int(1, 1e6),
    desc: 'Rust-coloured depot world. Fuel, repairs, and a tank that is always “almost full”.',
    moons: [],
  };
  planets.push(vesper);
  bodies.push(vesper);
  places.push({ id: vesper.id, body: vesper, name: vesper.name, kind: 'planet', tags: [] });

  const brume = {
    id: 'brume', name: 'Brume', kind: 'gas', radius: 36, g: 0.72, mu: 0.72 * 1296,
    soi: 82, landable: false, dockable: false,
    orbit: makeOrbit(null, 292, 0.045, muCentral, 4.4, 4.4, 1),
    palette: GAS_PALETTES[0], atmo: GAS_PALETTES[0].atmo, ring: true, seed: rng.int(1, 1e6),
    rad: { r0: 43, r1: 69, rate: 1.4 },
    desc: 'Banded giant. Its outer radiation belt is real and the inner one is worse.',
    moons: [],
  };
  const orem = {
    id: 'orem', name: 'Orem', kind: 'moon', radius: 10, g: 0.25, mu: 0.25 * 100,
    soi: 21, landable: true, yard: true, dockable: false,
    orbit: makeOrbit('brume', 78, 0.02, brume.mu, 0.9, 1.2, 1),
    palette: PLANET_PALETTES[1], atmo: null, seed: rng.int(1, 1e6),
    desc: 'Brume’s inner moon. A shipyard hides in a canyon on its northern shelf.',
  };
  const vail = {
    id: 'vail', name: 'Vail', kind: 'moon', radius: 9, g: 0.2, mu: 0.2 * 81,
    soi: 20, landable: true, yard: false, dockable: false,
    orbit: makeOrbit('brume', 114, 0.03, brume.mu, 3.4, 3.8, 1),
    palette: PLANET_PALETTES[5], atmo: null, seed: rng.int(1, 1e6),
    desc: 'Outer ice moon. Quiet, distant, and prized by surveyors.',
  };
  brume.moons.push(orem, vail);
  planets.push(brume);
  bodies.push(brume, orem, vail);
  places.push({ id: brume.id, body: brume, name: brume.name, kind: 'gas', tags: ['rad'] });
  places.push({ id: orem.id, body: orem, name: orem.name, kind: 'moon', yard: true, tags: ['rad'] });
  places.push({ id: vail.id, body: vail, name: vail.name, kind: 'moon', tags: ['rad'] });

  return finalize({
    index: 0, seed, name: 'The Cradle', starType: 'single', starClass: 'yellow',
    muCentral, stars: [star], primaryStar: star, centralRef: star,
    planets, bodies, places, startBodyId: 'haven', gateId: 'relay',
    arrivalGateId: 'relay', debris: [], probes: [],
    extent: 420, difficulty: 0, heatRate: 2.0, lightColor: '#ffd9a0',
    binary: null, belt: null,
  });
}

// ---------------------------------------------------------------------------
// Generated systems
// ---------------------------------------------------------------------------

function buildGenerated(seed, index) {
  const rng = makeRng(seed);
  const n = index;
  const S = 1 + 0.09 * Math.min(n, 12); // 1 .. 2.08 outward spread
  const Rk = Math.pow(S, 0.5); // body sizes grow more gently than orbits

  let starType = 'single';
  const roll = rng.next();
  if (n >= 4 && roll < 0.16) starType = 'blackhole';
  else if (n >= 3 && roll < 0.34) starType = 'pulsar';
  else if (n >= 2 && roll < 0.62) starType = 'binary';

  const starName = pickWith(rng, STAR_NAMES);
  const sysName = `${starName}-${n}`;
  const startR = 150 * S * rng.range(0.86, 1.12);
  const muBase = 4000 * Math.pow(S, 2.2);

  const bodies = [];
  const places = [];
  const planets = [];
  const stars = [];
  const heatStars = [];
  let muCentral;
  let primaryStar;
  let centralRef;
  let lightColor;
  const heatRate = 2.0 * (1 + 0.06 * n);
  let firstOrbit = startR;
  let binary = null;

  if (starType === 'binary') {
    const aPair = 64 * S * rng.range(0.92, 1.1);
    const muA = muBase * rng.range(0.46, 0.56);
    const muB = muBase * rng.range(0.34, 0.44);
    const muPair = muA + muB;
    const ePair = rng.range(0.05, 0.2);
    const classA = pickWith(rng, ['yellow', 'orange', 'blue', 'red']);
    const classB = pickWith(rng, ['orange', 'red', 'yellow', 'blue']);
    const starA = {
      id: 'starA', name: `${starName} A`, kind: 'star', starClass: classA, binarySide: 'A',
      radius: rng.range(22, 30) * Rk, mu: muA, soi: aPair * 0.42 * (1 + ePair),
      landable: false, dockable: false, heatR: 0, heatRate, color: STAR_COLORS[classA],
      seed: rng.int(1, 1e6), desc: 'Primary of a binary pair. The pair bends passing ships.',
    };
    const starB = {
      id: 'starB', name: `${starName} B`, kind: 'star', starClass: classB, binarySide: 'B',
      radius: rng.range(16, 24) * Rk, mu: muB, soi: aPair * 0.42 * (1 + ePair),
      landable: false, dockable: false, heatR: 0, heatRate, color: STAR_COLORS[classB],
      seed: rng.int(1, 1e6), desc: 'Companion star. Mind the slingshot.',
    };
    muCentral = muPair;
    const relOrbit = makeOrbit(null, aPair, ePair, muPair, rng.range(0, TAU), rng.range(0, TAU), 1);
    binary = { idA: 'starA', idB: 'starB', muA, muB, fracA: muA / muPair, fracB: muB / muPair, relOrbit };
    stars.push(starA, starB);
    bodies.push(starA, starB);
    places.push({ id: starA.id, body: starA, name: starA.name, kind: 'star', tags: ['heat'] });
    places.push({ id: starB.id, body: starB, name: starB.name, kind: 'star', tags: ['heat'] });
    primaryStar = starA;
    centralRef = {
      id: 'barycentre', name: `${starName} barycentre`, kind: 'barycentre',
      radius: 0, mu: muPair, massNote: 'binary barycentre',
    };
    lightColor = STAR_COLORS[classA].core;
    firstOrbit = Math.max(startR, aPair * (1 + ePair) * 2.1 + 28 * S);
  } else if (starType === 'blackhole') {
    muCentral = muBase * rng.range(1.35, 1.65);
    const bh = {
      id: 'singularity', name: `${starName} Singularity`, kind: 'blackhole', starClass: 'blackhole',
      radius: 9 * Rk, mu: muCentral, soi: 0, landable: false, dockable: false,
      heatR: 0, heatRate: 0, color: STAR_COLORS.blackhole, seed: rng.int(1, 1e6),
      rad: { r0: 13 * Rk, r1: 58 * S, rate: 2.6 * (1 + 0.05 * n) },
      desc: 'Stellar-mass singularity. The glowing ring is the last safe photograph.',
    };
    stars.push(bh);
    bodies.push(bh);
    places.push({ id: bh.id, body: bh, name: bh.name, kind: 'blackhole', tags: ['rad'] });
    primaryStar = bh;
    centralRef = bh;
    lightColor = '#ffc49a';
    firstOrbit = 170 * S;
  } else {
    const isPulsar = starType === 'pulsar';
    const stClass = isPulsar ? 'pulsar' : pickWith(rng, ['yellow', 'orange', 'blue', 'red']);
    muCentral = muBase * (isPulsar ? 1.15 : 1) * rng.range(0.92, 1.08);
    const st = {
      id: 'star', name: starName, kind: 'star', starClass: stClass,
      radius: (isPulsar ? rng.range(11, 16) : rng.range(24, 33)) * Rk,
      mu: muCentral, soi: 0, landable: false, dockable: false,
      heatR: 0, heatRate, color: STAR_COLORS[stClass], seed: rng.int(1, 1e6),
      rad: isPulsar ? { r0: 0, r1: 132 * S, rate: 2.2 * (1 + 0.05 * n) } : null,
      desc: isPulsar
        ? 'Pulsar. Its sweeping radiation is measured in hull.'
        : 'A quiet main-sequence star.',
    };
    stars.push(st);
    bodies.push(st);
    places.push({ id: st.id, body: st, name: st.name, kind: 'star', tags: isPulsar ? ['rad'] : ['heat'] });
    primaryStar = st;
    centralRef = st;
    lightColor = STAR_COLORS[stClass].core;
    if (isPulsar) firstOrbit = startR * 1.5;
    else {
      st.heatR = Math.min(st.radius * 6.2, startR * rng.range(0.72, 0.96));
      heatStars.push(st);
    }
  }

  // ---- Planet orbits -------------------------------------------------------
  const planetCount = clamp(2 + Math.floor((n + 1) / 3) + rng.int(0, 1), 2, 5);
  const names = namePool(rng, PLANET_NAMES);
  const orbits = [];
  let orbitA = firstOrbit;
  for (let i = 0; i < planetCount; i++) {
    orbits.push(orbitA);
    orbitA *= rng.range(1.34, 1.5);
  }

  // Guarantee at least one rocky world.
  const isGasArr = [];
  for (let i = 0; i < planetCount; i++) {
    isGasArr.push(rng.chance(i === 0 ? 0.12 : i === planetCount - 1 ? 0.5 : 0.32));
  }
  if (isGasArr.every(Boolean)) isGasArr[rng.int(0, planetCount - 1)] = false;

  for (let i = 0; i < planetCount; i++) {
    const a = orbits[i];
    const gapPrev = i === 0 ? a * 0.9 : a - orbits[i - 1];
    const gapNext = i < planetCount - 1 ? orbits[i + 1] - a : a * 0.5;
    const gap = Math.min(gapPrev, gapNext);
    const isGas = isGasArr[i];
    const name = names();
    const e = rng.range(0.005, 0.065);
    const R = Math.min((isGas ? rng.range(27, 39) : rng.range(11.5, 20)) * Rk, gap * 0.3);
    const highG = !isGas && n >= 2 && rng.chance(0.26);
    const g = isGas ? rng.range(0.62, 0.9) : rng.range(0.3, highG ? 0.62 : 0.48);
    const mu = g * R * R;
    const palette = isGas ? pickWith(rng, GAS_PALETTES) : pickWith(rng, PLANET_PALETTES);
    const p = {
      id: `p${i}`, name, kind: isGas ? 'gas' : 'planet', radius: R, g, mu,
      soi: 0, landable: !isGas, dockable: false, yard: false,
      orbit: makeOrbit(null, a, e, muCentral, rng.range(0, TAU), rng.range(0, TAU), 1),
      palette, atmo: palette.atmo, ring: !!palette.ring,
      seed: rng.int(1, 1e6), moons: [],
      desc: isGas ? 'Gas giant. No surface, plenty of radiation.' : 'Rocky world.',
      tags: [],
    };

    // Parents must precede children in sys.bodies (the field sampler relies on it).
    bodies.push(p);

    for (const s of heatStars) {
      if (a * (1 - e) < s.heatR * 1.12) {
        p.scorched = true;
        if (!p.tags.includes('heat')) p.tags.push('heat');
      }
    }
    if (g > 0.54 && !isGas) p.tags.push('highG');
    if (p.scorched) {
      p.palette = SCORCHED_PALETTE;
      p.atmo = SCORCHED_PALETTE.atmo;
    }

    // Moons (all landable).
    const moonCount = isGas ? rng.int(1, 3) : rng.chance(0.28) ? 1 : 0;
    let moonInner = R * 1.7;
    let maxMoonReach = R * 1.1;
    for (let m = 0; m < moonCount; m++) {
      const mR = rng.range(4.8, 8.2) * Rk * (isGas ? 1 : 0.85);
      const mG = rng.range(0.16, 0.27);
      const mDir = rng.chance(0.18) ? -1 : 1;
      const aM = moonInner + mR * 2.1;
      const mSoi = Math.max(mR * 1.7, Math.min(mR * 2.6, aM * 0.4));
      const moon = {
        id: `p${i}m${m}`, name: `${name} ${String.fromCharCode(97 + m).toUpperCase()}`,
        kind: 'moon', radius: mR, g: mG, mu: mG * mR * mR, soi: mSoi,
        landable: true, dockable: false, yard: false,
        orbit: makeOrbit(p.id, aM, rng.range(0, 0.03), mu, rng.range(0, TAU), rng.range(0, TAU), mDir),
        palette: p.scorched ? SCORCHED_PALETTE : rng.chance(0.45) ? MOON_PALETTE : pickWith(rng, PLANET_PALETTES),
        atmo: null, seed: rng.int(1, 1e6), moons: [],
        desc: `${name}’s moon.`,
        tags: p.tags.filter((t) => t === 'heat' || t === 'rad'),
      };
      if (isGas && !moon.tags.includes('rad')) moon.tags.push('rad');
      p.moons.push(moon);
      bodies.push(moon);
      places.push({ id: moon.id, body: moon, name: moon.name, kind: 'moon', tags: moon.tags });
      maxMoonReach = Math.max(maxMoonReach, aM + mSoi);
      moonInner = aM + mSoi + mR * 2.0;
    }

    // Orbital station (dockable, massless) around rocky planets.
    if (!isGas && rng.chance(0.4)) {
      const stA = R * 1.56;
      const station = {
        id: `p${i}s`, name: `${name} Station`, kind: 'station', radius: 4.2, mu: 0,
        soi: 0, landable: false, dockable: true, station: true, yard: rng.chance(0.3),
        orbit: makeOrbit(p.id, stA, 0.01, mu, rng.range(0, TAU), rng.range(0, TAU), 1),
        color: { base: '#d9c7a3', accent: '#ffc66d' }, seed: rng.int(1, 1e6),
        desc: `A dock on ${name}’s shoulder. Fuel, repairs, gossip.`,
        tags: p.tags.slice(),
      };
      p.moons.unshift(station);
      bodies.push(station);
      places.push({ id: station.id, body: station, name: station.name, kind: 'station', yard: station.yard, tags: station.tags });
      maxMoonReach = Math.max(maxMoonReach, stA + 6);
    }

    // Radiation belt for gas giants.
    if (isGas) {
      p.rad = { r0: R * 1.25, r1: R * 1.95, rate: 1.5 * (1 + 0.06 * n) };
      if (!p.tags.includes('rad')) p.tags.push('rad');
    }

    p.soi = clamp(Math.max(2.5 * R, Math.min(maxMoonReach + 8, R * 4.2)), 2.3 * R, a * 0.5);
    p.yard = p.landable && rng.chance(0.3);

    planets.push(p);
    places.push({ id: p.id, body: p, name: p.name, kind: p.kind, yard: p.yard, tags: p.tags.slice() });
  }

  // Every system has at least one yard and at least two places to refuel.
  const yardCandidates = planets.filter((p) => p.landable);
  if (!places.some((pl) => pl.yard && pl.body.landable)) {
    const pick = yardCandidates[rng.int(0, yardCandidates.length - 1)];
    pick.yard = true;
    const pl = places.find((q) => q.id === pick.id);
    if (pl) pl.yard = true;
  }

  // ---- Gate (jump point out) ----------------------------------------------
  let host = planets.find((p) => p.landable && !p.moons.some((m) => m.soi > 0))
    || planets.find((p) => p.landable)
    || planets[planets.length - 1];
  let gateA;
  if (host.landable) {
    gateA = host.radius * 2.0;
    for (const m of host.moons) {
      if (m.soi > 0) gateA = Math.max(gateA, m.orbit.a + m.soi + host.radius * 0.55);
    }
  } else {
    let reach = host.radius * 1.2;
    for (const m of host.moons) reach = Math.max(reach, m.orbit.a + m.soi);
    gateA = reach + host.radius * 0.5;
  }
  gateA = Math.min(gateA, host.orbit.a * 0.42);
  host.soi = Math.max(host.soi, gateA + 9 * Rk);
  const gate = {
    id: 'gate', name: `${starName} Gate`, kind: 'gate', radius: 4.6, mu: 0, soi: 0,
    landable: false, dockable: true, gate: true, orbital: true, yard: false,
    orbit: makeOrbit(host.id, gateA, 0.012, host.mu, rng.range(0, TAU), rng.range(0, TAU), 1),
    color: { base: '#d9c7a3', accent: '#6fe3cc' }, seed: rng.int(1, 1e6),
    desc: 'Jump gate. Dock slowly, then engage the jump.',
    tags: host.tags.slice(),
  };
  host.moons.push(gate);
  bodies.push(gate);
  places.push({ id: gate.id, body: gate, name: gate.name, kind: 'gate', gate: true, tags: gate.tags });

  // ---- Debris belts (n >= 2) ----------------------------------------------
  const debris = [];
  let belt = null;
  if (n >= 2 && rng.chance(0.74)) {
    let rBelt;
    if (orbits.length >= 2) {
      const bi = rng.int(0, orbits.length - 2);
      rBelt = clamp(Math.sqrt(orbits[bi] * orbits[bi + 1]), orbits[bi] * 1.15, orbits[bi + 1] * 0.87);
    } else {
      rBelt = orbits[0] * 1.3;
    }
    const width = rBelt * 0.045;
    belt = { r: rBelt, width };
    const count = Math.min(36, 20 + n);
    for (let k = 0; k < count; k++) {
      const rad = rng.range(0.45, 1.25) * Math.pow(S, 0.35);
      debris.push({
        id: `d${k}`, name: '', kind: 'asteroid', radius: rad, mu: 0, soi: 0,
        landable: false, dockable: false, debris: true,
        orbit: makeOrbit(null, rBelt + rng.range(-width, width), rng.range(0, 0.045), muCentral, rng.range(0, TAU), rng.range(0, TAU), 1),
        palette: ASTEROID_PALETTE, seed: rng.int(1, 1e6), verts: makeAsteroidVerts(rng),
      });
    }
  }

  // ---- Survey drone (rendezvous target) ------------------------------------
  let probe = null;
  if (n >= 1) {
    const rProbe = orbits[orbits.length - 1] * 1.08 + rng.range(10, 40) * S;
    probe = {
      id: 'probe', name: `${pickWith(rng, DRONE_NAMES).trim()} Drone`,
      kind: 'probe', radius: 1.6, mu: 0, soi: 0, landable: false, dockable: false, probe: true,
      orbit: makeOrbit(null, rProbe, 0.03, muCentral, rng.range(0, TAU), rng.range(0, TAU), 1),
      color: { base: '#b8c4d6', accent: '#6fe3cc' }, seed: rng.int(1, 1e6),
      desc: 'A drifting survey drone with a stubborn beacon and a simple handshake.',
      tags: ['distant'],
    };
    bodies.push(probe);
    places.push({ id: probe.id, body: probe, name: probe.name, kind: 'probe', probe: true, tags: probe.tags });
  }

  // ---- Extent ---------------------------------------------------------------
  let extent = 0;
  for (const b of bodies) {
    if (!b.orbit) continue;
    extent = Math.max(extent, b.orbit.a * (1 + b.orbit.e) + (b.radius || 0) * 2);
  }
  extent = Math.max(extent, (orbits[orbits.length - 1] || startR) * 1.2);

  const sys = finalize({
    index: n, seed, name: sysName, starType, starClass: primaryStar.starClass,
    muCentral, stars, primaryStar, centralRef, planets, bodies, places,
    startBodyId: null, gateId: 'gate', arrivalGateId: 'gate',
    debris, probes: probe ? [probe] : [], extent, difficulty: n,
    heatRate, lightColor, binary, belt,
    heatStars,
  });

  // System-level reward tags.
  for (const pl of sys.places) {
    const tags = new Set(pl.tags || []);
    if (starType === 'binary') tags.add('gravity');
    if (starType === 'blackhole' || starType === 'pulsar') tags.add('rad');
    if (n >= 3) tags.add('deep');
    if (belt) {
      let r = null;
      if (pl.body.orbit) {
        r = pl.body.orbit.parentId == null ? pl.body.orbit.a : null;
        if (r == null) {
          const par = sys.bodyById.get(pl.body.orbit.parentId);
          if (par && par.orbit && par.orbit.parentId == null) r = par.orbit.a;
        }
      }
      if (r != null && Math.abs(r - belt.r) < belt.width + 28 * S) tags.add('debris');
    }
    if (starType === 'pulsar' || starType === 'blackhole') {
      if ((pl.body.orbit && pl.body.orbit.parentId == null || pl.kind === 'gate' || pl.kind === 'probe')) tags.add('rad');
    }
    pl.tags = [...tags];
  }
  // Any star-type system above index 5 carries extra danger; 'deep' covers it.
  loadDebrisInto(sys, debris);
  return sys;
}

function loadDebrisInto(sys, debris) {
  for (const d of debris) {
    if (sys.bodyById.has(d.id)) continue;
    sys.bodyById.set(d.id, d);
    sys.solidBodies.push(d);
    // Debris must also live in sys.bodies: the flat gravity/collision field
    // (makeField) indexes solids by their position in sys.bodies.
    sys.bodies.push(d);
  }
}

// ---------------------------------------------------------------------------
// Finalisation
// ---------------------------------------------------------------------------

function finalize(part) {
  const sys = { ...part };
  sys.bodyById = new Map();
  sys.placeById = new Map();
  sys.attractors = [];
  sys.gravBodies = [];
  sys.nearBodies = [];
  sys.solidBodies = [];
  sys.moons = [];
  sys.danger = [];

  for (const b of sys.bodies) sys.bodyById.set(b.id, b);
  for (const pl of sys.places) sys.placeById.set(pl.id, pl);

  // Stars first: binary stars are attractors and solid; single centre is solid only.
  for (const s of sys.stars) {
    sys.solidBodies.push(s);
    if (s.binarySide) {
      sys.attractors.push(s);
      sys.gravBodies.push(s);
      sys.nearBodies.push(s);
    }
    if (s.rad) sys.danger.push({ type: 'rad', bodyId: s.id, r0: s.rad.r0, r1: s.rad.r1, rate: s.rad.rate });
    if (s.heatR > 0) sys.danger.push({ type: 'heat', bodyId: s.id, r0: 0, r1: s.heatR, rate: s.heatRate });
  }

  for (const p of sys.planets) {
    if (p.soi > 0) sys.attractors.push(p);
    sys.gravBodies.push(p);
    sys.nearBodies.push(p);
    sys.solidBodies.push(p);
    if (p.rad) sys.danger.push({ type: 'rad', bodyId: p.id, r0: p.rad.r0, r1: p.rad.r1, rate: p.rad.rate });
    for (const m of p.moons || []) {
      sys.moons.push(m);
      if (m.soi > 0) {
        sys.attractors.push(m);
        sys.gravBodies.push(m);
      }
      if (m.kind === 'moon' || m.kind === 'station' || m.kind === 'gate') {
        sys.nearBodies.push(m);
        sys.solidBodies.push(m);
      }
    }
  }

  sys.heatR = Math.max(0, ...sys.stars.map((s) => s.heatR || 0));
  const radZones = sys.danger.filter((d) => d.type === 'rad');
  sys.radR = Math.max(0, ...radZones.map((d) => d.r1));
  sys.systemRadius = sys.extent;
  sys.startPlace = sys.startBodyId ? sys.placeById.get(sys.startBodyId) : sys.placeById.get(sys.arrivalGateId);
  return sys;
}

// ---------------------------------------------------------------------------
// Cached access + helpers
// ---------------------------------------------------------------------------

const cache = new Map();
const CACHE_LIMIT = 48;

export function getSystem(runSeed, index) {
  const key = `${runSeed}:${index}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const sys = index === 0
    ? buildCradle(hashInts(runSeed, 0))
    : buildGenerated(hashInts(runSeed, index * 7919 + 13), index);
  cache.set(key, sys);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return sys;
}

/** Deterministic mass presentation: μ value plus a 1–5 pip index. */
export function massInfo(body) {
  if (!body) return { mu: 0, pips: 0, mass: 0 };
  const mu = body.mu || 0;
  let pips = 1;
  if (mu >= 16000) pips = 5;
  else if (mu >= 4500) pips = 4;
  else if (mu >= 1200) pips = 3;
  else if (mu >= 220) pips = 2;
  return { mu, pips, mass: Math.round(mu / 4) };
}

/** Human-readable list of what a place offers. */
export function placeOfferings(place) {
  const b = place.body;
  const out = [];
  if (b.gate) out.push('Refuel', 'Repair', 'Jump');
  else if (b.station) out.push('Refuel', 'Repair', 'Dock');
  else if (b.landable) out.push('Refuel', 'Repair');
  if (place.yard) out.push('Shipyard');
  if (b.kind === 'gas') out.push('Radiation belt');
  if (b.kind === 'star' || b.kind === 'blackhole') out.push('Lethal');
  if (place.tags && place.tags.includes('heat') && (b.landable || b.station)) out.push('Heat zone');
  if (b.probe) out.push('Rendezvous');
  return [...new Set(out)];
}

export {
  PLANET_PALETTES, GAS_PALETTES, MOON_PALETTE, STAR_COLORS,
  ASTEROID_PALETTE, SCORCHED_PALETTE, makeOrbit, meanMotion,
};
