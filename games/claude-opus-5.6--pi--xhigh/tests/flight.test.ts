import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '../src/game/game.ts';
import { surfaceGravity } from '../src/sim/body.ts';
import { DT } from '../src/sim/constants.ts';
import { maxAcceleration, shipMass } from '../src/sim/ship.ts';
import { IDLE, landOn, orbitAround, run } from './helpers.ts';

test('a coasting ship is exactly on its predicted path', () => {
  for (const seed of [1, 2, 3]) {
    const game = new Game(seed);
    run(game, 3.6, { engine: true });
    run(game, 0.2);
    const { path, ship } = game;
    const checks = [5, 20, 45].map((seconds) => {
      const step = game.step + Math.round(seconds / DT);
      const i = path.indexOf(step);
      return { step, x: path.x[i]!, y: path.y[i]!, vx: path.vx[i]! };
    });
    const end = path.contact ? path.end : Infinity;
    for (const check of checks) {
      if (check.step >= end) break;
      while (game.step < check.step) game.frame(DT, IDLE);
      assert.equal(ship.x, check.x);
      assert.equal(ship.y, check.y);
      assert.equal(ship.vx, check.vx);
    }
  }
});

test('the ship hits the ground when and where the path says', () => {
  const game = new Game(4);
  run(game, 2.2, { engine: true });
  run(game, 0.1);
  const { path } = game;
  assert.ok(path.contact, 'a short hop comes down again');
  const { end } = path;
  const { angle } = path.contact;
  let landed = -1;
  let speed = 0;
  game.events.on('landed', (e) => {
    landed = game.step;
    speed = e.speed;
  });
  const predicted = Math.hypot(path.contact.relVx, path.contact.relVy);
  while (landed < 0 && !game.over && game.step < end + 60) game.frame(DT, IDLE);
  assert.equal(landed, end);
  assert.equal(speed, predicted);
  const state = game.stateRelativeTo(game.landedOn!);
  assert.ok(Math.abs(Math.atan2(state.dy, state.dx) - angle) < 0.01);
});

test('takeoff works from every side of every moving body, and never hits it', () => {
  for (const seed of [1, 7]) {
    for (const cell of [[0, 0], [1, 0], [2, 1], [3, 1]] as const) {
      const probe = new Game(seed);
      const bodies = probe.universe.systemAt(cell[0], cell[1]).bodies.filter((b) => b.landable);
      for (const { id } of bodies) {
        for (let side = 0; side < 8; side++) {
          const game = new Game(seed);
          const body = game.universe.body(id);
          landOn(game, body, (side / 8) * Math.PI * 2);
          if (maxAcceleration(game.ship) < surfaceGravity(body) * 1.05) continue;
          const events: string[] = [];
          game.events.on('landed', () => events.push('landed'));
          game.events.on('hit', () => events.push('hit'));
          // Long enough to be clear of the ground, and not to reach the next body.
          for (let i = 0; i < 240 && game.stateRelativeTo(body).altitude < 22; i++) {
            game.frame(DT, { ...IDLE, engine: true });
          }
          const where = `${body.name} (${body.terrain}), side ${side}, seed ${seed}`;
          assert.deepEqual(events, [], where);
          assert.equal(game.ship.landed, null, where);
          assert.equal(game.over, null, where);
          assert.ok(game.stateRelativeTo(body).altitude > 10, where);
        }
      }
    }
  }
});

test('a tap on the engine only makes a safe little hop', () => {
  for (let side = 0; side < 12; side++) {
    const game = new Game(5);
    landOn(game, game.system.gateway, (side / 12) * Math.PI * 2);
    run(game, 0.7, { engine: true });
    run(game, 6);
    assert.ok(game.ship.landed);
    assert.equal(game.ship.hull, 100);
  }
});

test('a landed ship stays put and safe for as long as the player waits', () => {
  const game = new Game(6);
  run(game, 200, { warp: true });
  assert.ok(game.time > 900);
  assert.equal(game.ship.hull, 100);
  assert.ok(Math.abs(game.stateRelativeTo(game.landedOn!).altitude) < 1e-6);
});

test('orbits around planets and moons stay closed', () => {
  const game = new Game(8);
  for (const body of game.system.bodies.filter((b) => b.kind === 'planet' || b.kind === 'moon' || b.kind === 'giant')) {
    const altitude = (body.atmosphere?.height ?? 0) + body.radius * 0.25;
    if (body.radius + altitude > body.influence * 0.78) continue;
    const probe = new Game(8);
    const twin = probe.universe.body(body.id);
    orbitAround(probe, twin, altitude);
    let low = Infinity;
    let high = 0;
    for (let i = 0; i < 60 * 90; i++) {
      probe.frame(DT, IDLE);
      const now = probe.stateRelativeTo(twin).altitude;
      low = Math.min(low, now);
      high = Math.max(high, now);
    }
    assert.ok(probe.ship.landed === null && !probe.over, body.name);
    assert.ok(high - low < body.radius * 0.25, `${body.name}: ${low.toFixed(1)} to ${high.toFixed(1)}`);
  }
});

