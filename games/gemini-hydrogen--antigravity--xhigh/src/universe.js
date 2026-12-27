/**
 * Procedural endless universe generator and analytical orbital solver.
 *
 * Every star system is deterministically generated from (sectorId, runSeed).
 * System 0 ("Haven Reach") is curated for an immediate, welcoming start while
 * systems outward grow larger, stranger, more hazardous, and richer in rewards.
 */

import { BODY_KIND, SYSTEM_ARCHETYPES } from './constants.js';
import { TWO_PI, createRng, hashCoords, pick, randInt, randRange } from './math.js';

const STAR_PREFIXES = [
  'Solis', 'Vega', 'Kestrel', 'Cygnus', 'Aurelia', 'Draco', 'Lyra', 'Thule',
  'Ophiuch', 'Vesper', 'Nereid', 'Caelum', 'Altair', 'Sable', 'Helios', 'Rift',
  'Chronos', 'Borea', 'Mira', 'Talos', 'Hyperion', 'Vortex', 'Cinder', 'Pallas',
];

const STAR_SUFFIXES = [
  'Reach', 'Drift', 'Gate', 'Basin', 'Crossing', 'Deep', 'Forge', 'Anvil',
  'Crown', 'Veil', 'Margin', 'Hollow', 'Spine', 'Well', 'Anchor', 'Expanse',
];

const PLANET_NAMES = [
  'Haven', 'Pebble', 'Cinder', 'Boreal', 'Rime', 'Silt', 'Cobalt', 'Ochre',
  'Vitrify', 'Gale', 'Mire', 'Basalt', 'Tarn', 'Nacre', 'Pyre', 'Cairn',
  'Shale', 'Kohl', 'Flint', 'Zephyr', 'Brine', 'Slate', 'Dune', 'Umbra',
  'Calyx', 'Aegis', 'Vespera', 'Beryl', 'Tethys', 'Keel', 'Skerry', 'Cusp',
];

/**
 * Computes analytical Keplerian state { x, y, vx, vy } for a body at simulation time t.
 * Solves M = E - e*sin(E) in 5 Newton iterations for eccentric orbits, or direct trig for e=0.
 */
export function getBodyLocalOffset(body, t, out = null) {
  const res = out || { x: 0, y: 0, vx: 0, vy: 0 };
  if (!body.orbitRadius || body.orbitRadius <= 0) {
    res.x = 0;
    res.y = 0;
    res.vx = 0;
    res.vy = 0;
    return res;
  }
  const a = body.orbitRadius;
  const e = body.eccentricity || 0;
  const n = body.orbitOmega;
  const M = body.phase0 + n * t;
  const argP = body.argPeriapsis || 0;

  if (e < 1e-5) {
    const theta = M + argP;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const v = a * n;
    res.x = a * c;
    res.y = a * s;
    res.vx = -v * s;
    res.vy = v * c;
    return res;
  }

  let E = M;
  for (let i = 0; i < 5; i++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    E -= f / fp;
  }

  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const b = a * Math.sqrt(1 - e * e);
  const lx = a * (cosE - e);
  const ly = b * sinE;

  const dEdt = n / (1 - e * cosE);
  const lvx = -a * sinE * dEdt;
  const lvy = b * cosE * dEdt;

  const cp = Math.cos(argP);
  const sp = Math.sin(argP);
  res.x = lx * cp - ly * sp;
  res.y = lx * sp + ly * cp;
  res.vx = lvx * cp - lvy * sp;
  res.vy = lvx * sp + lvy * cp;
  return res;
}

const _tmpLocal = { x: 0, y: 0, vx: 0, vy: 0 };

/**
 * Populates a flat state buffer (or returns {x, y, vx, vy}) for all bodies in a system at time t.
 * Bodies are stored in topological order (parents before children).
 */
export function evaluateSystemBodies(system, t, outStates = null) {
  const bodies = system.bodies;
  const states = outStates || new Array(bodies.length);
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const local = getBodyLocalOffset(b, t, _tmpLocal);
    if (!states[i]) {
      states[i] = { x: 0, y: 0, vx: 0, vy: 0 };
    }
    const target = states[i];
    if (b.parentIndex >= 0) {
      const p = states[b.parentIndex];
      target.x = p.x + local.x;
      target.y = p.y + local.y;
      target.vx = p.vx + local.vx;
      target.vy = p.vy + local.vy;
    } else {
      target.x = local.x;
      target.y = local.y;
      target.vx = local.vx;
      target.vy = local.vy;
    }
  }
  return states;
}

