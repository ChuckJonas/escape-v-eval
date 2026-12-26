import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const logs=[]; page.on('pageerror', e=>logs.push('ERR '+e.stack));
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300); await page.click('[data-act="new-run"]'); await page.waitForTimeout(300);
const res = await page.evaluate(()=>{
 const sim=EscapeV.sim; const out=[];
 for (const headingOff of [0, Math.PI, Math.PI/2, 2.2]) {
  EscapeV.newRun(); sim.setInput(null);
  const g=EscapeV.game, s=g.ship, sys=g.sys, b=sys.bodies.find(x=>x.name==='Kestrel');
  s.upgrades.lander=1; s.assistOn=true; s.fuel=100; s.hull=100;
  const st=sim.bodyStatesAt(sys,g.tick*(1/60))[b.idx]; const ang=2.0, nx=Math.cos(ang), ny=Math.sin(ang), tx=-ny, ty=nx, alt=160;
  s.landedBodyId=null; s.launchGuard=null; s.stab=true; s.stabTimer=0.18; s.angVel=0; s.throttle=0; s.hull=100; s.fuel=100; s.heat=0; s.rad=0; s.assistOn=true;
  s.x=st.x+nx*(b.R+4.4+alt)+tx*3; s.y=st.y+ny*(b.R+4.4+alt)+ty*3;
  s.vx=st.vx+tx*4; s.vy=st.vy+ty*4; s.heading=ang+headingOff; s.dominantId=b.id; s.trail.length=0;
  let engaged=false, maxRcs=false, steps=0, landedAt=null, hullAtEnd=null;
  for (let i=0;i<3600 && g.phase==='playing' && !s.landedBodyId;i++) { sim.simulate(1,{}); if (s.assist&&s.assist.engaged) engaged=true; if (s.rcsActive) maxRcs=true; steps++; }
  out.push({headingOff:+headingOff.toFixed(2), engaged, rcs:maxRcs, steps, landed:s.landedBodyId, phase:g.phase, hull:+s.hull.toFixed(1), fuel:+s.fuel.toFixed(1), cause:g.over&&g.over.cause, altGap: steps<3600? 'landed' : + (Math.hypot(s.x-st.x,s.y-st.y)-(b.R+4.4)).toFixed(1)});
 }
 return out;
});
for (const r of res) console.log(JSON.stringify(r));
console.log(logs.join('\n'));
await browser.close();
