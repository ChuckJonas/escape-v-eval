/**
 * Builds one star system from its sketch. Everything follows from the seed,
 * so a system looks the same every time the player comes back to it.
 */
import { TAU, clamp } from '../core/math.ts';
import { Rng, hashSeed } from '../core/rng.ts';
import { clearCometOrbit } from './comet-orbit.ts';
import { NamePool } from './names.ts';
import type {
  Archetype, Atmosphere, Body, DebrisBelt, Orbit, Palette, Rock, StarSystem, Station, StationTier, Surface,
} from './types.ts';

/** What is known about a sector before its planets are generated. */
export interface SystemSketch {
  id: string;
  i: number;
  j: number;
  ring: number;
  name: string;
  seed: number;
  x: number;
  y: number;
  archetype: Archetype;
  edge: number;
}

const TERRAIN_SAMPLES = 512;

/** Extent of planetary rings and radiation belts, in planet radii. */
export const RINGS = { inner: 1.42, outer: 1.8 } as const;
const RADIATION = { inner: 1.3, outer: 1.8 } as const;

interface WorldRecipe {
  radius: [number, number];
  /** Surface gravity range in m/s². */
  gravity: [number, number];
  relief: number;
  air?: Atmosphere;
  palettes: Palette[];
}

const pal = (base: string, dark: string, light: string, accent: string): Palette => ({ base, dark, light, accent });

const WORLDS: Record<Exclude<Surface, 'plasma' | 'pulsar' | 'void'>, WorldRecipe> = {
  rock: {
    radius: [95, 140], gravity: [7, 10], relief: 5,
    palettes: [pal('#7d766c', '#4a4640', '#a59c8c', '#c9bfa8'), pal('#8a7263', '#4f4139', '#b3957f', '#d8bda0')],
  },
  desert: {
    radius: [115, 165], gravity: [8, 11], relief: 4,
    palettes: [pal('#b98552', '#6e4a2c', '#dcab70', '#f0cf98'), pal('#a8683f', '#5f3822', '#cf8f5c', '#ecb988')],
  },
  ice: {
    radius: [100, 150], gravity: [6, 9], relief: 3,
    palettes: [pal('#9fb7c4', '#5d7686', '#cfe0e6', '#f2f8f8'), pal('#8fa9b8', '#4e6677', '#c0d6de', '#e6f3f4')],
  },
  ocean: {
    radius: [150, 185], gravity: [10, 12.5], relief: 2, air: { height: 46, density: 1, color: '#8fc9dc' },
    palettes: [pal('#3f7488', '#234453', '#5e9aa8', '#d8cfa4'), pal('#456a94', '#253c58', '#6a93b8', '#c9d3a8')],
  },
  jungle: {
    radius: [150, 185], gravity: [10, 12.5], relief: 4, air: { height: 52, density: 1.15, color: '#a9d6a4' },
    palettes: [pal('#5c7a4a', '#33472a', '#87a163', '#d2c47c'), pal('#6d7f45', '#3d4a27', '#9aa962', '#e0c97e')],
  },
  lava: {
    radius: [110, 155], gravity: [9, 13], relief: 5,
    palettes: [pal('#54403c', '#2c2120', '#7a5a50', '#ff8a4c'), pal('#4c3a42', '#291f24', '#735662', '#ff7048')],
  },
  iron: {
    radius: [120, 160], gravity: [19, 25], relief: 4,
    palettes: [pal('#6a6f7c', '#383c46', '#969daa', '#d08c60'), pal('#75676b', '#3e3639', '#a29297', '#c9a27c')],
  },
  gas: {
    radius: [240, 310], gravity: [8, 11], relief: 0, air: { height: 110, density: 0.75, color: '#e6c79a' },
    palettes: [
      pal('#c09a6b', '#6f5335', '#dfc193', '#a8623e'), pal('#8fa5b0', '#4c5e69', '#bccbd0', '#d8b987'),
      pal('#a98a9e', '#5d4759', '#ccb0c0', '#e6cfa0'), pal('#7fa08c', '#43594d', '#abc5b0', '#dfd3a0'),
    ],
  },
};

