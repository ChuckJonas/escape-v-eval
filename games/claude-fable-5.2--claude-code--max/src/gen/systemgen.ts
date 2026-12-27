/**
 * Star system generation.
 *
 * The home system is hand-tuned: gentle worlds, short hops, every kind of
 * place in small doses.  Every other system is procedural and gets harsher
 * with depth: heavier worlds, hotter and stranger stars, more hazards, fewer
 * ports, and more room between things.
 *
 * Placement respects the physics the rest of the game relies on: spheres of
 * influence never overlap, and a moon always sits (with its own sphere)
 * inside the tide-free core of its planet's sphere.
 */

import { TAU, clamp } from '../core/math';
import { Rng } from '../core/rng';
import {
  SOI_IN_FACTOR,
  SOI_OUT_FACTOR,
  type Atmosphere,
  type Body,
  type BodyClass,
  type DebrisZone,
  type RadiationBelt,
  type StarSystem,
  type Station,
} from '../sim/system';
import { SystemBuilder, type WorldSpec } from './builder';
import type { GalaxyNode } from './galaxy';
import { inventName, personName, roman, stationGreeting, stationName } from './names';

export type Archetype = 'yellow' | 'red' | 'white' | 'binary' | 'blue' | 'neutron' | 'hole';

export function generateSystem(node: GalaxyNode, getNode: (id: string) => GalaxyNode): StarSystem {
  const rng = new Rng(node.seed);
  const b = new SystemBuilder(node.id, node.name, node.seed, node.depth);
  if (node.depth === 0) buildHome(b, rng);
  else buildProcedural(b, rng, node.depth);

  if (node.parent) b.routes.push({ to: node.parent, bearing: node.bearing + Math.PI, back: true });
  for (const child of node.children) b.routes.push({ to: child, bearing: getNode(child).bearing, back: false });
  return b.finish();
}

// ---------------------------------------------------------------------------
// Home

