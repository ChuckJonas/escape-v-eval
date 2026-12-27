/**
 * The baseline, checked in a real browser.
 *
 * The headless tests fly the simulation and the rules but cannot see the page.
 * This script opens the built `index.html` in Chrome at the two screen sizes
 * the game is designed for, and drives it the way a player does: with the
 * keyboard and the mouse wheel on the desktop, with the touch buttons and a
 * pinch on the phone.  It checks the key bindings, the flight control, the
 * menus, the view, and that every readout the pilot must always see is on the
 * screen and fits its box, also with the longest names the generator makes.
 *
 *   node tests/browser.mjs [desk|phone|wide ...] [--shots <dir>]
 *
 * Without a layout it runs `desk` (1920 × 1080, keyboard) and `phone`
 * (390 × 844 at 3 device pixels per pixel, touch); `wide` is the phone held
 * sideways.  Build first: it tests the file a player gets.
 *
 * Needs Playwright (`npm install`) and Chrome or Chromium on the PATH, or
 * `CHROME=/path/to/chrome`.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GAME = `${pathToFileURL(join(ROOT, 'index.html')).href}?seed=7`;
const SAVE_KEY = 'escape-v.save.v1';

const LAYOUTS = {
  desk: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true },
  wide: { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true },
};

/** The readouts the pilot can always see, by element id. */
const ALWAYS_VISIBLE = [
  'f-ref', 'f-speed', 'f-alt', 'f-near', 'f-orbit', 'f-esc',
  'obj-title', 'tgt-name', 'tgt-info',
  'm-fuel', 'm-hull', 'm-engine', 's-stab', 's-warp', 's-zoom',
  'w-money', 'w-score',
];

/**
 * The longest text each readout can be given: names from the generator at
 * their longest, numbers at their widest.  `compact`: the wording of the
 * small-screen layouts.
 */
function longestTexts(compact) {
  return {
    'f-ref': ['Thalandine system', 'Talandune A'],
    'f-speed': ['1234 m/s', '99.9 m/s'],
    'f-alt': ['99.9 km ↓99.9', '9.99 km ↑99.9', '123 km ↓1234'],
    'f-near': compact ? ['Quinandade 9.9 km', 'Quinandade 123 km', 'Quinandade 999 m', 'Talandune A'] : ['Talandune A 99.9 km', 'Quinandade 9.99 km'],
    'f-orbit': compact
      ? ['ESC, LOW 9.99 km', '12.3×45.6 km AIR', 'ARC, TOP 99.9 km', 'GROUND IN 9.9 s', '99.9 × 99.9 km', '123 × 456 km']
      : ['ESCAPE, LOW 9.99 km', '12.3 × 45.6 km AIR', 'ARC, TOP 99.9 km', 'GROUND IN 9.9 s', '99.9 × 99.9 km'],
    'f-esc': ['1234%'],
    'f-land': ['↓9.9 ←9.9 123° ROUGH', '↓123 →123 180° CRASH', '↓12 ←9.9 180° CRASH'],
    'f-hazard': ['123% SHADE', '99.9 m/s REL', '+12.3 FUEL/s', 'IN ATMOSPHERE'],
    'w-money': ['-1,500', '123,456'],
    'w-score': ['1,234,567'],
    'tgt-name': ['Outpost Quinandune', 'Quinandade'],
    'tgt-info': ['99.9 km · transfer window in 12:34', '99.9 km · TRANSFER WINDOW OPEN', '9.99 km · launch window in 12 s', '99.9 km · closing 123 m/s'],
    'obj-title': ['Chart the Line: 12 jumps out', 'Stranded crew on Quinandade', 'Recover a probe from Quinandade'],
    'obj-text': [
      'Land within 40 m of the wreck of ESCAPE-III on Quinandade.',
      'Deliver to Outpost Quinandune on Quinandade, Thalandine system.',
      'Jump to another system: cross the fold limit at escape speed.',
    ],
  };
}

// ---------------------------------------------------------------------------
// Finding the tools

