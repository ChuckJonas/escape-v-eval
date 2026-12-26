import assert from 'node:assert/strict';
import { TAU, motion } from '../src/core/math.ts';
import { bodyMotion } from '../src/sim/ephemeris.ts';
import { BASE_STATS } from '../src/sim/ship.ts';
import { TICK } from '../src/sim/tuning.ts';
import { IDLE, inOrbit, sampleSystems } from './helpers.ts';

/** Ten turns around every body of several systems. Split over files, one seed each, to run in parallel. */
export function checkOrbits(seed: number): void {
  for (const system of sampleSystems(seed)) {
    for (const body of system.bodies) {
      if (body.kind === 'star' || body.kind === 'comet' || body.air) continue;
      for (const direction of [1, -1]) {
        const r = body.radius * 1.35 + 8;
        const flight = inOrbit(system, body, r, 1, direction, seed);
        flight.stats = { ...BASE_STATS, heatShield: 1, radShield: 1, hull: 1e9 };
        flight.ship.hull = 1e9;
        const period = TAU * Math.sqrt(r ** 3 / body.mu);
        let lo = Infinity;
        let hi = 0;
        const m = motion();
        for (let k = 0; k * TICK < period * 10; k++) {
          flight.tick(IDLE);
          // A comet can cross the orbit and hit the ship. That is no drift.
          if (flight.events.some((e) => 'body' in e && e.body?.kind === 'comet')) break;
          if (k % 20) continue;
          bodyMotion(system, body, flight.t, m);
          const d = Math.hypot(flight.ship.x - m.x, flight.ship.y - m.y);
          lo = Math.min(lo, d);
          hi = Math.max(hi, d);
        }
        const comet = flight.events.some((e) => 'body' in e && e.body?.kind === 'comet');
        assert.ok(comet || (!flight.ship.landed && !flight.destroyed), `${system.archetype} ${body.name} (${body.surface}) was hit: ${JSON.stringify(flight.events.map((e) => [e.type, 'body' in e ? e.body?.name : '']))} t=${flight.t} dir=${direction}`);
        assert.ok(hi / lo < 1.12, `${system.archetype} ${body.kind} ${body.surface} orbit drifts ${lo.toFixed(0)}..${hi.toFixed(0)} R=${body.radius.toFixed(0)} zone=${body.zone.toFixed(0)}`);
      }
    }
  }
}
