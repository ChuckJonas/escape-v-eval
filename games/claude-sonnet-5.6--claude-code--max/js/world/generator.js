// Procedural star systems. A system is generated from (run seed, system id), so
// it is the same every time the player returns, and it depends only on where it
// is in the galaxy, never on the state of the ship.

import { Rng, hashSeed } from '../core/rng.js';
import { TAU, clamp } from '../core/math.js';
import { StarSystem } from './system.js';
import { starName, worldName, moonName, stationName } from './names.js';
import { UPGRADES, UPGRADE_KEYS } from '../game/upgrades.js';
import { systemCell } from './galaxy.js';

export const STAR_TYPES = {
  yellow: { label: 'Yellow dwarf', radius: 850, mu: 2.0e8, heat: 1750 },
  orange: { label: 'Orange dwarf', radius: 720, mu: 1.7e8, heat: 1500 },
  red: { label: 'Red dwarf', radius: 460, mu: 1.25e8, heat: 1000 },
  blue: { label: 'Blue giant', radius: 1300, mu: 3.2e8, heat: 3500 },
  white: { label: 'White dwarf', radius: 240, mu: 2.4e8, heat: 1600 },
  neutron: { label: 'Neutron star', radius: 100, mu: 2.8e8, heat: 600 },
  blackhole: { label: 'Black hole', radius: 190, mu: 4.0e8, heat: 0 },
};

/** Surface gravity (m/s²), radius (m) and features per world type. */
const PLANET_TYPES = {
  terran: { R: [270, 360], g: [15, 20], atmo: [50, 70, 0.0009], moons: [1, 2] },
  rocky: { R: [200, 330], g: [12, 20], moons: [0, 1] },
  desert: { R: [220, 340], g: [13, 21], atmo: [40, 60, 0.0006], moons: [0, 1] },
  ice: { R: [190, 300], g: [10, 16], moons: [0, 2] },
  ocean: { R: [300, 420], g: [18, 24], atmo: [60, 90, 0.001], moons: [0, 2] },
  lava: { R: [220, 320], g: [17, 25], moons: [0, 0] },
  crystal: { R: [190, 270], g: [11, 17], moons: [0, 1] },
  heavy: { R: [380, 520], g: [40, 52], atmo: [50, 70, 0.0008], moons: [1, 2] },
  gas: { R: [680, 980], g: [27, 35], moons: [2, 3] },
};

// The widest a system of more than two planets may be (m). Far out is farther,
// but never so far that crossing a system becomes a chore.
const maxOrbit = (tier) => Math.min(13500 + 700 * tier, 17500);

const circle = (r, mu, phase, dir = 1) => ({ r, phase, n: dir * Math.sqrt(mu / (r * r * r)) });

export function makeBody(spec) {
  return {
    mu: 0,
    soi: 0,
    atmo: null,
    solid: true,
    landable: true,
    station: null,
    seed: 1,
    ...spec,
  };
}

/** A planet or moon from its surface gravity and radius. */
function world(spec, radius, g) {
  return makeBody({ ...spec, radius, g, mu: g * radius * radius });
}

function gasGiant(spec, radius, g) {
  const body = world(spec, radius, g);
  body.type = 'gas';
  body.solidRadius = radius * 0.93;
  body.landable = false;
  body.atmo = { top: radius * 1.13, drag: 0.0016 };
  return body;
}

/** Moons of a planet, placed so their spheres of influence never overlap. */
function addMoons(rng, list, planet, count, names, startFactor) {
  let cursor = planet.radius * startFactor;
  const moons = [];
  for (let i = 0; i < count; i++) {
    const radius = rng.range(55, 105);
    const g = rng.range(3, 7);
    const soi = Math.max(radius * 3.5, 220);
    const a = cursor + soi;
    const moon = world(
      { id: `${planet.id}-m${i}`, kind: 'moon', type: rng.pick(['rock', 'rock', 'ice', 'dust']), name: moonName(rng, names), parent: planet.id, soi, seed: rng.int(1, 1e9) },
      radius,
      g,
    );
    moon.rail = circle(a, planet.mu, rng.range(0, TAU), 1);
    cursor = a + soi + rng.range(60, 180);
    moons.push(moon);
    list.push(moon);
  }
  return moons;
}

