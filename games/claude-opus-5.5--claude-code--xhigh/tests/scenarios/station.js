// Station menus at the home port: services, shipyard (buy + sell), contracts (accept).
module.exports = async ({ page, shot, wait, evalg, mobile }) => {
  const tap = async (sel) => { if (mobile) await page.tap(sel); else await page.click(sel); };
  await tap('#launch');
  await wait(600);
  await evalg(() => { EV.app.game.money = 2000; });
  if (mobile) await tap('[data-press="dock"]'); else await page.keyboard.press('Enter');
  await wait(500);
  await shot('services');
  // burn a little fuel first so refuel does something
  await evalg(() => { EV.app.game.ship.fuel = 1.0; EV.app.game.ship.hull = 70; });
  // re-render services tab
  if (!mobile) { await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft'); }
  await wait(200);
  await shot('services2');
  const rows = await evalg(() => [...document.querySelectorAll('#overlay .row')].map((r) => r.textContent.trim().slice(0, 80)));
  console.log('services rows:', JSON.stringify(rows));
  // click first actionable row (fuel fill)
  await evalg(() => { const r = [...document.querySelectorAll('#overlay .row')].find((x) => /fill|Fill/.test(x.textContent)); if (r) r.click(); });
  await wait(200);
  await evalg(() => { const r = [...document.querySelectorAll('#overlay .row')].find((x) => /epair/.test(x.textContent)); if (r) r.click(); });
  await wait(200);
  console.log('after service:', JSON.stringify(await evalg(() => ({ fuel: EV.app.game.ship.fuel.toFixed(2), hull: EV.app.game.ship.hull, money: EV.app.game.money }))));
  // shipyard
  await evalg(() => document.querySelector('#overlay [data-tab="1"]').click());
  await wait(300);
  await shot('shipyard');
  const yard = await evalg(() => [...document.querySelectorAll('#overlay .row')].map((r) => r.textContent.trim().replace(/\s+/g, ' ').slice(0, 110)));
  console.log('yard rows:', JSON.stringify(yard, null, 1));
  await evalg(() => { const r = [...document.querySelectorAll('#overlay .row')].find((x) => /Landing struts|struts/i.test(x.textContent)); if (r) r.click(); });
  await wait(300);
  await shot('shipyard-bought');
  console.log('after buy:', JSON.stringify(await evalg(() => ({ installed: EV.app.game.ship.installed, money: EV.app.game.money, stats: EV.app.game.ship.stats.safeSpeed }))));
  // contracts
  await evalg(() => document.querySelector('#overlay [data-tab="2"]').click());
  await wait(300);
  await shot('contracts');
  const con = await evalg(() => [...document.querySelectorAll('#overlay .row')].map((r) => r.textContent.trim().replace(/\s+/g, ' ').slice(0, 120)));
  console.log('contract rows:', JSON.stringify(con, null, 1));
  await evalg(() => { const r = [...document.querySelectorAll('#overlay .row:not(.info):not(.header)')][0]; if (r) r.click(); });
  await wait(300);
  await shot('contracts-accepted');
  console.log('active:', JSON.stringify(await evalg(() => EV.app.game.missions.active.map((m) => m.title))));
  if (mobile) await tap('#overlay .close, #overlay [data-act="close"]').catch(() => {}); else await page.keyboard.press('Escape');
  await wait(400);
  await shot('after');
  console.log('overlay open:', await evalg(() => !document.getElementById('overlay').classList.contains('hidden') && document.getElementById('overlay').style.display !== 'none'));
};
