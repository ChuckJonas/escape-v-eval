// Takeoff rules, checked on the flight model directly (no game state, no UI).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSystem } from '../js/sim/universe.js';
import { Flight } from '../js/sim/flight.js';
import { createShip } from '../js/sim/ship.js';
import { baseLevels, deriveStats } from '../js/game/upgrades.js';

const SEED = 4242;
const STATS = deriveStats(baseLevels());
const STEPS_PER_S = 30; // SIM.STEP is 1/30 s

function controls() {
  return { left: false, right: false, prograde: false, retro: false, engine: false, stab: true };
}

/** A ship sitting on body `index` at surface angle `angle`, at rest relative to the body. */
function landedShip(sys, index, angle) {
  const s = new Float64Array(4 * sys.count);
  sys.evaluate(0, s);
  const R = sys.radius[index];
  return createShip(
    {
      x: s[4 * index] + R * Math.cos(angle),
      y: s[4 * index + 1] + R * Math.sin(angle),
      vx: s[4 * index + 2],
      vy: s[4 * index + 3],
      t: 0,
      heading: angle,
      landed: { body: index, angle },
    },
    STATS,
  );
}

/**
 * Sit 10 s on the surface, burn 2 s, then coast 1 s. Returns null when the ship lifts off
 * cleanly, or the reason it does not.
 */
function takeoffProblem(sys, index, angle) {
  const ship = landedShip(sys, index, angle);
  const flight = new Flight(sys, STATS, ship, SEED);
  const input = controls();
  let trouble = null;
  const step = () => {
    flight.events.length = 0;
    flight.step(input);
    for (const e of flight.events) {
      if ((e.type === 'crash' || e.type === 'land' || e.type === 'rough') && !trouble) trouble = e.type;
    }
  };

  for (let i = 0; i < 10 * STEPS_PER_S; i++) step();
  if (!ship.landed) return 'lifted off while sitting';

  input.engine = true;
  for (let i = 0; i < 2 * STEPS_PER_S; i++) step();
  input.engine = false;
  for (let i = 0; i < STEPS_PER_S; i++) step();

  if (trouble) return `${trouble} during takeoff`;
  if (ship.landed) return 'still on the surface after the burn';
  // Height above the surface, from the body's state at the ship's own time.
  const o = 4 * index;
  const height = Math.hypot(ship.x - flight.now[o], ship.y - flight.now[o + 1]) - sys.radius[index];
  return height > 0 ? null : `below the surface (${height.toFixed(3)} km)`;
}

/** Every side of a body, in 24 equal steps around the surface. */
function everySide(sys, index) {
  const failures = [];
  for (let k = 0; k < 24; k++) {
    const problem = takeoffProblem(sys, index, (k / 24) * 2 * Math.PI);
    if (problem) failures.push(`side ${k}: ${problem}`);
  }
  return failures;
}

test('a ship lifts off Cinder from every side of the planet', () => {
  const sys = generateSystem(SEED, 0);
  assert.deepEqual(everySide(sys, sys.indexOf('planet0')), []);
});

test('a ship lifts off Tess from every side of the moon', () => {
  const sys = generateSystem(SEED, 0);
  assert.deepEqual(everySide(sys, sys.indexOf('planet0-moon0')), []);
});

test('the rule holds in a generated sector too, for its first moon', () => {
  const sys = generateSystem(7, 2);
  const moon = sys.bodies.findIndex((b) => b.id.includes('moon'));
  assert.ok(moon > 0, 'the sector has a moon');
  assert.deepEqual(everySide(sys, moon), []);
});

test('a debris hit that destroys the ship is reported, even with no other hazard', () => {
  // Sector 0 has no gas giants or black holes, and its star is out of heat range at 5000 km,
  // so the only damage in this step is the belt, given a rate that hits on every step.
  const sys = generateSystem(SEED, 0);
  sys.belts = [{ r0: 0, r1: 1e9, rate: 1000 }];
  const ship = createShip({ x: 5000, y: 0, vx: 0, vy: 0, t: 0, heading: 0 }, STATS);
  ship.hull = 1;
  const flight = new Flight(sys, STATS, ship, SEED);
  flight.step(controls());
  assert.equal(ship.dead, true, 'the hit destroys the ship');
  assert.ok(flight.events.some((e) => e.type === 'hazard-death'), 'and the death is reported');
});
