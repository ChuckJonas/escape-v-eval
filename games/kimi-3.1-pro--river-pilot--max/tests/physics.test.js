import test from "node:test";
import assert from "node:assert/strict";
import { Universe } from "../js/universe.js";
import {
  PHYSICS_STEP,
  advanceShip,
  predictPath,
  rotateShip,
  landingClass,
  gravityAt,
} from "../js/physics.js";

const idle = { turn: 0, prograde: false, retrograde: false, thrust: false };
const makeShip = () => ({
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  angle: 0,
  omega: 0,
  power: 0,
  fuel: 100,
  hull: 100,
  landed: null,
  stabilizer: true,
  turnRelease: 0,
  thrust: 19,
  torque: 3.5,
  burnRate: 0.2,
  launchGuard: 0,
});

function circularShip(universe, bodyId = "s0-p0", altitude = 18, angle = 0.6) {
  const body = universe.body(bodyId),
    b = universe.sampleSystem(universe.systems[body.system], 0).get(bodyId);
  const ship = makeShip(),
    r = body.radius + altitude;
  ship.x = b.x + Math.cos(angle) * r;
  ship.y = b.y + Math.sin(angle) * r;
  const speed = Math.sqrt(body.mu / r);
  ship.vx = b.vx - Math.sin(angle) * speed;
  ship.vy = b.vy + Math.cos(angle) * speed;
  return ship;
}

test("analytic elliptical bodies repeat with their stated period and velocity", () => {
  const universe = new Universe(1234);
  for (const body of universe.bodies.values())
    if (body.orbit) {
      const a = universe.sampleSystem(universe.systems[body.system], 0);
      const b = universe.sampleSystem(
        universe.systems[body.system],
        body.orbit.period,
      );
      const stateA = a.get(body.id),
        stateB = b.get(body.id);
      const parentA = a.get(body.parentId),
        parentB = b.get(body.parentId);
      assert.ok(
        Math.hypot(
          stateA.x - parentA.x - stateB.x + parentB.x,
          stateA.y - parentA.y - stateB.y + parentB.y,
        ) < 1e-7,
        body.id,
      );
      assert.ok(
        Math.hypot(
          stateA.vx - parentA.vx - stateB.vx + parentB.vx,
          stateA.vy - parentA.vy - stateB.vy + parentB.vy,
        ) < 1e-7,
        body.id,
      );
    }
});

test("trusted forecast matches live coast position step-for-step", () => {
  const universe = new Universe(7654),
    ship = circularShip(universe, "s0-p0m0", 14, 1.2),
    live = { ...ship };
  const prediction = predictPath(universe, ship, 0, "s0-p1", 8);
  for (let i = 0; i < 476; i++)
    advanceShip(live, universe, i * PHYSICS_STEP, PHYSICS_STEP, idle);
  const end = prediction.samples.at(-1);
  assert.ok(
    Math.hypot(live.x - end.x, live.y - end.y) < 1e-8,
    `forecast difference ${Math.hypot(live.x - end.x, live.y - end.y)}`,
  );
});

test("prediction and live flight share the post-launch clearance clock", () => {
  const universe = new Universe(778),
    ship = makeShip(),
    body = universe.body("s0-p0");
  ship.landed = body.id;
  ship.groundAngle = 1.85;
  for (let i = 0; i < 80; i++)
    advanceShip(ship, universe, i * PHYSICS_STEP, PHYSICS_STEP, {
      ...idle,
      thrust: true,
    });
  assert.ok(ship.launchGuard > 0 && !ship.landed);
  const live = { ...ship },
    prediction = predictPath(universe, ship, 80 * PHYSICS_STEP, "s0-p0m0", 0.5);
  advanceShip(live, universe, 80 * PHYSICS_STEP, PHYSICS_STEP, idle);
  assert.ok(
    Math.hypot(
      live.x - prediction.samples[0].x,
      live.y - prediction.samples[0].y,
    ) < 1e-8,
  );
  assert.ok(live.launchGuard < ship.launchGuard);
});

test("prediction stops at the first moving-body impact with time and speed", () => {
  const universe = new Universe(7654),
    ship = makeShip(),
    body = universe.body("s0-p0"),
    b = universe.sampleSystem(universe.systems[0], 0).get(body.id);
  ship.x = b.x;
  ship.y = b.y + body.radius + 8;
  ship.vx = b.vx;
  ship.vy = b.vy - 9;
  const prediction = predictPath(universe, ship, 0, "s0-p1", 20);
  assert.ok(prediction.impact);
  assert.equal(prediction.impact.body.id, body.id);
  assert.ok(
    prediction.impact.timeFromNow > 0 && prediction.impact.timeFromNow < 3,
  );
  assert.ok(prediction.impact.speed > 5);
  assert.ok(
    prediction.samples.at(-1).time <= prediction.impact.timeFromNow + 1e-8,
  );
});

