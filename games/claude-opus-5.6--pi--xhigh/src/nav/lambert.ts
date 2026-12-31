import { TAU } from '../core/math.ts';

/** Stumpff functions C(z) and S(z). */
function stumpffC(z: number): number {
  if (z > 1e-4) return (1 - Math.cos(Math.sqrt(z))) / z;
  if (z < -1e-4) return (Math.cosh(Math.sqrt(-z)) - 1) / -z;
  return 0.5 - z / 24;
}

function stumpffS(z: number): number {
  if (z > 1e-4) {
    const s = Math.sqrt(z);
    return (s - Math.sin(s)) / (s * s * s);
  }
  if (z < -1e-4) {
    const s = Math.sqrt(-z);
    return (Math.sinh(s) - s) / (s * s * s);
  }
  return 1 / 6 - z / 120;
}

/**
 * Lambert's problem in the plane: the velocity at point 1 that leads to point 2
 * after the given time, around a mass at the origin. `growingAngle` picks the
 * way around. Returns false when there is no solution with less than one turn.
 */
export function solveLambert(
  x1: number, y1: number, x2: number, y2: number, time: number, mu: number,
  growingAngle: boolean, out: { x: number; y: number },
): boolean {
  const r1 = Math.hypot(x1, y1);
  const r2 = Math.hypot(x2, y2);
  if (r1 < 1 || r2 < 1) return false;
  let sweep = Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2);
  if (sweep < 0) sweep += TAU;
  if (!growingAngle) sweep = TAU - sweep;
  // The formula breaks down for exactly straight and exactly opposite points.
  if (Math.abs(Math.sin(sweep)) < 1e-3) sweep += 2e-3;
  const A = Math.sin(sweep) * Math.sqrt((r1 * r2) / (1 - Math.cos(sweep)));

  const yOf = (z: number) => r1 + r2 + (A * (z * stumpffS(z) - 1)) / Math.sqrt(stumpffC(z));
  let low = -400;
  let high = TAU * TAU - 1e-3;
  const target = Math.sqrt(mu) * time;
  for (let i = 0; i < 48; i++) {
    const z = (low + high) / 2;
    const y = yOf(z);
    if (y <= 0) {
      low = z;
      continue;
    }
    const c = stumpffC(z);
    const flight = Math.pow(y / c, 1.5) * stumpffS(z) + A * Math.sqrt(y);
    if (flight < target) low = z;
    else high = z;
  }
  const y = yOf((low + high) / 2);
  if (!(y > 0)) return false;
  const f = 1 - y / r1;
  const g = A * Math.sqrt(y / mu);
  if (Math.abs(g) < 1e-6) return false;
  out.x = (x2 - f * x1) / g;
  out.y = (y2 - f * y1) / g;
  return Number.isFinite(out.x) && Number.isFinite(out.y);
}

/**
 * The velocity, at a place in a gravity well, that leaves the well with the
 * given excess velocity (ux, uy). Position and velocities are relative to the
 * body. (R. Battin's closed form for a hyperbolic departure.)
 */
export function departureVelocity(
  rx: number, ry: number, ux: number, uy: number, mu: number, out: { x: number; y: number },
): void {
  const r = Math.hypot(rx, ry);
  const u = Math.max(0.5, Math.hypot(ux, uy));
  const cos = (rx * ux + ry * uy) / (r * u);
  const d = Math.sqrt(1 + (4 * mu) / (r * u * u * Math.max(0.02, 1 + cos)));
  out.x = 0.5 * ((d + 1) * ux + ((d - 1) * u * rx) / r);
  out.y = 0.5 * ((d + 1) * uy + ((d - 1) * u * ry) / r);
}
