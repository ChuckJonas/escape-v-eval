import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errs=[]; page.on('pageerror', e=>errs.push(e.stack));
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300); await page.click('[data-act="new-run"]'); await page.waitForTimeout(400);
const r = await page.evaluate(()=>{
 const sim=EscapeV.sim; EscapeV.newRun(); sim.setInput(null);
 const g=EscapeV.game, s=g.ship, sys=g.sys, k=sys.bodies.find(b=>b.name==='Kestrel');
 s.stab=false;
 let ticks=0, maxAlt=0, logs=[]; let prevDom='b2';
 for(let i=0;i<60*160 && g.phase==='playing' && (i===0 || !s.landedBodyId);i++){
   const st=sim.bodyStatesAt(sys, g.tick*(1/60))[k.idx];
   const dx=s.x-st.x, dy=s.y-st.y; const r=Math.hypot(dx,dy)||1; const gap=r-(k.R+4.4);
   const nx=dx/r, ny=dy/r; const rvx=s.vx-st.vx, rvy=s.vy-st.vy;
   const gvec=sim.gravityAccel(sim.bodyStatesAt(sys,g.tick*(1/60)), s.x, s.y);
   const vDesc = gap>36?16: gap>5? 3.5+gap*0.4 : 2.8;
   const dvx=-vDesc*nx, dvy=-vDesc*ny; const K=1.05;
   // if very high/far, first close in more energetically
   let ax=-gvec.x+K*(dvx-rvx), ay=-gvec.y+K*(dvy-rvy);
   const cmd=Math.hypot(ax,ay); let targetAng=cmd>0.5?Math.atan2(ay,ax):Math.atan2(ny,nx);
   const finalBlend=1-Math.min(1,Math.max(0,(gap-3)/(22-3)));
   // blend toward vertical near ground
   let dAng=targetAng-Math.atan2(ny,nx); dAng=Math.atan2(Math.sin(dAng),Math.cos(dAng)); targetAng=Math.atan2(ny,nx)+dAng*(1-finalBlend*0.8);
   let err=s.heading-targetAng; err=Math.atan2(Math.sin(err),Math.cos(err))*-1; // desired - current (+ means need CCW left)
   // PD torque request (bang-bang via keys)
   const ctrl=7*err - 4.6*s.angVel;
   const input={};
   if(gap>0.4){
     if(ctrl>0.15) input.left=true; else if(ctrl<-0.15) input.right=true;
   }
   // engine: thrust when aligned and cmd requires more thrust than current throttle
   const maxThrust=34; const wantThr=Math.min(1, cmd/maxThrust) * Math.max(0,Math.min(1,(Math.cos(err)-0.78)/0.2));
   if(wantThr>s.throttle+0.015) input.engine=true;
   // small deadband dither to hold throttle? engine released lowers quickly; fine
   sim.simulate(1,input);
   if(g.tick%600===0){ logs.push({t:+(g.tick/60).toFixed(0), gap:+gap.toFixed(1), vRel:+Math.hypot(rvx,rvy).toFixed(1), fuel:+s.fuel.toFixed(1), hull:s.hull, dom:sys.byId[s.dominantId].name}); }
   if(sys.byId[s.dominantId].name!==prevDom){ prevDom=sys.byId[s.dominantId].name; logs.push({t:+(g.tick/60).toFixed(1), note:'dominant → '+prevDom, gap:+gap.toFixed(1)}); }
   ticks++;
 }
 return {ticks, simTime:+(g.tick/60).toFixed(1), landed:s.landedBodyId?sys.byId[s.landedBodyId].name:null, hull:+s.hull.toFixed(1), fuel:+s.fuel.toFixed(1), phase:g.phase, cause:g.over&&g.over.cause, main:g.missions.main.title, score:g.score, logs};
});
console.log(JSON.stringify(r,null,1)); console.log(errs.join('\n'));
await browser.close();
