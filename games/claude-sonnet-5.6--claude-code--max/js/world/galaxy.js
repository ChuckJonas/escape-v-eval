// The galaxy: home at the centre, with rings of star systems around it. Ring k
// holds 6k systems and the gap between rings grows with k, so reaching further
// out needs a better jump drive. There is no last ring.
//
// A system id is "ring:slot".

import { Rng, hashSeed } from '../core/rng.js';
import { TAU } from '../core/math.js';
import { generateSystem } from './generator.js';

export const HOME = '0:0';

export function ringRadius(ring) {
  let r = 0;
  for (let k = 1; k <= ring; k++) r += Math.min(11 + 2.4 * (k - 1), 30);
  return r;
}

export const slotsIn = (ring) => (ring === 0 ? 1 : 6 * ring);

/** Position (light years) of a system. */
export function systemCell(seed, id) {
  const [ring, slot] = id.split(':').map(Number);
  if (ring === 0) return { id, ring, slot, x: 0, y: 0 };
  const rng = new Rng(hashSeed(seed, 'cell', id));
  const spacing = TAU / slotsIn(ring);
  const angle = (slot + (ring % 2) * 0.5) * spacing + rng.range(-0.18, 0.18) * spacing;
  const radius = ringRadius(ring) + rng.range(-1.2, 1.2);
  return { id, ring, slot, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

export class Galaxy {
  constructor(seed) {
    this.seed = seed;
    this.systems = new Map();
    this.routes = new Map();
    this.cells = new Map();
  }

  cell(id) {
    if (!this.cells.has(id)) this.cells.set(id, systemCell(this.seed, id));
    return this.cells.get(id);
  }

  system(id) {
    if (!this.systems.has(id)) this.systems.set(id, generateSystem(this.seed, id));
    return this.systems.get(id);
  }

  distance(a, b) {
    const p = this.cell(a);
    const q = this.cell(b);
    return Math.hypot(p.x - q.x, p.y - q.y);
  }

  /** Direction of system b as seen from system a, radians. */
  bearing(a, b) {
    const p = this.cell(a);
    const q = this.cell(b);
    return Math.atan2(q.y - p.y, q.x - p.x);
  }

  /** Systems within `range` light years of system id, nearest first. */
  neighbours(id, range) {
    const c = this.cell(id);
    const centre = Math.hypot(c.x, c.y);
    const out = [];
    for (let ring = 0; ringRadius(ring) - 2 <= centre + range; ring++) {
      if (ringRadius(ring) + 2 < centre - range) continue;
      for (let slot = 0; slot < slotsIn(ring); slot++) {
        const other = `${ring}:${slot}`;
        if (other === id) continue;
        const d = this.distance(id, other);
        if (d <= range) out.push({ id: other, distance: d });
      }
    }
    return out.sort((a, b) => a.distance - b.distance);
  }

  /**
   * The closest system by jumps, starting with `from` itself, in which `pick`
   * finds something. Returns { id, path, found }, or null.
   */
  nearest(from, range, pick, limit = 300) {
    const open = [{ id: from, cost: 0, path: [] }];
    const seen = new Set();
    while (open.length && seen.size < limit) {
      let k = 0;
      for (let i = 1; i < open.length; i++) if (open[i].cost < open[k].cost) k = i;
      const node = open.splice(k, 1)[0];
      if (seen.has(node.id)) continue;
      seen.add(node.id);
      const found = pick(this.system(node.id));
      if (found) return { id: node.id, path: node.path, found };
      for (const n of this.neighbours(node.id, range)) {
        if (!seen.has(n.id)) open.push({ id: n.id, cost: node.cost + n.distance + 2, path: [...node.path, n.id] });
      }
    }
    return null;
  }

  /**
   * Shortest chain of jumps from `from` to `to` with the given range.
   * Returns the list of systems after `from`, or null if none is found.
   */
  route(from, to, range) {
    if (from === to) return [];
    const key = `${from}>${to}@${range}`;
    if (!this.routes.has(key)) this.routes.set(key, this.searchRoute(from, to, range));
    return this.routes.get(key);
  }

  searchRoute(from, to, range) {
    const goal = this.cell(to);
    const open = [{ id: from, cost: 0, path: [] }];
    const best = new Map([[from, 0]]);
    let guard = 400;
    while (open.length && guard-- > 0) {
      let k = 0;
      const score = (n) => n.cost + Math.hypot(this.cell(n.id).x - goal.x, this.cell(n.id).y - goal.y);
      for (let i = 1; i < open.length; i++) if (score(open[i]) < score(open[k])) k = i;
      const node = open.splice(k, 1)[0];
      if (node.id === to) return node.path;
      for (const n of this.neighbours(node.id, range)) {
        const cost = node.cost + n.distance + 2; // prefer fewer jumps
        if (best.has(n.id) && best.get(n.id) <= cost) continue;
        best.set(n.id, cost);
        open.push({ id: n.id, cost, path: [...node.path, n.id] });
      }
    }
    return null;
  }
}
