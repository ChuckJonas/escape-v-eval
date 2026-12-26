// Drives the game in headless Chrome: node tests/browser.js <scenario> [mobile]
// Requires puppeteer-core (installed outside the project) and google-chrome.
const path = require('path');
const puppeteer = require(process.env.PUPPETEER || '/tmp/esctools/node_modules/puppeteer-core');
const URL = process.env.URL || 'http://localhost:8765/index.html';
const OUT = process.env.OUT || '/tmp/shots';
const scenario = process.argv[2] || 'smoke';
const mobile = process.argv[3] === 'mobile';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: '/usr/local/bin/google-chrome',
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--use-gl=swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage();
  if (mobile) {
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    await page.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
  } else {
    await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  }
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(URL, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 800));
  const shot = async (name) => { await page.screenshot({ path: path.join(OUT, `${scenario}${mobile ? '-m' : ''}-${name}.png`) }); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const key = async (k, ms) => { await page.keyboard.down(k); await wait(ms || 50); await page.keyboard.up(k); };
  const evalg = (fn, ...a) => page.evaluate(fn, ...a);
  const ctx = { page, shot, wait, key, evalg, mobile, errors };
  try {
    const mod = require(path.join(__dirname, 'scenarios', scenario + '.js'));
    await mod(ctx);
  } catch (e) {
    console.log('SCENARIO ERROR', e);
  }
  console.log('console errors:', errors.length ? '\n' + errors.slice(0, 30).join('\n') : 'none');
  await browser.close();
})();
