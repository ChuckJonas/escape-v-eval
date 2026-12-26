// Crash into the home planet at speed, check the end screen, start a new run from its button.
const bot = require('./botlib');
module.exports = async ({ page, shot, wait, evalg, mobile }) => {
  const tap = async (sel) => { if (mobile) await page.tap(sel); else await page.click(sel); };
  await tap('#launch');
  await wait(600);
  await evalg(() => { const g = EV.app.game; g.earn(500, 'test'); });
  const planet = await evalg(() => EV.app.game.sys.home.planet);
  await bot.teleport(page, planet, 1.2, 120, -30, 0);
  await wait(1500);
  await shot('falling');
  console.log(JSON.stringify(await evalg(() => ({ alert: document.getElementById('alert').textContent, cls: document.getElementById('alert').className }))));
  await wait(2500);
  await shot('crash');
  await wait(2500);
  await shot('end');
  const end = await evalg(() => ({ state: EV.app.game.state, text: document.getElementById('overlay').innerText.replace(/\s+/g, ' ').slice(0, 400), best: localStorage.getItem('escapev.best') }));
  console.log('end:', JSON.stringify(end));
  // keys must not start a new run
  for (const k of ['Enter', 'Space', 'KeyR', 'Escape', 'KeyN']) await page.keyboard.press(k);
  await wait(300);
  console.log('after keys state:', await evalg(() => EV.app.game.state));
  const btn = await evalg(() => { const b = [...document.querySelectorAll('#overlay .row, #overlay button')].find((x) => /new run/i.test(x.textContent)); return b ? (b.id || b.className) : null; });
  console.log('button:', btn);
  await evalg(() => { const b = [...document.querySelectorAll('#overlay .row, #overlay button')].find((x) => /new run/i.test(x.textContent)); b.click(); });
  await wait(800);
  await shot('newrun');
  console.log('new run:', JSON.stringify(await evalg(() => ({ state: EV.app.game.state, money: EV.app.game.money, score: EV.app.game.earned, best: document.getElementById('m-best').textContent, landed: !!EV.app.game.ship.landed }))));
};
