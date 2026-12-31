import { clamp, TAU } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import type { Body, Terrain } from '../sim/body.ts';
import { makeOrbit } from '../sim/orbit.ts';
import { StarSystem, type Archetype, type Beams, type Flare, type RockBelt, type Sling } from '../sim/system.ts';
import type { StarSite, Universe } from '../sim/universe.ts';
import { NamePool, starName } from './names.ts';
import { makeBody, makeWorld } from './worlds.ts';

type WorldTerrain = Exclude<Terrain, 'none'>;

/** Which kinds of star systems appear at each danger tier, with their weights. */
const ARCHETYPES_BY_TIER: ReadonlyArray<ReadonlyArray<readonly [Archetype, number]>> = [
  [['home', 1]],
  [['calm', 2], ['belt', 3], ['archipelago', 2], ['nomads', 2]],
  [['belt', 2], ['archipelago', 2], ['nomads', 1], ['binary', 3], ['flare', 3]],
  [['binary', 2], ['flare', 2], ['redgiant', 3], ['ironworks', 2], ['pulsar', 2]],
  [['redgiant', 1], ['ironworks', 2], ['pulsar', 3], ['blackhole', 4], ['flare', 1]],
  [['binary', 1], ['flare', 2], ['redgiant', 1], ['ironworks', 2], ['pulsar', 3], ['blackhole', 3], ['belt', 1]],
];

/** Moons of a giant keep at least this distance between their orbits. */
const MOON_SPACING = 150;

/** World angle of the start place on the home world: straight up on the screen. */
export const HOME_PAD_ANGLE = -Math.PI / 2;

/** Slings connect systems of this tier and higher. */
const SLING_MIN_TIER = 2;
/** Distance of the slings from the star, in system radii. */
const SLING_PLACE = 1.02;

/** Something that needs its own band around the star: a planet with its moons, or a belt. */
interface Band {
  planet: Body | null;
  /** Place on the orbit at the start of the run, as world angle. Random when not given. */
  startAngle?: number;
  /** For planets: upper limit of the influence radius. For belts: the width of the belt. */
  size: number;
  /** Called once the band has its place. */
  settle: (inner: number, outer: number) => void;
}

/** Collects the bodies of one system and keeps their orbits apart. */
class SystemBuilder {
  readonly bodies: Body[] = [];
  readonly rng: Rng;
  readonly names: NamePool;
  readonly site: StarSite;
  /** Outer systems are larger. Star masses grow with them, so that planets keep their pace. */
  readonly scale: number;
  mu = 0;
  /** Planets start beyond this distance. */
  innerEdge = 0;
  private readonly bands: Band[] = [];

  constructor(site: StarSite, rng: Rng) {
    this.site = site;
    this.rng = rng;
    this.names = new NamePool(rng);
    this.scale = site.room / 6650;
  }

  addStar(options: {
    kind: 'star' | 'blackhole' | 'pulsar'; name: string; radius: number; mu: number;
    heatRadius: number; heatDamage: number; base: string; light: string;
  }): Body {
    const body = this.register(makeBody({
      name: options.name, kind: options.kind, terrain: 'none', radius: options.radius, gravity: 1,
      landable: false, spin: 0.02,
      look: { seed: this.rng.int(1, 1e9), base: options.base, dark: options.base, light: options.light },
    }), null);
    body.mu = options.mu * this.scale * this.scale;
    body.star = { heatRadius: options.heatRadius, heatDamage: options.heatDamage };
    this.mu += body.mu;
    this.innerEdge = Math.max(this.innerEdge, options.heatRadius);
    return body;
  }

  /** Queues a planet for the next orbit outward. `populate` adds its moons once it has a place. */
  planPlanet(
    planet: Body, influenceLimit: number, populate: (planet: Body) => void = () => {}, startAngle?: number,
  ): void {
    this.bands.push({
      planet, startAngle,
      size: influenceLimit * Math.sqrt(this.scale),
      settle: () => {
        this.register(planet, null);
        populate(planet);
      },
    });
  }

  planBelt(width: number, settle: (inner: number, outer: number) => void): void {
    this.bands.push({ planet: null, size: width, settle });
  }

