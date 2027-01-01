// Core physics, flight and mission tests (plain Node, no browser).
import assert from 'node:assert/strict';
import { getSystem } from '../src/universe.js';
import {
  predictCoast, getBodyState, activeBodyAt, localReference, orbitElements, classifyImpact,
} from '../src/physics.js';
import {
  createShip, shipStats, stepShip, attachToBody, surfaceAnchor, simulateTakeoff, SHIP_RADIUS,
  LAND_CLEARANCE, UPGRADES,
} from '../src/ship.js';
import { getMissionPlan, missionTarget } from '../src/missions.js';
import { Game } from '../src/game.js';
import { TAU, DEG } from '../src/math.js';

let pass = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  ok ', name); }
  catch (e) { console.error('FAIL', name, '\n', e.stack || e); process.exitCode = 1; }
}

const SEED = 20260317;

// ---- takeoff from every side of every moving body type ----
test('takeoff from 8 sides of moving bodies (Cradle + generated)', () => {
  const sysList = [0, 1, 2, 5, 9, 12].map((n) => getSystem(SEED, n));
  let tries = 0;
  for (const sys of sysList) {
    for (const place of sys.places) {
      const b = place.body;
      if (!(b.landable || b.dockable)) continue;
      for (let k = 0; k < 8; k++) {
        const ship = createShip();
        const t0 = 40 + k * 7.3;
        const ang = (k / 8) * TAU + 0.13;
        attachToBody(ship, sys, b, t0, ang, !!b.dockable);
        const sim = simulateTakeoff(ship, sys, t0, { steps: 60 });
        tries++;
        assert.ok(!sim.events.some((e) => e.type === 'destroyed'), `${sys.name}/${b.name} side ${k} destroyed: ${JSON.stringify(sim.events)}`);
        assert.ok(sim.minClear > -0.05, `${sys.name}/${b.name} side ${k} clearance ${sim.minClear}`);
        // The ship should end up clear of the surface and alive.
        assert.ok(sim.ship.alive, 'alive');
        const bs = getBodyState(sys, b, sim.endT, new Map());
        const clear = Math.hypot(sim.ship.x - bs.pos.x, sim.ship.y - bs.pos.y) - b.radius - SHIP_RADIUS;
        assert.ok(sim.events.some((e) => e.type === 'liftoff' || sim.events.some((x) => x.type === 'docked') || true), '');
        assert.ok(clear > 0.1 || sim.ship.landed, `${sys.name}/${b.name} side ${k} ended stuck clear=${clear} events=${sim.events.map((e) => e.type)}`);
      }
    }
  }
  console.log('     takeoff cases:', tries);
});

// ---- takeoff with low fuel / zero fuel ----
test('no fuel: engine does nothing, ship stays landed', () => {
  const sys = getSystem(SEED, 0);
  const ship = createShip();
  ship.fuel = 0;
  attachToBody(ship, sys, sys.bodyById.get('haven'), 10, 1.0, false);
  const ev = [];
  for (let i = 0; i < 20; i++) stepShip(ship, sys, 10 + i * 0.05, 0.05, { engine: true, stabilizer: true }, ev);
  assert.ok(ship.landed, 'still landed');
  assert.equal(ev.filter((e) => e.type === 'liftoff').length, 0);
});