const MOON_PALETTES = [
  pal('#8d8a84', '#53514d', '#b5b1a7', '#d6d0c0'), pal('#a39479', '#5f5544', '#c9b996', '#e6d8b4'),
  pal('#7e8b93', '#485259', '#a8b5bb', '#d2dcdd'), pal('#97786a', '#56433b', '#bf9c8a', '#dfc0ac'),
];

interface StarRecipe {
  mu: number;
  radius: number;
  heat: number;
  heatStrength: number;
  /** Radius of the first planet orbit. */
  first: number;
  surface: Surface;
  palette: Palette;
}

const STARS: Record<Archetype, StarRecipe> = {
  home: { mu: 1.0e7, radius: 400, heat: 900, heatStrength: 6, first: 1750, surface: 'plasma', palette: pal('#f2c46d', '#c97f36', '#ffe9b0', '#fff6dc') },
  yellow: { mu: 1.0e7, radius: 420, heat: 980, heatStrength: 7, first: 1800, surface: 'plasma', palette: pal('#f4d27e', '#cf8f3e', '#fff0c0', '#fffbe8') },
  orange: { mu: 8.0e6, radius: 380, heat: 860, heatStrength: 6, first: 1600, surface: 'plasma', palette: pal('#ee9a58', '#b75a2c', '#ffc890', '#ffe6c4') },
  giant: { mu: 1.7e7, radius: 760, heat: 2100, heatStrength: 9, first: 3000, surface: 'plasma', palette: pal('#a9c8ee', '#5b83b8', '#dcebff', '#ffffff') },
  binary: { mu: 1.2e7, radius: 330, heat: 820, heatStrength: 7, first: 2700, surface: 'plasma', palette: pal('#f0b06a', '#b8682f', '#ffdca4', '#fff2d6') },
  flare: { mu: 6.5e6, radius: 300, heat: 700, heatStrength: 6, first: 1350, surface: 'plasma', palette: pal('#e0634a', '#96341f', '#ffa07e', '#ffd2ba') },
  pulsar: { mu: 1.1e7, radius: 70, heat: 420, heatStrength: 10, first: 1700, surface: 'pulsar', palette: pal('#b9d8ff', '#6f8fd0', '#eef6ff', '#ffffff') },
  blackhole: { mu: 2.4e7, radius: 150, heat: 620, heatStrength: 10, first: 3100, surface: 'void', palette: pal('#000000', '#000000', '#ffcf8a', '#fff1d0') },
};

/** Second star of a double. */
const COMPANION = pal('#8fb4e6', '#4d6fa6', '#cfe2ff', '#ffffff');

export function generateSystem(sketch: SystemSketch): StarSystem {
  const rng = new Rng(sketch.seed);
  const names = new NamePool(new Rng(hashSeed(sketch.seed, 77)));
  const recipe = STARS[sketch.archetype];

  const system: StarSystem = {
    ...sketch,
    radius: 0, mu: recipe.mu,
    bodies: [], stars: [], planets: [], belts: [], lanes: [],
    flare: null, beam: null,
  };

  addStars(system, recipe, rng);
  if (sketch.archetype === 'home') addHomePlanets(system, rng, names);
  else addPlanets(system, recipe, rng, names);
  if (sketch.ring >= 1 && rng.chance(0.55)) addComet(system, rng, names);
  finishZones(system);
  addStations(system, rng, names);
  addTraits(system, rng);

  system.radius = Math.max(...system.planets.map((p) => p.orbit!.a * (1 + p.orbit!.e)));
  return system;
}

// --- Stars -----------------------------------------------------------------

