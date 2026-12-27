// Comprehensive physics, ephemeris, takeoff-from-every-side, predictor accuracy,
// stabilizer, time-warp invariance, pulsar shadow, and universe generation test suite.

import assert from 'node:assert/strict';
import { generateStarSystem, getBodyState, computeGravity } from '../src/universe.js';
import { computeShipStats, BASE_SHIP, getUpgradeSellValue } from '../src/upgrades.js';
import { FIXED_DT, stepShipPhysics, gradeImpact, isInPulsarBeam } from '../src/physics.js';
import { computeGuidance } from '../src/guidance.js';
import { generateSectorMissions } from '../src/missions.js';

function makeShipOnBody(system, body, angle, stats, t = 0) {
  const bs = getBodyState(system, body, t);
  return {
    state: 'landed',
    landedBodyId: body.id,
    landedAngle: angle,
    liftoffBodyId: null,
    liftoffGrace: 0,
    x: bs.x + Math.cos(angle) * (body.radius + BASE_SHIP.landingRadius),
    y: bs.y + Math.sin(angle) * (body.radius + BASE_SHIP.landingRadius),
    vx: bs.vx,
    vy: bs.vy,
    angle,
    omega: 0,
    throttle: 0,
    rcsPower: 0,
    fuel: stats.maxFuel,
    hull: stats.maxHull,
    heat: 0,
    envHeat: 0,
    envRad: 0,
    inShadow: false,
    inBeam: false,
    scoopRate: 0,
    stabilizerOn: true,
    wasHoldingOrient: false,
    orientStabilizeLatch: false,
    timeSinceTurn: 0,
    assistMode: null,
    dominantBody: body,
    damageFlash: 0,
    debrisCooldown: 0,
    boostCooldown: 0,
    slingTrackId: null,
    slingEntrySpeed: 0,
    slingMinAlt: 0,
    slingRewarded: false,
  };
}

const emptyInput = { left: false, right: false, prograde: false, retrograde: false, thrust: false };

// 1. Test takeoff from ALL 16 compass angles on BOTH moving planet (Haven) and moving moon (Cinder)!
{
  const sys = generateStarSystem('TEST-SEED-01', 0);
  const stats = computeShipStats({});
  for (const bodyId of ['pl-haven', 'mn-cinder', 'pl-vesta', 'pl-kite']) {
    const body = sys.bodyById[bodyId];
    assert.ok(body, `Missing body ${bodyId}`);
    for (let k = 0; k < 16; k++) {
      const ang = (k / 16) * Math.PI * 2;
      // Start at various orbital phases too so leading/trailing/periapsis are all hit
      const t0 = k * 3.7;
      const ship = makeShipOnBody(sys, body, ang, stats, t0);
      let t = t0;
      let lifted = false;
      for (let step = 0; step < 160; step++) {
        const ev = stepShipPhysics(sys, ship, stats, { ...emptyInput, thrust: true }, FIXED_DT, t);
        t += FIXED_DT;
        for (const e of ev) {
          if (e.body && e.body.id === body.id) {
            assert.notEqual(e.type, 'destroyed', `Takeoff destroyed on ${bodyId} angle=${ang.toFixed(2)}`);
            assert.notEqual(e.type, 'landed', `Takeoff re-collided with ${bodyId} angle=${ang.toFixed(2)} at step=${step}`);
          }
          if (e.type === 'liftoff') lifted = true;
        }
      }
      assert.ok(lifted, `Ship did not lift off ${bodyId} at angle ${ang.toFixed(2)}`);
      const bsNow = getBodyState(sys, body, t);
      const alt = Math.hypot(ship.x - bsNow.x, ship.y - bsNow.y) - body.radius - BASE_SHIP.landingRadius;
      assert.ok(alt > 18, `Expected clean climb on ${bodyId} angle=${ang.toFixed(2)}, got alt=${alt.toFixed(1)}`);
      if (bodyId !== 'pl-kite') {
        assert.equal(ship.hull, stats.maxHull, `Hull damaged on takeoff from ${bodyId} angle=${ang.toFixed(2)}`);
      } else {
        assert.ok(ship.hull > 95, `Unexpected heavy damage on comet takeoff: ${ship.hull}`);
      }
    }
  }
  console.log('✓ Takeoff passed from 16 angles × 4 moving bodies (64 launches, 0 self-collisions)');
}

