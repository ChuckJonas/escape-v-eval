/**
 * The endless universe: one star system per grid sector, linked to its four
 * neighbours by stellar currents. Sectors are generated on demand and cached.
 */
import { Rng, hashSeed } from '../core/rng.ts';
import { SECTOR } from '../sim/tuning.ts';
import { starName } from './names.ts';
import { generateSystem, type SystemSketch } from './system-gen.ts';
import type { Archetype, Body, Lane, StarSystem } from './types.ts';

/** Jumps from home to the black hole where the story ends. */
export const FINALE_RING = 5;

/** The currents run beside the line between two stars, so nobody is aimed at the sun. */
const LANE_ANGLE = 0.26;
const LANE_RADIUS = 620;

const NEIGHBOURS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

export const sectorId = (i: number, j: number): string => `${i},${j}`;
export const ringOf = (i: number, j: number): number => Math.abs(i) + Math.abs(j);

export function parseSector(id: string): [number, number] {
  const [i, j] = id.split(',').map(Number);
  return [i!, j!];
}

export class Universe {
  readonly seed: number;
  /** Sector of the black hole "Poste Restante". */
  readonly finale: readonly [number, number];
  private systems = new Map<string, StarSystem>();
  private sketches = new Map<string, SystemSketch>();
  private lanes = new Map<string, Lane>();

  constructor(seed: number) {
    this.seed = seed;
    const rng = new Rng(hashSeed(seed, 9001));
    const i = rng.int(1, FINALE_RING - 1);
    this.finale = [i * (rng.chance(0.5) ? 1 : -1), (FINALE_RING - i) * (rng.chance(0.5) ? 1 : -1)];
  }

  system(i: number, j: number): StarSystem {
    const id = sectorId(i, j);
    let system = this.systems.get(id);
    if (!system) {
      system = generateSystem(this.sketch(i, j));
      system.lanes = NEIGHBOURS.map(([di, dj]) => this.lane(i, j, i + di, j + dj));
      this.systems.set(id, system);
    }
    return system;
  }

  systemById(id: string): StarSystem {
    return this.system(...parseSector(id));
  }

  /** The system whose sector contains the point. Gravity never reaches across a border. */
  systemAt(x: number, y: number): StarSystem {
    return this.system(Math.round(x / SECTOR), Math.round(y / SECTOR));
  }

  body(id: string): Body {
    const [sector, index] = id.split('/');
    return this.systemById(sector!).bodies[Number(index)]!;
  }

  /** Name, star, and position of a sector, without generating its planets. */
  sketch(i: number, j: number): SystemSketch {
    const id = sectorId(i, j);
    let sketch = this.sketches.get(id);
    if (!sketch) {
      sketch = this.makeSketch(i, j);
      this.sketches.set(id, sketch);
    }
    return sketch;
  }

  lane(i0: number, j0: number, i1: number, j1: number): Lane {
    // Both ends must agree, so the lower sector always comes first.
    if (i1 < i0 || (i1 === i0 && j1 < j0)) return this.lane(i1, j1, i0, j0);
    const id = `${sectorId(i0, j0)}>${sectorId(i1, j1)}`;
    let lane = this.lanes.get(id);
    if (!lane) {
      lane = this.makeLane(id, this.sketch(i0, j0), this.sketch(i1, j1));
      this.lanes.set(id, lane);
    }
    return lane;
  }

  /** The next sector on a shortest way through the currents. */
  nextHop(from: StarSystem, toId: string): string {
    const [ti, tj] = parseSector(toId);
    const di = ti - from.i;
    const dj = tj - from.j;
    if (Math.abs(di) >= Math.abs(dj)) return sectorId(from.i + Math.sign(di), from.j);
    return sectorId(from.i, from.j + Math.sign(dj));
  }

  private makeSketch(i: number, j: number): SystemSketch {
    const ring = ringOf(i, j);
    const seed = hashSeed(this.seed, i, j, 31);
    const rng = new Rng(hashSeed(seed, 1));
    const isFinale = i === this.finale[0] && j === this.finale[1];
    const archetype: Archetype = ring === 0 ? 'home' : isFinale ? 'blackhole' : pickArchetype(ring, rng);
    const edge = ring === 0 ? 9900 : Math.min(15_500, 10_600 + ring * 750 + rng.range(-300, 900));
    const jitter = ring === 0 ? 0 : 1400;
    return {
      id: sectorId(i, j), i, j, ring, seed, archetype, edge,
      name: isFinale ? 'Poste Restante' : starName(sectorOrder(i, j), this.seed % 41),
      x: i * SECTOR + rng.range(-jitter, jitter),
      y: j * SECTOR + rng.range(-jitter, jitter),
    };
  }

  private makeLane(id: string, a: SystemSketch, b: SystemSketch): Lane {
    const heading = Math.atan2(b.y - a.y, b.x - a.x);
    const from = { x: a.x + Math.cos(heading - LANE_ANGLE) * a.edge, y: a.y + Math.sin(heading - LANE_ANGLE) * a.edge };
    const to = {
      x: b.x + Math.cos(heading + Math.PI + LANE_ANGLE) * b.edge,
      y: b.y + Math.sin(heading + Math.PI + LANE_ANGLE) * b.edge,
    };
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const rng = new Rng(hashSeed(a.seed, b.seed));
    return {
      id, from, to, length, ux: (to.x - from.x) / length, uy: (to.y - from.y) / length,
      radius: LANE_RADIUS, a: a.id, b: b.id, whale: Math.max(a.ring, b.ring) >= 2 && rng.chance(0.4),
    };
  }
}

function pickArchetype(ring: number, rng: Rng): Archetype {
  return rng.weighted<Archetype>([
    ['yellow', ring <= 1 ? 4 : 1.5],
    ['orange', ring <= 1 ? 4 : 1.5],
    ['flare', ring === 1 ? 1 : 2],
    ['giant', ring >= 2 ? 2 : 0],
    ['binary', ring >= 2 ? 2.4 : 0],
    ['pulsar', ring >= 3 ? 2.2 : 0],
    ['blackhole', ring >= 6 ? 1.6 : 0],
  ]);
}

/** Counts sectors ring by ring, so that every star gets its own name. */
function sectorOrder(i: number, j: number): number {
  const ring = ringOf(i, j);
  if (ring === 0) return 0;
  const step = j >= 0 ? ring - i : 3 * ring + i;
  return 1 + 2 * ring * (ring - 1) + step;
}