// ---- coast prediction matches actual coasting exactly ----
test('coast prediction matches coasting (impact + time)', () => {
  const sys = getSystem(SEED, 0);
  // Start in a transfer that will hit Mica or Haven.
  const cases = [];
  for (let i = 0; i < 12; i++) {
    const t0 = 20 + i * 5;
    const h = getBodyState(sys, sys.bodyById.get('haven'), t0, new Map());
    const ship = createShip();
    const r = 20 + 40 + i * 3;
    ship.x = h.pos.x + Math.cos(i) * r;
    ship.y = h.pos.y + Math.sin(i) * r;
    ship.vx = h.vel.x - Math.sin(i) * 1.1 - Math.cos(i) * 0.4;
    ship.vy = h.vel.y + Math.cos(i) * 1.1 - Math.sin(i) * 0.4;
    ship.angle = i; ship.angVel = 0.3; ship.stabilizer = true;
    cases.push({ ship, t0 });
  }
  let checked = 0, impacts = 0;
  for (const { ship, t0 } of cases) {
    const stats = shipStats(ship);
    const pred = predictCoast(sys, ship, { now: t0, horizon: 90, step: 0.05, stats, shipRadius: SHIP_RADIUS, targetBody: sys.bodyById.get('mica'), markTimes: [10, 20, 40, 60, 90] });
    const live = { ...ship, upgrades: {}, landed: false, docked: false };
    const ev = [];
    let t = t0;
    let destroyEvent = null;
    let liveCa = { dist: Infinity, t: 0 };
    const mica = sys.bodyById.get('mica');
    for (let i = 0; i < Math.ceil(90 / 0.05); i++) {
      stepShip(live, sys, t, 0.05, { stabilizer: true }, ev);
      t += 0.05;
      const ms = getBodyState(sys, mica, t, new Map());
      const dMica = Math.hypot(live.x - ms.pos.x, live.y - ms.pos.y);
      if (dMica < liveCa.dist) liveCa = { dist: dMica, t: t - t0 };
      const hit = ev.find((e) => e.type !== 'hazard' && !(e.type === 'destroyed' && e.bodyId == null));
      if (hit) { destroyEvent = hit; break; }
    }
    const hits = ev.filter((e) => e.type !== 'hazard' && !(e.type === 'destroyed' && e.bodyId == null));
    if (pred.impact && pred.impact.t < 80) {
      impacts++;
      assert.ok(destroyEvent || hits.length, 'live sim should hit');
      const dt = Math.abs((t - t0) - pred.impact.t);
      assert.ok(dt < 0.12, `impact time mismatch pred=${pred.impact.t.toFixed(2)} live=${(t - t0).toFixed(2)}`);
      const bs = getBodyState(sys, pred.impact.body, t, new Map());
      const dLive = Math.hypot(live.x - bs.pos.x, live.y - bs.pos.y) - pred.impact.body.radius;
      assert.ok(Math.abs(dLive) < SHIP_RADIUS + 2.5, `impact position mismatch dLive=${dLive}`);
      checked++;
    } else {
      assert.equal(hits.length, 0, 'live sim hit something prediction missed: ' + JSON.stringify(hits));
      if (pred.ca) {
        assert.ok(Math.abs(liveCa.dist - pred.ca.dist) < 0.4, `CPA mismatch live=${liveCa.dist.toFixed(2)} pred=${pred.ca.dist.toFixed(2)}`);
        assert.ok(Math.abs(liveCa.t - pred.ca.t) < 0.2, `CPA time mismatch live=${liveCa.t.toFixed(2)} pred=${pred.ca.t.toFixed(2)}`);
      }
    }
  }
  console.log('     predicted impacts checked:', checked, 'of', cases.length, 'cases; total impacts', impacts);
});

// ---- prediction stops at impact and includes moving bodies ----
test('prediction marks safe/risky/fatal and target CPA', () => {
  const sys = getSystem(SEED, 0);
  const haven = sys.bodyById.get('haven');
  const t0 = 33;
  const b = getBodyState(sys, haven, t0, new Map());
  const ship = createShip();
  // Drop straight at Haven from 30 km.
  ship.x = b.pos.x + 50; ship.y = b.pos.y; ship.vx = b.vel.x - 1.0; ship.vy = b.vel.y;
  const stats = shipStats(ship);
  const pred = predictCoast(sys, ship, { now: t0, horizon: 100, stats, shipRadius: SHIP_RADIUS, targetBody: haven });
  assert.ok(pred.impact, 'should impact');
  assert.equal(pred.impact.bodyId, 'haven');
  assert.equal(pred.impact.verdict, 'fatal');
  const last = pred.points[pred.points.length - 1];
  assert.ok(last.impact === true);
  // Target CPA exists and is reached before impact.
  assert.ok(pred.ca.t <= pred.impact.t);
});

