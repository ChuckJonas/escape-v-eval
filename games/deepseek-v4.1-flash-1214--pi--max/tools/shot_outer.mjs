import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack));
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300); await page.click('[data-act="new-run"]'); await page.waitForTimeout(500);
// Jump until system 10
await page.evaluate(()=>{ const sim=EscapeV.sim; sim.setInput(null); for(let i=0;i<10;i++) sim.performJump(1); sim.setInput(null); });
await page.waitForTimeout(900);
// hold W for sim time to see bodies move / no warp? hold V
await page.keyboard.down('KeyV'); await page.waitForTimeout(1300);
await page.screenshot({path:'shots/outer_system.png'});
console.log(await page.evaluate(()=>{const g=EscapeV.game,sys=g.sys; return {idx:g.sysIndex,name:sys.name,star:sys.starLabel,scale:+sys.scale.toFixed(2),haz:sys.bodies.filter(b=>b.surfaceHazard).map(b=>b.name+':'+b.surfaceHazard.type+b.surfaceHazard.level), zones:sys.radZones.length, bodies:sys.bodies.length, main:g.missions.main.title, dom:g.ship.dominantId, alert:document.getElementById('impact-alert').textContent};}));
await page.keyboard.up('KeyV'); await page.waitForTimeout(500);
await page.keyboard.press('t'); await page.waitForTimeout(600);
await page.screenshot({path:'shots/outer_map.png'});
console.log(logs.join('\n'));
await browser.close();