async function loadPlaywright() {
  const globalModules = join(dirname(process.execPath), '..', 'lib', 'node_modules');
  const places = [
    process.env.PLAYWRIGHT,
    'playwright-core',
    'playwright',
    join(globalModules, 'playwright-core', 'index.mjs'),
    join(globalModules, 'playwright', 'index.mjs'),
  ];
  for (const place of places) {
    if (!place) continue;
    try {
      return await import(existsSync(place) ? pathToFileURL(place).href : place);
    } catch {
      // Not there: try the next place.
    }
  }
  throw new Error('Playwright was not found. Run "npm install", or set PLAYWRIGHT to the path of its index.mjs.');
}

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  for (const name of ['google-chrome', 'chromium', 'chromium-browser']) {
    try {
      return execFileSync('which', [name], { encoding: 'utf8' }).trim();
    } catch {
      // Not installed under this name.
    }
  }
  return undefined; // Playwright's own browser, if it has one.
}

// ---------------------------------------------------------------------------
// One browser session with the game in it

class Session {
  constructor(name, page, shots) {
    this.name = name;
    this.page = page;
    this.touch = name !== 'desk';
    this.shots = shots;
    this.failed = 0;
    this.errors = [];
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') this.errors.push(`${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => this.errors.push(`page error: ${e.message}`));
  }

  section(title) {
    console.log(`\n${this.name}: ${title}`);
  }

  ok(pass, what, detail = '') {
    if (!pass) this.failed++;
    console.log(`  ${pass ? 'ok  ' : 'FAIL'} ${what}${detail ? `  (${detail})` : ''}`);
  }

  wait(ms) {
    return this.page.waitForTimeout(ms);
  }

  async shot(name) {
    if (this.shots) await this.page.screenshot({ path: join(this.shots, `${this.name}-${name}.png`) });
  }

  /** What the game is doing, read from the debugging handle. */
  state() {
    return this.page.evaluate(() => {
      const game = window.escapeV;
      const run = game.run;
      const ship = run.ship;
      const tele = run.world.tele;
      const overlay = document.querySelector('#overlay');
      return {
        landed: ship.landed,
        power: ship.power,
        spin: ship.spin,
        angle: ship.angle,
        rcs: ship.rcs,
        fuel: ship.fuel,
        hull: ship.hull,
        travel: tele.travelAngle,
        altitude: tele.altitude,
        warp: run.world.warp,
        clock: run.clock,
        zoom: game.renderer.view.zoom,
        stabilizer: game.controls.stabilizer,
        target: run.targetName,
        missions: run.missions.length,
        sound: game.save.sound,
        menuOpen: overlay ? !overlay.hidden : false,
        menuText: overlay?.textContent ?? '',
      };
    });
  }

  text(selector) {
    return this.page.evaluate((sel) => document.querySelector(sel)?.textContent ?? '', selector);
  }

  /** Press and hold, or release, a flight control: a key, or its touch button. */
  async hold(action, key, down) {
    if (!this.touch) {
      if (down) await this.page.keyboard.down(key);
      else await this.page.keyboard.up(key);
      return;
    }
    await this.page.evaluate(
      ([name, press]) => {
        const button = document.querySelector(`[data-hold="${name}"]`);
        button.dispatchEvent(new PointerEvent(press ? 'pointerdown' : 'pointerup', { pointerId: 20 + name.length, bubbles: true }));
      },
      [action, down],
    );
  }

  /** A single press: a key, or a tap on its touch button. */
  async tap(action, key) {
    if (this.touch) await this.page.tap(`[data-tap="${action}"]`);
    else await this.page.keyboard.press(key);
  }

  /** Click or tap a button of a menu. */
  async press(selector) {
    if (this.touch) await this.page.tap(selector);
    else await this.page.click(selector);
  }