/** Sets the planet's sphere of influence around it and its moons. */
function fitSoi(planet, moons) {
  const outer = moons.reduce((m, b) => Math.max(m, b.rail.r + b.soi), 0);
  const factor = planet.type === 'gas' ? 3.4 : 4.5;
  planet.soi = Math.max(planet.radius * factor, outer / 0.75 + 120, 500);
  planet.blendInner = Math.max(planet.soi * 0.65, outer);
}

export function generateSystem(seed, id) {
  const cell = systemCell(seed, id);
  if (cell.ring === 0) return generateHome(seed, id);
  return generateOuter(seed, id, cell);
}

// ---------------------------------------------------------------------------
// Home: a gentle, hand-shaped system with random details.

function generateHome(seed, id) {
  const rng = new Rng(hashSeed(seed, 'home'));
  const spec = STAR_TYPES.yellow;
  const star = makeBody({ id: 'star', kind: 'star', type: 'yellow', name: 'Lantern', parent: null, radius: spec.radius, mu: spec.mu, landable: false, heat: { radius: spec.heat, dps: 40 } });
  const bodies = [star];

  const phase = rng.range(0, TAU);
  const hearth = world({ id: 'hearth', kind: 'planet', type: 'terran', name: 'Hearth', parent: 'star', seed: rng.int(1, 1e9) }, 300, 18);
  hearth.atmo = { top: 345, drag: 0.0009 };
  hearth.rail = circle(4500, spec.mu, phase);
  const pip = world({ id: 'pip', kind: 'moon', type: 'rock', name: 'Pip', parent: 'hearth', soi: 250, seed: rng.int(1, 1e9) }, 70, 5);
  // Pip starts behind the pad, so it is overhead about when the first parcel is due.
  pip.rail = circle(900, hearth.mu, rng.range(-1.1, -0.3));
  fitSoi(hearth, [pip]);
  bodies.push(hearth, pip);

  const ember = world({ id: 'ember', kind: 'planet', type: 'desert', name: 'Ember', parent: 'star', seed: rng.int(1, 1e9) }, rng.range(235, 265), 16);
  ember.atmo = { top: ember.radius + 45, drag: 0.0006 };
  ember.rail = circle(8200, spec.mu, phase + rng.range(0.6, 1.1));
  const cinder = world({ id: 'cinder', kind: 'moon', type: 'dust', name: 'Cinder', parent: 'ember', soi: 220, seed: rng.int(1, 1e9) }, 58, 4);
  cinder.rail = circle(700, ember.mu, rng.range(0, TAU));
  fitSoi(ember, [cinder]);
  bodies.push(ember, cinder);

  const bell = gasGiant({ id: 'bellwether', kind: 'planet', name: 'Bellwether', parent: 'star', seed: rng.int(1, 1e9) }, 760, 30);
  bell.rail = circle(13600, spec.mu, phase + rng.range(1.6, 4.2));
  const tallow = world({ id: 'tallow', kind: 'moon', type: 'ice', name: 'Tallow', parent: 'bellwether', soi: 300, seed: rng.int(1, 1e9) }, 90, 6);
  tallow.rail = circle(1750, bell.mu, rng.range(0, TAU));
  const wick = world({ id: 'wick', kind: 'moon', type: 'rock', name: 'Wick', parent: 'bellwether', soi: 230, seed: rng.int(1, 1e9) }, 64, 4);
  wick.rail = circle(2450, bell.mu, rng.range(0, TAU));
  fitSoi(bell, [tallow, wick]);
  bodies.push(bell, tallow, wick);

  hearth.station = station('Hearth Dock', ['fuel', 'repair', 'shipyard', 'jobs'], ['tank:1', 'legs:1', 'rcs:1', 'orbitAssist:1', 'scanner:1'], Math.PI / 2, 1);
  ember.station = station('Ember Yard', ['fuel', 'repair', 'shipyard', 'jobs'], ['engine:1', 'hull:1', 'heat:1', 'autoland:1', 'drive:1', 'tank:1'], rng.range(0, TAU), 1);
  tallow.station = station('Tallow Post', ['fuel', 'repair', 'shipyard', 'jobs'], ['scoop:1', 'deflector:1', 'nozzle:1', 'rad:1', 'approach:1', 'engine:2', 'drive:2'], rng.range(0, TAU), 1);
  pip.station = station('Pip Relay', ['fuel'], [], rng.range(0, TAU), 1.1);

  return new StarSystem({
    id,
    name: 'Lantern',
    tier: 0,
    starType: 'yellow',
    bodies,
    jumpRadius: 11500,
    belts: [],
    flares: null,
    hazards: [],
    story: false,
  });
}