function buildHome(b: SystemBuilder, rng: Rng): void {
  b.star({ name: 'Hearth', cls: 'yellow', gm: 6e7, radius: 400, heatRadius: 1900 });

  b.planet({ name: 'Cinder', cls: 'lava', radius: 62, gravity: 17, a: 1600, phase: rng.next() });

  const tessa = b.planet({
    name: 'Tessa',
    cls: 'ocean',
    radius: 120,
    gravity: 13,
    a: 4600,
    // The run begins with the star high over the port: daylight for the first
    // flights.  It also means that "straight up" from the port points along
    // Tessa's own motion or away from the star, not against the motion, from
    // about 40 s to 170 s into the run: a first job flown with far too long a
    // burn then ends on a wide orbit, not in the star.
    phase: 0.58 + rng.range(-0.04, 0.04),
    // Enough air for the drogue chute: a ship that falls all the way comes down
    // at 10 to 12 m/s.  The home world forgives a missed braking burn.
    atmosphere: { height: 50, rho0: 0.016, scaleH: 14, scoopable: false, color: '#7fc4ff' },
    station: {
      name: 'Meridian Port',
      // On top of the planet as the screen shows it: the first lift-off goes straight up.
      angle: Math.PI / 2,
      fuel: true,
      repair: true,
      shipyard: true,
      tier: 0,
      priceMul: 1,
      keeper: 'Rosa Quill',
      greeting: 'Line Control, Meridian. Mind the gulls on final.',
    },
  });
  b.moon(tessa, {
    name: 'Pip',
    cls: 'rock',
    radius: 30,
    gravity: 4,
    a: 290,
    phase: rng.next(),
    station: {
      name: 'Pip Depot',
      angle: rng.range(0, TAU),
      fuel: true,
      repair: false,
      shipyard: false,
      tier: 0,
      priceMul: 1.1,
      keeper: 'Odo Marsh',
      greeting: 'Pip Depot. Population: me. Fuel is by the door.',
    },
  });

  // Brask is the heavy world: small, dense, and with more gravity at the ground
  // (31.7 m/s² where the ship stands) than the stock engine's 30 can lift.  Its
  // thick air lets a ship down gently under the chute; it takes a stronger
  // engine or a booster to leave.  The yard is on the outer moon, where ships
  // can come and go.
  const brask = b.planet({
    name: 'Brask',
    cls: 'desert',
    radius: 128,
    gravity: 33,
    a: 7000,
    e: 0.04,
    argPeri: rng.range(0, TAU),
    phase: rng.next(),
    atmosphere: { height: 70, rho0: 0.06, scaleH: 16, scoopable: false, color: '#e0b27a' },
  });
  b.moon(brask, { name: 'Thimble', cls: 'ice', radius: 22, gravity: 3, a: 360, phase: rng.next() });
  b.moon(brask, {
    name: 'Sable',
    cls: 'rock',
    radius: 34,
    gravity: 5,
    a: 620,
    phase: rng.next(),
    station: {
      name: 'Sable Yard',
      angle: rng.range(0, TAU),
      fuel: true,
      repair: true,
      shipyard: true,
      tier: 1,
      priceMul: 1.05,
      keeper: 'Greta Ferro',
      greeting: 'Sable Yard. We build up here because nothing heavy ever leaves Brask.',
    },
  });

  b.belts.push({ inner: 8600, outer: 9000, density: 0.1, dir: 1 });

  const goliath = b.planet({
    name: 'Goliath',
    cls: 'gas',
    radius: 270,
    gravity: 22,
    a: 12400,
    phase: rng.next(),
    atmosphere: { height: 80, rho0: 0.006, scaleH: 20, scoopable: true, color: '#e6c79a' },
    ring: { inner: 390, outer: 500, density: 0.45, dir: 1 },
    radBelt: { inner: 540, outer: 800, strength: 2.4 },
  });
  b.moon(goliath, { name: 'Ember', cls: 'lava', radius: 40, gravity: 6, a: 700, phase: rng.next() });
  b.moon(goliath, {
    name: 'Halcyon',
    cls: 'ice',
    radius: 58,
    gravity: 9,
    a: 1200,
    phase: rng.next(),
    station: {
      name: 'Halcyon Works',
      angle: rng.range(0, TAU),
      fuel: true,
      repair: true,
      shipyard: true,
      tier: 1,
      priceMul: 0.9,
      keeper: 'Sven Nakata',
      greeting: 'Halcyon Works. We mine the fuel ourselves, so it is cheap. The coffee is not.',
    },
  });
  b.moon(goliath, { name: 'Wick', cls: 'rock', radius: 34, gravity: 4.5, a: 1850, phase: rng.next(), dir: -1 });

  b.comet({
    name: 'Wanderer',
    cls: 'comet',
    radius: 14,
    gravity: 1.4,
    a: 6400,
    e: 0.72,
    argPeri: rng.range(0, TAU),
    phase: rng.range(0.25, 0.75),
  });

  b.traits.push('home', 'gas giant', 'comet');
  b.foldRadius = 14600;
}

// ---------------------------------------------------------------------------
// Procedural systems

interface StarPlan {
  cls: BodyClass;
  gm: [number, number];
  radius: [number, number];
  heat: [number, number];
}

const STAR_PLANS: Record<Exclude<Archetype, 'binary'>, StarPlan> = {
  yellow: { cls: 'yellow', gm: [5.5e7, 9e7], radius: [360, 470], heat: [1800, 2400] },
  red: { cls: 'red', gm: [2.2e7, 3.4e7], radius: [220, 290], heat: [850, 1150] },
  white: { cls: 'white', gm: [5e7, 8e7], radius: [90, 120], heat: [950, 1300] },
  blue: { cls: 'blue', gm: [1.6e8, 2.5e8], radius: [700, 900], heat: [4600, 6200] },
  neutron: { cls: 'neutron', gm: [9e7, 1.4e8], radius: [42, 50], heat: [450, 600] },
  hole: { cls: 'hole', gm: [2.4e8, 3.8e8], radius: [64, 84], heat: [1300, 1800] },
};

function pickArchetype(rng: Rng, depth: number): Archetype {
  const options: Array<[Archetype, number]> = [
    ['yellow', 5],
    ['red', 4],
    ['white', depth >= 2 ? 2.5 : 0],
    ['binary', depth >= 2 ? 3.2 : 0],
    ['blue', depth >= 3 ? 2.6 : 0],
    ['neutron', depth >= 4 ? 2.2 : 0],
    ['hole', depth >= 5 ? 1.8 : 0],
  ];
  return rng.weighted(options, (o) => o[1])[0];
}

