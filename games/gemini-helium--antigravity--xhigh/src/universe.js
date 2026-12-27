// Procedural endless star system generator and analytic Kepler ephemeris.
// Supports single stars, binary stars orbiting a shared barycenter, pulsars,
// black holes, gas giants with sky-docks, moons, comets, debris belts,
// boost rings (slipstream hoops), hazards, and interstellar Jump Gates.

import { createRng, hashSeedString } from './prng.js';
import { TAU, PI, clamp } from './math.js';

const STAR_SYLLABLES_A = [
  'SOL', 'VER', 'KAR', 'THAL', 'HEL', 'NYX', 'OR', 'CYG', 'VEL', 'DRA',
  'ALT', 'LYR', 'MIR', 'ZEN', 'TAL', 'AET', 'KOR', 'SOV', 'BRY', 'KEL',
];
const STAR_SYLLABLES_B = [
  'IS', 'ON', 'AR', 'EN', 'OS', 'IA', 'UM', 'AX', 'ER', 'AL', 'AN', 'IX', 'UR', 'ET',
];
const PLANET_NAMES = [
  'HAVEN', 'CINDER', 'VESTA', 'OPAL', 'KITE', 'BRAMBLE', 'QUARTZ', 'SABLE',
  'OCHRE', 'MARROW', 'FERN', 'DRIFT', 'PYRE', 'GLINT', 'HOLLOW', 'MOSS',
  'SLATE', 'TALLOW', 'UMBER', 'WREN', 'BASALT', 'CHALK', 'DUSK', 'EMBER',
  'FLINT', 'GALE', 'IRON', 'JADE', 'KILN', 'LIME', 'MIST', 'NITER',
  'ONYX', 'PUMICE', 'RIME', 'SILICA', 'TALC', 'VEIN', 'WARD', 'ZINC',
];
const MOON_SUFFIXES = ['I', 'II', 'III', 'IV', 'A', 'B'];

const ARCHETYPES = [
  { id: 'amber', label: 'AMBER REACH', starColor: '#ffd485', rimColor: '#f09c3b', bgTint: '#090e18', heatMul: 1.0, radMul: 0.25 },
  { id: 'binary', label: 'TWIN BINARY', starColor: '#ffbf70', rimColor: '#e86842', bgTint: '#0d0d18', heatMul: 1.25, radMul: 0.55 },
  { id: 'blue', label: 'BLUE FORGE', starColor: '#a8dcff', rimColor: '#4fa8ff', bgTint: '#08101e', heatMul: 1.75, radMul: 1.05 },
  { id: 'pulsar', label: 'PULSAR DRIFT', starColor: '#d7f4ff', rimColor: '#8d7dff', bgTint: '#0c0b1a', heatMul: 0.9, radMul: 1.85 },
  { id: 'blackhole', label: 'SINGULARITY RIM', starColor: '#100c18', rimColor: '#f29e38', bgTint: '#0a0811', heatMul: 1.15, radMul: 1.65 },
  { id: 'shattered', label: 'SHATTERED BELT', starColor: '#ffe0a8', rimColor: '#d87f44', bgTint: '#0c0e14', heatMul: 1.05, radMul: 0.7 },
];

// Newton-Raphson solver for Kepler's equation: E - e*sin(E) = M
function solveKepler(M, e) {
  if (e < 1e-5) return M;
  let E = e > 0.2 ? Math.PI : M;
  for (let i = 0; i < 6; i++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    E -= f / fp;
  }
  return E;
}

// Compute exact analytic world position and velocity of any body at simulation time `t`.
// Pure function: safe for RK4 midpoints and multi-second trajectory prediction!
export function getBodyState(system, body, t) {
  if (!body) return { x: 0, y: 0, vx: 0, vy: 0 };

  let px = 0;
  let py = 0;
  let pvx = 0;
  let pvy = 0;

  if (body.parentId !== null && body.parentId !== undefined) {
    const parent = system.bodyById[body.parentId];
    if (parent) {
      const ps = getBodyState(system, parent, t);
      px = ps.x;
      py = ps.y;
      pvx = ps.vx;
      pvy = ps.vy;
    }
  }

  const a = body.semiMajor;
  if (!a || a <= 0) {
    return { x: px, y: py, vx: pvx, vy: pvy };
  }

  const e = body.ecc || 0;
  const n = body.meanMotion;
  const dir = body.orbitDir || -1; // -1 = CCW on screen (Y-down)
  const M = body.meanAnomaly0 + n * t;
  const E = solveKepler(M, e);

  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const sqrt1e2 = Math.sqrt(1 - e * e);

  // Position & velocity in orbital perifocal plane
  const lx = a * (cosE - e);
  const ly = a * sqrt1e2 * sinE * dir;
  const eDot = n / (1 - e * cosE);
  const lvx = -a * sinE * eDot;
  const lvy = a * sqrt1e2 * cosE * eDot * dir;

  const cosW = Math.cos(body.argPeriapsis || 0);
  const sinW = Math.sin(body.argPeriapsis || 0);

  return {
    x: px + lx * cosW - ly * sinW,
    y: py + lx * sinW + ly * cosW,
    vx: pvx + lvx * cosW - lvy * sinW,
    vy: pvy + lvx * sinW + lvy * cosW,
  };
}

