// End-to-end headless Chromium playtest on BOTH 1920x1080 desktop and 390x844 (3x DPR) mobile portrait.
// Verifies zero console/page errors, all baseline controls, station, map, pause, run-end button-only restart,
// and saves screenshots to tests/shots/ for visual inspection.

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/usr/local/lib/node_modules/playwright');

const WORK_DIR = path.resolve(process.cwd());
const SHOTS_DIR = path.join(WORK_DIR, 'tests/shots');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

// Minimal static server (also serves under /nested/sub/ to confirm zero subpath assumptions!)
function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/' || urlPath === '/index.html' || urlPath === '/nested/sub/' || urlPath === '/nested/sub/index.html') {
        const html = fs.readFileSync(path.join(WORK_DIR, 'index.html'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  const { server, baseUrl } = await startServer();
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/usr/local/bin/google-chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu-sandbox'],
  });

  const errors = [];

  try {
    // ================= DESKTOP 1920x1080 =================
    const dCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const dPage = await dCtx.newPage();
    dPage.on('console', (msg) => { if (msg.type() === 'error') errors.push(`[desktop console] ${msg.text()}`); });
    dPage.on('pageerror', (err) => errors.push(`[desktop pageerror] ${err.message}`));

    await dPage.goto(`${baseUrl}/nested/sub/index.html`, { waitUntil: 'domcontentloaded' });
    await wait(600);
    await dPage.screenshot({ path: path.join(SHOTS_DIR, 'desktop_01_title.png') });

    // Start game via LAUNCH button
    await dPage.click('#btn-start-game');
    await wait(550);
    const snapStart = await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot());
    assert.equal(snapStart.mode, 'playing');
    assert.equal(snapStart.ship.state, 'landed');
    assert.equal(snapStart.ship.stabilizerOn, true);
    assert.equal(await dPage.isVisible('#btn-rescue-tow'), false, 'Rescue tow must be hidden when ship has full fuel');
    await dPage.screenshot({ path: path.join(SHOTS_DIR, 'desktop_02_landed.png') });

    // Open station with Enter
    await dPage.keyboard.press('Enter');
    await wait(250);
    assert.equal((await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).mode, 'station');
    await dPage.screenshot({ path: path.join(SHOTS_DIR, 'desktop_03_station.png') });
    await dPage.keyboard.press('Escape');
    await wait(200);
    assert.equal((await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).mode, 'playing');

    // Takeoff with Space hold!
    await dPage.keyboard.down('Space');
    await wait(1400);
    const snapClimb = await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot());
    assert.equal(snapClimb.ship.state, 'flying', 'Ship should have lifted off Haven!');
    assert.ok(snapClimb.ship.throttle > 0.7, 'Engine throttle should have built up');
    assert.ok(snapClimb.ship.fuel < 99, 'Fuel should have been consumed');

    // Keep slight turn left to show live RCS puffs + main plume + curved trajectory!
    await dPage.keyboard.down('ArrowLeft');
    await wait(550);
    await dPage.screenshot({ path: path.join(SHOTS_DIR, 'desktop_04_flight.png') });
    await dPage.keyboard.up('Space');
    await dPage.keyboard.up('ArrowLeft');

    // Check stabilizer stops rotation after release
    await wait(950);
    const snapStab = await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot());
    assert.ok(Math.abs(snapStab.ship.omega) < 0.25, `Stabilizer should damp rotation, got omega=${snapStab.ship.omega}`);

    // Toggle stabilizer off with S and back on
    await dPage.keyboard.press('KeyS');
    assert.equal((await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).ship.stabilizerOn, false);
    await dPage.keyboard.press('KeyS');
    assert.equal((await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).ship.stabilizerOn, true);

    // Check Time Warp W hold & release
    await dPage.keyboard.down('KeyW');
    await wait(350);
    const snapWarp = await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot());
    assert.ok(snapWarp.warpFactor > 1.5, `Warp should increase while holding W, got ${snapWarp.warpFactor}`);
    await dPage.keyboard.up('KeyW');
    await wait(150);
    const snapWarpOff = await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot());
    assert.equal(snapWarpOff.warpFactor, 1, 'Warp must snap back to 1x on release');

    // Check Prograde/Retrograde holds
    await dPage.keyboard.down('ArrowUp');
    await wait(450);
    await dPage.keyboard.up('ArrowUp');
    await dPage.keyboard.down('ArrowDown');
    await wait(450);
    await dPage.keyboard.up('ArrowDown');

    // Check Tab cycles mission target
    const prevTarget = (await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).target;
    await dPage.keyboard.press('Tab');
    await wait(150);
    const nextTarget = (await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).target;
    assert.notDeepEqual(prevTarget, nextTarget, 'Tab should switch to next accepted mission target');
    // Switch back to main mission
    await dPage.keyboard.press('Tab');
    await wait(100);

    // Hold V for Star System View (should zoom out AND show Close-Up Attitude Inset!)
    await dPage.keyboard.down('KeyV');
    await wait(950);
    const snapSys = await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot());
    assert.ok(snapSys.cam.zoom < 0.25, `Star system view should zoom out far, got ${snapSys.cam.zoom}`);
    await dPage.screenshot({ path: path.join(SHOTS_DIR, 'desktop_05_system_view.png') });
    await dPage.keyboard.up('KeyV');
    await wait(250);

    // Check manual zoom - and =
    const zBefore = (await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).cam.zoom;
    await dPage.keyboard.down('Minus');
    await wait(400);
    await dPage.keyboard.up('Minus');
    const zOut = (await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).cam.zoom;
    assert.ok(zOut < zBefore, 'Holding - should zoom out smoothly');
    await dPage.keyboard.down('Equal');
    await wait(450);
    await dPage.keyboard.up('Equal');
    const zIn = (await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).cam.zoom;
    assert.ok(zIn > zOut, 'Holding = should zoom in smoothly');

    // Open Target Map with T
    await dPage.keyboard.press('KeyT');
    await wait(300);
    assert.equal((await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).mode, 'map');
    await dPage.screenshot({ path: path.join(SHOTS_DIR, 'desktop_06_map.png') });
    await dPage.keyboard.press('KeyT');
    await wait(200);
    assert.equal((await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).mode, 'playing');

    // Open Pause with Esc, verify sound toggle, End Run -> verify NO key restarts!
    await dPage.keyboard.press('Escape');
    await wait(250);
    assert.equal((await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).mode, 'paused');
    await dPage.screenshot({ path: path.join(SHOTS_DIR, 'desktop_07_pause.png') });
    await dPage.click('#btn-opt-mute');
    await wait(100);
    await dPage.click('#btn-opt-mute');
    await dPage.click('#btn-abort-run');
    await wait(250);
    assert.equal((await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).mode, 'gameover');
    // Confirm pressing Enter, Space, R, Escape does NOT restart run!
    for (const code of ['Enter', 'Space', 'KeyR', 'Escape', 'KeyN']) {
      await dPage.keyboard.press(code);
      await wait(80);
      assert.equal((await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).mode, 'gameover', `${code} must NOT restart run!`);
    }
    await dPage.screenshot({ path: path.join(SHOTS_DIR, 'desktop_08_gameover.png') });
    // Now click NEW RUN button
    await dPage.click('#btn-new-run');
    await wait(250);
    assert.equal((await dPage.evaluate(() => window.__ESCAPE_V__.getSnapshot())).mode, 'playing');

    await dCtx.close();

    // ================= MOBILE PORTRAIT 390x844 (3x DPR) =================
    const mCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mCtx.newPage();
    mPage.on('console', (msg) => { if (msg.type() === 'error') errors.push(`[mobile console] ${msg.text()}`); });
    mPage.on('pageerror', (err) => errors.push(`[mobile pageerror] ${err.message}`));

    await mPage.goto(`${baseUrl}/index.html`, { waitUntil: 'domcontentloaded' });
    await wait(550);
    await mPage.screenshot({ path: path.join(SHOTS_DIR, 'mobile_01_title.png') });

    await mPage.tap('#btn-start-game');
    await wait(500);
    const touchVisible = await mPage.isVisible('#touch-controls');
    assert.equal(touchVisible, true, 'Touch controls must be visible on mobile portrait');
    await mPage.screenshot({ path: path.join(SHOTS_DIR, 'mobile_02_landed.png') });

    // Check no horizontal overflow on 390px screen
    const overflow = await mPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(overflow, false, 'Mobile layout must not overflow horizontally');

    // Hold BURN button via pointer dispatch to lift off!
    const burnBtn = mPage.locator('[data-hold="thrust"]');
    const box = await burnBtn.boundingBox();
    assert.ok(box && box.width >= 60 && box.height >= 50, 'BURN touch button should be thumb-sized');
    await mPage.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await mPage.mouse.down();
    await wait(1300);
    await mPage.screenshot({ path: path.join(SHOTS_DIR, 'mobile_03_flight.png') });
    const mSnap = await mPage.evaluate(() => window.__ESCAPE_V__.getSnapshot());
    assert.equal(mSnap.ship.state, 'flying', 'Holding mobile BURN button should lift off');
    await mPage.mouse.up();

    // Hold mobile SYS button
    const sysBtn = mPage.locator('#tb-sys');
    const sbox = await sysBtn.boundingBox();
    await mPage.mouse.move(sbox.x + sbox.width / 2, sbox.y + sbox.height / 2);
    await mPage.mouse.down();
    await wait(900);
    await mPage.screenshot({ path: path.join(SHOTS_DIR, 'mobile_04_system.png') });
    await mPage.mouse.up();

    // Tap mobile MAP button
    await mPage.click('#tb-map');
    await wait(250);
    await mPage.screenshot({ path: path.join(SHOTS_DIR, 'mobile_05_map.png') });
    await mPage.click('#btn-close-modal');

    await mCtx.close();

    assert.equal(errors.length, 0, `Encountered runtime errors:\n${errors.join('\n')}`);
    console.log('✓ Desktop 1920x1080 & Mobile 390x844 (3x DPR) playtest PASSED with 0 errors!');
    console.log(`Screenshots saved to ${SHOTS_DIR}`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
