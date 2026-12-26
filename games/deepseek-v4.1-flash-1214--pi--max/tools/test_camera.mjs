import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const errs=[]; page.on('pageerror', e=>errs.push(e.stack));
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300); await page.click('[data-act="new-run"]'); await page.waitForTimeout(600);
await page.evaluate(()=>{ const g=EscapeV.game; g.money=5000; g.ship.upgrades.lander=1; g.ship.stab=true; });
// launch
await page.keyboard.down('Space'); await page.waitForTimeout(1400); await page.keyboard.up('Space'); await page.waitForTimeout(300);
const check = (label)=>page.evaluate((label)=>{const g=EscapeV.game,s=g.ship,c=g.cam; const sx=innerWidth/2+(s.x-c.x)*c.zoom, sy=innerHeight/2-(s.y-c.y)*c.zoom; return {label, sx:Math.round(sx), sy:Math.round(sy), inView:sx>=0&&sx<=innerWidth&&sy>=0&&sy<=innerHeight, margin:Math.min(sx,sy,innerWidth-sx,innerHeight-sy), mode:c.mode, zoom:+c.zoom.toFixed(2), bias:+c.userBias.toFixed(2), target:g.target.bodyId||g.target.kind, inset:+c.closeAlpha.toFixed(1)};}, label);
// zoom in a lot
await page.keyboard.down('Equal'); await page.waitForTimeout(2300); await page.keyboard.up('Equal'); await page.waitForTimeout(900);
console.log(await check('zoomed in max'));
// target switch to far body via Tab? cycle only main -> same; set target via evaluate setTarget to outer gate and next
await page.evaluate(()=>{ EscapeV.sim.setTarget({kind:'gate',gate:'outer'},{silent:true}); }); await page.waitForTimeout(10);
console.log(await check('target switched far +0ms'));
for (let i=0;i<6;i++){ await page.waitForTimeout(150); console.log(await check('glide '+(i+1)*150+'ms')); }
await page.waitForTimeout(1000); console.log(await check('after far glide'));
// zoom out a lot
await page.keyboard.down('Minus'); await page.waitForTimeout(3500); await page.keyboard.up('Minus'); await page.waitForTimeout(700);
console.log(await check('zoomed out max'));
// wheel in
await page.mouse.move(1000,500); await page.mouse.wheel(0,-900); await page.waitForTimeout(700);
console.log(await check('wheel in'));
// reset zoom key 0
await page.keyboard.press('0'); await page.waitForTimeout(800);
console.log(await check('reset zoom'));
// V held / released
await page.keyboard.down('KeyV'); await page.waitForTimeout(1000); console.log(await check('V held')); await page.screenshot({path:'shots/system_view2.png'}); await page.keyboard.up('KeyV'); await page.waitForTimeout(900); console.log(await check('V released'));
console.log(errs.join('\n'));
await browser.close();
