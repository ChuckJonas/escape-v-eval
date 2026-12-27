/**
 * Escape-V — Endless Procedural Starmap & Star System Generator
 *
 * Generates an infinite 2D frontier of compact, physically coherent solar systems:
 * - Depth 0 (Starter Cradle): Safe temperate start on Haven Pad, brisk orbits, forgiving gravity.
 * - Depth 1–2 (Frontier): Ringed giants, debris belts, hot inner cinder worlds, moon networks.
 * - Depth 3–4 (Deep Sector): True binary stars orbiting their mutual barycenter, radiation belts,
 *   and orbital Flux Rings (physical mass-driver gates) that keep larger systems fast and exciting.
 * - Depth 5+ (Uncharted Drift): High-mass micro-singularities, super-heavy iron worlds, high rewards.
 */

import { UPGRADES } from './config.js';
import { createRng, hashCoords, hypot2, TAU, clamp } from './math.js';

const STAR_PREFIXES = [
  'SOLACE', 'KESTREL', 'HALCYON', 'VELA', 'TARSUS', 'CYGNUS', 'AURELIA',
  'ORIONIS', 'MERIDIAN', 'PERSEUS', 'LYRA', 'CASTOR', 'CORVUS', 'ALTAIR',
  'DRACO', 'ANTARES', 'HYPERION', 'PAVO', 'CARINA', 'FORNAX', 'CETUS', 'NORMA',
];

const PLANET_NAMES = [
  'Vespera', 'Cinder', 'Boreas', 'Talos', 'Nereid', 'Oakhaven', 'Pyra',
  'Kallisto', 'Veridian', 'Sable', 'Ferrum', 'Zephyr', 'Myra', 'Chrona',
  'Rhea', 'Dune-IV', 'Gliese', 'Thule', 'Aegis', 'Calypso', 'Erebus', 'Ikaros',
];

const MOON_SUFFIXES = ['I', 'II', 'III', 'a', 'b'];

const BIOMES = {
  temperate: { label: 'Temperate Terrace', color: '#4d9be6', accent: '#68c98c', atmo: 'rgba(95, 190, 255, 0.22)' },
  cinder: { label: 'Volcanic Cinder', color: '#c85232', accent: '#f59e0b', atmo: 'rgba(255, 110, 55, 0.20)' },
  arid: { label: 'Ochre Mesa', color: '#c98a4b', accent: '#e2b679', atmo: 'rgba(235, 180, 110, 0.16)' },
  cryo: { label: 'Cryo Glacier', color: '#82c4e6', accent: '#d8f3ff', atmo: 'rgba(150, 225, 255, 0.18)' },
  giant: { label: 'Banded Super-World', color: '#7e6bc4', accent: '#c3b2f5', atmo: 'rgba(155, 130, 245, 0.25)' },
  iron: { label: 'Heavy Iron Core', color: '#7c8798', accent: '#b0c0d4', atmo: 'rgba(160, 185, 215, 0.15)' },
  moon_rock: { label: 'Cratered Regolith', color: '#8b95a5', accent: '#aeb8c7', atmo: null },
  moon_ice: { label: 'Subsurface Ice Moon', color: '#7bb5cc', accent: '#bce7f7', atmo: null },
  moon_sulfur: { label: 'Sulfur Tidal Moon', color: '#cbb04c', accent: '#f0db7d', atmo: null },
};

export class Universe {
  constructor(runSeed) {
    this.runSeed = runSeed >>> 0;
    this.nodes = new Map(); // key "gx,gy" -> starmap node metadata + cached generated system
    this.currentKey = '0,0';
    this.visitedKeys = new Set(['0,0']);
    this.ensureNeighborhood(0, 0, 2);
  }

  keyOf(gx, gy) {
    return `${gx},${gy}`;
  }

  getNode(gx, gy) {
    const key = this.keyOf(gx, gy);
    if (!this.nodes.has(key)) {
      this.nodes.set(key, this._createNodeMeta(gx, gy));
    }
    return this.nodes.get(key);
  }