/**
 * Computes orbital acceleration vector of a body at time t (used for exact takeoff frame subtraction).
 */
export function getBodyAcceleration(system, bodyIndex, t) {
  const eps = 1e-3;
  const s1 = evaluateSystemBodies(system, t - eps);
  const s2 = evaluateSystemBodies(system, t + eps);
  return {
    ax: (s2[bodyIndex].vx - s1[bodyIndex].vx) / (2 * eps),
    ay: (s2[bodyIndex].vy - s1[bodyIndex].vy) / (2 * eps),
  };
}

/**
 * Computes visual/gameplay mass class tier (1..5) and surface gravity.
 */
export function getBodySurfaceG(body) {
  return body.mu / (body.radius * body.radius);
}

export function getBodyMassTier(body) {
  const g = getBodySurfaceG(body);
  if (body.kind === BODY_KIND.BLACK_HOLE) return 5;
  if (body.kind === BODY_KIND.STAR) return 5;
  if (body.kind === BODY_KIND.STATION) return 1;
  if (body.mu >= 2200000) return 5;
  if (body.mu >= 950000) return 4;
  if (body.mu >= 380000 || g >= 70) return 3;
  if (body.mu >= 85000) return 2;
  return 1;
}

/**
 * Builds deterministic neighbor graph coordinates for sectors outward from (0, 0).
 * Sectors are arranged on concentric galactic rings so outward progression is clear and endless.
 */
export function getSectorMeta(sectorId, runSeed) {
  if (sectorId === 0) {
    return {
      id: 0,
      tier: 0,
      ring: 0,
      gx: 0,
      gy: 0,
      name: 'Solis Reach',
      archetype: SYSTEM_ARCHETYPES.STANDARD,
      dangerLabel: 'SAFE CORE',
      hazardRating: 0,
    };
  }

  // Map linear sectorId >= 1 to (ring >= 1, slotIndex)
  // Ring 1 has 4 systems (ids 1..4), Ring 2 has 6 (5..10), Ring k has 2 + 2*k systems
  let remaining = sectorId - 1;
  let ring = 1;
  while (true) {
    const count = 2 + 2 * ring;
    if (remaining < count) break;
    remaining -= count;
    ring++;
  }
  const ringCount = 2 + 2 * ring;
  const rng = createRng(hashCoords(runSeed, sectorId, 771));
  const angle = (remaining / ringCount) * TWO_PI + (ring % 2) * (Math.PI / ringCount) + randRange(rng, -0.18, 0.18);
  const galRadius = ring * 180 + randRange(rng, -18, 22);

  const tier = ring;
  const roll = rng();
  let archetype = SYSTEM_ARCHETYPES.STANDARD;
  if (tier >= 3 && roll < 0.22) {
    archetype = SYSTEM_ARCHETYPES.SINGULARITY;
  } else if (tier >= 2 && roll < 0.42) {
    archetype = SYSTEM_ARCHETYPES.MAGNETAR;
  } else if (roll < 0.62) {
    archetype = SYSTEM_ARCHETYPES.BINARY;
  } else if (roll < 0.80) {
    archetype = SYSTEM_ARCHETYPES.SCORCHED;
  } else if (tier >= 1 && roll < 0.92) {
    archetype = SYSTEM_ARCHETYPES.DEBRIS;
  }

  const name = `${pick(rng, STAR_PREFIXES)} ${pick(rng, STAR_SUFFIXES)}`;
  const dangerNames = {
    [SYSTEM_ARCHETYPES.STANDARD]: tier <= 1 ? 'FRONTIER' : 'DEEP SECTOR',
    [SYSTEM_ARCHETYPES.BINARY]: 'BINARY GRAVITY',
    [SYSTEM_ARCHETYPES.SCORCHED]: 'SOLAR HEAT',
    [SYSTEM_ARCHETYPES.MAGNETAR]: 'RADIATION BELT',
    [SYSTEM_ARCHETYPES.DEBRIS]: 'DEBRIS HAZARD',
    [SYSTEM_ARCHETYPES.SINGULARITY]: 'SINGULARITY',
  };

  return {
    id: sectorId,
    tier,
    ring,
    gx: Math.cos(angle) * galRadius,
    gy: Math.sin(angle) * galRadius,
    name,
    archetype,
    dangerLabel: dangerNames[archetype],
    hazardRating: tier + (archetype === SYSTEM_ARCHETYPES.SINGULARITY ? 2 : archetype === SYSTEM_ARCHETYPES.STANDARD ? 0 : 1),
  };
}

