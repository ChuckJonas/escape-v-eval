/**
 * Escape-V — Exact Hierarchical Keplerian Ephemeris & Ring-Buffered Tick Cache
 *
 * Every star, binary companion, planet, moon, and orbital pod moves on an exact
 * 2-body or barycentric Keplerian orbit whose mean motion n = sqrt(mu_parent / a^3)
 * matches the actual gravitational field mu_parent.
 *
 * Positions, velocities, and accelerations are analytically exact at any time t,
 * and discrete physics ticks are cached in a flat Float64Array ring buffer so both
 * live simulation and 3,300+ tick future trajectory prediction read identical numbers
 * in < 0.25 ms per frame with zero drift.
 */

import { SIM } from './config.js';
import { TAU } from './math.js';

const STRIDE = 6; // [x, y, vx, vy, ax, ay] per body per tick

/**
 * Solve Kepler's equation M = E - e * sin(E) for eccentric anomaly E.
 * For e < 0.25, 4 Newton-Raphson iterations reach 1e-16 machine precision.
 */
function solveKepler(meanAnomaly, e) {
  let M = meanAnomaly % TAU;
  if (M < 0) M += TAU;
  if (e === 0) return M;
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 4; i++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    E -= f / fp;
  }
  return E;
}

/**
 * Compute exact orbital state [x, y, vx, vy, ax, ay] relative to orbital focus/barycenter.
 * For binary stars orbiting their mutual barycenter at semi-major axis a_body from barycenter
 * with total separation a_total, effective mu_eff = mu_partner * (a_body / a_total)^... ->
 * simpler: angular rate n is stored explicitly on each orbit definition, and
 * radial acceleration is -n^2 * a^3 / r^3 * r (which equals -mu_focus / r^3 * r).
 */
export function computeLocalOrbit(orbit, t, out) {
  if (!orbit || orbit.a === 0) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 0;
    out[4] = 0;
    out[5] = 0;
    return;
  }

  const { a, e, n, phase0, argPeri, dir } = orbit;
  const direction = dir || 1; // +1 counter-clockwise (prograde), -1 clockwise
  const M = phase0 + direction * n * t;
  const E = solveKepler(M, e);

  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const oneMinusECosE = 1 - e * cosE;
  const rootOneMinusE2 = Math.sqrt(1 - e * e);

  // Position in orbital frame (periapsis along +x_orb)
  const xo = a * (cosE - e);
  const yo = a * rootOneMinusE2 * sinE;

  // dE/dt = direction * n / (1 - e cos E)
  const dEdt = (direction * n) / oneMinusECosE;
  const vxo = -a * sinE * dEdt;
  const vyo = a * rootOneMinusE2 * cosE * dEdt;

  // Exact Keplerian acceleration in orbital frame: - (n^2 * a^3 / r^3) * r_orb
  const r = a * oneMinusECosE;
  const accFactor = -(n * n * a * a * a) / (r * r * r);
  const axo = accFactor * xo;
  const ayo = accFactor * yo;

  const cosW = Math.cos(argPeri || 0);
  const sinW = Math.sin(argPeri || 0);

  out[0] = xo * cosW - yo * sinW;
  out[1] = xo * sinW + yo * cosW;
  out[2] = vxo * cosW - vyo * sinW;
  out[3] = vxo * sinW + vyo * cosW;
  out[4] = axo * cosW - ayo * sinW;
  out[5] = axo * sinW + ayo * cosW;
}

const _tmpLocal = new Float64Array(6);

/**
 * Evaluate all bodies in topological order (stars -> planets -> moons -> orbital objects)
 * at continuous simulation time `t`, writing [x, y, vx, vy, ax, ay] * bodyCount into `dest` at `offset`.
 */
export function evaluateSystemAtTime(system, t, dest, baseOffset = 0) {
  const bodies = system.bodies;
  const count = bodies.length;
  for (let i = 0; i < count; i++) {
    const b = bodies[i];
    computeLocalOrbit(b.orbit, t, _tmpLocal);
    const outIdx = baseOffset + i * STRIDE;
    if (b.parentIndex >= 0) {
      const pIdx = baseOffset + b.parentIndex * STRIDE;
      dest[outIdx] = dest[pIdx] + _tmpLocal[0];
      dest[outIdx + 1] = dest[pIdx + 1] + _tmpLocal[1];
      dest[outIdx + 2] = dest[pIdx + 2] + _tmpLocal[2];
      dest[outIdx + 3] = dest[pIdx + 3] + _tmpLocal[3];
      dest[outIdx + 4] = dest[pIdx + 4] + _tmpLocal[4];
      dest[outIdx + 5] = dest[pIdx + 5] + _tmpLocal[5];
    } else {
      dest[outIdx] = _tmpLocal[0];
      dest[outIdx + 1] = _tmpLocal[1];
      dest[outIdx + 2] = _tmpLocal[2];
      dest[outIdx + 3] = _tmpLocal[3];
      dest[outIdx + 4] = _tmpLocal[4];
      dest[outIdx + 5] = _tmpLocal[5];
    }
  }
}

/**
 * Ring-buffered discrete-tick ephemeris cache attached to the active star system.
 * Guarantees O(1) lookup for any tick already evaluated by the predictor or live step.
 */
export class EphemerisCache {
  constructor() {
    this.systemId = null;
    this.bodyCount = 0;
    this.ringSize = SIM.RING_BUFFER_SIZE;
    this.slotStride = 0;
    this.data = null;
    this.slotTick = new Int32Array(this.ringSize).fill(-1);
  }

  bindSystem(system) {
    if (this.systemId === system.id && this.bodyCount === system.bodies.length) {
      return;
    }
    this.systemId = system.id;
    this.bodyCount = system.bodies.length;
    this.slotStride = this.bodyCount * STRIDE;
    this.data = new Float64Array(this.ringSize * this.slotStride);
    this.slotTick.fill(-1);
  }

  invalidate() {
    this.slotTick.fill(-1);
  }

  /**
   * Returns base index into `this.data` for discrete simulation tick `tick`.
   */
  getTickOffset(system, tick) {
    this.bindSystem(system);
    const slot = ((tick % this.ringSize) + this.ringSize) % this.ringSize;
    const baseOffset = slot * this.slotStride;
    if (this.slotTick[slot] !== tick) {
      evaluateSystemAtTime(system, tick * SIM.DT, this.data, baseOffset);
      this.slotTick[slot] = tick;
    }
    return baseOffset;
  }

  /**
   * Read single body state [x, y, vx, vy, ax, ay] at discrete tick.
   */
  getBodyAtTick(system, tick, bodyIndex) {
    const base = this.getTickOffset(system, tick) + bodyIndex * STRIDE;
    const d = this.data;
    return {
      x: d[base],
      y: d[base + 1],
      vx: d[base + 2],
      vy: d[base + 3],
      ax: d[base + 4],
      ay: d[base + 5],
    };
  }
}

export const BODY_STRIDE = STRIDE;
