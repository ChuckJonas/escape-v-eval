/** Short trips between a planet and its moons, where the ground of one is always close to the path to the other. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyPlace } from '../src/guidance/place.ts';
import { Flight } from '../src/sim/flight.ts';
import { BASE_STATS, createShip } from '../src/sim/ship.ts';
import { Universe } from '../src/universe/universe.ts';
import { flyLeg } from './pilot.ts';

const STATS = { ...BASE_STATS, thrust: 45, tank: 200 };

for (const [seed, ring] of [[6419, 0], [393, 3], [524, 3], [3799, 1]] as const) {
  test(`hops between planets and moons arrive (universe ${seed}, ring ${ring})`, () => {
    const universe = new Universe(seed);
    const system = universe.system(ring, 0);
    for (const planet of system.planets.filter((p) => p.solid)) {
      for (const moon of planet.moons) {
        for (const [from, to] of [[moon, planet], [planet, moon]] as const) {
          const flight = new Flight(universe, createShip(STATS), STATS, seed % 700);
          flight.placeOn(system, from, seed + from.index);
          const leg = flyLeg(flight, bodyPlace(system, to), { kind: 'land' }, 260);
          assert.ok(leg.ok, `${from.name} to ${to.name}: ${leg.reason}`);
        }
      }
    }
  });
}
