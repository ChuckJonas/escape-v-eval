// A star system: a tree of bodies on fixed rails plus the gravity field that the
// ship moves through. Everything here is a pure function of time, so the live
// simulation and the path prediction see exactly the same universe.
//
// Gravity model. Every massive body pulls on the ship. Planets and moons move
// on rails instead of pulling on each other. Close to a planet or moon, the
// pull of everything *else* is smoothly replaced by the acceleration of that
// body's rail, so the ship shares the body's motion exactly and only feels the
// body itself. That keeps low orbits stable and makes takeoff and landing
// behave the same on every side of a fast moving body, while flybys and
// transfers far from the surface keep full n-body gravity.

import { smoothstep, TAU } from '../core/math.js';

/** Positions, velocities and accelerations of all bodies at one instant. */
export class Ephemeris {
  constructor(n) {
    this.t = NaN;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.vx = new Float64Array(n);
    this.vy = new Float64Array(n);
    this.ax = new Float64Array(n);
    this.ay = new Float64Array(n);
  }
}

/** Two-slot cache: a physics step needs the sky at its start and its end. */
export class EphemerisCache {
  constructor(system) {
    this.system = system;
    this.reset();
  }

  reset() {
    const n = this.system.bodies.length;
    this.slots = [new Ephemeris(n), new Ephemeris(n)];
    this.last = 0;
    this.version = this.system.version;
  }

  at(t) {
    if (this.version !== this.system.version) this.reset();
    const s = this.slots;
    if (s[this.last].t === t) return s[this.last];
    const other = 1 - this.last;
    if (s[other].t === t) {
      this.last = other;
      return s[other];
    }
    this.system.fill(s[other], t);
    this.last = other;
    return s[other];
  }
}

export class StarSystem {
  /**
   * @param {object} spec  bodies must be listed parents first; parent is given
   *                       by id. See generator.js for the body fields.
   */
  constructor(spec) {
    Object.assign(this, spec);
    this.version = 0;
    this.index();
  }

  /** Adds a mission object (derelict, buoy...) to a system already in play. */
  addBody(body) {
    this.bodies.push(body);
    this.version++;
    this.index();
    return body;
  }

  index() {
    this.byId = new Map();
    this.bodies.forEach((b, i) => {
      b.index = i;
      this.byId.set(b.id, b);
    });
    for (const b of this.bodies) {
      b.parentIndex = b.parent ? this.byId.get(b.parent).index : -1;
      b.solidRadius ??= b.radius;
      // Gravity is softened inside a body; the ship can never get there anyway.
      const soft = b.radius * 0.7;
      b.soft2 = soft * soft;
      if (b.soi) {
        b.soi2 = b.soi * b.soi;
        b.blendInner ??= b.soi * 0.7;
      }
    }
    this.root = this.bodies.findIndex((b) => b.parentIndex < 0);
    const idx = (pred) => this.bodies.filter(pred).map((b) => b.index);
    this.massive = idx((b) => b.mu > 0);
    this.solids = idx((b) => b.solid);
    this.atmospheres = idx((b) => b.atmo);
    // Spheres of influence used for tidal blending and guidance references.
    // "Primaries" orbit the star (or barycentre); moons hang below them.
    const isTop = (b) => b.parentIndex === this.root;
    this.primaries = idx((b) => b.soi && isTop(b));
    this.children = this.bodies.map((b) => idx((m) => m.soi && m.parentIndex === b.index && !isTop(m)));
    this.cx = new Float64Array(this.bodies.length);
    this.cy = new Float64Array(this.bodies.length);
  }

  body(id) {
    return this.byId.get(id);
  }

