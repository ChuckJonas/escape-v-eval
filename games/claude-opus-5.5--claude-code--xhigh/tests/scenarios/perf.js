const bot = require('./botlib');
module.exports = async ({ page, shot, wait, evalg, mobile }) => {
  if (mobile) await page.tap('#launch'); else await page.click('#launch');
  await wait(500);
  await bot.install(page);
  await evalg(() => {
    const g = EV.app.game;
    const orig = g.frame.bind(g);
    window.__ft = [];
    g.frame = (dt) => { const t0 = performance.now(); orig(dt); window.__ft.push(performance.now() - t0); };
  });
  const planet = await evalg(() => EV.app.game.sys.home.planet);
  await evalg((p) => { window.__botMode = { name: 'orbit', arg: p }; }, planet);
  await wait(6000);
  const r = await evalg(() => {
    const a = window.__ft.slice().sort((x, y) => x - y);
    return { n: a.length, med: a[Math.floor(a.length / 2)].toFixed(2), p95: a[Math.floor(a.length * 0.95)].toFixed(2), max: a[a.length - 1].toFixed(2), log: window.__botLog };
  });
  console.log('frame ms (thrusting/orbit):', JSON.stringify(r));
  await shot('flight');
  // system view
  await evalg(() => { window.__ft = []; });
  await page.keyboard.down('KeyV'); await wait(2000);
  const r2 = await evalg(() => { const a = window.__ft.slice().sort((x, y) => x - y); return { n: a.length, med: a[Math.floor(a.length / 2)].toFixed(2), p95: a[Math.floor(a.length * 0.95)].toFixed(2) }; });
  console.log('frame ms (system view):', JSON.stringify(r2));
  await page.keyboard.up('KeyV');
};