  ensureNeighborhood(cx, cy, radius = 2) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy <= radius * radius + 1) {
          this.getNode(cx + dx, cy + dy);
        }
      }
    }
  }

  _createNodeMeta(gx, gy) {
    const seed = hashCoords(gx, gy, this.runSeed);
    const rng = createRng(seed);
    const depth = Math.round(hypot2(gx, gy));

    // Starmap 2D coordinates (in light-years) with organic jitter except origin
    const jx = gx === 0 && gy === 0 ? 0 : rng.range(-0.28, 0.28);
    const jy = gx === 0 && gy === 0 ? 0 : rng.range(-0.28, 0.28);
    const mapX = (gx + jx) * 4.2;
    const mapY = (gy + jy) * 4.2;

    let archetype = 'Cradle Single';
    let starColor = '#ffcf6e';
    let hazardSummary = 'Calm space · Guild shipyards';

    if (depth === 0) {
      archetype = 'Cradle System';
      starColor = '#ffd166';
      hazardSummary = 'Safe Sector · Full Shipyard';
    } else if (depth === 1) {
      archetype = rng.chance(0.5) ? 'Frontier Giant' : 'Amber Reach';
      starColor = archetype === 'Frontier Giant' ? '#ffb35c' : '#ffe082';
      hazardSummary = 'Moderate gravity · Ring debris';
    } else if (depth === 2) {
      archetype = rng.chance(0.45) ? 'Binary Suns' : 'Radiation Giant';
      starColor = archetype === 'Binary Suns' ? '#7dd3fc' : '#fb923c';
      hazardSummary = archetype === 'Binary Suns'
        ? 'Twin stars · Flux Highway'
        : 'Magnetosphere belts · Rich moons';
    } else if (depth <= 4) {
      const roll = rng.next();
      if (roll < 0.45) {
        archetype = 'Binary Suns';
        starColor = '#93c5fd';
        hazardSummary = 'Dynamic binary · Flux Rings';
      } else if (roll < 0.78) {
        archetype = 'Heavy Forge';
        starColor = '#f97316';
        hazardSummary = 'High-G iron worlds · Thermal corona';
      } else {
        archetype = 'Singularity Pair';
        starColor = '#c084fc';
        hazardSummary = 'Micro-singularity · Extreme slingshots';
      }
    } else {
      const roll = rng.next();
      if (roll < 0.4) {
        archetype = 'Singularity Pair';
        starColor = '#c084fc';
        hazardSummary = 'Deep Drift anomaly · Huge payouts';
      } else if (roll < 0.75) {
        archetype = 'Binary Suns';
        starColor = '#67e8f9';
        hazardSummary = 'Wide binary frontier · Flux network';
      } else {
        archetype = 'Heavy Forge';
        starColor = '#fb7185';
        hazardSummary = 'Extreme gravity & debris · Elite pay';
      }
    }

    const prefix = depth === 0 ? 'SOLACE' : STAR_PREFIXES[(seed >>> 5) % STAR_PREFIXES.length];
    const code = depth === 0 ? '01' : `${depth}${String.fromCharCode(65 + (seed % 26))}`;

    return {
      key: `${gx},${gy}`,
      gx,
      gy,
      seed,
      depth,
      name: `${prefix}-${code}`,
      archetype,
      starColor,
      hazardSummary,
      mapX,
      mapY,
      system: null,
    };
  }

  /**
   * Return immediate jumpable neighboring star system nodes around (gx, gy).
   */
  getNeighbors(gx, gy) {
    this.ensureNeighborhood(gx, gy, 2);
    const cur = this.getNode(gx, gy);
    const candidates = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const n = this.getNode(gx + dx, gy + dy);
        const lyDist = hypot2(n.mapX - cur.mapX, n.mapY - cur.mapY);
        const bearing = Math.atan2(n.mapY - cur.mapY, n.mapX - cur.mapX);
        candidates.push({
          node: n,
          lyDist,
          bearing,
        });
      }
    }
    // Sort by bearing for tidy compass ordering
    candidates.sort((a, b) => a.bearing - b.bearing);
    return candidates;
  }

  getCurrentNode() {
    const [gx, gy] = this.currentKey.split(',').map(Number);
    return this.getNode(gx, gy);
  }

  getCurrentSystem() {
    const node = this.getCurrentNode();
    if (!node.system) {
      node.system = generateStarSystem(node, this.getNeighbors(node.gx, node.gy));
    }
    return node.system;
  }

  travelTo(gx, gy) {
    this.ensureNeighborhood(gx, gy, 2);
    const node = this.getNode(gx, gy);
    this.currentKey = node.key;
    this.visitedKeys.add(node.key);
    if (!node.system) {
      node.system = generateStarSystem(node, this.getNeighbors(gx, gy));
    } else {
      // Refresh neighbor jump gates in case new neighbors were discovered
      node.system.jumpGates = buildJumpGates(node.system.heliopauseRadius, this.getNeighbors(gx, gy));
    }
    return node.system;
  }
}