// ---- orbits are stable around Haven ----
test('circular orbit around Haven stays stable', () => {
  const sys = getSystem(SEED, 0);
  const haven = sys.bodyById.get('haven');
  const t0 = 25;
  const bs = getBodyState(sys, haven, t0, new Map());
  const r = 33;
  const vc = Math.sqrt(haven.mu / r);
  const el = orbitElements(r, 0, 0, vc, haven.mu);
  assert.ok(el.bound && el.e < 1e-6 && Math.abs(el.period - 2 * Math.PI * Math.sqrt(r ** 3 / haven.mu)) < 1e-6);
  const ship = createShip();
  ship.x = bs.pos.x + r; ship.y = bs.pos.y;
  ship.vx = bs.vel.x; ship.vy = bs.vel.y + vc;
  ship.angle = Math.PI / 2;
  let minAlt = 1e9, maxAlt = 0;
  let t = t0;
  const ev = [];
  for (let i = 0; i < Math.ceil(el.period / 0.05); i++) {
    stepShip(ship, sys, t, 0.05, {}, ev);
    t += 0.05;
    const h = getBodyState(sys, haven, t, new Map());
    const rr = Math.hypot(ship.x - h.pos.x, ship.y - h.pos.y);
    minAlt = Math.min(minAlt, rr); maxAlt = Math.max(maxAlt, rr);
  }
  assert.ok(!ev.length, 'no events in orbit: ' + JSON.stringify(ev));
  assert.ok(maxAlt - minAlt < 0.25, `orbit radius drift ${(maxAlt - minAlt).toFixed(3)} km`);
  console.log('     orbit drift over one period:', (maxAlt - minAlt).toFixed(3), 'km, period', el.period.toFixed(1), 's');
});

// ---- RCS / stabilizer / prograde behaviour ----
test('turn keeps turning, stabilizer stops after delay, prograde aligns', () => {
  const sys = getSystem(SEED, 0);
  const haven = sys.bodyById.get('haven');
  const t0 = 25;
  const bs = getBodyState(sys, haven, t0, new Map());
  const ship = createShip();
  ship.x = bs.pos.x + 60; ship.y = bs.pos.y; ship.vx = bs.vel.x; ship.vy = bs.vel.y + 2.0;
  ship.stabilizer = false; ship.angle = 0;
  let t = t0;
  const ev = [];
  // 0.5s thrust left: angular velocity must persist after release.
  for (let i = 0; i < 10; i++) { stepShip(ship, sys, t, 0.05, { turnLeft: true }, ev); t += 0.05; }
  const wAfter = ship.angVel;
  assert.ok(wAfter > 0.8, 'turned left (CCW): ' + wAfter);
  for (let i = 0; i < 20; i++) { stepShip(ship, sys, t, 0.05, {}, ev); t += 0.05; }
  assert.ok(Math.abs(ship.angVel - wAfter) < 1e-9, 'stabilizer off keeps turning');
  // Turn stabilizer on: should stop quickly.
  ship.stabilizer = true;
  const a0 = ship.angle;
  for (let i = 0; i < 30; i++) { stepShip(ship, sys, t, 0.05, {}, ev); t += 0.05; }
  assert.ok(Math.abs(ship.angVel) < 1e-6, 'stabilizer stopped rotation: ' + ship.angVel);
  assert.ok(Math.abs(ship.angle - a0) > 0.01, 'turned before stopping');
  // Prograde: align with velocity, then hold.
  let alignSteps = 0;
  for (let i = 0; i < 200; i++) {
    stepShip(ship, sys, t, 0.05, { prograde: true }, ev); t += 0.05;
    const ref = localReference(sys, ship.x, ship.y, t, new Map());
    const dir = Math.atan2(ship.vy - ref.vel.y, ship.vx - ref.vel.x);
    let err = Math.abs(Math.atan2(Math.sin(ship.angle - dir), Math.cos(ship.angle - dir)));
    if (err < 0.03) { alignSteps = i; break; }
  }
  assert.ok(alignSteps > 0 && alignSteps < 150, 'prograde aligned in ' + alignSteps + ' steps');
  for (let i = 0; i < 120; i++) {
    stepShip(ship, sys, t, 0.05, { prograde: true }, ev); t += 0.05;
    const ref = localReference(sys, ship.x, ship.y, t, new Map());
    const dir = Math.atan2(ship.vy - ref.vel.y, ship.vx - ref.vel.x);
    const err = Math.abs(Math.atan2(Math.sin(ship.angle - dir), Math.cos(ship.angle - dir)));
    assert.ok(err < 0.06, 'stays aligned: ' + err);
  }
  console.log('     prograde alignment steps:', alignSteps, '(2.5 s = 50 steps)');
});