function addStars(system: StarSystem, recipe: StarRecipe, rng: Rng): void {
  const base = {
    kind: 'star' as const, surface: recipe.surface, solid: false, terrain: null, air: null,
    radiation: null, station: null, groundHeat: 0, hasRings: false, parent: null, moons: [],
  };
  if (system.archetype !== 'binary') {
    addBody(system, {
      ...base, name: system.name, radius: recipe.radius, mu: recipe.mu, orbit: null, zone: Infinity,
      spin: -0.02, spinPhase: 0, heat: { radius: recipe.heat, strength: recipe.heatStrength },
      palette: recipe.palette, seed: rng.int(0, 1e9),
    });
    return;
  }
  const separation = rng.range(1100, 1350);
  const share = rng.range(0.52, 0.66);
  const rate = -Math.sqrt(recipe.mu / separation ** 3);
  const phase = rng.range(0, TAU);
  [share, 1 - share].forEach((part, k) => {
    addBody(system, {
      ...base, name: `${system.name} ${k === 0 ? 'A' : 'B'}`, radius: recipe.radius * (k === 0 ? 1 : 0.8),
      mu: recipe.mu * part, orbit: { a: separation * (1 - part), e: 0, peri: 0, phase: phase + k * Math.PI, rate },
      zone: Infinity, spin: -0.02, spinPhase: 0,
      heat: { radius: recipe.heat * (k === 0 ? 1 : 0.85), strength: recipe.heatStrength },
      palette: k === 0 ? recipe.palette : COMPANION, seed: rng.int(0, 1e9),
    });
  });
}

// --- Planets ---------------------------------------------------------------

/** The first system is the same shape in every run: a gentle place to learn. */
function addHomePlanets(system: StarSystem, rng: Rng, names: NamePool): void {
  addPlanet(system, rng, names, 'rock', 1750 * rng.range(0.96, 1.04), 0.02);

  const home = addPlanet(system, rng, names, rng.pick(['ocean', 'jungle'] as const), 3300, 0);
  // No air at home: a new pilot should not meet drag on the first takeoff.
  home.air = null;
  resize(home, 170, 11.5);
  const moon = addMoon(system, home, rng, names, 500);
  resize(moon, 44, 4.6);

  const third = addPlanet(system, rng, names, rng.pick(['desert', 'ice'] as const), 5350 * rng.range(0.97, 1.03), 0.03);
  if (rng.chance(0.6)) addMoon(system, third, rng, names, third.radius * 2.6 + 90);

  const giant = addPlanet(system, rng, names, 'gas', 8300, 0.01);
  addMoon(system, giant, rng, names, giant.radius * 2.85);
  addMoon(system, giant, rng, names, giant.radius * 4.2);
}

function addPlanets(system: StarSystem, recipe: StarRecipe, rng: Rng, names: NamePool): void {
  const limit = system.edge * 0.86;
  const wanted = clamp(4 + Math.floor(system.ring / 2) + rng.int(0, 1), 4, 7);
  let a = recipe.first * rng.range(0.95, 1.1);
  for (let k = 0; k < wanted && a < limit; k++) {
    const surface = pickSurface(system, a / recipe.first, k, rng);
    const planet = addPlanet(system, rng, names, surface, a, rng.range(0, 0.06));
    const moons = surface === 'gas' ? rng.int(2, 3) : rng.chance(0.55) ? 1 : 0;
    let orbit = surface === 'gas' ? planet.radius * 2.8 : planet.radius * 2.6 + 90;
    for (let m = 0; m < moons; m++) {
      addMoon(system, planet, rng, names, orbit);
      orbit *= rng.range(1.42, 1.55);
    }
    a *= rng.range(1.48, 1.68) + (surface === 'gas' ? 0.12 : 0);
  }
}