/**
 * Finds neighboring sector IDs connected outward/inward/laterally for the Galaxy/Sector map.
 */
export function getNeighborSectorIds(sectorId) {
  if (sectorId === 0) return [1, 2, 3, 4];

  let remaining = sectorId - 1;
  let ring = 1;
  let ringStart = 1;
  while (true) {
    const count = 2 + 2 * ring;
    if (remaining < count) break;
    remaining -= count;
    ringStart += count;
    ring++;
  }
  const ringCount = 2 + 2 * ring;
  const neighbors = new Set();

  // Siblings on same ring
  neighbors.add(ringStart + ((remaining + 1) % ringCount));
  neighbors.add(ringStart + ((remaining - 1 + ringCount) % ringCount));

  // Inward connections
  if (ring === 1) {
    neighbors.add(0);
  } else {
    const prevCount = 2 + 2 * (ring - 1);
    const prevStart = ringStart - prevCount;
    const prevSlot = Math.floor((remaining / ringCount) * prevCount);
    neighbors.add(prevStart + prevSlot);
    neighbors.add(prevStart + ((prevSlot + 1) % prevCount));
  }

  // Outward connections
  const nextCount = 2 + 2 * (ring + 1);
  const nextStart = ringStart + ringCount;
  const nextSlotA = Math.floor((remaining / ringCount) * nextCount) % nextCount;
  const nextSlotB = (nextSlotA + 1) % nextCount;
  const nextSlotC = (nextSlotA + nextCount - 1) % nextCount;
  neighbors.add(nextStart + nextSlotA);
  neighbors.add(nextStart + nextSlotB);
  neighbors.add(nextStart + nextSlotC);

  return Array.from(neighbors);
}

/**
 * Generates a full playable star system for a given sectorId and runSeed.
 */