function buildProcedural(b: SystemBuilder, rng: Rng, depth: number): void {
  const archetype = pickArchetype(rng, depth);
  // Deeper systems are heavier and more spread out.
  const massScale = 1 + 0.07 * Math.min(depth, 12);
  const spread = 1 + 0.06 * Math.min(depth, 10);

  let innerEdge: number;
  let totalGm: number;
  let heatAt: (r: number) => number;

  if (archetype === 'binary') {
    const planA = STAR_PLANS[rng.pick(['yellow', 'yellow', 'white', 'blue'] as const)];
    const planB = STAR_PLANS[rng.pick(['red', 'red', 'yellow', 'white'] as const)];
    const a = starSpec(rng, planA, inventName(rng) + ' A', massScale * 0.8);
    const c = starSpec(rng, planB, a.name.replace(/ A$/, ' B'), massScale * 0.8);
    const separation = (a.radius + c.radius) * rng.range(1.6, 2.4) + 500;
    b.binary(a, c, separation, rng.range(0, 0.18), rng.next());
    totalGm = a.gm + c.gm;
    innerEdge = separation * rng.range(2.6, 3.1);
    heatAt = (r) => (a.heatRadius * a.heatRadius + c.heatRadius * c.heatRadius) / (r * r);
    b.traits.push('binary star');
  } else {
    const spec = starSpec(rng, STAR_PLANS[archetype], b.name, massScale);
    const star = b.star(spec);
    totalGm = spec.gm;
    heatAt = (r) => (spec.heatRadius * spec.heatRadius) / (r * r);
    innerEdge = Math.max(spec.radius * 3.2, spec.heatRadius * rng.range(0.7, 0.95));
    if (archetype === 'red') {
      b.flare = {
        period: rng.range(55, 95),
        duration: rng.range(8, 12),
        phase: rng.range(0, 60),
        power: rng.range(3.5, 5.5),
      };
      b.traits.push('flare star');
      innerEdge = Math.max(innerEdge, 1150);
    } else if (archetype === 'white') {
      b.traits.push('white dwarf');
      innerEdge = Math.max(innerEdge, 1300);
      b.belts.push({ inner: 420, outer: 820, density: 0.5, dir: 1 });
    } else if (archetype === 'blue') {
      b.traits.push('blue giant');
    } else if (archetype === 'neutron') {
      star.radBelt = { inner: spec.radius, outer: rng.range(2300, 3100), strength: rng.range(3, 4.5) };
      b.traits.push('pulsar', 'radiation');
      innerEdge = Math.max(innerEdge, 1500);
    } else if (archetype === 'hole') {
      b.belts.push({ inner: 260, outer: 900, density: 1.1, dir: 1 });
      b.traits.push('black hole');
      innerEdge = Math.max(innerEdge, 2400);
    }
  }

  // --- planets
  const maxPlanets = rng.int(3, 6);
  const maxExtent = (9500 + 1000 * Math.min(depth, 8)) * spread * (archetype === 'blue' ? 1.3 : 1);
  let a = innerEdge * rng.range(1.0, 1.25);
  let prevOuter = innerEdge * 0.6;
  let giants = 0;
  const used = new Set<string>([b.name]);
  const uniqueName = (): string => {
    for (let k = 0; k < 20; k++) {
      const n = inventName(rng);
      if (!used.has(n)) {
        used.add(n);
        return n;
      }
    }
    return inventName(rng) + ' ' + roman(used.size);
  };

  for (let k = 0; k < maxPlanets; k++) {
    const flux = heatAt(a);
    const wantGiant = flux < 0.2 && (giants === 0 ? rng.chance(0.6) : rng.chance(0.22));
    const cls = wantGiant ? 'gas' : pickWorldClass(rng, flux);
    const spec = worldSpec(rng, cls, depth, uniqueName());
    spec.e = cls === 'gas' ? rng.range(0, 0.04) : rng.range(0, 0.1);
    spec.argPeri = rng.range(0, TAU);
    spec.phase = rng.next();
    // Push the orbit out until this sphere clears the previous one.
    // ... and until its tide-free core leaves room for a parking orbit.
    const gm = spec.gravity * spec.radius * spec.radius;
    const hillPerA = Math.cbrt(gm / (3 * totalGm));
    const orbitRoom = spec.radius + (spec.atmosphere ? spec.atmosphere.height : 0) + 30;
    for (let guard = 0; guard < 80; guard++) {
      const peri = a * (1 - spec.e);
      if (peri * (1 - hillPerA * SOI_OUT_FACTOR) > prevOuter + 150 && peri * hillPerA * SOI_IN_FACTOR > orbitRoom) break;
      a *= 1.05;
    }
    if (a * (1 + spec.e) > maxExtent && k >= 2) break;
    spec.a = a;
    const planet = b.planet(spec);
    if (cls === 'gas') {
      giants++;
      dressGiant(rng, planet, depth);
    }
    addMoons(b, rng, planet, depth, uniqueName);
    prevOuter = a * (1 + spec.e) + planet.soiOut;
    a *= rng.range(1.45, 1.8) * (archetype === 'blue' ? 1.08 : 1);
  }

  // --- belt between two planets, sometimes
  const worlds = b.bodies.filter((x) => x.kind === 'planet');
  if (worlds.length >= 2 && rng.chance(0.3 + 0.04 * Math.min(depth, 8))) {
    const i = rng.int(0, worlds.length - 2);
    const inner = worlds[i]!;
    const outer = worlds[i + 1]!;
    const lo = inner.orbit!.a * (1 + inner.orbit!.e) + inner.soiOut + 120;
    const hi = outer.orbit!.a * (1 - outer.orbit!.e) - outer.soiOut - 120;
    if (hi - lo > 500) {
      const mid = (lo + hi) / 2;
      const half = Math.min((hi - lo) / 2, rng.range(250, 480));
      b.belts.push({ inner: mid - half, outer: mid + half, density: rng.range(0.08, 0.2) + 0.015 * depth, dir: 1 });
      b.traits.push('asteroid belt');
    }
  }

  // --- a comet on a long ellipse
  if (rng.chance(0.45) && worlds.length >= 2) {
    const far = worlds[worlds.length - 1]!.orbit!.a;
    const peri = innerEdge * rng.range(0.9, 1.3);
    const apo = far * rng.range(0.85, 1.1);
    b.comet({
      name: uniqueName(),
      cls: 'comet',
      radius: rng.range(11, 17),
      gravity: rng.range(1, 1.8),
      a: (peri + apo) / 2,
      e: (apo - peri) / (apo + peri),
      argPeri: rng.range(0, TAU),
      phase: rng.range(0.2, 0.8),
    });
    b.traits.push('comet');
  }

  placeStations(b, rng, depth);

  if (b.bodies.some((x) => x.radBelt && x.kind !== 'star')) b.traits.push('radiation');
  if (b.bodies.some((x) => x.cls === 'gas')) b.traits.push('gas giant');
  const far = Math.max(...worlds.map((w) => w.orbit!.a * (1 + w.orbit!.e)));
  b.foldRadius = Math.round(far * 1.18);
}

