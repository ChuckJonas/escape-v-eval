import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack));
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300);
async function setup(bodyName, alt, vIn, tiltDeg, vTan=1) {
  await page.evaluate(({bodyName,alt,vIn,tiltDeg,vTan})=>{
    const sim=EscapeV.sim; EscapeV.newRun(); sim.setInput(null);
    const g=EscapeV.game,s=g.ship,sys=g.sys,b=sys.bodies.find(x=>x.name===bodyName);
    const st=sim.bodyStatesAt(sys,g.tick*(1/60))[b.idx]; const ang=2.2,nx=Math.cos(ang),ny=Math.sin(ang),tx=-ny,ty=nx;
    s.landedBodyId=null; s.launchGuard=null; s.stab=true; s.stabTimer=0.18; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100; s.heat=0; s.rad=0;
    s.x=st.x+nx*(b.R+4.4+alt); s.y=st.y+ny*(b.R+4.4+alt); s.vx=st.vx-nx*vIn+tx*vTan; s.vy=st.vy-ny*vIn+ty*vTan; s.heading=ang+tiltDeg*Math.PI/180; s.dominantId=b.id; s.trail.length=0;
    g.predDirty=true; g.forcePred=true;
  },{bodyName,alt,vIn,tiltDeg,vTan});
  await page.waitForTimeout(450);
  return page.evaluate(()=>{const g=EscapeV.game,p=g.prediction; return {phase:g.phase, cam:{mode:g.cam.mode,zoom:+g.cam.zoom.toFixed(2)}, hit:p&&p.hit&&{body:p.hit.bodyId,safety:p.hit.safety,label:p.hit.label,tti:+(p.hit.t-g.tick/60).toFixed(2),vIn:+p.hit.vIn.toFixed(1)}, alert:document.getElementById('impact-alert').textContent, alertCls:document.getElementById('impact-alert').className, land:document.getElementById('sec-land').textContent, note:document.getElementById('sec-note').textContent};});
}
let info = await setup('Kestrel', 80, 10, 2, 1.5);
console.log('approach1', info); await page.screenshot({path:'shots/approach_kestrel.png'});
info = await setup('Haven', 30, 42, 85, 1);
console.log('approach2', info); await page.waitForTimeout(1); await page.screenshot({path:'shots/impact_fatal.png'});
info = await setup('Haven', 22, 6, 2, 0.5);
console.log('approach3', info); await page.screenshot({path:'shots/approach_safe.png'});
console.log(logs.join('\n'));
await browser.close();
