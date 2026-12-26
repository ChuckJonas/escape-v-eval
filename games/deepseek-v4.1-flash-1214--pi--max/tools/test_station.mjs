import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack)); page.on('console', m=>{ if(m.type()==='error' && !m.text().includes('favicon')) logs.push(m.text()); });
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300);
await page.click('[data-act="new-run"]'); await page.waitForTimeout(500);
await page.evaluate(()=>{ EscapeV.game.money = 4000; EscapeV.game.ship.fuel = 40; EscapeV.game.ship.hull = 55; });
await page.keyboard.press('Enter'); await page.waitForTimeout(300);
// services buy
await page.click('[data-act="buy-fuel"][data-amount="full"]'); await page.waitForTimeout(150);
await page.click('[data-act="repair-hull"][data-amount="full"]'); await page.waitForTimeout(150);
let st = await page.evaluate(()=>{const g=EscapeV.game; return {money:g.money,fuel:g.ship.fuel,hull:g.ship.hull};});
console.log('after services', st);
await page.click('[data-act="station-tab"][data-tab="refit"]'); await page.waitForTimeout(200);
for (const id of ['engine','tank','hull','thermal','rad','warp','lander','scanner']) {
  const sel = `[data-act="buy-upgrade"][data-id="${id}"]`;
  if (await page.$(sel)) { await page.click(sel); await page.waitForTimeout(80); }
}
st = await page.evaluate(()=>{const g=EscapeV.game,s=g.ship; return {money:g.money,score:g.score,up:s.upgrades,fuel:g.ship.fuel,hull:g.ship.hull, landBtnHidden: document.getElementById('tbtn-land').classList.contains('hidden-btn')};});
console.log('after buys', JSON.stringify(st));
await page.screenshot({path:'shots/station_refit_owned.png'});
// sell engine (last level) -> refund 117
await page.click('[data-act="sell-upgrade"][data-id="engine"]'); await page.waitForTimeout(120);
st = await page.evaluate(()=>{const g=EscapeV.game,s=g.ship; return {money:g.money,score:g.score,engine:s.upgrades.engine, thermal:s.upgrades.thermal, tabs:document.querySelector('.tab-btn.active')?.textContent};});
console.log('after sell', JSON.stringify(st));
// contracts: accept first offer then view active
await page.click('[data-act="station-tab"][data-tab="contracts"]'); await page.waitForTimeout(150);
const before = await page.evaluate(()=>EscapeV.game.missions.sides.length);
await page.click('[data-act="accept-side"]'); await page.waitForTimeout(200);
st = await page.evaluate(()=>{const g=EscapeV.game; return {sides:g.missions.sides.map(m=>({title:m.title,kind:m.kind,deadline:m.deadline,target:m.target})), offers: Object.values(g.sys.stationOffers)[0]?.length, money:g.money, tab:document.querySelector('.tab-btn.active')?.textContent, acceptButtons:[...document.querySelectorAll('[data-act="accept-side"]')].map(b=>b.disabled)};});
console.log('contracts', before, JSON.stringify(st));
await page.screenshot({path:'shots/station_contracts_active.png'});
// close with Enter
await page.keyboard.press('Enter'); await page.waitForTimeout(300);
console.log('closed', await page.evaluate(()=>({overlay:EscapeV.game.overlay, sides:EscapeV.game.missions.sides.length, tab:document.querySelector('.tab-btn.active')?.textContent||null})));
console.log(logs.join('\n'));
await browser.close();
