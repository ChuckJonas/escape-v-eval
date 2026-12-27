/**
 * Escape-V — Procedural Star System & Universe Generator.
 *
 * Generates endless, deterministic star systems with escalating wonder and risk:
 *  - Sector 1: Cradle System (friendly, tight, fast, safe starting pad)
 *  - Sector 2+: Red Dwarfs, Dust/Debris Belts, Radiation Belts, Heavy Worlds
 *  - Sector 3+: Binary Stars (two stars orbiting a shared barycenter!)
 *  - Sector 4+: Pulsars with rotating radiation sweep beams
 *  - Sector 5+: Black Holes with accretion disks & extreme slingshot wells
 *
 * Difficulty depends strictly on sectorDepth + branch risk, NEVER on ship upgrades.
 */

import { PRNG, makeSystemName, makePlanetName, makeMoonName, makeStationName } from './rng.js';
import { UPGRADE_CATALOG } from './config.js';

export const SYSTEM_ARCHETYPES = {
  CRADLE: 'cradle',
  YELLOW_DWARF: 'yellow_dwarf',
  RED_DWARF: 'red_dwarf',
  BLUE_GIANT: 'blue_giant',
  BINARY: 'binary',
  PULSAR: 'pulsar',
  BLACK_HOLE: 'black_hole',
};

const PLANET_THEMES = {
  cradle: {
    base: '#3d7d96',
    accent: '#59a682',
    dark: '#1b3e52',
    atmo: 'rgba(104, 212, 232, 0.34)',
    hasCityLights: true,
    biome: 'Temperate',
  },
  ochre: {
    base: '#b8764b',
    accent: '#d99c6c',
    dark: '#5b331d',
    atmo: 'rgba(235, 165, 108, 0.22)',
    hasCityLights: false,
    biome: 'Arid Canyon',
  },
  ice: {
    base: '#8db7d2',
    accent: '#cce6f4',
    dark: '#3b5770',
    atmo: 'rgba(165, 224, 255, 0.25)',
    hasCityLights: false,
    biome: 'Cryo Crust',
  },
  volcanic: {
    base: '#4c3435',
    accent: '#e85d38',
    dark: '#221417',
    atmo: 'rgba(255, 102, 56, 0.28)',
    hasCityLights: false,
    biome: 'Volcanic',
  },
  iron: {
    base: '#687484',
    accent: '#98a4b5',
    dark: '#2e3540',
    atmo: 'rgba(155, 175, 200, 0.16)',
    hasCityLights: false,
    biome: 'High-G Iron',
  },
  rock: {
    base: '#817d77',
    accent: '#aba49c',
    dark: '#3e3b38',
    atmo: null,
    hasCityLights: false,
    biome: 'Cratered Rock',
  },
  gas_amber: {
    base: '#c28b52',
    accent: '#e2ba86',
    dark: '#6c4223',
    atmo: 'rgba(240, 184, 112, 0.26)',
    hasCityLights: false,
    biome: 'Gas Giant',
  },
  gas_teal: {
    base: '#3a8b94',
    accent: '#7cd0cf',
    dark: '#19454f',
    atmo: 'rgba(102, 222, 220, 0.26)',
    hasCityLights: false,
    biome: 'Ice Giant',
  },
  gas_violet: {
    base: '#6b5399',
    accent: '#a98be0',
    dark: '#30224f',
    atmo: 'rgba(176, 134, 245, 0.28)',
    hasCityLights: false,
    biome: 'Magneto Giant',
  },
};

function pickArchetype(rng, sectorDepth, riskTier) {
  if (sectorDepth === 1) return SYSTEM_ARCHETYPES.CRADLE;
  if (sectorDepth === 2) {
    return riskTier > 0
      ? rng.pick([SYSTEM_ARCHETYPES.RED_DWARF, SYSTEM_ARCHETYPES.BINARY])
      : rng.pick([SYSTEM_ARCHETYPES.YELLOW_DWARF, SYSTEM_ARCHETYPES.RED_DWARF]);
  }
  if (sectorDepth === 3) {
    return riskTier > 0
      ? rng.pick([SYSTEM_ARCHETYPES.BINARY, SYSTEM_ARCHETYPES.PULSAR])
      : rng.pick([SYSTEM_ARCHETYPES.BINARY, SYSTEM_ARCHETYPES.BLUE_GIANT, SYSTEM_ARCHETYPES.RED_DWARF]);
  }
  if (sectorDepth === 4) {
    return riskTier > 0
      ? rng.pick([SYSTEM_ARCHETYPES.PULSAR, SYSTEM_ARCHETYPES.BLACK_HOLE])
      : rng.pick([SYSTEM_ARCHETYPES.BINARY, SYSTEM_ARCHETYPES.PULSAR, SYSTEM_ARCHETYPES.BLUE_GIANT]);
  }
  const pool = riskTier > 0
    ? [SYSTEM_ARCHETYPES.BLACK_HOLE, SYSTEM_ARCHETYPES.PULSAR, SYSTEM_ARCHETYPES.BINARY, SYSTEM_ARCHETYPES.BLUE_GIANT]
    : [SYSTEM_ARCHETYPES.BINARY, SYSTEM_ARCHETYPES.BLUE_GIANT, SYSTEM_ARCHETYPES.PULSAR, SYSTEM_ARCHETYPES.BLACK_HOLE, SYSTEM_ARCHETYPES.RED_DWARF];
  return rng.pick(pool);
}

