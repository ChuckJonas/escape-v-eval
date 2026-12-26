import assert from 'node:assert/strict';
import { test } from 'node:test';
import { motion } from '../src/core/math.ts';
import { bodyMotion } from '../src/sim/ephemeris.ts';
import { Universe } from '../src/universe/universe.ts';

test('no comet flies through a planet or a moon', () => {
  const at = motion();
  const other = motion();
  let comets = 0;
  for (const seed of [1, 2, 3]) {
    const universe = new Universe(seed);
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        const system = universe.system(i, j);
        for (const comet of system.bodies.filter((b) => b.kind === 'comet')) {
          comets++;
          for (let t = 0; t < 2400; t += 0.4) {
            bodyMotion(system, comet, t, at);
            for (const body of system.bodies) {
              if (body === comet || body.kind === 'star') continue;
              bodyMotion(system, body, t, other);
              const free = Math.hypot(at.x - other.x, at.y - other.y) - body.radius - comet.radius;
              assert.ok(free > 0, `${comet.name} meets ${body.name} in ${system.name} at ${t.toFixed(0)} s`);
            }
          }
        }
      }
    }
  }
  assert.ok(comets > 20);
});
