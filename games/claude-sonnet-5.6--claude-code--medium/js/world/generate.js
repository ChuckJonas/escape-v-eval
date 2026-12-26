// The galaxy: a hex grid of star systems around the home system. Each system is
// generated from the run seed the first time anyone looks at it.
import { TAU, makeRng, hashSeed, clamp } from '../util.js';
import { System } from './system.js';

const HOME_MU = 1.8e7;

export const ringOf = (q, r) => Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));
export const hexDistance = (a, b) => ringOf(a.q - b.q, a.r - b.r);
export const NEIGHBOURS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
export const cellId = (q, r) => `${q},${r}`;
export const cellXY = (q, r) => ({ x: q + r / 2, y: r * 0.866 });

const SYL_A = ['Ar', 'Bel', 'Cor', 'Dra', 'Eri', 'Fen', 'Gal', 'Hes', 'Ixo', 'Jun', 'Kes', 'Lyr', 'Mir', 'Nox', 'Or', 'Pell', 'Quor', 'Ry', 'Sol', 'Tal', 'Ul', 'Vey', 'Wren', 'Yar', 'Zel'];
const SYL_B = ['a', 'ath', 'ek', 'en', 'ia', 'ion', 'is', 'o', 'on', 'or', 'ra', 'us', 'une', 'yx'];
const newName = (rng) => rng.pick(SYL_A) + rng.pick(SYL_B);

export function systemName(seed, q, r) {
  if (!q && !r) return 'Halm';
  return newName(makeRng(hashSeed(seed, 'name', q, r)));
}

/** Common body record. g is surface gravity; the gravitational parameter follows from it. */
function body(o) {
  const b = { parent: -1, orbitR: 0, phase: 0, n: 0, landable: true, isStar: false, atmo: 0, ...o };
  b.mu ??= b.g * b.R * b.R;
  b.g ??= b.mu / (b.R * b.R);
  return b;
}

/** Put a body on a circular orbit and size its sphere of influence. */
function orbit(b, parentMu, parent, orbitR, phase, soi) {
  Object.assign(b, { parent, orbitR, phase, n: Math.sqrt(parentMu / orbitR ** 3) });
  const laplace = orbitR * Math.pow(b.mu / parentMu, 0.4);
  b.soi = soi ?? clamp(laplace, b.R * (b.isMoon ? 3 : 4), b.isMoon ? b.R * 3.4 : Math.max(b.R * 4.6, 900));
  if (b.isMoon) {
    b.soiIn = Math.max(b.soi * 0.65, b.R * 2.2);
    b.soi = b.soiIn * 1.45;
    b.cutoff = b.soi * 1.25; // short reach, so low orbits round the planet stay clean
  } else {
    b.soiIn = Math.max(b.soi * 0.55, (b.R + b.atmo) * 2.1);
    b.soi = Math.max(b.soi, b.soiIn * 1.35);
    b.cutoff = b.soi * 2.5;
  }
  return b;
}

const station = (sells, fuelPrice = 0.3, repairPrice = 2) => ({ sells, fuelPrice, repairPrice, angle: -Math.PI / 2 });

function makeBelt(rng, parentIndex, parentMu, r, width, count) {
  const rocks = [];
  for (let i = 0; i < count; i++) {
    const rr = r + rng.range(-width, width);
    rocks.push({ r: rr, phase: rng.range(0, TAU), n: Math.sqrt(parentMu / rr ** 3), size: rng.range(4, 13), shape: rng() });
  }
  return { parent: parentIndex, r, width: width + 14, rocks };
}

