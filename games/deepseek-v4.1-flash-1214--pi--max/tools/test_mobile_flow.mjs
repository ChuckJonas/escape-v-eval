import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack)); page.on('console', m=>{ if(m.type()==='error' && !m.text().includes('favicon')) logs.push(m.text()); });
const ev = (fn,arg)=>page.evaluate(fn,arg);
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(700);
await page.tap('[data-act="new-run"]'); await page.waitForTimeout(2200);
await page.screenshot({ path: 'shots/mobile_start2.png' });
console.log('start', await ev(()=>{const g=EscapeV.game; return {landed:g.ship.landedBodyId, touchClass:document.body.className, comms:document.getElementById('comms-text').textContent, toast:g.toast.text, alt:document.getElementById('hud-alt').textContent, objProg:document.getElementById('obj-progress').textContent, objCoast:document.getElementById('obj-coast').textContent};}));
// STAB tap
await page.tap('#tbtn-stab'); await page.waitForTimeout(200);
console.log('stab tap', await ev(()=>({stab:EscapeV.game.ship.stab, label:document.querySelector('#tbtn-stab b').textContent})));
await page.tap('#tbtn-stab'); await page.waitForTimeout(150);
// engine hold via pointer event
async function hold(sel, ms, id=21){
  const loc=page.locator(sel);
  await loc.dispatchEvent('pointerdown',{pointerId:id,pointerType:'touch',isPrimary:true,bubbles:true,button:0,buttons:1});
  await page.waitForTimeout(ms);
  await loc.dispatchEvent('pointerup',{pointerId:id,pointerType:'touch',isPrimary:true,bubbles:true,button:0,buttons:0});
}
await hold('#engine-btn', 1500);
await page.waitForTimeout(300);
console.log('after thrust hold', await ev(()=>{const g=EscapeV.game,s=g.ship; return {landed:s.landedBodyId, fuel:+s.fuel.toFixed(1), throttle:+s.throttle.toFixed(2), hull:s.hull, camMode:g.cam.mode, closeInset:g.cam.closeAlpha};}));
await page.screenshot({ path: 'shots/mobile_flight.png' });
// tap prograde hold and turn via pointer
await hold('[data-hold="prograde"]', 800);
await hold('#engine-btn', 600);
await page.waitForTimeout(400);
await page.screenshot({ path: 'shots/mobile_flight2.png' });
// pinch on canvas via synthetic pointer events
const pinch = await ev(()=>{
 const cv=document.getElementById('space'); const before=EscapeV.game.cam.userBias;
 function pe(type,id,x,y){ cv.dispatchEvent(new PointerEvent(type,{pointerId:id,pointerType:'touch',clientX:x,clientY:y,bubbles:true,isPrimary:id===31,button:0,buttons:type==='pointerup'?0:1})); }
 pe('pointerdown',31,150,400); pe('pointerdown',32,240,400); pe('pointermove',31,120,400); pe('pointermove',32,270,400); pe('pointermove',31,90,400); pe('pointermove',32,300,400); pe('pointerup',31,90,400); pe('pointerup',32,300,400);
 return {before, after:EscapeV.game.cam.userBias};
});
console.log('pinch', pinch);
// SYS hold screenshot
const sysLoc=page.locator('#tbtn-sys'); await sysLoc.dispatchEvent('pointerdown',{pointerId:41,pointerType:'touch',isPrimary:true,bubbles:true,button:0,buttons:1});
await page.waitForTimeout(1100); await page.screenshot({ path: 'shots/mobile_systemview.png' });
console.log('sys held', await ev(()=>({mode:EscapeV.game.cam.mode, zoom:+EscapeV.game.cam.zoom.toFixed(2), inset:EscapeV.game.cam.closeAlpha.toFixed(2)})));
await sysLoc.dispatchEvent('pointerup',{pointerId:41,pointerType:'touch',isPrimary:true,bubbles:true,button:0,buttons:0});
await page.waitForTimeout(600);
// map open
await page.tap('#tbtn-map'); await page.waitForTimeout(600); await page.screenshot({ path: 'shots/mobile_map.png' });
console.log('map open', await ev(()=>({overlay:EscapeV.game.overlay, places:document.querySelectorAll('.place-row').length, mapH:document.getElementById('map-canvas').getBoundingClientRect().height, sideScroll:document.querySelector('.map-side').scrollHeight})));
await page.tap('[data-act="close-overlay"]'); await page.waitForTimeout(300);
// pause open
await page.tap('#tbtn-menu'); await page.waitForTimeout(400); await page.screenshot({ path: 'shots/mobile_pause.png' });
console.log('pause open', await ev(()=>({overlay:EscapeV.game.overlay, pauseH:document.querySelector('.pause-panel').getBoundingClientRect().height, menuH:document.querySelector('.pause-menu').getBoundingClientRect().height})));
await page.tap('[data-act="resume"]'); await page.waitForTimeout(300);
// dock airborne -> toast; then place landed and dock
await page.tap('#tbtn-dock'); await page.waitForTimeout(300);
console.log('dock airborne', await ev(()=>({overlay:EscapeV.game.overlay, toast:EscapeV.game.toast.text})));
await ev(()=>{ const sim=EscapeV.sim; EscapeV.newRun(); sim.setInput(null); }); await page.waitForTimeout(500);
await page.tap('#tbtn-dock'); await page.waitForTimeout(500); await page.screenshot({ path: 'shots/mobile_station.png' });
await page.tap('[data-act="station-tab"][data-tab="refit"]'); await page.waitForTimeout(300); await page.screenshot({ path: 'shots/mobile_refit.png' });
console.log('station mobile', await ev(()=>({overlay:EscapeV.game.overlay, panel:document.querySelector('.station-panel').getBoundingClientRect().toJSON(), scrollH:document.querySelector('.station-scroll').scrollHeight, clientH:document.querySelector('.station-scroll').clientHeight})));
console.log(logs.join('\n'));
await browser.close();