/** Hot worlds close in, cold ones far out, stranger ones far from home. */
function pickSurface(system: StarSystem, relative: number, order: number, rng: Rng): Exclude<Surface, 'plasma' | 'pulsar' | 'void'> {
  const far = system.ring;
  if (order === 0) return rng.weighted([['lava', 2 + far], ['rock', 3], ['iron', far >= 2 ? 2 : 0]] as const);
  if (relative > 3.6 || (order === 3 && !system.planets.some((p) => p.surface === 'gas'))) {
    return rng.weighted([['gas', 5], ['ice', 2], ['iron', far >= 3 ? 1.5 : 0]] as const);
  }
  return rng.weighted([
    ['desert', 3], ['ocean', 2.4], ['jungle', 2.2], ['ice', 2], ['rock', 2], ['gas', 1.2],
    ['iron', far >= 2 ? 0.8 + far * 0.35 : 0], ['lava', far >= 2 ? 0.8 : 0],
  ] as const);
}

function addPlanet(
  system: StarSystem, rng: Rng, names: NamePool,
  surface: Exclude<Surface, 'plasma' | 'pulsar' | 'void'>, a: number, e: number,
): Body {
  const recipe = WORLDS[surface];
  const radius = rng.range(...recipe.radius);
  const seed = rng.int(0, 1e9);
  const planet = addBody(system, {
    name: names.world(), kind: 'planet', surface, radius,
    mu: rng.range(...recipe.gravity) * radius * radius,
    parent: null, moons: [], orbit: orbitAround(system.mu, a, e, rng), zone: 0,
    spin: (rng.chance(0.85) ? -1 : 1) * rng.range(0.8, 2.2) / radius, spinPhase: rng.range(0, TAU),
    solid: surface !== 'gas', terrain: surface === 'gas' ? null : makeTerrain(seed, recipe.relief),
    air: recipe.air ? { ...recipe.air } : null, heat: null,
    radiation: null, station: null, groundHeat: surface === 'lava' ? 2.5 : 0,
    hasRings: surface === 'gas' && rng.chance(0.55), palette: rng.pick(recipe.palettes), seed,
  });
  system.planets.push(planet);
  return planet;
}

function addMoon(system: StarSystem, parent: Body, rng: Rng, names: NamePool, a: number): Body {
  const radius = Math.min(rng.range(34, 54), parent.radius * 0.31);
  const seed = rng.int(0, 1e9);
  const orbit = orbitAround(parent.mu, a, 0, rng);
  const moon = addBody(system, {
    name: names.world(), kind: 'moon', surface: 'rock', radius, mu: rng.range(3.4, 5.4) * radius * radius,
    parent, moons: [], orbit, zone: 0,
    // Moons are tidally locked: the same side always faces the planet.
    spin: orbit.rate, spinPhase: orbit.phase + orbit.peri,
    solid: true, terrain: makeTerrain(seed, 2.4), air: null, heat: null, radiation: null, station: null,
    groundHeat: 0, hasRings: false, palette: rng.pick(MOON_PALETTES), seed,
  });
  parent.moons.push(moon);
  return moon;
}

/** A small body on a long, narrow orbit. Worth chasing. */
function addComet(system: StarSystem, rng: Rng, names: NamePool): void {
  const near = STARS[system.archetype].first * 0.8;
  const far = system.edge * 0.7;
  const seed = rng.int(0, 1e9);
  const comet = addBody(system, {
    name: `Comet ${names.world()}`, kind: 'comet', surface: 'ice', radius: rng.range(17, 23), mu: 0,
    parent: null, moons: [], orbit: orbitAround(system.mu, (near + far) / 2, (far - near) / (far + near), rng), zone: 0,
    spin: 0.02, spinPhase: 0, solid: true, terrain: makeTerrain(seed, 2.6), air: null, heat: null, radiation: null,
    station: null, groundHeat: 0, hasRings: false, palette: pal('#a8c4cc', '#62808b', '#dcebee', '#ffffff'), seed,
  });
  comet.mu = 1.6 * comet.radius ** 2;
  system.planets.push(comet);
}

function resize(body: Body, radius: number, gravity: number): void {
  body.radius = radius;
  body.mu = gravity * radius * radius;
}

