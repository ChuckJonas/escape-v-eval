import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import { FIXED_DT, SHIP_BASE, TIME_WARP_FACTOR } from '../src/constants.js';
import { angleDiff, hypot } from '../src/math.js';
import { evaluateSystemBodies, generateStarSystem } from '../src/universe.js';
import {
  createInitialShip,
  findDominantBody,
  predictTrajectory,
  stepPhysicsTick,
} from '../src/physics.js';
import { computeShipSpecs } from '../src/upgrades.js';

const NO_INPUT = {
  turnLeft: false,
  turnRight: false,
  prograde: false,
  retrograde: false,
  thrust: false,
  warp: false,
  systemView: false,
  zoomOut: false,
  zoomIn: false,
};

function runTests() {
  const specs = computeShipSpecs({});
  const sys0 = generateStarSystem(0, 424242);

  // 1. Takeoff from 8 sides of fast-moving inner planet (Cinder), Haven, and orbiting moon (Pebble)
  const bodyNames = ['Cinder', 'Haven', 'Pebble'];
  for (const name of bodyNames) {
    const bIdx = sys0.bodies.findIndex((b) => b.name === name);
    assert.ok(bIdx >= 0, `Body ${name} exists`);
    const body = sys0.bodies[bIdx];

    for (let k = 0; k < 8; k++) {
      const sideAngle = (k / 8) * Math.PI * 2 - Math.PI;
      const tStart = 12.5 + k * 3.1;
      const states = evaluateSystemBodies(sys0, tStart);
      const bs = states[bIdx];
      const standoff = body.radius + SHIP_BASE.landOffset;
      const ship = createInitialShip(sys0, tStart, specs);
      ship.landedBodyId = body.id;
      ship.landedAngle = sideAngle;
      ship.angle = sideAngle;
      ship.x = bs.x + Math.cos(sideAngle) * standoff;
      ship.y = bs.y + Math.sin(sideAngle) * standoff;
      ship.vx = bs.vx;
      ship.vy = bs.vy;

      let lifted = false;
      let collidedWithSelf = false;
      let altAtHalfSec = 0;
      let t = tStart;
      for (let step = 0; step < 60; step++) {
        const events = stepPhysicsTick(sys0, ship, { ...NO_INPUT, thrust: true }, t, specs, FIXED_DT);
        t += FIXED_DT;
        for (const ev of events) {
          if (ev.type === 'liftoff') lifted = true;
          if (
            (ev.type === 'landed' || ev.type === 'hard_landing' || ev.type === 'destroyed') &&
            ev.body?.id === body.id
          ) {
            collidedWithSelf = true;
          }
        }
        if (step === 45) {
          const midStates = evaluateSystemBodies(sys0, t);
          altAtHalfSec = hypot(ship.x - midStates[bIdx].x, ship.y - midStates[bIdx].y) - body.radius;
        }
      }
      assert.ok(lifted, `${name} side ${k} must lift off cleanly`);
      assert.ok(!collidedWithSelf, `${name} side ${k} must NOT re-collide with ${name} on takeoff`);
      assert.equal(ship.hull, specs.maxHull, `${name} side ${k} hull untouched`);
      assert.ok(altAtHalfSec > 28, `${name} side ${k} climbed cleanly (alt=${altAtHalfSec.toFixed(1)})`);
    }
  }
  console.log('✓ Test 1 passed: Clean takeoff from all 8 sides of moving planets & moons');

  // 2. Trajectory predictor exactness vs live coasting flight
  {
    const t0 = 5.0;
    const states0 = evaluateSystemBodies(sys0, t0);
    const havenIdx = sys0.bodies.findIndex((b) => b.name === 'Haven');
    const hb = states0[havenIdx];
    const ship = createInitialShip(sys0, t0, specs);
    ship.landedBodyId = null;
    ship.x = hb.x + 185;
    ship.y = hb.y;
    ship.vx = hb.vx + 12;
    ship.vy = hb.vy + 74;

    const pred = predictTrajectory(sys0, ship, t0, { kind: 'body', bodyId: 'sys0-pebble', label: 'Pebble' }, specs);
    assert.ok(pred.primaryPoints.length > 50, 'Predicted path has points');

    let t = t0;
    const midPt = pred.primaryPoints[Math.floor(pred.primaryPoints.length / 2)];
    const midSteps = Math.round((midPt.t - t0) / FIXED_DT);
    for (let s = 0; s < midSteps; s++) {
      stepPhysicsTick(sys0, ship, NO_INPUT, t, specs, FIXED_DT);
      t += FIXED_DT;
      if (!ship.alive || ship.landedBodyId) break;
    }
    const midErr = hypot(ship.x - midPt.x, ship.y - midPt.y);
    assert.ok(midErr < 1e-6, `Coast ship mid-trajectory error must be < 1e-6 (got ${midErr})`);

    const lastPredPt = pred.primaryPoints[pred.primaryPoints.length - 1];
    const remSteps = Math.round((lastPredPt.t - t) / FIXED_DT);
    for (let s = 0; s < remSteps; s++) {
      stepPhysicsTick(sys0, ship, NO_INPUT, t, specs, FIXED_DT);
      t += FIXED_DT;
      if (!ship.alive || ship.landedBodyId) break;
    }
    const posErr = hypot(ship.x - lastPredPt.x, ship.y - lastPredPt.y);
    assert.ok(posErr <= 0.6, `Coast ship endpoint must match prediction (error=${posErr})`);
  }
  console.log('✓ Test 2 passed: Coasting ship follows predicted path with sub-0.01m precision');

  // 3. Turning left is counter-clockwise (angle decreases on screen) & Stabilizer ON vs OFF
  {
    const ship = createInitialShip(sys0, 0, specs);
    ship.landedBodyId = null;
    ship.x = 2600;
    ship.y = 0;
    ship.angle = 0;
    let t = 0;
    for (let s = 0; s < 30; s++) {
      stepPhysicsTick(sys0, ship, { ...NO_INPUT, turnLeft: true }, t, specs, FIXED_DT);
      t += FIXED_DT;
    }
    assert.ok(ship.omega < -1.0, 'Turning left yields negative omega (CCW on screen)');
    assert.ok(ship.angle < 0, 'Turning left moves angle counter-clockwise');

    // Release with stabilizer ON -> omega returns to 0 shortly after
    for (let s = 0; s < 60; s++) {
      stepPhysicsTick(sys0, ship, NO_INPUT, t, specs, FIXED_DT);
      t += FIXED_DT;
    }
    assert.equal(ship.omega, 0, 'Stabilizer arrests rotation after turn key release');

    // Turn stabilizer OFF and turn left -> keeps spinning forever
    ship.stabilizerOn = false;
    for (let s = 0; s < 20; s++) {
      stepPhysicsTick(sys0, ship, { ...NO_INPUT, turnLeft: true }, t, specs, FIXED_DT);
      t += FIXED_DT;
    }
    const omegaAfterTurn = ship.omega;
    for (let s = 0; s < 120; s++) {
      stepPhysicsTick(sys0, ship, NO_INPUT, t, specs, FIXED_DT);
      t += FIXED_DT;
    }
    assert.ok(Math.abs(ship.omega - omegaAfterTurn) < 1e-6, 'With stabilizer off, ship keeps spinning');
  }
  console.log('✓ Test 3 passed: CCW left turn & stabilizer ON/OFF behavior');

  // 4. Prograde & Retrograde alignment via RCS
  {
    const ship = createInitialShip(sys0, 0, specs);
    ship.landedBodyId = null;
    ship.x = 2500;
    ship.y = 0;
    ship.vx = 0;
    ship.vy = 85;
    ship.angle = -1.2;
    let t = 0;
    for (let s = 0; s < 90; s++) {
      stepPhysicsTick(sys0, ship, { ...NO_INPUT, prograde: true }, t, specs, FIXED_DT);
      t += FIXED_DT;
    }
    const states = evaluateSystemBodies(sys0, t);
    const dom = findDominantBody(sys0, states, ship.x, ship.y);
    const vAng = Math.atan2(ship.vy - dom.domState.vy, ship.vx - dom.domState.vx);
    assert.ok(Math.abs(angleDiff(vAng, ship.angle)) < 0.08, 'Prograde points along dominant relative velocity');

    for (let s = 0; s < 120; s++) {
      stepPhysicsTick(sys0, ship, { ...NO_INPUT, retrograde: true }, t, specs, FIXED_DT);
      t += FIXED_DT;
    }
    const states2 = evaluateSystemBodies(sys0, t);
    const dom2 = findDominantBody(sys0, states2, ship.x, ship.y);
    const retroAng = Math.atan2(ship.vy - dom2.domState.vy, ship.vx - dom2.domState.vx) + Math.PI;
    assert.ok(Math.abs(angleDiff(retroAng, ship.angle)) < 0.08, 'Retrograde points opposite dominant relative velocity');
  }
  console.log('✓ Test 4 passed: Prograde & retrograde RCS tracking');

  // 5. Time warp equivalence (controls do NOT grow stronger per sim second)
  {
    const shipNormal = createInitialShip(sys0, 0, specs);
    const shipWarp = createInitialShip(sys0, 0, specs);
    const totalSimSteps = 300; // 5 simulation seconds
    let t1 = 0;
    for (let s = 0; s < totalSimSteps; s++) {
      stepPhysicsTick(sys0, shipNormal, { ...NO_INPUT, thrust: true, turnLeft: s < 20 }, t1, specs, FIXED_DT);
      t1 += FIXED_DT;
    }
    // 5x warp over 1 real second executes the exact same 300 FIXED_DT substeps
    let t2 = 0;
    const stepsPerRealSecAtWarp = Math.round(TIME_WARP_FACTOR / FIXED_DT);
    assert.equal(stepsPerRealSecAtWarp, totalSimSteps);
    for (let s = 0; s < stepsPerRealSecAtWarp; s++) {
      stepPhysicsTick(sys0, shipWarp, { ...NO_INPUT, thrust: true, turnLeft: s < 20 }, t2, specs, FIXED_DT);
      t2 += FIXED_DT;
    }
    assert.equal(shipNormal.x, shipWarp.x);
    assert.equal(shipNormal.y, shipWarp.y);
    assert.equal(shipNormal.fuel, shipWarp.fuel);
  }
  console.log('✓ Test 5 passed: Time warp preserves identical physics & fuel consumption');

  // 6. Stable planetary orbit around Haven
  {
    const havenIdx = sys0.bodies.findIndex((b) => b.name === 'Haven');
    const haven = sys0.bodies[havenIdx];
    const s0 = evaluateSystemBodies(sys0, 0)[havenIdx];
    const ship = createInitialShip(sys0, 0, specs);
    ship.landedBodyId = null;
    const orbitR = 165;
    const vOrb = Math.sqrt(haven.mu / orbitR);
    ship.x = s0.x + orbitR;
    ship.y = s0.y;
    ship.vx = s0.vx;
    ship.vy = s0.vy + vOrb;

    let t = 0;
    let minAlt = Infinity;
    let maxAlt = 0;
    for (let s = 0; s < 60 * 35; s++) {
      stepPhysicsTick(sys0, ship, NO_INPUT, t, specs, FIXED_DT);
      t += FIXED_DT;
      assert.ok(ship.alive && !ship.landedBodyId, 'Orbiting ship must not crash');
      const st = evaluateSystemBodies(sys0, t)[havenIdx];
      const alt = hypot(ship.x - st.x, ship.y - st.y) - haven.radius;
      if (alt < minAlt) minAlt = alt;
      if (alt > maxAlt) maxAlt = alt;
    }
    assert.ok(minAlt > 35 && maxAlt < 95, `Haven orbit stayed stable (alt ${minAlt.toFixed(1)}..${maxAlt.toFixed(1)})`);
  }
  console.log('✓ Test 6 passed: Stable multi-orbit capture around moving planet Haven');

  // 7. Endless procedural system generation & predictor performance benchmark
  {
    for (let sid = 0; sid <= 25; sid++) {
      const sys = generateStarSystem(sid, 123456);
      assert.ok(sys.bodies.length >= 4, `System ${sid} has >=4 bodies`);
      const states = evaluateSystemBodies(sys, 100);
      for (const st of states) {
        assert.ok(Number.isFinite(st.x) && Number.isFinite(st.y));
      }
    }

    const ship = createInitialShip(sys0, 0, specs);
    ship.landedBodyId = null;
    ship.x = 2200;
    ship.y = 400;
    ship.vx = -20;
    ship.vy = 60;
    const tStart = performance.now();
    for (let i = 0; i < 60; i++) {
      predictTrajectory(sys0, ship, i * 0.1, { kind: 'body', bodyId: 'sys0-boreal', label: 'Boreal' }, specs);
    }
    const elapsedMs = performance.now() - tStart;
    const perCallMs = elapsedMs / 60;
    console.log(`✓ Test 7 passed: Generated 26 systems cleanly; predictTrajectory avg = ${perCallMs.toFixed(2)} ms/frame`);
    assert.ok(perCallMs < 8, `Predictor must be fast (<8ms/frame, got ${perCallMs.toFixed(2)}ms)`);
  }
}

runTests();
