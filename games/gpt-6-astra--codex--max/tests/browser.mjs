import assert from "node:assert/strict";
import fs from "node:fs/promises";
let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  ({ chromium } =
    await import("/usr/local/lib/node_modules/playwright/index.mjs"));
}
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/local/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox"],
});
const errors = [];
const page = await browser.newPage({
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
});
page.on("pageerror", (e) => errors.push(e.message));
await fs.mkdir("artifacts", { recursive: true });
await page.goto(process.env.GAME_URL || "http://localhost:5173");
await page.waitForFunction(() => !!window.escapeV);
await page.evaluate(() => escapeV.newRun(8467));
await page.screenshot({ path: "artifacts/desktop.png" });

// Play the opening contract with real keyboard input.
await page.keyboard.down("Space");
await page.waitForTimeout(1900);
await page.keyboard.up("Space");
await page.waitForFunction(() => escapeV.score >= 180, { timeout: 8000 });
assert.equal(await page.evaluate(() => escapeV.ship.throttle), 0);
assert.equal(await page.evaluate(() => escapeV.ship.hull), 100);
await page.screenshot({ path: "artifacts/flight.png" });
console.log("PASS · real keyboard launch and survey contract");

const mechanics = await page.evaluate(() => {
  const g = escapeV,
    failures = [];
  let takeoffs = 0;
  const expect = (value, label) => {
    if (!value) failures.push(label);
  };
  for (const name of ["home", "moon", "inner", "outer", "ice"])
    for (const time of [0, 17, 91])
      for (let k = 0; k < 16; k++) {
        g.newRun(8467);
        g.modal = "testing";
        g.time = time;
        const body = g.universe.get("0:" + name),
          p = g.universe.state(body, time),
          a = (k * Math.PI) / 8;
        Object.assign(g.ship, {
          x: p.x + Math.cos(a) * (body.radius + 5),
          y: p.y + Math.sin(a) * (body.radius + 5),
          vx: p.vx,
          vy: p.vy,
          a,
          w: 0,
          landed: { bodyId: body.id, angle: a },
        });
        g.input = { thrust: true };
        for (let i = 0; i < 150 && !g.ended; i++) g.tick(1 / 60);
        takeoffs++;
        expect(
          !g.ended && !g.ship.landed && g.ship.hull > 99.9,
          `Takeoff ${name}, phase ${time}, angle ${k}`,
        );
      }
  const setupOrbit = () => {
    g.newRun(8467);
    g.modal = "testing";
    const b = g.system.home,
      p = g.universe.state(b, 0),
      r = 130;
    Object.assign(g.ship, {
      x: p.x + r,
      y: p.y,
      vx: p.vx,
      vy: p.vy + Math.sqrt(b.mu / r),
      a: 0,
      w: 0,
      landed: null,
    });
  };
  setupOrbit();
  g.stabilizer = false;
  g.input = { left: true };
  for (let i = 0; i < 12; i++) g.tick(1 / 60);
  expect(g.ship.a < 0 && g.ship.w < 0, "left is counterclockwise");
  const angularSpeed = g.ship.w;
  g.input = {};
  for (let i = 0; i < 60; i++) g.tick(1 / 60);
  expect(
    Math.abs(g.ship.w - angularSpeed) < 1e-9,
    "rotation persists with stabilizer off",
  );
  g.stabilizer = true;
  for (let i = 0; i < 120; i++) g.tick(1 / 60);
  expect(Math.abs(g.ship.w) < 0.001, "stabilizer stops spin");
  g.input = { prograde: true };
  for (let i = 0; i < 180; i++) g.tick(1 / 60);
  let error = Math.atan2(
    Math.sin(g.ship.a - Math.atan2(g.ref.vy, g.ref.vx)),
    Math.cos(g.ship.a - Math.atan2(g.ref.vy, g.ref.vx)),
  );
  expect(Math.abs(error) < 0.25, "held prograde tracks relative travel");
  g.input = { retrograde: true };
  for (let i = 0; i < 240; i++) g.tick(1 / 60);
  error = Math.atan2(
    Math.sin(g.ship.a - Math.atan2(g.ref.vy, g.ref.vx) - Math.PI),
    Math.cos(g.ship.a - Math.atan2(g.ref.vy, g.ref.vx) - Math.PI),
  );
  expect(
    Math.abs(error) < 0.25,
    "held retrograde tracks against relative travel",
  );
  for (const [speed, result] of [
    [10, "safe"],
    [40, "risky"],
    [90, "fatal"],
  ]) {
    g.newRun(8467);
    g.modal = "testing";
    const b = g.system.home,
      p = g.universe.state(b, 0);
    Object.assign(g.ship, {
      x: p.x + b.radius + 6,
      y: p.y,
      vx: p.vx - speed,
      vy: p.vy,
      a: 0,
      w: 0,
      landed: null,
    });
    for (let i = 0; i < 30 && !g.ended && !g.ship.landed; i++) g.tick(1 / 60);
    expect(
      result === "fatal" ? g.ended : !!g.ship.landed,
      `${result} touchdown resolves`,
    );
    expect(
      result === "safe"
        ? g.ship.hull === 100
        : result === "risky"
          ? g.ship.hull > 0 && g.ship.hull < 100
          : g.ship.hull === 0,
      `${result} hull outcome`,
    );
  }
  for (const destination of ["moon", "inner", "outer"]) {
    g.newRun(8467);
    g.modal = "testing";
    g.ship.upgrades.computer = 1;
    g.selectTarget("0:" + destination);
    g.autopilot = true;
    for (let i = 0; i < 6000 && !g.ended; i++) {
      g.tick(1 / 60);
      if (g.ship.landed?.bodyId === "0:" + destination) break;
    }
    expect(
      g.ship.landed?.bodyId === "0:" + destination,
      `pilot reaches ${destination}`,
    );
    expect(g.ship.hull > 95, `pilot safely lands at ${destination}`);
  }
  // Identical held input produces the same simulation at all judged rates.
  const raf = window.requestAnimationFrame,
    draw = g.renderer.draw,
    update = g.ui.update;
  window.requestAnimationFrame = () => 0;
  g.renderer.draw = () => {};
  g.ui.update = () => {};
  const runs = [];
  for (const fps of [30, 60, 120, 240]) {
    g.newRun(8467);
    g.input = { thrust: true };
    g.lastFrame = 1000;
    g.lastPrediction = Infinity;
    for (let i = 1; i <= fps * 3; i++) g.frame(1000 + (i * 1000) / fps);
    runs.push({
      fps,
      x: g.ship.x,
      y: g.ship.y,
      time: g.time,
      fuel: g.ship.fuel,
    });
  }
  for (const run of runs)
    expect(
      Math.hypot(run.x - runs[0].x, run.y - runs[0].y) < 1e-6 &&
        Math.abs(run.fuel - runs[0].fuel) < 1e-6,
      `${run.fps} fps invariance`,
    );
  window.requestAnimationFrame = raf;
  g.renderer.draw = draw;
  g.ui.update = update;
  g.newRun(8467);
  g.lastFrame = performance.now();
  return { takeoffs, failures, runs };
});
assert.deepEqual(mechanics.failures, []);
console.log(
  `PASS · ${mechanics.takeoffs} takeoffs; RCS, landing, pilot, 30–240 fps invariance`,
);