function orbitAround(mu: number, a: number, e: number, rng: Rng): Orbit {
  return { a, e, peri: rng.range(0, TAU), phase: rng.range(0, TAU), rate: -Math.sqrt(mu / a ** 3) };
}

function addBody(system: StarSystem, body: Omit<Body, 'id' | 'index'>): Body {
  const index = system.bodies.length;
  const full: Body = { ...body, id: `${system.id}/${index}`, index };
  system.bodies.push(full);
  if (full.kind === 'star') system.stars.push(full);
  return full;
}

/** Sum of a few waves, shifted so that the lowest valley sits at zero. */
function makeTerrain(seed: number, relief: number): Float32Array {
  const rng = new Rng(hashSeed(seed, 5));
  const heights = new Float32Array(TERRAIN_SAMPLES);
  for (let w = 0; w < 9; w++) {
    const frequency = rng.int(2 + w * 2, 5 + w * 5);
    const amplitude = 1 / (1 + w * 0.75);
    const phase = rng.range(0, TAU);
    for (let k = 0; k < TERRAIN_SAMPLES; k++) {
      heights[k]! += amplitude * Math.sin((k / TERRAIN_SAMPLES) * TAU * frequency + phase);
    }
  }
  const low = Math.min(...heights);
  const high = Math.max(...heights);
  for (let k = 0; k < TERRAIN_SAMPLES; k++) heights[k] = ((heights[k]! - low) / (high - low)) * relief;
  return heights;
}

/** Levels the ground for a landing pad, with soft shoulders. */
function flattenTerrain(body: Body, longitude: number): void {
  const heights = body.terrain;
  if (!heights) return;
  const n = heights.length;
  const centre = (((longitude / TAU) % 1) + 1) % 1 * n;
  const level = heights[Math.floor(centre) % n]!;
  const flat = (22 / (TAU * body.radius)) * n;
  const shoulder = flat * 2.4;
  for (let k = 0; k < n; k++) {
    const d = Math.min(Math.abs(k - centre), n - Math.abs(k - centre));
    if (d >= shoulder) continue;
    const keep = clamp((d - flat) / (shoulder - flat), 0, 1);
    heights[k] = level + (heights[k]! - level) * keep * keep * (3 - 2 * keep);
  }
}

// --- Zones, stations, dangers ----------------------------------------------

/** A zone is the sphere of influence, capped so that neighbours never overlap. */
function finishZones(system: StarSystem): void {
  const planets = system.planets.filter((p) => p.kind === 'planet').sort((p, q) => p.orbit!.a - q.orbit!.a);
  planets.forEach((planet, k) => {
    const a = planet.orbit!.a;
    const inner = k > 0 ? a - planets[k - 1]!.orbit!.a : Infinity;
    const outer = k < planets.length - 1 ? planets[k + 1]!.orbit!.a - a : Infinity;
    const influence = a * (planet.mu / system.mu) ** 0.4;
    planet.zone = Math.min(Math.max(influence, planet.radius * 3.4), 0.46 * Math.min(inner, outer));
    // Keep every moon well inside the zone, or leave it out of the system.
    planet.moons = planet.moons.filter((m) => m.orbit!.a < planet.zone * 0.92);
    for (const moon of planet.moons) {
      moon.zone = Math.max(moon.orbit!.a * (moon.mu / planet.mu) ** 0.4, moon.radius * 3);
    }
  });
  for (const comet of system.planets) {
    if (comet.kind !== 'comet') continue;
    comet.zone = comet.radius * 4;
    clearCometOrbit(system, comet);
  }

  const kept = system.bodies.filter((b) => b.kind !== 'moon' || b.parent!.moons.includes(b));
  kept.forEach((b, index) => {
    b.index = index;
    b.id = `${system.id}/${index}`;
  });
  system.bodies = kept;
}