function station(name, offers, stock, padAngle, priceFactor) {
  return { name, offers, stock, padAngle, priceFactor };
}

// ---------------------------------------------------------------------------
// Everything beyond home.

function pickStarType(rng, tier) {
  const pool = ['yellow', 'orange', 'red'];
  if (tier >= 2) pool.push('blue', 'white', 'yellow', 'binary');
  if (tier >= 3) pool.push('binary', 'binary', 'blue');
  if (tier >= 4) pool.push('neutron', 'neutron');
  if (tier >= 5) pool.push('blackhole', 'blackhole');
  return rng.pick(pool);
}

function planetType(rng, tier, f, hot) {
  if (f < 0.3) {
    const inner = ['rocky', 'desert', 'rocky'];
    if (hot || tier >= 3) inner.push('lava', 'lava');
    return rng.pick(inner);
  }
  if (f < 0.7) {
    const middle = ['terran', 'ocean', 'rocky', 'desert', 'ice'];
    if (tier >= 2) middle.push('heavy');
    if (tier >= 3) middle.push('crystal', 'crystal', 'heavy');
    return rng.pick(middle);
  }
  const outer = ['gas', 'gas', 'ice', 'ice', 'rocky'];
  if (tier >= 3) outer.push('crystal', 'heavy');
  return rng.pick(outer);
}