function homeSystem(rng) {
  const bodies = [body({ name: 'Halm', type: 'star', color: '#ffc867', R: 320, mu: HOME_MU, isStar: true, landable: false })];
  const add = (b) => bodies.push(b) - 1;
  const phase = () => rng.range(0, TAU);
  const harborPhase = phase();

  add(orbit(body({ name: 'Cinder', type: 'lava', color: '#d9694a', R: 100, g: 13 }), HOME_MU, -1, 1500, phase()));
  const harbor = add(orbit(body({
    name: 'Harbor', type: 'ocean', color: '#4f9fb8', R: 200, g: 16,
    station: station(['engine', 'tank', 'hull', 'legs', 'rcs', 'nav', 'autoland', 'jump'], 0.25, 1.6),
  }), HOME_MU, -1, 2800, harborPhase, 800));
  add(orbit(body({ name: 'Pip', type: 'moon', color: '#b9b6a8', R: 45, g: 6, isMoon: true, station: station(['nozzle', 'orbiter', 'rcs'], 0.35) }), bodies[harbor].mu, harbor, 560, phase()));
  const rust = add(orbit(body({
    name: 'Rust', type: 'desert', color: '#c4885a', R: 150, g: 12,
    station: station(['heat', 'nozzle', 'orbiter', 'engine', 'tank'], 0.3),
  }), HOME_MU, -1, 4300, harborPhase + rng.range(0.7, 1.4), 660));
  add(orbit(body({ name: 'Flint', type: 'moon', color: '#8d8a86', R: 38, g: 5, isMoon: true }), bodies[rust].mu, rust, 430, phase()));
  const giant = add(orbit(body({
    name: 'Bellows', type: 'gas', color: '#c9a26b', R: 420, g: 28, atmo: 110, landable: false,
    rad: { r: 1300, dps: 2 },
  }), HOME_MU, -1, 7200, harborPhase - rng.range(0.6, 1.6), 2000));
  add(orbit(body({ name: 'Tin', type: 'ice', color: '#a9cbd6', R: 70, g: 9, isMoon: true, station: station(['rad', 'scoop', 'nozzle', 'tank'], 0.3) }), bodies[giant].mu, giant, 1060, phase()));
  add(orbit(body({ name: 'Oriel', type: 'moon', color: '#b79cc9', R: 55, g: 7, isMoon: true, station: station(['rad', 'scoop', 'jump', 'hull', 'legs'], 0.35) }), bodies[giant].mu, giant, 1650, phase()));

  return {
    name: 'Halm', starType: 'yellow', bodies, edge: 9400, muTotal: HOME_MU,
    heat: { r: 2000, dps: 9, core: 320 },
    belts: [makeBelt(rng, -1, HOME_MU, 5200, 140, 80)],
    objects: [
      { id: 'whale', kind: 'whale', name: 'Lantern Whale', parent: giant, orbitR: 700, phase: phase(), n: Math.sqrt(bodies[giant].mu / 700 ** 3), hidden: true },
    ],
  };
}

const STAR_TYPES = {
  yellow: { color: '#ffc867', R: 320, mu: 1, heat: 2000, dps: 9 },
  red: { color: '#ff7b54', R: 220, mu: 0.7, heat: 1400, dps: 10 },
  blue: { color: '#a9ccff', R: 430, mu: 1.5, heat: 3300, dps: 20 },
  binary: { color: '#ffd9a0', R: 200, mu: 0.65, heat: 2100, dps: 14 },
  blackhole: { color: '#b79cff', R: 90, mu: 1.6, heat: 1800, dps: 9 },
};

const PLANET_TYPES = {
  desert: { color: '#c4885a', R: [110, 190], g: [10, 17] },
  ocean: { color: '#4f9fb8', R: [160, 240], g: [13, 19] },
  ice: { color: '#a9cbd6', R: [90, 170], g: [8, 14] },
  lava: { color: '#d9694a', R: [90, 160], g: [11, 18] },
  iron: { color: '#9a8f9e', R: [150, 210], g: [20, 27] }, // heavy worlds: bring a better engine
  gas: { color: '#c9a26b', R: [360, 520], g: [25, 32] },
};