function getArchetypeLabel(archetype) {
  switch (archetype) {
    case SYSTEM_ARCHETYPES.CRADLE: return 'G-Class Main Sequence';
    case SYSTEM_ARCHETYPES.YELLOW_DWARF: return 'G-Class Star';
    case SYSTEM_ARCHETYPES.RED_DWARF: return 'M-Class Red Dwarf';
    case SYSTEM_ARCHETYPES.BLUE_GIANT: return 'B-Class Blue Giant';
    case SYSTEM_ARCHETYPES.BINARY: return 'Binary Star System';
    case SYSTEM_ARCHETYPES.PULSAR: return 'Magnetar Pulsar';
    case SYSTEM_ARCHETYPES.BLACK_HOLE: return 'Singularity Well';
    default: return 'Unknown System';
  }
}

function pickShopInventory(rng, sectorDepth, isMajorHub) {
  const eligible = UPGRADE_CATALOG.filter((u) => u.minSector <= sectorDepth);
  const shuffled = rng.shuffle(eligible);
  const count = isMajorHub ? Math.min(5, eligible.length) : Math.min(3, eligible.length);
  return shuffled.slice(0, count).map((u) => u.id);
}

function assignMassClass(mu) {
  if (mu >= 5000000) return 5;
  if (mu >= 900000) return 4;
  if (mu >= 320000) return 3;
  if (mu >= 100000) return 2;
  return 1;
}

/**
 * Generates a complete star system for a given run seed, sector depth (1..inf),
 * and route choice index (0 = standard frontier, 1 = high-risk frontier).
 */
