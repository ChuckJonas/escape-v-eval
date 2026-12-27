/**
 * The galaxy: an endless tree of star systems.
 *
 * Every system has one route back towards home and two or three routes
 * outward.  Routes have real bearings: to jump along a route the ship leaves
 * the system in that direction, and it arrives in the next system from the
 * side that faces the one it left.
 *
 * Nodes and systems are generated on demand from the run seed and the node
 * id, so a system is identical every time the player returns to it.
 */

import { TAU } from '../core/math';
import { Rng, hashSeed } from '../core/rng';
import type { StarSystem } from '../sim/system';
import { inventName } from './names';
import { generateSystem } from './systemgen';

export interface GalaxyNode {
  /** Path from home: "0", "0.2", "0.2.1" ... */
  id: string;
  /** Number of jumps from home. */
  depth: number;
  seed: number;
  parent: string | null;
  children: string[];
  /** Direction from the parent to this node. */
  bearing: number;
  /** Position on the galaxy chart, in light-years. */
  x: number;
  y: number;
  name: string;
}

export interface SystemSummary {
  id: string;
  name: string;
  depth: number;
  /** Class of each star, for the icon. */
  stars: string[];
  ports: number;
  shipyard: boolean;
  traits: string[];
}

export const HOME_ID = '0';

export class Galaxy {
  private readonly nodes = new Map<string, GalaxyNode>();
  private readonly systems = new Map<string, StarSystem>();

  constructor(readonly runSeed: number) {}

  node(id: string): GalaxyNode {
    const known = this.nodes.get(id);
    if (known) return known;
    const cut = id.lastIndexOf('.');
    const parent = cut < 0 ? null : this.node(id.slice(0, cut));
    const depth = parent ? parent.depth + 1 : 0;
    const seed = hashSeed(this.runSeed, 'system', id);
    const rng = new Rng(seed);
    const childCount = depth === 0 ? 3 : rng.chance(0.3) ? 3 : 2;
    let bearing = rng.range(0, TAU);
    let x = 0;
    let y = 0;
    if (parent) {
      const index = Number(id.slice(cut + 1));
      bearing = childBearing(parent, index, new Rng(hashSeed(parent.seed, 'routes')));
      const dist = new Rng(hashSeed(seed, 'dist')).range(4.2, 7.5);
      x = parent.x + Math.cos(bearing) * dist;
      y = parent.y + Math.sin(bearing) * dist;
    }
    const node: GalaxyNode = {
      id,
      depth,
      seed,
      parent: parent ? parent.id : null,
      children: Array.from({ length: childCount }, (_, k) => `${id}.${k}`),
      bearing,
      x,
      y,
      name: depth === 0 ? 'Hearth' : inventName(new Rng(hashSeed(seed, 'name'))),
    };
    this.nodes.set(id, node);
    return node;
  }

  system(id: string): StarSystem {
    let sys = this.systems.get(id);
    if (!sys) {
      const node = this.node(id);
      sys = generateSystem(node, (childId) => this.node(childId));
      this.systems.set(id, sys);
    }
    return sys;
  }

  summary(id: string): SystemSummary {
    const sys = this.system(id);
    let ports = 0;
    let shipyard = false;
    for (const b of sys.bodies) {
      if (!b.station) continue;
      ports++;
      if (b.station.shipyard) shipyard = true;
    }
    return {
      id,
      name: sys.name,
      depth: sys.depth,
      stars: sys.stars.map((s) => sys.bodies[s]!.cls),
      ports,
      shipyard,
      traits: sys.traits,
    };
  }

  /** Distance between two neighbouring systems in light-years. */
  distance(a: string, b: string): number {
    const na = this.node(a);
    const nb = this.node(b);
    return Math.hypot(na.x - nb.x, na.y - nb.y);
  }

  /** Ids of the systems on the way from `from` to `to` (excluding `from`). */
  path(from: string, to: string): string[] {
    const up = (id: string): string[] => {
      const chain = [id];
      let n = this.node(id);
      while (n.parent) {
        chain.push(n.parent);
        n = this.node(n.parent);
      }
      return chain;
    };
    const a = up(from);
    const b = up(to);
    const common = a.find((id) => b.includes(id))!;
    const climb = a.slice(1, a.indexOf(common) + 1);
    const descend = b.slice(0, b.indexOf(common)).reverse();
    return [...climb, ...descend];
  }
}

/** Bearing of child `index` of `parent`. Children fan out around the parent's own heading. */
function childBearing(parent: GalaxyNode, index: number, rng: Rng): number {
  const count = parent.children.length;
  if (parent.depth === 0) {
    const base = rng.range(0, TAU);
    const jitter = [rng.range(-0.3, 0.3), rng.range(-0.3, 0.3), rng.range(-0.3, 0.3)];
    return base + (index * TAU) / 3 + jitter[index]!;
  }
  const offsets =
    count === 2
      ? [-rng.range(0.65, 0.95), rng.range(0.65, 0.95)]
      : [-rng.range(1.0, 1.25), rng.range(-0.2, 0.2), rng.range(1.0, 1.25)];
  return parent.bearing + offsets[index]!;
}
