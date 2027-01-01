import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "/usr/local/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const errors = [],
  screenshots = [],
  network = [];
function watch(page, name) {
  page.on("pageerror", (error) => errors.push(`${name}: ${error.stack}`));
  page.on("console", (message) => {
    if (message.type() === "error")
      errors.push(`${name} console: ${message.text()}`);
  });
  page.on("request", (request) => network.push(request.url()));
  page.on("requestfailed", (request) =>
    errors.push(
      `${name} request: ${request.url()} · ${request.failure()?.errorText}`,
    ),
  );
}
async function shot(page, name) {
  await page.screenshot({ path: `artifacts/${name}.png` });
  screenshots.push(`artifacts/${name}.png`);
}

try {
  const desktop = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
  });
  watch(desktop, "desktop");
  await desktop.goto(process.env.GAME_URL || "http://127.0.0.1:8000/", {
    waitUntil: "networkidle",
  });
  assert.deepEqual(errors, [], "the initial frame must remain healthy");
  await shot(desktop, "desktop-title");
  await desktop.click("#startButton");
  await desktop.waitForTimeout(700);
  assert.equal(
    await desktop.evaluate(() => window.__escapeV.game.targetBody.name),
    "Mote",
  );
  await shot(desktop, "desktop-landed");
  await desktop.keyboard.down("Space");
  await desktop.waitForTimeout(2200);
  await shot(desktop, "desktop-takeoff");
  await desktop.keyboard.up("Space");
  const launch = await desktop.evaluate(() => ({
    ...(() => ({
      fps: window.__escapeV.fps,
      time: window.__escapeV.game.time,
    }))(),
    landed: window.__escapeV.game.ship.landed,
    altitude: window.__escapeV.game.gravity.nearest.altitude,
    power: window.__escapeV.game.ship.power,
    fuel: window.__escapeV.game.ship.fuel,
    hull: window.__escapeV.game.ship.hull,
  }));
  assert.equal(launch.landed, null);
  assert.ok(
    Number.isFinite(launch.fuel) &&
      launch.fuel < 100 &&
      launch.hull > 0 &&
      launch.altitude > 1,
  );
  await desktop.keyboard.down("v");
  await desktop.waitForTimeout(400);
  assert.equal(
    await desktop.evaluate(() => window.__escapeV.game.camera.systemView),
    true,
  );
  await shot(desktop, "desktop-system");
  await desktop.keyboard.up("v");
  await desktop.keyboard.press("t");
  await desktop.waitForTimeout(150);
  await shot(desktop, "desktop-map");
  assert.equal(
    await desktop.evaluate(() => window.__escapeV.game.modal),
    "map",
  );
  await desktop.keyboard.press("ArrowDown");
  const selected = await desktop.locator("#selectionTitle").textContent();
  await desktop.keyboard.press("Space");
  assert.equal(await desktop.evaluate(() => window.__escapeV.game.modal), null);
  assert.ok((await desktop.locator("#missionTitle").textContent()).length > 0);
  await desktop.keyboard.press("Escape");
  assert.equal(
    await desktop.evaluate(() => window.__escapeV.game.modal),
    "pause",
  );
  await shot(desktop, "desktop-pause");
  const sound = await desktop.locator("#soundButton").textContent();
  await desktop.click("#soundButton");
  assert.notEqual(await desktop.locator("#soundButton").textContent(), sound);
  await desktop.click("#resumeButton");

  // Replay the physics-only control pilot in the browser, then use the actual port controls.
  const flight = await desktop.evaluate(async () => {
    const { flyFirstContract } = await import("./tests/flight-pilot.js");
    window.__escapeV.game.startNew(true, 321);
    const result = flyFirstContract(window.__escapeV.game, 60);
    window.__escapeV.ui.syncModal(true);
    return result;
  });
  assert.equal(flight.success, true, JSON.stringify(flight));
  assert.equal(flight.money, 205);
  const prePort = await desktop.evaluate(() => ({
    modal: window.__escapeV.game.modal,
    landed: window.__escapeV.game.ship.landed,
    started: window.__escapeV.game.started,
    over: window.__escapeV.game.over,
    focus: document.activeElement?.id,
  }));
  assert.equal(prePort.modal, null);
  assert.equal(prePort.landed, "s0-p0m0");
  assert.equal(prePort.over, false);
  await desktop.waitForTimeout(400);
  await shot(desktop, "desktop-first-contract");
  await desktop.keyboard.press("Enter");
  await desktop.waitForFunction(
    () => window.__escapeV.game.modal === "station",
    null,
    { timeout: 3000 },
  );
  assert.equal(await desktop.locator('[data-buy="rcs"]').isDisabled(), true);
  assert.match(
    await desktop.locator("#stockNotice").textContent(),
    /fuel and repairs only/,
  );
  await shot(desktop, "desktop-outpost");
  // Port-only fixture: the first contract above was physically flown, not teleported.
  await desktop.evaluate(async () => {
    const { syncLanded } = await import("./js/physics.js");
    const g = window.__escapeV.game;
    g.ship.landed = "s0-p0";
    g.ship.groundAngle = -Math.PI / 2;
    syncLanded(g.ship, g.universe, g.time);
  });
  await desktop.keyboard.press("Enter");
  await desktop.waitForTimeout(100);
  assert.equal(await desktop.evaluate(() => window.__escapeV.game.modal), null);
  await desktop.keyboard.press("Enter");
  await desktop.waitForFunction(
    () => window.__escapeV.game.modal === "station",
    null,
    { timeout: 3000 },
  );
  assert.equal(
    await desktop.evaluate(() => window.__escapeV.game.modal),
    "station",
  );
  await desktop.click("#repairButton");
  assert.equal(
    await desktop.evaluate(() => window.__escapeV.game.ship.hull),
    100,
  );
  await desktop.click('[data-buy="rcs"]');
  assert.equal(
    await desktop.evaluate(() => window.__escapeV.game.upgrades.rcs),
    1,
  );
  await desktop.click('[data-sell="rcs"]');
  assert.equal(
    await desktop.evaluate(() => window.__escapeV.game.upgrades.rcs),
    0,
  );
  await shot(desktop, "desktop-station");
  await desktop.keyboard.press("Escape");
  assert.equal(await desktop.evaluate(() => window.__escapeV.game.modal), null);
  await desktop.context().setOffline(true);
  const offlineBefore = network.length;
  await desktop.keyboard.down("w");
  await desktop.waitForTimeout(250);
  await desktop.keyboard.up("w");
  assert.ok(await desktop.evaluate(() => window.__escapeV.game.time > 19));
  assert.equal(
    network.length,
    offlineBefore,
    "an active game must not make backend requests",
  );
  await desktop.context().setOffline(false);
  await desktop.close();

  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });
  watch(mobile, "mobile");
  await mobile.goto(process.env.GAME_URL || "http://127.0.0.1:8000/", {
    waitUntil: "networkidle",
  });
  assert.deepEqual(errors, [], "the mobile initial frame must remain healthy");
  await shot(mobile, "mobile-title");
  await mobile.tap("#startButton");
  await mobile.waitForTimeout(300);
  await shot(mobile, "mobile-landed");
  const mobileInfo = await mobile.evaluate(() => ({
    fps: window.__escapeV.fps,
    time: window.__escapeV.game.time,
    width: innerWidth,
    canvas: [
      document.querySelector("#game").width,
      document.querySelector("#game").height,
    ],
    touch: getComputedStyle(document.querySelector("#touchControls")).display,
    overflow: document.body.scrollWidth > innerWidth,
  }));
  assert.equal(mobileInfo.touch, "block");
  assert.equal(mobileInfo.overflow, false);
  const cdp = await mobile.context().newCDPSession(mobile);
  async function hold(action, duration = 120) {
    const box = await mobile.locator(`[data-action="${action}"]`).boundingBox();
    assert.ok(box, `touch button: ${action}`);
    const point = {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      id: 0,
    };
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [point],
    });
    await mobile.waitForTimeout(duration);
    return point;
  }
  async function release(point) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await mobile.waitForTimeout(80);
    assert.equal(
      await mobile.evaluate(() => window.__escapeV.touchPointers.size),
      0,
    );
    return point;
  }
  for (const action of ["left", "right", "prograde", "retrograde", "thrust"])
    await release(await hold(action));
  const stabilizer = await mobile.evaluate(
    () => window.__escapeV.game.ship.stabilizer,
  );
  await mobile.tap('[data-action="stabilizer"]');
  assert.equal(
    await mobile.evaluate(() => window.__escapeV.game.ship.stabilizer),
    !stabilizer,
  );
  await mobile.tap('[data-action="stabilizer"]');
  const targetBefore = await mobile.evaluate(
    () => window.__escapeV.game.targetId,
  );
  await mobile.tap('[data-action="next"]');
  assert.notEqual(
    await mobile.evaluate(() => window.__escapeV.game.targetId),
    targetBefore,
  );
  await mobile.tap('[data-action="next"]');
  await mobile.tap('[data-action="next"]');
  await release(await hold("target"));
  const tBefore = await mobile.evaluate(() => window.__escapeV.game.time);
  await release(await hold("warp", 180));
  assert.ok(
    await mobile.evaluate((t) => window.__escapeV.game.time > t + 0.8, tBefore),
  );
  await mobile.waitForTimeout(200);
  const systemPoint = await hold("systemView");
  assert.equal(
    await mobile.evaluate(() => window.__escapeV.game.camera.systemView),
    true,
  );
  await release(systemPoint);
  assert.equal(
    await mobile.evaluate(() => window.__escapeV.game.camera.systemView),
    false,
  );
  await mobile.tap('[data-action="map"]');
  await mobile.waitForTimeout(100);
  assert.equal(await mobile.evaluate(() => window.__escapeV.game.modal), "map");
  await shot(mobile, "mobile-map");
  await mobile.tap("#placesTab");
  await mobile.tap('[data-place="s0-p1"]');
  await mobile.tap("#setCourseButton");
  assert.equal(
    await mobile.evaluate(() => window.__escapeV.game.targetId),
    "s0-p1",
  );
  await mobile.tap('[data-action="station"]');
  assert.equal(
    await mobile.evaluate(() => window.__escapeV.game.modal),
    "station",
  );
  await shot(mobile, "mobile-station");
  await mobile.tap("#stationPanel [data-close]");
  await mobile.tap('[data-action="pause"]');
  assert.equal(
    await mobile.evaluate(() => window.__escapeV.game.modal),
    "pause",
  );
  await shot(mobile, "mobile-pause");
  await mobile.tap("#resumeButton");

  const thrustBox = await mobile
    .locator('[data-action="thrust"]')
    .boundingBox();
  const leftBox = await mobile.locator('[data-action="left"]').boundingBox();
  const points = [
    {
      x: thrustBox.x + thrustBox.width / 2,
      y: thrustBox.y + thrustBox.height / 2,
      id: 0,
    },
    {
      x: leftBox.x + leftBox.width / 2,
      y: leftBox.y + leftBox.height / 2,
      id: 1,
    },
  ];
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: points,
  });
  await mobile.waitForTimeout(150);
  const simultaneous = await mobile.evaluate(() => [
    ...window.__escapeV.touchPointers.values(),
  ]);
  assert.ok(simultaneous.includes("thrust") && simultaneous.includes("left"));
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchCancel",
    touchPoints: [],
  });
  await mobile.waitForTimeout(100);
  assert.equal(
    await mobile.evaluate(() => window.__escapeV.touchPointers.size),
    0,
  );

  const zoomBefore = await mobile.evaluate(
    () => window.__escapeV.game.camera.bias,
  );
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: 90, y: 420, id: 0 },
      { x: 240, y: 420, id: 1 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: 90, y: 420, id: 0 },
      { x: 330, y: 420, id: 1 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await mobile.waitForTimeout(100);
  assert.ok(
    await mobile.evaluate(
      (bias) => window.__escapeV.game.camera.bias > bias,
      zoomBefore,
    ),
  );
  await shot(mobile, "mobile-flight");

  assert.deepEqual(errors, []);
  const report = {
    launch,
    selected,
    flight,
    mobile: mobileInfo,
    errors,
    screenshots,
    runtimeRequestsAfterLoad: network.length - offlineBefore,
  };
  fs.writeFileSync(
    "artifacts/browser-report.json",
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  fs.writeFileSync(
    "artifacts/browser-errors.json",
    JSON.stringify(errors, null, 2),
  );
  await browser.close();
}