  /** Two fingers on the view, moving from `from` to `to` pixels either side of its middle. */
  async pinch(from, to) {
    await this.page.evaluate(
      async ([a, b]) => {
        const view = document.getElementById('view');
        const cx = innerWidth / 2;
        const cy = innerHeight / 2;
        const fire = (type, id, x) => view.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: cy, bubbles: true, isPrimary: id === 31 }));
        fire('pointerdown', 31, cx - a);
        fire('pointerdown', 32, cx + a);
        for (let k = 1; k <= 12; k++) {
          const d = a + ((b - a) * k) / 12;
          fire('pointermove', 31, cx - d);
          fire('pointermove', 32, cx + d);
          await new Promise((done) => setTimeout(done, 30));
        }
        fire('pointerup', 31, cx - b);
        fire('pointerup', 32, cx + b);
      },
      [from, to],
    );
  }

  /** Which of the given readouts are missing, off the screen or cut short. */
  readoutProblems(ids) {
    return this.page.evaluate((list) => {
      const problems = [];
      for (const id of list) {
        const node = document.getElementById(id);
        if (!node) {
          problems.push(`${id} is missing`);
          continue;
        }
        const box = node.getBoundingClientRect();
        const onScreen = box.width > 0 && box.height > 0 && box.left >= -1 && box.top >= -1 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1;
        if (!onScreen || getComputedStyle(node).visibility === 'hidden') problems.push(`${id} is not on the screen`);
        else if (node.scrollWidth > node.clientWidth + 1) problems.push(`${id} is cut: "${node.textContent}"`);
      }
      return problems;
    }, ids);
  }
}

// ---------------------------------------------------------------------------
// The checks

async function checkStart(s) {
  s.section('start');
  await s.shot('title');
  s.ok(await s.page.locator('button.start').isVisible(), 'the title screen has a start button');
  await s.press('button.start');
  await s.wait(600);
  const start = await s.state();
  s.ok(start.landed >= 0, 'the run starts on the ground');
  s.ok(start.missions >= 1 && start.target !== '', 'with an objective and a target', start.target);
  s.ok(start.stabilizer === true, 'and the stabilizer on');
  const problems = await s.readoutProblems(ALWAYS_VISIBLE);
  s.ok(problems.length === 0, 'speed, altitude, nearest body, fuel, hull, engine, stabilizer, warp, zoom, money and score are on the screen', problems.join('; '));
  await s.wait(1500);
  const later = await s.state();
  s.ok(later.landed >= 0 && later.hull === start.hull && later.fuel === start.fuel, 'waiting there costs nothing');
  await s.shot('start');
}

async function checkMenus(s) {
  s.section('menus');
  const close = () => (s.touch ? s.page.evaluate(() => window.escapeV.resume()) : s.page.keyboard.press('Escape'));

  if (s.touch) await s.page.tap('.context button:not([hidden])');
  else await s.page.keyboard.press('Enter');
  await s.wait(400);
  let now = await s.state();
  s.ok(now.menuOpen && /meridian/i.test(now.menuText), 'Enter / PORT opens the station when landed');
  await s.shot('station');
  // Take a contract, so that there is a second mission target to step to.
  await s.page.evaluate(() => {
    const run = window.escapeV.run;
    const offer = run.offers()[0];
    if (offer) run.accept(offer.id);
  });
  await close();
  await s.wait(300);
  s.ok(!(await s.state()).menuOpen, 'and it closes again');

  await s.tap('map', 't');
  await s.wait(400);
  now = await s.state();
  s.ok(now.menuOpen && /Pip Depot/.test(now.menuText) && /Sable Yard/.test(now.menuText) && /fuel/.test(now.menuText), 'T / MAP opens the targets menu: the places and what they offer');
  s.ok(/\d+(\.\d+)? (m|km)/.test(now.menuText), 'with their distances');
  s.ok((await s.page.locator('#overlay canvas').count()) > 0, 'and a map');
  await s.shot('map');
  if (s.touch) await close();
  else await s.page.keyboard.press('t');
  await s.wait(300);
  s.ok(!(await s.state()).menuOpen, 'and it closes again');

  await s.tap('pause', 'Escape');
  await s.wait(400);
  now = await s.state();
  s.ok(/PAUSED/.test(now.menuText) && /Sound/.test(now.menuText), 'Esc / MENU opens the pause menu with the settings');
  s.ok(/stabilizer/i.test(now.menuText) && /time passes faster/i.test(now.menuText) && /main engine/i.test(now.menuText), 'and the controls help');
  await s.wait(500);
  s.ok((await s.state()).clock === now.clock, 'the game stands still while it is open');
  await s.press('[data-key="set-sound"]');
  await s.wait(150);
  s.ok((await s.state()).sound !== now.sound, 'the pause menu turns the sound on and off');
  await s.press('[data-key="set-sound"]');
  await s.shot('pause');
  if (s.touch) await s.press('[data-key="resume"]');
  else await s.page.keyboard.press('Escape');
  await s.wait(300);
  s.ok(!(await s.state()).menuOpen, 'and it closes again');
}

