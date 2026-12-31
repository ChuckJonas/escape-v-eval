import { TAU } from '../core/math.ts';

/**
 * A Kepler ellipse around a parent body. The mean motion always follows from
 * the parent's mass, so a ship coasting beside a planet moves as the planet does.
 */
export interface Orbit {
  /** Semi-major axis. */
  a: number;
  eccentricity: number;
  /** Direction of the periapsis, in world angle. */
  periapsisAngle: number;
  meanAnomaly0: number;
  /** Radians per second. Negative values run counter-clockwise on the screen, where y points down. */
  meanMotion: number;
  /** Gravitational parameter of whatever the body orbits. */
  mu: number;
}

/** Direction 1 is the common one, counter-clockwise on the screen. */
export function makeOrbit(
  mu: number, a: number, eccentricity: number, periapsisAngle: number,
  meanAnomaly0: number, direction: 1 | -1 = 1,
): Orbit {
  return {
    a, eccentricity, periapsisAngle, meanAnomaly0, mu,
    meanMotion: -direction * Math.sqrt(mu / (a * a * a)),
  };
}

function eccentricAnomaly(meanAnomaly: number, e: number): number {
  const m = meanAnomaly % TAU;
  let E = e < 0.7 ? m + e * Math.sin(m) : m + 0.85 * e * Math.sign(Math.sin(m) || 1);
  for (let i = 0; i < 12; i++) {
    const delta = (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
    E -= delta;
    if (Math.abs(delta) < 1e-12) break;
  }
  return E;
}

/** Writes the position relative to the parent into out[offset], out[offset + 1]. */
export function orbitPosition(orbit: Orbit, time: number, out: Float64Array, offset: number): void {
  const m = orbit.meanAnomaly0 + orbit.meanMotion * time;
  const e = orbit.eccentricity;
  if (e === 0) {
    const angle = m + orbit.periapsisAngle;
    out[offset] = orbit.a * Math.cos(angle);
    out[offset + 1] = orbit.a * Math.sin(angle);
    return;
  }
  const E = eccentricAnomaly(m, e);
  const px = orbit.a * (Math.cos(E) - e);
  const py = orbit.a * Math.sqrt(1 - e * e) * Math.sin(E);
  const c = Math.cos(orbit.periapsisAngle);
  const s = Math.sin(orbit.periapsisAngle);
  out[offset] = px * c - py * s;
  out[offset + 1] = px * s + py * c;
}
