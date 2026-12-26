// Fuel and money: a stranded ship is never a dead end, and body masses read correctly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../js/game/game.js';
import { formatMass } from '../js/ui/overlay.js';
import { ECONOMY, SIM, UNIVERSE } from '../js/core/config.js';

const SEED = 4242;

function run(game, seconds) {
  const n = Math.round(seconds / SIM.STEP);
  for (let i = 0; i < n; i++) game.advance(SIM.STEP, false);
}

test('a ship out of propellant is topped up by a tanker, for a fee', () => {
  const g = new Game(SEED);
  g.startRun(SEED);
  g.ship.fuel = 0;
  run(g, 10);
  assert.equal(g.run.fuelEmpty, true, 'the run notices the empty tank');
  assert.equal(g.ship.fuel, 0, 'the tanker has not arrived yet');

  const money = g.run.money;
  run(g, ECONOMY.TANKER_DELAY_S);
  const units = Math.ceil(g.stats().tank * ECONOMY.TANKER_FILL);
  const price = Math.ceil(units * ECONOMY.FUEL_PRICE * ECONOMY.TANKER_PRICE_MULT);
  assert.equal(g.ship.fuel, units, 'the tank is filled to the tanker level');
  assert.equal(g.run.money, money - price, 'the fee is taken');
  assert.equal(g.run.fuelEmpty, false);
  assert.equal(g.run.tankerIn, null);
});

test('refuelling at a depot before the tanker arrives cancels the call', () => {
  const g = new Game(SEED);
  g.startRun(SEED);
  g.ship.fuel = 0;
  run(g, 5);
  g.ship.fuel = 30; // as if the player bought fuel at a depot
  run(g, ECONOMY.TANKER_DELAY_S);
  assert.equal(g.ship.fuel, 30, 'the tanker did not come');
  assert.equal(g.run.tankerIn, null);
});

test('body masses are shown as multiples of Earth', () => {
  assert.equal(formatMass(UNIVERSE.EARTH_MU), '1 × Earth');
  assert.equal(formatMass(4.25e6), '10.7 × Earth');
  assert.equal(formatMass(4.2e8), '1,054 × Earth');
  assert.equal(formatMass(4195), '0.011 × Earth');
});
