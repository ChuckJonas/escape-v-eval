import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyPlace, gatePlace } from '../src/guidance/place.ts';
import { Flight } from '../src/sim/flight.ts';
import { BASE_STATS, createShip } from '../src/sim/ship.ts';
import { Universe } from '../src/universe/universe.ts';
import { flyLeg } from './pilot.ts';

/** Departures that once led into a moon or around the sun without end, and two ordinary ones. */
for (const seed of [2, 10, 95, 123]) {
  test(`following the guidance reaches every place at home (universe ${seed})`, () => {
    const universe = new Universe(seed);
    const system = universe.system(0, 0);
    const home = system.planets[1]!;
    const depart = (): Flight => {
      const flight = new Flight(universe, createShip(BASE_STATS), BASE_STATS, (seed * 37) % 600);
      flight.placeOn(system, home, seed * 1.7);
      return flight;
    };
    for (const body of system.bodies) {
      if (!body.solid || body === home) continue;
      const r = flyLeg(depart(), bodyPlace(system, body), { kind: 'land' });
      assert.ok(r.ok, `${body.name}: ${r.reason}`);
      assert.ok(r.damage < 20, `${body.name}: ${r.damage.toFixed(0)} damage`);
    }
    const flight = depart();
    const r = flyLeg(flight, gatePlace(system, system.lanes[seed % 4]!, 'x'), { kind: 'pass' }, 400, () => flight.lane !== null);
    assert.ok(r.ok, `current: ${r.reason}`);
  });
}
