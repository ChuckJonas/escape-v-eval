/* Escape-V — the gravity model.
 *
 * Bodies ride fixed circular orbits ("rails"), so their position is an exact
 * function of time. The ship is integrated with a fixed-step leapfrog
 * (kick-drift-kick, symplectic: orbits do not decay or grow).
 *
 * Gravity on the ship:
 *   - In open space it is the true sum over every body (stars, planets, moons).
 *   - Inside a body's sphere of influence (SOI) the tidal pull of everything
 *     outside that body is smoothly faded out: the ship feels the body's own
 *     gravity plus exactly the acceleration the body itself has on its rails.
 *     Relative to the body the motion is then a clean two-body orbit, so
 *     parking orbits stay stable even though this compact solar system has
 *     very short years. The fade (75%..100% of the SOI radius) keeps every
 *     path smooth. This is the one deliberate departure from Newton.
 *
 * Both the live ship and the trajectory predictor call the same step function
 * with the same body positions, so a coasting ship follows its predicted path
 * to the last bit. */
(function (EV) {
  'use strict';
  const CFG = EV.CFG;
  const H = CFG.H;
  const { surfaceR } = EV.Universe;

  /** Ring-buffer cache of body positions per physics step. */
  class Ephemeris {
    constructor(sys, cap) {
      this.sys = sys;
      this.nb = sys.bodies.length;
      this.cap = cap;
      this.X = new Float64Array(cap * this.nb);
      this.Y = new Float64Array(cap * this.nb);
      this.stepOf = new Float64Array(cap).fill(-1);
    }

    /** Offset into X/Y for step n (computing it on first use). */
    slot(n) {
      const s = n % this.cap;
      if (this.stepOf[s] !== n) this._fill(n, s);
      return s * this.nb;
    }

    _fill(n, s) {
      const t = n * H;
      const o = s * this.nb;
      const X = this.X;
      const Y = this.Y;
      const bodies = this.sys.bodies;
      for (let i = 0; i < this.nb; i++) {
        const b = bodies[i];
        let px = 0;
        let py = 0;
        if (b.parent >= 0) { px = X[o + b.parent]; py = Y[o + b.parent]; }
        if (b.dist > 0) {
          const a = b.phase + b.omega * t;
          X[o + i] = px + b.dist * Math.cos(a);
          Y[o + i] = py + b.dist * Math.sin(a);
        } else {
          X[o + i] = px;
          Y[o + i] = py;
        }
      }
      this.stepOf[s] = n;
    }

    /** Rails acceleration of body i at slot offset o (no trig needed). */
    accelOf(i, o, out) {
      const b = this.sys.bodies[i];
      let ax = 0;
      let ay = 0;
      if (b.parent >= 0) {
        this.accelOf(b.parent, o, out);
        ax = out.x; ay = out.y;
      }
      if (b.dist > 0) {
        const w2 = b.omega * b.omega;
        const px = b.parent >= 0 ? this.X[o + b.parent] : 0;
        const py = b.parent >= 0 ? this.Y[o + b.parent] : 0;
        ax -= w2 * (this.X[o + i] - px);
        ay -= w2 * (this.Y[o + i] - py);
      }
      out.x = ax; out.y = ay;
      return out;
    }

    invalidate() { this.stepOf.fill(-1); }
  }

  /** Exact position and velocity of every body at any time t (rendering, landed ship). */
  function bodiesAt(sys, t, P) {
    const n = sys.bodies.length;
    if (!P || P.x.length !== n) P = { x: new Float64Array(n), y: new Float64Array(n), vx: new Float64Array(n), vy: new Float64Array(n) };
    for (let i = 0; i < n; i++) {
      const b = sys.bodies[i];
      let px = 0, py = 0, pvx = 0, pvy = 0;
      if (b.parent >= 0) { px = P.x[b.parent]; py = P.y[b.parent]; pvx = P.vx[b.parent]; pvy = P.vy[b.parent]; }
      if (b.dist > 0) {
        const a = b.phase + b.omega * t;
        const c = Math.cos(a), s = Math.sin(a);
        P.x[i] = px + b.dist * c;
        P.y[i] = py + b.dist * s;
        P.vx[i] = pvx - b.omega * b.dist * s;
        P.vy[i] = pvy + b.omega * b.dist * c;
      } else {
        P.x[i] = px; P.y[i] = py; P.vx[i] = pvx; P.vy[i] = pvy;
      }
    }
    return P;
  }

  /** Velocity of body i at time t. */
  function bodyVel(sys, i, t, out) {
    const b = sys.bodies[i];
    let vx = 0, vy = 0;
    if (b.parent >= 0) { bodyVel(sys, b.parent, t, out); vx = out.x; vy = out.y; }
    if (b.dist > 0) {
      const a = b.phase + b.omega * t;
      vx -= b.omega * b.dist * Math.sin(a);
      vy += b.omega * b.dist * Math.cos(a);
    }
    out.x = vx; out.y = vy;
    return out;
  }

  /** SOI weight: 1 inside the core, smooth fade to 0 at the SOI radius. */
  function soiWeight(d, soi) {
    const core = soi * CFG.SOI_CORE;
    if (d <= core) return 1;
    if (d >= soi) return 0;
    const t = (soi - d) / (soi - core);
    return t * t * (3 - 2 * t);
  }

  /** The world the ship moves through: system + ephemeris + force model. */
  class World {
    constructor(sys, cacheSteps) {
      this.sys = sys;
      this.eph = new Ephemeris(sys, cacheSteps);
      const B = sys.bodies;
      this.nb = B.length;
      this.mu = Float64Array.from(B, (b) => b.mu);
      this.R2 = Float64Array.from(B, (b) => b.R * b.R);
      this.soi = Float64Array.from(B, (b) => b.soi);
      this.soi2 = Float64Array.from(B, (b) => b.soi * b.soi);
      this.rMax = Float64Array.from(B, (b) => b.R + (b.terrain ? b.terrain.max : 0));
      this.planets = sys.planets.slice();
      this.stars = sys.stars.slice();
      this.children = B.map((b) => b.children.slice());
      this._a = { x: 0, y: 0 };
    }

    /** Gravity on the ship at (x,y) at step n. Writes out.ax, out.ay, out.dom, out.planet. */
    accel(x, y, n, out) {
      const eph = this.eph;
      const o = eph.slot(n);
      const X = eph.X, Y = eph.Y, mu = this.mu;
      let p = -1, dp = 0;
      const planets = this.planets;
      for (let j = 0; j < planets.length; j++) {
        const i = planets[j];
        const dx = x - X[o + i], dy = y - Y[o + i];
        const d2 = dx * dx + dy * dy;
        if (d2 < this.soi2[i]) { p = i; dp = Math.sqrt(d2); break; }
      }
      const wP = p >= 0 ? soiWeight(dp, this.soi[p]) : 0;
      let ax = 0, ay = 0;
      if (wP < 1) {
        // open space: true n-body gravity (softened inside a body, where the ship would already have hit it)
        for (let i = 0; i < this.nb; i++) {
          const dx = X[o + i] - x, dy = Y[o + i] - y;
          let d2 = dx * dx + dy * dy;
          if (d2 < this.R2[i]) d2 = this.R2[i];
          const inv = mu[i] / (d2 * Math.sqrt(d2));
          ax += dx * inv; ay += dy * inv;
        }
      }
      let dom = -1, moon = -1;
      if (p >= 0) {
        // planet frame: planet gravity + the planet's own rails acceleration
        const A = eph.accelOf(p, o, this._a);
        let pax = A.x, pay = A.y;
        {
          const dx = X[o + p] - x, dy = Y[o + p] - y;
          let d2 = dx * dx + dy * dy;
          if (d2 < this.R2[p]) d2 = this.R2[p];
          const inv = mu[p] / (d2 * Math.sqrt(d2));
          pax += dx * inv; pay += dy * inv;
        }
        // moons pull only inside their own SOI (patched-conic style), so orbits
        // below a moon's sphere are clean, closed ellipses
        let wM = 0, gmx = 0, gmy = 0;
        const ch = this.children[p];
        for (let j = 0; j < ch.length; j++) {
          const m = ch[j];
          const dx = X[o + m] - x, dy = Y[o + m] - y;
          let d2 = dx * dx + dy * dy;
          if (d2 >= this.soi2[m]) continue;
          const dm = Math.sqrt(d2);
          if (d2 < this.R2[m]) d2 = this.R2[m];
          const inv = mu[m] / (d2 * Math.sqrt(d2));
          moon = m; wM = soiWeight(dm, this.soi[m]); gmx = dx * inv; gmy = dy * inv;
          break;
        }
        if (moon >= 0 && wM > 0) {
          // moon frame: moon gravity + moon rails acceleration
          const AM = eph.accelOf(moon, o, this._a);
          pax = wM * (AM.x + gmx) + (1 - wM) * pax;
          pay = wM * (AM.y + gmy) + (1 - wM) * pay;
        }
        ax = wP * pax + (1 - wP) * ax;
        ay = wP * pay + (1 - wP) * ay;
        dom = moon >= 0 ? moon : p;
      }
      out.ax = ax; out.ay = ay; out.dom = dom; out.planet = p;
      return out;
    }

    /** Body the point touches at step n (stars, current planet and its moons), or -1. */
    contact(x, y, n, planet, pad) {
      const o = this.eph.slot(n);
      const X = this.eph.X, Y = this.eph.Y;
      for (let j = 0; j < this.stars.length; j++) {
        const i = this.stars[j];
        const dx = x - X[o + i], dy = y - Y[o + i];
        const rr = this.sys.bodies[i].R + pad;
        if (dx * dx + dy * dy < rr * rr) return i;
      }
      if (planet < 0) return -1;
      if (this._touch(planet, x, y, o, pad)) return planet;
      const ch = this.children[planet];
      for (let j = 0; j < ch.length; j++) if (this._touch(ch[j], x, y, o, pad)) return ch[j];
      return -1;
    }

    _touch(i, x, y, o, pad) {
      const dx = x - this.eph.X[o + i], dy = y - this.eph.Y[o + i];
      const lim = this.rMax[i] + pad;
      const d2 = dx * dx + dy * dy;
      if (d2 > lim * lim) return false;
      const b = this.sys.bodies[i];
      return Math.sqrt(d2) < surfaceR(b, Math.atan2(dy, dx)) + pad;
    }

    /** First live asteroid hit at step n, as {belt, rock} or null. */
    rockHit(x, y, n) {
      const belts = this.sys.belts;
      if (!belts.length) return null;
      const t = n * H;
      for (let j = 0; j < belts.length; j++) {
        const r = EV.Universe.beltHit(belts[j], x, y, t, 3);
        if (r >= 0) return { belt: j, rock: r };
      }
      return null;
    }

    /** Body index whose frame the guidance uses at (x,y,n): moon, planet, or -1 (barycentre). */
    dominant(x, y, n) { return this.accel(x, y, n, this._tmp || (this._tmp = {})).dom; }
  }

  /** One leapfrog step of a ship state from step n to n+1 with a constant thrust acceleration.
   *  st = {x,y,vx,vy,gx,gy,dom,planet}; (gx,gy) is gravity at (x,y,n). */
  const _g = { ax: 0, ay: 0, dom: -1, planet: -1 };
  function step(world, st, n, tax, tay) {
    const hh = H * 0.5;
    st.vx += (st.gx + tax) * hh;
    st.vy += (st.gy + tay) * hh;
    st.x += st.vx * H;
    st.y += st.vy * H;
    world.accel(st.x, st.y, n + 1, _g);
    st.gx = _g.ax; st.gy = _g.ay; st.dom = _g.dom; st.planet = _g.planet;
    st.vx += (st.gx + tax) * hh;
    st.vy += (st.gy + tay) * hh;
  }

  /** Exact inverse of step(): takes a state at step n back to n-1 (time-symmetric leapfrog). */
  function stepBack(world, st, n) {
    const hh = H * 0.5;
    st.vx -= st.gx * hh;
    st.vy -= st.gy * hh;
    st.x -= st.vx * H;
    st.y -= st.vy * H;
    world.accel(st.x, st.y, n - 1, _g);
    st.gx = _g.ax; st.gy = _g.ay; st.dom = _g.dom; st.planet = _g.planet;
    st.vx -= st.gx * hh;
    st.vy -= st.gy * hh;
  }

  /** Surface normal angle of body b at body-frame angle ang (from the terrain slope). */
  function surfaceNormal(b, ang) {
    const e = 0.002;
    const r = surfaceR(b, ang);
    const dr = (surfaceR(b, ang + e) - surfaceR(b, ang - e)) / (2 * e);
    // tangent = dr*(cos,sin) + r*(-sin,cos); outward normal = tangent rotated -90deg
    const c = Math.cos(ang), s = Math.sin(ang);
    const tx = dr * c - r * s, ty = dr * s + r * c;
    return Math.atan2(-tx, ty);
  }

  /** Osculating two-body orbit of relative state (rx,ry,vx,vy) around mu. */
  function orbitElements(rx, ry, vx, vy, mu) {
    const r = Math.hypot(rx, ry);
    const v2 = vx * vx + vy * vy;
    const h = rx * vy - ry * vx;
    const E = v2 / 2 - mu / r;
    const rv = rx * vx + ry * vy;
    const ex = ((v2 - mu / r) * rx - rv * vx) / mu;
    const ey = ((v2 - mu / r) * ry - rv * vy) / mu;
    const e = Math.hypot(ex, ey);
    const a = E < 0 ? -mu / (2 * E) : Infinity;
    const p = (h * h) / mu;
    const rp = p / (1 + e);
    const ra = e < 1 ? p / (1 - e) : Infinity;
    const T = e < 1 ? 2 * Math.PI * Math.sqrt(a * a * a / mu) : Infinity;
    const vinf = E > 0 ? Math.sqrt(2 * E) : 0;
    return { r, h, E, e, ex, ey, a, rp, ra, T, vinf, argp: Math.atan2(ey, ex) };
  }

  /** Direction of the outgoing asymptote of a hyperbolic orbit (radians), or null. */
  function escapeDirection(el) {
    if (el.e <= 1) return null;
    const thInf = Math.acos(-1 / el.e);
    return el.argp + (el.h >= 0 ? thInf : -thInf);
  }

  EV.Physics = { H, Ephemeris, World, step, stepBack, bodiesAt, bodyVel, soiWeight, surfaceNormal, orbitElements, escapeDirection };
})(window.EV = window.EV || {});
