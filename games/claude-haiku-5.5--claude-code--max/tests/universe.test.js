// Generated systems: determinism, the fixed first sector, and sphere-of-influence sizes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSystem } from '../js/sim/universe.js';
import { KIND } from '../js/sim/system.js';

test('the same seed and sector always give the same system', () => {
  const a = generateSystem(77, 3);
  const b = generateSystem(77, 3);
  assert.equal(a.count, b.count);
  assert.deepEqual(
    a.bodies.map((x) => x.name),
    b.bodies.map((x) => x.name),
  );
  assert.deepEqual(Array.from(a.radius), Array.from(b.radius));
});

test('sector 0 is the tutorial sector: Brisa, Tess, Cinder, Marrow and Halo', () => {
  const sys = generateSystem(4242, 0);
  assert.equal(sys.name, 'Brisa');
  for (const id of ['planet0', 'planet0-moon0', 'planet1', 'halo']) {
    assert.ok(sys.indexOf(id) >= 0, `missing ${id}`);
  }
  assert.equal(sys.bodies[sys.indexOf('planet0-moon0')].name, 'Tess');
});

test('Halo orbits inside its parent planet sphere, clear of the surface', () => {
  const sys = generateSystem(4242, 0);
  const halo = sys.bodies[sys.indexOf('halo')];
  const parent = sys.bodies[halo.parent];
  assert.equal(parent.kind, KIND.PLANET);
  assert.ok(halo.orbit.a < sys.soi[halo.parent], 'station orbit must be inside the planet sphere');
  assert.ok(halo.orbit.a > parent.radius * 1.2, 'station orbit must clear the surface');
});

test('moon spheres hold the moon surface and its low orbits', () => {
  for (const [seed, index] of [[4242, 0], [1, 5], [9, 11]]) {
    const sys = generateSystem(seed, index);
    for (let i = 1; i < sys.count; i++) {
      const b = sys.bodies[i];
      if (!b.id.includes('moon')) continue;
      assert.ok(sys.soi[i] >= 2.3 * b.radius, `${b.name} sphere ${sys.soi[i]} vs radius ${b.radius}`);
      assert.ok(sys.soi[i] < sys.soi[b.parent], `${b.name} sphere must sit inside its planet's`);
    }
  }
});

test('planet and gas giant spheres are 2.1 radii: larger than the body, never more', () => {
  const sys = generateSystem(12345, 4);
  for (let i = 1; i < sys.count; i++) {
    const b = sys.bodies[i];
    if (b.kind !== KIND.PLANET && b.kind !== KIND.GASGIANT) continue;
    assert.ok(sys.soi[i] > b.radius);
    assert.ok(sys.soi[i] <= 2.1 * b.radius + 1e-9);
  }
});
