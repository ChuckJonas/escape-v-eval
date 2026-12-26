import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const errs=[]; page.on('pageerror', e=>errs.push(e.stack));
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300); await page.click('[data-act="new-run"]'); await page.waitForTimeout(300);
const res = await page.evaluate(()=>{
 const sim=EscapeV.sim; const out=[];
 // 1. generated systems orbits + SOI sanity
 for(const jumpTo of [2,5,8,12]){
   EscapeV.newRun(); sim.setInput(null);
   for(let k=0;k<jumpTo;k++) sim.performJump(1);
   sim.simulate(2,{});
   const g=EscapeV.game, sys=g.sys;
   // SOI checks
   for(const b of sys.bodies){ if(b.kind==='moon'){ const p=sys.byId[b.parentId]; const lim=b.orbit.a-p.R; if(!(b.soi<lim && b.soi> (b.R+4.4)*1.35)) out.push({issue:'moon SOI',sys:sys.index,moon:b.name,R:+b.R.toFixed(1),soi:+b.soi.toFixed(1),a:+b.orbit.a.toFixed(1),lim:+lim.toFixed(1)}); } }
   // orbit around primary planet & first moon (if any)
   const primary=sys.byId[sys.primaryPadId];
   function orbit(body, rMult, seconds){
     const s=g.ship, st=sim.bodyStatesAt(sys,g.tick/60)[body.idx]; const r=body.R*rMult; const vc=Math.sqrt(body.mu/r); const ang=0.7;
     s.landedBodyId=null; s.launchGuard=null; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100; s.heat=0; s.rad=0; s.stab=true;
     s.x=st.x+Math.cos(ang)*r; s.y=st.y+Math.sin(ang)*r; s.vx=st.vx-Math.sin(ang)*vc; s.vy=st.vy+Math.cos(ang)*vc; s.heading=0; s.dominantId=body.id; s.trail.length=0;
     let min=Infinity,max=-Infinity, switches=0, lastDom=s.dominantId;
     for(let i=0;i<seconds*60 && g.phase==='playing' && !s.landedBodyId;i++){ sim.simulate(1,{}); const st2=sim.bodyStatesAt(sys,g.tick/60)[body.idx]; const d=Math.hypot(s.x-st2.x,s.y-st2.y); const gap=d-body.R-4.4; min=Math.min(min,gap); max=Math.max(max,gap); if(s.dominantId!==lastDom){switches++; lastDom=s.dominantId;} }
     return {body:body.name, rMult, R:+body.R.toFixed(1), soi:+body.soi.toFixed(1), a:body.orbit?+body.orbit.a.toFixed(1):null, parentR: body.parentId?+sys.byId[body.parentId].R.toFixed(1):null, startAlt:+(r-body.R-4.4).toFixed(1), minAlt:+min.toFixed(1), maxAlt:+max.toFixed(1), endLanded:s.landedBodyId?sys.byId[s.landedBodyId].name:null, phase:g.phase, switches, seconds};
   }
   const moon=sys.bodies.find(b=>b.kind==='moon' && b.parentId===primary.id) || sys.bodies.find(b=>b.kind==='moon');
   if(primary.kind==='planet') out.push({sys:sys.index, name:sys.name, ...orbit(primary, 1.9, 90)});
   if(moon) out.push({sys:sys.index, name:sys.name, ...orbit(moon, 2.0, 90)});
 }
 // 2. predictor exact across SOI boundary (Kestrel outward)
 {
   EscapeV.newRun(); sim.setInput(null); const g=EscapeV.game,s=g.ship,sys=g.sys,k=sys.byId['b3'];
   const st=sim.bodyStatesAt(sys,g.tick/60)[k.idx]; const ang=0.4, nx=Math.cos(ang), ny=Math.sin(ang), tx=-ny, ty=nx;
   const r=k.soi*0.96; s.landedBodyId=null; s.launchGuard=null; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100; s.heat=0; s.rad=0; s.stab=true;
   s.x=st.x+nx*r; s.y=st.y+ny*r; s.vx=st.vx+tx*10+nx*4; s.vy=st.vy+ty*10+ny*4; s.heading=ang; s.dominantId=k.id; s.trail.length=0; g.tick=0;
   // set tick? bodies state at tick0=0; need re-place relative to t=0 if g.tick not 0; use current state indexes but set tick 0 may mismatch; instead use current tick with pred
   const st0=sim.bodyStatesAt(sys,g.tick*(1/60))[k.idx]; s.x=st0.x+nx*r; s.y=st0.y+ny*r; s.vx=st0.vx+tx*10+nx*4; s.vy=st0.vy+ty*10+ny*4; s.dominantId=k.id;
   const tick0=g.tick; const pred=sim.predictPath(sys,g.tick,s,20,{});
   let switches=0,last=s.dominantId; let endLive=null; let hitAt=null;
   for(let i=0;i<1200 && g.phase==='playing' && !s.landedBodyId;i++){ sim.simulate(1,{}); if(s.dominantId!==last){switches++; last=s.dominantId;} }
   const end=pred.end; const err=Math.hypot(end.x-s.x,end.y-s.y);
   out.push({case:'SOI crossing predictor', tick0, tickEnd:g.tick, switches, endErr:+err.toFixed(4), hit:pred.hit&&{body:pred.hit.bodyId,elapsed:+pred.hit.elapsed.toFixed(2)}, landed:s.landedBodyId, phase:g.phase, domNow:sys.byId[s.dominantId]?.name});
 }
 return out;
});
for(const r of res) console.log(JSON.stringify(r));
console.log(errs.join('\n'));
await browser.close();
