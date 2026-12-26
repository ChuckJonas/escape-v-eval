import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const page = await ctx.newPage(); const logs=[]; page.on('pageerror', e=>logs.push('PAGEERR '+e.stack));
const cdp = await ctx.newCDPSession(page);
async function center(sel){ const b = await page.locator(sel).boundingBox(); return {x:b.x+b.width/2, y:b.y+b.height/2}; }
async function touch(type, pts){ await cdp.send('Input.dispatchTouchEvent',{type, touchPoints: pts.map((p,i)=>({x:p.x,y:p.y,id:p.id??i+1,radiusX:8,radiusY:8,force:1}))}); }
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(500);
await page.tap('[data-act="new-run"]'); await page.waitForTimeout(900);
const eng = await center('#engine-btn');
await touch('touchStart',[eng]); await page.waitForTimeout(1300); await touch('touchEnd',[]); await page.waitForTimeout(250);
console.log('engine hold real touch', await page.evaluate(()=>{const s=EscapeV.game.ship; return {landed:s.landedBodyId, fuel:+s.fuel.toFixed(1), throttle:+s.throttle.toFixed(2), hull:s.hull};}));
// left turn real touch
const left=await center('[data-hold="left"]'); const h0=await page.evaluate(()=>EscapeV.game.ship.heading);
await touch('touchStart',[left]); await page.waitForTimeout(350); await touch('touchEnd',[]); await page.waitForTimeout(100);
const mid=await page.evaluate(()=>({h:EscapeV.game.ship.heading,w:+EscapeV.game.ship.angVel.toFixed(2)}));
await page.waitForTimeout(800); const end=await page.evaluate(()=>({h:EscapeV.game.ship.heading,w:+EscapeV.game.ship.angVel.toFixed(2)}));
console.log('turn left touch', {dH:+(mid.h-h0).toFixed(3), releaseAngVel:mid.w, stableAngVel:end.w});
// warp hold real touch rate
const warp=await center('#tbtn-warp'); const t0=await page.evaluate(()=>EscapeV.game.tick);
await touch('touchStart',[warp]); await page.waitForTimeout(1000); await touch('touchEnd',[]);
const t1=await page.evaluate(()=>EscapeV.game.tick); console.log('warp touch 1s ticks', t1-t0, 'warpMode', await page.evaluate(()=>EscapeV.game.warpActive));
// pinch two-finger real touch
const b0=await page.evaluate(()=>EscapeV.game.cam.userBias);
await touch('touchStart',[{x:150,y:400,id:1},{x:240,y:400,id:2}]);
await touch('touchMove',[{x:120,y:400,id:1},{x:270,y:400,id:2}]);
await touch('touchMove',[{x:95,y:400,id:1},{x:300,y:400,id:2}]);
await touch('touchEnd',[]); await page.waitForTimeout(300);
const b1=await page.evaluate(()=>EscapeV.game.cam.userBias); console.log('pinch real touch', {b0:+b0.toFixed(2), b1:+b1.toFixed(2)});
// tap NEXT/MAP/DOCK/MENU statuses
await page.tap('#tbtn-map'); await page.waitForTimeout(400);
console.log('map after tap', await page.evaluate(()=>({overlay:EscapeV.game.overlay, map:!!document.querySelector('#map-canvas')})));
await page.tap('[data-act="close-overlay"]'); await page.waitForTimeout(250);
await page.tap('#tbtn-menu'); await page.waitForTimeout(350);
console.log('pause after tap', await page.evaluate(()=>({overlay:EscapeV.game.overlay, title:document.querySelector('.pause-panel h2')?.textContent})));
await page.tap('[data-act="resume"]'); await page.waitForTimeout(250);
console.log(logs.join('\n'));
await browser.close();