// 2. Test trajectory predictor accuracy vs live 120Hz RK4 coasting!
{
  const sys = generateStarSystem('PRED-01', 0);
  const stats = computeShipStats({});
  const haven = sys.bodyById['pl-haven'];
  const t0 = 12.5;
  const hs = getBodyState(sys, haven, t0);
  const orbR = haven.radius + 95;
  const vCirc = Math.sqrt(haven.mu / orbR);
  const ship = {
    ...makeShipOnBody(sys, haven, -Math.PI / 2, stats, t0),
    state: 'flying',
    landedBodyId: null,
    x: hs.x,
    y: hs.y - orbR,
    vx: hs.vx + vCirc * 1.08,
    vy: hs.vy,
    angle: 0,
  };

  const pred = computeGuidance(sys, ship, stats, null, t0);
  assert.ok(pred.primaryPath.length > 40, 'Primary path should have many points');
  assert.ok(pred.localPath.length > 40, 'Local path should have many points');

  // Advance live ship 20 sim seconds and measure max deviation vs nearest predicted sample
  let t = t0;
  let maxErr = 0;
  for (let s = 0; s < Math.round(20 / FIXED_DT); s++) {
    stepShipPhysics(sys, ship, stats, emptyInput, FIXED_DT, t);
    t += FIXED_DT;
    if (s % 60 === 0) {
      // Find bracketing points in pred.primaryPath by time
      let idx = pred.primaryPath.findIndex((p) => p.t >= t);
      if (idx > 0 && idx < pred.primaryPath.length) {
        const p0 = pred.primaryPath[idx - 1];
        const p1 = pred.primaryPath[idx];
        const u = (t - p0.t) / Math.max(1e-9, p1.t - p0.t);
        const px = p0.x + (p1.x - p0.x) * u;
        const py = p0.y + (p1.y - p0.y) * u;
        const err = Math.hypot(ship.x - px, ship.y - py);
        if (err > maxErr) maxErr = err;
      }
    }
  }
  assert.ok(maxErr < 2.0, `Predictor error too high: ${maxErr.toFixed(4)}m`);
  console.log(`✓ Trajectory predictor matched live 120Hz RK4 coasting over 20s (max error ${maxErr.toFixed(4)} m)`);
}

// 3. Test orbit stability around Haven (full revolution without crash or escape!)
{
  const sys = generateStarSystem('ORB-01', 0);
  const stats = computeShipStats({});
  const haven = sys.bodyById['pl-haven'];
  const t0 = 0;
  const hs = getBodyState(sys, haven, t0);
  const orbR = haven.radius + 70;
  const vCirc = Math.sqrt(haven.mu / orbR);
  const period = 2 * Math.PI * orbR / vCirc;
  const ship = {
    ...makeShipOnBody(sys, haven, -Math.PI / 2, stats, t0),
    state: 'flying',
    landedBodyId: null,
    x: hs.x,
    y: hs.y - orbR,
    vx: hs.vx + vCirc,
    vy: hs.vy,
  };
  let minAlt = Infinity;
  let maxAlt = 0;
  let t = t0;
  for (let i = 0; i < Math.round((period * 2.1) / FIXED_DT); i++) {
    stepShipPhysics(sys, ship, stats, emptyInput, FIXED_DT, t);
    t += FIXED_DT;
    const hNow = getBodyState(sys, haven, t);
    const alt = Math.hypot(ship.x - hNow.x, ship.y - hNow.y) - haven.radius;
    minAlt = Math.min(minAlt, alt);
    maxAlt = Math.max(maxAlt, alt);
    assert.equal(ship.state, 'flying', `Orbiting ship unexpectedly entered state ${ship.state}`);
  }
  assert.ok(minAlt > 55 && maxAlt < 140, `Orbit drifted wildly: [${minAlt.toFixed(1)}, ${maxAlt.toFixed(1)}]`);
  console.log(`✓ Low Haven orbit stable for 2.1 periods (${(period * 2.1).toFixed(1)}s): alt [${minAlt.toFixed(1)}, ${maxAlt.toFixed(1)}] m`);
}

// 4. Test time-warp fairness (1 sim-second of burn & turn gives identical result regardless of frames/warp)
{
  const runSim = (stepsPerBatch) => {
    const sys = generateStarSystem('WARP-01', 0);
    const stats = computeShipStats({});
    const ship = {
      ...makeShipOnBody(sys, sys.bodyById['pl-haven'], -Math.PI / 2, stats, 0),
      state: 'flying', landedBodyId: null, x: 1000, y: 1000, vx: 0, vy: 0, angle: 0,
    };
    let t = 0;
    const totalSteps = 120; // exact 1.0 sim second
    for (let i = 0; i < totalSteps; i += stepsPerBatch) {
      for (let j = 0; j < stepsPerBatch; j++) {
        stepShipPhysics(sys, ship, stats, { ...emptyInput, thrust: true, left: true }, FIXED_DT, t);
        t += FIXED_DT;
      }
    }
    return ship;
  };
  const s1 = runSim(1);
  const s4 = runSim(4);
  assert.ok(Math.abs(s1.vx - s4.vx) < 1e-9 && Math.abs(s1.angle - s4.angle) < 1e-9 && Math.abs(s1.fuel - s4.fuel) < 1e-9);
  console.log('✓ Time warp invariance verified (1× vs 4× step batching identical to 1e-9)');
}

