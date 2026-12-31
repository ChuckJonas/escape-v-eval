/**
 * Opens the built game in Chrome on a desktop and on a phone screen, flies the
 * first delivery with the baseline controls, and opens every menu.
 *
 *   npm run test:browser [path to chrome]
 */
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const executablePath = process.argv[2] ?? process.env.CHROME ?? '/usr/local/bin/google-chrome';
const page = new URL('../index.html', import.meta.url).href;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const SCREENS = {
  desktop: { width: 1920, height: 1080, deviceScaleFactor: 1 },
  phone: { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
};

/** Runs in the page: reads the words next to the ship and presses the keys that they name. */
function startPilot() {
  const { app } = window;
  const down = new Set();
  const hold = (code, on) => {
    if (on === down.has(code)) return;
    if (on) down.add(code);
    else down.delete(code);
    window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code }));
  };
  window.pilot = setInterval(() => {
    const { game } = app;
    const { control, title } = app.scene.guidance.words(game);
    const { heading } = game.director.cue;
    const { spin, angle } = game.ship;
    const off = heading === null ? 0 : Math.atan2(Math.sin(heading - angle), Math.cos(heading - angle));
    const soon = off - spin * 0.15 - (spin * Math.abs(spin)) / 10;
    const steer = control === 'turn';
    const gentle = title === 'SLOW DOWN';
    hold('ArrowLeft', steer && soon < -0.08);
    hold('ArrowRight', steer && soon > 0.08);
    hold('ArrowDown', control === 'retrograde' || gentle || title === 'BRAKE');
    hold('Space', control === 'engine' && (!gentle || performance.now() % 400 < 220));
  }, 40);
}

const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox', '--mute-audio'] });
try {
  for (const [name, viewport] of Object.entries(SCREENS)) {
    const tab = await browser.newPage();
    const errors = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    await tab.setViewport(viewport);
    await tab.goto(`${page}#seed=7`);
    await wait(600);
    const press = async (code) => {
      await tab.evaluate((c) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: c }));
        window.dispatchEvent(new KeyboardEvent('keyup', { code: c }));
      }, code);
      await wait(150);
    };
    const screen = () => tab.evaluate(() => window.app.screens.current?.name ?? null);

    const size = await tab.evaluate(() => {
      const canvas = document.querySelector('canvas');
      return [canvas.width, canvas.height];
    });
    assert.deepEqual(size, [viewport.width * viewport.deviceScaleFactor, viewport.height * viewport.deviceScaleFactor]);

    for (const [key, menu] of [['Enter', 'station'], ['KeyT', 'targets'], ['Escape', 'pause']]) {
      await press(key);
      assert.equal(await screen(), menu);
      await press('ArrowRight');
      await press('ArrowRight');
      await press('Escape');
      assert.equal(await screen(), null);
    }

    await tab.evaluate(startPilot);
    await tab.waitForFunction(() => window.app.game.score >= 200 || window.app.game.over, { timeout: 90000 });
    await tab.evaluate(() => clearInterval(window.pilot));
    assert.ok(await tab.evaluate(() => !window.app.game.over), 'the first delivery arrives');

    await tab.evaluate(() => window.app.game.giveUp());
    await wait(3000);
    assert.equal(await screen(), 'end');
    for (const key of ['Space', 'Enter', 'Escape', 'Tab']) await press(key);
    assert.equal(await screen(), 'end', 'no key starts a new run');
    await tab.evaluate(() => document.querySelector('.dialog.end button').click());
    await wait(300);
    assert.ok(await tab.evaluate(() => !window.app.game.over && window.app.game.score === 0));
    assert.deepEqual(errors, []);
    console.log(`${name}: ok`);
    await tab.close();
  }
} finally {
  await browser.close();
}