function generateOuter(seed, id, cell) {
  const tier = cell.ring;
  const rng = new Rng(hashSeed(seed, 'system', id));
  const starType = pickStarType(rng, tier);
  const names = new Set();
  const name = starName(rng);
  const bodies = [];
  const hazards = new Set();
  let starMu;
  let innerEdge;

  if (starType === 'binary') {
    starMu = 2.8e8;
    bodies.push(makeBody({ id: 'bary', kind: 'barycenter', type: 'barycenter', name, parent: null, radius: 1, solid: false, landable: false }));
    const separation = rng.range(2000, 2600);
    const big = STAR_TYPES[rng.pick(['yellow', 'orange'])];
    const small = STAR_TYPES.red;
    const muA = starMu * 0.62;
    const muB = starMu * 0.38;
    const n = Math.sqrt(starMu / separation ** 3);
    const phase = rng.range(0, TAU);
    const a = makeBody({ id: 'star', kind: 'star', type: big === STAR_TYPES.yellow ? 'yellow' : 'orange', name: `${name} A`, parent: 'bary', radius: 600, mu: muA, soi: separation * 0.36, landable: false, heat: { radius: 1150, dps: 40 } });
    a.blendInner = a.soi;
    a.rail = { r: separation * 0.38, phase, n };
    const b = makeBody({ id: 'star2', kind: 'star', type: 'red', name: `${name} B`, parent: 'bary', radius: small.radius * 0.85, mu: muB, soi: separation * 0.28, landable: false, heat: { radius: 850, dps: 40 } });
    b.blendInner = b.soi;
    b.rail = { r: separation * 0.62, phase: phase + Math.PI, n };
    bodies.push(a, b);
    innerEdge = separation * 2.1;
    hazards.add('binary');
  } else {
    const spec = STAR_TYPES[starType];
    starMu = spec.mu;
    const star = makeBody({ id: 'star', kind: 'star', type: starType, name, parent: null, radius: spec.radius, mu: spec.mu, landable: false, heat: spec.heat ? { radius: spec.heat, dps: 40 } : null });
    if (starType === 'blackhole') {
      star.tidal = { radius: 1100, dps: 30 };
      star.disk = { r1: 420, r2: 1500 };
      hazards.add('black hole');
    }
    if (starType === 'neutron') {
      star.beams = { rate: 0.55, width: 0.2, reach: 9000, dps: 22 };
      hazards.add('pulsar');
    }
    if (starType === 'blue') hazards.add('heat');
    bodies.push(star);
    innerEdge = Math.max(spec.heat || 1800, spec.radius * 2) + 1200;
  }

  const starId = bodies[0].id;
  const count = Math.min(3 + rng.int(0, 1) + Math.floor(tier / 3), 5);
  const spread = 1 + Math.min(tier, 8) * 0.04;
  const drafts = [];
  for (let i = 0; i < count; i++) {
    const type = planetType(rng, tier, count === 1 ? 0.5 : i / (count - 1), starType === 'blue');
    const def = PLANET_TYPES[type];
    const radius = rng.range(...def.R);
    const g = rng.range(...def.g);
    const spec = { id: `p${i}`, kind: 'planet', type, name: worldName(rng, names), parent: starId, seed: rng.int(1, 1e9) };
    const planet = type === 'gas' ? gasGiant(spec, radius, g) : world(spec, radius, g);
    if (def.atmo && type !== 'gas') planet.atmo = { top: radius + rng.range(def.atmo[0], def.atmo[1]), drag: def.atmo[2] };
    if (type === 'lava') planet.heat = { radius: radius * 1.35, dps: 10 };
    const moonCount = Math.min(rng.int(...def.moons), i === 0 ? 1 : 2);
    const moonList = [];
    fitSoi(planet, addMoons(rng, moonList, planet, moonCount, names, type === 'gas' ? 2.0 : 2.6));
    drafts.push({ planet, moonList, gap: rng.range(200, 650) * spread });
  }
  const kept = placePlanets(drafts, Math.max(innerEdge, 3000), starMu, maxOrbit(tier), rng);
  for (const { planet, moonList } of kept) {
    if (planet.heat) hazards.add('heat');
    if (planet.type === 'heavy') hazards.add('heavy worlds');
    if (planet.type === 'gas') {
      const R = planet.radius;
      if (tier >= 2 && rng.chance(0.45)) {
        planet.radBelt = { r1: R * 1.35, r2: R * 1.75, dps: 7 };
        hazards.add('radiation');
      } else if (rng.chance(0.5)) {
        planet.rings = { r1: R * 1.35, r2: R * 1.75 };
        hazards.add('debris');
      }
    }
    bodies.push(planet, ...moonList);
  }
  const planets = kept.map((d) => d.planet);
  const outerRadius = planets[planets.length - 1].rail.r;
  // The drive works this far out. It can be inside the outer orbits, so that
  // leaving a big system takes no longer than leaving a small one.
  const jumpRadius = clamp(outerRadius * 0.7, 9000, 12000);

  const belts = [];
  if (rng.chance(0.55) && planets.length > 1) {
    // An asteroid belt in the widest gap between planets.
    let best = null;
    for (let i = 1; i < planets.length; i++) {
      const lo = planets[i - 1].rail.r + planets[i - 1].soi;
      const hi = planets[i].rail.r - planets[i].soi;
      if (!best || hi - lo > best.hi - best.lo) best = { lo, hi };
    }
    if (best && best.hi - best.lo > 500) {
      const mid = (best.lo + best.hi) / 2;
      const half = Math.min((best.hi - best.lo) * 0.45, 600);
      const belt = { r1: mid - half, r2: mid + half, seed: rng.int(1, 1e9), mu: starMu };
      belts.push(belt);
      hazards.add('debris');
      // Rocks keep to lanes: those in different lanes pass well clear, and those
      // sharing one move together, so none can ever run into another.
      const band = half * 1.7;
      const rocks = rng.int(2, 4);
      const count = Math.max(1, Math.min(rocks, Math.floor(band / 200)));
      const lanes = Array.from({ length: count }, (_, i) => ({
        r: mid - band / 2 + (i + rng.range(0.4, 0.6)) * (band / count),
        phase: rng.range(0, TAU),
      }));
      const perLane = Math.ceil(rocks / count);
      for (let k = 0; k < rocks; k++) {
        const radius = rng.range(26, 46);
        const rock = world({ id: `rock${k}`, kind: 'asteroid', type: 'asteroid', name: `Rock ${rng.int(11, 99)}${rng.pick(['A', 'B', 'C', 'K'])}`, parent: starId, soi: 170, seed: rng.int(1, 1e9) }, radius, 1.2);
        rock.blendInner = 140;
        const lane = lanes[k % count];
        rock.rail = circle(lane.r, starMu, lane.phase + (Math.floor(k / count) * TAU) / perLane + rng.range(-0.3, 0.3));
        bodies.push(rock);
      }
    }
  }

  const lane = rng.chance(0.45) ? cometLane(planets, belts, innerEdge) : null;
  if (lane) {
    // The comet keeps one planet's year from the far side of the star (a 1:1
    // resonance), so its ellipse can never bring the two together.
    const { r, phase, n } = lane.planet.rail;
    const e = lane.e * rng.range(0.9, 1);
    const peri = rng.range(0, TAU);
    const comet = world({ id: 'comet', kind: 'comet', type: 'comet', name: `Comet ${starName(rng)}`, parent: starId, soi: 160, seed: rng.int(1, 1e9) }, 28, 1.5);
    comet.blendInner = 130;
    comet.rail = { a: r, e, peri, M0: phase + Math.PI - peri, n, dir: 1 };
    comet.tail = 1600;
    bodies.push(comet);
    hazards.add('comet');
  }

  placeStations(rng, bodies, planets, names, tier, starMu, starId);

  let flares = null;
  if (starType !== 'blackhole' && starType !== 'neutron' && tier >= 2 && rng.chance(0.3)) {
    flares = { period: rng.range(100, 150), offset: rng.range(20, 100) };
    hazards.add('flares');
  }

  // It lives low over a gas giant, so not one whose radiation belt is there.
  const gas = planets.find((p) => p.type === 'gas' && !p.radBelt);
  const leviathan = tier >= 2 && gas && rng.chance(0.3) ? gas.id : null;

  return new StarSystem({
    id,
    name,
    tier,
    starType,
    bodies,
    jumpRadius,
    belts,
    flares,
    leviathan,
    hazards: [...hazards],
  });
}