  /** Spreads the queued bands evenly over the room that the system has. */
  settlePlanets(): void {
    const room = this.site.room * 0.98;
    while (this.bands.length > 1 && this.layOut(0, false) > room) this.bands.pop();
    let low = 0;
    let high = 900;
    for (let i = 0; i < 24; i++) {
      const gap = (low + high) / 2;
      if (this.layOut(gap, false) < room) low = gap;
      else high = gap;
    }
    this.layOut(low, true);
  }

  /**
   * Places a moon at a distance from the planet's centre.
   * @param room upper limit of its influence, to keep it apart from its neighbours
   */
  addMoon(
    body: Body, planet: Body, distance: number, direction: 1 | -1 = 1, room = Infinity,
    startAngle = this.rng.range(0, TAU),
  ): Body {
    this.register(body, planet);
    if (body.terrain === 'metal') {
      // Small craft get a wide zone of their own, so that ships can close in on them calmly.
      const free = distance - planet.radius - (planet.atmosphere?.height ?? 0);
      body.influence = Math.min(body.radius + 75, free * 0.72, room);
    } else {
      body.influence = Math.min(
        Math.max(hillRadius(body, distance, planet.mu, body.radius * 3.4), body.radius * 2.1), room,
      );
    }
    body.orbit = makeOrbit(planet.mu, distance, 0, 0, startAngle, direction);
    return body;
  }

  register(body: Body, parent: Body | null): Body {
    body.index = this.bodies.length;
    body.systemId = this.site.id;
    body.id = `${this.site.id}/${body.index}`;
    body.parent = parent;
    parent?.children.push(body);
    this.bodies.push(body);
    return body;
  }

  /** Walks outward band by band. Returns the outer edge of the last one. */
  private layOut(gap: number, commit: boolean): number {
    let edge = this.innerEdge;
    for (const band of this.bands) {
      const start = edge + 40 + gap;
      const planet = band.planet;
      if (!planet) {
        edge = start + band.size;
        if (commit) band.settle(start, edge);
        continue;
      }
      // Close to the star a planet's influence is small. Move out until it has enough.
      const enough = planet.radius * 2.05 + (planet.atmosphere?.height ?? 0);
      const closest = enough / hillRadius(planet, 1, this.mu, Infinity);
      let influence = enough;
      let a = Math.max(start + influence, closest);
      for (let i = 0; i < 40; i++) {
        influence = hillRadius(planet, a, this.mu, band.size);
        a = Math.max(start + influence, closest);
      }
      edge = a + influence;
      if (commit) {
        planet.influence = influence;
        planet.orbit = makeOrbit(this.mu, a, 0, 0, band.startAngle ?? this.rng.range(0, TAU));
        band.settle(start, edge);
      }
    }
    return edge;
  }
}

/**
 * The distance at which a body's pull hands over to its parent's, somewhat
 * larger than the Hill sphere, and never larger than the limit.
 */
function hillRadius(body: Body, distance: number, parentMu: number, limit: number): number {
  return Math.min(limit, 1.2 * distance * Math.cbrt(body.mu / (3 * parentMu)));
}

/**
 * Deals the types of a tier like cards, not like dice, so that the stars around
 * a star are not all of one kind.
 */
function pickArchetype(universe: Universe, site: StarSite): Archetype {
  const tier = Math.min(site.tier, ARCHETYPES_BY_TIER.length - 1);
  const cards = ARCHETYPES_BY_TIER[tier]!.flatMap(([type, weight]) => Array<Archetype>(weight).fill(type));
  const deck = new Rng(universe.seed, 'deck', tier).shuffle(cards);
  const place = site.cellX * 2 + site.cellY * 5;
  return deck[((place % deck.length) + deck.length) % deck.length]!;
}

