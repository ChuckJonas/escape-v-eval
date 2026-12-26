// The ship: RCS rotation, stabilizer, main engine, takeoff, coasting and contact.
import { SHIP_R, SPOOL_UP, SPOOL_DOWN, STAB_DELAY } from '../config.js';
import { clamp, hypot, wrapAngle } from '../util.js';
import { Path, rk4, findHit } from './path.js';

export class Ship {
  constructor(sys, t = 0) {
    this.sys = sys;
    this.t = t;
    this.x = this.y = this.vx = this.vy = 0;
    this.angle = -Math.PI / 2; // heading; screen coordinates, so "up" is -90°
    this.omega = 0;
    this.power = 0;            // main engine 0..1
    this.rcs = 0;              // -1 / 0 / +1: direction of RCS torque, for the flames
    this.landed = null;        // {body, angle}
    this.path = null;
    this.sinceTurn = 1;
    this.dom = 0;              // body of strongest influence
    this.burnX = this.burnY = 0; // engine Δv not yet seen by the navigator
  }

  placeLanded(body, angle) {
    this.landed = { body, angle };
    this.angle = angle;
    this.omega = 0;
    this.power = 0;
    this.path = null;
    this.followBody();
    this.dom = body;
  }

  placeFlying(x, y, vx, vy) {
    Object.assign(this, { x, y, vx, vy, landed: null, path: null });
    this.dom = this.sys.dominant(this.t, x, y);
  }

  followBody() {
    const { body, angle } = this.landed;
    const b = this.sys.body(body, this.t), r = this.sys.bodies[body].R + SHIP_R;
    this.x = b.x + r * Math.cos(angle);
    this.y = b.y + r * Math.sin(angle);
    this.vx = b.vx; this.vy = b.vy;
  }

  /** Velocity relative to the dominant body (the star counts as the system frame). */
  relative(index = this.dom) {
    const b = this.sys.body(index, this.t), R = this.sys.bodies[index].R;
    const dx = this.x - b.x, dy = this.y - b.y, d = hypot(dx, dy);
    const vx = this.vx - b.vx, vy = this.vy - b.vy;
    const ux = dx / d, uy = dy / d;
    return { dx, dy, d, ux, uy, vx, vy, speed: hypot(vx, vy), alt: d - R - SHIP_R, vr: vx * ux + vy * uy, vt: vx * -uy + vy * ux };
  }

  /** Heading that "prograde" (sign +1) or "retrograde" (-1) means right now. */
  travelAngle(sign) {
    const r = this.relative();
    if (r.speed < 0.5) return this.angle; // standing still has no direction: stay put
    return Math.atan2(r.vy * sign, r.vx * sign);
  }

  /** Angle away from the local vertical. */
  tilt() {
    const r = this.relative();
    return Math.abs(wrapAngle(this.angle - Math.atan2(r.uy, r.ux)));
  }

  /**
   * ctrl: {turn:-1|0|1, hold:0|1|-1, throttle:0..1, aim:angle|null, stab:bool}
   * perf: {thrust, spin, turnRate}
   * dt is real time, warp scales the simulation. Controls act in real time, so they
   * are never stronger under warp. Returns null, {type:'takeoff'} or {type:'hit', hit}.
   */
  tick(dt, warp, ctrl, perf) {
    const hasFuel = ctrl.fuel > 0;
    const want = hasFuel ? ctrl.throttle : 0;
    this.power = want > this.power
      ? Math.min(want, this.power + dt / SPOOL_UP)
      : Math.max(want, this.power - dt / SPOOL_DOWN);
    this.rotate(dt, ctrl, perf);
    const simDt = dt * warp;
    if (this.landed) return this.tickLanded(simDt, perf);

    const before = { t: this.t, x: this.x, y: this.y, vx: this.vx, vy: this.vy };
    let hit = null;
    if (this.power > 0) {
      // Under thrust: integrate directly, the old path is no longer true.
      const a = (this.power * perf.thrust) / warp;
      const tx = Math.cos(this.angle) * a, ty = Math.sin(this.angle) * a;
      this.burnX += tx * simDt; this.burnY += ty * simDt;
      const steps = Math.ceil(simDt / (1 / 90));
      const s = { ...before };
      for (let i = 0; i < steps && !hit; i++) {
        const prev = { ...s };
        rk4(this.sys, s, simDt / steps, tx, ty);
        hit = findHit(this.sys, prev, s);
      }
      Object.assign(this, s);
      this.path = null;
    } else {
      this.path ||= new Path(this.sys, before);
      const imp = this.path.impact;
      const t = this.t + simDt;
      if (imp && imp.t <= t) { hit = imp; this.path.sample(imp.t, this); }
      else this.path.sample(t, this);
      this.path.trim(this.t);
    }
    this.dom = this.sys.dominant(this.t, this.x, this.y, this.dom);
    if (hit) {
      this.t = hit.t;
      this.path = null;
      return { type: 'hit', hit };
    }
    return null;
  }

  tickLanded(simDt, perf) {
    const { body } = this.landed, b = this.sys.bodies[body];
    this.t += simDt;
    this.followBody();
    const g = b.mu / (b.R * b.R);
    // The ship stays on its legs until the engine can actually lift it.
    if (this.power * perf.thrust > g * 1.08) {
      const n = { x: Math.cos(this.landed.angle), y: Math.sin(this.landed.angle) };
      this.x += n.x * 0.05; this.y += n.y * 0.05;
      this.landed = null;
      this.path = null;
      this.tookOffAt = this.t;
      return { type: 'takeoff' };
    }
    return null;
  }

  rotate(dt, ctrl, perf) {
    let want = null; // desired spin, or null to leave it alone
    if (this.landed) { this.omega = 0; this.rcs = 0; this.angle = this.landed.angle; return; }
    if (ctrl.turn) {
      this.sinceTurn = 0;
      want = ctrl.turn * perf.spin;
    } else if (ctrl.hold || ctrl.aim !== null) {
      this.sinceTurn = 1;
      const goal = ctrl.aim !== null ? ctrl.aim : this.travelAngle(ctrl.hold);
      const err = wrapAngle(goal - this.angle);
      // Fastest approach that can still stop on the heading.
      const lim = Math.min(perf.spin, Math.sqrt(2 * perf.turnAccel * Math.abs(err)) * 0.8, Math.abs(err) * 7);
      want = Math.sign(err) * lim;
    } else {
      this.sinceTurn += dt;
      if (ctrl.stab && this.sinceTurn > STAB_DELAY) want = 0;
    }
    this.rcs = 0;
    if (want !== null) {
      const diff = want - this.omega, step = perf.turnAccel * dt;
      this.omega += clamp(diff, -step, step);
      if (Math.abs(diff) > 0.04) this.rcs = Math.sign(diff);
    }
    this.angle = wrapAngle(this.angle + this.omega * dt);
  }
}