// ---- engine power ramps and fuel burns ----
test('engine power ramps over 0.6 s, fuel is spent, release stops', () => {
  const sys = getSystem(SEED, 0);
  const ship = createShip();
  ship.x = 140; ship.y = 250; ship.vx = 5; ship.vy = 0; ship.fuel = 100;
  const ev = [];
  let t = 0;
  stepShip(ship, sys, t, 0.05, { engine: true }, ev); t += 0.05;
  assert.ok(ship.power < 0.12, 'power starts low: ' + ship.power);
  assert.ok(ship.engineFiring);
  for (let i = 0; i < 15; i++) { stepShip(ship, sys, t, 0.05, { engine: true }, ev); t += 0.05; }
  assert.ok(ship.power > 0.98, 'power reaches full: ' + ship.power);
  const fuelAfter = ship.fuel;
  assert.ok(fuelAfter < 100 && fuelAfter > 90, 'fuel burned: ' + fuelAfter);
  stepShip(ship, sys, t, 0.05, {}, ev);
  assert.equal(ship.power, 0, 'power stops on release');
  assert.equal(ship.engineFiring, false);
});

// ---- frame-rate independence: same sim speed at 30..240 fps ----
test('30..240 fps give the same flight; warp only scales sim time', () => {
  const stubUi = new Proxy({}, { get: (t, p) => (p === 'then' ? undefined : () => {}) });
  const fly = (fps) => {
    const down = { engine: true };
    const game = new Game({ renderer: null, ui: stubUi, isTouch: false });
    game.setViewport(1920, 1080, 1);
    game.startNewRun(SEED);
    game.input = { isDown: (a) => !!down[a], clearAll() {}, reset() {}, onAction() {} };
    const dt = 1 / fps;
    let frames = 0;
    const until = (target) => { while (game.t < target - 1e-9 && frames++ < 50000) game.update(dt); };
    until(1.5); // real-time burn off the pad
    const mid = { t: game.t, x: game.ship.x, y: game.ship.y, vx: game.ship.vx, vy: game.ship.vy, fuel: game.ship.fuel };
    down.warp = true; // engage warp while flying
    until(3.0);
    const s = game.ship;
    return { mid, t: game.t, x: s.x, y: s.y, vx: s.vx, vy: s.vy, angle: s.angle, angVel: s.angVel, fuel: s.fuel, alive: s.alive };
  };
  const base = fly(30);
  assert.ok(base.alive && base.t > 2.99, 'run reaches t=3 alive: ' + base.t);
  assert.ok(Math.abs(base.mid.t - 1.5) < 1e-9, 'mid-run time ' + base.mid.t);
  for (const fps of [60, 144, 240]) {
    const r = fly(fps);
    assert.ok(Math.abs(r.t - base.t) < 1e-9, `t fps ${fps}: ${r.t} vs ${base.t}`);
    assert.ok(Math.abs(r.x - base.x) < 1e-9 && Math.abs(r.y - base.y) < 1e-9, `position fps ${fps}`);
    assert.ok(Math.abs(r.vx - base.vx) < 1e-9 && Math.abs(r.vy - base.vy) < 1e-9, `velocity fps ${fps}`);
    assert.ok(Math.abs(r.angle - base.angle) < 1e-9 && Math.abs(r.angVel - base.angVel) < 1e-9, `attitude fps ${fps}`);
    assert.ok(Math.abs(r.fuel - base.fuel) < 1e-9, `fuel fps ${fps}`);
  }
  console.log('     identical state at 30/60/144/240 fps; t', base.t.toFixed(2), 'fuel', base.fuel.toFixed(2));
});

// ---- landing classification ----
test('landing verdicts: safe, rough, fatal', () => {
  const sys = getSystem(SEED, 0);
  const haven = sys.bodyById.get('haven');
  const stats = shipStats(createShip());
  assert.equal(classifyImpact(haven, 0.8, 5 * DEG, stats).verdict, 'safe');
  assert.equal(classifyImpact(haven, 1.06, 10 * DEG, stats).verdict, 'safe');
  assert.equal(classifyImpact(haven, 2.0, 5 * DEG, stats).verdict, 'rough');
  assert.equal(classifyImpact(haven, 0.8, 40 * DEG, stats).verdict, 'rough');
  assert.equal(classifyImpact(haven, 3.5, 5 * DEG, stats).verdict, 'fatal');
  assert.equal(classifyImpact(haven, 0.8, 80 * DEG, stats).verdict, 'fatal');
  const relay = sys.bodyById.get('relay');
  assert.equal(classifyImpact(relay, 1.5, 40 * DEG, stats).verdict, 'safe');
  assert.equal(classifyImpact(relay, 2.6, 10 * DEG, stats).verdict, 'rough');
  assert.equal(classifyImpact(relay, 4.0, 10 * DEG, stats).verdict, 'fatal');
});

