/**
 * Coast predictor. It answers "where does the ship go if the player does nothing?"
 *
 * It runs the very same integrator as the flight. A coasting ship therefore follows the
 * predicted path exactly, and arrives at each point at the time the path shows. The path
 * is built incrementally inside a per-frame time budget, and it is reused frame to frame:
 * while the ship coasts, the stored path stays valid and only grows at the far end.
 */

import { SIM, UNIVERSE } from '../core/config.js';
import { findContact, gateCrossed, judgeTouchdown, tiltDegrees } from './physics.js';

const CAPACITY = 2 * Math.ceil(SIM.HORIZON_SENSORS / SIM.STEP) + 64;

export class Predictor {
  /** @param {import('./physics.js').Integrator} integ shared integrator (same as the flight) */
  constructor(integ) {
    this.integ = integ;
    this.px = new Float64Array(CAPACITY);
    this.py = new Float64Array(CAPACITY);
    this.vx = new Float64Array(CAPACITY);
    this.vy = new Float64Array(CAPACITY);
    this.n = 0;          // stored entries; entry 0 is the state at baseStep
    this.start = 0;      // first entry still ahead of the ship
    this.baseStep = 0;   // ship step index of entry 0
    this.done = false;
    this.end = null;     // { type: 'impact' | 'gate', ... } when the path stops early
    this.work = { x: 0, y: 0, vx: 0, vy: 0, t: 0 };
    this.prev = { x: 0, y: 0, vx: 0, vy: 0, t: 0 };
    this.horizon = SIM.HORIZON;
    this.gateHalfWidth = UNIVERSE.GATE_HALF_WIDTH;
    this.legs = false;
    this.heading = 0;
  }

  /**
   * Start a new prediction from the ship's current state.
   * @param {object} ship
   * @param {object} opt  { horizon, gateHalfWidth, legs }
   */
  reset(ship, opt) {
    this.n = 1;
    this.start = 0;
    this.baseStep = ship.step;
    this.done = false;
    this.end = null;
    this.horizon = opt.horizon;
    this.gateHalfWidth = opt.gateHalfWidth;
    this.legs = !!opt.legs;
    this.heading = ship.heading;
    this.px[0] = ship.x;
    this.py[0] = ship.y;
    this.vx[0] = ship.vx;
    this.vy[0] = ship.vy;
    const w = this.work;
    w.x = ship.x;
    w.y = ship.y;
    w.vx = ship.vx;
    w.vy = ship.vy;
    w.t = ship.t;
  }

  /**
   * Is the stored path still the one this ship is flying? True while the ship has coasted
   * along it exactly. Any burn, bounce or jump breaks the match and forces a reset.
   */
  matches(ship) {
    const k = ship.step - this.baseStep;
    if (k < 0 || k >= this.n) return false;
    if (this.px[k] !== ship.x || this.py[k] !== ship.y) return false;
    if (this.vx[k] !== ship.vx || this.vy[k] !== ship.vy) return false;
    return true;
  }

  /** Move the "ship is here" marker along the stored path after the ship has coasted. */
  sync(ship) {
    this.start = ship.step - this.baseStep;
    // Reclaim space once the ship has moved far along the stored path.
    if (this.start > CAPACITY / 3) {
      const shift = this.start;
      const keep = this.n - shift;
      this.px.copyWithin(0, shift, this.n);
      this.py.copyWithin(0, shift, this.n);
      this.vx.copyWithin(0, shift, this.n);
      this.vy.copyWithin(0, shift, this.n);
      this.n = keep;
      this.baseStep += shift;
      this.start = 0;
    }
  }

  /** Steps the path currently reaches ahead of the ship. */
  lookahead() {
    return this.n - 1 - this.start;
  }

  /**
   * Compute more of the path, stopping at the time budget, the horizon, or an impact/gate.
   * @param {object} sys  StarSystem
   * @param {number} budgetMs
   */
  extend(sys, budgetMs) {
    if (this.done) return;
    const h = SIM.STEP;
    const want = Math.round(this.horizon / h);
    const t0 = performance.now();
    const w = this.work;
    const integ = this.integ;
    while (!this.done && this.lookahead() < want && this.n < CAPACITY) {
      if (performance.now() - t0 > budgetMs) break;
      const p = this.prev;
      p.x = w.x;
      p.y = w.y;
      p.vx = w.vx;
      p.vy = w.vy;
      p.t = w.t;
      integ.step(w, h, 0, 0);
      const hit = findContact(sys, integ, p, w);
      if (hit) {
        const body = sys.bodies[hit.index];
        const tilt = tiltDegrees(this.heading, hit.nx, hit.ny);
        const verdict = judgeTouchdown(body, hit.speed, tilt, this.legs);
        this.end = {
          type: 'impact',
          body: hit.index,
          x: hit.x,
          y: hit.y,
          nx: hit.nx,
          ny: hit.ny,
          speed: hit.speed,
          tilt,
          outcome: verdict.outcome,
          damage: verdict.damage,
          step: this.baseStep + this.n,
          t: hit.t,
        };
        // The last drawn point is the contact point itself.
        this.pushEntry(hit.x, hit.y, w.vx, w.vy);
        this.done = true;
        break;
      }
      const gate = gateCrossed(sys, p.x, p.y, w.x, w.y, this.gateHalfWidth);
      this.pushEntry(w.x, w.y, w.vx, w.vy);
      if (gate) {
        this.end = { type: 'gate', gate, step: this.baseStep + this.n - 1, t: w.t };
        this.done = true;
      }
    }
  }

  pushEntry(x, y, vx, vy) {
    this.px[this.n] = x;
    this.py[this.n] = y;
    this.vx[this.n] = vx;
    this.vy[this.n] = vy;
    this.n++;
  }
}