test("main-engine-only takeoff clears every side of a moving body", () => {
  for (const groundAngle of [
    0,
    Math.PI / 4,
    Math.PI / 2,
    Math.PI,
    Math.PI * 1.5,
    Math.PI * 1.85,
  ]) {
    const universe = new Universe(9123),
      body = universe.body("s0-p0"),
      ship = makeShip(),
      start = 37.25;
    ship.landed = body.id;
    ship.groundAngle = groundAngle;
    ship.angle = groundAngle + body.spin * start;
    let impacts = 0;
    for (let i = 0; i < 240; i++) {
      const result = advanceShip(
        ship,
        universe,
        start + i * PHYSICS_STEP,
        PHYSICS_STEP,
        { ...idle, thrust: true },
      );
      if (result.impact?.body.id === body.id) impacts++;
    }
    const state = universe
      .sampleSystem(universe.systems[0], start + 4)
      .get(body.id);
    const altitude =
      Math.hypot(ship.x - state.x, ship.y - state.y) - body.radius - 1.35;
    assert.equal(impacts, 0, `impact at ground angle ${groundAngle}`);
    assert.equal(ship.landed, null);
    assert.ok(
      altitude > 3,
      `clearance ${altitude} at ground angle ${groundAngle}`,
    );
  }
});

test("stabilizer stops rotation after release; off preserves angular momentum", () => {
  const ship = makeShip();
  ship.omega = 1.7;
  for (let i = 0; i < 300; i++)
    rotateShip(ship, idle, PHYSICS_STEP, { vx: 0, vy: 0 });
  assert.ok(Math.abs(ship.omega) < 1e-4);
  ship.stabilizer = false;
  ship.omega = 1.7;
  const angle = ship.angle;
  for (let i = 0; i < 60; i++)
    rotateShip(ship, idle, PHYSICS_STEP, { vx: 0, vy: 0 });
  assert.equal(ship.omega, 1.7);
  assert.ok(Math.abs(ship.angle - angle) > 1.5);
});

test("held prograde and retrograde steer using RCS angular acceleration", () => {
  for (const retrograde of [false, true]) {
    const ship = makeShip();
    ship.x = 0;
    ship.y = 0;
    ship.vx = 12;
    ship.vy = 7;
    ship.angle = -2;
    for (let i = 0; i < 260; i++)
      rotateShip(
        ship,
        { ...idle, prograde: !retrograde, retrograde },
        PHYSICS_STEP,
        { vx: 0, vy: 0 },
      );
    const expected = Math.atan2(7, 12) + (retrograde ? Math.PI : 0),
      error = Math.atan2(
        Math.sin(expected - ship.angle),
        Math.cos(expected - ship.angle),
      );
    assert.ok(Math.abs(error) < 0.025, `alignment error ${error}`);
  }
});

test("a circular low orbit stays useful and avoids its planet over many revolutions", () => {
  const universe = new Universe(4321),
    ship = circularShip(universe, "s0-p0", 5, 0.2),
    body = universe.body("s0-p0");
  let min = Infinity,
    max = 0;
  for (let i = 0; i < 7200; i++) {
    const result = advanceShip(
      ship,
      universe,
      i * PHYSICS_STEP,
      PHYSICS_STEP,
      idle,
    );
    assert.equal(result.impact, null);
    const b = universe
        .sampleSystem(universe.systems[0], (i + 1) * PHYSICS_STEP)
        .get(body.id),
      alt = Math.hypot(ship.x - b.x, ship.y - b.y) - body.radius;
    min = Math.min(min, alt);
    max = Math.max(max, alt);
  }
  assert.ok(min > 1.35, `minimum ${min}`);
  assert.ok(max - min < 25, `altitude range ${min}..${max}`);
});

test("landing classification distinguishes safe, risky and fatal contact", () => {
  const base = { normalSpeed: 4, upright: 1 };
  assert.equal(landingClass({ ...base, speed: 5 }, 6.2), "safe");
  assert.equal(
    landingClass({ ...base, speed: 10, normalSpeed: 7 }, 6.2),
    "risky",
  );
  assert.equal(
    landingClass({ ...base, speed: 24, normalSpeed: 22 }, 6.2),
    "fatal",
  );
  assert.equal(landingClass({ ...base, speed: 5, upright: -1 }, 6.2), "risky");
});

test("optional target aim uses only bounded RCS torque", () => {
  const ship = makeShip();
  ship.omega = 0;
  for (let i = 0; i < 180; i++)
    rotateShip(ship, { targetAngle: Math.PI / 2 }, PHYSICS_STEP, {
      vx: 0,
      vy: 0,
    });
  assert.ok(Math.abs(ship.angle - Math.PI / 2) < 0.01);
  assert.ok(Math.abs(ship.omega) < 0.01);
  assert.equal(ship.x, 0);
  assert.equal(ship.vx, 0);
  assert.ok(ship.rcsPower <= 1);
});

test("all predicted local samples identify their dominant-body frame", () => {
  const u = new Universe(123),
    s = circularShip(u);
  const prediction = predictPath(u, s, 0, "s0-p0m0", 20);
  assert.ok(prediction.samples.every((p) => typeof p.localId === "string"));
  assert.ok(
    prediction.samples.every(
      (p) => Number.isFinite(p.rx) && Number.isFinite(p.ry),
    ),
  );
});