function farSystem(rng, q, r, name) {
  const ring = ringOf(q, r);
  const k = 1 + Math.min(ring, 5) * 0.12; // farther systems are wider and faster
  const types = ring >= 2 ? ['yellow', 'red', 'blue', 'binary', 'blackhole'] : ['yellow', 'red', 'binary'];
  const starType = rng.pick(types);
  const spec = STAR_TYPES[starType];
  const mu = HOME_MU * k ** 3 * spec.mu * (starType === 'binary' ? 2 : 1);
  const bodies = [];
  const star = (nm, muStar, orbitR, phase, n) => bodies.push(body({
    name: nm, type: starType === 'blackhole' ? 'blackhole' : 'star', color: spec.color, R: spec.R, mu: muStar,
    isStar: true, landable: false, orbitR, phase, n,
  }));
  if (starType === 'binary') {
    const sep = 520, n = Math.sqrt(mu / (2 * sep) ** 3), ph = rng.range(0, TAU);
    star(`${name} A`, mu / 2, sep, ph, n);
    star(`${name} B`, mu / 2, sep, ph + Math.PI, n);
  } else star(name, mu, 0, 0, 0);

  const count = rng.int(3, 5);
  let a = (starType === 'blue' ? 2600 : starType === 'binary' ? 2900 : 1700) * k;
  const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI'];
  const belts = [], objects = [];
  let stations = 0;
  const specials = ['engine', 'tank', 'hull', 'legs', 'nozzle', 'rcs', 'nav', 'heat', 'rad', 'scoop', 'jump', 'autoland', 'orbiter'];
  const sells = () => specials.filter(() => rng.chance(0.4));
  for (let i = 0; i < count; i++) {
    let type = rng.pick(ring >= 1 ? ['desert', 'ocean', 'ice', 'lava', 'iron', 'gas', 'gas'] : ['desert', 'ice', 'gas']);
    if (i === 1) type = rng.pick(['desert', 'ocean', 'ice']);
    const pt = PLANET_TYPES[type];
    const gas = type === 'gas';
    const R = rng.range(...pt.R);
    if (gas) a += 700 * k;
    const p = body({ name: `${name} ${numerals[i]}`, type, color: pt.color, R, g: rng.range(...pt.g), atmo: gas ? 110 : 0, landable: !gas });
    orbit(p, mu, -1, a, rng.range(0, TAU), gas ? 2000 : undefined);
    if (gas && rng.chance(0.55)) p.rad = { r: R * 3, dps: 3 + ring * 0.7 };
    if (!gas && (stations === 0 && i >= 1 || rng.chance(0.4))) { p.station = station(sells(), 0.3 + ring * 0.05, 2 + ring * 0.4); stations++; }
    const pi = bodies.push(p) - 1;
    const moons = gas ? rng.int(1, 3) : rng.chance(0.4) ? 1 : 0;
    let d = gas ? R * 2.5 : R * 2.8;
    for (let m = 0; m < moons; m++) {
      const mr = rng.range(36, gas ? 80 : 50);
      const moon = body({ name: `${name} ${numerals[i]}${'abc'[m]}`, type: rng.pick(['moon', 'moon', 'ice']), color: rng.pick(['#b9b6a8', '#8d8a86', '#b79cc9', '#a9cbd6']), R: mr, g: rng.range(4.5, 9), isMoon: true });
      if (rng.chance(gas ? 0.5 : 0.2)) moon.station = station(sells(), 0.35 + ring * 0.05, 2.4 + ring * 0.4);
      orbit(moon, p.mu, pi, d, rng.range(0, TAU));
      bodies.push(moon);
      d += gas ? 520 : 400;
    }
    if (gas && rng.chance(0.6)) belts.push(makeBelt(rng, pi, p.mu, R * 1.75, 45, 34));
    a += rng.range(1300, 1800) * k + (gas ? 900 * k : 0);
  }
  if (rng.chance(0.6)) belts.push(makeBelt(rng, -1, mu, a - 500, 220, 80 + ring * 15));
  const edge = a + 900;
  // A comet on a long ellipse.
  const ca = edge * 0.42;
  objects.push({ id: 'comet', kind: 'comet', name: `Comet ${newName(rng)}`, parent: -1, orbitR: ca, ecc: 0.62, tilt: rng.range(0, TAU), phase: rng.range(0, TAU), n: Math.sqrt(mu / ca ** 3) });
  return {
    name, starType, bodies, belts, objects, edge, muTotal: mu,
    heat: { r: spec.heat * (starType === 'blackhole' ? k : 1), dps: spec.dps, core: starType === 'binary' ? 700 : spec.R },
  };
}

export function generateSystem(seed, q, r) {
  const rng = makeRng(hashSeed(seed, 'system', q, r));
  const def = !q && !r ? homeSystem(rng) : farSystem(rng, q, r, systemName(seed, q, r));
  def.id = cellId(q, r);
  def.q = q; def.r = r; def.ring = ringOf(q, r);
  return new System(def);
}