function starSpec(rng: Rng, plan: StarPlan, name: string, massScale: number) {
  return {
    name,
    cls: plan.cls,
    gm: rng.range(plan.gm[0], plan.gm[1]) * massScale,
    radius: rng.range(plan.radius[0], plan.radius[1]),
    heatRadius: rng.range(plan.heat[0], plan.heat[1]),
  };
}

function pickWorldClass(rng: Rng, flux: number): BodyClass {
  if (flux > 0.75) return rng.chance(0.7) ? 'lava' : 'rock';
  if (flux > 0.14) return rng.weighted(['rock', 'desert', 'ocean'] as const, (c) => (c === 'rock' ? 3 : c === 'desert' ? 3 : 2.5));
  return rng.weighted(['ice', 'rock', 'desert'] as const, (c) => (c === 'ice' ? 5 : 2));
}

/** Size, gravity and air of a world of a given class. Gravity grows with depth. */
function worldSpec(rng: Rng, cls: BodyClass, depth: number, name: string): WorldSpec {
  const heavy = 1 + 0.085 * Math.min(depth, 12);
  const spec: WorldSpec = { name, cls, radius: 100, gravity: 12, a: 0 };
  switch (cls) {
    case 'gas':
      spec.radius = rng.range(250, 400);
      spec.gravity = rng.range(24, 36) * Math.min(heavy, 1.5);
      spec.landable = false;
      spec.atmosphere = {
        height: rng.range(80, 110),
        rho0: rng.range(0.005, 0.008),
        scaleH: rng.range(20, 26),
        scoopable: true,
        color: '#e6c79a',
      };
      break;
    case 'ocean':
      spec.radius = rng.range(105, 165);
      spec.gravity = rng.range(12, 22) * heavy;
      spec.atmosphere = air(rng, 0.02, 0.07, '#7fc4ff');
      break;
    case 'desert':
      spec.radius = rng.range(95, 160);
      spec.gravity = rng.range(11, 24) * heavy;
      if (rng.chance(0.65)) spec.atmosphere = air(rng, 0.012, 0.06, '#e0b27a');
      break;
    case 'lava':
      spec.radius = rng.range(60, 105);
      spec.gravity = rng.range(13, 24) * heavy;
      if (rng.chance(0.25)) spec.atmosphere = air(rng, 0.02, 0.05, '#ff9a6a');
      break;
    case 'ice':
      spec.radius = rng.range(60, 125);
      spec.gravity = rng.range(6, 15) * heavy;
      if (rng.chance(0.2)) spec.atmosphere = air(rng, 0.008, 0.02, '#bfe9f5');
      break;
    default:
      spec.radius = rng.range(60, 130);
      spec.gravity = rng.range(8, 20) * heavy;
      break;
  }
  return spec;
}

