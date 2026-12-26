/**
 * Procedural universe. Sector N is generated from (run seed, N), so a run is reproducible
 * and every run is different. Sectors are linked in a chain by gates: the outbound gate of
 * sector N leads to sector N+1, and its inbound gate leads back to N-1.
 *
 * Farther sectors are larger, hotter, and more hazardous. Orbital periods stay in the same
 * range (a bigger orbit needs a heavier star), so travel stays measured in minutes.
 */

import { RNG, hashSeed } from '../core/rng.js';
import { makeName, makeDesignation } from '../core/names.js';
import { UNIVERSE, ECONOMY } from '../core/config.js';
import { Orbit } from './kepler.js';
import { StarSystem, makeBody, KIND } from './system.js';

const TAU = Math.PI * 2;
const FOUR_PI_SQ = 4 * Math.PI * Math.PI;

/** Planet sphere of influence, in planet radii. Moons must orbit inside it. */
const PLANET_SOI = 2.1;

const ROCK_COLORS = ['#8f9db0', '#c3a27c', '#6ea597', '#a7796a', '#9fb4c9', '#b7b08a'];
const GAS_COLORS = ['#d9a66b', '#bd8a5c', '#e7d3aa', '#7f9ab8', '#c99b7a'];
const STAR_COLORS = { yellow: '#ffd27a', red: '#ff8a5c', blue: '#9fd0ff', hole: '#111111' };
const STAR_RADIUS = { yellow: 900, red: 560, blue: 1450, hole: 420 };

/** Sector 0 is the training sector. It has a fixed layout so the first objectives make sense. */
const STARTER_STAR = 'Brisa';
const STARTER_PLANETS = ['Cinder', 'Marrow', 'Vesper'];

/**
 * Build sector `index` of the run with seed `runSeed`.
 * @returns {StarSystem}
 */
