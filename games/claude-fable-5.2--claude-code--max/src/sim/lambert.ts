/**
 * Lambert's problem in the plane: the orbit around a point mass that leads
 * from one position to another in a given time.
 *
 * Solved with the universal variable z (Curtis, "Orbital Mechanics for
 * Engineering Students", algorithm 5.2), by bisection: the time of flight
 * grows steadily with z, so the solution cannot be missed.  Less than one
 * revolution only.
 */

import { TAU, clamp } from '../core/math';

export interface LambertResult {
  /** Velocity at the start. */
  vx1: number;
  vy1: number;
  /** Velocity on arrival. */
  vx2: number;
  vy2: number;
}

/** Stumpff function C(z). */
function stumpffC(z: number): number {
  if (z > 1e-6) return (1 - Math.cos(Math.sqrt(z))) / z;
  if (z < -1e-6) return (Math.cosh(Math.sqrt(-z)) - 1) / -z;
  return 0.5 - z / 24;
}

/** Stumpff function S(z). */
function stumpffS(z: number): number {
  if (z > 1e-6) {
    const s = Math.sqrt(z);
    return (s - Math.sin(s)) / (s * s * s);
  }
  if (z < -1e-6) {
    const s = Math.sqrt(-z);
    return (Math.sinh(s) - s) / (s * s * s);
  }
  return 1 / 6 - z / 120;
}

/** Transfers this close to half a revolution (radians) are solved a hair to one side: there the equations divide by zero. */
const HALF_TURN_MARGIN = 2e-3;

/**
 * Find the velocities of the orbit around a mass `gm` at the origin that
 * leads from (x1, y1) to (x2, y2) in `dt` seconds, going round
 * counter-clockwise (`ccw`) or clockwise.  Returns false when there is none
 * (no time, or the two points coincide).
 */
export function lambert(gm: number, x1: number, y1: number, x2: number, y2: number, dt: number, ccw: boolean, out: LambertResult): boolean {
  const r1 = Math.hypot(x1, y1);
  const r2 = Math.hypot(x2, y2);
  if (!(dt > 0) || r1 <= 0 || r2 <= 0) return false;
  let theta = Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2);
  if (!ccw) theta = -theta;
  if (theta < 0) theta += TAU;
  // Keep away from 0, half a turn and a full turn.
  theta = clamp(theta, HALF_TURN_MARGIN, TAU - HALF_TURN_MARGIN);
  if (Math.abs(theta - Math.PI) < HALF_TURN_MARGIN) theta = Math.PI + (theta < Math.PI ? -HALF_TURN_MARGIN : HALF_TURN_MARGIN);
  const A = Math.sin(theta) * Math.sqrt((r1 * r2) / (1 - Math.cos(theta)));
  const y = (z: number): number => r1 + r2 + (A * (z * stumpffS(z) - 1)) / Math.sqrt(stumpffC(z));
  const flight = (z: number): number => {
    const yz = y(z);
    return (Math.pow(yz / stumpffC(z), 1.5) * stumpffS(z) + A * Math.sqrt(yz)) / Math.sqrt(gm);
  };
  // z below (2π)²: one revolution at most.  From below, z is limited by y > 0.
  let hi = TAU * TAU - 1e-6;
  let lo = -4 * TAU * TAU;
  if (A > 0) {
    // y grows with z: find where it turns positive.
    let a = lo;
    let b = hi;
    if (y(a) < 0) {
      for (let i = 0; i < 60; i++) {
        const m = (a + b) / 2;
        if (y(m) < 0) a = m;
        else b = m;
      }
      lo = b;
    }
  }
  if (flight(lo) > dt || flight(hi) < dt) return false;
  for (let i = 0; i < 60; i++) {
    const m = (lo + hi) / 2;
    if (flight(m) < dt) lo = m;
    else hi = m;
  }
  const z = (lo + hi) / 2;
  const yz = y(z);
  if (!(yz > 0)) return false;
  const f = 1 - yz / r1;
  const g = A * Math.sqrt(yz / gm);
  const gdot = 1 - yz / r2;
  // The end point as the solver sees it: at the (possibly nudged) transfer angle.
  const a1 = Math.atan2(y1, x1) + (ccw ? theta : -theta);
  const ex = r2 * Math.cos(a1);
  const ey = r2 * Math.sin(a1);
  out.vx1 = (ex - f * x1) / g;
  out.vy1 = (ey - f * y1) / g;
  out.vx2 = (gdot * ex - x1) / g;
  out.vy2 = (gdot * ey - y1) / g;
  return Number.isFinite(out.vx1 + out.vy1 + out.vx2 + out.vy2);
}