export function generateSystem(universe: Universe, site: StarSite): StarSystem {
  const rng = new Rng(site.seed, 'system');
  const archetype = pickArchetype(universe, site);
  const name = starName(rng);
  const builder = new SystemBuilder(site, rng);
  const belts: RockBelt[] = [];
  let flare: Flare | null = null;
  let beams: Beams | null = null;

  const sun = (mu = 1.32e7) => builder.addStar({
    kind: 'star', name, radius: 360, mu, heatRadius: 820, heatDamage: 16, base: '#ffd27a', light: '#fff3cf',
  });
  const belt = (width: number, density: number) => builder.planBelt(width, (inner, outer) => {
    belts.push({
      id: `${site.id}#${belts.length}`,
      name: `${name} belt`,
      inner, outer, density,
      angularSpeed: -Math.sqrt(builder.mu / ((inner + outer) / 2) ** 3),
      seed: rng.int(1, 2 ** 31 - 1),
    });
  });

  switch (archetype) {
    case 'home':
      sun();
      addWorld(builder, 'rock', 0);
      addHomeWorld(builder);
      addWorld(builder, 'desert', 0, { satellite: true });
      addGiant(builder, 3);
      break;
    case 'calm':
      sun();
      addWorld(builder, 'rock', 0);
      addWorld(builder, 'ocean', 1);
      addWorld(builder, 'terra', 1, { satellite: true });
      addWorld(builder, 'ice', 1);
      break;
    case 'belt':
      sun();
      addWorld(builder, rng.pick(['terra', 'desert']), 1);
      belt(600, 0.17);
      addWorld(builder, 'desert', 1, { satellite: true });
      addGiant(builder, 2);
      break;
    case 'archipelago':
      sun();
      addWorld(builder, 'lava', 0);
      addWorld(builder, 'ocean', 1);
      addGiant(builder, 6, 1650);
      break;
    case 'nomads':
      sun();
      addComet(builder);
      addWorld(builder, 'desert', 1);
      addWorld(builder, 'terra', 2);
      addComet(builder);
      addWorld(builder, 'ice', 1);
      break;
    case 'binary':
      addBinary(builder, name);
      addWorld(builder, 'desert', 1);
      addWorld(builder, rng.pick(['toxic', 'ocean']), 1, { satellite: true });
      addWorld(builder, 'ice', 1);
      break;
    case 'flare':
      builder.addStar({
        kind: 'star', name, radius: 270, mu: 1.1e7, heatRadius: 640, heatDamage: 14, base: '#ff9a6a', light: '#ffe0c0',
      });
      flare = {
        period: rng.range(75, 95), phase: rng.range(0, 40), speed: 650, thickness: 1700,
        damagePerSecond: 7 + site.tier * 1.5,
      };
      addWorld(builder, 'lava', 0);
      addWorld(builder, 'desert', 1);
      addWorld(builder, 'terra', 1, { satellite: true });
      addGiant(builder, 2);
      break;
    case 'redgiant':
      builder.addStar({
        kind: 'star', name, radius: 880, mu: 2.1e7, heatRadius: 1750, heatDamage: 13, base: '#ff7d5a', light: '#ffc9a0',
      });
      addWorld(builder, 'lava', 1);
      addWorld(builder, 'desert', 1, { satellite: true });
      addGiant(builder, 4, 1300);
      break;
    case 'ironworks':
      sun(1.6e7);
      addWorld(builder, 'iron', 0);
      addWorld(builder, 'desert', 1, { satellite: true });
      belt(450, 0.22);
      addWorld(builder, 'iron', 1);
      addWorld(builder, 'ice', 1);
      break;
    case 'pulsar':
      builder.addStar({
        kind: 'pulsar', name, radius: 60, mu: 1.7e7, heatRadius: 420, heatDamage: 20, base: '#bfe3ff', light: '#ffffff',
      });
      beams = {
        halfWidth: 0.09, angularSpeed: TAU / rng.range(22, 30), phase: rng.range(0, TAU),
        damagePerSecond: 8 + site.tier,
      };
      addWorld(builder, 'iron', 0);
      addWorld(builder, 'ice', 1, { satellite: true });
      addWorld(builder, 'crystal', 1);
      addGiant(builder, 2);
      break;
    case 'blackhole':
      builder.addStar({
        kind: 'blackhole', name, radius: 110, mu: 3.6e7, heatRadius: 620, heatDamage: 18, base: '#05060a', light: '#ffcf8a',
      });
      addComet(builder);
      addWorld(builder, 'crystal', 0);
      addWorld(builder, 'iron', 1);
      addWorld(builder, 'ice', 1, { satellite: true });
      addWorld(builder, 'toxic', 1);
      break;
  }

  builder.settlePlanets();
  openPorts(builder, archetype);
  return new StarSystem({
    id: site.id, cellX: site.cellX, cellY: site.cellY, x: site.x, y: site.y,
    name, tier: site.tier, archetype, radius: site.room,
    bodies: builder.bodies, belts, flare, beams,
    slings: makeSlings(universe, site),
  });
}