  /** Writes every body's state at time t into the ephemeris. */
  fill(eph, t) {
    const bodies = this.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const p = b.parentIndex;
      const px = p < 0 ? 0 : eph.x[p];
      const py = p < 0 ? 0 : eph.y[p];
      const pvx = p < 0 ? 0 : eph.vx[p];
      const pvy = p < 0 ? 0 : eph.vy[p];
      const pax = p < 0 ? 0 : eph.ax[p];
      const pay = p < 0 ? 0 : eph.ay[p];
      const rail = b.rail;
      if (!rail) {
        eph.x[i] = px;
        eph.y[i] = py;
        eph.vx[i] = pvx;
        eph.vy[i] = pvy;
        eph.ax[i] = pax;
        eph.ay[i] = pay;
      } else if (rail.e) {
        ellipse(rail, t, scratch);
        eph.x[i] = px + scratch.x;
        eph.y[i] = py + scratch.y;
        eph.vx[i] = pvx + scratch.vx;
        eph.vy[i] = pvy + scratch.vy;
        eph.ax[i] = pax + scratch.ax;
        eph.ay[i] = pay + scratch.ay;
      } else {
        const th = rail.phase + rail.n * t;
        const c = Math.cos(th) * rail.r;
        const s = Math.sin(th) * rail.r;
        const n = rail.n;
        eph.x[i] = px + c;
        eph.y[i] = py + s;
        eph.vx[i] = pvx - s * n;
        eph.vy[i] = pvy + c * n;
        eph.ax[i] = pax - c * n * n;
        eph.ay[i] = pay - s * n * n;
      }
    }
    eph.t = t;
    return eph;
  }

  /** Gravity at a world point, written to out.x / out.y. */
  gravity(x, y, eph, out) {
    const { bodies, massive, cx, cy } = this;
    let gx = 0;
    let gy = 0;
    for (let k = 0; k < massive.length; k++) {
      const i = massive[k];
      const b = bodies[i];
      const dx = eph.x[i] - x;
      const dy = eph.y[i] - y;
      let r2 = dx * dx + dy * dy;
      if (r2 < b.soft2) r2 = b.soft2;
      const f = b.mu / (r2 * Math.sqrt(r2));
      cx[i] = dx * f;
      cy[i] = dy * f;
      gx += cx[i];
      gy += cy[i];
    }
    for (let k = 0; k < this.primaries.length; k++) {
      const p = this.primaries[k];
      const b = bodies[p];
      const dx = x - eph.x[p];
      const dy = y - eph.y[p];
      const d2 = dx * dx + dy * dy;
      if (d2 >= b.soi2) continue;
      // Remove the outside world's tides near this planet's family. A moon on
      // rails never tugs its planet, so take away the pull it would have had
      // on the planet's centre: the ship then only feels the moon's tide.
      let ownX = b.mu ? cx[p] : 0;
      let ownY = b.mu ? cy[p] : 0;
      let reflexX = 0;
      let reflexY = 0;
      const kids = this.children[p];
      for (let j = 0; j < kids.length; j++) {
        const m = kids[j];
        if (!bodies[m].mu) continue;
        ownX += cx[m];
        ownY += cy[m];
        const mx = eph.x[m] - eph.x[p];
        const my = eph.y[m] - eph.y[p];
        const r2 = mx * mx + my * my;
        const f = bodies[m].mu / (r2 * Math.sqrt(r2));
        reflexX += mx * f;
        reflexY += my * f;
      }
      const keep = 1 - smoothstep(b.blendInner, b.soi, Math.sqrt(d2));
      gx += keep * (eph.ax[p] - (gx - ownX) - reflexX);
      gy += keep * (eph.ay[p] - (gy - ownY) - reflexY);
      // Then the same for a moon the ship may be close to.
      for (let j = 0; j < kids.length; j++) {
        const m = kids[j];
        const moon = bodies[m];
        const mdx = x - eph.x[m];
        const mdy = y - eph.y[m];
        const md2 = mdx * mdx + mdy * mdy;
        if (md2 >= moon.soi2) continue;
        const mKeep = 1 - smoothstep(moon.blendInner, moon.soi, Math.sqrt(md2));
        const mx = moon.mu ? cx[m] : 0;
        const my = moon.mu ? cy[m] : 0;
        gx += mKeep * (eph.ax[m] - (gx - mx));
        gy += mKeep * (eph.ay[m] - (gy - my));
        break;
      }
      break;
    }
    out.x = gx;
    out.y = gy;
    return out;
  }

  /**
   * The body whose sphere of influence the point is in (the deepest one).
   * A little hysteresis stops the reference flickering on a boundary.
   */
  referenceAt(x, y, eph, current) {
    const { bodies } = this;
    const currentParent = current >= 0 ? bodies[current].parentIndex : -1;
    const inside = (i, sticky) => {
      const b = bodies[i];
      const dx = x - eph.x[i];
      const dy = y - eph.y[i];
      const limit = sticky ? b.soi2 * 1.08 : b.soi2;
      return dx * dx + dy * dy < limit;
    };
    for (let k = 0; k < this.primaries.length; k++) {
      const p = this.primaries[k];
      if (!inside(p, p === current || p === currentParent)) continue;
      const kids = this.children[p];
      for (let j = 0; j < kids.length; j++) {
        if (inside(kids[j], kids[j] === current)) return kids[j];
      }
      return p;
    }
    return this.root;
  }
}

const scratch = { x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0 };

/** Position, velocity and acceleration on an elliptical rail (comets). */
function ellipse(rail, t, out) {
  const { a, e, peri, n } = rail;
  const dir = rail.dir ?? 1;
  let M = (rail.M0 + n * t) % TAU;
  if (M < 0) M += TAU;
  // Newton's method on Kepler's equation; a fixed iteration count keeps the
  // result deterministic.
  let E = e < 0.8 ? M : Math.PI;
  for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const b = a * Math.sqrt(1 - e * e);
  const px = a * (cosE - e);
  const py = b * sinE * dir;
  const Edot = n / (1 - e * cosE);
  const pvx = -a * sinE * Edot;
  const pvy = b * cosE * Edot * dir;
  const r = Math.sqrt(px * px + py * py);
  const k = -(n * n * a * a * a) / (r * r * r);
  const c = Math.cos(peri);
  const s = Math.sin(peri);
  out.x = px * c - py * s;
  out.y = px * s + py * c;
  out.vx = pvx * c - pvy * s;
  out.vy = pvx * s + pvy * c;
  out.ax = k * out.x;
  out.ay = k * out.y;
}
