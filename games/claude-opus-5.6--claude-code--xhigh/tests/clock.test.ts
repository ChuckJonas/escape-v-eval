import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Timetable } from '../src/guidance/timetable.ts';
import { flyLeg } from './pilot.ts';
import { quietGame } from './cadet.ts';

test('the game runs at the same speed at 30 and at 240 frames per second', () => {
  const run = (fps: number): { t: number; x: number; y: number; fuel: number } => {
    const game = quietGame(5);
    const keys = { left: false, right: false, prograde: false, retrograde: false, engine: false, warp: false };
    for (let k = 0; k < fps * 8; k++) {
      const s = k / fps;
      keys.engine = s < 3 || (s >= 4 && s < 4.5);
      keys.right = s >= 3 && s < 3.5;
      keys.warp = s >= 6;
      game.update(1 / fps, keys);
    }
    return { t: game.flight.t, x: game.ship.x, y: game.ship.y, fuel: game.ship.fuel };
  };
  const slow = run(30);
  const fast = run(240);
  assert.ok(Math.abs(slow.t - fast.t) < 0.2, `${slow.t} ${fast.t}`);
  assert.ok(Math.hypot(slow.x - fast.x, slow.y - fast.y) < 12, 'the paths part');
  assert.ok(Math.abs(slow.fuel - fast.fuel) < 0.2, `${slow.fuel} ${fast.fuel}`);
});

test('the timetable knows what a flight costs', () => {
  let off = 0;
  let trips = 0;
  for (const seed of [3, 4, 5]) {
    const game = quietGame(seed * 7919);
    const { flight, system } = game;
    for (const planet of system.planets.filter((b) => b.solid && b !== flight.ship.landed!.body).slice(0, 2)) {
      game.select({ kind: 'body', bodyId: planet.id });
      const table = new Timetable(flight);
      while (table.rows[0] === undefined) table.advance(game.target!, game.intent, 50);
      const now = table.rows[0];
      if (!now) continue;
      const { body, longitude } = flight.ship.landed!;
      const { t, ship } = flight;
      flight.t = now.t;
      flight.placeOn(system, body, longitude);
      const leg = flyLeg(flight, game.target!, { kind: 'land' });
      assert.ok(leg.ok, leg.reason);
      off += Math.abs(leg.fuel - now.fuel) / leg.fuel;
      trips++;
      // Back to the pad for the next trip.
      flight.t = t;
      ship.fuel = game.loadout.tank;
      flight.placeOn(system, body, longitude);
    }
  }
  assert.ok(off / trips < 0.2, `off by ${((off / trips) * 100).toFixed(0)} % on average`);
});