function addWorld(
  b: SystemBuilder, terrain: WorldTerrain, maxMoons: number, options: { satellite?: boolean } = {},
): void {
  const { rng } = b;
  b.planPlanet(makeWorld(rng, b.names.world(), 'planet', terrain), 560, (planet) => {
    const top = planet.radius + (planet.atmosphere?.height ?? 0);
    // Moons share the space between the air and the edge of the planet's influence.
    const room = planet.influence * 0.76;
    let distance = Math.max(top + 60, planet.radius * 1.5);
    if (options.satellite && top + 150 < room) {
      distance = top + 135;
      b.addMoon(makeSatellite(b, `${planet.name} Station`), planet, distance, rng.chance(0.8) ? 1 : -1);
      distance += 60;
    }
    const moons = maxMoons > 0 && rng.chance(0.85) ? rng.int(1, maxMoons) : 0;
    for (let i = 0; i < moons; i++) {
      const radius = rng.range(32, 50);
      const at = Math.max(distance + radius * 2.1, room - radius * 1.2);
      if (at + radius > planet.influence * 0.86) break;
      const type = rng.pick<WorldTerrain>(['rock', 'rock', 'ice']);
      b.addMoon(makeWorld(rng, b.names.moon(), 'moon', type, { radius, gravity: rng.range(2.8, 4) }), planet, at);
      distance = at + radius * 3;
    }
  });
}

/**
 * The start of every run: a friendly world with one close, gentle moon. The
 * ship starts on top of it. The sun stands low in the sky, so that straight up
 * leads into open space, and the moon is about to pass overhead.
 */
function addHomeWorld(b: SystemBuilder): void {
  const { rng } = b;
  const planet = makeWorld(rng, b.names.world(), 'planet', 'terra', { radius: 160, gravity: 9.5 });
  planet.atmosphere = { height: 36, drag: 0.003, color: '#8fd0e0' };
  b.planPlanet(planet, 540, (home) => {
    b.addMoon(makeWorld(rng, b.names.moon(), 'moon', 'rock', { radius: 48, gravity: 3.2 }), home, 385, 1, Infinity, HOME_PAD_ANGLE + 0.9);
  }, rng.range(0.15, 0.5));
}

function addGiant(b: SystemBuilder, maxMoons: number, influenceLimit = 1120): void {
  const { rng } = b;
  b.planPlanet(makeWorld(rng, b.names.world(), 'giant', 'gas'), influenceLimit, (giant) => {
    if (rng.chance(0.6)) {
      giant.look.ring = { inner: giant.radius * 1.32, outer: giant.radius * 1.6, color: giant.look.light };
    }
    const top = giant.radius + giant.atmosphere!.height;
    let first = top + 150;
    if (b.site.tier > 0 && rng.chance(0.6)) {
      // There is a calm band below the belt, and the moons stay outside it. Everyone in between has to cross.
      giant.radiation = { inner: top + 75, outer: top + 150, damagePerSecond: 3 + b.site.tier };
      first += 85;
    }
    const last = giant.influence * 0.82;
    const moons = Math.min(maxMoons, 1 + Math.floor((last - first) / MOON_SPACING));
    const step = moons > 1 ? (last - first) / (moons - 1) : 0;
    const room = step > 0 ? step * 0.49 : Infinity;
    for (let i = 0; i < moons; i++) {
      const distance = first + step * i;
      if (i === 0 && moons > 2 && rng.chance(0.5)) {
        b.addMoon(makeDerelict(b), giant, distance, 1, room);
        continue;
      }
      const radius = clamp(rng.range(36, 60), 0, room / 2.1);
      const terrain = rng.pick<WorldTerrain>(['rock', 'ice', 'ice', b.site.tier > 0 ? 'lava' : 'rock']);
      b.addMoon(
        makeWorld(rng, b.names.moon(), 'moon', terrain, { radius, gravity: rng.range(3, 4.5) }),
        giant, distance, rng.chance(0.9) ? 1 : -1, room,
      );
    }
  });
}

function makeSatellite(b: SystemBuilder, name: string): Body {
  return makeWorld(b.rng, name, 'station', 'metal');
}

function makeDerelict(b: SystemBuilder): Body {
  return makeWorld(b.rng, b.names.derelict(), 'derelict', 'metal', { radius: 13, gravity: 1.5 });
}

