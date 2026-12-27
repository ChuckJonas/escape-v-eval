// Environmental damage at a point: star heat, radiation, tidal stress near a
// black hole, atmospheric heating and debris. Rates are hull points per second
// of game time after shields. The same function feeds live damage and the
// warnings on the predicted path.

import { clamp, wrapAngle } from '../core/math.js';

/** Aerodynamic heating: below this heat flux the hull copes on its own. */
const AERO_THRESHOLD = 3000;
const AERO_DAMAGE = 0.0012;

export function hazardRates(system, eph, x, y, vx, vy, stats, out = {}) {
  let heat = 0;
  let radiation = 0;
  let tidal = 0;
  let aero = 0;
  let debrisRate = 0; // hits per second
  const bodies = system.bodies;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (!b.heat && !b.tidal && !b.disk && !b.beams && !b.radBelt && !b.atmo && !b.rings) continue;
    const dx = x - eph.x[i];
    const dy = y - eph.y[i];
    const d = Math.sqrt(dx * dx + dy * dy);
    if (b.heat && d < b.heat.radius) {
      const f = clamp((b.heat.radius - d) / (b.heat.radius - b.radius), 0, 1);
      heat += b.heat.dps * Math.pow(f, 1.5);
    }
    if (b.tidal && d < b.tidal.radius) {
      const f = clamp((b.tidal.radius - d) / (b.tidal.radius - b.radius), 0, 1);
      tidal += b.tidal.dps * f * f;
    }
    if (b.disk && d > b.disk.r1 && d < b.disk.r2) radiation += 8;
    if (b.beams && d < b.beams.reach) {
      const angle = Math.atan2(dy, dx);
      const beam = b.beams.rate * eph.t;
      const off = Math.min(Math.abs(wrapAngle(angle - beam)), Math.abs(wrapAngle(angle - beam - Math.PI)));
      if (off < b.beams.width / 2) radiation += b.beams.dps * (1 - (0.5 * d) / b.beams.reach);
    }
    if (b.radBelt && d > b.radBelt.r1 && d < b.radBelt.r2) radiation += b.radBelt.dps;
    if (b.atmo && d < b.atmo.top) {
      const depth = Math.min((b.atmo.top - d) / (b.atmo.top - b.radius), 1.5);
      const speed = Math.hypot(vx - eph.vx[i], vy - eph.vy[i]);
      const flux = b.atmo.drag * depth * depth * speed * speed * speed;
      if (flux > AERO_THRESHOLD) aero += (flux - AERO_THRESHOLD) * AERO_DAMAGE;
    }
    if (b.rings && d > b.rings.r1 && d < b.rings.r2) debrisRate += debrisRateFor(b.mu, dx, dy, d, vx - eph.vx[i], vy - eph.vy[i]);
  }
  for (const belt of system.belts) {
    const d = Math.sqrt(x * x + y * y);
    if (d > belt.r1 && d < belt.r2) debrisRate += debrisRateFor(belt.mu, x, y, d, vx, vy);
  }
  out.heat = heat * (1 - stats.heatShield);
  out.aero = aero * (1 - stats.heatShield);
  out.radiation = radiation * (1 - stats.radShield);
  out.tidal = tidal;
  out.debrisRate = debrisRate;
  out.debrisHit = stats.deflector ? 1.2 : 4;
  return out;
}

/** Rocks move in circular orbits; the faster you cross them, the more hits. */
function debrisRateFor(mu, dx, dy, d, vx, vy) {
  const circ = Math.sqrt(mu / d);
  const rvx = vx + (dy / d) * circ;
  const rvy = vy - (dx / d) * circ;
  return 0.3 * clamp(Math.hypot(rvx, rvy) / 130, 0, 2);
}

/** Accumulates expected damage along a predicted path. */
export function accumulateHazards(system, cache, stats) {
  const rates = {};
  return (m, dt, damage) => {
    const eph = cache.at(m.t);
    hazardRates(system, eph, eph.x[m.ref] + m.x, eph.y[m.ref] + m.y, eph.vx[m.ref] + m.vx, eph.vy[m.ref] + m.vy, stats, rates);
    damage.heat += rates.heat * dt;
    damage.aero += rates.aero * dt;
    damage.radiation += (rates.radiation + rates.tidal) * dt;
    damage.debris += rates.debrisRate * rates.debrisHit * dt;
  };
}
