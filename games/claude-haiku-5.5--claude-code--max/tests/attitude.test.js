// Attitude control: the RCS turns the ship until something stops it, and the stabilizer
// only ever opposes rotation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShip, updateAttitude, wrapAngle } from '../js/sim/ship.js';
import { baseLevels, deriveStats } from '../js/game/upgrades.js';

const STATS = deriveStats(baseLevels());
const H = 1 / 30;

function keys(over = {}) {
  return { left: false, right: false, prograde: false, retro: false, stab: true, ...over };
}

function fresh() {
  return createShip({ x: 0, y: 0, vx: 0, vy: 0, t: 0, heading: 0 }, STATS);
}

/** Run attitude control for `seconds` with the given keys. */
function spin(ship, input, seconds, refVx = 0, refVy = 0) {
  const n = Math.round(seconds / H);
  for (let i = 0; i < n; i++) updateAttitude(ship, input, STATS, H, refVx, refVy);
}

test('a turn key turns the ship counter-clockwise, up to the RCS rate limit', () => {
  const ship = fresh();
  spin(ship, keys({ left: true }), 3);
  const overshoot = STATS.rcsAlpha * H; // one step of RCS acceleration may cross the limit
  assert.ok(ship.omega > 0, 'left turns counter-clockwise');
  assert.ok(ship.omega <= STATS.rcsRate + overshoot + 1e-9, `rate ${ship.omega} exceeds the limit`);
  assert.ok(Math.abs(ship.omega - STATS.rcsRate) < 0.1, 'and reaches the limit');
});

test('with the key released and the stabilizer off, the ship keeps turning', () => {
  const ship = fresh();
  spin(ship, keys({ left: true }), 1);
  const rate = ship.omega;
  // The heading is wrapped to (-pi, pi], so add up the wrapped change of each step.
  let turned = 0;
  for (let i = 0; i < Math.round(2 / H); i++) {
    const before = ship.heading;
    updateAttitude(ship, keys({ stab: false }), STATS, H, 0, 0);
    turned += wrapAngle(ship.heading - before);
  }
  assert.equal(ship.omega, rate, 'the rate does not change');
  assert.ok(Math.abs(turned - 2 * rate) < 0.1, `turned ${turned} rad in 2 s at ${rate} rad/s`);
});

test('the stabilizer brings a spin to rest without reversing it', () => {
  const ship = fresh();
  spin(ship, keys({ left: true }), 1);
  let lowest = Infinity;
  for (let i = 0; i < Math.round(10 / H); i++) {
    updateAttitude(ship, keys(), STATS, H, 0, 0);
    lowest = Math.min(lowest, ship.omega);
  }
  assert.ok(lowest >= -1e-9, `the spin reversed (lowest rate ${lowest})`);
  assert.equal(ship.omega, 0, 'and it stops');
});

test('the stabilizer never starts a rotation on its own', () => {
  const ship = fresh();
  spin(ship, keys(), 10);
  assert.equal(ship.omega, 0);
  assert.equal(ship.heading, 0);
});

test('holding prograde turns the nose onto the velocity and holds it there', () => {
  const ship = fresh();
  // Moving straight up (+y) relative to the reference body: prograde is 90 degrees.
  spin(ship, keys({ prograde: true }), 30, 0, 5);
  assert.ok(Math.abs(ship.heading - Math.PI / 2) < 0.01, `heading ${ship.heading}`);
  assert.ok(Math.abs(ship.omega) < 0.01, `still rotating at ${ship.omega}`);
});