export function generateStarSystem(runSeed, sectorDepth = 1, routeRisk = 0, branchSalt = 0) {
  const sysSeed = ((runSeed * 2654435761) ^ (sectorDepth * 374761393) ^ (routeRisk * 668265263) ^ (branchSalt * 1442695041)) >>> 0;
  const rng = new PRNG(sysSeed);
  const usedNames = new Set();

  const archetype = pickArchetype(rng, sectorDepth, routeRisk);
  const name = makeSystemName(rng, sectorDepth);
  const rewardMult = Number((1 + (sectorDepth - 1) * 0.45 + routeRisk * 0.35).toFixed(2));
  const scaleFactor = sectorDepth === 1 ? 1.0 : Math.min(1.65, 1.0 + (sectorDepth - 1) * 0.13 + routeRisk * 0.08);

  const bodies = [];
  const bodyById = new Map();
  const addBody = (body) => {
    body.massClass = assignMassClass(body.mu);
    body.surfaceGravity = body.radius > 0 ? body.mu / (body.radius * body.radius) : 0;
    // Reference 1.0 G = 75 m/s^2 (Cradle Prime baseline)
    body.gravityG = body.surfaceGravity / 75;
    bodies.push(body);
    bodyById.set(body.id, body);
    return body;
  };

  // --- 1. Central Star(s) ---
  let centralMu = 14000000;
  const stars = [];
  let nebulaHue = 212;
  let pulsarBeams = null;

  if (archetype === SYSTEM_ARCHETYPES.CRADLE) {
    centralMu = 14000000;
    nebulaHue = 208;
    stars.push(addBody({
      id: 'star_0',
      name: 'SOL-CRADLE',
      kind: 'star',
      starType: 'yellow',
      parentId: null,
      orbitRadius: 0,
      omega: 0,
      phase0: 0,
      radius: 175,
      mu: centralMu,
      color: '#ffd984',
      glowColor: 'rgba(255, 198, 92, 0.45)',
      heatRadius: 380,
      heatIntensity: 48,
      landable: false,
      solid: true,
      fatal: true,
      soiRadius: 99999,
      description: 'Warm G-class star. Mild thermal corona.',
    }));
  } else if (archetype === SYSTEM_ARCHETYPES.BINARY) {
    centralMu = 16500000 * (1 + (sectorDepth - 2) * 0.08);
    nebulaHue = rng.int(18, 45);
    const sep = 270;
    const muA = centralMu * 0.58;
    const muB = centralMu * 0.42;
    // Exact two-body circular orbit around shared barycenter:
    // rA = sep * muB / (muA + muB), rB = sep * muA / (muA + muB)
    // omega = sqrt((muA + muB) / sep^3)
    const rA = sep * (muB / centralMu);
    const rB = sep * (muA / centralMu);
    const omegaBin = Math.sqrt(centralMu / (sep * sep * sep));
    const phaseBin = rng.range(0, Math.PI * 2);

    stars.push(addBody({
      id: 'star_0',
      name: `${name} A`,
      kind: 'star',
      starType: 'yellow',
      parentId: null,
      orbitRadius: rA,
      omega: omegaBin,
      phase0: phaseBin,
      radius: 135,
      mu: muA,
      color: '#ffcf70',
      glowColor: 'rgba(255, 180, 75, 0.46)',
      heatRadius: 310,
      heatIntensity: 62,
      landable: false,
      solid: true,
      fatal: true,
      soiRadius: 99999,
      description: 'Primary binary star orbiting the system barycenter.',
    }));

    stars.push(addBody({
      id: 'star_1',
      name: `${name} B`,
      kind: 'star',
      starType: 'red',
      parentId: null,
      orbitRadius: rB,
      omega: omegaBin,
      phase0: phaseBin + Math.PI,
      radius: 105,
      mu: muB,
      color: '#ff7b59',
      glowColor: 'rgba(255, 96, 68, 0.48)',
      heatRadius: 255,
      heatIntensity: 55,
      landable: false,
      solid: true,
      fatal: true,
      soiRadius: 99999,
      description: 'Companion dwarf star. Creates shifting gravity wells.',
    }));
  } else if (archetype === SYSTEM_ARCHETYPES.BLACK_HOLE) {
    centralMu = 24000000 * (1 + Math.max(0, sectorDepth - 4) * 0.08);
    nebulaHue = 268;
    stars.push(addBody({
      id: 'star_0',
      name: `${name} SINGULARITY`,
      kind: 'star',
      starType: 'black_hole',
      parentId: null,
      orbitRadius: 0,
      omega: 0,
      phase0: 0,
      radius: 115,
      mu: centralMu,
      color: '#05060b',
      glowColor: 'rgba(255, 134, 64, 0.58)',
      accretionOuter: 340,
      heatRadius: 430,
      heatIntensity: 88,
      landable: false,
      solid: true,
      fatal: true,
      soiRadius: 99999,
      description: 'Event horizon with superheated accretion disk. Extreme slingshots.',
    }));
  } else if (archetype === SYSTEM_ARCHETYPES.PULSAR) {
    centralMu = 18500000;
    nebulaHue = 245;
    pulsarBeams = {
      omega: 0.24 + rng.range(0, 0.08),
      phase0: rng.range(0, Math.PI * 2),
      halfWidth: 0.13, // radians half-width of each opposite beam
      maxRange: 2500 * scaleFactor,
      intensity: 64,
    };
    stars.push(addBody({
      id: 'star_0',
      name: `${name} PULSAR`,
      kind: 'star',
      starType: 'pulsar',
      parentId: null,
      orbitRadius: 0,
      omega: 0,
      phase0: 0,
      radius: 115,
      mu: centralMu,
      color: '#c9e8ff',
      glowColor: 'rgba(130, 175, 255, 0.6)',
      heatRadius: 340,
      heatIntensity: 68,
      landable: false,
      solid: true,
      fatal: true,
      soiRadius: 99999,
      description: 'Spinning neutron star with sweeping twin radiation beams.',
    }));
  } else if (archetype === SYSTEM_ARCHETYPES.BLUE_GIANT) {
    centralMu = 19500000;
    nebulaHue = 198;
    stars.push(addBody({
      id: 'star_0',
      name: `${name} PRIME`,
      kind: 'star',
      starType: 'blue',
      parentId: null,
      orbitRadius: 0,
      omega: 0,
      phase0: 0,
      radius: 215,
      mu: centralMu,
      color: '#a8dcff',
      glowColor: 'rgba(104, 186, 255, 0.54)',
      heatRadius: 520,
      heatIntensity: 78,
      landable: false,
      solid: true,
      fatal: true,
      soiRadius: 99999,
      description: 'Luminous blue giant with a broad thermal corona.',
    }));
  } else if (archetype === SYSTEM_ARCHETYPES.RED_DWARF) {
    centralMu = 12000000;
    nebulaHue = 12;
    stars.push(addBody({
      id: 'star_0',
      name: `${name} DWARF`,
      kind: 'star',
      starType: 'red',
      parentId: null,
      orbitRadius: 0,
      omega: 0,
      phase0: 0,
      radius: 145,
      mu: centralMu,
      color: '#ff8a65',
      glowColor: 'rgba(255, 108, 72, 0.45)',
      heatRadius: 315,
      heatIntensity: 52,
      landable: false,
      solid: true,
      fatal: true,
      soiRadius: 99999,
      description: 'Compact red dwarf with fast inner orbital periods.',
    }));
  } else {
    centralMu = 15200000;
    nebulaHue = rng.int(175, 235);
    stars.push(addBody({
      id: 'star_0',
      name: `${name} SOL`,
      kind: 'star',
      starType: 'yellow',
      parentId: null,
      orbitRadius: 0,
      omega: 0,
      phase0: 0,
      radius: 175,
      mu: centralMu,
      color: '#ffe08a',
      glowColor: 'rgba(255, 204, 96, 0.46)',
      heatRadius: 390,
      heatIntensity: 56,
      landable: false,
      solid: true,
      fatal: true,
      soiRadius: 99999,
      description: 'Main-sequence star with balanced orbital lanes.',
    }));
  }

  // --- 2. Planets, Moons, and Stations ---
  const planets = [];
  const stations = [];
  let homeBodyId = null;

  if (archetype === SYSTEM_ARCHETYPES.CRADLE) {
    // Hand-tuned starter system: rich, lively, forgiving, immediate wonder.
    // Planet 1: Scorch (inner volcanic/ochre rock, fast orbit)
    const p1Orbit = 780;
    const p1 = addBody({
      id: 'planet_0',
      name: 'Cinder',
      kind: 'planet',
      parentId: null,
      orbitRadius: p1Orbit,
      omega: Math.sqrt(centralMu / Math.pow(p1Orbit, 3)),
      phase0: rng.range(0.3, 1.3),
      radius: 62,
      mu: 230000, // g = 59.8 (0.80 G)
      theme: PLANET_THEMES.ochre,
      seed: rng.int(1, 99999),
      landable: true,
      solid: true,
      services: { fuel: true, repair: true, shipyard: false },
      shopItems: [],
      soiRadius: 215,
      description: 'Sun-baked inner outpost. Fast orbit, cheap fuel.',
    });
    planets.push(p1);

    // Planet 2: Cradle Prime (safe starting homeworld + close friendly moon Pebble!)
    const p2Orbit = 1480;
    const p2 = addBody({
      id: 'planet_1',
      name: 'Cradle Prime',
      kind: 'planet',
      parentId: null,
      orbitRadius: p2Orbit,
      omega: Math.sqrt(centralMu / Math.pow(p2Orbit, 3)),
      phase0: rng.range(2.2, 3.2),
      radius: 86,
      mu: 545000, // g = 73.7 (0.98 G), Hill radius ~350
      theme: PLANET_THEMES.cradle,
      seed: rng.int(1, 99999),
      landable: true,
      solid: true,
      services: { fuel: true, repair: true, shipyard: true },
      shopItems: ['thruster_2', 'fuel_2', 'rcs_2', 'hull_2', 'scanner_1'],
      soiRadius: 345,
      description: 'Temperate homeworld & full shipyard. Safe starting harbor.',
    });
    planets.push(p2);
    homeBodyId = p2.id;

    // Moon 2a: Pebble (gentle moon of Cradle Prime — ideal first flight!)
    const m2aOrbit = 238;
    addBody({
      id: 'moon_1_0',
      name: 'Pebble',
      kind: 'moon',
      parentId: p2.id,
      orbitRadius: m2aOrbit,
      omega: Math.sqrt(p2.mu / Math.pow(m2aOrbit, 3)),
      phase0: rng.range(-0.6, 0.6),
      radius: 35,
      mu: 44000, // g = 35.9 (0.48 G) — gentle!
      theme: PLANET_THEMES.rock,
      seed: rng.int(1, 99999),
      landable: true,
      solid: true,
      services: { fuel: true, repair: true, shipyard: false },
      shopItems: [],
      soiRadius: 96,
      description: 'Gentle low-G research moon orbiting Cradle Prime.',
    });

    // Planet 3: Vespera (ice world with rings + uninhabited moon + orbital relay)
    const p3Orbit = 2240;
    const p3 = addBody({
      id: 'planet_2',
      name: 'Vespera',
      kind: 'planet',
      parentId: null,
      orbitRadius: p3Orbit,
      omega: Math.sqrt(centralMu / Math.pow(p3Orbit, 3)),
      phase0: rng.range(4.1, 5.2),
      radius: 96,
      mu: 760000, // g = 82.5 (1.10 G)
      theme: PLANET_THEMES.ice,
      rings: { inner: 122, outer: 158, color: 'rgba(165, 220, 245, 0.25)' },
      seed: rng.int(1, 99999),
      landable: true,
      solid: true,
      services: { fuel: true, repair: true, shipyard: true },
      shopItems: ['shield_1', 'scoop_1', 'autobrake_1', 'fuel_2', 'hull_2'],
      soiRadius: 495,
      description: 'Ringed cryo-world with frontier outfitting yard.',
    });
    planets.push(p3);

    const m3aOrbit = 285;
    addBody({
      id: 'moon_2_0',
      name: 'Rime',
      kind: 'moon',
      parentId: p3.id,
      orbitRadius: m3aOrbit,
      omega: Math.sqrt(p3.mu / Math.pow(m3aOrbit, 3)),
      phase0: rng.range(0, Math.PI * 2),
      radius: 34,
      mu: 38000, // g = 32.9 (0.44 G)
      theme: PLANET_THEMES.ice,
      seed: rng.int(1, 99999),
      landable: true,
      solid: true,
      services: { fuel: false, repair: false, shipyard: false },
      shopItems: [],
      soiRadius: 94,
      description: 'Uninhabited frost moon. No station services.',
    });

    // Planet 4: Boreas (Outer Gas Giant — awesome slingshots + Orbital Depot + Moon)
    const p4Orbit = 3150;
    const p4 = addBody({
      id: 'planet_3',
      name: 'Boreas',
      kind: 'planet',
      isGasGiant: true,
      parentId: null,
      orbitRadius: p4Orbit,
      omega: Math.sqrt(centralMu / Math.pow(p4Orbit, 3)),
      phase0: rng.range(0.5, 2.0),
      radius: 132,
      mu: 1650000, // Wide slingshot well! Hill radius ~760
      theme: PLANET_THEMES.gas_teal,
      rings: { inner: 164, outer: 224, color: 'rgba(130, 224, 222, 0.22)' },
      seed: rng.int(1, 99999),
      landable: false,
      solid: true,
      fatal: true, // Crushing atmosphere
      services: { fuel: false, repair: false, shipyard: false },
      shopItems: [],
      soiRadius: 740,
      description: 'Gas giant (no solid surface). Prime gravity-assist slingshot hub.',
    });
    planets.push(p4);

    // Orbital Depot around Boreas
    const stOrbit = 262;
    const st = addBody({
      id: 'station_3',
      name: 'Boreas Dock',
      kind: 'station',
      parentId: p4.id,
      orbitRadius: stOrbit,
      omega: Math.sqrt(p4.mu / Math.pow(stOrbit, 3)),
      phase0: rng.range(0, Math.PI * 2),
      radius: 22,
      mu: 1200, // Gentle station capture micro-gravity
      landable: true,
      solid: true,
      services: { fuel: true, repair: true, shipyard: true },
      shopItems: ['thruster_2', 'scoop_1', 'shield_1', 'autobrake_1', 'scanner_1'],
      soiRadius: 55,
      description: 'Orbital docking ring above Boreas. Fuel, repair & shipyard.',
    });
    stations.push(st);

    const m4aOrbit = 435;
    addBody({
      id: 'moon_3_0',
      name: 'Kestrel',
      kind: 'moon',
      parentId: p4.id,
      orbitRadius: m4aOrbit,
      omega: Math.sqrt(p4.mu / Math.pow(m4aOrbit, 3)),
      phase0: rng.range(0, Math.PI * 2),
      radius: 44,
      mu: 82000, // g = 42.4 (0.57 G)
      theme: PLANET_THEMES.ochre,
      seed: rng.int(1, 99999),
      landable: true,
      solid: true,
      services: { fuel: true, repair: false, shipyard: false },
      shopItems: [],
      soiRadius: 122,
      description: 'Outer mining moon with fuel pumps (no hull repair).',
    });
  } else {
    // Procedural generation for Sector 2..∞
    const planetCount = rng.int(4, 5);
    const minFirstOrbit = (archetype === SYSTEM_ARCHETYPES.BINARY ? 840 : archetype === SYSTEM_ARCHETYPES.BLUE_GIANT ? 920 : 720) * scaleFactor;
    let cursorOrbit = minFirstOrbit;

    // Guarantee at least 2 shipyards and 1 orbital station per sector
    const shipyardIndices = new Set([rng.int(0, 1), rng.int(2, planetCount - 1)]);

    for (let i = 0; i < planetCount; i++) {
      const pName = makePlanetName(rng, usedNames);
      const isInner = i === 0;
      const isOuterGiant = (i === planetCount - 1 && rng.chance(0.8)) || (i === planetCount - 2 && rng.chance(0.45));
      const isHighG = !isOuterGiant && !isInner && sectorDepth >= 2 && rng.chance(0.32 + sectorDepth * 0.05);

      let radius, mu, theme, isGasGiant = false, radRadius = 0, radIntensity = 0;
      let rings = null;

      if (isOuterGiant) {
        isGasGiant = true;
        radius = rng.range(122, 152);
        mu = rng.range(1550000, 2300000) * (1 + Math.min(0.45, (sectorDepth - 1) * 0.06));
        theme = rng.pick([PLANET_THEMES.gas_amber, PLANET_THEMES.gas_teal, PLANET_THEMES.gas_violet]);
        if (rng.chance(0.75)) {
          rings = {
            inner: radius * 1.24,
            outer: radius * rng.range(1.58, 1.85),
            color: theme === PLANET_THEMES.gas_amber
              ? 'rgba(240, 195, 130, 0.24)'
              : theme === PLANET_THEMES.gas_violet
                ? 'rgba(185, 145, 245, 0.24)'
                : 'rgba(130, 224, 222, 0.24)',
          };
        }
        // Magnetized gas giants in Sector 2+ can have a radiation belt
        if (sectorDepth >= 2 && rng.chance(0.55 + routeRisk * 0.2)) {
          radRadius = radius * rng.range(2.1, 2.65);
          radIntensity = 24 + sectorDepth * 6;
        }
      } else if (isHighG) {
        radius = rng.range(86, 108);
        // 1.35G to 2.05G depending on sector depth
        const targetG = Math.min(2.1, rng.range(1.25, 1.55) + (sectorDepth - 2) * 0.14);
        mu = targetG * 75 * radius * radius;
        theme = PLANET_THEMES.iron;
      } else if (isInner) {
        radius = rng.range(58, 76);
        const targetG = rng.range(0.72, 1.15);
        mu = targetG * 75 * radius * radius;
        theme = rng.chance(0.55) ? PLANET_THEMES.volcanic : PLANET_THEMES.ochre;
      } else {
        radius = rng.range(68, 94);
        const targetG = rng.range(0.75, 1.28);
        mu = targetG * 75 * radius * radius;
        theme = rng.pick([PLANET_THEMES.ochre, PLANET_THEMES.ice, PLANET_THEMES.rock, PLANET_THEMES.cradle]);
        if (rng.chance(0.28)) {
          rings = { inner: radius * 1.28, outer: radius * 1.62, color: 'rgba(180, 212, 238, 0.22)' };
        }
      }

      const hillR = cursorOrbit * Math.cbrt(mu / (3 * centralMu));
      const soiRadius = Math.max(radius * 2.2, Math.min(hillR * 0.96, 860));

      const hasShipyard = !isGasGiant && shipyardIndices.has(i);
      const hasFuel = !isGasGiant && (hasShipyard || rng.chance(0.68));
      const hasRepair = !isGasGiant && (hasShipyard || (hasFuel && rng.chance(0.6)));
      const shopItems = hasShipyard ? pickShopInventory(rng, sectorDepth, i <= 1) : [];

      let desc = `${theme.biome} world.`;
      if (isGasGiant) desc = radRadius > 0 ? 'Magnetized gas giant with radiation belt. No solid surface.' : 'Gas giant (no solid surface). High-delta-v gravity slingshot.';
      else if (hasShipyard) desc = `${theme.biome} hub. Fuel, repair & shipyard upgrades.`;
      else if (hasFuel && hasRepair) desc = `${theme.biome} outpost. Fuel and hull repair.`;
      else if (hasFuel) desc = `${theme.biome} fuel depot. No repair bay.`;
      else desc = `Uninhabited ${theme.biome.toLowerCase()} body. High-bounty contracts.`;

      const planet = addBody({
        id: `planet_${i}`,
        name: pName,
        kind: 'planet',
        isGasGiant,
        parentId: null,
        orbitRadius: cursorOrbit,
        omega: Math.sqrt(centralMu / Math.pow(cursorOrbit, 3)) * (rng.chance(0.08) && sectorDepth >= 3 ? -1 : 1),
        phase0: rng.range(0, Math.PI * 2),
        radius,
        mu,
        theme,
        rings,
        radRadius,
        radIntensity,
        seed: rng.int(1, 99999),
        landable: !isGasGiant,
        solid: true,
        fatal: isGasGiant,
        services: { fuel: hasFuel, repair: hasRepair, shipyard: hasShipyard },
        shopItems,
        soiRadius,
        description: desc,
      });
      planets.push(planet);

      if (!homeBodyId && !isGasGiant && hasFuel) {
        homeBodyId = planet.id;
      }

      // Moons & Orbital Stations around this planet
      const maxMoons = isGasGiant ? 2 : (hillR > 260 ? 1 : 0);
      let moonCursor = isGasGiant ? Math.max(radius * 2.15, (rings ? rings.outer + 70 : radius * 2.1)) : Math.max(radius * 2.55, 225);

      // Put an Orbital Station around gas giants (or one planet without ground services)
      if (isGasGiant) {
        const stName = makeStationName(rng, usedNames);
        const stOrbit = Math.max(rings ? rings.outer + 54 : radius * 1.9, radRadius ? radRadius + 45 : radius * 1.9);
        const st = addBody({
          id: `station_${i}`,
          name: stName,
          kind: 'station',
          parentId: planet.id,
          orbitRadius: stOrbit,
          omega: Math.sqrt(planet.mu / Math.pow(stOrbit, 3)),
          phase0: rng.range(0, Math.PI * 2),
          radius: 22,
          mu: 1200,
          landable: true,
          solid: true,
          services: { fuel: true, repair: true, shipyard: true },
          shopItems: pickShopInventory(rng, sectorDepth, true),
          soiRadius: 56,
          description: `Orbital port above ${pName}. Safe docking, fuel, repair & upgrades.`,
        });
        stations.push(st);
        if (!homeBodyId) homeBodyId = st.id;
        moonCursor = stOrbit + 145;
      }

      for (let m = 0; m < maxMoons; m++) {
        if (moonCursor + 50 > hillR * 0.85) break;
        const mName = makeMoonName(rng, usedNames);
        const mRadius = rng.range(30, 44);
        const mG = rng.range(0.32, 0.62);
        const mMu = mG * 75 * mRadius * mRadius;
        const mFuel = rng.chance(0.5);
        const mRepair = mFuel && rng.chance(0.45);
        const moonHill = moonCursor * Math.cbrt(mMu / (3 * planet.mu));

        addBody({
          id: `moon_${i}_${m}`,
          name: mName,
          kind: 'moon',
          parentId: planet.id,
          orbitRadius: moonCursor,
          omega: Math.sqrt(planet.mu / Math.pow(moonCursor, 3)),
          phase0: rng.range(0, Math.PI * 2),
          radius: mRadius,
          mu: mMu,
          theme: rng.pick([PLANET_THEMES.rock, PLANET_THEMES.ice, PLANET_THEMES.ochre]),
          seed: rng.int(1, 99999),
          landable: true,
          solid: true,
          services: { fuel: mFuel, repair: mRepair, shipyard: false },
          shopItems: [],
          soiRadius: Math.max(mRadius * 2.75, Math.min(moonHill * 1.1, 132)),
          description: mFuel
            ? `Low-G moon orbiting ${pName}. Basic resupply pad.`
            : `Barren moon orbiting ${pName}. No station services.`,
        });
        moonCursor += rng.range(145, 200);
      }

      // Advance orbital spacing generously so Hill spheres never overlap
      const stepBase = (isGasGiant ? 880 : 660) * scaleFactor;
      cursorOrbit += stepBase + rng.range(60, 210) * scaleFactor;
    }

    // Fallback entry station if every inner planet was uninhabited
    if (!homeBodyId) {
      const targetP = planets[0];
      const st = addBody({
        id: 'station_entry',
        name: makeStationName(rng, usedNames),
        kind: 'station',
        parentId: targetP.id,
        orbitRadius: targetP.radius + 145,
        omega: Math.sqrt(targetP.mu / Math.pow(targetP.radius + 145, 3)),
        phase0: 0,
        radius: 22,
        mu: 1200,
        landable: true,
        solid: true,
        services: { fuel: true, repair: true, shipyard: true },
        shopItems: pickShopInventory(rng, sectorDepth, true),
        soiRadius: 56,
        description: 'Frontier relay station. Safe docking, fuel & upgrades.',
      });
      stations.push(st);
      homeBodyId = st.id;
    }
  }

  // --- 3. Outer System Radius & Two Frontier Slipstream Jump Gates ---
  const outermostPlanet = planets[planets.length - 1];
  const systemOuterRadius = outermostPlanet.orbitRadius + 720 * scaleFactor;

  // Preview next sectors for roguelike route choice!
  const nextStdSeed = ((runSeed * 2654435761) ^ ((sectorDepth + 1) * 374761393) ^ (0 * 668265263) ^ ((branchSalt * 2 + 1) * 1442695041)) >>> 0;
  const nextRiskSeed = ((runSeed * 2654435761) ^ ((sectorDepth + 1) * 374761393) ^ (1 * 668265263) ^ ((branchSalt * 2 + 2) * 1442695041)) >>> 0;
  const stdArchetype = pickArchetype(new PRNG(nextStdSeed), sectorDepth + 1, 0);
  const riskArchetype = pickArchetype(new PRNG(nextRiskSeed), sectorDepth + 1, 1);
  const stdNextName = makeSystemName(new PRNG(nextStdSeed), sectorDepth + 1);
  const riskNextName = makeSystemName(new PRNG(nextRiskSeed), sectorDepth + 1);

  const gateOrbitStd = outermostPlanet.orbitRadius + 460 * scaleFactor;
  const gatePhase = rng.range(0, Math.PI * 2);

  addBody({
    id: 'gate_standard',
    name: `Gate → ${stdNextName}`,
    kind: 'gate',
    parentId: null,
    orbitRadius: gateOrbitStd,
    omega: Math.sqrt(centralMu / Math.pow(gateOrbitStd, 3)),
    phase0: gatePhase,
    radius: 30,
    mu: 900,
    landable: true, // Docking triggers station/jump panel
    solid: true,
    services: { fuel: true, repair: true, shipyard: false, jumpGate: true },
    shopItems: [],
    soiRadius: 72,
    jumpMeta: {
      nextSector: sectorDepth + 1,
      routeRisk: 0,
      branchSalt: branchSalt * 2 + 1,
      targetName: stdNextName,
      targetArchetypeLabel: getArchetypeLabel(stdArchetype),
      rewardMult: Number((1 + sectorDepth * 0.45).toFixed(2)),
    },
    description: `Slipstream Gate to Sector ${sectorDepth + 1} (${getArchetypeLabel(stdArchetype)}). Standard risk.`,
  });

  const gateOrbitRisk = outermostPlanet.orbitRadius + 560 * scaleFactor;
  addBody({
    id: 'gate_frontier',
    name: `Hazard Gate → ${riskNextName}`,
    kind: 'gate',
    parentId: null,
    orbitRadius: gateOrbitRisk,
    omega: Math.sqrt(centralMu / Math.pow(gateOrbitRisk, 3)),
    phase0: gatePhase + Math.PI * 0.92,
    radius: 30,
    mu: 900,
    landable: true,
    solid: true,
    services: { fuel: true, repair: false, shipyard: false, jumpGate: true },
    shopItems: [],
    soiRadius: 72,
    jumpMeta: {
      nextSector: sectorDepth + 1,
      routeRisk: 1,
      branchSalt: branchSalt * 2 + 2,
      targetName: riskNextName,
      targetArchetypeLabel: getArchetypeLabel(riskArchetype),
      rewardMult: Number((1 + sectorDepth * 0.45 + 0.35).toFixed(2)),
    },
    description: `High-Risk Gate to Sector ${sectorDepth + 1} (${getArchetypeLabel(riskArchetype)}). Higher payouts!`,
  });

  // --- 4. Slipstream Accelerator Rings (keep wide systems fast & fun!) ---
  const boosters = [];
  const boosterCount = sectorDepth === 1 ? 2 : Math.min(5, 2 + sectorDepth);
  for (let b = 0; b < boosterCount; b++) {
    const pIdx = Math.min(planets.length - 1, b % planets.length);
    const nextIdx = Math.min(planets.length - 1, pIdx + 1);
    const orbitR = pIdx === nextIdx
      ? planets[pIdx].orbitRadius + 280
      : (planets[pIdx].orbitRadius + planets[nextIdx].orbitRadius) * 0.5;
    boosters.push({
      id: `booster_${b}`,
      name: `Slip-Ring ${b + 1}`,
      orbitRadius: orbitR,
      omega: Math.sqrt(centralMu / Math.pow(orbitR, 3)),
      phase0: rng.range(0, Math.PI * 2),
      radius: 34,
      boostDeltaV: 62 + sectorDepth * 8,
      fuelGrant: 4, // Tiny capacitor fuel trickle on pass-through!
    });
  }

  // --- 5. Orbiting Asteroid Debris Belts (Sector 2+, or very sparse scenic outer rocks) ---
  const debris = [];
  if (sectorDepth >= 2) {
    const beltCount = sectorDepth >= 4 ? 2 : 1;
    for (let bl = 0; bl < beltCount; bl++) {
      const pIdx = Math.min(planets.length - 2, bl === 0 ? 1 : 2);
      const beltR = (planets[pIdx].orbitRadius + planets[pIdx + 1].orbitRadius) * 0.5;
      const rockCount = Math.min(28, 12 + sectorDepth * 3 + routeRisk * 4);
      for (let r = 0; r < rockCount; r++) {
        const rOrb = beltR + rng.range(-75, 75);
        debris.push({
          id: `debris_${bl}_${r}`,
          orbitRadius: rOrb,
          omega: Math.sqrt(centralMu / Math.pow(rOrb, 3)),
          phase0: (r / rockCount) * Math.PI * 2 + rng.range(-0.14, 0.14),
          radius: rng.range(7, 15),
          spin: rng.range(-1.6, 1.6),
          shapeSeed: rng.int(1, 9999),
        });
      }
    }
  }

  // --- 6. Drifting Salvage Pods (used by Salvage side/main missions) ---
  const derelicts = [];
  const derelictCount = 2;
  for (let d = 0; d < derelictCount; d++) {
    const pIdx = rng.int(0, Math.max(0, planets.length - 2));
    const dOrb = (planets[pIdx].orbitRadius + planets[Math.min(planets.length - 1, pIdx + 1)].orbitRadius) * 0.5 + rng.range(-40, 40);
    derelicts.push({
      id: `derelict_${d}`,
      name: `Beacon Pod #${sectorDepth}${d + 1}`,
      orbitRadius: dOrb,
      omega: Math.sqrt(centralMu / Math.pow(dOrb, 3)),
      phase0: rng.range(0, Math.PI * 2),
      radius: 16,
      salvaged: false,
    });
  }

  // Pre-build topological evaluation order (parents always before children)
  const evalOrder = [];
  const visited = new Set();
  const visit = (b) => {
    if (visited.has(b.id)) return;
    if (b.parentId) visit(bodyById.get(b.parentId));
    visited.add(b.id);
    evalOrder.push(b);
  };
  for (const b of bodies) visit(b);

  // Gravity-bearing bodies list (all bodies with mu > 0)
  const gravityBodies = evalOrder.filter((b) => b.mu > 0);

  return {
    seed: sysSeed,
    runSeed,
    sectorDepth,
    routeRisk,
    branchSalt,
    name,
    archetype,
    archetypeLabel: getArchetypeLabel(archetype),
    rewardMult,
    scaleFactor,
    centralMu,
    nebulaHue,
    stars,
    bodies: evalOrder,
    bodyById,
    gravityBodies,
    planets,
    stations,
    boosters,
    debris,
    derelicts,
    pulsarBeams,
    homeBodyId,
    systemOuterRadius,
  };
}
