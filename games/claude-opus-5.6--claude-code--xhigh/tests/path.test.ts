import assert from 'node:assert/strict';
import { test } from 'node:test';
import { motion } from '../src/core/math.ts';
import { BASE_STATS } from '../src/sim/ship.ts';
import { Trajectory } from '../src/sim/trajectory.ts';
import { Universe } from '../src/universe/universe.ts';
import { IDLE, inOrbit, sampleSystems } from './helpers.ts';

test('a coasting ship follows the predicted path and hits where and when it shows', () => {
  let impacts = 0;
  const errors: number[] = [];
  for (const seed of [3, 4, 5]) {
    for (const system of sampleSystems(seed)) {
      for (const body of system.planets.slice(0, 3)) {
        for (const [r, dv] of [[1.6, 0.55], [2.2, 1.2], [2.6, 0.9]] as const) {
          const flight = inOrbit(system, body, body.radius * r, r * 7, 1, seed);
          flight.stats = { ...BASE_STATS, heatShield: 1, radShield: 1 };
          flight.ship.hull = 1e9;
          flight.ship.vx *= dv;
          flight.ship.vy *= dv;
          const path = new Trajectory();
          path.update(flight.flow, flight.ship, flight.t, 150, false);
          const end = path.end.kind === 'open' ? flight.t + 150 : path.end.t;
          const p = motion();
          let worst = 0;
          while (flight.t < end - 0.02 && !flight.ship.landed && !flight.destroyed) {
            flight.tick(IDLE);
            path.at(flight.t, p);
            if (flight.ship.landed || flight.destroyed || flight.events.some((e) => e.type === 'rock')) break;
            const error = Math.hypot(p.x - flight.ship.x, p.y - flight.ship.y);
            worst = Math.max(worst, error);
            if (flight.t < 80) assert.ok(error < 0.6, `path is off by ${error.toFixed(2)} within 30 s in ${system.archetype} near ${body.surface}`);
          }
          // Close flybys magnify everything, so two minutes ahead gets more room.
          assert.ok(worst < 7, `path is off by ${worst.toFixed(2)} in ${system.archetype} near ${body.surface}`);
          errors.push(worst);
          if (path.end.kind === 'impact') {
            impacts++;
            for (let k = 0; k < 6 && !flight.ship.landed && !flight.destroyed; k++) flight.tick(IDLE);
            assert.ok(flight.events.some((e) => e.type === 'touchdown' || e.type === 'destroyed' || e.type === 'bounce'), 'impact came late');
            assert.ok(Math.abs(flight.t - path.end.t) < 0.06, `impact at ${flight.t}, predicted ${path.end.t}`);
          }
        }
      }
    }
  }
  errors.sort((a, b) => a - b);
  assert.ok(errors[Math.floor(errors.length * 0.9)]! < 0.3, 'most paths must be exact to a fraction of a metre');
  assert.ok(impacts > 10, `only ${impacts} impacts tested`);
});

test('the live path is extended while coasting, not replaced', () => {
  const seed = 7;
  const system = new Universe(seed).system(0, 0);
  const home = system.planets[1]!;
  const flight = inOrbit(system, home, home.radius * 1.5, 0, 1, seed);
  const path = new Trajectory();
  path.update(flight.flow, flight.ship, flight.t, 120, true);
  const version = path.version;
  for (let k = 0; k < 120 * 120; k++) {
    flight.tick(IDLE);
    if (k % 2) path.update(flight.flow, flight.ship, flight.t, 120, true);
  }
  assert.equal(path.version, version);
});
