// The promises the flight model makes. Run with `npm test` (Node 20 or newer).

import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../js/game/game.js';
import { generateSystem } from '../js/world/generator.js';
import { Galaxy } from '../js/world/galaxy.js';
import { EphemerisCache } from '../js/world/system.js';
import { createMotion, copyMotion, step, stepSize, worldState, SHIP_RADIUS } from '../js/sim/physics.js';
import { predict, Trajectory } from '../js/sim/predict.js';
import { landingLimits, gradeTouchdown } from '../js/sim/landing.js';

const IDLE = { turn: 0, prograde: false, retrograde: false, throttle: false, warp: false };
const save = () => ({ best: 0, runs: 0, wreck: null, settings: { navArrow: true } });
const newGame = (seed = 7) => new Game({ seed, save: save() });

/** Runs the game for `seconds` of the player's time at a frame rate. */
function play(game, seconds, input = {}, fps = 60) {
  for (let i = 0; i < Math.round(seconds * fps); i++) game.update(1 / fps, { ...IDLE, ...input });
}

function altitude(game) {
  const m = game.ship.motion;
  return Math.hypot(m.x, m.y) - game.body.radius - SHIP_RADIUS;
}

test('a coasting ship follows the predicted path exactly', () => {
  const system = generateSystem(1234, '0:0');
  const hearth = system.body('hearth');
  // Low orbit, a high ellipse that reaches Pip, and an escape.
  for (const [x, y, vx, vy] of [[0, 420, -70, 40], [380, 0, 0, 90], [0, -500, 140, 0]]) {
    const start = Object.assign(createMotion(), { ref: hearth.index, x, y, vx, vy });
    const path = predict(system, start, new EphemerisCache(system), new Trajectory(), 150);
    const live = copyMotion(start, createMotion());
    const cache = new EphemerisCache(system);
    const at = {};
    for (let k = 1; k < path.n; k++) {
      step(system, live, stepSize(system, live, cache.at(live.t)), cache);
      worldState(live, cache.at(live.t), at);
      assert.equal(live.t, path.t[k]);
      assert.equal(at.x, path.x[k]);
      assert.equal(at.y, path.y[k]);
    }
  }
});

test('take-off is clean from every side of every moving world', () => {
  const game = newGame();
  for (const id of ['hearth', 'pip', 'ember', 'cinder', 'tallow', 'wick']) {
    const body = game.system.body(id);
    for (let k = 0; k < 12; k++) {
      game.placeLanded(body, (k / 12) * Math.PI * 2);
      game.ship.angle = game.ship.landed.angle;
      game.ship.fuel = game.stats.fuelMax;
      game.ship.hull = game.stats.hullMax;
      game.engineLatch = false;
      game.snapshot();
      play(game, 1.5, { throttle: true });
      assert.equal(game.ship.mode, 'flying', `${id} side ${k}`);
      assert.ok(altitude(game) > 10, `${id} side ${k}: ${altitude(game).toFixed(1)} m`);
      assert.equal(game.ship.hull, game.stats.hullMax);
    }
  }
});

test('low orbits stay bounded for fifty revolutions, moons and all', () => {
  const system = generateSystem(99, '0:0');
  const cache = new EphemerisCache(system);
  for (const id of ['hearth', 'pip', 'ember', 'bellwether', 'tallow']) {
    const body = system.body(id);
    const r = body.radius * 1.35 + 60;
    const m = Object.assign(createMotion(), { ref: body.index, x: r, vy: Math.sqrt(body.mu / r) });
    const end = 50 * 2 * Math.PI * Math.sqrt(r ** 3 / body.mu);
    while (m.t < end) {
      assert.equal(step(system, m, stepSize(system, m, cache.at(m.t)), cache), null);
      assert.equal(m.ref, body.index, id);
      // A moon's tide makes the orbit breathe, but never drift away.
      assert.ok(Math.abs(Math.hypot(m.x, m.y) - r) < r * 0.15, id);
    }
  }
});

test('the game runs at the same speed at 30 and at 240 frames a second', () => {
  const at = [30, 240].map((fps) => {
    const game = newGame();
    play(game, 1.2, { throttle: true }, fps);
    play(game, 3, {}, fps);
    return { alt: altitude(game), fuel: game.ship.fuel };
  });
  assert.ok(Math.abs(at[0].alt - at[1].alt) < 4, JSON.stringify(at));
  assert.ok(Math.abs(at[0].fuel - at[1].fuel) < 4, JSON.stringify(at));
});