test('a pass behind a planet gives speed, and a pass in front takes some', () => {
  const gains: number[] = [];
  for (const side of [-1, 1]) {
    const game = new Game(9);
    const giant = game.system.bodies.find((b) => b.kind === 'giant')!;
    const v = { x: 0, y: 0 };
    game.system.bodyVelocity(giant, 0, v);
    const speed = Math.hypot(v.x, v.y);
    const ux = v.x / speed;
    const uy = v.y / speed;
    // Relative to the planet, the ship comes in across its track, ahead of it or behind it.
    const aside = giant.radius * 2.6 * side;
    const start = Math.sqrt((giant.influence * 0.99) ** 2 - aside ** 2);
    const { ship } = game;
    ship.landed = null;
    ship.x = game.system.bodyX(giant, 0) + ux * aside + uy * start;
    ship.y = game.system.bodyY(giant, 0) + uy * aside - ux * start;
    ship.vx = v.x - uy * 60;
    ship.vy = v.y + ux * 60;
    const before = Math.hypot(ship.vx, ship.vy);
    game.path.restart(ship, 0);
    let gain = NaN;
    for (let i = 0; i < 60 * 60 && Number.isNaN(gain) && !game.over; i++) {
      game.frame(DT, IDLE);
      if (i > 120 && game.region === null) gain = Math.hypot(ship.vx, ship.vy) - before;
    }
    gains.push(gain);
  }
  const [behind, ahead] = gains;
  assert.ok(behind! > 25, `behind: ${behind}`);
  assert.ok(ahead! < -15, `ahead: ${ahead}`);
});

test('the flight is the same at 30, 60, 144, and 240 frames per second', () => {
  const results = [30, 60, 144, 240].map((fps) => {
    const game = new Game(10);
    run(game, 5, { engine: true }, fps);
    run(game, 5, {}, fps);
    return { x: game.ship.x, y: game.ship.y, fuel: game.ship.fuel, step: game.step };
  });
  for (const r of results) {
    assert.ok(Math.abs(r.step - results[1]!.step) <= 1);
    assert.ok(Math.abs(r.fuel - results[1]!.fuel) < 0.02);
  }
});

test('the stabilizer stops a turn, and without it the ship keeps turning', () => {
  const game = new Game(11);
  run(game, 4, { engine: true });
  run(game, 0.3, { left: true });
  assert.ok(game.ship.spin < -0.5, 'left is counter-clockwise on the screen');
  run(game, 1.2);
  assert.equal(game.ship.spin, 0);
  game.ship.stabilizer = false;
  run(game, 0.3, { right: true });
  const { spin } = game.ship;
  run(game, 1);
  assert.equal(game.ship.spin, spin);
});

test('prograde and retrograde point the ship and hold it there', () => {
  const game = new Game(12);
  orbitAround(game, game.system.gateway, 80);
  for (const [key, sign] of [['prograde', 1], ['retrograde', -1]] as const) {
    run(game, 3, { [key]: true });
    const v = game.travelVelocity();
    const off = Math.cos(game.ship.angle - Math.atan2(v.y * sign, v.x * sign));
    assert.ok(off > 0.99, `${key}: ${off}`);
  }
});

test('time warp does not make the controls stronger', () => {
  const measure = (warp: boolean) => {
    const game = new Game(13);
    orbitAround(game, game.system.gateway, 90);
    const { ship } = game;
    ship.angle = 0;
    const mass = shipMass(ship);
    run(game, 0.5, { right: true, warp });
    const turned = ship.spin;
    run(game, 1, { engine: true, warp });
    return { turned, burned: mass - shipMass(ship) };
  };
  const normal = measure(false);
  const warped = measure(true);
  assert.ok(Math.abs(normal.turned - warped.turned) < 0.15);
  assert.ok(Math.abs(normal.burned - warped.burned) < 0.01);
});

test('time runs faster only while warp is held', () => {
  const game = new Game(14);
  orbitAround(game, game.system.gateway, 90);
  const before = game.time;
  run(game, 4, { warp: true });
  const fast = game.time - before;
  run(game, 1);
  const slow = game.time - before - fast;
  assert.ok(fast > 15);
  assert.ok(Math.abs(slow - 1) < 0.05);
});
