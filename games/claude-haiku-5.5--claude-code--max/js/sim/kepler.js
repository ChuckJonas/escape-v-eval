/**
 * Keplerian orbits in a plane. Each body moves on a fixed ellipse around its parent,
 * so its position at any time is a closed-form function of time. That is what lets a
 * predicted path match the real flight exactly, and it keeps large systems cheap.
 */

const TAU = Math.PI * 2;

/** Solve Kepler's equation M = E - e sin E for the eccentric anomaly E. */
export function solveKepler(M, e) {
  let m = M % TAU;
  if (m > Math.PI) m -= TAU;
  else if (m < -Math.PI) m += TAU;
  let E = m + e * Math.sin(m);
  for (let i = 0; i < 12; i++) {
    const dE = (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-12) break;
  }
  return E;
}

export class Orbit {
  /**
   * @param {object} o
   * @param {number} o.a        semi-major axis, km
   * @param {number} o.e        eccentricity, 0 <= e < 0.9
   * @param {number} o.mu       gravitational parameter of the parent, km^3/s^2
   * @param {number} [o.omega]  argument of periapsis, rad
   * @param {number} [o.phase]  mean anomaly at t = 0, rad
   * @param {number} [o.dir]    +1 counter-clockwise (default), -1 clockwise
   */
  constructor({ a, e = 0, mu, omega = 0, phase = 0, dir = 1 }) {
    this.a = a;
    this.e = e;
    this.mu = mu;
    this.omega = omega;
    this.phase = phase;
    this.dir = dir;
    this.b = a * Math.sqrt(1 - e * e);
    this.n = Math.sqrt(mu / (a * a * a));
    this.period = TAU / this.n;
    this.cosW = Math.cos(omega);
    this.sinW = Math.sin(omega);
  }

  /** Write the body's [x, y, vx, vy] relative to its parent at time t into out[off..off+3]. */
  stateAt(t, out, off) {
    const M = this.phase + this.n * t;
    const E = solveKepler(M, this.e);
    const cosE = Math.cos(E);
    const sinE = Math.sin(E);
    const Edot = this.n / (1 - this.e * cosE);
    const xp = this.a * (cosE - this.e);
    let yp = this.b * sinE;
    const vxp = -this.a * sinE * Edot;
    let vyp = this.b * cosE * Edot;
    if (this.dir < 0) {
      yp = -yp;
      vyp = -vyp;
    }
    out[off] = xp * this.cosW - yp * this.sinW;
    out[off + 1] = xp * this.sinW + yp * this.cosW;
    out[off + 2] = vxp * this.cosW - vyp * this.sinW;
    out[off + 3] = vxp * this.sinW + vyp * this.cosW;
  }
}
