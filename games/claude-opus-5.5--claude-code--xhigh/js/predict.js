/* Escape-V — trajectory prediction.
 * Integrates a coasting copy of the ship with exactly the same step function
 * and body positions as the live ship. While the ship coasts, the stored path
 * stays valid: each frame only the consumed head is dropped and the tail is
 * extended. Any thrust, landing or collision changes the ship state, which no
 * longer matches the stored point, and the path is recomputed from scratch. */
(function (EV) {
  'use strict';
  const CFG = EV.CFG;
  const H = CFG.H;
  const Ph = EV.Physics;

  class Predictor {
    constructor(world, cap) {
      this.world = world;
      this.cap = cap;
      this.px = new Float64Array(cap);
      this.py = new Float64Array(cap);
      this.vx = new Float64Array(cap);
      this.vy = new Float64Array(cap);
      this.dom = new Int16Array(cap);
      this.n0 = -1;            // absolute step of the first point (the ship's step)
      this.len = 0;            // number of valid points
      this.end = { x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, dom: -1, planet: -1 };
      this.done = false;       // reached an impact or left the system
      this.impact = null;
      this.version = 0;        // bumps on every reset
    }

    /** Re-anchors on the ship at step n; recomputes only if the ship left the path. */
    sync(ship, n) {
      if (ship.landed) { this.clear(n); return; }
      const st = ship.st;
      if (this.n0 >= 0 && n >= this.n0 && n < this.n0 + this.len) {
        const i = n % this.cap;
        if (this.px[i] === st.x && this.py[i] === st.y && this.vx[i] === st.vx && this.vy[i] === st.vy) {
          this.len -= n - this.n0;
          this.n0 = n;
          return;
        }
      }
      this.reset(st, n);
    }

    clear(n) {
      this.n0 = n; this.len = 0; this.done = true; this.impact = null; this.version++;
    }

    reset(st, n) {
      const e = this.end;
      e.x = st.x; e.y = st.y; e.vx = st.vx; e.vy = st.vy; e.gx = st.gx; e.gy = st.gy; e.dom = st.dom; e.planet = st.planet;
      this.n0 = n;
      this.len = 1;
      const i = n % this.cap;
      this.px[i] = st.x; this.py[i] = st.y; this.vx[i] = st.vx; this.vy[i] = st.vy; this.dom[i] = st.dom;
      this.done = false;
      this.impact = null;
      this.version++;
    }

    /** Integrates up to `budget` more steps, until `horizonSteps` points or an end event. */
    extend(budget, horizonSteps) {
      if (this.len === 0) return;
      const w = this.world;
      const e = this.end;
      const cap = this.cap;
      const lostR = w.sys.edgeR * CFG.STELLAR.lostFactor;
      const lostR2 = lostR * lostR;
      const limit = Math.min(horizonSteps, cap - 64);
      while (!this.done && this.len < limit && budget-- > 0) {
        const k = this.n0 + this.len - 1;
        Ph.step(w, e, k, 0, 0);
        const k1 = k + 1;
        const i = k1 % cap;
        this.px[i] = e.x; this.py[i] = e.y; this.vx[i] = e.vx; this.vy[i] = e.vy; this.dom[i] = e.dom;
        this.len++;
        const c = w.contact(e.x, e.y, k1, e.planet, CFG.SHIP.contact);
        if (c >= 0) { this.done = true; this.impact = this._impact(c, k1, e); break; }
        const rh = w.rockHit(e.x, e.y, k1);
        if (rh) { this.done = true; this.impact = this._rockImpact(rh, k1, e); break; }
        if (e.x * e.x + e.y * e.y > lostR2) { this.done = true; break; }
      }
    }

    _impact(c, k, e) {
      const w = this.world;
      const b = w.sys.bodies[c];
      const o = w.eph.slot(k);
      const dx = e.x - w.eph.X[o + c], dy = e.y - w.eph.Y[o + c];
      const ang = Math.atan2(dy, dx);
      const vb = Ph.bodyVel(w.sys, c, k * H, { x: 0, y: 0 });
      const rvx = e.vx - vb.x, rvy = e.vy - vb.y;
      const normal = b.terrain ? Ph.surfaceNormal(b, ang) : ang;
      return {
        body: c, step: k, ang, normal, kind: 'body',
        speed: Math.hypot(rvx, rvy),
        vn: -(rvx * Math.cos(normal) + rvy * Math.sin(normal)),
      };
    }

    _rockImpact(rh, k, e) {
      const belt = this.world.sys.belts[rh.belt];
      const rock = belt.rocks[rh.rock];
      const a = rock.ang + belt.omega * k * H;
      const rvx = e.vx + belt.omega * rock.r * Math.sin(a);
      const rvy = e.vy - belt.omega * rock.r * Math.cos(a);
      return { kind: 'rock', belt: rh.belt, rock: rh.rock, step: k, speed: Math.hypot(rvx, rvy), body: -1 };
    }

    /** Point index helpers for consumers. */
    at(k) { return k % this.cap; }
    get lastStep() { return this.n0 + this.len - 1; }
    seconds() { return (this.len - 1) * H; }
  }

  EV.Predictor = Predictor;
})(window.EV = window.EV || {});