function air(rng: Rng, lo: number, hi: number, color: string): Atmosphere {
  const scaleH = rng.range(11, 18);
  return { height: scaleH * rng.range(3.6, 4.6), rho0: rng.range(lo, hi), scaleH, scoopable: false, color };
}

/** Rings and radiation belts of a gas giant. */
function dressGiant(rng: Rng, planet: Body, depth: number): void {
  const top = planet.radius + planet.atmosphere!.height;
  let edge = top + rng.range(30, 60);
  if (rng.chance(0.55)) {
    const width = rng.range(90, 170);
    const ring: DebrisZone = { inner: edge, outer: edge + width, density: rng.range(0.3, 0.6), dir: 1 };
    planet.ring = ring;
    edge = ring.outer + rng.range(25, 50);
  }
  if (rng.chance(0.35 + 0.05 * Math.min(depth, 8))) {
    const width = rng.range(200, 330);
    const belt: RadiationBelt = { inner: edge, outer: edge + width, strength: rng.range(2, 3.2) + 0.15 * depth };
    planet.radBelt = belt;
  }
}

function addMoons(b: SystemBuilder, rng: Rng, planet: Body, depth: number, uniqueName: () => string): void {
  const giant = planet.cls === 'gas';
  const want = giant ? rng.int(2, 4) : rng.weighted([0, 1, 2], (n) => [3, 4, 2][n]!);
  if (want === 0) return;
  const ringOuter = planet.ring ? planet.ring.outer : 0;
  const air = planet.atmosphere ? planet.atmosphere.height : 0;
  // A moon's sphere must clear the planet, its air and its ring ...
  let floor = Math.max(planet.radius * 1.75, planet.radius + air + 55, ringOuter + 25);
  // ... and stay inside the tide-free core of the planet's sphere.
  const ceiling = planet.soiIn * 0.97;
  const heavy = 1 + 0.06 * Math.min(depth, 12);
  for (let k = 0; k < want; k++) {
    const cls: BodyClass = giant
      ? rng.weighted(['ice', 'rock', 'lava', 'desert'] as const, (c) => (c === 'ice' ? 4 : c === 'rock' ? 3 : 1.2))
      : rng.weighted(['rock', 'ice'] as const, (c) => (c === 'rock' ? 3 : 1.5));
    const radius = giant ? rng.range(26, 62) : rng.range(20, 40);
    const gravity = (giant ? rng.range(3.5, 10) : rng.range(2.6, 6)) * heavy;
    const gm = gravity * radius * radius;
    const hillPerA = Math.cbrt(gm / (3 * planet.gm));
    const outPerA = hillPerA * SOI_OUT_FACTOR;
    const inPerA = hillPerA * SOI_IN_FACTOR;
    // Lowest orbit whose sphere clears the floor, and that leaves room to orbit the moon itself.
    let a = Math.max(floor / (1 - outPerA), (radius + 9) / inPerA) * rng.range(1.02, 1.25);
    if (a * (1 + outPerA) > ceiling) {
      a = Math.max(floor / (1 - outPerA), (radius + 9) / inPerA);
      if (a * (1 + outPerA) > ceiling) break;
    }
    const moon = b.moon(planet, {
      name: uniqueName(),
      cls,
      radius,
      gravity,
      a,
      phase: rng.next(),
      dir: rng.chance(0.12) ? -1 : 1,
      atmosphere: giant && cls !== 'lava' && rng.chance(0.12) ? air2(rng) : undefined,
    });
    floor = a + moon.soiOut + rng.range(20, 60);
  }
}