// Stations, resale, controls, pause, arbitrary targets and the regional map.
await page.keyboard.press("Enter");
await page.getByRole("button", { name: "Install · 150" }).click();
assert.equal(await page.evaluate(() => escapeV.fuelCapacity), 140);
assert.equal(await page.evaluate(() => escapeV.credits), 30);
await page.getByRole("button", { name: "Sell level · +97" }).click();
assert.equal(await page.evaluate(() => escapeV.fuelCapacity), 100);
assert.equal(await page.evaluate(() => escapeV.credits), 127);
await page.evaluate(() => {
  escapeV.credits = 500;
  escapeV.ship.fuel = 60;
  escapeV.ship.hull = 55;
  escapeV.ui.open("station");
});
await page.locator('[data-action="fuel"]').click();
await page.locator('[data-action="repair"]').click();
assert.equal(await page.evaluate(() => escapeV.ship.fuel), 100);
assert.equal(await page.evaluate(() => escapeV.ship.hull), 100);
await page.keyboard.press("Escape");
await page.keyboard.press("t");
await page.getByRole("button", { name: "Outer route" }).click();
await page.screenshot({ path: "artifacts/route.png" });
await page.locator('[data-target="0:outer"]').click();
assert.equal(await page.evaluate(() => escapeV.targetId), "0:outer");
await page.keyboard.press("Tab");
assert.equal(
  await page.evaluate(() => escapeV.targetId === escapeV.mission.bodyId),
  true,
);
await page.keyboard.down("w");
await page.waitForTimeout(150);
assert.equal(await page.evaluate(() => escapeV.warp), 3);
await page.keyboard.up("w");
assert.equal(await page.evaluate(() => escapeV.warp), 1);
await page.keyboard.down("v");
await page.waitForTimeout(800);
assert.ok(await page.evaluate(() => escapeV.renderer.camera.scale < 0.4));
await page.keyboard.up("v");
await page.keyboard.down("-");
await page.waitForTimeout(200);
await page.keyboard.up("-");
assert.ok(await page.evaluate(() => escapeV.playerZoom < 1));
await page.keyboard.press("Escape");
const pausedTime = await page.evaluate(() => escapeV.time);
await page.waitForTimeout(150);
assert.equal(await page.evaluate(() => escapeV.time), pausedTime);
await page.locator('[data-action="sound"]').click();
assert.equal(await page.evaluate(() => escapeV.audio.enabled), false);
await page.locator('[data-action="abandon"]').click();
await page.locator('[data-action="confirm-abandon"]').click();
await page.screenshot({ path: "artifacts/run-end.png" });
assert.equal(await page.evaluate(() => escapeV.ended), true);
await page.keyboard.press("Enter");
assert.equal(await page.evaluate(() => escapeV.ended), true);
await page.getByRole("button", { name: "Launch a new run" }).click();
assert.equal(await page.evaluate(() => escapeV.ended), false);
assert.equal(await page.evaluate(() => escapeV.score), 0);
assert.ok(await page.evaluate(() => escapeV.best >= 180));
console.log(
  "PASS · station economy, resale, map, warp, zoom, pause, sound, run end and saved best",
);