async function checkTargets(s) {
  s.section('target');
  const names = [(await s.state()).target];
  for (let k = 0; k < 2; k++) {
    await s.tap('nextTarget', 'Tab');
    await s.wait(200);
    names.push((await s.state()).target);
  }
  s.ok(names[0] !== names[1] && names[2] === names[0], 'Tab / NEXT steps through the mission targets', names.join(' -> '));
}

async function checkFlight(s) {
  s.section('flight control');
  const turned = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  await s.tap('stabilizer', 's');
  await s.wait(150);
  s.ok((await s.state()).stabilizer === false && (await s.text('#s-stab .v')) === 'OFF', 'S / STAB switches the stabilizer off, and the display says so');
  await s.tap('stabilizer', 's');
  await s.wait(150);
  s.ok((await s.state()).stabilizer === true, 'and on again');

  // Main engine: power builds up; the engine alone lifts the ship off.
  const power = [];
  await s.hold('engine', 'Space', true);
  for (const ms of [120, 250, 700]) {
    await s.wait(ms);
    power.push((await s.state()).power);
  }
  s.ok(power[0] > 0 && power[0] < power[1] && power[1] < power[2] && power[2] === 1, 'engine power builds up while Space / ENGINE is held', power.map((p) => p.toFixed(2)).join(' '));
  await s.wait(1500);
  await s.shot('liftoff');
  await s.hold('engine', 'Space', false);
  await s.wait(100);
  let now = await s.state();
  s.ok(now.power === 0, 'and stops on release');
  s.ok(now.landed < 0 && now.altitude > 5, 'the engine alone lifts the ship off', `${now.altitude.toFixed(0)} m up`);
  const problems = await s.readoutProblems(ALWAYS_VISIBLE);
  s.ok(problems.length === 0, 'the display is complete in flight', problems.join('; '));

  // Turning and the stabilizer.
  const before = now.angle;
  await s.hold('left', 'ArrowLeft', true);
  await s.wait(350);
  now = await s.state();
  s.ok(now.spin > 0.5 && now.rcs > 0, 'left turns counter-clockwise, thrusters firing', `spin ${now.spin.toFixed(2)}`);
  await s.hold('left', 'ArrowLeft', false);
  await s.wait(900);
  now = await s.state();
  s.ok(Math.abs(now.spin) < 0.02 && now.angle > before + 0.3, 'after release the stabilizer stops the turn where it is', `turned ${(now.angle - before).toFixed(2)} rad`);
  await s.hold('right', 'ArrowRight', true);
  await s.wait(300);
  s.ok((await s.state()).spin < -0.5, 'right turns clockwise');
  await s.hold('right', 'ArrowRight', false);
  await s.wait(700);
  await s.tap('stabilizer', 's');
  await s.hold('left', 'ArrowLeft', true);
  await s.wait(250);
  await s.hold('left', 'ArrowLeft', false);
  await s.wait(700);
  now = await s.state();
  s.ok(Math.abs(now.spin) > 0.5, 'with the stabilizer off the ship keeps turning', `spin ${now.spin.toFixed(2)}`);
  await s.tap('stabilizer', 's');
  await s.wait(700);

  // Prograde and retrograde.
  await s.hold('prograde', 'ArrowUp', true);
  await s.wait(2200);
  now = await s.state();
  s.ok(now.travel !== null && turned(now.angle, now.travel) < 0.08, 'holding ↑ / PRO points the ship along its travel');
  await s.hold('prograde', 'ArrowUp', false);
  await s.hold('retrograde', 'ArrowDown', true);
  await s.wait(2400);
  now = await s.state();
  s.ok(now.travel !== null && turned(now.angle, now.travel + Math.PI) < 0.08, 'holding ↓ / RETRO points it against its travel');
  await s.shot('retrograde');
  await s.hold('retrograde', 'ArrowDown', false);

  // Time warp.
  await s.hold('warp', 'w', true);
  await s.wait(900);
  now = await s.state();
  s.ok(now.warp > 1.5, 'holding W / WARP makes time run faster', `×${now.warp.toFixed(1)}, shown as "${await s.text('#s-warp .v')}"`);
  await s.hold('warp', 'w', false);
  await s.wait(700);
  s.ok((await s.state()).warp === 1, 'and normal speed returns on release');
}

