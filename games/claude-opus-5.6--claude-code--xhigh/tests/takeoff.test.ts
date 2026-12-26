import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TAU } from '../src/core/math.ts';
import { Flight } from '../src/sim/flight.ts';
import { BASE_STATS, createShip } from '../src/sim/ship.ts';
import { TICK } from '../src/sim/tuning.ts';
import { Universe } from '../src/universe/universe.ts';
import { IDLE, sampleSystems } from './helpers.ts';

test('takeoff from every side of every moving body never hits the ground', () => {
  for (const seed of [11, 12]) {
    for (const system of sampleSystems(seed)) {
      for (const body of system.bodies) {
        if (!body.solid) continue;
        for (let side = 0; side < 16; side++) {
          const flight = new Flight(new Universe(seed), createShip(BASE_STATS), BASE_STATS, 100 + side * 13);
          flight.stats = { ...BASE_STATS, thrust: Math.max(30, (body.mu / body.radius ** 2) * 1.5), heatShield: 1, radShield: 1 };
          flight.ship.hull = 1e6;
          flight.placeOn(system, body, (side / 16) * TAU);
          let left = 0;
          let lowest = Infinity;
          for (let k = 0; k < 6 / TICK; k++) {
            flight.tick({ turn: 0, aim: null, throttle: 1 });
            if (flight.ship.landed) continue;
            left++;
            if (left > 30) lowest = Math.min(lowest, flight.contact.altitude);
          }
          // A six second burn can reach a neighbour. Only the body left behind counts.
          const bad = flight.events.filter((e) => 'body' in e && e.body === body && e.type !== 'liftoff');
          assert.equal(bad.length, 0, `${body.name} side ${side}: ${JSON.stringify(bad.map((e) => e.type))}`);
          assert.equal(flight.events.filter((e) => e.type === 'liftoff').length, 1);
          if (flight.contact.body === body) assert.ok(lowest > 0 && flight.contact.altitude > 25, `${body.surface} side ${side} altitude ${flight.contact.altitude}`);
        }
      }
    }
  }
});

test('a short hop falls back to a safe landing', () => {
  const seed = 5;
  const system = new Universe(seed).system(0, 0);
  const home = system.planets[1]!;
  for (let side = 0; side < 12; side++) {
    const flight = new Flight(new Universe(seed), createShip(BASE_STATS), BASE_STATS, 10);
    flight.placeOn(system, home, side);
    for (let k = 0; k < 40; k++) flight.tick({ turn: 0, aim: null, throttle: 1 });
    for (let k = 0; k < 1200 && !flight.ship.landed; k++) flight.tick(IDLE);
    assert.ok(flight.ship.landed);
    assert.equal(flight.ship.hull, BASE_STATS.hull);
  }
});

test('a takeoff that starts under time warp does not fall back', () => {
  const seed = 5;
  const system = new Universe(seed).system(0, 0);
  for (const body of system.bodies.filter((b) => b.solid)) {
    const flight = new Flight(new Universe(seed), createShip(BASE_STATS), BASE_STATS, 10);
    flight.placeOn(system, body, 1);
    // The warp eases from 6 to 1 while the engine is already running.
    for (let k = 0; k < 480; k++) flight.tick({ turn: 0, aim: null, throttle: 1 }, Math.max(1, 6 - k / 30));
    assert.deepEqual(flight.events.map((e) => e.type), ['liftoff'], body.name);
  }
});
