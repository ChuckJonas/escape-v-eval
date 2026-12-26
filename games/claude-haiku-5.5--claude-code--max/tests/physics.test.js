// Orbits, the integrator, contacts and landing rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Orbit } from '../js/sim/kepler.js';
import { generateSystem } from '../js/sim/universe.js';
import { Integrator, judgeTouchdown } from '../js/sim/physics.js';
import { LANDING } from '../js/core/config.js';
import { KIND } from '../js/sim/system.js';

test('Kepler velocities match the numerical derivative of the position', () => {
  const o = new Orbit({ a: 5000, e: 0.2, mu: 4e6, omega: 0.7, phase: 1.3, dir: -1 });
  const out = new Float64Array(4);
  const p1 = new Float64Array(4);
  const p2 = new Float64Array(4);
  const dt = 1e-4;
  for (const t of [0, 13.7, 88.2]) {
    o.stateAt(t, out, 0);
    o.stateAt(t - dt, p1, 0);
    o.stateAt(t + dt, p2, 0);
    assert.ok(Math.abs((p2[0] - p1[0]) / (2 * dt) - out[2]) < 1e-6);
    assert.ok(Math.abs((p2[1] - p1[1]) / (2 * dt) - out[3]) < 1e-6);
  }
});

test('star-only motion conserves energy to round-off', () => {
  const sys = generateSystem(4242, 0);
  const integ = new Integrator(sys);
  // A free ship in open space, far out, on a bound orbit around the star.
  const r = sys.outerRadius * 1.6;
  const mu = sys.mu[0];
  const v = Math.sqrt(mu / r) * 0.9;
  const s = { x: r, y: 0, vx: 0, vy: v, t: 0 };
  const energy = () => 0.5 * (s.vx * s.vx + s.vy * s.vy) - mu / Math.hypot(s.x, s.y);
  const e0 = energy();
  let worst = 0;
  for (let i = 0; i < 3000; i++) {
    integ.step(s, 1 / 30);
    worst = Math.max(worst, Math.abs((energy() - e0) / e0));
  }
  assert.ok(worst < 1e-9, `relative energy drift ${worst}`);
});

test('circular orbits around planets and moons stay circular inside their spheres', () => {
  for (const [seed, index] of [[4242, 0], [7, 2]]) {
    const sys = generateSystem(seed, index);
    const integ = new Integrator(sys);
    const b = new Float64Array(4 * sys.count);
    for (let bi = 1; bi < sys.count; bi++) {
      const body = sys.bodies[bi];
      // Planets and moons are both checked as centres; stations and derelicts are not.
      if (!body.orbit || body.kind === KIND.STATION || body.kind === KIND.DERELICT) continue;
      for (const f of [1.2, 1.5]) {
        const rr = body.radius * f;
        sys.evaluate(0, b);
        const vc = Math.sqrt(body.mu / rr);
        const st = { x: b[4 * bi] + rr, y: b[4 * bi + 1], vx: b[4 * bi + 2], vy: b[4 * bi + 3] + vc, t: 0 };
        const period = 2 * Math.PI * Math.sqrt((rr ** 3) / body.mu);
        let minD = Infinity;
        let maxD = 0;
        for (let k = 0; k < Math.round(1.5 * period * 30); k++) {
          integ.step(st, 1 / 30);
          sys.evaluate(st.t, b);
          const d = Math.hypot(st.x - b[4 * bi], st.y - b[4 * bi + 1]);
          minD = Math.min(minD, d);
          maxD = Math.max(maxD, d);
        }
        assert.ok((maxD - minD) / rr < 1e-5, `${body.name} at ${f}R spread ${(maxD - minD) / rr}`);
      }
    }
  }
});

test('touchdown verdicts follow the speed and tilt rules', () => {
  const planet = { kind: 'planet', landable: true };
  const gas = { kind: 'gasgiant', landable: false };
  assert.equal(judgeTouchdown(planet, 2, 5, false).outcome, 'safe');
  assert.equal(judgeTouchdown(planet, 2, 5, false).damage, 0);
  const rough = judgeTouchdown(planet, LANDING.V_SAFE + 3, 5, false);
  assert.equal(rough.outcome, 'rough');
  assert.ok(rough.damage > 0);
  assert.equal(judgeTouchdown(planet, LANDING.V_ROUGH + 5, 5, false).outcome, 'fatal');
  assert.equal(judgeTouchdown(planet, 2, LANDING.TILT_ROUGH + 10, false).outcome, 'fatal');
  // Landing legs widen the safe margin.
  assert.equal(judgeTouchdown(planet, LANDING.V_SAFE * 1.2, 5, true).outcome, 'safe');
  assert.equal(judgeTouchdown(gas, 0.5, 0, true).outcome, 'fatal');
});