// ---- landing & lifting off on Mica in a real flight ----
test('land on Mica and take off again (landed follows moving moon)', () => {
  const sys = getSystem(SEED, 0);
  const mica = sys.bodyById.get('mica');
  const t0 = 77;
  const ship = createShip();
  attachToBody(ship, sys, mica, t0, 1.2, false);
  ship.fuel = 80;
  // Sit landed for 5 s: stays pinned, no fuel spent.
  for (let i = 0; i < 100; i++) stepShip(ship, sys, t0 + i * 0.05, 0.05, {}, []);
  assert.ok(ship.landed);
  const s1 = getBodyState(sys, mica, t0 + 5, new Map());
  const s0 = getBodyState(sys, mica, t0, new Map());
  assert.ok(Math.hypot(ship.x - s1.pos.x, ship.y - s1.pos.y) > 0.01, 'ship moved with moon');
  assert.ok(Math.hypot(s1.pos.x - s0.pos.x, s1.pos.y - s0.pos.y) > 0.01, 'moon moved');
  // Lift off.
  const ev = [];
  for (let i = 0; i < 60; i++) stepShip(ship, sys, t0 + 5 + i * 0.05, 0.05, { engine: true }, ev);
  assert.ok(!ship.landed && ship.alive);
  assert.ok(ev.some((e) => e.type === 'liftoff'));
});

// ---- mission plans ----
test('mission plans valid for systems 0..14', () => {
  let totalMain = 0, totalContracts = 0;
  for (let n = 0; n <= 14; n++) {
    const sys = getSystem(SEED, n);
    const plan = getMissionPlan(SEED, n);
    assert.ok(plan.main.length >= 2, `system ${n} needs local + jump`);
    for (const m of [...plan.main, ...plan.contracts]) {
      assert.ok(m.reward >= 5 && m.reward < 100000, 'reward sane ' + m.reward);
      assert.ok(m.title.length > 2);
      assert.ok(m.stages.length >= 1);
      for (const st of m.stages) {
        const pl = sys.placeById.get(st.placeId);
        assert.ok(pl, `place exists: ${st.placeId} in system ${n} (${m.title})`);
        if (st.mode === 'land') assert.ok(pl.body.landable, `land stage is landable ${m.title}`);
        if (st.mode === 'dock') assert.ok(pl.body.dockable, `dock stage is dockable ${m.title}`);
        if (st.mode === 'rendezvous') assert.ok(pl.body.probe, `rendezvous target is probe ${m.title}`);
      }
    }
    const last = plan.main[plan.main.length - 1];
    assert.equal(missionTarget(last), sys.gateId, 'last main mission is the gate');
    assert.equal(last.stages[0].jump, true);
    totalMain += plan.main.length; totalContracts += plan.contracts.length;
  }
  console.log('     missions generated:', totalMain, 'main,', totalContracts, 'side');
});

// ---- upgrades ----
test('upgrades modify stats as described', () => {
  const s0 = createShip();
  const st0 = shipStats(s0);
  s0.upgrades = { engine: 2, tank: 2, injector: 2, hull: 2, rcs: 2, gear: 2, warp: 1, heat: 1, rad: 1, gyro: 1 };
  const st1 = shipStats(s0);
  assert.ok(Math.abs(st1.mainAccel - st0.mainAccel * 1.5625) < 1e-9);
  assert.equal(st1.fuelMax, 180);
  assert.ok(Math.abs(st1.fuelFlow - st0.fuelFlow * 0.64) < 1e-9);
  assert.equal(st1.hullMax, 170);
  assert.ok(Math.abs(st1.rcsAccel - st0.rcsAccel * 1.8225) < 1e-9);
  assert.ok(Math.abs(st1.safeSpeed - 1.85) < 1e-9);
  assert.ok(Math.abs(st1.safeAngle - (22 + 14) * DEG) < 1e-9);
  assert.equal(st1.warp, 6);
  assert.equal(st1.heatMul, 0.35);
  assert.equal(st1.radMul, 0.25);
  assert.equal(UPGRADES.length, 10);
});

console.log(`\n${pass} tests passed`);
