// A star system: bodies on fixed (analytic) orbits plus the gravity field they create.
//
// Gravity is a sum of all bodies with one tweak that keeps low orbits stable at this
// compressed scale: inside a planet's or moon's sphere of influence the pull of
// everything outside it is smoothly replaced by the body's own orbital acceleration.
// Close to a body the ship therefore flies a clean two-body orbit that moves with it;
// farther out it is ordinary n-body gravity.
import { TAU, smooth, hypot } from '../util.js';

const STRIDE = 6; // x, y, vx, vy, ax, ay

export class System {
  constructor(def) {
    Object.assign(this, def);
    this.objects ||= [];
    this.belts ||= [];
    this.local = { ax: 0, ay: 0 };
    this.bodies.forEach((b, i) => {
      b.index = i;
      b.moons = [];
      if (b.isMoon) this.bodies[b.parent].moons.push(i);
    });
    this.cache = this.makeBuffer();
  }

  makeBuffer() { return { t: NaN, v: new Float64Array(this.bodies.length * STRIDE) }; }

  /** Positions, velocities and accelerations of every body at time t. */
  stateAt(t, buf = this.cache) {
    if (buf.t === t) return buf.v;
    buf.t = t;
    const v = buf.v;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i], o = i * STRIDE, p = b.parent * STRIDE;
      let x = 0, y = 0, vx = 0, vy = 0, ax = 0, ay = 0;
      if (b.parent >= 0) { x = v[p]; y = v[p + 1]; vx = v[p + 2]; vy = v[p + 3]; ax = v[p + 4]; ay = v[p + 5]; }
      if (b.orbitR > 0) {
        const a = b.phase + b.n * t, rx = b.orbitR * Math.cos(a), ry = b.orbitR * Math.sin(a);
        x += rx; y += ry;
        vx += -ry * b.n; vy += rx * b.n;
        ax += -rx * b.n * b.n; ay += -ry * b.n * b.n;
      }
      v[o] = x; v[o + 1] = y; v[o + 2] = vx; v[o + 3] = vy; v[o + 4] = ax; v[o + 5] = ay;
    }
    return v;
  }

  body(i, t) {
    const v = this.stateAt(t), o = i * STRIDE;
    return { x: v[o], y: v[o + 1], vx: v[o + 2], vy: v[o + 3], ax: v[o + 4], ay: v[o + 5] };
  }

  /** Pull of body i on a point, with the fade that bounds its reach. Adds into out. */
  pull(i, v, x, y, out) {
    const b = this.bodies[i], o = i * STRIDE;
    const dx = v[o] - x, dy = v[o + 1] - y;
    let d = Math.sqrt(dx * dx + dy * dy);
    let fade = 1;
    if (!b.isStar) {
      if (d >= b.cutoff) return;
      const from = b.cutoff * 0.7;
      if (d > from) fade = 1 - smooth((d - from) / (b.cutoff - from));
    }
    if (d < b.R) d = b.R;
    const f = (b.mu * fade) / (d * d * d);
    out.ax += dx * f; out.ay += dy * f;
  }

  /** How completely body b's own frame takes over at distance d: 1 deep inside, 0 outside. */
  hold(b, d) {
    if (d >= b.soi) return 0;
    return d <= b.soiIn ? 1 : 1 - smooth((d - b.soiIn) / (b.soi - b.soiIn));
  }

  /** Acceleration on a coasting ship. Writes into out = {ax, ay}. */
  accel(t, x, y, vx, vy, out) {
    const v = this.stateAt(t);
    out.ax = 0; out.ay = 0;
    for (let i = 0; i < this.bodies.length; i++) this.pull(i, v, x, y, out);
    // Near a planet only the planet and its moons act (riding along with the planet);
    // near a moon only the moon does. Planets come before their moons in the list.
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      if (b.isStar) continue;
      const o = i * STRIDE, d = Math.hypot(v[o] - x, v[o + 1] - y);
      const w = this.hold(b, d);
      if (w > 0) {
        const local = this.local;
        local.ax = v[o + 4]; local.ay = v[o + 5];
        this.pull(i, v, x, y, local);
        for (const m of b.moons) this.pull(m, v, x, y, local);
        out.ax += (local.ax - out.ax) * w;
        out.ay += (local.ay - out.ay) * w;
      }
      if (b.atmo && d < b.R + b.atmo) {
        const k = this.airDensity(b, d) * 0.9;
        out.ax -= k * (vx - v[o + 2]); out.ay -= k * (vy - v[o + 3]);
      }
    }
    return out;
  }

  airDensity(b, d) {
    const k = 1 - (d - b.R) / b.atmo;
    return k <= 0 ? 0 : k * k;
  }

  /** Index of the body whose sphere of influence the point is deepest inside (moon > planet > star). */
  dominant(t, x, y, previous = -1) {
    const v = this.stateAt(t);
    let best = -1, bestSoi = Infinity, star = 0, starPull = 0;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i], d = hypot(v[i * STRIDE] - x, v[i * STRIDE + 1] - y);
      if (b.isStar) {
        const pull = b.mu / (d * d);
        if (pull > starPull) { starPull = pull; star = i; }
        continue;
      }
      const limit = b.soi * (i === previous ? 0.92 : 0.85); // hysteresis: the reference never flickers
      if (d < limit && b.soi < bestSoi) { best = i; bestSoi = b.soi; }
    }
    return best >= 0 ? best : star;
  }

  /** The body whose surface is closest. */
  nearest(t, x, y) {
    const v = this.stateAt(t);
    let best = 0, bestAlt = Infinity;
    for (let i = 0; i < this.bodies.length; i++) {
      const alt = hypot(v[i * STRIDE] - x, v[i * STRIDE + 1] - y) - this.bodies[i].R;
      if (alt < bestAlt) { best = i; bestAlt = alt; }
    }
    return { index: best, alt: bestAlt };
  }

  /** State of a free-flying object (pod, probe, whale, comet). */
  objectAt(o, t) {
    const c = o.parent >= 0 ? this.body(o.parent, t) : { x: 0, y: 0, vx: 0, vy: 0 };
    if (!o.ecc) {
      const a = o.phase + o.n * t, rx = o.orbitR * Math.cos(a), ry = o.orbitR * Math.sin(a);
      return { x: c.x + rx, y: c.y + ry, vx: c.vx - ry * o.n, vy: c.vy + rx * o.n };
    }
    // Eccentric orbit: solve Kepler's equation.
    const M = (o.phase + o.n * t) % TAU, e = o.ecc;
    let E = M;
    for (let k = 0; k < 8; k++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    const a = o.orbitR, q = a * Math.sqrt(1 - e * e), dE = o.n / (1 - e * Math.cos(E));
    const px = a * (Math.cos(E) - e), py = q * Math.sin(E);
    const pvx = -a * Math.sin(E) * dE, pvy = q * Math.cos(E) * dE;
    const cw = Math.cos(o.tilt), sw = Math.sin(o.tilt);
    return {
      x: c.x + px * cw - py * sw, y: c.y + px * sw + py * cw,
      vx: c.vx + pvx * cw - pvy * sw, vy: c.vy + pvx * sw + pvy * cw,
    };
  }

  rockAt(belt, r, t) {
    const c = belt.parent >= 0 ? this.body(belt.parent, t) : { x: 0, y: 0, vx: 0, vy: 0 };
    const a = r.phase + r.n * t, rx = r.r * Math.cos(a), ry = r.r * Math.sin(a);
    return { x: c.x + rx, y: c.y + ry, vx: c.vx - ry * r.n, vy: c.vy + rx * r.n };
  }
}