export function generateStarSystem(sectorId, runSeed) {
  if (sectorId === 0) {
    return buildStarterSystem(runSeed);
  }

  const meta = getSectorMeta(sectorId, runSeed);
  const rng = createRng(hashCoords(runSeed, sectorId, 9901));
  const tier = meta.tier;
  const bodies = [];
  const hazards = {
    heatZones: [],
    radiationBelts: [],
    debrisRings: [],
    slipstreams: [],
  };
  const salvageNodes = [];

  // System scale grows gradually outward while slipstream lanes keep larger systems brisk
  const spreadScale = 1 + Math.min(tier * 0.22, 1.35);
  const usedNames = new Set();
  const uniqueName = () => {
    for (let k = 0; k < 20; k++) {
      const candidate = pick(rng, PLANET_NAMES);
      if (!usedNames.has(candidate)) {
        usedNames.add(candidate);
        return candidate;
      }
    }
    const fallback = `K-${sectorId}-${usedNames.size + 1}`;
    usedNames.add(fallback);
    return fallback;
  };

  let centralMu = 0;
  let innerStartRadius = 850 * spreadScale;

  if (meta.archetype === SYSTEM_ARCHETYPES.BINARY) {
    const muA = randRange(rng, 5.0e6, 7.2e6);
    const muB = randRange(rng, 3.6e6, 5.4e6);
    const sep = randRange(rng, 420, 560);
    const totalMu = muA + muB;
    const rA = (sep * muB) / totalMu;
    const rB = (sep * muA) / totalMu;
    const omega = Math.sqrt(totalMu / Math.pow(sep, 3));
    const phase = randRange(rng, 0, TWO_PI);

    bodies.push({
      id: `sys${sectorId}-starA`,
      name: `${meta.name.split(' ')[0]} A`,
      kind: BODY_KIND.STAR,
      parentIndex: -1,
      radius: randRange(rng, 145, 175),
      mu: muA,
      orbitRadius: rA,
      orbitOmega: omega,
      phase0: phase,
      eccentricity: 0,
      argPeriapsis: 0,
      color: '#ffce6b',
      coreColor: '#fff5d4',
      coronaRadius: 270,
      heatDamage: 22 + tier * 4,
      landable: false,
      station: null,
      massTier: 5,
    });
    bodies.push({
      id: `sys${sectorId}-starB`,
      name: `${meta.name.split(' ')[0]} B`,
      kind: BODY_KIND.STAR,
      parentIndex: -1,
      radius: randRange(rng, 110, 138),
      mu: muB,
      orbitRadius: rB,
      orbitOmega: omega,
      phase0: phase + Math.PI,
      eccentricity: 0,
      argPeriapsis: 0,
      color: '#ff8e52',
      coreColor: '#ffe8d1',
      coronaRadius: 220,
      heatDamage: 18 + tier * 4,
      landable: false,
      station: null,
      massTier: 5,
    });

    centralMu = totalMu;
    innerStartRadius = sep * 2.35;
  } else if (meta.archetype === SYSTEM_ARCHETYPES.SINGULARITY) {
    centralMu = randRange(rng, 1.35e7, 1.75e7);
    const bhRadius = randRange(rng, 92, 115);
    bodies.push({
      id: `sys${sectorId}-bh`,
      name: `${meta.name.split(' ')[0]} Horizon`,
      kind: BODY_KIND.BLACK_HOLE,
      parentIndex: -1,
      radius: bhRadius,
      mu: centralMu,
      orbitRadius: 0,
      orbitOmega: 0,
      phase0: 0,
      eccentricity: 0,
      argPeriapsis: 0,
      color: '#8f6eff',
      coreColor: '#040509',
      accretionOuter: bhRadius * 2.4,
      coronaRadius: bhRadius * 1.65,
      heatDamage: 32 + tier * 5,
      landable: false,
      station: null,
      massTier: 5,
    });
    innerStartRadius = 1100 * spreadScale;
    hazards.radiationBelts.push({
      innerRadius: bhRadius * 2.1,
      outerRadius: bhRadius * 3.4,
      dps: 14 + tier * 3,
      label: 'Accretion Radiation',
    });
  } else {
    const isScorched = meta.archetype === SYSTEM_ARCHETYPES.SCORCHED;
    const isMagnetar = meta.archetype === SYSTEM_ARCHETYPES.MAGNETAR;
    centralMu = isScorched
      ? randRange(rng, 1.05e7, 1.35e7)
      : randRange(rng, 8.2e6, 1.08e7);
    const starR = isScorched ? randRange(rng, 250, 295) : isMagnetar ? randRange(rng, 145, 175) : randRange(rng, 195, 235);
    bodies.push({
      id: `sys${sectorId}-star`,
      name: meta.name.split(' ')[0],
      kind: BODY_KIND.STAR,
      parentIndex: -1,
      radius: starR,
      mu: centralMu,
      orbitRadius: 0,
      orbitOmega: 0,
      phase0: 0,
      eccentricity: 0,
      argPeriapsis: 0,
      color: isScorched ? '#ff7448' : isMagnetar ? '#7de2ff' : '#ffd26b',
      coreColor: isScorched ? '#ffd7ba' : isMagnetar ? '#eefaff' : '#fff8de',
      coronaRadius: starR * (isScorched ? 2.45 : 1.7),
      heatDamage: isScorched ? 26 + tier * 5 : 16 + tier * 3,
      landable: false,
      station: null,
      massTier: 5,
    });
    if (isScorched) {
      hazards.heatZones.push({
        radius: starR * 3.2,
        dps: 16 + tier * 4,
        label: 'Solar Thermal Zone',
      });
    }
    if (isMagnetar) {
      hazards.radiationBelts.push({
        innerRadius: 920 * spreadScale,
        outerRadius: 1220 * spreadScale,
        dps: 15 + tier * 4,
        label: 'Magnetar Flux Ring',
      });
    }
    innerStartRadius = starR * (isScorched ? 4.3 : 3.9);
  }

  // Generate 4 to 6 planets outward
  const planetCount = randInt(rng, 4, 6);
  let curOrbit = innerStartRadius;
  let guaranteedFuelOutpost = false;
  let guaranteedShipwright = false;

  const paletteList = [
    ['#d97a54', '#9e472d'],
    ['#68a3d9', '#38628c'],
    ['#8fc483', '#497349'],
    ['#c9a679', '#7a5d3b'],
    ['#9e89c9', '#574680'],
    ['#7fc9c3', '#3b7a78'],
    ['#c46b8d', '#75334e'],
  ];

  for (let p = 0; p < planetCount; p++) {
    const isGasGiant = p >= 2 && rng() < 0.34;
    const radius = isGasGiant ? randRange(rng, 160, 215) : randRange(rng, 68, 128);
    // Keep surface gravity challenging but escapable; gas giants ~45-62G so they don't dominate neighboring planets
    const targetSurfG = isGasGiant
      ? randRange(rng, 44, 62)
      : randRange(rng, 42, Math.min(115, 76 + tier * 7));
    const mu = targetSurfG * radius * radius;
    const omega = Math.sqrt(centralMu / Math.pow(curOrbit, 3));
    const ecc = p > 0 && rng() < 0.38 ? randRange(rng, 0.03, 0.14) : 0;
    const pal = pick(rng, paletteList);
    const pName = uniqueName();

    // Determine station / services (not every planet has services or upgrades!)
    const serviceRoll = rng();
    let station = null;
    if (!isGasGiant && (serviceRoll < 0.65 || (p === planetCount - 1 && !guaranteedFuelOutpost))) {
      const hasUpgrades = (!guaranteedShipwright && p >= 1) || rng() < 0.42;
      if (hasUpgrades) guaranteedShipwright = true;
      guaranteedFuelOutpost = true;
      station = {
        name: `${pName} ${hasUpgrades ? 'Shipyard' : 'Depot'}`,
        padAngle: randRange(rng, 0, TWO_PI),
        hasFuel: true,
        hasRepair: hasUpgrades || rng() < 0.68,
        hasUpgrades,
        fuelPrice: Number((1.15 + tier * 0.18 + randRange(rng, -0.1, 0.25)).toFixed(2)),
        repairPrice: Number((1.4 + tier * 0.22 + randRange(rng, -0.15, 0.3)).toFixed(2)),
        stockSeed: hashCoords(runSeed, sectorId, p + 300),
      };
    }

    const planetIdx = bodies.length;
    bodies.push({
      id: `sys${sectorId}-p${p}`,
      name: pName,
      kind: isGasGiant ? BODY_KIND.GAS_GIANT : BODY_KIND.PLANET,
      parentIndex: -1,
      radius,
      mu,
      orbitRadius: curOrbit,
      orbitOmega: omega,
      phase0: randRange(rng, 0, TWO_PI),
      eccentricity: ecc,
      argPeriapsis: randRange(rng, 0, TWO_PI),
      color: pal[0],
      secondaryColor: pal[1],
      hasRings: isGasGiant && rng() < 0.55,
      hasAtmosphere: isGasGiant || rng() < 0.5,
      landable: !isGasGiant,
      station,
      craterSeed: hashCoords(sectorId, p, 19),
      massTier: 2,
    });
    bodies[planetIdx].massTier = getBodyMassTier(bodies[planetIdx]);

    // Hill sphere check to place moons safely inside parent's gravity well
    const rHill = curOrbit * Math.cbrt(mu / (3 * centralMu));
    const maxMoons = isGasGiant ? 2 : rHill > 240 ? 1 : 0;
    let moonOrbit = radius + randRange(rng, 165, 220);

    for (let m = 0; m < maxMoons; m++) {
      if (moonOrbit > rHill * 0.72) break;
      const mRad = randRange(rng, 32, 52);
      const mSurfG = randRange(rng, 18, 36);
      const mMu = mSurfG * mRad * mRad;
      const mOmega = Math.sqrt(mu / Math.pow(moonOrbit, 3));
      const mName = uniqueName();
      const moonStation =
        (isGasGiant && m === 0) || rng() < 0.35
          ? {
              name: `${mName} Relay`,
              padAngle: randRange(rng, 0, TWO_PI),
              hasFuel: true,
              hasRepair: isGasGiant && m === 0,
              hasUpgrades: isGasGiant && m === 0 && !guaranteedShipwright,
              fuelPrice: Number((1.25 + tier * 0.2).toFixed(2)),
              repairPrice: Number((1.5 + tier * 0.25).toFixed(2)),
              stockSeed: hashCoords(runSeed, sectorId, p * 10 + m + 900),
            }
          : null;
      if (moonStation?.hasUpgrades) guaranteedShipwright = true;
      if (moonStation?.hasFuel) guaranteedFuelOutpost = true;

      const moonIdx = bodies.length;
      bodies.push({
        id: `sys${sectorId}-p${p}-m${m}`,
        name: mName,
        kind: BODY_KIND.MOON,
        parentIndex: planetIdx,
        radius: mRad,
        mu: mMu,
        orbitRadius: moonOrbit,
        orbitOmega: mOmega,
        phase0: randRange(rng, 0, TWO_PI),
        eccentricity: 0,
        argPeriapsis: 0,
        color: '#b7c2cf',
        secondaryColor: '#6d7a89',
        landable: true,
        station: moonStation,
        craterSeed: hashCoords(sectorId, p * 10 + m, 41),
        massTier: 1,
      });
      bodies[moonIdx].massTier = getBodyMassTier(bodies[moonIdx]);
      moonOrbit += randRange(rng, 165, 225);
    }

    // Add an orbital fuel/trade station around gas giants if no moon took shipyard
    if (isGasGiant && rng() < 0.75) {
      const stOrbit = radius + 125;
      const stOmega = Math.sqrt(mu / Math.pow(stOrbit, 3));
      const stIdx = bodies.length;
      const hasUpgrades = !guaranteedShipwright || rng() < 0.5;
      if (hasUpgrades) guaranteedShipwright = true;
      guaranteedFuelOutpost = true;
      bodies.push({
        id: `sys${sectorId}-st${p}`,
        name: `${pName} Orbital`,
        kind: BODY_KIND.STATION,
        parentIndex: planetIdx,
        radius: 26,
        mu: 18000,
        orbitRadius: stOrbit,
        orbitOmega: stOmega,
        phase0: randRange(rng, 0, TWO_PI),
        eccentricity: 0,
        argPeriapsis: 0,
        color: '#d9e7f5',
        secondaryColor: '#58ccff',
        landable: true,
        station: {
          name: `${pName} Orbital Dock`,
          padAngle: 0,
          hasFuel: true,
          hasRepair: true,
          hasUpgrades,
          fuelPrice: Number((1.05 + tier * 0.16).toFixed(2)),
          repairPrice: Number((1.3 + tier * 0.2).toFixed(2)),
          stockSeed: hashCoords(runSeed, sectorId, p + 600),
        },
        massTier: 1,
      });
      bodies[stIdx].massTier = 1;
    }

    const gap = Math.max(rHill * 1.45, 760 * spreadScale) + randRange(rng, 120, 380 * spreadScale);
    if (meta.archetype === SYSTEM_ARCHETYPES.DEBRIS && p === 1) {
      const beltR = curOrbit + gap * 0.48;
      const rockCount = 14 + tier * 4;
      const rocks = [];
      for (let k = 0; k < rockCount; k++) {
        rocks.push({
          angle0: (k / rockCount) * TWO_PI + randRange(rng, -0.1, 0.1),
          radialJitter: randRange(rng, -65, 65),
          size: randRange(rng, 10, 19),
        });
      }
      hazards.debrisRings.push({
        orbitRadius: beltR,
        width: 150,
        omega: Math.sqrt(centralMu / Math.pow(beltR, 3)),
        rocks,
      });
    }
    curOrbit += gap;
  }

  // Ensure every system has at least one fuel depot & repair option
  if (!guaranteedFuelOutpost && bodies.length > 1) {
    const firstPlanet = bodies.find((b) => b.kind === BODY_KIND.PLANET || b.kind === BODY_KIND.MOON);
    if (firstPlanet) {
      firstPlanet.station = {
        name: `${firstPlanet.name} Outpost`,
        padAngle: 0,
        hasFuel: true,
        hasRepair: true,
        hasUpgrades: true,
        fuelPrice: 1.2,
        repairPrice: 1.5,
        stockSeed: hashCoords(runSeed, sectorId, 77),
      };
    }
  }

  const escapeRadius = Math.max(curOrbit + 700, 4800 * spreadScale);

  // Add Slipstream Accelerator rings in larger/outer systems so huge distances remain thrilling
  const slipCount = tier >= 1 ? 2 + Math.min(tier, 3) : 1;
  for (let s = 0; s < slipCount; s++) {
    const sr = randRange(rng, innerStartRadius * 1.15, escapeRadius * 0.78);
    const sAngle = (s / slipCount) * TWO_PI + randRange(rng, -0.4, 0.4);
    const dirAngle = sAngle + (rng() < 0.5 ? Math.PI * 0.5 : 0); // tangential or radial-outward boost!
    hazards.slipstreams.push({
      id: `slip-${sectorId}-${s}`,
      orbitRadius: sr,
      omega: Math.sqrt(centralMu / Math.pow(sr, 3)) * 0.65,
      phase0: sAngle,
      radius: 90,
      accel: 260 + tier * 35,
      radialBoost: dirAngle === sAngle,
    });
  }

  // Derelict salvage / survey beacons in orbit for missions & fuel recovery
  const salvageCount = 2 + Math.min(tier, 3);
  for (let i = 0; i < salvageCount; i++) {
    const sr = randRange(rng, innerStartRadius * 1.05, escapeRadius * 0.8);
    salvageNodes.push({
      id: `salvage-${sectorId}-${i}`,
      name: `Wreck #${sectorId}-${i + 1}`,
      orbitRadius: sr,
      omega: Math.sqrt(centralMu / Math.pow(sr, 3)),
      phase0: randRange(rng, 0, TWO_PI),
      collected: false,
      fuelAmount: 28,
      creditValue: 90 + tier * 45,
    });
  }

  return {
    sectorId,
    meta,
    centralMu,
    escapeRadius,
    bodies,
    hazards,
    salvageNodes,
    neighbors: getNeighborSectorIds(sectorId),
  };
}

