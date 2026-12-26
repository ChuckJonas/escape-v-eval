import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const errs=[]; page.on('pageerror', e=>errs.push(e.stack));
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300); await page.click('[data-act="new-run"]'); await page.waitForTimeout(300);
const res = await page.evaluate(()=>{
 const sim=EscapeV.sim; const out=[];
 function trial(bodyName, rMult, seconds){
   EscapeV.newRun(); sim.setInput(null); const g=EscapeV.game,s=g.ship,sys=g.sys,b=sys.bodies.find(x=>x.name===bodyName);
   const st=sim.bodyStatesAt(sys,g.tick*(1/60))[b.idx]; const r=b.R*rMult; const px=st.x+r, py=st.y; const vc=Math.sqrt(b.mu/r);
   s.landedBodyId=null; s.launchGuard=null; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100; s.heat=0; s.rad=0; s.stab=true;
   s.x=px; s.y=py; s.vx=st.vx; s.vy=st.vy+vc; s.heading=0; s.dominantId=b.id; s.trail.length=0;
   let minGap=Infinity,maxGap=-Infinity; const steps=Math.min(seconds*60, 6000);
   for(let i=0;i<steps && g.phase==='playing' && !s.landedBodyId;i++){ sim.simulate(1,{}); const b2=sys.bodies.find(x=>x.name===bodyName); const st2=sim.bodyStatesAt(sys,g.tick*(1/60))[b2.idx]; const d=Math.hypot(s.x-st2.x,s.y-st2.y); const gap=d-b2.R-4.4; if(gap<minGap)minGap=gap; if(gap>maxGap)maxGap=gap; }
   const b2=sys.bodies.find(x=>x.name===bodyName); const st2=sim.bodyStatesAt(sys,g.tick*(1/60))[b2.idx]; const d=Math.hypot(s.x-st2.x,s.y-st2.y);
   return {body:bodyName, rMult, startAlt:+(r-b.R-4.4).toFixed(1), endAlt:+(d-b2.R-4.4).toFixed(1), minAlt:+minGap.toFixed(1), maxAlt:+maxGap.toFixed(1), landed:s.landedBodyId?sys.byId[s.landedBodyId].name:null, phase:g.phase, cause:g.over&&g.over.cause, seconds};
 }
 for(const [name,mult] of [['Kestrel',1.6],['Kestrel',2.0],['Kestrel',2.5],['Haven',1.7],['Haven',2.2],['Haven',3.0],['Cinder',2.2],['Thal',2.2],['Borealis',2.2],['Thal',2.8]]) out.push(trial(name,mult,60));
 return out;
});
for(const r of res) console.log(JSON.stringify(r));
console.log(errs.join('\n'));
await browser.close();
