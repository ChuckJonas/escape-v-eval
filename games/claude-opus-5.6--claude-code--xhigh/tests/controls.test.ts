import assert from 'node:assert/strict';
import { test } from 'node:test';
import { motion } from '../src/core/math.ts';
import { Flight } from '../src/sim/flight.ts';
import { BASE_STATS, createShip } from '../src/sim/ship.ts';
import { Trajectory } from '../src/sim/trajectory.ts';
import { TICK } from '../src/sim/tuning.ts';
import { Universe } from '../src/universe/universe.ts';
import { IDLE } from './helpers.ts';

test('controls change the flight by the same amount at any warp', () => {
  const run = (warp: number): { dv: number; angle: number; fuel: number } => {
    const flight = new Flight(new Universe(1), createShip(BASE_STATS), BASE_STATS, 0);
    // Deep space, far from any pull.
    flight.ship.x = 21_000;
    flight.ship.y = 21_000;
    const pilotSeconds = 2;
    for (let k = 0; k < (pilotSeconds * warp) / TICK; k++) flight.tick({ turn: 0, aim: null, throttle: 1 }, warp);
    const dv = Math.hypot(flight.ship.vx, flight.ship.vy);
    for (let k = 0; k < (0.3 * warp) / TICK; k++) flight.tick({ turn: 1, aim: null, throttle: 0 }, warp);
    return { dv, angle: flight.ship.spin, fuel: flight.ship.fuel };
  };
  const a = run(1);
  const b = run(6);
  assert.ok(Math.abs(a.dv - b.dv) < 0.5, `${a.dv} ${b.dv}`);
  assert.ok(Math.abs(a.angle - b.angle) < 0.05);
  assert.ok(Math.abs(a.fuel - b.fuel) < 0.05);
});

test('a current carries a ship to the next system and lets it out slowly', () => {
  for (const seed of [1, 2, 3]) {
    const u = new Universe(seed);
    // Around home, and far out, where the systems are larger and the currents shorter.
    for (const [ai, aj, i, j] of [[0, 0, 1, 0], [0, 0, 0, 1], [0, 0, -1, 0], [0, 0, 0, -1], [6, 0, 7, 0], [0, 5, 0, 4]] as const) {
      const lane = u.lane(ai, aj, i, j);
      const flight = new Flight(u, createShip(BASE_STATS), BASE_STATS, 0);
      const forward = lane.a === `${ai},${aj}`;
      const start = forward ? lane.from : lane.to;
      const dir = forward ? 1 : -1;
      flight.ship.x = start.x - lane.ux * dir * 100 - lane.uy * 200;
      flight.ship.y = start.y - lane.uy * dir * 100 + lane.ux * 200;
      flight.ship.vx = lane.ux * dir * 90;
      flight.ship.vy = lane.uy * dir * 90;
      const path = new Trajectory();
      path.update(flight.flow, flight.ship, 0, 60, false);
      let arrived = 0;
      let worst = 0;
      const p = motion();
      for (let k = 0; k < 60 / TICK && !arrived; k++) {
        flight.tick(IDLE);
        path.at(flight.t, p);
        worst = Math.max(worst, Math.hypot(p.x - flight.ship.x, p.y - flight.ship.y));
        const s = flight.system;
        if (s.id === `${i},${j}` && Math.hypot(flight.ship.x - s.x, flight.ship.y - s.y) < s.edge * 0.98) arrived = flight.t;
      }
      assert.ok(arrived > 10 && arrived < 45, `ride took ${arrived}`);
      const v = Math.hypot(flight.ship.vx, flight.ship.vy);
      assert.ok(v < 230, `left the current at ${v}`);
      assert.ok(worst < 3, `ride is off by ${worst}`);
    }
  }
});