/**
 * Curated starter system ("Solis Reach"). Safe launchpad on Haven, active moving moon Pebble,
 * fast inner world Cinder, and outer gas/ice super-world Boreal + Orbital Dock.
 */
function buildStarterSystem(runSeed) {
  const meta = getSectorMeta(0, runSeed);
  const centralMu = 8.5e6;
  const bodies = [
    {
      id: 'sys0-star',
      name: 'Solis',
      kind: BODY_KIND.STAR,
      parentIndex: -1,
      radius: 215,
      mu: centralMu,
      orbitRadius: 0,
      orbitOmega: 0,
      phase0: 0,
      eccentricity: 0,
      argPeriapsis: 0,
      color: '#ffd46b',
      coreColor: '#fff9e0',
      coronaRadius: 340,
      heatDamage: 16,
      landable: false,
      station: null,
      massTier: 5,
    },
    {
      id: 'sys0-cinder',
      name: 'Cinder',
      kind: BODY_KIND.PLANET,
      parentIndex: -1,
      radius: 82,
      mu: 64 * 82 * 82, // 430,336 -> g_surf = 64
      orbitRadius: 960,
      orbitOmega: Math.sqrt(centralMu / Math.pow(960, 3)),
      phase0: 0.75,
      eccentricity: 0.04,
      argPeriapsis: 0.3,
      color: '#d97852',
      secondaryColor: '#8d3f25',
      hasAtmosphere: false,
      landable: true,
      station: {
        name: 'Cinder Thermal Relay',
        padAngle: 0.6,
        hasFuel: true,
        hasRepair: false,
        hasUpgrades: false,
        fuelPrice: 1.35,
        repairPrice: 1.8,
        stockSeed: hashCoords(runSeed, 0, 101),
      },
      craterSeed: 101,
      massTier: 3,
    },
    {
      id: 'sys0-haven',
      name: 'Haven',
      kind: BODY_KIND.PLANET,
      parentIndex: -1,
      radius: 112,
      mu: 62 * 112 * 112, // 777,728 -> g_surf = 62
      orbitRadius: 1900,
      orbitOmega: Math.sqrt(centralMu / Math.pow(1900, 3)),
      phase0: -Math.PI * 0.48,
      eccentricity: 0,
      argPeriapsis: 0,
      color: '#5fa4d4',
      secondaryColor: '#3d705c',
      hasAtmosphere: true,
      landable: true,
      station: {
        name: 'Haven Guild Port',
        padAngle: -Math.PI * 0.5, // top-facing safe start pad
        hasFuel: true,
        hasRepair: true,
        hasUpgrades: true,
        fuelPrice: 1.0,
        repairPrice: 1.2,
        stockSeed: hashCoords(runSeed, 0, 202),
      },
      craterSeed: 202,
      massTier: 3,
    },
    {
      id: 'sys0-pebble',
      name: 'Pebble',
      kind: BODY_KIND.MOON,
      parentIndex: 2, // orbits Haven
      radius: 40,
      mu: 16 * 40 * 40, // 25,600 -> gentle small moon (g_surf = 16)
      orbitRadius: 410,
      orbitOmega: Math.sqrt((62 * 112 * 112) / Math.pow(410, 3)),
      phase0: 0.35,
      eccentricity: 0,
      argPeriapsis: 0,
      color: '#c2ccd6',
      secondaryColor: '#758291',
      landable: true,
      station: {
        name: 'Pebble Survey Pad',
        padAngle: 1.1,
        hasFuel: true,
        hasRepair: true,
        hasUpgrades: false,
        fuelPrice: 1.15,
        repairPrice: 1.35,
        stockSeed: hashCoords(runSeed, 0, 303),
      },
      craterSeed: 303,
      massTier: 1,
    },
    {
      id: 'sys0-boreal',
      name: 'Boreal',
      kind: BODY_KIND.GAS_GIANT,
      parentIndex: -1,
      radius: 165,
      mu: 46 * 165 * 165, // 1,252,350 -> strong slingshot giant without distorting inner system
      orbitRadius: 3350,
      orbitOmega: Math.sqrt(centralMu / Math.pow(3350, 3)),
      phase0: 1.9,
      eccentricity: 0,
      argPeriapsis: 0,
      color: '#6ec4bf',
      secondaryColor: '#36757d',
      hasRings: true,
      hasAtmosphere: true,
      landable: false,
      station: null,
      craterSeed: 404,
      massTier: 4,
    },
    {
      id: 'sys0-rime',
      name: 'Rime',
      kind: BODY_KIND.MOON,
      parentIndex: 4, // orbits Boreal
      radius: 46,
      mu: 24 * 46 * 46, // 50,784 -> g_surf = 24
      orbitRadius: 435,
      orbitOmega: Math.sqrt((46 * 165 * 165) / Math.pow(435, 3)),
      phase0: -0.9,
      eccentricity: 0,
      argPeriapsis: 0,
      color: '#cde5f5',
      secondaryColor: '#769cb5',
      landable: true,
      station: {
        name: 'Rime Cryo Outpost',
        padAngle: -0.8,
        hasFuel: true,
        hasRepair: true,
        hasUpgrades: true,
        fuelPrice: 1.1,
        repairPrice: 1.3,
        stockSeed: hashCoords(runSeed, 0, 505),
      },
      craterSeed: 505,
      massTier: 2,
    },
    {
      id: 'sys0-boreal-dock',
      name: 'Boreal Orbital',
      kind: BODY_KIND.STATION,
      parentIndex: 4,
      radius: 26,
      mu: 15000,
      orbitRadius: 270,
      orbitOmega: Math.sqrt((46 * 165 * 165) / Math.pow(270, 3)),
      phase0: 2.1,
      eccentricity: 0,
      argPeriapsis: 0,
      color: '#e0ecf7',
      secondaryColor: '#58ccff',
      landable: true,
      station: {
        name: 'Boreal Shipwright Dock',
        padAngle: 0,
        hasFuel: true,
        hasRepair: true,
        hasUpgrades: true,
        fuelPrice: 1.05,
        repairPrice: 1.25,
        stockSeed: hashCoords(runSeed, 0, 606),
      },
      massTier: 1,
    },
  ];

  const hazards = {
    heatZones: [],
    radiationBelts: [],
    debrisRings: [],
    slipstreams: [
      {
        id: 'slip-0-0',
        orbitRadius: 2580,
        omega: Math.sqrt(centralMu / Math.pow(2580, 3)) * 0.7,
        phase0: 0.2,
        radius: 95,
        accel: 250,
        radialBoost: false,
      },
    ],
  };

  const salvageNodes = [
    {
      id: 'salvage-0-0',
      name: 'Courier Pod V-04',
      orbitRadius: 1420,
      omega: Math.sqrt(centralMu / Math.pow(1420, 3)),
      phase0: -1.1,
      collected: false,
      fuelAmount: 25,
      creditValue: 85,
    },
    {
      id: 'salvage-0-1',
      name: 'Survey Buoy Alpha',
      orbitRadius: 2620,
      omega: Math.sqrt(centralMu / Math.pow(2620, 3)),
      phase0: 2.4,
      collected: false,
      fuelAmount: 30,
      creditValue: 110,
    },
  ];

  return {
    sectorId: 0,
    meta,
    centralMu,
    escapeRadius: 4600,
    bodies,
    hazards,
    salvageNodes,
    neighbors: getNeighborSectorIds(0),
  };
}