export function generateSystem(runSeed, index) {
  const rng = new RNG(hashSeed(runSeed, 'sector', index));
  const danger = Math.min(1, index / 12);
  const first = index === 0;

  // ---- Star ---------------------------------------------------------------
  let flavor = 'yellow';
  if (!first) {
    flavor = rng.weighted([['yellow', 5], ['red', 2], ['blue', 2]]);
    if (index >= 3 && rng.chance(0.05 + 0.12 * danger)) flavor = 'hole';
  }
  const scale = Math.min(UNIVERSE.A1_MAX_MULT, 1 + UNIVERSE.A1_GROWTH * index);
  const a1 = UNIVERSE.A1_BASE * scale * rng.range(0.96, 1.04);
  const T1 = rng.range(UNIVERSE.T1_MIN, UNIVERSE.T1_MAX);
  const muStar = (FOUR_PI_SQ * a1 * a1 * a1) / (T1 * T1);
  const starName = first ? STARTER_STAR : makeName(rng);

  const bodies = [];
  bodies.push(
    makeBody({
      id: 'star',
      name: starName,
      kind: flavor === 'hole' ? KIND.BLACKHOLE : KIND.STAR,
      mu: muStar,
      radius: STAR_RADIUS[flavor],
      color: STAR_COLORS[flavor],
      flavor,
      soi: 1e12,
    }),
  );

  // ---- Planets ------------------------------------------------------------
  const planetCount = first ? 3 : rng.int(2, 3 + Math.round(danger * 2));
  let a = a1;
  let prevR = 0;
  const planetIdx = [];
  for (let i = 0; i < planetCount; i++) {
    const gasGiant = !first && i > 0 && rng.chance(0.12 + 0.2 * danger);
    const R = gasGiant ? rng.range(1800, 2300) : rng.range(560, 780);
    const g = gasGiant ? rng.range(4.5, 5.5) : rng.range(7, 9.5);
    const mu = g * R * R;
    // Spheres of influence never overlap: neighbours are spaced past both spheres.
    if (i > 0) a = Math.max(a * rng.range(1.24, 1.42), a + PLANET_SOI * (prevR + R) + 500);
    prevR = R;
    const orbit = new Orbit({
      a,
      e: rng.range(0, 0.08),
      mu: muStar,
      omega: rng.range(0, TAU),
      phase: rng.range(0, TAU),
    });
    const name = first ? STARTER_PLANETS[i] : makeName(rng);
    planetIdx.push(bodies.length);
    bodies.push(
      makeBody({
        id: `planet${i}`,
        name,
        kind: gasGiant ? KIND.GASGIANT : KIND.PLANET,
        parent: 0,
        orbit,
        mu,
        radius: R,
        landable: !gasGiant,
        color: gasGiant ? rng.pick(GAS_COLORS) : rng.pick(ROCK_COLORS),
        depot: gasGiant ? null : makeDepot(rng),
      }),
    );
  }

  // ---- Moons (rocky planets get 0 or 1, gas giants get 1) -------------------
  for (const pi of planetIdx) {
    const planet = bodies[pi];
    if (planet.kind === KIND.GASGIANT) {
      addMoons(bodies, rng, pi, 1, first);
    } else {
      addMoons(bodies, rng, pi, first && pi === planetIdx[0] ? 1 : rng.int(0, 1), first);
    }
  }

  // ---- Stations -----------------------------------------------------------
  let outer = a;
  if (first) {
    // Halo sits at 1.6 radii: inside Cinder's sphere of influence (PLANET_SOI radii).
    // The first shop always has upgrades, so the first visit shows what they are for.
    const halo = stationAround(bodies, rng, planetIdx[0], 1.6, 'Outpost Halo', 'halo', true);
    halo.depot.shipyard = true;
    bodies.push(halo);
  } else {
    for (const pi of planetIdx) {
      if (bodies[pi].kind === KIND.PLANET && rng.chance(0.4)) {
        bodies.push(stationAround(bodies, rng, pi, rng.range(1.4, 1.9), `Station ${makeDesignation(rng)}`, `st${pi}`, false));
      }
    }
    if (rng.chance(0.5)) {
      // A deep-space waystation on a wide orbit around the star. Fuel and repairs only.
      const sa = outer * rng.range(1.08, 1.18);
      bodies.push(
        makeBody({
          id: 'waystation',
          name: `Waystation ${makeDesignation(rng)}`,
          kind: KIND.STATION,
          parent: 0,
          orbit: new Orbit({ a: sa, e: 0.02, mu: muStar, phase: rng.range(0, TAU) }),
          mu: 0.15 * 40 * 40,
          radius: 40,
          landable: true,
          color: '#b8c7d6',
          depot: makeDepot(rng, true),
        }),
      );
      outer = Math.max(outer, sa);
    }
  }

  // ---- Derelicts (retrieval targets, no gravity of their own) -------------
  if (!first) {
    const count = rng.int(0, 2);
    for (let i = 0; i < count; i++) {
      bodies.push(
        makeBody({
          id: `derelict${i}`,
          name: `Derelict ${makeDesignation(rng)}`,
          kind: KIND.DERELICT,
          parent: 0,
          orbit: new Orbit({
            a: rng.range(a1 * 0.9, outer * 1.02),
            e: rng.range(0, 0.05),
            mu: muStar,
            phase: rng.range(0, TAU),
            dir: rng.chance(0.5) ? 1 : -1,
          }),
          mu: 0,
          radius: 0.05,
          color: '#e9e2c6',
        }),
      );
    }
  }

  // ---- Gates --------------------------------------------------------------
  const gateRadius = outer * UNIVERSE.GATE_RADIUS_MULT + UNIVERSE.GATE_RADIUS_PAD;
  const gates = [{ kind: 'out', angle: rng.range(0, TAU), radius: gateRadius, toIndex: index + 1 }];
  if (!first) gates.push({ kind: 'in', angle: rng.range(0, TAU), radius: gateRadius, toIndex: index - 1 });

  // ---- Debris belts (in the gaps between planets) ------------------------
  const belts = [];
  if (!first) {
    for (let i = 0; i + 1 < planetIdx.length; i++) {
      const inner = bodies[planetIdx[i]].orbit.a;
      const outerA = bodies[planetIdx[i + 1]].orbit.a;
      if (outerA / inner >= 1.3 && rng.chance(0.3 + 0.4 * danger)) {
        belts.push({ r0: inner * 1.08, r1: outerA * 0.92, rate: 0.6 + 0.6 * danger });
      }
    }
  }

  computeSpheres(bodies);
  return new StarSystem({ index, name: starName, bodies, gates, belts, danger });
}