/** A small icy body on a long ellipse. It crosses the orbits of the planets. */
function addComet(b: SystemBuilder): void {
  const { rng } = b;
  const comet = makeWorld(rng, `Comet ${b.names.moon()}`, 'comet', 'ice', { radius: rng.range(24, 32), gravity: 2.4 });
  const periapsis = b.bodies[0]!.star!.heatRadius * 1.35;
  const apoapsis = b.site.room * rng.range(0.72, 0.9);
  const a = (periapsis + apoapsis) / 2;
  b.register(comet, null);
  comet.influence = comet.radius * 3;
  comet.orbit = makeOrbit(
    b.mu, a, (apoapsis - periapsis) / (apoapsis + periapsis), rng.range(0, TAU), rng.range(0, TAU),
    rng.chance(0.7) ? 1 : -1,
  );
}

/** Two suns that circle each other once every 30 seconds or so. */
function addBinary(b: SystemBuilder, name: string): void {
  const separation = 860;
  const share = b.rng.range(0.42, 0.5);
  const total = 1.5e7;
  const stars = [
    { suffix: 'A', part: 1 - share, radius: 250, base: '#ffcf80', light: '#fff2d0' },
    { suffix: 'B', part: share, radius: 210, base: '#9fc9ff', light: '#eaf4ff' },
  ].map((s) => b.addStar({
    kind: 'star', name: `${name} ${s.suffix}`, radius: s.radius, mu: total * s.part,
    heatRadius: 480, heatDamage: 14, base: s.base, light: s.light,
  }));
  const phase = b.rng.range(0, TAU);
  const motion = -Math.sqrt(b.mu / separation ** 3);
  stars.forEach((star, i) => {
    const a = (separation * stars[1 - i]!.mu) / b.mu;
    star.orbit = {
      a, eccentricity: 0, periapsisAngle: 0, meanAnomaly0: phase + i * Math.PI,
      meanMotion: motion, mu: motion * motion * a ** 3,
    };
  });
  // Planets start beyond the reach of both suns.
  b.innerEdge = separation * 0.6 + 480;
}

/** Decides where the ports are. Every system has a gateway, and at least one yard. */
function openPorts(b: SystemBuilder, archetype: Archetype): void {
  const { rng } = b;
  const priceLevel = 1 + b.site.tier * 0.12;
  const open = (body: Body, yard: boolean) => {
    body.port = {
      name: `${body.name} ${body.kind === 'station' ? '' : rng.pick(['Post', 'Depot', 'Landing', 'Harbour', 'Halt'])}`.trim(),
      yard,
      fuelPrice: Math.round(16 * priceLevel * rng.range(0.85, 1.2)),
      repairPrice: Math.round(3 * priceLevel * rng.range(0.85, 1.2) * 10) / 10,
    };
  };
  const habitable = b.bodies.filter((body) =>
    body.kind === 'planet' && body.surfaceHeat === 0 && body.terrain !== 'iron' && body.terrain !== 'rock');
  const satellites = b.bodies.filter((body) => body.kind === 'station');
  for (const s of satellites) open(s, rng.chance(0.5));
  if (archetype === 'home') {
    habitable.forEach((body) => open(body, body.terrain === 'desert'));
  } else {
    habitable.forEach((body, i) => {
      if (i === 0 || rng.chance(0.55)) open(body, rng.chance(0.5));
    });
  }
  const ports = b.bodies.filter((body) => body.port);
  if (!ports.some((body) => body.port!.yard)) rng.pick(ports).port!.yard = true;
}

/** Slings hang at the edge of the system, one on the straight line to each nearby twin. */
function makeSlings(universe: Universe, site: StarSite): Sling[] {
  if (site.tier < SLING_MIN_TIER) return [];
  const slings: Sling[] = [];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const other = universe.site(site.cellX + dx, site.cellY + dy);
    // Both ends must agree on whether the lane exists.
    const [low, high] = [site.id, other.id].sort();
    if (other.tier < SLING_MIN_TIER || !new Rng(universe.seed, 'sling', low!, high!).chance(0.6)) continue;
    const distance = Math.hypot(other.x - site.x, other.y - site.y);
    const ux = (other.x - site.x) / distance;
    const uy = (other.y - site.y) / distance;
    slings.push({
      id: `${site.id}>${other.id}`,
      x: site.x + ux * site.room * SLING_PLACE,
      y: site.y + uy * site.room * SLING_PLACE,
      ux, uy, toSystemId: other.id,
      laneLength: (distance - (site.room + other.room) * SLING_PLACE) / 2,
    });
  }
  return slings;
}