test('time warp does not make the controls stronger', () => {
  const spin = [false, true].map((warp) => {
    const game = newGame();
    play(game, 1.2, { throttle: true });
    game.ship.stabilizer = false;
    play(game, 0.2, { turn: 1, warp });
    return game.ship.spin;
  });
  assert.ok(Math.abs(spin[0] - spin[1]) < 0.12, spin.join(' vs '));
});

test('a tap shorter than a physics step still fires the engine', () => {
  const game = newGame();
  play(game, 1.2, { throttle: true });
  play(game, 1);
  const fuel = game.ship.fuel;
  game.update(1 / 240, { ...IDLE, throttle: true });
  play(game, 0.5);
  assert.ok(game.ship.fuel < fuel);
});

test('generation is repeatable and systems are well formed', () => {
  const a = new Galaxy(5);
  const b = new Galaxy(5);
  for (let ring = 1; ring <= 7; ring++) {
    for (let slot = 0; slot < 12; slot++) {
      const id = `${ring}:${slot}`;
      const system = a.system(id);
      assert.equal(JSON.stringify(system.bodies), JSON.stringify(b.system(id).bodies));
      const planets = system.bodies.filter((x) => x.kind === 'planet');
      assert.ok(planets.length >= 2, id);
      for (let i = 1; i < planets.length; i++) {
        const gap = planets[i].rail.r - planets[i - 1].rail.r;
        assert.ok(gap > planets[i].soi + planets[i - 1].soi, `${id}: spheres overlap`);
      }
      assert.ok(system.bodies.some((x) => x.station), `${id}: nowhere to refuel`);
    }
  }
});

test('landing verdicts: safe, rough and fatal', () => {
  const limits = landingLimits(0);
  assert.equal(gradeTouchdown(10, 5, 0.1, limits).grade, 'safe');
  assert.equal(gradeTouchdown(28, 0, 0, limits).grade, 'rough');
  assert.equal(gradeTouchdown(45, 0, 0, limits).grade, 'fatal');
  assert.equal(gradeTouchdown(12, 0, 1.3, limits).grade, 'fatal');
  // Tipping over at a crawl is damage, not the end.
  assert.equal(gradeTouchdown(1, 0, 2.5, limits).grade, 'rough');
});

test('the navigation computer gives advice for every kind of target', () => {
  const game = newGame();
  const home = game.systemId;
  const neighbour = game.galaxy.neighbours(home, game.stats.range)[0].id;
  const specs = [
    { system: neighbour }, // another star
    { system: home, body: 'pip' }, // a world picked from the map
    { system: home, body: 'bellwether' }, // nothing can land on it
    { system: home, body: 'hearth', angle: 0, station: true }, // a pad
  ];
  play(game, 1.5, { throttle: true });
  for (const spec of specs) {
    game.setTarget({ type: 'place', spec });
    play(game, 1);
    assert.ok(game.navigator.cue, `advice for ${JSON.stringify(spec)}`);
  }
});

test('a short tank still jumps off the gold arc, at no less than the gold price', () => {
  const game = newGame();
  const full = game.jumpCost(10, false);
  const gold = game.jumpCost(10, true);
  assert.equal(game.jumpCost(10, false, gold), gold);
  assert.equal(game.jumpCost(10, false, full + 500), full);
  assert.ok(game.jumpCost(10, false, full - 1) < full - 1, 'leaves something in the tank');
  assert.equal(game.jumpCost(10, true, 0), gold);
});

test('a pulsar destination is flagged until the ship is shielded', () => {
  const game = newGame();
  let pulsar = null;
  for (let ring = 4; ring < 7 && !pulsar; ring++) {
    for (let slot = 0; slot < 24 && !pulsar; slot++) {
      if (game.galaxy.system(`${ring}:${slot}`).starType === 'neutron') pulsar = `${ring}:${slot}`;
    }
  }
  assert.ok(pulsar, 'a pulsar within reach of the search');
  game.setTarget({ type: 'place', spec: { system: pulsar } });
  assert.match(game.resolveTarget().warn.label, /Lead lining/);
  game.levels.rad = 1;
  assert.equal(game.resolveTarget().warn, null);
});
