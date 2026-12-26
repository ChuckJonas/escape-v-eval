import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack)); page.on('console', m=>{ if(m.type()==='error' && !m.text().includes('favicon')) logs.push(m.text()); });
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300); await page.click('[data-act="new-run"]'); await page.waitForTimeout(300);
const res = await page.evaluate(()=>{
 const sim=EscapeV.sim; const out=[];
 const kindsSeen={};
 function placeOrbit(bodyId, radiusExtra=70, ang=0.3) {
   const g=EscapeV.game,s=g.ship,sys=g.sys,b=sys.byId[bodyId]; const st=sim.bodyStatesAt(sys,g.tick*(1/60))[b.idx];
   const r=b.R+radiusExtra, nx=Math.cos(ang), ny=Math.sin(ang), tx=-ny, ty=nx;
   s.landedBodyId=null; s.launchGuard=null; s.stab=true; s.stabTimer=0.18; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100; s.heat=0; s.rad=0; s.hull=100;
   s.x=st.x+nx*r; s.y=st.y+ny*r; const vc=Math.sqrt(b.mu/r)*1.0; s.vx=st.vx+tx*vc; s.vy=st.vy+ty*vc; s.heading=ang; s.dominantId=b.id; s.trail.length=0;
 }
 function safeLand(bodyId) {
   const g=EscapeV.game,s=g.ship,sys=g.sys,b=sys.byId[bodyId]; const st=sim.bodyStatesAt(sys,g.tick*(1/60))[b.idx];
   const ang=0.5, nx=Math.cos(ang), ny=Math.sin(ang), tx=-ny, ty=nx, alt=6;
   s.landedBodyId=null; s.launchGuard=null; s.stab=true; s.stabTimer=0.18; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100; s.heat=0; s.rad=0;
   s.x=st.x+nx*(b.R+4.4+alt); s.y=st.y+ny*(b.R+4.4+alt); s.vx=st.vx-nx*5+tx*0.5; s.vy=st.vy-ny*5+ty*0.5; s.heading=ang; s.dominantId=b.id; s.trail.length=0;
   for(let i=0;i<1500 && g.phase==='playing' && !s.landedBodyId;i++) sim.simulate(1,{});
   return s.landedBodyId===bodyId;
 }
 // Try offers across a few systems
 for (let sysIdx=1; sysIdx<8; sysIdx++) {
   EscapeV.newRun(); sim.setInput(null);
   for(let k=0;k<sysIdx;k++) sim.performJump(1);
   sim.simulate(2,{});
   const g=EscapeV.game, sys=g.sys, body=sys.byId[sys.primaryPadId];
   const offers=sim.getStationOffers(body);
   out.push({sys:sysIdx, name:sys.name, offers:offers.map(o=>o.kind+':'+o.target.bodyId+':CR'+o.reward)});
   for(const o of offers) kindsSeen[o.kind]=(kindsSeen[o.kind]||0)+1;
 }
 // Test each kind by finding it in offers across systems
 function findOffer(kind) {
   for(let sysIdx=1; sysIdx<25; sysIdx++) {
     EscapeV.newRun(); sim.setInput(null);
     for(let k=0;k<sysIdx;k++) sim.performJump(1);
     sim.simulate(2,{});
     const g=EscapeV.game, sys=g.sys, body=sys.byId[sys.primaryPadId];
     const offers=sim.getStationOffers(body);
     const o=offers.find(x=>x.kind===kind);
     if(o) return {g,sys,body,offer:o,sysIdx};
   }
   return null;
 }
 // deliver side
 (function(){
   const f=findOffer('deliver'); if(!f){out.push({case:'deliver',err:'not found'});return;}
   const {g,sys,body,offer}=f; const money0=g.money, score0=g.score;
   // place landed at station for accept
   sim.placeLanded(body.id, 0.5); const ok=sim.acceptSideOffer(body, offer.id);
   const targetId=offer.target.bodyId; const landed=safeLand(targetId);
   const side=g.missions.sides.find(m=>m.id===offer.id);
   out.push({case:'side deliver', ok, landed, stillActive:!!side, moneyDelta:g.money-money0, scoreDelta:g.score-score0, reward:offer.reward, sides:g.missions.sides.length});
 })();
 // survey side
 (function(){
   const f=findOffer('survey'); if(!f){out.push({case:'survey',err:'not found'});return;}
   const {g,sys,body,offer}=f; sim.placeLanded(body.id, 0.5); const ok=sim.acceptSideOffer(body, offer.id); const money0=g.money, score0=g.score;
   g.ship.landedBodyId=null; placeOrbit(offer.target.bodyId, Math.min(70, offer.surveyRadius-35));
   sim.simulate(Math.round((offer.holdNeed+0.5)*60),{});
   out.push({case:'side survey', ok, active:g.missions.sides.length, moneyDelta:g.money-money0, scoreDelta:g.score-score0, reward:offer.reward, hull:g.ship.hull, phase:g.phase});
 })();
 // express side success & expiry
 (function(){
   const f=findOffer('express'); if(!f){out.push({case:'express',err:'not found'});return;}
   let {g,sys,body,offer}=f; sim.placeLanded(body.id, 0.5); let ok=sim.acceptSideOffer(body, offer.id); let money0=g.money, score0=g.score;
   const accepted=g.missions.sides.find(m=>m.id===offer.id);
   const limit=accepted.timeLimit, deadline=accepted.deadline;
   const landed=safeLand(offer.target.bodyId);
   const done1={landed, moneyDelta:g.money-money0, scoreDelta:g.score-score0, active:g.missions.sides.length, limit, deadlineSet:deadline!=null, offerReward:offer.reward};
   // expiry case on a fresh run
   const f2=findOffer('express'); const g2=f2.g, sys2=f2.sys, body2=f2.body, offer2=f2.offer; sim.placeLanded(body2.id,0.5); sim.acceptSideOffer(body2, offer2.id); const m2=g2.missions.sides.find(x=>x.id===offer2.id); const money1=g2.money, score1=g2.score, timer=m2.timeLimit;
   // simulate staying landed for timeLimit+1 seconds (landed branch advances warp 1); use 60 ticks chunks
   sim.simulate((timer+1)*60,{});
   out.push({case:'side express', success:done1, expire:{active:g2.missions.sides.length, expired:m2?g2.missions.sides.indexOf(m2)<0:false, moneyDelta:g2.money-money1, scoreDelta:g2.score-score1, timer, tick:g2.tick, phase:g2.phase}});
 })();
 // rescue side
 (function(){
   const f=findOffer('rescue'); if(!f){out.push({case:'rescue',err:'not found'});return;}
   const {g,sys,body,offer}=f; sim.placeLanded(body.id, 0.5); const ok=sim.acceptSideOffer(body, offer.id); const money0=g.money, score0=g.score;
   const m=g.missions.sides.find(x=>x.id===offer.id); const pickupId=m.target.bodyId, retId=m.returnBodyId;
   // fly to pickup within pickupRadius: put at pickup center + (R+30) with zero rel velocity
   const s=g.ship, b=sys.byId[pickupId], st=sim.bodyStatesAt(sys,g.tick*(1/60))[b.idx];
   s.landedBodyId=null; s.launchGuard=null; s.stab=true; s.angVel=0; s.throttle=0; s.assistOn=false; s.x=st.x+b.R+30; s.y=st.y; s.vx=st.vx; s.vy=st.vy; s.heading=0; s.dominantId=pickupId; s.hull=100; s.fuel=100; s.heat=0; s.rad=0;
   sim.simulate(2,{});
   const step1=m.step, targetKey=JSON.stringify(m.target), returnName=sys.byId[m.target.bodyId]?.name;
   const landed=safeLand(m.target.bodyId);
   out.push({case:'side rescue', ok, pickup:sys.byId[pickupId].name, stepAfterPickup:step1, returnTarget:returnName, landed, active:g.missions.sides.length, moneyDelta:g.money-money0, scoreDelta:g.score-score0, reward:offer.reward});
 })();
 out.unshift({kindsSeen});
 return out;
});
for (const r of res) console.log(JSON.stringify(r));
console.log(logs.join('\n'));
await browser.close();
