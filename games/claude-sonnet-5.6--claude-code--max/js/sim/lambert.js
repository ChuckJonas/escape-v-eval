// Lambert's problem: the velocity that takes a ship from one point to another in
// a given time under one central mass, in the plane. Universal variables, solved
// by bisection, so it cannot run away. Used as the navigator's first guess.

/** Stumpff functions C(z) and S(z). */
function stumpff(z) {
  if (z > 1e-6) {
    const s = Math.sqrt(z);
    return [(1 - Math.cos(s)) / z, (s - Math.sin(s)) / (z * s)];
  }
  if (z < -1e-6) {
    const s = Math.sqrt(-z);
    return [(Math.cosh(s) - 1) / -z, (Math.sinh(s) - s) / (-z * s)];
  }
  return [1 / 2 - z / 24, 1 / 6 - z / 120];
}

/**
 * Velocity [vx, vy] at (x1, y1) of the path that reaches (x2, y2) after `t`
 * seconds, going round the centre at the origin in direction `dir` (1 is
 * counter-clockwise) for less than one turn. Null if there is none.
 */
export function lambert(mu, x1, y1, x2, y2, t, dir = 1) {
  const r1 = Math.hypot(x1, y1);
  const r2 = Math.hypot(x2, y2);
  let angle = Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2) * dir;
  if (angle < 0) angle += Math.PI * 2;
  const cos = Math.cos(angle);
  if (1 - cos < 1e-9 || r1 < 1 || r2 < 1) return null;
  const a = Math.sin(angle) * Math.sqrt((r1 * r2) / (1 - cos));
  if (Math.abs(a) < 1e-9) return null;

  let low = -400; // far into hyperbolas
  let high = 4 * Math.PI * Math.PI - 1e-3; // just short of a full turn
  let y = 0;
  let time = -1;
  for (let i = 0; i < 70; i++) {
    const z = (low + high) / 2;
    const [c, s] = stumpff(z);
    y = r1 + r2 + (a * (z * s - 1)) / Math.sqrt(c);
    time = y > 0 ? ((y / c) ** 1.5 * s + a * Math.sqrt(y)) / Math.sqrt(mu) : -1;
    if (time < t) low = z;
    else high = z;
  }
  if (!(Math.abs(time - t) < t * 0.001)) return null; // out of the solvable range
  const f = 1 - y / r1;
  const g = a * Math.sqrt(y / mu);
  return [(x2 - f * x1) / g, (y2 - f * y1) / g];
}