function buildJumpGates(heliopauseRadius, neighbors) {
  return neighbors.map((nb) => {
    const gateR = heliopauseRadius * 0.90;
    return {
      id: `jump_${nb.node.key}`,
      targetKey: nb.node.key,
      targetName: nb.node.name,
      depth: nb.node.depth,
      archetype: nb.node.archetype,
      hazardSummary: nb.node.hazardSummary,
      lyDist: nb.lyDist,
      bearing: nb.bearing,
      x: gateR * Math.cos(nb.bearing),
      y: gateR * Math.sin(nb.bearing),
      triggerRadius: 520,
    };
  });
}

/**
 * Procedurally construct all stars, planets, moons, stations, debris rings, and Flux Rings
 * for a star system node.
 */
export function generateStarSystem(node, neighbors) {
  const rng = createRng(node.seed ^ 0xa5a55a5a);
  const depth = node.depth;
  const bodies = [];

  // System scale grows gently outward while staying brisk and engaging
  const scaleFactor = clamp(1 + depth * 0.14, 1.0, 1.95);
  let totalStarMu = 1.85e8 * clamp(1 + depth * 0.12, 1.0, 1.85);

  // --- 1. Central Star(s) or Binary / Singularity Pair ---
  if (node.archetype === 'Binary Suns' || node.archetype === 'Singularity Pair') {
    const isSingularity = node.archetype === 'Singularity Pair';
    const sep = 2150 * Math.min(1.3, scaleFactor);
    const ratioB = isSingularity ? 0.44 : rng.range(0.36, 0.48);
    const ratioA = 1 - ratioB;
    const muA = totalStarMu * ratioA;
    const muB = totalStarMu * ratioB;
    const nBin = Math.sqrt(totalStarMu / (sep * sep * sep));
    const phase = rng.range(0, TAU);

    // Star A orbits barycenter at rA = sep * ratioB
    const rA = sep * ratioB;
    const radiusA = rng.range(820, 960);
    bodies.push({
      id: `${node.key}_starA`,
      name: `${node.name} Alpha`,
      kind: 'star',
      landable: false,
      collidable: true,
      isSolid: false,
      parentIndex: -1,
      radius: radiusA,
      coronaRadius: radiusA * 1.48,
      mu: muA,
      soiRadius: sep * 2.5,
      color: '#93c5fd',
      accent: '#e0f2fe',
      orbit: { a: rA, e: 0, n: nBin, phase0: phase, argPeri: 0, dir: 1 },
    });

    // Companion B (either Secondary Star or Micro-Singularity!)
    const rB = sep * ratioA;
    const radiusB = isSingularity ? 165 : rng.range(620, 760);
    bodies.push({
      id: `${node.key}_starB`,
      name: isSingularity ? `${node.name} Dark Core` : `${node.name} Beta`,
      kind: isSingularity ? 'singularity' : 'star',
      landable: false,
      collidable: true,
      isSolid: false,
      parentIndex: -1,
      radius: radiusB,
      coronaRadius: isSingularity ? radiusB * 2.4 : radiusB * 1.45,
      mu: muB,
      soiRadius: sep * 2.0,
      color: isSingularity ? '#181028' : '#fb923c',
      accent: isSingularity ? '#c084fc' : '#fde68a',
      orbit: { a: rB, e: 0, n: nBin, phase0: phase + Math.PI, argPeri: 0, dir: 1 },
    });
  } else {
    const starRadius = depth === 0 ? 1050 : rng.range(1020, 1280);
    bodies.push({
      id: `${node.key}_star`,
      name: node.name,
      kind: 'star',
      landable: false,
      collidable: true,
      isSolid: false,
      parentIndex: -1,
      radius: starRadius,
      coronaRadius: depth === 0 ? starRadius * 1.38 : starRadius * (1.48 + Math.min(0.3, depth * 0.04)),
      mu: totalStarMu,
      soiRadius: 24000 * scaleFactor,
      color: node.starColor,
      accent: '#fffbeb',
      orbit: { a: 0, e: 0, n: 0, phase0: 0, argPeri: 0, dir: 1 },
    });
  }

  // --- 2. Planets & Moons ---
  const planetCount = depth === 0 ? 4 : rng.int(4, 5);
  const usedNames = new Set();
  const pickName = () => {
    for (let tries = 0; tries < 30; tries++) {
      const candidate = rng.pick(PLANET_NAMES);
      if (!usedNames.has(candidate)) {
        usedNames.add(candidate);
        return candidate;
      }
    }
    return `World-${usedNames.size + 1}`;
  };

  const isBinary = bodies.length === 2;
  let curOrbitR = isBinary ? 5400 : depth === 0 ? 3550 : 3700 * Math.min(1.2, scaleFactor);

  // Decide which planets host full Upgrade Tech Shipyards (1–2 per system, NOT every planet!)
  const shipyardSlotA = depth === 0 ? 1 : rng.int(1, planetCount - 1);
  const shipyardSlotB = planetCount >= 5 && rng.chance(0.45) ? planetCount - 1 : -1;

  const debris = [];

  for (let p = 0; p < planetCount; p++) {
    if (p > 0) {
      const stepGap = depth === 0
        ? [3250, 4400, 5200][p - 1] || 4800
        : rng.range(3400, 5100) * scaleFactor;
      curOrbitR += stepGap;
    }

    // Choose planet biome & physical characteristics
    let biomeKey = 'arid';
    let radius = rng.range(300, 430);
    let surfGrav = rng.range(24, 38); // Never exceeds comfortable base TWR (maxThrust = 102)

    if (depth === 0) {
      if (p === 0) {
        biomeKey = 'cinder';
        radius = 275;
        surfGrav = 21;
      } else if (p === 1) {
        // Starter world Vespera!
        biomeKey = 'temperate';
        radius = 360;
        surfGrav = 28;
      } else if (p === 2) {
        biomeKey = 'giant';
        radius = 520;
        surfGrav = 40;
      } else {
        biomeKey = 'cryo';
        radius = 320;
        surfGrav = 24;
      }
    } else {
      if (p === 0) {
        biomeKey = rng.chance(0.68) ? 'cinder' : 'iron';
        radius = rng.range(260, 360);
        surfGrav = biomeKey === 'iron' ? rng.range(46, 62) : rng.range(24, 36);
      } else if (p === planetCount - 2 || (p === 2 && rng.chance(0.6))) {
        biomeKey = 'giant';
        radius = rng.range(500, 660);
        surfGrav = rng.range(40, 54); // Large planets don't trap or slow down flight!
      } else if (p === planetCount - 1) {
        biomeKey = rng.chance(0.65) ? 'cryo' : 'iron';
        radius = rng.range(290, 420);
        surfGrav = biomeKey === 'iron' ? rng.range(48, 65) : rng.range(22, 34);
      } else {
        biomeKey = rng.pick(['temperate', 'arid', 'iron', 'cryo']);
        radius = rng.range(310, 440);
        surfGrav = biomeKey === 'iron' ? rng.range(45, 60) : rng.range(25, 38);
      }
    }

    const mu = surfGrav * radius * radius;
    const e = depth === 0 && p === 1 ? 0.02 : rng.range(0.01, 0.09);
    const n = Math.sqrt(totalStarMu / (curOrbitR * curOrbitR * curOrbitR));
    const equalGravR = curOrbitR * Math.sqrt(mu / totalStarMu);
    const biome = BIOMES[biomeKey];
    const pName = depth === 0 && p === 1 ? 'Vespera' : pickName();
    usedNames.add(pName);

    const hasUpgrades = p === shipyardSlotA || p === shipyardSlotB;
    const availableUpgrades = hasUpgrades ? pickStationUpgrades(rng, depth, p === 1 && depth === 0) : [];
    const fuelPrice = Math.round((depth === 0 && p === 1 ? 1.0 : rng.range(1.0, 1.55) + depth * 0.12) * 10) / 10;
    const repairPrice = Math.round((depth === 0 && p === 1 ? 1.4 : rng.range(1.4, 2.1) + depth * 0.15) * 10) / 10;

    // Optional magnetosphere radiation belt on outer-sector giant planets
    const hasRadBelt = biomeKey === 'giant' && depth >= 2 && rng.chance(0.75);
    // Optional visible ring debris around giant planets in depth >= 1
    const hasDebrisRing = biomeKey === 'giant' && depth >= 1 && !hasRadBelt && rng.chance(0.8);

    const planetIdx = bodies.length;
    bodies.push({
      id: `${node.key}_p${p}`,
      name: pName,
      kind: 'planet',
      biomeKey,
      biomeLabel: biome.label,
      landable: true,
      collidable: true,
      isSolid: true,
      parentIndex: isBinary ? -1 : 0, // Circumbinary planets orbit barycenter (-1)
      radius,
      mu,
      surfGrav,
      soiRadius: Math.max(radius * 2.6, equalGravR),
      color: biome.color,
      accent: biome.accent,
      atmoColor: biome.atmo,
      seed: rng.int(1, 999999),
      stationAngle: depth === 0 && p === 1 ? Math.PI * 0.42 : rng.range(0, TAU),
      stationName: hasUpgrades ? `${pName} Guild Shipyard` : `${pName} Surface Depot`,
      hasUpgrades,
      availableUpgrades,
      fuelPrice, // CR per fuel unit
      repairPrice, // CR per hull point
      radBeltInner: hasRadBelt ? radius * 1.35 : 0,
      radBeltOuter: hasRadBelt ? radius * 2.02 : 0,
      hasVisualRing: hasDebrisRing || (biomeKey === 'giant' && depth === 0),
      orbit: {
        a: curOrbitR,
        e,
        n,
        phase0: depth === 0 && p === 1 ? 0.65 : rng.range(0, TAU),
        argPeri: rng.range(0, TAU),
        dir: 1,
      },
    });

    if (hasDebrisRing) {
      const ringCount = rng.int(10, 15);
      for (let k = 0; k < ringCount; k++) {
        const ra = radius * rng.range(1.55, 2.05);
        debris.push({
          parentIndex: planetIdx,
          a: ra,
          n: Math.sqrt(mu / (ra * ra * ra)),
          phase0: (k / ringCount) * TAU + rng.range(-0.14, 0.14),
          size: rng.range(9, 16),
        });
      }
    }

    // --- Moons inside Planet's Hill Sphere ---
    const hillR = curOrbitR * Math.cbrt(mu / (3 * totalStarMu));
    const maxMoons = biomeKey === 'giant' ? 2 : p >= 1 && hillR > radius * 3.1 ? 1 : 0;
    const moonCount =
      depth === 0
        ? p === 1
          ? 1
          : p === 2
            ? 2
            : 0
        : maxMoons > 0
          ? rng.int(biomeKey === 'giant' ? 1 : 0, maxMoons)
          : 0;

    let moonOrbitR = Math.max(radius * (hasDebrisRing || hasRadBelt ? 2.8 : 2.65), radius * 2.0 + 280);
    for (let m = 0; m < moonCount; m++) {
      if (moonOrbitR > hillR * 0.85) break;
      const mRadius = rng.range(108, 155);
      const mGrav = rng.range(9.5, 16.5); // Gentle moon gravity!
      const mMu = mGrav * mRadius * mRadius;
      const mBiomeKey = rng.pick(['moon_rock', 'moon_ice', 'moon_sulfur']);
      const mBiome = BIOMES[mBiomeKey];
      const mName = depth === 0 && p === 1 ? 'Selene' : `${pName} ${MOON_SUFFIXES[m]}`;
      const mn = Math.sqrt(mu / (moonOrbitR * moonOrbitR * moonOrbitR));
      const mEqualGrav = moonOrbitR * Math.sqrt(mMu / mu);

      bodies.push({
        id: `${node.key}_p${p}_m${m}`,
        name: mName,
        kind: 'moon',
        biomeKey: mBiomeKey,
        biomeLabel: mBiome.label,
        landable: true,
        collidable: true,
        isSolid: true,
        parentIndex: planetIdx,
        radius: mRadius,
        mu: mMu,
        surfGrav: mGrav,
        soiRadius: Math.max(mRadius * 1.9, mEqualGrav),
        color: mBiome.color,
        accent: mBiome.accent,
        atmoColor: null,
        seed: rng.int(1, 999999),
        stationAngle: rng.range(0, TAU),
        stationName: `${mName} Relay Pad`,
        hasUpgrades: false,
        availableUpgrades: [],
        fuelPrice: Math.round((fuelPrice + 0.25) * 10) / 10,
        repairPrice: Math.round((repairPrice + 0.3) * 10) / 10,
        orbit: {
          a: moonOrbitR,
          e: rng.range(0, 0.04),
          n: mn,
          phase0: rng.range(0, TAU),
          argPeri: rng.range(0, TAU),
          dir: 1,
        },
      });

      moonOrbitR += rng.range(480, 660);
    }
  }

  // Optional Circumstellar Asteroid Debris Belt in mid-outer sector systems
  if (depth >= 1 && rng.chance(0.65)) {
    const beltR = curOrbitR * 0.62;
    // Ensure belt doesn't overlap closely with any planet's orbit
    const clear = bodies.every(
      (b) => b.kind !== 'planet' || Math.abs(b.orbit.a - beltR) > b.soiRadius * 1.15
    );
    if (clear) {
      const beltCount = rng.int(16, 24);
      for (let k = 0; k < beltCount; k++) {
        const ra = beltR + rng.range(-260, 260);
        debris.push({
          parentIndex: -1,
          a: ra,
          n: Math.sqrt(totalStarMu / (ra * ra * ra)),
          phase0: (k / beltCount) * TAU + rng.range(-0.1, 0.1),
          size: rng.range(12, 21),
        });
      }
    }
  }

  // --- 3. Flux Rings (Orbital Mass-Driver Accelerators in larger systems, depth >= 1) ---
  // Keeps large outer star systems fast and exhilarating without needing heavy time warp!
  const fluxRings = [];
  if (depth >= 1) {
    const ringCount = depth >= 3 ? 3 : 2;
    const midR = curOrbitR * 0.52;
    for (let i = 0; i < ringCount; i++) {
      const a = midR * (0.78 + i * 0.34);
      const n = Math.sqrt(totalStarMu / (a * a * a));
      fluxRings.push({
        id: `${node.key}_flux_${i}`,
        name: `Flux Gate ${i + 1}`,
        a,
        n,
        phase0: (i / ringCount) * TAU + rng.range(0, 1.2),
        apertureRadius: 115,
        // Alternates outward prograde boost and inward retrograde transfer assist
        aimOffset: i % 2 === 0 ? Math.PI * 0.36 : Math.PI * 0.68,
        boostDv: 135 + Math.min(95, depth * 18),
      });
    }
  }

  const heliopauseRadius = Math.round(curOrbitR + 3600 * scaleFactor);
  const jumpGates = buildJumpGates(heliopauseRadius, neighbors);

  return {
    id: node.key,
    key: node.key,
    name: node.name,
    depth,
    archetype: node.archetype,
    hazardSummary: node.hazardSummary,
    totalStarMu,
    heliopauseRadius,
    bodies,
    debris,
    fluxRings,
    jumpGates,
  };
}

function pickStationUpgrades(rng, depth, isStarterShipyard) {
  const eligible = UPGRADES.filter((u) => u.minDepth <= depth);
  if (isStarterShipyard) {
    // Starter Guild Shipyard always offers an inviting, diverse starter selection
    return ['vector_nozzle', 'drop_tanks', 'shock_struts', 'gyro_rcs', 'landing_autopilot'];
  }
  const pool = [...eligible];
  const chosen = [];
  const targetCount = Math.min(pool.length, rng.int(4, 5));
  while (chosen.length < targetCount && pool.length > 0) {
    const idx = rng.int(0, pool.length - 1);
    chosen.push(pool[idx].id);
    pool.splice(idx, 1);
  }
  return chosen;
}