function air2(rng: Rng): Atmosphere {
  const scaleH = rng.range(7, 10);
  return { height: scaleH * 3.4, rho0: rng.range(0.006, 0.012), scaleH, scoopable: false, color: '#f0c27a' };
}

/** Surface gravity (m/s²) the stock engine lifts off from with a comfortable margin. */
const STOCK_PORT_GRAVITY = 17;

/** Put ports on some of the landable worlds. Every system has at least one with fuel. */
function placeStations(b: SystemBuilder, rng: Rng, depth: number): void {
  const count = depth <= 1 ? 3 : depth <= 3 ? rng.int(2, 3) : depth <= 6 ? rng.int(1, 2) : rng.chance(0.35) ? 2 : 1;
  // Prefer worlds an ordinary ship can leave again; deeper in, more ports sit on heavy ground.
  const gravityCap = STOCK_PORT_GRAVITY + 2 * depth;
  const candidates = b.bodies.filter((x) => x.landable && x.kind !== 'minor');
  if (candidates.length === 0) return;
  const gravity = (x: Body): number => x.gm / (x.radius * x.radius);
  const score = (x: Body): number => {
    let s = gravity(x) <= gravityCap ? 3 : 0.4;
    if (x.kind === 'moon') s *= 1.2;
    if (x.cls === 'lava') s *= 0.35;
    return s;
  };
  const chosen: Body[] = [];
  const pool = [...candidates];
  // The first port is one the stock engine can reach and leave, if the system has such a world:
  // a pilot who arrives with nothing but fuel fumes is not stranded by the generator.
  const light = pool.filter((x) => gravity(x) <= STOCK_PORT_GRAVITY);
  if (light.length > 0) {
    const pick = rng.weighted(light, score);
    pool.splice(pool.indexOf(pick), 1);
    chosen.push(pick);
  }
  while (chosen.length < count && pool.length > 0) {
    const pick = rng.weighted(pool, score);
    pool.splice(pool.indexOf(pick), 1);
    chosen.push(pick);
  }
  const yardChance = depth <= 3 ? 1 : depth <= 7 ? 0.8 : 0.65;
  const hasYard = rng.chance(yardChance);
  chosen.forEach((body, k) => {
    const shipyard = hasYard && (k === 0 || rng.chance(0.25));
    const station: Station = {
      name: stationName(rng, shipyard),
      angle: rng.range(0, TAU),
      fuel: true,
      repair: shipyard || rng.chance(0.6),
      shipyard,
      tier: clamp(Math.round(depth * 0.75 + rng.range(-0.4, 0.9)), 0, 6),
      priceMul: 1 + 0.09 * depth + rng.range(0, 0.25) + (shipyard ? 0 : 0.12),
      keeper: personName(rng),
      greeting: stationGreeting(rng),
    };
    body.station = station;
  });
  if (!hasYard) b.traits.push('no shipyard');
}
