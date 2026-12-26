// Moon landing: skip the orbit mission, drop above the survey site, land with autopilot,
// then a manual hard landing to check verdicts and damage.
const bot = require('./botlib');
module.exports = async ({ page, shot, wait, evalg, mobile }) => {
  if (mobile) await page.tap('#launch'); else await page.click('#launch');
  await wait(600);
  await evalg(() => { const g = EV.app.game; g.missions.complete(g.missions.active.find((m) => m.main)); });
  await wait(300);
  const info0 = await evalg(() => {
    const g = EV.app.game, m = g.missions.active.find((x) => x.main);
    const t = g.missions.targetOf(m);
    return { title: m.title, target: JSON.stringify(t), site: m.site, moon: g.sys.home.moon };
  });
  console.log('main:', JSON.stringify(info0));
  const site = await evalg(() => { const g = EV.app.game, m = g.missions.active.find((x) => x.main); const t = g.missions.targetOf(m); const s = g.sys.sites[t.site]; return { body: s.body, ang: s.ang }; });
  // give the ship a flight computer
  await evalg(() => { const g = EV.app.game; g.ship.refit([...g.ship.installed, 'computer']); });
  await evalg(() => { const h = EV.app.hud; window.__msgs = []; const o = h.message.bind(h); h.message = (t, k) => { window.__msgs.push(t); o(t, k); }; });
  await bot.teleport(page, site.body, site.ang + 0.25, 80, -4, -1.5);
  await wait(1200);
  await shot('approach');
  await page.keyboard.press('KeyA');
  for (let i = 0; i < 45; i++) {
    await wait(1000);
    const s = await evalg(() => { const g = EV.app.game; return { auto: g.ship.auto, landed: !!g.ship.landed, alt: document.getElementById('f-alt').textContent, alert: document.getElementById('alert').textContent }; });
    if (i % 3 === 0) console.log(JSON.stringify(s));
    if (i === 4) await shot('descent');
    if (s.landed) break;
  }
  await wait(800);
  await shot('landed');
  const res = await evalg(() => {
    const g = EV.app.game;
    return { landed: !!g.ship.landed, hull: g.ship.hull, money: g.money, score: g.earned, main: g.missions.active.find((x) => x.main).title, msgs: window.__msgs.splice(0) };
  });
  console.log('after auto-land:', JSON.stringify(res));
  // manual hard landing on the home planet, away from the port
  const planet = await evalg(() => EV.app.game.sys.home.planet);
  await bot.teleport(page, planet, 0.4, 10, -9, 1.5);
  await wait(900);
  await shot('hard-approach');
  await wait(4000);
  await shot('hard-landed');
  const res2 = await evalg(() => { const g = EV.app.game; return { landed: !!g.ship.landed, hull: g.ship.hull, dead: g.ship.dead, msgs: window.__msgs.splice(0) }; });
  console.log('after hard landing:', JSON.stringify(res2));
};
