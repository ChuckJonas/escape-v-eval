import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, predict } from '../js/flight.js';
import { DT, GEAR, TAU, dist, location, surfaceState } from '../js/world.js';

function dock(game, body, tick, normal) {
  game.tick = tick;
  game.system = body.system;
  Object.assign(game.ship, surfaceState(body, normal, tick), {
    landed: body,
    angle: normal,
    normal,
    spin: 0,
    power: 0,
    fieldCache: null,
  });
}

function enterCircularOrbit(game, body) {
  const centre = location(body, game.tick);
  const radius = body.radius * 1.23 + GEAR;
  Object.assign(game.ship, {
    landed: null,
    x: centre.x + radius,
    y: centre.y,
    vx: centre.vx,
    vy: centre.vy + Math.sqrt(body.mu / radius),
  });
  return radius;
}

test('every side of a moving planet or moon releases cleanly under thrust', () => {
  for (const seed of [63, 89338]) {
    const universe = new Game(seed).world;
    for (const [i, j] of [
      [0, 0],
      [2, -3],
    ]) {
      const count = universe.system(i, j).bodies.length;
      for (let index = 1; index < count; index++) {
        for (const tick of [0, 1931, 7217]) {
          for (let side = 0; side < 16; side++) {
            const game = new Game(seed);
            const body = game.world.system(i, j).bodies[index];
            dock(game, body, tick, (side * TAU) / 16);
            for (let k = 0; k < 65; k++) game.tickFlight({ thrust: true });
            const trial = `${body.id}, phase ${tick}, side ${side}`;
            assert.equal(game.ship.landed, null, trial);
            assert.equal(game.lastContact, null, trial);
            assert.equal(game.ended, '', trial);
            assert.ok(game.altitude > 2, trial);
          }
        }
      }
    }
  }
});

test('the star moves and the system centre of mass remains at rest', () => {
  const system = new Game(108).system;
  assert.ok(dist(location(system.star, 0), location(system.star, 1800)) > 1);
  for (const tick of [0, 183, 10500, 96000]) {
    const sum = { x: 0, y: 0, vx: 0, vy: 0 };
    let mass = 0;
    for (const body of system.bodies) {
      const p = location(body, tick);
      mass += body.mu;
      for (const k of Object.keys(sum)) sum[k] += body.mu * p[k];
    }
    assert.ok(Math.abs(sum.x / mass - system.x) < 1e-9);
    assert.ok(Math.abs(sum.y / mass - system.y) < 1e-9);
    assert.ok(Math.hypot(sum.vx, sum.vy) / mass < 1e-9);
  }
});

test('low unpowered orbits stay circular as their primaries move', () => {
  for (const index of [1, 2, 4, 5]) {
    const game = new Game(98888);
    const body = game.system.bodies[index];
    const radius = enterCircularOrbit(game, body);
    const period = TAU * Math.sqrt(radius ** 3 / body.mu);
    let worstError = 0;
    for (let k = 0; k < (5 * period) / DT; k++) {
      game.tickFlight();
      const error = Math.abs(dist(game.ship, location(body, game.tick)) - radius);
      worstError = Math.max(worstError, error);
    }
    assert.equal(game.ship.landed, null);
    assert.equal(game.ended, '');
    assert.ok(worstError < 0.02, `${body.name} radial error ${worstError} m`);
  }
});

test('the coast plot reproduces live flight and moving-surface impacts', () => {
  let sampleCount = 0,
    contacts = 0;
  for (const burn of [30, 54, 90, 126, 150, 198, 252]) {
    const game = new Game(68988);
    for (let k = 0; k < burn; k++) game.tickFlight({ thrust: true });
    const forecast = predict(game);
    const samples = new Map(forecast.points.map((p) => [p.tick, p]));
    for (let k = 0; k < 36 / DT; k++) {
      game.tickFlight();
      if (game.lastContact) {
        assert.equal(forecast.impact.at, game.lastContact.at);
        assert.equal(forecast.impact.body.id, game.lastContact.body.id);
        assert.equal(forecast.impact.speed, game.lastContact.speed);
        assert.equal(forecast.impact.result, game.lastContact.result);
        contacts++;
        break;
      }
      const point = samples.get(game.tick);
      if (point) {
        assert.equal(point.x, game.ship.x);
        assert.equal(point.y, game.ship.y);
        sampleCount++;
      }
      if (game.ended) break;
    }
  }
  assert.ok(sampleCount > 1000);
  assert.ok(contacts >= 2);
});

test('the forecast ends at the real thermal loss, including installed protection', () => {
  for (const protectedHull of [false, true]) {
    const game = new Game(3469);
    game.ship.hull = 8;
    if (protectedHull) game.ship.installed.add('liner');
    enterCircularOrbit(game, game.system.bodies[3]);
    const prediction = predict(game);
    assert.ok(prediction.thermalLoss);
    while (!game.ended && game.tick < 2161) game.tickFlight();
    assert.equal(game.tick, prediction.thermalLoss.tick);
    assert.match(game.ended, /Thermal overload/);
  }
});

test('a relay contract stays selected across the sector boundary and pays once', () => {
  const game = new Game(474);
  const home = game.system;
  const next = game.world.system(1, 0);
  const job = game.makeTransit(next);
  game.missions[0] = job;
  game.select(job);
  const length = dist(home, next);
  const dx = (next.x - home.x) / length,
    dy = (next.y - home.y) / length;
  Object.assign(game.ship, {
    x: job.beacon.x - 1450 * dx,
    y: job.beacon.y - 1450 * dy,
    vx: 111 * dx,
    vy: 111 * dy,
    landed: null,
  });
  let crossed = false;
  for (let k = 0; k < 1500 && !game.earned; k++) {
    const previous = game.system;
    game.tickFlight();
    if (previous !== game.system) {
      crossed = true;
      assert.equal(game.target, job);
      assert.equal(game.earned, 0);
    }
  }
  assert.ok(crossed);
  assert.equal(game.system, next);
  assert.equal(game.earned, job.reward);
  assert.equal(game.credits, 120 + job.reward);
  assert.ok(!game.missions.includes(job));
  for (let k = 0; k < 90; k++) game.tickFlight();
  assert.equal(game.total, 1);
});
