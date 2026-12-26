// Contact outcomes through the flight model: a ship falls onto a body and the verdict
// follows the landing rules (safe, rough or fatal).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSystem } from '../js/sim/universe.js';
import { Flight } from '../js/sim/flight.js';
import { createShip } from '../js/sim/ship.js';
import { baseLevels, deriveStats } from '../js/game/upgrades.js';

const SEED = 4242;
const STATS = deriveStats(baseLevels());
const H = 1 / 30;

/**
 * A free ship above body `index`, on the +x side, `altitude` km above the surface. It moves
 * `inward` km/s toward the body's centre (relative to the body), with its nose at `heading`.
 */
function fallingShip(sys, index, altitude, inward, heading) {
  const s = new Float64Array(4 * sys.count);
  sys.evaluate(0, s);
  const r = sys.radius[index] + altitude;
  return createShip(
    {
      x: s[4 * index] + r,
      y: s[4 * index + 1],
      vx: s[4 * index + 2] - inward,
      vy: s[4 * index + 3],
      t: 0,
      heading,
    },
    STATS,
  );
}

/** Fly up to 30 s and return the first contact event, or null if there is none. */
function firstContact(sys, ship) {
  const flight = new Flight(sys, STATS, ship, SEED);
  const input = { left: false, right: false, prograde: false, retro: false, engine: false, stab: true };
  for (let i = 0; i < 30 / H; i++) {
    flight.events.length = 0;
    flight.step(input);
    const e = flight.events.find((ev) => ev.type === 'crash' || ev.type === 'land' || ev.type === 'rough');
    if (e) return e;
  }
  return null;
}

const sys = generateSystem(SEED, 0);
const cinder = sys.indexOf('planet0');

test('a slow fall onto the surface, upright, is a safe landing', () => {
  // About 4 km/s at touchdown, under the 7 km/s limit, with the nose straight up.
  const e = firstContact(sys, fallingShip(sys, cinder, 1, 0, 0));
  assert.ok(e, 'the ship touches down');
  assert.equal(e.type, 'land');
  assert.equal(e.damage, 0);
});

test('a fall from 5 km is rough: the ship lands and takes damage', () => {
  // About 9 km/s at touchdown: between the safe and rough limits.
  const e = firstContact(sys, fallingShip(sys, cinder, 5, 0, 0));
  assert.ok(e, 'the ship touches down');
  assert.equal(e.type, 'rough');
  assert.ok(e.damage > 0, 'rough landings cost hull');
});

test('a hit at 30 km/s destroys the ship', () => {
  const e = firstContact(sys, fallingShip(sys, cinder, 1, 30, 0));
  assert.ok(e, 'the ship touches down');
  assert.equal(e.type, 'crash');
});

test('a steep touchdown is fatal even at low speed', () => {
  // The nose is 70 degrees off upright. The tilt limit for a rough landing is 60.
  const e = firstContact(sys, fallingShip(sys, cinder, 1, 0, (70 * Math.PI) / 180));
  assert.ok(e, 'the ship touches down');
  assert.equal(e.type, 'crash');
});

test('a gas giant cannot be landed on', () => {
  const sector2 = generateSystem(7, 2);
  const giant = sector2.bodies.findIndex((b) => b.kind === 'gasgiant');
  assert.ok(giant > 0, 'the sector has a gas giant');
  const e = firstContact(sector2, fallingShip(sector2, giant, 1, 0, 0));
  assert.ok(e, 'the ship reaches the cloud tops');
  assert.equal(e.type, 'crash');
});