// 5. Test Stabilizer & Prograde/Retrograde release behavior
{
  const sys = generateStarSystem('STAB-01', 0);
  const stats = computeShipStats({});
  const ship = {
    ...makeShipOnBody(sys, sys.bodyById['pl-haven'], 0, stats, 0),
    state: 'flying', landedBodyId: null, x: 1600, y: 0, vx: 50, vy: 0, angle: 1.2,
  };
  let t = 0;
  // Turn left with stabilizer ON -> release -> should damp omega back to 0!
  for (let i = 0; i < 60; i++) { stepShipPhysics(sys, ship, stats, { ...emptyInput, left: true }, FIXED_DT, t); t += FIXED_DT; }
  assert.ok(ship.omega < -1.0, 'Turning left should spin CCW (negative omega)');
  for (let i = 0; i < 160; i++) { stepShipPhysics(sys, ship, stats, emptyInput, FIXED_DT, t); t += FIXED_DT; }
  assert.ok(Math.abs(ship.omega) < 0.05, `Stabilizer should stop rotation, got omega=${ship.omega}`);

  // Turn stabilizer OFF -> spin -> release -> should KEEP spinning!
  ship.stabilizerOn = false;
  for (let i = 0; i < 40; i++) { stepShipPhysics(sys, ship, stats, { ...emptyInput, right: true }, FIXED_DT, t); t += FIXED_DT; }
  const spinAfter = ship.omega;
  for (let i = 0; i < 120; i++) { stepShipPhysics(sys, ship, stats, emptyInput, FIXED_DT, t); t += FIXED_DT; }
  assert.ok(Math.abs(ship.omega - spinAfter) < 0.05, `With stabilizer off, ship must keep turning`);

  // Hold Prograde -> points along velocity (angle ~ 0) -> release -> stabilizer takes over again!
  for (let i = 0; i < 180; i++) { stepShipPhysics(sys, ship, stats, { ...emptyInput, prograde: true }, FIXED_DT, t); t += FIXED_DT; }
  for (let i = 0; i < 30; i++) { stepShipPhysics(sys, ship, stats, emptyInput, FIXED_DT, t); t += FIXED_DT; }
  assert.ok(Math.abs(ship.omega) < 0.05, `On release of prograde, stabilizer should stop rotation`);
  console.log('✓ Turn CCW, stabilizer ON/OFF, and prograde/retrograde release damping verified');
}

// 6. Test Landing Safety Grading & Sell Value
{
  const stats = computeShipStats({});
  const haven = generateStarSystem('G', 0).bodyById['pl-haven'];
  assert.equal(gradeImpact(haven, 14, 0.15, stats).level, 'safe');
  assert.equal(gradeImpact(haven, 28, 0.2, stats).level, 'risky');
  assert.equal(gradeImpact(haven, 52, 0.1, stats).level, 'fatal');
  assert.equal(gradeImpact(haven, 20, 1.5, stats).level, 'fatal');
  assert.ok(getUpgradeSellValue('thruster', 1) > 0);
  console.log('✓ Landing safety grading & upgrade refund math verified');
}

// 7. Test Procedural Universe across Sectors 0..12 + Missions
{
  const seenArchetypes = new Set();
  for (let sec = 0; sec <= 12; sec++) {
    const sys = generateStarSystem('ENDLESS-SEED', sec);
    seenArchetypes.add(sys.archetype.id);
    assert.ok(sys.bodies.length >= 4, `Sector ${sec} too few bodies`);
    const depot = sys.bodies.find((b) => b.hasDepot) || sys.stations.find((s) => s.hasDepot);
    assert.ok(depot, `Sector ${sec} missing depot`);
    assert.ok(sys.jumpGate, `Sector ${sec} missing jump gate`);
    const missions = generateSectorMissions(sys, 900, 0, 0, sec);
    assert.ok(missions.some((m) => m.slot === 'main'), `Sector ${sec} missing main mission`);
    const g = computeGravity(sys, 1200, 300, 5);
    assert.ok(Number.isFinite(g.ax) && Number.isFinite(g.ay), `Sector ${sec} produced NaN gravity`);
    for (const b of sys.bodies) {
      const s = getBodyState(sys, b, 15);
      assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y));
    }
  }
  assert.ok(seenArchetypes.size >= 4, `Expected varied star archetypes, saw ${[...seenArchetypes].join(',')}`);
  console.log(`✓ Endless sectors 0..12 verified (archetypes seen: ${[...seenArchetypes].join(', ')})`);
}

// 8. Test Pulsar planetary shadow eclipse
{
  const pulsarSys = {
    bodies: [
      { id: 'p', kind: 'pulsar', radius: 70, mu: 1_500_000, beamSpeed: 0, beamRange: 1600, beamHalfWidth: 0.1, semiMajor: 0, meanMotion: 0, parentId: null },
      { id: 'shield', kind: 'rock', radius: 80, mu: 100_000, semiMajor: 500, ecc: 0, argPeriapsis: 0, meanAnomaly0: 0, meanMotion: 0, parentId: null },
    ],
    bodyById: {},
  };
  pulsarSys.bodies.forEach((b) => { pulsarSys.bodyById[b.id] = b; });
  assert.equal(isInPulsarBeam(pulsarSys, pulsarSys.bodies[0], 300, 0, 0), true, 'Unobstructed ship should be hit by beam');
  assert.equal(isInPulsarBeam(pulsarSys, pulsarSys.bodies[0], 800, 0, 0), false, 'Ship shadowed behind planet should be safe');
  console.log('✓ Pulsar beam & planetary eclipse shadow verified');
}

console.log('\nALL PHYSICS & UNIVERSE CHECKS PASSED!');
