/**
 * Numerical integrators for the ship's motion.
 *
 *  - `rk4Step` advances the live simulation with a small fixed step.
 *  - `Dp5` is an adaptive Dormand-Prince 5(4) stepper for the trajectory
 *    predictor: big steps in empty space, small ones near a body.
 *
 * Both integrate the same force field (`Field.accel`), and both are far more
 * accurate than a pixel, which is why the predicted path and the flown path
 * agree.
 */

import type { Field } from './field';

/** Translational state of the ship in the barycentric inertial frame. */
export interface Kin {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/**
 * One classic Runge-Kutta step of length `h`.
 * (tx, ty) is a constant extra acceleration over the step (engine thrust).
 */
export function rk4Step(
  field: Field,
  s: Kin,
  t: number,
  h: number,
  tx: number,
  ty: number,
  dragK: number,
): void {
  const h2 = h * 0.5;
  const { x, y, vx, vy } = s;

  field.accel(t, x, y, vx, vy, dragK);
  const a1x = field.ax + tx;
  const a1y = field.ay + ty;

  const v2x = vx + h2 * a1x;
  const v2y = vy + h2 * a1y;
  field.accel(t + h2, x + h2 * vx, y + h2 * vy, v2x, v2y, dragK);
  const a2x = field.ax + tx;
  const a2y = field.ay + ty;

  const v3x = vx + h2 * a2x;
  const v3y = vy + h2 * a2y;
  field.accel(t + h2, x + h2 * v2x, y + h2 * v2y, v3x, v3y, dragK);
  const a3x = field.ax + tx;
  const a3y = field.ay + ty;

  const v4x = vx + h * a3x;
  const v4y = vy + h * a3y;
  field.accel(t + h, x + h * v3x, y + h * v3y, v4x, v4y, dragK);
  const a4x = field.ax + tx;
  const a4y = field.ay + ty;

  const h6 = h / 6;
  s.x = x + h6 * (vx + 2 * v2x + 2 * v3x + v4x);
  s.y = y + h6 * (vy + 2 * v2y + 2 * v3y + v4y);
  s.vx = vx + h6 * (a1x + 2 * a2x + 2 * a3x + a4x);
  s.vy = vy + h6 * (a1y + 2 * a2y + 2 * a3y + a4y);
}

// Dormand-Prince 5(4) tableau.
const A21 = 1 / 5;
const A31 = 3 / 40;
const A32 = 9 / 40;
const A41 = 44 / 45;
const A42 = -56 / 15;
const A43 = 32 / 9;
const A51 = 19372 / 6561;
const A52 = -25360 / 2187;
const A53 = 64448 / 6561;
const A54 = -212 / 729;
const A61 = 9017 / 3168;
const A62 = -355 / 33;
const A63 = 46732 / 5247;
const A64 = 49 / 176;
const A65 = -5103 / 18656;
const B1 = 35 / 384;
const B3 = 500 / 1113;
const B4 = 125 / 192;
const B5 = -2187 / 6784;
const B6 = 11 / 84;
// Difference between the 5th and the embedded 4th order solution.
const E1 = 71 / 57600;
const E3 = -71 / 16695;
const E4 = 71 / 1920;
const E5 = -17253 / 339200;
const E6 = 22 / 525;
const E7 = -1 / 40;

/**
 * Adaptive Dormand-Prince stepper for unpowered flight.
 *
 * Usage: `start()` once, then `step()` repeatedly.  After each accepted step
 * the fields `t, x, y, vx, vy` hold the new state, `ax, ay` the acceleration
 * there, and `field` is left evaluated at the new state (so its `planet`,
 * `moon` and `rho` describe it).
 */
export class Dp5 {
  t = 0;
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  ax = 0;
  ay = 0;
  /** Suggested size of the next step. */
  h = 0.05;
  /** Number of force evaluations so far (for profiling). */
  evals = 0;

  constructor(
    readonly field: Field,
    public dragK: number,
    /** Absolute error tolerance per step: position in m, velocity in m/s. */
    public tolX = 2e-4,
    public tolV = 2e-5,
  ) {}

  start(t: number, s: Kin, h0 = 0.05): void {
    this.t = t;
    this.x = s.x;
    this.y = s.y;
    this.vx = s.vx;
    this.vy = s.vy;
    this.h = h0;
    this.field.accel(t, s.x, s.y, s.vx, s.vy, this.dragK);
    this.ax = this.field.ax;
    this.ay = this.field.ay;
    this.evals = 1;
  }