// Compute exact world position of a body's orbital surface station/pad or Jump Gate
export function getOrbitalPointState(system, item, t) {
  if (item.parentId !== null && item.parentId !== undefined) {
    const parent = system.bodyById[item.parentId];
    const ps = getBodyState(system, parent, t);
    const angle = item.meanAnomaly0 + item.meanMotion * t * (item.orbitDir || -1);
    const r = item.orbitRadius;
    const vx = -Math.sin(angle) * r * item.meanMotion * (item.orbitDir || -1);
    const vy = Math.cos(angle) * r * item.meanMotion * (item.orbitDir || -1);
    return {
      x: ps.x + Math.cos(angle) * r,
      y: ps.y + Math.sin(angle) * r,
      vx: ps.vx + vx,
      vy: ps.vy + vy,
      angle,
    };
  }
  const angle = item.meanAnomaly0 + item.meanMotion * t * (item.orbitDir || -1);
  const r = item.orbitRadius || 0;
  const vx = -Math.sin(angle) * r * (item.meanMotion || 0) * (item.orbitDir || -1);
  const vy = Math.cos(angle) * r * (item.meanMotion || 0) * (item.orbitDir || -1);
  return {
    x: Math.cos(angle) * r,
    y: Math.sin(angle) * r,
    vx,
    vy,
    angle,
  };
}

export function getBodyAcceleration(system, body, t, dt = 0.01) {
  const s1 = getBodyState(system, body, t - dt);
  const s2 = getBodyState(system, body, t + dt);
  return {
    ax: (s2.vx - s1.vx) / (2 * dt),
    ay: (s2.vy - s1.vy) / (2 * dt),
  };
}

function smoothstep01(t) {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

// Compute gravitational acceleration on a point (x, y) at time `t`.
// Uses smooth C1-blended tidal/patched gravity:
// - In interplanetary/deep space: true multi-body sum over ALL massive bodies (including binary stars!).
// - Deep inside a planet/moon's SOI: smoothly matches the dominant body's analytic Kepler acceleration
//   so low orbits around moving planets and moons stay rock-solid stable without phantom sibling drift,
//   while patched-conic slingshots & escapes work naturally and seamlessly across the SOI transition!
export function computeGravity(system, x, y, t) {
  const bodies = system.bodies;

  // Find smallest non-star body whose extended blend shell contains (x, y)
  let dom = null;
  let domState = null;
  let domDist = Infinity;
  let domSoi = Infinity;

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.kind === 'star' || b.kind === 'blackhole' || b.kind === 'pulsar') continue;
    const bs = getBodyState(system, b, t);
    const d = Math.hypot(x - bs.x, y - bs.y);
    if (d < b.soiRadius * 1.15 && b.soiRadius < domSoi) {
      dom = b;
      domState = bs;
      domDist = d;
      domSoi = b.soiRadius;
    }
  }

  // Smooth weight: 1.0 deep inside dom's SOI (<= 0.65 * soi), smoothly easing to 0.0 at 1.15 * soi.
  let w = 0;
  if (dom) {
    w = 1 - smoothstep01((domDist / dom.soiRadius - 0.65) / 0.50);
  }

  let ax = 0;
  let ay = 0;

  // True multi-body gravity (scaled by (1 - w) on non-dominant bodies)
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const isDom = dom && b.id === dom.id;
    const weight = isDom ? 1 : (1 - w);
    if (weight <= 1e-6) continue;
    const bs = isDom ? domState : getBodyState(system, b, t);
    const dx = bs.x - x;
    const dy = bs.y - y;
    const r2 = dx * dx + dy * dy;
    const minR = b.radius * 0.5;
    const effR2 = r2 < minR * minR ? minR * minR : r2;
    const invR = 1 / Math.sqrt(effR2);
    const a = b.mu * invR * invR * invR * weight;
    ax += dx * a;
    ay += dy * a;
  }

  // Add dominant body's own analytic orbital acceleration scaled by `w`
  // so inside a planet/moon's well the ship shares the body's frame cleanly!
  if (w > 1e-6) {
    const ba = getBodyAcceleration(system, dom, t, 0.01);
    ax += ba.ax * w;
    ay += ba.ay * w;
  }

  return { ax, ay };
}

function makeVisualSeed(rng, kind) {
  const features = [];
  const count = kind === 'gas' ? rng.int(5, 8) : kind === 'star' || kind === 'blackhole' ? 0 : rng.int(7, 13);
  for (let i = 0; i < count; i++) {
    features.push({
      angle: rng.range(0, TAU),
      radFrac: rng.range(0.15, 0.78),
      sizeFrac: rng.range(0.08, 0.24),
      tone: rng.range(-1, 1),
    });
  }
  return features;
}

function pickUniqueName(rng, used, list = PLANET_NAMES) {
  for (let i = 0; i < 40; i++) {
    const n = rng.pick(list);
    if (!used.has(n)) {
      used.add(n);
      return n;
    }
  }
  const fallback = `${rng.pick(list)}-${rng.int(2, 99)}`;
  used.add(fallback);
  return fallback;
}

