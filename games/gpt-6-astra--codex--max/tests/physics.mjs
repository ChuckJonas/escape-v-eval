import assert from "node:assert/strict";
import { Universe } from "../src/universe.js";
import {
  STEP,
  SHIP_RADIUS,
  integrate,
  collision,
  gravity,
  predict,
  landingRating,
  orbitBand,
} from "../src/physics.js";

let checks = 0;
function check(condition, message) {
  assert.ok(condition, message);
  checks++;
}

// A seed specifies a persistent, reproducible route. Ships do not affect it.
const a = new Universe(8467),
  b = new Universe(8467),
  different = new Universe(8468);
check(
  JSON.stringify(a.systems.get(3)) === JSON.stringify(b.systems.get(3)),
  "seed reproducibility",
);
check(
  a.systems.get(0).home.phase !== different.systems.get(0).home.phase,
  "runs differ",
);
a.ensure(36);
check(a.systems.has(40), "generation continues well beyond initial systems");
check(
  a.systems.get(0).home.phase === b.systems.get(0).home.phase,
  "returning preserves familiar systems",
);

// Stable low orbits around every starting planet and moon for five minutes.
// This is many orbital periods, substantially longer than a typical flight.
const universe = new Universe(123);
for (const id of ["home", "moon", "inner", "outer", "ice"]) {
  const body = universe.get("0:" + id),
    p = universe.state(body, 0),
    band = orbitBand(body);
  const radius = body.radius + SHIP_RADIUS + (band.min + band.max) * 0.5;
  let ship = {
      x: p.x + radius,
      y: p.y,
      vx: p.vx,
      vy: p.vy + Math.sqrt(body.mu / radius),
    },
    minimum = radius,
    maximum = radius;
  for (let i = 0; i < 18000; i++) {
    const t = i * STEP;
    ship = integrate(ship, STEP, universe.sample(t), universe.sample(t + STEP));
    const next = universe.state(body, t + STEP),
      r = Math.hypot(ship.x - next.x, ship.y - next.y);
    minimum = Math.min(minimum, r);
    maximum = Math.max(maximum, r);
  }
  check(
    minimum > body.radius + SHIP_RADIUS,
    `${id} orbit clears terrain (${minimum})`,
  );
  check(
    maximum - minimum < 0.2,
    `${id} orbit remains stable (${minimum}–${maximum})`,
  );
}

// A coasting ship reaches every predicted sample, using identical ephemerides.
{
  const u = new Universe(961),
    p = u.state(u.systems.get(0).outer, 13),
    radius = 230;
  let ship = {
    x: p.x + radius,
    y: p.y,
    vx: p.vx,
    vy: p.vy + Math.sqrt(p.body.mu / radius),
    a: 0,
  };
  const prediction = predict(ship, 13, u, u.systems.get(0).moon, 32);
  let sample = 1;
  for (let i = 0; i < 1920; i++) {
    const t = 13 + i * STEP;
    ship = integrate(ship, STEP, u.sample(t), u.sample(t + STEP));
    if ((i + 1) % 15 === 0) {
      const point = prediction.points[sample++];
      if (point)
        check(
          Math.hypot(point.x - ship.x, point.y - ship.y) < 1e-7,
          "coast and prediction agree",
        );
    }
  }
}

// Swept collision finds a small, moving body even when a whole diameter is
// crossed in a single step. Outward departures are not false collisions.
{
  const body = { id: "test", radius: 20, mu: 1000, kind: "moon" };
  const before = [{ body, x: 0, y: 0, vx: 10, vy: 0 }],
    after = [{ body, x: 1, y: 0, vx: 10, vy: 0 }];
  const hit = collision(
    { x: -100, y: 0, vx: 2000, vy: 0 },
    { x: 100, y: 0, vx: 2000, vy: 0 },
    before,
    after,
  );
  check(hit && hit.fraction > 0 && hit.fraction < 1, "swept impact detected");
  check(
    collision(
      { x: 25, y: 0, vx: 11, vy: 0 },
      { x: 26.1, y: 0, vx: 12, vy: 0 },
      before,
      after,
    ) === null,
    "surface departure clears moving terrain",
  );
  check(landingRating(12, 0.1, body) === "safe", "slow upright touchdown safe");
  check(landingRating(40, 0.5, body) === "risky", "rough touchdown damages");
  check(landingRating(80, 0, body) === "fatal", "hard collision destroys");
  check(
    landingRating(20, 0.1, body, 1) === "safe",
    "struts change usable landing speed",
  );
}