async function checkView(s) {
  s.section('view');
  const { page } = s;
  const zoom = async () => (await s.state()).zoom;

  if (s.touch) {
    const z0 = await zoom();
    await s.pinch(40, 120);
    await s.wait(500);
    const z1 = await zoom();
    await s.pinch(120, 30);
    await s.wait(500);
    const z2 = await zoom();
    s.ok(z1 > z0 * 1.3 && z2 < z1 * 0.6, 'a pinch zooms in and out', [z0, z1, z2].map((z) => z.toFixed(2)).join(' -> '));
  } else {
    // Holding a zoom key: every sample moves on from the last, and none leaps.
    const sweep = async (key) => {
      const samples = [await zoom()];
      await page.keyboard.down(key);
      for (let k = 0; k < 8; k++) {
        await s.wait(100);
        samples.push(await zoom());
      }
      await page.keyboard.up(key);
      return samples;
    };
    const out = await sweep('-');
    s.ok(out.at(-1) < out[0] * 0.6 && out.every((z, k) => k === 0 || (z < out[k - 1] && z > out[k - 1] * 0.7)), 'holding - zooms out smoothly', out.map((z) => z.toFixed(2)).join(' '));
    const back = await sweep('=');
    // The view eases, so the first samples still carry the zoom out.
    s.ok(back.at(-1) > back[0] * 1.3 && back.every((z, k) => k < 5 || (z > back[k - 1] && z < back[k - 1] * 1.45)), 'holding = zooms in smoothly', back.map((z) => z.toFixed(2)).join(' '));
    const z0 = await zoom();
    await page.mouse.move(960, 540);
    await page.mouse.wheel(0, 600);
    await s.wait(500);
    const z1 = await zoom();
    await page.mouse.wheel(0, -900);
    await s.wait(500);
    const z2 = await zoom();
    s.ok(z1 < z0 * 0.8 && z2 > z1 * 1.3, 'the mouse wheel zooms out and in', [z0, z1, z2].map((z) => z.toFixed(2)).join(' -> '));
  }
  s.ok(/MAN/.test(await s.text('#s-zoom .v')), 'the zoom readout says the view is set by hand', await s.text('#s-zoom .v'));

  // Back to the automatic view: Z, or a double tap on the view.
  if (s.touch) {
    const { width, height } = page.viewportSize();
    await page.touchscreen.tap(width / 2, height / 2);
    await s.wait(120);
    await page.touchscreen.tap(width / 2, height / 2);
  } else await page.keyboard.press('z');
  await s.wait(1800);
  s.ok(/AUTO/.test(await s.text('#s-zoom .v')), 'Z / a double tap gives the view back to the game');

  // The whole star system while V is held.
  const before = await zoom();
  await s.hold('system', 'v', true);
  await s.wait(1600);
  const held = await page.evaluate(() => {
    const game = window.escapeV;
    const view = game.renderer.view;
    return { zoom: view.zoom, span: 2 * game.run.world.system.foldRadius * view.zoom, room: Math.min(view.safe.w, view.safe.h) };
  });
  await s.shot('system');
  s.ok(held.zoom < before && held.span <= held.room * 1.02 && /SYS/.test(await s.text('#s-zoom .v')), 'holding V / SYS shows the whole star system', `${Math.round(held.span)} px wide in ${Math.round(held.room)} px`);
  await s.hold('system', 'v', false);
  await s.wait(1600);
  s.ok(Math.abs((await zoom()) - before) < before * 0.25, 'and the view returns on release');

  const inView = await page.evaluate(() => {
    const game = window.escapeV;
    const view = game.renderer.view;
    const x = view.sx(game.run.ship.x);
    const y = view.sy(game.run.ship.y);
    return x > 0 && y > 0 && x < view.width && y < view.height;
  });
  s.ok(inView, 'the ship is in view');
}

