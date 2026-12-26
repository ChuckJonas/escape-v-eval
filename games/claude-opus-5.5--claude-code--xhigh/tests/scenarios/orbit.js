const bot = require('./botlib');
module.exports = async ({ page, shot, wait, evalg, mobile }) => {
  if (mobile) await page.tap('#launch'); else await page.click('#launch');
  await wait(800);
  await bot.install(page);
  const planet = await evalg(() => EV.app.game.sys.home.planet);
  await evalg((p) => { window.__botMode = { name: 'orbit', arg: p }; }, planet);
  for (let i = 0; i < 12; i++) {
    await wait(1500);
    if (i === 2 || i === 5 || i === 9) await shot('fly' + i);
  }
  await evalg(() => { window.__botMode = null; for (const k in EV.app.input.hold) EV.app.input.hold[k] = false; });
  await wait(1500);
  await shot('orbit');
  const info = await evalg(() => {
    const g = EV.app.game;
    return { log: window.__botLog, money: g.money, earned: g.earned, missions: g.missions.active.map((m) => m.title), target: g.target, fuel: g.ship.fuel.toFixed(2), dead: g.ship.dead, orb: document.getElementById('f-orb').textContent };
  });
  console.log(JSON.stringify(info));
  // zoom out with '-' and look at the map
  await page.keyboard.down('Minus'); await wait(1200); await page.keyboard.up('Minus');
  await shot('zoomout');
  await page.keyboard.down('KeyV'); await wait(900); await shot('sysview'); await page.keyboard.up('KeyV');
  await page.keyboard.press('KeyT'); await wait(400); await shot('map');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await wait(200); await shot('map2');
  await page.keyboard.press('Escape'); await wait(300);
  await page.keyboard.press('Escape'); await wait(300); await shot('pause');
  await page.keyboard.press('Escape'); await wait(300);
};
