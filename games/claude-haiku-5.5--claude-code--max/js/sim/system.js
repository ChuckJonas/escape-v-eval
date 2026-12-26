/**
 * A star system: a list of bodies on Kepler orbits, plus gates and hazard belts.
 *
 * Bodies are stored parents-first, so evaluate() can resolve absolute positions in one pass:
 * a body's absolute state is its parent's absolute state plus its own orbit around the parent.
 */

export const KIND = {
  STAR: 'star',
  BLACKHOLE: 'blackhole',
  PLANET: 'planet',
  GASGIANT: 'gasgiant',
  MOON: 'moon',
  STATION: 'station',
  DERELICT: 'derelict',
};

export class StarSystem {
  /**
   * @param {object} def
   * @param {number} def.index       sector number (0 is the starting sector)
   * @param {string} def.name
   * @param {object[]} def.bodies   parents first; each has orbit (or null), mu, radius, parent
   * @param {object[]} def.gates    { kind: 'out'|'in', angle, radius, toIndex }
   * @param {object[]} def.belts    { r0, r1, rate }   debris belts around the star
   * @param {number} def.danger     0..1, used for mission risk and story
   */
  constructor(def) {
    this.index = def.index;
    this.name = def.name;
    this.bodies = def.bodies;
    this.gates = def.gates;
    this.belts = def.belts;
    this.danger = def.danger;
    this.count = this.bodies.length;
    this.mu = new Float64Array(this.count);
    this.radius = new Float64Array(this.count);
    this.soi = new Float64Array(this.count);
    this.parent = new Int32Array(this.count);
    this.byId = new Map();
    this.outerRadius = 0;
    this.bodies.forEach((b, i) => {
      this.mu[i] = b.mu;
      this.radius[i] = b.radius;
      this.soi[i] = b.soi;
      this.parent[i] = b.parent;
      b.index = i;
      this.byId.set(b.id, b);
      if (b.orbit) this.outerRadius = Math.max(this.outerRadius, b.orbit.a);
    });
    this.star = this.bodies[0];
  }

  /** Write absolute [x, y, vx, vy] of every body at time t into out (length 4 * count). */
  evaluate(t, out) {
    const bodies = this.bodies;
    for (let i = 0; i < this.count; i++) {
      const b = bodies[i];
      const o = 4 * i;
      if (!b.orbit) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
        continue;
      }
      b.orbit.stateAt(t, out, o);
      const p = this.parent[i];
      if (p >= 0) {
        const q = 4 * p;
        out[o] += out[q];
        out[o + 1] += out[q + 1];
        out[o + 2] += out[q + 2];
        out[o + 3] += out[q + 3];
      }
    }
    return out;
  }

  /** Parent chain of a body, nearest parent first (excludes the body itself). */
  ancestors(index) {
    const chain = [];
    let p = this.parent[index];
    while (p >= 0) {
      chain.push(p);
      p = this.parent[p];
    }
    return chain;
  }

  /** Index of the body with the given id, or -1. */
  indexOf(id) {
    const b = this.byId.get(id);
    return b ? b.index : -1;
  }
}

/** Create a body definition with defaults filled in. */
export function makeBody(fields) {
  return {
    id: fields.id,
    name: fields.name,
    kind: fields.kind,
    parent: -1,
    orbit: null,
    mu: 0,
    radius: 0,
    landable: false,
    soi: 0,
    depot: null,
    color: '#8899aa',
    ...fields,
  };
}