  /**
   * Take one step of at most `hMax` seconds. Returns the step size taken.
   * The step is retried with a smaller size until the error estimate passes.
   */
  step(hMax: number): number {
    const f = this.field;
    const k = this.dragK;
    const t = this.t;
    const x = this.x;
    const y = this.y;
    const vx = this.vx;
    const vy = this.vy;
    const k1x = this.ax;
    const k1y = this.ay;
    let h = Math.min(this.h, hMax);

    for (;;) {
      // Stage 2
      let sx = x + h * A21 * vx;
      let sy = y + h * A21 * vy;
      const v2x = vx + h * A21 * k1x;
      const v2y = vy + h * A21 * k1y;
      f.accel(t + h / 5, sx, sy, v2x, v2y, k);
      const k2x = f.ax;
      const k2y = f.ay;
      // Stage 3
      sx = x + h * (A31 * vx + A32 * v2x);
      sy = y + h * (A31 * vy + A32 * v2y);
      const v3x = vx + h * (A31 * k1x + A32 * k2x);
      const v3y = vy + h * (A31 * k1y + A32 * k2y);
      f.accel(t + h * 0.3, sx, sy, v3x, v3y, k);
      const k3x = f.ax;
      const k3y = f.ay;
      // Stage 4
      sx = x + h * (A41 * vx + A42 * v2x + A43 * v3x);
      sy = y + h * (A41 * vy + A42 * v2y + A43 * v3y);
      const v4x = vx + h * (A41 * k1x + A42 * k2x + A43 * k3x);
      const v4y = vy + h * (A41 * k1y + A42 * k2y + A43 * k3y);
      f.accel(t + h * 0.8, sx, sy, v4x, v4y, k);
      const k4x = f.ax;
      const k4y = f.ay;
      // Stage 5
      sx = x + h * (A51 * vx + A52 * v2x + A53 * v3x + A54 * v4x);
      sy = y + h * (A51 * vy + A52 * v2y + A53 * v3y + A54 * v4y);
      const v5x = vx + h * (A51 * k1x + A52 * k2x + A53 * k3x + A54 * k4x);
      const v5y = vy + h * (A51 * k1y + A52 * k2y + A53 * k3y + A54 * k4y);
      f.accel(t + (h * 8) / 9, sx, sy, v5x, v5y, k);
      const k5x = f.ax;
      const k5y = f.ay;
      // Stage 6
      sx = x + h * (A61 * vx + A62 * v2x + A63 * v3x + A64 * v4x + A65 * v5x);
      sy = y + h * (A61 * vy + A62 * v2y + A63 * v3y + A64 * v4y + A65 * v5y);
      const v6x = vx + h * (A61 * k1x + A62 * k2x + A63 * k3x + A64 * k4x + A65 * k5x);
      const v6y = vy + h * (A61 * k1y + A62 * k2y + A63 * k3y + A64 * k4y + A65 * k5y);
      f.accel(t + h, sx, sy, v6x, v6y, k);
      const k6x = f.ax;
      const k6y = f.ay;
      // 5th order solution (also stage 7: first-same-as-last)
      const nx = x + h * (B1 * vx + B3 * v3x + B4 * v4x + B5 * v5x + B6 * v6x);
      const ny = y + h * (B1 * vy + B3 * v3y + B4 * v4y + B5 * v5y + B6 * v6y);
      const nvx = vx + h * (B1 * k1x + B3 * k3x + B4 * k4x + B5 * k5x + B6 * k6x);
      const nvy = vy + h * (B1 * k1y + B3 * k3y + B4 * k4y + B5 * k5y + B6 * k6y);
      f.accel(t + h, nx, ny, nvx, nvy, k);
      const k7x = f.ax;
      const k7y = f.ay;
      this.evals += 6;

      const ex = h * (E1 * vx + E3 * v3x + E4 * v4x + E5 * v5x + E6 * v6x + E7 * nvx);
      const ey = h * (E1 * vy + E3 * v3y + E4 * v4y + E5 * v5y + E6 * v6y + E7 * nvy);
      const evx = h * (E1 * k1x + E3 * k3x + E4 * k4x + E5 * k5x + E6 * k6x + E7 * k7x);
      const evy = h * (E1 * k1y + E3 * k3y + E4 * k4y + E5 * k5y + E6 * k6y + E7 * k7y);
      const err = Math.max(
        Math.abs(ex) / this.tolX,
        Math.abs(ey) / this.tolX,
        Math.abs(evx) / this.tolV,
        Math.abs(evy) / this.tolV,
      );

      if (err <= 1 || h <= MIN_STEP) {
        this.t = t + h;
        this.x = nx;
        this.y = ny;
        this.vx = nvx;
        this.vy = nvy;
        this.ax = k7x;
        this.ay = k7y;
        const grow = err > 1e-10 ? 0.9 * Math.pow(err, -0.2) : 5;
        this.h = h * Math.min(5, Math.max(0.3, grow));
        return h;
      }
      h = Math.max(MIN_STEP, h * Math.max(0.2, 0.9 * Math.pow(err, -0.2)));
    }
  }
}

/** Steps never shrink below this (seconds); guards against stalling at a singularity. */
const MIN_STEP = 1e-4;