// Real touch events at the requested phone size and a high-resolution display.
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
});
const phone = await context.newPage();
phone.on("pageerror", (e) => errors.push(e.message));
await phone.goto(process.env.GAME_URL || "http://localhost:5173");
await phone.waitForFunction(() => !!window.escapeV);
await phone.evaluate(() => escapeV.newRun(8467));
await phone.screenshot({ path: "artifacts/phone.png" });
const cdp = await context.newCDPSession(phone);
const point = async (selector) => {
  const b = await phone.locator(selector).boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const thrust = await point(".touch-thrust"),
  left = await point('.touch-turn [data-hold="left"]');
await cdp.send("Input.dispatchTouchEvent", {
  type: "touchStart",
  touchPoints: [{ ...thrust, id: 1 }],
});
await phone.waitForTimeout(500);
await cdp.send("Input.dispatchTouchEvent", {
  type: "touchStart",
  touchPoints: [
    { ...thrust, id: 1 },
    { ...left, id: 2 },
  ],
});
await phone.waitForTimeout(150);
await cdp.send("Input.dispatchTouchEvent", {
  type: "touchEnd",
  touchPoints: [{ ...left, id: 2 }],
});
await phone.waitForTimeout(1000);
await cdp.send("Input.dispatchTouchEvent", {
  type: "touchEnd",
  touchPoints: [],
});
await phone.waitForTimeout(250);
assert.equal(await phone.evaluate(() => escapeV.ship.throttle), 0);
assert.equal(await phone.evaluate(() => escapeV.ship.landed), null);
assert.ok(await phone.evaluate(() => escapeV.ship.a < -0.8));
await cdp.send("Input.dispatchTouchEvent", {
  type: "touchStart",
  touchPoints: [
    { x: 120, y: 440, id: 3 },
    { x: 220, y: 440, id: 4 },
  ],
});
await cdp.send("Input.dispatchTouchEvent", {
  type: "touchMove",
  touchPoints: [
    { x: 100, y: 440, id: 3 },
    { x: 240, y: 440, id: 4 },
  ],
});
await cdp.send("Input.dispatchTouchEvent", {
  type: "touchMove",
  touchPoints: [
    { x: 90, y: 440, id: 3 },
    { x: 250, y: 440, id: 4 },
  ],
});
await cdp.send("Input.dispatchTouchEvent", {
  type: "touchEnd",
  touchPoints: [],
});
assert.ok(await phone.evaluate(() => escapeV.playerZoom > 1));
await phone.locator("#touch-stab").tap();
assert.equal(await phone.evaluate(() => escapeV.stabilizer), false);
await phone.screenshot({ path: "artifacts/phone-flight.png" });
await phone.locator("#map-button").tap();
await phone.getByRole("button", { name: "Outer route" }).tap();
assert.ok(
  await phone.evaluate(
    () =>
      document.querySelector("#modal").scrollWidth <=
      document.querySelector("#modal").clientWidth + 1,
  ),
);
await phone.screenshot({ path: "artifacts/phone-chart.png" });
await phone.locator('[data-mission="1"]').tap();
assert.equal(await phone.evaluate(() => escapeV.missionIndex), 1);
await phone.locator("#pause-button").tap();
await phone.locator('[data-action="close"]').first().tap();
assert.equal(await phone.evaluate(() => escapeV.modal), null);
assert.deepEqual(errors, []);
console.log(
  "PASS · 390×844 @3× touch flight, simultaneous controls, pinch, menus; no browser errors",
);
await browser.close();
