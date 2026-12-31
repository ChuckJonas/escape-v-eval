import type { Body } from './body.ts';
import { DT } from './constants.ts';
import { Ephemeris } from './ephemeris.ts';

export type Archetype =
  | 'home' | 'calm' | 'belt' | 'archipelago' | 'nomads'
  | 'binary' | 'flare' | 'redgiant' | 'pulsar' | 'blackhole' | 'ironworks';

/** A star that throws a shell of radiation outward at regular intervals. */
export interface Flare {
  period: number;
  phase: number;
  /** How fast the front travels outward, and how deep the shell is. */
  speed: number;
  thickness: number;
  damagePerSecond: number;
}

/** Two opposite beams that sweep around a pulsar. */
export interface Beams {
  halfWidth: number;
  angularSpeed: number;
  phase: number;
  damagePerSecond: number;
}

/** A band of rocks that turns as one ring. Its rocks follow from the seed. */
export interface RockBelt {
  id: string;
  name: string;
  inner: number;
  outer: number;
  angularSpeed: number;
  seed: number;
  /** Chance that a cell of the belt holds a rock. */
  density: number;
}

/**
 * An ancient accelerator that hangs at the edge of a system and points at the
 * twin of a neighbouring star. It throws outbound ships and catches inbound ones.
 */
export interface Sling {
  id: string;
  x: number;
  y: number;
  /** Unit vector pointing outward along the lane. */
  ux: number;
  uy: number;
  /** From the sling to the middle of the lane, where the field of its twin begins. */
  laneLength: number;
  toSystemId: string;
}

export class StarSystem {
  readonly id: string;
  readonly cellX: number;
  readonly cellY: number;
  readonly name: string;
  readonly tier: number;
  readonly archetype: Archetype;
  readonly x: number;
  readonly y: number;
  /** Everything of interest lies inside this radius. */
  readonly radius: number;
  /** The star's pull has faded to nothing at this distance. */
  readonly gravityRange: number;
  /** Sum of the stars' gravitational parameters. */
  readonly mu: number;
  /** Stars first, and every parent before its children. */
  readonly bodies: Body[];
  readonly stars: Body[];
  /** Bodies that orbit the star directly, comets last. */
  readonly planets: Body[];
  readonly belts: RockBelt[];
  readonly flare: Flare | null;
  readonly beams: Beams | null;
  readonly slings: Sling[];
  readonly ephemeris: Ephemeris;

  constructor(init: {
    id: string; cellX: number; cellY: number; name: string; tier: number; archetype: Archetype;
    x: number; y: number; radius: number; bodies: Body[]; belts?: RockBelt[];
    flare?: Flare | null; beams?: Beams | null; slings?: Sling[];
  }) {
    this.id = init.id;
    this.cellX = init.cellX;
    this.cellY = init.cellY;
    this.name = init.name;
    this.tier = init.tier;
    this.archetype = init.archetype;
    this.x = init.x;
    this.y = init.y;
    this.radius = init.radius;
    this.gravityRange = init.radius * 1.25;
    this.bodies = init.bodies;
    this.stars = init.bodies.filter((b) => b.star);
    // Where a comet crosses the influence of a planet, the planet comes first.
    this.planets = init.bodies.filter((b) => !b.star && !b.parent)
      .sort((a, b) => Number(a.kind === 'comet') - Number(b.kind === 'comet'));
    this.mu = this.stars.reduce((sum, s) => sum + s.mu, 0);
    this.belts = init.belts ?? [];
    this.flare = init.flare ?? null;
    this.beams = init.beams ?? null;
    this.slings = init.slings ?? [];
    this.ephemeris = new Ephemeris(init.bodies, init.x, init.y);
  }

  bodyX(body: Body, step: number): number {
    this.ephemeris.seek(step);
    return this.ephemeris.data[this.ephemeris.base + body.index * 2]!;
  }

  bodyY(body: Body, step: number): number {
    this.ephemeris.seek(step);
    return this.ephemeris.data[this.ephemeris.base + body.index * 2 + 1]!;
  }

  /** Velocity of a body's centre, consistent with its positions at the steps around it. */
  bodyVelocity(body: Body, step: number, out: { x: number; y: number }): void {
    const eph = this.ephemeris;
    const at = body.index * 2;
    eph.seek(step + 1);
    const x1 = eph.data[eph.base + at]!;
    const y1 = eph.data[eph.base + at + 1]!;
    eph.seek(step - 1);
    out.x = (x1 - eph.data[eph.base + at]!) / (2 * DT);
    out.y = (y1 - eph.data[eph.base + at + 1]!) / (2 * DT);
  }

  /** The gateway is the port where newcomers are expected. */
  get gateway(): Body {
    return this.bodies.find((b) => b.port) ?? this.planets[0]!;
  }
}