/** Every readout holds the longest text it can be given without being cut or leaving the screen. */
async function checkReadoutsFit(s) {
  s.section('readouts with the longest texts');
  // The small-screen layouts have a narrower flight panel, and shorter wording to fit it.
  const compact = await s.page.evaluate(() => document.querySelector('.hud.narrow, .hud.short') !== null);
  const cut = await s.page.evaluate((cases) => {
    const bad = [];
    // The rows that only show at times.
    for (const id of ['row-land', 'row-hazard']) document.getElementById(id)?.removeAttribute('hidden');
    for (const [id, texts] of Object.entries(cases)) {
      const node = document.getElementById(id);
      if (!node) {
        bad.push(`${id} is missing`);
        continue;
      }
      const old = node.textContent;
      const panel = node.closest('.panel, .row') ?? node;
      for (const text of texts) {
        node.textContent = text;
        const box = node.getBoundingClientRect();
        const outer = panel.getBoundingClientRect();
        const fits = node.scrollWidth <= node.clientWidth + 1 && box.left >= -1 && box.right <= innerWidth + 1 && outer.left >= -1 && outer.right <= innerWidth + 1;
        if (!fits) bad.push(`${id}: "${text}"`);
      }
      node.textContent = old;
    }
    return bad;
  }, longestTexts(compact));
  s.ok(cut.length === 0, `no readout is cut (${compact ? 'small-screen' : 'desktop'} wording)`, cut.join('; '));
  await s.shot('readouts');
}

// ---------------------------------------------------------------------------

async function runLayout(browser, name, shots) {
  const context = await browser.newContext(LAYOUTS[name]);
  // A pilot who has finished flight school, with the talk switched off: the flight view stays free of dialogue.
  await context.addInitScript((key) => {
    try {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ best: 0, trained: true, runs: 1, dialogue: false, hints: false }));
    } catch {
      // No storage: the game runs without it.
    }
  }, SAVE_KEY);
  const session = new Session(name, await context.newPage(), shots);
  await session.page.goto(GAME);
  await session.wait(600);

  await checkStart(session);
  await checkMenus(session);
  await checkTargets(session);
  await checkFlight(session);
  await checkView(session);
  await checkReadoutsFit(session);

  session.section('console');
  session.ok(session.errors.length === 0, 'no errors or warnings', session.errors.slice(0, 3).join(' | '));
  await context.close();
  return session.failed;
}

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--shots');
  const shots = at >= 0 ? resolve(args[at + 1] ?? 'shots') : null;
  if (at >= 0) args.splice(at, 2);
  const unknown = args.filter((a) => !(a in LAYOUTS));
  if (unknown.length > 0) throw new Error(`Unknown layout "${unknown[0]}": use ${Object.keys(LAYOUTS).join(', ')}.`);
  const names = args.length > 0 ? args : ['desk', 'phone'];
  if (!existsSync(join(ROOT, 'index.html'))) throw new Error('index.html is missing: build first (npm run build).');
  if (shots) mkdirSync(shots, { recursive: true });

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  let failed = 0;
  try {
    for (const name of names) failed += await runLayout(browser, name, shots);
  } finally {
    await browser.close();
  }
  console.log(failed === 0 ? '\nall checks passed' : `\n${failed} failed`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
