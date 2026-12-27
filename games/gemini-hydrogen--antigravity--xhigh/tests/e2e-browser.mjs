import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORK_DIR = path.resolve(__dirname, '..');
const SCRATCH_DIR = '/home/node/.gemini/antigravity-cli/brain/4b06e562-41a7-441f-a7f5-fa4de0ea99ce/scratch';
fs.mkdirSync(SCRATCH_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function startSubpathServer() {
  const prefix = '/nested/escape-v';
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url, 'http://127.0.0.1');
      if (!reqUrl.pathname.startsWith(prefix)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      let relPath = reqUrl.pathname.slice(prefix.length);
      if (relPath === '' || relPath === '/') relPath = '/index.html';
      const filePath = path.join(WORK_DIR, relPath);
      if (!filePath.startsWith(WORK_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}${prefix}/index.html` });
    });
  });
}

function rectsOverlap(a, b, tol = 2) {
  return !(
    a.right <= b.left + tol ||
    a.left >= b.right - tol ||
    a.bottom <= b.top + tol ||
    a.top >= b.bottom - tol
  );
}

async function runBrowserSuite() {
  const { server, baseUrl } = await startSubpathServer();
  const chromePath = fs.existsSync('/usr/local/bin/google-chrome') ? '/usr/local/bin/google-chrome' : undefined;
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    // =========================================================================
    // 1. DESKTOP 1920x1080 SUITE
    // =========================================================================
    const desktopCtx = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
    });
    const page = await desktopCtx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) errors.push(`HTTP ${res.status()}: ${res.url()}`);
    });
    page.on('requestfailed', (req) => errors.push(`requestfailed: ${req.url()}`));

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);

    // Verify all 11 baseline HUD items + non-overlap
    const desktopHudCheck = await page.evaluate(() => {
      const g = window.__escapeV;
      const ids = [
        'hud-spd', 'hud-alt', 'hud-near', 'hud-warp', 'hud-zoom-btn',
        'hud-money', 'hud-score', 'val-fuel', 'val-hull', 'val-eng', 'btn-stab-toggle', 'obj-title',
      ];
      const missing = ids.filter((id) => !document.getElementById(id));
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      return {
        missing,
        landed: g.ship.landedBodyId,
        missionTitle: document.getElementById('obj-title').textContent,
        topLeft: box('hud-top-left'),
        obj: box('hud-objective'),
        actions: box('hud-top-actions'),
        bottom: box('hud-bottom-ship'),
        scrollW: document.documentElement.scrollWidth,
        scrollH: document.documentElement.scrollHeight,
      };
    });
    assert.deepEqual(desktopHudCheck.missing, [], 'All HUD items present');
    assert.equal(desktopHudCheck.landed, 'sys0-haven', 'Starts landed on Haven');
    assert.ok(desktopHudCheck.missionTitle.includes('Pebble'), 'Starter objective points to Pebble');
    assert.ok(!rectsOverlap(desktopHudCheck.topLeft, desktopHudCheck.obj), 'Desktop top-left & objective do not overlap');
    assert.ok(!rectsOverlap(desktopHudCheck.obj, desktopHudCheck.actions), 'Desktop objective & top-right do not overlap');
    assert.ok(desktopHudCheck.scrollW <= 1920 && desktopHudCheck.scrollH <= 1080, 'No scrollbars on 1920x1080');

    await page.screenshot({ path: path.join(SCRATCH_DIR, 'desktop_start.png') });

    // Open station with Enter -> check services & buy/sell test
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    const stationOpen = await page.evaluate(() => !document.getElementById('modal-station').classList.contains('hidden'));
    assert.ok(stationOpen, 'Enter opens station when landed');

    // Grant test credits, buy Vector RCS upgrade, verify installed & sell back for 70% refund
    await page.evaluate(() => {
      window.__escapeV.money = 500;
      window.__escapeV.ui.renderStationModal(window.__escapeV._getUiState());
    });
    const buyBtn = page.locator('#station-upgrades-stock button', { hasText: 'BUY' }).first();
    await buyBtn.click();
    await page.waitForTimeout(100);
    const installedCount = await page.evaluate(() => Object.keys(window.__escapeV.installedUpgrades).length);
    assert.equal(installedCount, 1, 'Bought upgrade appears in installedUpgrades');
    await page.screenshot({ path: path.join(SCRATCH_DIR, 'desktop_station.png') });
    await page.locator('#station-upgrades-installed button', { hasText: 'SELL' }).first().click();
    await page.waitForTimeout(100);
    const afterSellCount = await page.evaluate(() => Object.keys(window.__escapeV.installedUpgrades).length);
    assert.equal(afterSellCount, 0, 'Sold upgrade removed and refunded');
    await page.evaluate(() => { window.__escapeV.money = 120; });

    // Close station with Esc
    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);

    // Open Targets & Map with T, switch to Galaxy tab, close with T
    await page.keyboard.press('KeyT');
    await page.waitForTimeout(150);
    assert.ok(await page.evaluate(() => !document.getElementById('modal-map').classList.contains('hidden')), 'T opens map');
    await page.click('#tab-map-galaxy');
    await page.waitForTimeout(150);
    await page.click('#tab-map-system');
    await page.keyboard.press('KeyT');
    await page.waitForTimeout(120);

    // Test Tab cycling
    await page.keyboard.press('Tab');
    await page.waitForTimeout(80);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');

    // Skip dialogue button
    const skipVisible = await page.evaluate(() => !document.getElementById('hud-dialogue').classList.contains('hidden'));
    if (skipVisible) {
      await page.click('#btn-skip-dialogue');
    }

    // Launch off Haven with Space (hold 900ms), steer left (hold 300ms), hold W for warp, hold V for system view
    await page.keyboard.down('Space');
    await page.waitForTimeout(900);
    await page.keyboard.up('Space');

    const postLaunch = await page.evaluate(() => ({
      landed: window.__escapeV.ship.landedBodyId,
      alt: parseFloat(document.getElementById('hud-alt').textContent),
      hull: window.__escapeV.ship.hull,
    }));
    assert.equal(postLaunch.landed, null, 'Ship lifted off Haven');
    assert.equal(postLaunch.hull, 100, 'Clean takeoff without collision');

    // Steer left and fire brief burn for mid-flight screenshot
    await page.keyboard.down('ArrowLeft');
    await page.waitForTimeout(260);
    await page.keyboard.up('ArrowLeft');
    await page.keyboard.down('Space');
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(SCRATCH_DIR, 'desktop_flight.png') });
    await page.keyboard.up('Space');

    // Check Stabilizer toggle S
    const stabBefore = await page.evaluate(() => window.__escapeV.ship.stabilizerOn);
    await page.keyboard.press('KeyS');
    const stabAfter = await page.evaluate(() => window.__escapeV.ship.stabilizerOn);
    assert.equal(stabAfter, !stabBefore, 'S toggles stabilizer');
    await page.keyboard.press('KeyS');

    // Check W time warp
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(160);
    const warpHeld = await page.evaluate(() => window.__escapeV.warpFactor);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(120);
    const warpReleased = await page.evaluate(() => window.__escapeV.warpFactor);
    assert.ok(warpHeld > 2, 'W engages time warp while held');
    assert.equal(warpReleased, 1, 'Normal speed returns on W release');

    // Check V star system view + Close View inset
    await page.keyboard.down('KeyV');
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(SCRATCH_DIR, 'desktop_sysview.png') });
    const sysZoom = await page.evaluate(() => window.__escapeV.camera.zoom);
    assert.ok(sysZoom < 0.25, `V zooms out to full star system (zoom=${sysZoom.toFixed(3)})`);
    await page.keyboard.up('KeyV');

    // Check Pause menu & sound toggle
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    assert.ok(await page.evaluate(() => !document.getElementById('modal-pause').classList.contains('hidden')), 'Esc opens pause');
    await page.click('#btn-toggle-sound');
    assert.equal(await page.evaluate(() => window.__escapeV.settings.soundEnabled), false, 'Sound toggles OFF');
    await page.click('#btn-toggle-sound');
    assert.equal(await page.evaluate(() => window.__escapeV.settings.soundEnabled), true, 'Sound toggles ON');
    await page.keyboard.press('Escape');

    // Test Emergency Fuel Beacon when fuel === 0
    await page.evaluate(() => {
      window.__escapeV.ship.fuel = 0;
      window.__escapeV.ship.enginePower = 0;
    });
    await page.waitForTimeout(120);
    assert.ok(await page.evaluate(() => !document.getElementById('btn-emergency-beacon').classList.contains('hidden')), 'Emergency rescue button visible when fuel=0');
    await page.click('#btn-emergency-beacon');
    await page.waitForTimeout(100);
    assert.ok(await page.evaluate(() => window.__escapeV.ship.fuel > 15), 'Emergency beacon restores fuel');

    // Test Interstellar System Transition at escapeRadius
    await page.evaluate(() => {
      const g = window.__escapeV;
      g.ship.landedBodyId = null;
      g.ship.x = g.system.escapeRadius + 40;
      g.ship.y = 0;
      g.ship.vx = 140;
      g.ship.vy = 0;
    });
    await page.waitForTimeout(180);
    const afterJump = await page.evaluate(() => ({
      sectorId: window.__escapeV.system.sectorId,
      visited: window.__escapeV.visitedSectors.size,
      mission: window.__escapeV.activeMission?.title,
    }));
    assert.ok(afterJump.sectorId !== 0 && afterJump.visited === 2, 'Crossing escape horizon transitions to neighboring star system');
    assert.ok(Boolean(afterJump.mission), 'New system provides an active mission');

    // Trigger Run-End screen and verify NO keyboard shortcut starts new run
    await page.evaluate(() => {
      window.__escapeV.ship.hull = 0;
      window.__escapeV.ship.alive = false;
      window.__escapeV.ship.deathReason = 'Test hull destruction';
      window.__escapeV._handleShipDestroyed();
    });
    await page.waitForTimeout(150);
    assert.ok(await page.evaluate(() => !document.getElementById('modal-run-end').classList.contains('hidden')), 'Run-End screen appears');
    await page.screenshot({ path: path.join(SCRATCH_DIR, 'desktop_runend.png') });

    await page.keyboard.press('Space');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(120);
    assert.ok(await page.evaluate(() => !document.getElementById('modal-run-end').classList.contains('hidden')), 'Keys must NOT restart run from Run-End screen');

    await page.click('#btn-new-run');
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => document.getElementById('modal-run-end').classList.contains('hidden') && window.__escapeV.ship.alive), 'Clicking button starts new run');

    assert.deepEqual(errors, [], `Desktop errors encountered: ${errors.join('; ')}`);
    await desktopCtx.close();
    console.log('✓ Desktop 1920x1080 E2E & subpath check passed');

    // =========================================================================
    // 2. MOBILE PHONE 390x844 (High-DPR 3x, Portrait Touch) SUITE
    // =========================================================================
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      hasTouch: true,
      isMobile: true,
    });
    const mPage = await mobileCtx.newPage();
    const mErrors = [];
    mPage.on('pageerror', (e) => mErrors.push(`pageerror: ${e.message}`));
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') mErrors.push(`console.error: ${msg.text()}`);
    });

    await mPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await mPage.waitForTimeout(350);

    const mobileLayout = await mPage.evaluate(() => {
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      return {
        touchVisible: document.body.classList.contains('show-touch'),
        scrollW: document.documentElement.scrollWidth,
        scrollH: document.documentElement.scrollHeight,
        topLeft: box('hud-top-left'),
        obj: box('hud-objective'),
        bottomShip: box('hud-bottom-ship'),
        touchControls: box('touch-controls'),
        tcLeft: box('tc-left'),
        tcRight: box('tc-right'),
        tcEngine: box('tc-engine'),
      };
    });
    assert.ok(mobileLayout.touchVisible, 'Touch controls shown on 390x844 mobile');
    assert.ok(mobileLayout.scrollW <= 390 && mobileLayout.scrollH <= 844, 'No overflow on 390x844');
    assert.ok(!rectsOverlap(mobileLayout.topLeft, mobileLayout.obj), 'Mobile top-left & objective do not overlap');
    assert.ok(!rectsOverlap(mobileLayout.bottomShip, mobileLayout.touchControls), 'Mobile ship bar & touch controls do not overlap');
    assert.ok(mobileLayout.tcRight.right <= 390 && mobileLayout.tcLeft.left >= 0, 'Touch controls fit cleanly inside 390px');

    await mPage.screenshot({ path: path.join(SCRATCH_DIR, 'mobile_start.png') });

    // Open map via touch button and screenshot
    await mPage.tap('#tc-map');
    await mPage.waitForTimeout(200);
    await mPage.screenshot({ path: path.join(SCRATCH_DIR, 'mobile_map.png') });
    await mPage.tap('#btn-close-map');
    await mPage.waitForTimeout(150);

    // Hold MAIN ENGINE touch button (dispatch pointerdown/pointerup to simulate hold)
    await mPage.dispatchEvent('#tc-engine', 'pointerdown', { pointerId: 1 });
    await mPage.waitForTimeout(850);
    await mPage.screenshot({ path: path.join(SCRATCH_DIR, 'mobile_flight.png') });
    await mPage.dispatchEvent('#tc-engine', 'pointerup', { pointerId: 1 });

    const mAfterLaunch = await mPage.evaluate(() => ({
      landed: window.__escapeV.ship.landedBodyId,
      hull: window.__escapeV.ship.hull,
    }));
    assert.equal(mAfterLaunch.landed, null, 'Mobile touch engine button lifts off Haven');
    assert.equal(mAfterLaunch.hull, 100, 'Mobile touch takeoff clean');
    assert.deepEqual(mErrors, [], `Mobile errors encountered: ${mErrors.join('; ')}`);

    await mobileCtx.close();
    console.log('✓ Mobile 390x844 (3x DPR Portrait Touch) E2E check passed');
  } finally {
    await browser.close();
    server.close();
  }
}

runBrowserSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
