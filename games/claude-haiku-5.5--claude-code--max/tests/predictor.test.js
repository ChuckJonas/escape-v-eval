// The predicted coast must be the flight, step for step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../js/game/game.js';
import { SIM } from '../js/core/config.js';

/** Advance the game by n fixed steps, as the frame loop does at 1x speed. */
function run(game, n) {
  for (let i = 0; i < n; i++) game.advance(SIM.STEP, false);
}

test('the run starts landed at Outpost Halo in sector 0', () => {
  const game = new Game(4242);
  game.startRun(4242);
  assert.ok(game.ship.landed, 'the ship starts landed');
  assert.equal(game.system.name, 'Brisa');
  assert.equal(game.system.bodies[game.ship.landed.body].id, 'halo');
});

test('a coasting ship follows the stored prediction exactly', () => {
  const game = new Game(4242);
  game.startRun(4242);

  // Take off: 2 s of engine, then let the engine fall off.
  game.controls.engine = true;
  run(game, Math.round(2 / SIM.STEP));
  game.controls.engine = false;
  run(game, 30);
  assert.ok(!game.ship.landed, 'the ship is airborne');
  assert.ok(!game.ship.dead, 'the ship survived takeoff');

  // Copy the stored path now. Later steps must reproduce it bit for bit.
  const p = game.predictor;
  assert.ok(p.matches(game.ship), 'the predictor is tracking the coasting ship');
  const base = p.baseStep;
  const n = p.n;
  const px = p.px.slice(0, n);
  const py = p.py.slice(0, n);
  assert.ok(n > 600, `the stored path covers ${n} steps`);

  let checked = 0;
  let worst = 0;
  for (let i = 0; i < 600 && !game.ship.dead && !game.ship.landed; i++) {
    game.advance(SIM.STEP, false);
    const k = game.ship.step - base;
    if (k < 0 || k >= n) break;
    worst = Math.max(worst, Math.abs(game.ship.x - px[k]), Math.abs(game.ship.y - py[k]));
    checked++;
  }
  assert.ok(checked >= 300, `compared ${checked} steps`);
  assert.equal(worst, 0, `coast deviates from the stored prediction by ${worst} km`);
});