// Predictions generate their future gravity neighborhoods too. Crossing a
// sector must not silently add forces that were absent from the plotted path.
{
  const u = new Universe(73);
  let ship = { x: 4500, y: 6000, vx: 440, vy: 15, a: 0 };
  const prediction = predict(ship, 0, u, u.systems.get(2).star, 60);
  let sample = 1;
  for (let i = 0; i < 3600; i++) {
    const t = i * STEP;
    ship = integrate(
      ship,
      STEP,
      u.sample(t, ship.x),
      u.sample(t + STEP, ship.x),
    );
    if ((i + 1) % 15 === 0) {
      const point = prediction.points[sample++];
      if (point)
        check(
          Math.hypot(point.x - ship.x, point.y - ship.y) < 1e-7,
          "cross-sector coast agrees with prediction",
        );
    }
  }
}

// A predicted impact stops on the moving surface, with matching arrival time.
{
  const u = new Universe(523),
    body = u.systems.get(0).home,
    p = u.state(body, 7);
  let ship = { x: p.x + 145, y: p.y, vx: p.vx - 8, vy: p.vy, a: 0 };
  const prediction = predict(ship, 7, u, body, 20);
  check(!!prediction.impact, "impact forecast exists");
  let liveHit = null,
    time = 7;
  for (let i = 0; i < 1200; i++) {
    const before = u.sample(time),
      after = u.sample(time + STEP),
      next = integrate(ship, STEP, before, after);
    liveHit = collision(ship, next, before, after);
    if (liveHit) break;
    ship = next;
    time += STEP;
  }
  check(
    Math.abs(time - 7 + STEP * liveHit.fraction - prediction.impact.time) <
      1e-9,
    "impact ETA is exact",
  );
  check(
    Math.abs(liveHit.speed - prediction.impact.speed) < 1e-9,
    "impact speed is exact",
  );
}

// A spinning coast must predict contact attitude as well as impact position.
{
  const u = new Universe(523),
    body = u.systems.get(0).home;
  const p = u.state(body, 7);
  const ship = {
    x: p.x + body.radius + 6,
    y: p.y,
    vx: p.vx - 5,
    vy: p.vy,
    a: 0,
    w: 0,
  };
  const steady = predict(ship, 7, u, body, 2);
  const spinning = predict({ ...ship, w: 20 }, 7, u, body, 2, 0, {
    stabilizer: false,
  });
  check(steady.impact.rating === "safe", "upright coast has a safe touchdown");
  check(
    spinning.impact.rating === "risky",
    "landing forecast includes ongoing spin",
  );
  check(
    steady.impact.time === spinning.impact.time,
    "RCS only changes attitude",
  );
}

// Boundaries blend continuously. No acceleration jump at a patch transition.
{
  const u = new Universe(111),
    body = u.systems.get(0).home,
    p = u.state(body, 0),
    hill = body.orbit * Math.cbrt(body.mu / (3 * body.parent.mu)),
    states = u.sample(0);
  for (const ratio of [0.65, 1.25]) {
    const r = hill * ratio,
      left = gravity(p.x + r - 0.001, p.y, states),
      right = gravity(p.x + r + 0.001, p.y, states);
    check(
      Math.hypot(left.x - right.x, left.y - right.y) < 0.01,
      "gravity blend is continuous",
    );
  }
}

console.log(
  `PASS · ${checks} checks: generation, stable orbits, coast prediction, moving impacts, landing tolerances, smooth gravity.`,
);
