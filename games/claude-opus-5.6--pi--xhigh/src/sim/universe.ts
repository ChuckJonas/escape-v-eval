import { hashSeed, Rng } from '../core/rng.ts';
import type { Body } from './body.ts';
import type { World } from './motion.ts';
import type { StarSystem } from './system.ts';

/** Distance between stars near home. It grows on the way out. */
const BASE_SPACING = 16000;
const SPACING_GROWTH = 0.04;
const GROWTH_LIMIT = 12;
const JITTER = 0.085;

/** Side of the square tiles in which the list of nearby systems is constant. */
const TILE = 2500;

/** Where a star stands, before anything is generated around it. */
export interface StarSite {
  id: string;
  cellX: number;
  cellY: number;
  /** Danger level: 0 at home, and about one more per star travelled outward. */
  tier: number;
  x: number;
  y: number;
  /** Largest radius a system may have here without touching its neighbours. */
  room: number;
  seed: number;
}

export type SystemGenerator = (universe: Universe, site: StarSite) => StarSystem;

/**
 * The endless universe: one star per cell of a jittered grid that stretches
 * with the distance from home. Systems are generated when first needed and
 * are always the same for the same seed.
 */
export class Universe implements World {
  readonly seed: number;
  readonly shatteredRocks = new Set<string>();

  private readonly generate: SystemGenerator;
  private readonly systems = new Map<string, StarSystem>();
  private readonly tiles = new Map<number, StarSystem[]>();
  private lastTile = NaN;
  private lastSystems: StarSystem[] = [];

  constructor(seed: number, generate: SystemGenerator) {
    this.seed = seed;
    this.generate = generate;
  }

  site(cellX: number, cellY: number): StarSite {
    const seed = hashSeed(this.seed, cellX, cellY);
    let x = 0;
    let y = 0;
    let stretch = 1;
    if (cellX !== 0 || cellY !== 0) {
      const rng = new Rng(seed, 'site');
      x = cellX + rng.range(-JITTER, JITTER);
      y = cellY + rng.range(-JITTER, JITTER);
      stretch = 1 + SPACING_GROWTH * Math.min(GROWTH_LIMIT, Math.hypot(x, y));
      x *= BASE_SPACING * stretch;
      y *= BASE_SPACING * stretch;
    }
    return {
      id: `${cellX},${cellY}`,
      cellX, cellY, x, y, seed,
      tier: Math.round(Math.hypot(cellX, cellY) * 0.9),
      room: BASE_SPACING * stretch * (0.5 - JITTER),
    };
  }

  systemAt(cellX: number, cellY: number): StarSystem {
    const id = `${cellX},${cellY}`;
    let system = this.systems.get(id);
    if (!system) {
      system = this.generate(this, this.site(cellX, cellY));
      this.systems.set(id, system);
    }
    return system;
  }

  system(id: string): StarSystem {
    const [cellX, cellY] = id.split(',').map(Number);
    return this.systemAt(cellX!, cellY!);
  }

  systemOf(body: Body): StarSystem {
    return this.system(body.systemId);
  }

  body(id: string): Body {
    const [systemId, index] = id.split('/');
    return this.system(systemId!).bodies[Number(index)]!;
  }

  /** The star system that a place belongs to: the one with the closest star. */
  closestSystem(x: number, y: number): StarSystem {
    const [cx, cy] = this.cellAt(x, y);
    let best: StarSite | null = null;
    let bestDistance = Infinity;
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cy - 1; j <= cy + 1; j++) {
        const site = this.site(i, j);
        const d = Math.hypot(site.x - x, site.y - y);
        if (d < bestDistance) {
          best = site;
          bestDistance = d;
        }
      }
    }
    return this.systemAt(best!.cellX, best!.cellY);
  }

  /** The eight systems around a system. */
  neighbours(system: StarSystem): StarSystem[] {
    const out: StarSystem[] = [];
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        if (i || j) out.push(this.systemAt(system.cellX + i, system.cellY + j));
      }
    }
    return out;
  }

  systemsNear(x: number, y: number): readonly StarSystem[] {
    const tx = Math.floor(x / TILE);
    const ty = Math.floor(y / TILE);
    const tile = tx * 0x200000 + ty;
    if (tile === this.lastTile) return this.lastSystems;
    let list = this.tiles.get(tile);
    if (!list) {
      list = this.findSystemsNear((tx + 0.5) * TILE, (ty + 0.5) * TILE);
      this.tiles.set(tile, list);
    }
    this.lastTile = tile;
    this.lastSystems = list;
    return list;
  }

  /** Drops cached positions of the past, and what was cached for far places. */
  forgetBefore(step: number): void {
    for (const system of this.systems.values()) system.ephemeris.forgetBefore(step);
    if (this.tiles.size > 4000) {
      this.tiles.clear();
      this.lastTile = NaN;
    }
  }

  private findSystemsNear(x: number, y: number): StarSystem[] {
    const [cx, cy] = this.cellAt(x, y);
    const out: StarSystem[] = [];
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cy - 1; j <= cy + 1; j++) {
        const site = this.site(i, j);
        // A system's gravity never reaches farther than 1.25 × its room.
        const reach = site.room * 1.25 + TILE * 0.75;
        if (Math.hypot(site.x - x, site.y - y) < reach) out.push(this.systemAt(i, j));
      }
    }
    return out;
  }

  /** Undoes the stretching of the grid to find the cell nearest to a place. */
  private cellAt(x: number, y: number): [number, number] {
    const r = Math.hypot(x, y) / BASE_SPACING;
    if (r === 0) return [0, 0];
    const c = SPACING_GROWTH;
    const limit = GROWTH_LIMIT * (1 + c * GROWTH_LIMIT);
    const rho = r < limit
      ? (Math.sqrt(1 + 4 * c * r) - 1) / (2 * c)
      : r / (1 + c * GROWTH_LIMIT);
    const scale = rho / (r * BASE_SPACING);
    return [Math.round(x * scale), Math.round(y * scale)];
  }
}
