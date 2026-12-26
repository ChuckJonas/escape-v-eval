import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack)); page.on('console', m=>{ if(m.type()==='error' && !m.text().includes('favicon')) logs.push(m.text()); });
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300);
await page.click('[data-act="new-run"]'); await page.waitForTimeout(600);
const snap = (label) => page.evaluate((label)=>{const g=EscapeV.game,s=g.ship; return {label, tick:g.tick, landed:s.landedBodyId, throttle:+s.throttle.toFixed(2), fuel:+s.fuel.toFixed(1), angVel:+s.angVel.toFixed(3), heading:+s.heading.toFixed(3), stab:s.stab, warp:g.warpActive, rcs:s.rcsActive, rcsDir:s.rcsDir, dom:s.dominantId, target:g.target, camMode:g.cam.mode, zoom:+g.cam.zoom.toFixed(2), bias:+g.cam.userBias.toFixed(2), overlay:g.overlay}; }, label);
// launch
await page.keyboard.down('Space'); await page.waitForTimeout(1500); await page.keyboard.up('Space'); await page.waitForTimeout(600);
console.log(await snap('after launch'));
// turning right (clockwise, heading decreases) and stabilizer
const a = await snap('start turn');
await page.keyboard.down('ArrowRight'); await page.waitForTimeout(350); await page.keyboard.up('ArrowRight');
const b = await snap('released right'); await page.waitForTimeout(900); const c = await snap('stabilized');
console.log('right turn', {dHeading:+(b.heading-a.heading).toFixed(3), afterReleaseAngVel:b.angVel, afterStabAngVel:c.angVel, headingAfter:c.heading});
// stabilizer off keeps turning
await page.keyboard.press('s'); const s1=await snap('stab off');
await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(300); await page.keyboard.up('ArrowLeft');
const s2=await snap('stab off released'); await page.waitForTimeout(500); const s3=await snap('stab off +0.5s');
console.log('stab off', {stab:s1.stab, dHeadingLeft:+(s2.heading-s1.heading).toFixed(3), angVelReleased:s2.angVel, angVelAfter:s3.angVel});
await page.keyboard.press('s'); await page.waitForTimeout(900); const s4=await snap('stab on stop'); console.log('stab back on', {angVel:s4.angVel, stab:s4.stab});
// prograde
await page.keyboard.down('ArrowUp'); await page.waitForTimeout(400); await page.keyboard.up('ArrowUp');
await page.keyboard.down('Space'); await page.waitForTimeout(900); await page.keyboard.up('Space');
await page.keyboard.down('ArrowUp'); await page.waitForTimeout(1600);
const pg = await page.evaluate(()=>{const g=EscapeV.game,s=g.ship,sys=g.sys,dom=sys.byId[s.dominantId],ds=EscapeV.sim.bodyStatesAt(sys,g.tick/60)[dom.idx]; const rvx=s.vx-ds.vx,rvy=s.vy-ds.vy; const ang=Math.atan2(rvy,rvx); let d=(s.heading-ang+Math.PI*3)%(Math.PI*2)-Math.PI; return {heading:s.heading, relAngle:ang, diffDeg:d*180/Math.PI, rcs:s.rcsActive, angVel:s.angVel, progradeKey:true};});
console.log('prograde hold', pg);
await page.keyboard.up('ArrowUp'); await page.waitForTimeout(900);
const pg2 = await snap('after prograde release');
// retrograde
await page.keyboard.down('ArrowDown'); await page.waitForTimeout(1900);
const rg = await page.evaluate(()=>{const g=EscapeV.game,s=g.ship,sys=g.sys,dom=sys.byId[s.dominantId],ds=EscapeV.sim.bodyStatesAt(sys,g.tick/60)[dom.idx]; const rvx=s.vx-ds.vx,rvy=s.vy-ds.vy; const ang=Math.atan2(rvy,rvx)+Math.PI; let d=(s.heading-ang+Math.PI*3)%(Math.PI*2)-Math.PI; return {diffDeg:d*180/Math.PI, angVel:s.angVel, throttle:s.throttle};});
console.log('retrograde hold', rg);
await page.keyboard.up('ArrowDown'); await page.waitForTimeout(500);
// Time warp rate check
const tw = await page.evaluate(()=>new Promise(res=>{const g=EscapeV.game; const t0=g.tick, r0=performance.now(); setTimeout(()=>{ const dt=performance.now()-r0; const d1=g.tick-t0; const t1=g.tick, r1=performance.now(); const down=new KeyboardEvent('keydown',{code:'KeyW',bubbles:true}); window.dispatchEvent(down); setTimeout(()=>{ const dt2=performance.now()-r1; const d2=g.tick-t1; window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyW',bubbles:true})); res({normalRate:(d1/dt*1000).toFixed(2), warpRate:(d2/dt2*1000).toFixed(2), warpActive:g.warpActive}); }, 1000); }, 1000); }));
console.log('time warp', tw);
// zoom keys
const z0 = await snap('zoom before');
await page.keyboard.down('Minus'); await page.waitForTimeout(500); await page.keyboard.up('Minus'); await page.waitForTimeout(300); const z1 = await snap('zoom out');
await page.keyboard.down('Equal'); await page.waitForTimeout(900); await page.keyboard.up('Equal'); await page.waitForTimeout(300); const z2 = await snap('zoom in');
console.log('zoom', {z0:{zoom:z0.zoom,bias:z0.bias}, zOut:{zoom:z1.zoom,bias:z1.bias}, zIn:{zoom:z2.zoom,bias:z2.bias}});
// V hold
await page.keyboard.down('KeyV'); await page.waitForTimeout(900); const v1 = await snap('V held'); await page.screenshot({path:'shots/play_desktop_systemview.png'}); await page.keyboard.up('KeyV'); await page.waitForTimeout(800); const v2 = await snap('V released');
console.log('system view', {held:{mode:v1.camMode,zoom:v1.zoom}, released:{mode:v2.camMode,zoom:v2.zoom}});
const shipVisible = await page.evaluate(()=>{const g=EscapeV.game,s=g.ship,c=g.cam; const sx=innerWidth/2+(s.x-c.x)*c.zoom, sy=innerHeight/2-(s.y-c.y)*c.zoom; return {sx:Math.round(sx),sy:Math.round(sy),inView:sx>0&&sx<innerWidth&&sy>0&&sy<innerHeight, insetAlpha:null};});
console.log('ship visible', shipVisible);
console.log(logs.join('\n'));
await browser.close();