/**
 * Puts the drafted planets on their orbits, innermost first. A system that
 * would be too wide loses rocky worlds, never its giant: that is where the
 * fuel scooping, the rings and the orbital docks are.
 */
function placePlanets(drafts, innerEdge, starMu, limit, rng) {
  const list = [...drafts];
  const widest = () => list.reduce((edge, d) => edge + 2 * d.planet.soi + d.gap, innerEdge) - list.at(-1).planet.soi - list.at(-1).gap;
  while (list.length > 2 && widest() > limit) {
    let drop = list.length - 1;
    while (drop > 0 && list[drop].planet.type === 'gas') drop--;
    list.splice(drop || list.length - 1, 1);
  }
  let cursor = innerEdge;
  for (const { planet, gap } of list) {
    const a = cursor + planet.soi;
    planet.rail = circle(a, starMu, rng.range(0, TAU));
    cursor = a + planet.soi + gap;
  }
  return list;
}

/**
 * The planet with the most clear space either side of its orbit, and how
 * eccentric an orbit of the same size can be without reaching a neighbouring
 * planet, a belt or the star. Null if no planet has room for a real ellipse.
 */
function cometLane(planets, belts, innerEdge) {
  let best = null;
  planets.forEach((planet, i) => {
    const r = planet.rail.r;
    let floor = i ? planets[i - 1].rail.r + planets[i - 1].soi : innerEdge - 400;
    let ceiling = i + 1 < planets.length ? planets[i + 1].rail.r - planets[i + 1].soi : r * 1.6;
    for (const belt of belts) {
      if (belt.r2 < r) floor = Math.max(floor, belt.r2);
      else ceiling = Math.min(ceiling, belt.r1);
    }
    const e = Math.min(0.5, (Math.min(ceiling - r, r - floor) - 150) / r);
    if (e >= 0.12 && e > (best?.e ?? 0)) best = { planet, e };
  });
  return best;
}

