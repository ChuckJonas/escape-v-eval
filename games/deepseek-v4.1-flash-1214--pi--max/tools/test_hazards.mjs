import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack)); page.on('console', m=>{ if(m.type()==='error' && !m.text().includes('favicon')) logs.push(m.text()); });
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300); await page.click('[data-act="new-run"]'); await page.waitForTimeout(300);
const res = await page.evaluate(()=>{
 const sim=EscapeV.sim; const out=[];
 function goto(i){ EscapeV.newRun(); sim.setInput(null); for(let k=0;k<i;k++){ sim.performJump(1); } sim.simulate(2,{}); }
 function approach(bodyId) {
   const g=EscapeV.game, s=g.ship, sys=g.sys, b=sys.byId[bodyId];
   const st=sim.bodyStatesAt(sys,g.tick*(1/60))[b.idx]; const ang=0.7, nx=Math.cos(ang), ny=Math.sin(ang), tx=-ny, ty=nx, alt=6;
   s.landedBodyId=null; s.launchGuard=null; s.stab=true; s.stabTimer=0.18; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100; s.heat=0; s.rad=0;
   s.x=st.x+nx*(b.R+4.4+alt); s.y=st.y+ny*(b.R+4.4+alt); s.vx=st.vx-nx*5+tx*0.5; s.vy=st.vy-ny*5+ty*0.5; s.heading=ang; s.dominantId=b.id; s.trail.length=0;
   const pred=sim.predictPath(sys,g.tick,s,30,{});
   const ph = pred.hit && {safety:pred.hit.safety,label:pred.hit.label,reasons:pred.hit.reasons,body:pred.hit.bodyId};
   for(let i=0;i<1200 && g.phase==='playing' && !s.landedBodyId;i++) sim.simulate(1,{});
   return {body:b.name, hazard:b.surfaceHazard, pred:ph, phase:g.phase, landed:s.landedBodyId, hull:+s.hull.toFixed(1), cause:g.over&&g.over.cause, up:{...s.upgrades}};
 }
 function trial(i, level, upgradeLvl, label) {
   goto(i); const g=EscapeV.game, sys=g.sys; const hz=sys.bodies.find(b=>b.landable&&b.surfaceHazard&&b.surfaceHazard.type && (level?b.surfaceHazard.level===level:true));
   if(!hz){ out.push({case:label, note:'no matching hazard in this generated system', hazards:sys.bodies.filter(b=>b.surfaceHazard).map(b=>b.name+':'+b.surfaceHazard.type+b.surfaceHazard.level)}); return; }
   if(upgradeLvl) g.ship.upgrades[hz.surfaceHazard.type]=upgradeLvl;
   out.push({case:label, sys:sys.index, ...approach(hz.id)});
 }
 trial(4, 1, 0, 'L1 hazard, no shield');
 trial(4, 1, 1, 'L1 hazard, L1 shield');
 trial(8, 2, 1, 'L2 hazard, L1 shield');
 // find L2 with enough tries
 (function(){ for(let s=8;s<16;s++){ goto(s); const g=EscapeV.game, sys=g.sys; const hz=sys.bodies.find(b=>b.landable&&b.surfaceHazard&&b.surfaceHazard.level===2); if(hz){ g.ship.upgrades[hz.surfaceHazard.type]=2; out.push({case:'L2 hazard, L2 shield', sys:sys.index, ...approach(hz.id)}); return; } } out.push({case:'no L2 hazard found 8..15'}); })();
 // rad zone damage no shield vs shield2
 function radTrial(shield) {
   for(let s=3;s<14;s++){ goto(s); const g=EscapeV.game, sys=g.sys; const zone=sys.radZones[0]; if(!zone) continue; const parent=sys.byId[zone.parentId]; const st=sim.bodyStatesAt(sys,g.tick*(1/60))[parent.idx]; const r=(zone.r0+zone.r1)/2; const sh=g.ship; g.ship.upgrades.rad=shield; sh.landedBodyId=null; sh.launchGuard=null; sh.angVel=0; sh.throttle=0; sh.assistOn=false; sh.hull=100; sh.rad=0; sh.heat=0; sh.stab=true; sh.x=st.x+r; sh.y=st.y; sh.vx=st.vx; sh.vy=st.vy; sh.heading=0; sh.dominantId=parent.id; for(let i=0;i<240 && g.phase==='playing';i++){ sim.simulate(1,{}); } return {case:'rad zone 4s shield '+shield, sys:sys.index, zone:parent.name, str:zone.strength, hull:+sh.hull.toFixed(1), rad:+sh.rad.toFixed(1), phase:g.phase, cause:g.over&&g.over.cause}; }
   return {case:'no rad zone found', shield};
 }
 out.push(radTrial(0)); out.push(radTrial(2));
 // heat near Vela at 1.6 R for 3s
 EscapeV.newRun(); sim.setInput(null); { const g=EscapeV.game, s=g.ship, sys=g.sys, star=sys.byId['b0']; s.landedBodyId=null; s.launchGuard=null; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.heat=0; s.rad=0; s.stab=true; s.x=star.R*1.55; s.y=0; s.vx=0; s.vy=0; s.heading=0; s.dominantId='b0'; for(let i=0;i<180 && g.phase==='playing';i++) sim.simulate(1,{}); out.push({case:'stellar heat 3s no shield', hull:+s.hull.toFixed(1), heat:+s.heat.toFixed(1), phase:g.phase, cause:g.over&&g.over.cause, heatR: Math.round(sys.heatRadius)}); }
 return out;
});
for (const r of res) console.log(JSON.stringify(r));
console.log(logs.join('\n'));
await browser.close();