/** Shop and fuel price data for a landable body. */
function makeDepot(rng, deepSpace = false) {
  const spread = 1 + rng.range(-ECONOMY.PRICE_SPREAD, ECONOMY.PRICE_SPREAD);
  return {
    fuelPrice: Math.round(ECONOMY.FUEL_PRICE * spread * 10) / 10,
    repairPrice: Math.round(ECONOMY.REPAIR_PRICE * spread),
    shipyard: !deepSpace && rng.chance(0.55),
  };
}

/**
 * A moon's sphere of influence is its Hill radius, a (m / 3M)^(1/3), set to MOON_HILL_K moon
 * radii. The moon's mass follows from that, so its surface and low orbits lie well inside its
 * own sphere, where the moon's pull is exact. Moons orbit 1.6 to 1.85 planet radii out, inside
 * the planet's sphere and clear of its surface.
 */
const MOON_HILL_K = 2.4;

function addMoons(bodies, rng, planetIndex, count, first) {
  const planet = bodies[planetIndex];
  for (let m = 0; m < count; m++) {
    const R = rng.range(28, 44);
    const aM = planet.radius * rng.range(1.6, 1.85);
    const mu = 3 * planet.mu * Math.pow((MOON_HILL_K * R) / aM, 3);
    bodies.push(
      makeBody({
        id: `${planet.id}-moon${m}`,
        name: first && planetIndex === 1 ? 'Tess' : makeName(rng),
        kind: KIND.MOON,
        parent: planetIndex,
        orbit: new Orbit({
          a: aM,
          e: rng.range(0, 0.03),
          mu: planet.mu,
          phase: rng.range(0, TAU),
          dir: rng.chance(0.15) ? -1 : 1,
        }),
        mu,
        radius: R,
        landable: true,
        color: '#b9b2a4',
        depot: makeDepot(rng, true),
      }),
    );
  }
}

/** A station on a tight orbit around a planet. */
function stationAround(bodies, rng, planetIndex, orbitRadii, name, id, starter) {
  const planet = bodies[planetIndex];
  // Stations sit inside the planet's sphere too (orbit radius below PLANET_SOI radii).
  return makeBody({
    id,
    name,
    kind: KIND.STATION,
    parent: planetIndex,
    orbit: new Orbit({
      a: planet.radius * orbitRadii,
      e: 0.01,
      mu: planet.mu,
      phase: starter ? 0 : rng.range(0, TAU),
    }),
    mu: 0.15 * 40 * 40,
    radius: 40,
    landable: true,
    color: '#b8c7d6',
    depot: makeDepot(rng, false),
  });
}

/**
 * Sphere of influence radius of each orbiting body. Inside it, the body's own pull
 * dominates (see Integrator.gravity). Planets use PLANET_SOI radii around the star. Moons use
 * their Hill radius (never less than 1.2 radii). Stations use a fixed 60 km, which covers
 * docking approaches.
 */
function computeSpheres(bodies) {
  for (const b of bodies) {
    if (!b.orbit) continue;
    const parent = bodies[b.parent];
    if (b.kind === KIND.STATION) {
      b.soi = 60;
    } else if (parent.kind === KIND.STAR || parent.kind === KIND.BLACKHOLE) {
      b.soi = PLANET_SOI * b.radius;
    } else {
      const hill = b.orbit.a * Math.cbrt(b.mu / (3 * parent.mu));
      b.soi = Math.max(1.2 * b.radius, hill);
    }
  }
}