/** Stations on solid worlds, or in orbit around giants. */
function placeStations(rng, bodies, planets, names, tier, starMu, starId) {
  const hosts = rng.shuffle(bodies.filter((b) => (b.kind === 'planet' && b.type !== 'gas' && b.type !== 'lava' && b.type !== 'heavy') || b.kind === 'moon'));
  const count = 1 + (rng.chance(0.6) ? 1 : 0) + (tier >= 2 && rng.chance(0.3) ? 1 : 0);
  const priceFactor = 1 + 0.12 * tier;
  const stations = [];
  for (let i = 0; i < count; i++) {
    const offers = ['fuel'];
    if (i === 0 || rng.chance(0.7)) offers.push('repair', 'jobs');
    if (i === 0 ? rng.chance(0.85) : rng.chance(0.55)) offers.push('shipyard');
    const info = { name: stationName(rng, names), offers, stock: offers.includes('shipyard') ? stockFor(rng, tier, i === 0) : [], padAngle: rng.range(0, TAU), priceFactor };
    const gas = planets.find((p) => p.type === 'gas' && !p.radBelt && !p.rings && !p.orbitalStation);
    if (gas && (!hosts.length || rng.chance(0.5))) {
      // An orbital station: dock with it instead of landing.
      const r = gas.radius * rng.range(1.45, 1.8);
      const dock = makeBody({ id: `dock${i}`, kind: 'station', type: 'orbital', name: info.name, parent: gas.id, radius: 16, landable: true });
      dock.rail = circle(r, gas.mu, rng.range(0, TAU));
      dock.station = info;
      gas.orbitalStation = true;
      bodies.push(dock);
      stations.push(dock);
    } else if (hosts.length) {
      const host = hosts.pop();
      host.station = info;
      stations.push(host);
    }
  }
  if (!stations.length) {
    const dock = makeBody({ id: 'dock0', kind: 'station', type: 'orbital', name: stationName(rng, names), parent: starId, radius: 16 });
    const r = planets[0].rail.r + planets[0].soi + 600;
    dock.rail = circle(r, starMu, rng.range(0, TAU));
    dock.station = { name: dock.name, offers: ['fuel', 'repair', 'jobs', 'shipyard'], stock: stockFor(rng, tier, true), padAngle: 0, priceFactor };
    bodies.push(dock);
  }
}

/** What a shipyard sells: a handful of upgrades, up to the sector's level. */
export function stockFor(rng, tier, needsDrive) {
  const available = [];
  for (const key of UPGRADE_KEYS) {
    const levels = UPGRADES[key].levels;
    let best = 0;
    for (let l = 1; l < levels.length; l++) if ((levels[l].minTier ?? 0) <= tier) best = l;
    if (best) available.push(`${key}:${best}`);
  }
  const chosen = rng.shuffle(available).slice(0, rng.int(5, 7));
  if (needsDrive) {
    const drive = available.find((s) => s.startsWith('drive:'));
    if (drive && !chosen.includes(drive)) chosen[0] = drive;
  }
  return chosen;
}
