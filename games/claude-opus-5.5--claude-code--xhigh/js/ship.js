/* Escape-V — the ship: attitude control (RCS, stabilizer, prograde/retrograde
 * hold, autopilot), engine and fuel (rocket equation), landing and takeoff.
 * Everything acts through forces and torques; nothing sets speed or position
 * except the physics step (and the landed state, where the ship rides on the
 * body it stands on). */
(function (EV) {
  'use strict';
  const CFG = EV.CFG;
  const H = CFG.H;
  const P = EV.Physics;
  const { wrapAngle, clamp } = EV.U;
  const { surfaceR } = EV.Universe;

  class Ship {
    constructor(installed) {
      this.installed = installed || [];
      this.stats = EV.Upgrades.computeStats(this.installed);
      this.st = { x: 0, y: 0, vx: 0, vy: 0, gx: 0, gy: 0, dom: -1, planet: -1 };
      this.prev = { x: 0, y: 0, angle: 0 };
      this.angle = Math.PI / 2;      // nose direction, radians, CCW from +x
      this.omega = 0;                // rad/s
      this.alpha = 0;                // RCS angular acceleration this step (for visuals)
      this.power = 0;                // 0..1 engine power
      this.fuel = this.stats.fuelCap;
      this.hull = this.stats.hullMax;
      this.cargo = 0;                // tonnes of mission cargo aboard
      this.stab = true;
      this.sinceTurn = 99;
      this.landed = null;            // {body, ang, settle}
      this.dead = false;
      this.auto = null;              // autopilot mode string or null
      this.autoInfo = '';
      this.heat = 0;                 // 0..: heat flux relative to safe
      this.rad = 0;                  // radiation dps this step
      this.thrusting = false;
    }

    refit(installed) {
      const fuelFrac = this.fuel / this.stats.fuelCap;
      const hullLost = this.stats.hullMax - this.hull;
      this.installed = installed;
      this.stats = EV.Upgrades.computeStats(installed);
      this.fuel = Math.min(this.stats.fuelCap, fuelFrac * this.stats.fuelCap);
      this.hull = Math.max(1, this.stats.hullMax - hullLost);
    }

    get dryMass() { return this.stats.dryMass + this.cargo; }
    get mass() { return this.dryMass + this.fuel; }
    get deltaV() { return this.stats.ve * Math.log(this.mass / this.dryMass); }
    get maxAccel() { return this.stats.thrust / this.mass; }

    /** Places the ship landed on body b at body-frame angle ang. */
    landOn(world, b, ang, n) {
      this.landed = { body: b, ang, settle: 0 };
      this.omega = 0;
      this.power = 0;
      this.syncLanded(world, n);
      this.angle = P.surfaceNormal(world.sys.bodies[b], ang);
      this.prev.x = this.st.x; this.prev.y = this.st.y; this.prev.angle = this.angle;
    }

    /** Puts the landed ship on its body's surface at step n. */
    syncLanded(world, n) {
      const L = this.landed;
      const b = world.sys.bodies[L.body];
      const o = world.eph.slot(n);
      const r = surfaceR(b, L.ang) + CFG.SHIP.contact + 0.02;
      const st = this.st;
      st.x = world.eph.X[o + L.body] + r * Math.cos(L.ang);
      st.y = world.eph.Y[o + L.body] + r * Math.sin(L.ang);
      const v = P.bodyVel(world.sys, L.body, n * H, { x: 0, y: 0 });
      st.vx = v.x; st.vy = v.y;
      const g = world.accel(st.x, st.y, n, {});
      st.gx = g.ax; st.gy = g.ay; st.dom = g.dom; st.planet = g.planet;
    }

    /** Velocity relative to the guidance reference frame (smoothly blended across SOI edges). */
    refVelocity(world, n, out) {
      const st = this.st;
      const sys = world.sys;
      const t = n * H;
      let vx = 0, vy = 0;
      if (st.planet >= 0) {
        const o = world.eph.slot(n);
        const p = st.planet;
        const dp = Math.hypot(st.x - world.eph.X[o + p], st.y - world.eph.Y[o + p]);
        const wP = P.soiWeight(dp, sys.bodies[p].soi);
        const vp = P.bodyVel(sys, p, t, { x: 0, y: 0 });
        let fx = vp.x, fy = vp.y;
        if (st.dom >= 0 && st.dom !== p) {
          const m = st.dom;
          const dm = Math.hypot(st.x - world.eph.X[o + m], st.y - world.eph.Y[o + m]);
          const wM = P.soiWeight(dm, sys.bodies[m].soi);
          const vm = P.bodyVel(sys, m, t, { x: 0, y: 0 });
          fx = fx + (vm.x - fx) * wM; fy = fy + (vm.y - fy) * wM;
        }
        vx = fx * wP; vy = fy * wP;
      }
      out.x = st.vx - vx; out.y = st.vy - vy;
      return out;
    }

    /** Attitude control for one step. input: {left,right,pro,retro}; refV: reference velocity. */
    attitude(input, refV) {
      const amax = this.stats.rcsAccel;
      let alpha = 0;
      const turning = input.left !== input.right;
      if (turning) {
        alpha = input.left ? amax : -amax;
        this.sinceTurn = 0;
      } else {
        this.sinceTurn += H;
        let holdAngle = null;
        if ((input.pro || input.retro) && Math.hypot(refV.x, refV.y) > 0.05) {
          holdAngle = Math.atan2(refV.y, refV.x) + (input.retro && !input.pro ? Math.PI : 0);
        } else if (this.autoAngle !== null && this.autoAngle !== undefined) {
          holdAngle = this.autoAngle;
        }
        if (holdAngle !== null) {
          alpha = this.pointAt(holdAngle, amax);
        } else if (this.stab && this.sinceTurn >= CFG.SHIP.stabDelay) {
          if (Math.abs(this.omega) < 0.002) { this.omega = 0; alpha = 0; } else alpha = clamp(-this.omega / H, -amax, amax);
        }
      }
      if (this.landed) { alpha = 0; this.omega = 0; }
      this.alpha = alpha;
      this.omega += alpha * H;
      this.angle = wrapAngle(this.angle + this.omega * H);
    }

    /** Torque-limited, time-optimal-ish controller to hold a heading. */
    pointAt(target, amax) {
      const err = wrapAngle(target - this.angle);
      const a = amax * 0.85;
      let wDes = Math.sign(err) * Math.sqrt(2 * a * Math.abs(err));
      if (Math.abs(err) < 0.03) wDes = err * 6;
      return clamp((wDes - this.omega) / H, -amax, amax);
    }

    /** Engine power for one step (power builds while held, cuts on release). */
    engine(on) {
      if (on && this.fuel > 0) this.power = Math.min(1, this.power + H / CFG.SHIP.powerRamp);
      else this.power = 0;
      this.thrusting = this.power > 0;
      return this.power;
    }

    /** Thrust acceleration vector this step, and burns the fuel. */
    thrustAccel(out) {
      if (this.power <= 0) { out.x = 0; out.y = 0; return out; }
      const F = this.stats.thrust * this.power;
      const a = F / this.mass;
      out.x = Math.cos(this.angle) * a;
      out.y = Math.sin(this.angle) * a;
      this.fuel = Math.max(0, this.fuel - (F / this.stats.ve) * H);
      return out;
    }

    /** Landing assessment for a touchdown at relative speed and tilt (deg). */
    assessTouchdown(speed, tiltDeg) {
      const s = this.stats;
      const Lc = CFG.LANDING;
      if (speed > s.fatalSpeed) return { verdict: 'fatal', damage: Infinity };
      let damage = 0;
      if (speed > s.safeSpeed) damage += (speed - s.safeSpeed) * Lc.damagePerMs;
      if (tiltDeg > s.safeTilt) damage += (tiltDeg - s.safeTilt) * Lc.damagePerDeg * Math.min(1, 0.4 + speed / s.safeSpeed);
      if (damage >= this.hull) return { verdict: 'fatal', damage };
      return { verdict: damage > 0 ? 'risky' : 'safe', damage };
    }
  }

  EV.Ship = Ship;
})(window.EV = window.EV || {});
