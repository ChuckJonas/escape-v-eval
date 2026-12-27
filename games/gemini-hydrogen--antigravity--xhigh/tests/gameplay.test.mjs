import assert from 'node:assert/strict';

import { FIXED_DT } from '../src/constants.js';
import { dot, hypot } from '../src/math.js';
import { evaluateSystemBodies, generateStarSystem } from '../src/universe.js';
import { classifyImpact, createInitialShip, stepPhysicsTick } from '../src/physics.js';
import { createStarterMission, evaluateMissionProgress, generateMissionForSystem } from '../src/missions.js';
import { computeShipSpecs, getUpgradeNextCost, getUpgradeSellRefund } from '../src/upgrades.js';
import { resolveTargetWorldState } from '../src/renderer.js';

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

function runGameplayTests() {
  const sys0 = generateStarSystem(0, 998877);
  const installed = {};
  let specs = computeShipSpecs(installed);
  const ship = createInitialShip(sys0, 0, specs);

  // 1. Starter mission completes upon landing on Pebble
  const m1 = createStarterMission(sys0, 0);
  assert.equal(m1.targetBodyName, 'Pebble');
  const pebbleIdx = sys0.bodies.findIndex((b) => b.name === 'Pebble');
  ship.landedBodyId = sys0.bodies[pebbleIdx].id;
  ship.landedOnPad = true;
  const res1 = evaluateMissionProgress(m1, sys0, ship, 10, FIXED_DT);
  assert.ok(res1 && res1.completedMission.completed, 'Starter mission completes on Pebble touchdown');
  assert.equal(res1.bonusCredits, 35, 'Pad touchdown gives +35 bonus');

  const m2 = generateMissionForSystem(sys0, ship, 10, {
    isMain: true,
    excludeBodyIds: [m1.targetBodyId],
    missionsCompletedInSystem: 1,
    runSeed: 998877,
    completedCount: 1,
  });
  assert.ok(m2 && m2.id !== m1.id, 'Next mission is generated automatically');
  console.log('✓ Gameplay Test 1 passed: Mission completion & next mission chain');

  // 2. Upgrades buy/sell & stat scaling
  const pCost = getUpgradeNextCost('plasma_injector', installed);
  assert.equal(pCost, 220);
  installed.plasma_injector = 1;
  installed.flight_autopilot = 1;
  specs = computeShipSpecs(installed);
  assert.ok(specs.thrustAccel > 250, 'Plasma injector boosts engine accel');
  assert.ok(specs.hasAutopilot, 'Autopilot unlocked after install');
  const refund = getUpgradeSellRefund('plasma_injector', installed);
  assert.equal(refund, Math.round(220 * 0.7), 'Sell refund returns 70%');
  console.log('✓ Gameplay Test 2 passed: Upgrade effects & sellback refund');

  // 3. Real-physics Landing Autopilot safely lands ship from 180m above Haven
  const havenIdx = sys0.bodies.findIndex((b) => b.name === 'Haven');
  const haven = sys0.bodies[havenIdx];
  const s0 = evaluateSystemBodies(sys0, 0)[havenIdx];
  const autoShip = createInitialShip(sys0, 0, specs);
  autoShip.landedBodyId = null;
  autoShip.autopilotOn = true;
  autoShip.fuel = specs.maxFuel;
  autoShip.x = s0.x;
  autoShip.y = s0.y - (haven.radius + 170);
  autoShip.vx = s0.vx + 28; // lateral drift + downward fall
  autoShip.vy = s0.vy + 22;
  autoShip.angle = 0; // tilted 90 deg off upright initially!

  let t = 0;
  let landedSafely = false;
  let firedEngine = false;
  let firedRcs = false;
  for (let step = 0; step < 60 * 22; step++) {
    const ev = stepPhysicsTick(sys0, autoShip, NO_INPUT, t, specs, FIXED_DT);
    t += FIXED_DT;
    if (autoShip.enginePower > 0.05) firedEngine = true;
    if (autoShip.rcsTorqueRatio > 0.05) firedRcs = true;
    for (const e of ev) {
      if (e.type === 'landed' && e.severity === 'safe') {
        landedSafely = true;
      }
    }
    if (autoShip.landedBodyId || !autoShip.alive) break;
  }
  assert.ok(firedEngine && firedRcs, 'Autopilot must actuate real main engine and RCS');
  assert.ok(landedSafely && autoShip.hull === specs.maxHull, `Autopilot must land safely (hull=${autoShip.hull})`);
  console.log('✓ Gameplay Test 3 passed: Real-physics Landing Autopilot touched down safely');

  // 4. Impact classification (Safe / Risky / Fatal)
  assert.equal(classifyImpact(haven, 30, 0.2, 100, specs).status, 'SAFE');
  assert.equal(classifyImpact(haven, 74, 0.2, 100, specs).status, 'RISKY');
  assert.equal(classifyImpact(haven, 145, 0.2, 100, specs).status, 'FATAL');
  const star = sys0.bodies[0];
  assert.equal(classifyImpact(star, 15, 0, 100, specs).status, 'FATAL');
  console.log('✓ Gameplay Test 4 passed: Impact classification Safe / Risky / Fatal');

  // 5. Closing speed sign verification
  const bodyStates = evaluateSystemBodies(sys0, 0);
  const tgtState = resolveTargetWorldState(sys0, bodyStates, 0, { kind: 'body', bodyId: sys0.bodies[pebbleIdx].id, label: 'Pebble' }, { x: 0, y: 0 });
  const dx = tgtState.x - s0.x;
  const dy = tgtState.y - s0.y;
  const len = hypot(dx, dy);
  const approachVx = tgtState.vx + (dx / len) * 50;
  const approachVy = tgtState.vy + (dy / len) * 50;
  const closingApproaching = dot(approachVx - tgtState.vx, approachVy - tgtState.vy, dx / len, dy / len);
  assert.ok(closingApproaching > 49, `Approaching target yields positive closing speed (${closingApproaching})`);
  const recedeVx = tgtState.vx - (dx / len) * 50;
  const recedeVy = tgtState.vy - (dy / len) * 50;
  const closingReceding = dot(recedeVx - tgtState.vx, recedeVy - tgtState.vy, dx / len, dy / len);
  assert.ok(closingReceding < -49, `Receding from target yields negative closing speed (${closingReceding})`);
  console.log('✓ Gameplay Test 5 passed: Closing speed sign (+ approaching, - receding)');
}

runGameplayTests();
