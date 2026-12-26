import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack)); page.on('console', m=>{ if(m.type()==='error' && !m.text().includes('favicon')) logs.push(m.text()); });
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300); await page.click('[data-act="new-run"]'); await page.waitForTimeout(500);
// accept a side via debug so Tab has two missions
await page.evaluate(()=>{ const sim=EscapeV.sim,g=EscapeV.game,sys=g.sys,body=sys.byId[sys.primaryPadId]; const offers=sim.getStationOffers(body); sim.acceptSideOffer(body, offers[0].id); });
await page.waitForTimeout(250);
console.log('missions', await page.evaluate(()=>({main:EscapeV.game.missions.main.title, sides:EscapeV.game.missions.sides.map(m=>m.title), target:EscapeV.game.target})));
await page.keyboard.press('Tab'); await page.waitForTimeout(220);
console.log('tab1', await page.evaluate(()=>({target:EscapeV.game.target, tag:document.getElementById('obj-tag').textContent, title:document.getElementById('obj-title').textContent, toast:EscapeV.game.toast.text})));
await page.keyboard.press('Tab'); await page.waitForTimeout(220);
console.log('tab2', await page.evaluate(()=>({target:EscapeV.game.target, tag:document.getElementById('obj-tag').textContent, title:document.getElementById('obj-title').textContent, toast:EscapeV.game.toast.text})));
// Map pick Ione via list
await page.keyboard.press('t'); await page.waitForTimeout(400);
await page.click('.place-row[data-key="body:b5"]'); await page.waitForTimeout(350);
console.log('after map pick', await page.evaluate(()=>({overlay:EscapeV.game.overlay, target:EscapeV.game.target, tag:document.getElementById('obj-tag').textContent, title:document.getElementById('obj-title').textContent})));
// Tab from nav target -> main
await page.keyboard.press('Tab'); await page.waitForTimeout(220);
console.log('tab from nav', await page.evaluate(()=>({target:EscapeV.game.target, tag:document.getElementById('obj-tag').textContent, title:document.getElementById('obj-title').textContent})));
// Map canvas click test: open map, click on Ione map object via UI mapInfo not accessible; click near bottom-left? use canvas click at approximate position of map; check selection changed or stays. We'll click canvas center + offset probably star; map pick should set target if any. Get UI mapInfo? not exposed. skip.
// Story skip button test: ensure comms visible then click skip
await page.waitForTimeout(100);
const skipVisible = await page.locator('#comms-skip').isVisible();
if (skipVisible) { await page.click('#comms-skip'); await page.waitForTimeout(200); }
console.log('story skip', await page.evaluate(()=>({story:EscapeV.game.settings.story, commsHidden:document.getElementById('comms').classList.contains('hidden'), queue:EscapeV.game.comms.queue.length, current:!!EscapeV.game.comms.current})));
console.log(logs.join('\n'));
await browser.close();