function addStations(system: StarSystem, rng: Rng, names: NamePool): void {
  const place = (body: Body, tier: StationTier, title: string): void => {
    const longitude = rng.range(0, TAU);
    body.station = { name: `${body.name} ${title}`, keeper: names.keeper(), tier, longitude, seed: rng.int(0, 1e9) } satisfies Station;
    flattenTerrain(body, longitude);
  };
  const planets = system.planets.filter((p) => p.solid && p.kind === 'planet');

  if (system.archetype === 'home') {
    const [inner, home, third] = planets as [Body, Body, Body];
    place(home, 'port', 'General Post Office');
    place(home.moons[0]!, 'depot', 'Sorting Depot');
    place(third, 'port', 'Exchange');
    place(inner, 'outpost', 'Pillar Box');
    const giant = system.planets.find((p) => p.surface === 'gas')!;
    if (giant.moons[0]) place(giant.moons[0], 'depot', 'Fuel Depot');
    return;
  }

  // One port in every system, on the calmest world. The rest follows the dice.
  const calm = planets.filter((p) => p.surface !== 'lava' && p.surface !== 'iron');
  const port = rng.pick(calm.length ? calm : planets);
  place(port, 'port', rng.pick(['Exchange', 'Head Office', 'Harbour', 'Post & Freight']));
  const others = rng.shuffle(system.bodies.filter((b) => b.solid && b !== port && b.kind !== 'comet' && b.kind !== 'star'));
  others.forEach((body, k) => {
    if (k === 0) return place(body, 'depot', rng.pick(['Depot', 'Yard', 'Tank Farm']));
    if (body.surface === 'iron' || body.surface === 'lava') {
      if (rng.chance(0.75)) place(body, 'port', rng.pick(['Foundry', 'Deep Works', 'Forge']));
    } else if (rng.chance(0.42)) {
      place(body, rng.chance(0.3) ? 'depot' : 'outpost', rng.pick(['Outpost', 'Pillar Box', 'Relay', 'Halt']));
    }
  });
}

function addTraits(system: StarSystem, rng: Rng): void {
  const { ring } = system;
  if (system.archetype === 'flare') system.flare = { period: rng.range(110, 150), offset: rng.range(40, 100), damage: 26 + ring * 3 };
  if (system.archetype === 'pulsar') system.beam = { period: rng.range(26, 36), halfWidth: 0.11, damage: 5 + ring * 0.8 };

  for (const planet of system.planets) {
    if (planet.surface !== 'gas') continue;
    if (planet.hasRings) system.belts.push(makeBelt(planet, planet.mu, planet.radius * RINGS.inner, planet.radius * RINGS.outer, 30, [4, 8], rng));
    else if (ring >= 1) planet.radiation = { inner: planet.radius * RADIATION.inner, outer: planet.radius * RADIATION.outer, strength: 2 + ring * 0.9 };
  }

  if (ring >= 1 && rng.chance(0.4 + ring * 0.12)) {
    const planets = system.planets.filter((p) => p.kind === 'planet');
    const k = rng.int(1, planets.length - 1);
    const inner = planets[k - 1]!;
    const outer = planets[k]!;
    const lo = inner.orbit!.a + inner.zone;
    const hi = outer.orbit!.a - outer.zone;
    if (hi - lo > 120) {
      const mid = (lo + hi) / 2;
      const half = Math.min(220, (hi - lo) / 2);
      system.belts.push(makeBelt(null, system.mu, mid - half, mid + half, Math.round((mid / 90) * (1 + Math.min(ring, 12) * 0.12)), [10, 26], rng));
    }
  }
}

function makeBelt(host: Body | null, hostMu: number, inner: number, outer: number, count: number, size: [number, number], rng: Rng): DebrisBelt {
  const rocks: Rock[] = [];
  for (let k = 0; k < count; k++) {
    const r = rng.range(inner, outer);
    rocks.push({ orbitRadius: r, phase: rng.range(0, TAU), rate: -Math.sqrt(hostMu / r ** 3), size: rng.range(...size), seed: rng.int(0, 1e9) });
  }
  return { host, hostMu, inner, outer, rocks };
}

