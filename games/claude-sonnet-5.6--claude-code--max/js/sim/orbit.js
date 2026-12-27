// Two-body orbit elements, used for read-outs ("orbit", "escaping" ...). The
// paths on screen come from the full predictor, not from these.

/** Osculating orbit of a ship at (x, y) moving (vx, vy) around mass mu. */
export function orbitElements(mu, x, y, vx, vy) {
  const r = Math.hypot(x, y);
  const v2 = vx * vx + vy * vy;
  const energy = v2 / 2 - mu / r;
  const h = x * vy - y * vx;
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (mu * mu)));
  const a = energy < 0 ? -mu / (2 * energy) : Infinity;
  const p = (h * h) / mu;
  const periapsis = p / (1 + e);
  const apoapsis = energy < 0 ? a * (1 + e) : Infinity;
  const period = energy < 0 ? 2 * Math.PI * Math.sqrt((a * a * a) / mu) : Infinity;
  return { energy, e, a, periapsis, apoapsis, period, spin: Math.sign(h) || 1, r };
}

export const circularSpeed = (mu, r) => Math.sqrt(mu / r);
export const escapeSpeed = (mu, r) => Math.sqrt((2 * mu) / r);
