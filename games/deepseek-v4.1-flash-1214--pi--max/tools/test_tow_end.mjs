import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack)); page.on('console', m=>{ if(m.type()==='error' && !m.text().includes('favicon')) logs.push(m.text()); });
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300);
await page.click('[data-act="new-run"]'); await page.waitForTimeout(500);
await page.keyboard.down('Space'); await page.waitForTimeout(900); await page.keyboard.up('Space'); await page.waitForTimeout(400);
await page.evaluate(()=>{ const g=EscapeV.game; g.ship.fuel=5; g.money=200; g.score=150; g.bestAtStart=0; });
await page.keyboard.press('Escape'); await page.waitForTimeout(300);
await page.screenshot({path:'shots/pause_tow_ready.png'});
console.log('pause buttons', await page.evaluate(()=>({tow: document.querySelector('[data-act="tow"]')?.textContent.trim(), disabled: document.querySelector('[data-act="tow"]')?.disabled, overlay: EscapeV.game.overlay})));
const before = await page.evaluate(()=>{const g=EscapeV.game; return {tick:g.tick,money:g.money,fuel:g.ship.fuel,hull:g.ship.hull,landed:g.ship.landedBodyId};});
await page.click('[data-act="tow"]'); await page.waitForTimeout(500);
const after = await page.evaluate(()=>{const g=EscapeV.game,s=g.ship; return {tick:g.tick,money:g.money,fuel:+s.fuel.toFixed(1),hull:+s.hull.toFixed(1),landed:s.landedBodyId,body:s.landedBodyId?g.sys.byId[s.landedBodyId].name:null,overlay:g.overlay, tows:g.stats.towed, toast:g.toast.text};});
console.log('tow', JSON.stringify({before,after}));
await page.screenshot({path:'shots/after_tow.png'});
// pause & sound toggle
await page.keyboard.press('Escape'); await page.waitForTimeout(250);
await page.click('[data-act="toggle-sound"]'); await page.waitForTimeout(200);
console.log('sound toggle', await page.evaluate(()=>({sound:EscapeV.game.settings.sound, label: document.querySelector('[data-act="toggle-sound"]')?.textContent.trim()})));
await page.click('[data-act="toggle-story"]'); await page.waitForTimeout(200);
console.log('story toggle', await page.evaluate(()=>({story:EscapeV.game.settings.story, label: document.querySelector('[data-act="toggle-story"]')?.textContent.trim()})));
await page.click('[data-act="cycle-touch"]'); await page.waitForTimeout(200);
console.log('touch toggle', await page.evaluate(()=>({touch:EscapeV.game.settings.touch, cls:document.body.className, label: document.querySelector('[data-act="cycle-touch"]')?.textContent.trim()})));
// toggle touch back to auto so deck hidden on desktop
await page.click('[data-act="cycle-touch"]'); await page.waitForTimeout(100); await page.click('[data-act="cycle-touch"]'); await page.waitForTimeout(100);
// abandon run
await page.click('[data-act="abandon"]'); await page.waitForTimeout(500);
console.log('abandon', await page.evaluate(()=>({phase:EscapeV.game.phase, over:!!document.querySelector('.runend-overlay'), title:document.querySelector('.runend-title')?.textContent, score:document.querySelector('.score-cell b')?.textContent, best:document.querySelectorAll('.score-cell b')[1]?.textContent, newBest:!!document.querySelector('.newbest'), bodyClass:document.body.className.strip})));
await page.screenshot({path:'shots/runend.png'});
// Press Space/Enter -> should not start
await page.keyboard.press('Space'); await page.keyboard.press('Enter'); await page.waitForTimeout(300);
console.log('after keys on runend', await page.evaluate(()=>({phase:EscapeV.game.phase, over:!!document.querySelector('.runend-overlay')})));
await page.click('[data-act="new-run"]'); await page.waitForTimeout(700);
console.log('new run click', await page.evaluate(()=>({phase:EscapeV.game.phase, tick:EscapeV.game.tick, money:EscapeV.game.money, score:EscapeV.game.score, overlay:EscapeV.game.overlay, overDom:!!document.querySelector('.runend-overlay'), best:EscapeV.game.best, main:EscapeV.game.missions.main&&EscapeV.game.missions.main.title})));
console.log(logs.join('\n'));
await browser.close();