export function generateStarSystem(runSeed, sectorIndex) {
  const sectorSeed = hashSeedString(`${runSeed}:S${sectorIndex}`);
  const rng = createRng(sectorSeed);
  const usedNames = new Set();

  // Sector 0 is always the welcoming, handcrafted-pace home system.
  const isHome = sectorIndex === 0;
  let archetype;
  if (isHome) {
    archetype = ARCHETYPES[0];
  } else if (sectorIndex === 1) {
    archetype = rng.pick([ARCHETYPES[1], ARCHETYPES[2], ARCHETYPES[5]]);
  } else if (sectorIndex === 2) {
    archetype = rng.pick([ARCHETYPES[1], ARCHETYPES[2], ARCHETYPES[3], ARCHETYPES[5]]);
  } else {
    archetype = rng.pick(ARCHETYPES);
  }

  const systemName = isHome
    ? 'SOLIS REACH'
    : `${rng.pick(STAR_SYLLABLES_A)}${rng.pick(STAR_SYLLABLES_B)}-${sectorIndex * 7 + rng.int(11, 98)}`;

  const bodies = [];
  const bodyById = {};
  const stations = [];   // Floating sky-docks & orbital depots
  const boostRings = []; // Transit accelerator rings in outer/larger systems
  const debrisBelts = []; // Orbiting asteroid/debris ring hazard fields
  const anomalies = [];  // Survey beacons / derelicts / comets' science targets

  const addBody = (b) => {
    bodies.push(b);
    bodyById[b.id] = b;
    return b;
  };

  // Scale grows outward gently so later systems feel larger & wilder while remaining fast via boost rings & upgrades
  const scaleFactor = isHome ? 1.0 : Math.min(2.1, 1.0 + sectorIndex * 0.22);
  let totalCentralMu = 0;

  // --- Stars / Central Mass ---
  if (isHome) {
    const star = addBody({
      id: 'star-0',
      name: 'SOLIS',
      kind: 'star',
      parentId: null,
      radius: 215,
      surfaceG: 0,
      mu: 1_550_000,
      semiMajor: 0,
      ecc: 0,
      argPeriapsis: 0,
      meanAnomaly0: 0,
      meanMotion: 0,
      orbitDir: -1,
      color: '#ffd480',
      color2: '#f29230',
      atmosphereColor: '#ffb74d',
      atmoRadius: 315,
      heatRadius: 495,
      heatIntensity: 32,
      radRadius: 0,
      radIntensity: 0,
      scoopRadius: 720,
      landable: false,
      solid: true,
      lethal: true,
      soiRadius: 99999,
      hasDepot: false,
      hasUpgrades: false,
      desc: 'Main-sequence amber star. Warmth powers solar scoops.',
      features: [],
    });
    totalCentralMu = star.mu;
  } else if (archetype.id === 'binary') {
    const sep = 420 * Math.sqrt(scaleFactor);
    const muA = (1_050_000 + sectorIndex * 90_000) * rng.range(0.95, 1.15);
    const muB = muA * rng.range(0.55, 0.85);
    totalCentralMu = muA + muB;
    const nBin = Math.sqrt(totalCentralMu / Math.pow(sep, 3));
    const phase = rng.range(0, TAU);
    addBody({
      id: 'star-a',
      name: `${systemName.split('-')[0]} A`,
      kind: 'star',
      parentId: null,
      radius: 155,
      surfaceG: 0,
      mu: muA,
      semiMajor: sep * (muB / totalCentralMu),
      ecc: 0.04,
      argPeriapsis: phase,
      meanAnomaly0: 0,
      meanMotion: nBin,
      orbitDir: -1,
      color: '#ffce7a',
      color2: '#f08230',
      atmosphereColor: '#ffa84a',
      atmoRadius: 235,
      heatRadius: 390,
      heatIntensity: 36 * archetype.heatMul,
      radRadius: 280,
      radIntensity: 6,
      scoopRadius: 680,
      landable: false,
      solid: true,
      lethal: true,
      soiRadius: 99999,
      hasDepot: false,
      hasUpgrades: false,
      desc: 'Primary component of a close binary pair.',
      features: [],
    });
    addBody({
      id: 'star-b',
      name: `${systemName.split('-')[0]} B`,
      kind: 'star',
      parentId: null,
      radius: 120,
      surfaceG: 0,
      mu: muB,
      semiMajor: sep * (muA / totalCentralMu),
      ecc: 0.04,
      argPeriapsis: phase + PI,
      meanAnomaly0: 0,
      meanMotion: nBin,
      orbitDir: -1,
      color: '#ff8a5b',
      color2: '#cf382e',
      atmosphereColor: '#ff6040',
      atmoRadius: 190,
      heatRadius: 340,
      heatIntensity: 30 * archetype.heatMul,
      radRadius: 250,
      radIntensity: 8,
      scoopRadius: 560,
      landable: false,
      solid: true,
      lethal: true,
      soiRadius: 99999,
      hasDepot: false,
      hasUpgrades: false,
      desc: 'Red-dwarf companion generating shifting twin gravity wells.',
      features: [],
    });
  } else if (archetype.id === 'blackhole') {
    const mu = (2_400_000 + sectorIndex * 240_000);
    totalCentralMu = mu;
    addBody({
      id: 'star-0',
      name: `${systemName.split('-')[0]} MAW`,
      kind: 'blackhole',
      parentId: null,
      radius: 105, // Event horizon
      surfaceG: 0,
      mu,
      semiMajor: 0,
      ecc: 0,
      argPeriapsis: 0,
      meanAnomaly0: 0,
      meanMotion: 0,
      orbitDir: -1,
      color: '#050408',
      color2: '#f7a84b',
      atmosphereColor: '#e87830',
      atmoRadius: 255, // Accretion disk visual
      heatRadius: 360,
      heatIntensity: 38,
      radRadius: 480,
      radIntensity: 18,
      scoopRadius: 640,
      landable: false,
      solid: true,
      lethal: true,
      soiRadius: 99999,
      hasDepot: false,
      hasUpgrades: false,
      desc: 'Compact singularity. Extreme gravity slingshots; shields mandatory near accretion disk.',
      features: [],
    });
  } else if (archetype.id === 'pulsar') {
    const mu = 1_900_000 + sectorIndex * 180_000;
    totalCentralMu = mu;
    addBody({
      id: 'star-0',
      name: `${systemName.split('-')[0]} PSR`,
      kind: 'pulsar',
      parentId: null,
      radius: 78,
      surfaceG: 0,
      mu,
      semiMajor: 0,
      ecc: 0,
      argPeriapsis: 0,
      meanAnomaly0: 0,
      meanMotion: 0,
      orbitDir: -1,
      color: '#e8fbff',
      color2: '#8a7aff',
      atmosphereColor: '#7ee6ff',
      atmoRadius: 195,
      heatRadius: 290,
      heatIntensity: 26,
      radRadius: 410,
      radIntensity: 15,
      beamSpeed: 0.42 + Math.min(0.35, sectorIndex * 0.05),
      beamRange: 1700 * scaleFactor,
      beamHalfWidth: 0.085,
      scoopRadius: 560,
      landable: false,
      solid: true,
      lethal: true,
      soiRadius: 99999,
      hasDepot: false,
      hasUpgrades: false,
      desc: 'Spinning neutron star sweeping twin radiation beams. Use planets for shadow cover!',
      features: [],
    });
  } else {
    const isBlue = archetype.id === 'blue';
    const mu = (isBlue ? 2_050_000 : 1_650_000) + sectorIndex * 160_000;
    totalCentralMu = mu;
    addBody({
      id: 'star-0',
      name: `${systemName.split('-')[0]}`,
      kind: 'star',
      parentId: null,
      radius: isBlue ? 235 : 210,
      surfaceG: 0,
      mu,
      semiMajor: 0,
      ecc: 0,
      argPeriapsis: 0,
      meanAnomaly0: 0,
      meanMotion: 0,
      orbitDir: -1,
      color: archetype.starColor,
      color2: archetype.rimColor,
      atmosphereColor: archetype.rimColor,
      atmoRadius: isBlue ? 360 : 300,
      heatRadius: (isBlue ? 660 : 480) * Math.sqrt(scaleFactor),
      heatIntensity: 32 * archetype.heatMul,
      radRadius: isBlue ? 560 * Math.sqrt(scaleFactor) : 0,
      radIntensity: isBlue ? 12 : 0,
      scoopRadius: isBlue ? 880 : 720,
      landable: false,
      solid: true,
      lethal: true,
      soiRadius: 99999,
      hasDepot: false,
      hasUpgrades: false,
      desc: isBlue
        ? 'Scorching blue giant. Fierce heat and radiation near inner orbits.'
        : 'Ancient star surrounded by fractured mineral belts.',
      features: [],
    });
  }

  // --- Planets & Moons ---
  let outerOrbit = 0;

  if (isHome) {
    // Hand-tuned fast, joyful Sector 0:
    // Vesta (inner warm desert depot), Haven (starting green-slate home planet + Cinder moon),
    // Opal (mid ringed gas giant + Sky-Dock + Frost moon), Kite (eccentric ice comet!)
    const vestaA = 650;
    const vestaMu = 18 * 80 * 80;
    const vesta = addBody({
      id: 'pl-vesta',
      name: 'VESTA',
      kind: 'desert',
      parentId: null,
      radius: 80,
      surfaceG: 18,
      mu: vestaMu,
      semiMajor: vestaA,
      ecc: 0.03,
      argPeriapsis: 0.4,
      meanAnomaly0: 2.15,
      meanMotion: Math.sqrt(totalCentralMu / Math.pow(vestaA, 3)),
      orbitDir: -1,
      color: '#cf8552',
      color2: '#8a4c2d',
      atmosphereColor: '#e8a870',
      atmoRadius: 108,
      landable: true,
      solid: true,
      soiRadius: clamp(vestaA * Math.pow(vestaMu / (3 * totalCentralMu), 1 / 3), 185, 340),
      hasDepot: true,
      hasUpgrades: true,
      hasPads: true,
      padAngle: -PI / 2,
      slippery: false,
      heatZone: false,
      desc: 'Sun-baked smelter world. Depot offers fuel, repairs & upgrades.',
      features: makeVisualSeed(rng, 'desert'),
    });

    const havenA = 1220;
    const havenMu = 22 * 110 * 110; // 266,200 (1.00 M reference)
    const haven = addBody({
      id: 'pl-haven',
      name: 'HAVEN',
      kind: 'terran',
      parentId: null,
      radius: 110,
      surfaceG: 22,
      mu: havenMu,
      semiMajor: havenA,
      ecc: 0.0,
      argPeriapsis: 0,
      meanAnomaly0: -PI / 2,
      meanMotion: Math.sqrt(totalCentralMu / Math.pow(havenA, 3)),
      orbitDir: -1,
      color: '#5f8f7b',
      color2: '#375866',
      atmosphereColor: '#79cbe0',
      atmoRadius: 140,
      landable: true,
      solid: true,
      soiRadius: clamp(havenA * Math.pow(havenMu / (3 * totalCentralMu), 1 / 3), 380, 520),
      hasDepot: true,
      hasUpgrades: true,
      hasPads: true,
      padAngle: -PI / 2,
      slippery: false,
      isHome: true,
      desc: 'Safe starting world. Full Guild depot, refuel, repairs & upgrades.',
      features: makeVisualSeed(rng, 'terran'),
    });

    const cinderA = 325;
    const cinderMu = 10 * 40 * 40;
    addBody({
      id: 'mn-cinder',
      name: 'CINDER',
      kind: 'rock',
      parentId: haven.id,
      radius: 40,
      surfaceG: 10,
      mu: cinderMu,
      semiMajor: cinderA,
      ecc: 0.02,
      argPeriapsis: 0,
      meanAnomaly0: 0.55,
      meanMotion: Math.sqrt(havenMu / Math.pow(cinderA, 3)),
      orbitDir: -1,
      color: '#a89f91',
      color2: '#6b645c',
      atmosphereColor: null,
      atmoRadius: 0,
      landable: true,
      solid: true,
      soiRadius: 96,
      hasDepot: false,
      hasUpgrades: false,
      desc: 'Haven\'s low-gravity moon. Ideal first flight and landing practice.',
      features: makeVisualSeed(rng, 'rock'),
    });

    const opalA = 2140;
    const opalMu = 36 * 168 * 168;
    const opal = addBody({
      id: 'pl-opal',
      name: 'OPAL',
      kind: 'gas',
      parentId: null,
      radius: 168,
      surfaceG: 36,
      mu: opalMu,
      semiMajor: opalA,
      ecc: 0.015,
      argPeriapsis: 1.1,
      meanAnomaly0: 0.35,
      meanMotion: Math.sqrt(totalCentralMu / Math.pow(opalA, 3)),
      orbitDir: -1,
      color: '#5c9aa6',
      color2: '#2e5d73',
      atmosphereColor: '#7fd7e8',
      atmoRadius: 205,
      ringInner: 215,
      ringOuter: 292,
      ringColor: '#b7dce0',
      landable: false,
      solid: true,
      lethal: false,
      stormHazard: true,
      radRadius: 290,
      radIntensity: 4.5,
      soiRadius: clamp(opalA * Math.pow(opalMu / (3 * totalCentralMu), 1 / 3), 500, 740),
      hasDepot: false,
      hasUpgrades: false,
      desc: 'Ringed gas giant. Rich slingshot gravity & orbiting Sky-Dock station.',
      features: makeVisualSeed(rng, 'gas'),
    });

    // Sky-Dock orbiting Opal safely above the rings!
    stations.push({
      id: 'st-opal-dock',
      name: 'OPAL SKY-DOCK',
      parentId: opal.id,
      orbitRadius: 345,
      meanAnomaly0: -0.9,
      meanMotion: Math.sqrt(opalMu / Math.pow(345, 3)),
      orbitDir: -1,
      dockRadius: 46,
      hasDepot: true,
      hasUpgrades: true,
      desc: 'Floating orbital station above Opal\'s rings. Fuel, repairs & upgrades.',
    });

    // Icy moon orbiting Opal (kept strictly inside safe clearance envelope)
    const rimeA = 415;
    const rimeMu = 13 * 44 * 44;
    addBody({
      id: 'mn-rime',
      name: 'RIME',
      kind: 'ice',
      parentId: opal.id,
      radius: 44,
      surfaceG: 13,
      mu: rimeMu,
      semiMajor: rimeA,
      ecc: 0.02,
      argPeriapsis: 0.7,
      meanAnomaly0: 1.9,
      meanMotion: Math.sqrt(opalMu / Math.pow(rimeA, 3)),
      orbitDir: -1,
      color: '#bfe3ee',
      color2: '#6b98b0',
      atmosphereColor: '#a2d9f2',
      atmoRadius: 58,
      landable: true,
      solid: true,
      slippery: true,
      soiRadius: clamp(rimeA * Math.pow(rimeMu / (3 * opalMu), 1 / 3), 115, 180),
      hasDepot: false,
      hasUpgrades: false,
      desc: 'Low-friction ice moon orbiting Opal. Watch horizontal drift on landing!',
      features: makeVisualSeed(rng, 'ice'),
    });

    // Outer eccentric ice comet — periapsis cleanly outside Opal+Rime envelope (2631)!
    const kiteA = 3080;
    const kiteMu = 8 * 34 * 34;
    addBody({
      id: 'pl-kite',
      name: 'KITE',
      kind: 'ice',
      isComet: true,
      parentId: null,
      radius: 34,
      surfaceG: 8,
      mu: kiteMu,
      semiMajor: kiteA,
      ecc: 0.11,
      argPeriapsis: 2.35,
      meanAnomaly0: 0.9,
      meanMotion: Math.sqrt(totalCentralMu / Math.pow(kiteA, 3)),
      orbitDir: -1,
      color: '#d4f3f5',
      color2: '#5f8a99',
      atmosphereColor: '#98eef7',
      atmoRadius: 56,
      landable: true,
      solid: true,
      slippery: true,
      soiRadius: 115,
      hasDepot: false,
      hasUpgrades: false,
      desc: 'Eccentric ice comet. Weak gravity, fast swing past Solis.',
      features: makeVisualSeed(rng, 'ice'),
    });

    // Small decorative debris belt between Haven/Cinder and Opal/Rime (guaranteed clear of both!)
    debrisBelts.push({
      id: 'belt-0',
      innerR: 1605,
      outerR: 1645,
      count: 22,
      seed: sectorSeed + 17,
      speed: Math.sqrt(totalCentralMu / Math.pow(1625, 3)) * 0.85,
      damage: 10,
      rocks: [],
    });

    // One golden Transit Boost Ring in Sector 0 to introduce the mechanic playfully
    boostRings.push({
      id: 'br-0',
      orbitRadius: 1660,
      meanAnomaly0: -0.35,
      meanMotion: Math.sqrt(totalCentralMu / Math.pow(1660, 3)) * 0.9,
      orbitDir: -1,
      width: 68,
      boostDv: 62,
      tangentOffset: 0,
      name: 'TRANSIT HOOP α',
    });

    outerOrbit = 2820;
    // Ignore vesta unused lint warning
    void vesta;
  } else {
    // --- Procedural Systems (Sector 1+) ---
    const numPlanets = clamp(4 + Math.floor(sectorIndex * 0.5) + rng.int(0, 2), 4, 7);
    let prevOuterReach = (archetype.id === 'binary' ? 540 : 400) * Math.pow(scaleFactor, 0.55);
    let depotsPlaced = 0;

    for (let i = 0; i < numPlanets; i++) {
      const gap = rng.range(320, 520) * Math.pow(scaleFactor, 0.55);
      const ecc = i === numPlanets - 1 ? rng.range(0.05, 0.13) : rng.range(0, 0.06);
      const isGas = i >= 2 && rng.chance(0.38);
      const radius = isGas
        ? rng.range(140, 195)
        : rng.range(62, 114);
      const hasRings = isGas && rng.chance(0.65);
      const ringOuter = hasRings ? radius * 1.82 : radius;
      // Reserve full worst-case inner moon/ring envelope so adjacent systems never overlap!
      const moonMax = isGas ? 2 : rng.chance(0.55) ? 1 : 0;
      const maxChildReach = moonMax === 0 ? ringOuter : (hasRings ? ringOuter : radius * 1.65) + 115 + (moonMax > 1 ? 200 : 0) + 52;
      const a = Math.ceil((prevOuterReach + gap + maxChildReach) / (1 - ecc));
      // Higher-sector worlds feature stronger gravity (rewards Thruster upgrades!), while entry/depot worlds stay reachable.
      const baseG = isGas
        ? rng.range(30, 44) + sectorIndex * 1.4
        : rng.range(14, 24) + Math.min(20, sectorIndex * 2.2) * (i === 0 ? 0.6 : 1.0);
      const surfaceG = i === 0 ? Math.min(baseG, 24 + sectorIndex * 1.6) : baseG;
      const mu = surfaceG * radius * radius;
      const soi = clamp(a * Math.pow(mu / (3 * totalCentralMu), 1 / 3), radius * 2.1, 880);

      let kind = 'rock';
      let color = '#9c968d';
      let color2 = '#5e5a54';
      let atmo = null;
      let slippery = false;
      if (isGas) {
        kind = 'gas';
        const palettes = [
          ['#c99c6d', '#734f36', '#e6c28f'],
          ['#5f96aa', '#2c546e', '#8cd4e8'],
          ['#9d7eb5', '#553f70', '#cba8e6'],
          ['#c97661', '#70352c', '#f0a58a'],
        ];
        const pal = rng.pick(palettes);
        color = pal[0]; color2 = pal[1]; atmo = pal[2];
      } else if (i === 0 || (archetype.id === 'blue' && i <= 1)) {
        kind = 'lava';
        color = '#a8523d'; color2 = '#4d231d'; atmo = '#ff8b54';
      } else if (i >= numPlanets - 2 && rng.chance(0.65)) {
        kind = 'ice';
        color = '#bfe3ee'; color2 = '#5b8aa3'; atmo = '#9edaf2';
        slippery = true;
      } else {
        const pal = rng.pick([
          ['desert', '#cf8a56', '#7d4d2c', '#e6b27f'],
          ['terran', '#5f8f7b', '#325661', '#7cc7db'],
          ['rock', '#9a938b', '#5a5550', null],
          ['metal', '#7e8896', '#424954', '#9ab0c7'],
        ]);
        kind = pal[0]; color = pal[1]; color2 = pal[2]; atmo = pal[3];
      }

      const name = pickUniqueName(rng, usedNames);
      const isLandingDepot = !isGas && (depotsPlaced === 0 || (depotsPlaced < 2 && i >= 2 && rng.chance(0.55)));
      const hasUpgrades = isLandingDepot && (depotsPlaced === 0 || rng.chance(0.75));
      if (isLandingDepot) depotsPlaced++;

      const radZone = (isGas && rng.chance(0.65)) || (archetype.id === 'pulsar' && rng.chance(0.3));
      const planet = addBody({
        id: `pl-${i}`,
        name,
        kind,
        parentId: null,
        radius,
        surfaceG,
        mu,
        semiMajor: a,
        ecc,
        argPeriapsis: rng.range(0, TAU),
        meanAnomaly0: rng.range(0, TAU),
        meanMotion: Math.sqrt(totalCentralMu / Math.pow(a, 3)),
        orbitDir: -1,
        color,
        color2,
        atmosphereColor: atmo,
        atmoRadius: atmo ? radius * 1.24 : 0,
        ringInner: hasRings ? radius * 1.32 : 0,
        ringOuter: hasRings ? ringOuter : 0,
        ringColor: hasRings ? rng.pick(['#d9ccb0', '#b5d6de', '#d8b7d4']) : null,
        landable: !isGas,
        solid: true,
        stormHazard: isGas,
        slippery,
        radRadius: radZone ? radius * 1.95 : 0,
        radIntensity: radZone ? 6 + sectorIndex * 1.8 : 0,
        soiRadius: soi,
        hasDepot: isLandingDepot,
        hasUpgrades,
        hasPads: isLandingDepot,
        padAngle: -PI / 2,
        desc: isGas
          ? 'High-gravity giant. Strong slingshot well and orbital Sky-Dock.'
          : `${surfaceG.toFixed(0)} m/s² gravity · ${isLandingDepot ? (hasUpgrades ? 'Full Depot & Upgrades.' : 'Refuel & Repair Depot.') : (slippery ? 'Low-traction ice surface.' : 'Uncharted surface.')}`,
        features: makeVisualSeed(rng, kind),
      });

      // Gas giants often host a floating Sky-Dock!
      if (isGas && (depotsPlaced < 2 || rng.chance(0.55))) {
        const dockR = (hasRings ? planet.ringOuter : radius * 1.4) + 72;
        stations.push({
          id: `st-${i}`,
          name: `${name} DOCK`,
          parentId: planet.id,
          orbitRadius: dockR,
          meanAnomaly0: rng.range(0, TAU),
          meanMotion: Math.sqrt(mu / Math.pow(dockR, 3)),
          orbitDir: -1,
          dockRadius: 46,
          hasDepot: true,
          hasUpgrades: true,
          desc: `Orbital Sky-Dock above ${name}. Refuel, repairs & upgrades.`,
        });
        depotsPlaced++;
      }

      // Moons inside planet's safe Hill sphere and reserved envelope
      let moonR = (hasRings ? planet.ringOuter : radius * 1.65) + 110;
      let actualOuter = ringOuter;
      for (let m = 0; m < moonMax; m++) {
        if (moonR > soi * 0.85) break;
        const mRad = rng.range(28, 46);
        const mG = rng.range(8, 15) + Math.min(8, sectorIndex * 0.8);
        const mMu = mG * mRad * mRad;
        addBody({
          id: `mn-${i}-${m}`,
          name: `${name} ${MOON_SUFFIXES[m]}`,
          kind: rng.pick(['rock', 'ice']),
          parentId: planet.id,
          radius: mRad,
          surfaceG: mG,
          mu: mMu,
          semiMajor: moonR,
          ecc: rng.range(0, 0.03),
          argPeriapsis: rng.range(0, TAU),
          meanAnomaly0: rng.range(0, TAU),
          meanMotion: Math.sqrt(mu / Math.pow(moonR, 3)),
          orbitDir: -1,
          color: m % 2 === 0 ? '#a8a298' : '#b9dce8',
          color2: '#5a5f66',
          atmosphereColor: null,
          atmoRadius: 0,
          landable: true,
          solid: true,
          slippery: m % 2 === 1,
          soiRadius: clamp(moonR * Math.pow(mMu / (3 * mu), 1 / 3), mRad * 2.1, 175),
          hasDepot: false,
          hasUpgrades: false,
          desc: `Natural moon orbiting ${name}. ${mG.toFixed(0)} m/s² surface gravity.`,
          features: makeVisualSeed(rng, 'rock'),
        });
        actualOuter = Math.max(actualOuter, moonR * 1.03 + mRad);
        moonR += rng.range(140, 190);
      }

      prevOuterReach = a * (1 + ecc) + actualOuter + 80;
    }
    const cursorR = prevOuterReach;

    // Guarantee at least 1 upgrade depot in every system
    if (depotsPlaced === 0) {
      const candidate = bodies.find((b) => b.landable);
      if (candidate) {
        candidate.hasDepot = true;
        candidate.hasUpgrades = true;
        candidate.hasPads = true;
        candidate.desc = 'Guild outpost. Refuel, repairs & upgrades.';
      }
    }

    // Debris asteroid belts increase danger and visual drama in Shattered Belt / deeper sectors
    const numBelts = archetype.id === 'shattered' ? 2 : rng.chance(0.7) ? 1 : 0;
    for (let b = 0; b < numBelts; b++) {
      const rMid = rng.range(920, cursorR - 220);
      debrisBelts.push({
        id: `belt-${b}`,
        innerR: rMid - 50,
        outerR: rMid + 50,
        count: Math.min(62, 26 + sectorIndex * 7),
        seed: sectorSeed + 101 + b * 31,
        speed: Math.sqrt(totalCentralMu / Math.pow(rMid, 3)) * 0.85,
        damage: 11 + sectorIndex * 3,
        rocks: [],
      });
    }

    // Transit Boost Rings keep wider outer systems snappy and thrilling without needing constant warp!
    const ringCount = clamp(1 + Math.floor(sectorIndex * 0.7), 2, 4);
    for (let r = 0; r < ringCount; r++) {
      const orbitR = rng.range(880, cursorR + 120);
      boostRings.push({
        id: `br-${r}`,
        orbitRadius: orbitR,
        meanAnomaly0: (r / ringCount) * TAU + rng.range(-0.35, 0.35),
        meanMotion: Math.sqrt(totalCentralMu / Math.pow(orbitR, 3)) * 0.82,
        orbitDir: -1,
        width: 72,
        boostDv: 74 + sectorIndex * 10,
        name: `BOOST RING ${r + 1}`,
      });
    }

    outerOrbit = cursorR + 580 * Math.pow(scaleFactor, 0.5);
  }

  // Populate deterministic rock particles inside each debris belt
  for (const belt of debrisBelts) {
    const brng = createRng(belt.seed);
    belt.rocks = [];
    for (let i = 0; i < belt.count; i++) {
      belt.rocks.push({
        r: brng.range(belt.innerR, belt.outerR),
        a0: brng.range(0, TAU),
        speedMul: brng.range(0.88, 1.12),
        size: brng.range(4, 11),
        rot: brng.range(0, TAU),
        rotSpeed: brng.range(-1.2, 1.2),
        verts: Array.from({ length: 6 }, () => brng.range(0.72, 1.22)),
      });
    }
  }

  // --- Interstellar Rim Jump Gate (advances to next sector!) ---
  const jumpGate = {
    id: 'gate-next',
    name: `SECTOR ${sectorIndex + 1} GATE`,
    parentId: null,
    orbitRadius: outerOrbit,
    meanAnomaly0: isHome ? -0.45 : rng.range(0, TAU),
    meanMotion: Math.sqrt(totalCentralMu / Math.pow(outerOrbit, 3)) * 0.6,
    orbitDir: -1,
    triggerRadius: 88,
    desc: `Jump relay leading deeper to Sector ${sectorIndex + 1}. Higher pay, tougher physics.`,
  };

  // --- Orbiting Survey Anomalies / Derelict Pods ---
  const anomalyCount = isHome ? 1 : rng.int(1, 2);
  for (let i = 0; i < anomalyCount; i++) {
    const orbR = isHome ? 1020 : rng.range(520, outerOrbit * 0.78);
    anomalies.push({
      id: `anom-${i}`,
      name: i === 0 ? 'DERELICT BEACON' : 'DRIFT RELAY',
      parentId: null,
      orbitRadius: orbR,
      meanAnomaly0: isHome ? -2.2 : rng.range(0, TAU),
      meanMotion: Math.sqrt(totalCentralMu / Math.pow(orbR, 3)),
      orbitDir: -1,
      scanRadius: 68,
      desc: 'Unclaimed transponder drifting on a solar orbit.',
    });
  }

  const system = {
    runSeed,
    sectorIndex,
    name: systemName,
    archetype,
    bodies,
    bodyById,
    stations,
    boostRings,
    debrisBelts,
    anomalies,
    jumpGate,
    outerRadius: outerOrbit + 260,
    totalCentralMu,
  };

  return system;
}

// Compute debris rock world position at time `t`
export function getBeltRockPos(belt, rock, t) {
  const a = rock.a0 - belt.speed * rock.speedMul * t;
  return { x: Math.cos(a) * rock.r, y: Math.sin(a) * rock.r, angle: a };
}
