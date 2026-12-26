import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const errs=[]; page.on('pageerror', e=>errs.push(e.stack));
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300); await page.click('[data-act="new-run"]'); await page.waitForTimeout(300);
const r = await page.evaluate(()=>{
  const sim=EscapeV.sim; const g0=EscapeV.game; const out=[];
  function orbitInSys(sys, body, mult, seconds){
    const g=g0; g.phase='playing'; g.over=null; g.sys=sys; g.sysIndex=sys.index; g.tick=0; g.overlay=null; g.paused=false;
    const s=g.ship; s.upgrades={engine:0,tank:0,hull:0,thermal:0,rad:0,warp:0,lander:0,scanner:0};
    const st=sim.bodyStatesAt(sys,0)[body.idx]; const r=body.R*mult, vc=Math.sqrt(body.mu/r), ang=0.7;
    s.landedBodyId=null; s.launchGuard=null; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100; s.heat=0; s.rad=0; s.stab=true;
    s.x=st.x+Math.cos(ang)*r; s.y=st.y+Math.sin(ang)*r; s.vx=st.vx-Math.sin(ang)*vc; s.vy=st.vy+Math.cos(ang)*vc; s.heading=0; s.dominantId=body.id; s.trail.length=0;
    let mn=1e9,mx=-1e9,sw=0,last=s.dominantId, firstSw=null;
    for(let i=0;i<seconds*60 && g.phase==='playing' && !s.landedBodyId;i++){ sim.simulate(1,{}); if(!g.sys||g.sys!==sys) break; const st2=sim.bodyStatesAt(sys,g.tick*(1/60))[body.idx]; const gap=Math.hypot(s.x-st2.x,s.y-st2.y)-body.R-4.4; mn=Math.min(mn,gap); mx=Math.max(mx,gap); if(s.dominantId!==last){sw++; if(firstSw===null)firstSw={t:+(g.tick/60).toFixed(1),from:sys.byId[last]?.name,to:sys.byId[s.dominantId]?.name}; last=s.dominantId;} }
    return {min:+mn.toFixed(1),max:+mx.toFixed(1),phase:g.phase,landed:s.landedBodyId?sys.byId[s.landedBodyId]?.name:null,sw,firstSw,tick:g.tick};
  }
  outer: for(let seed=1; seed<=30; seed++){
    for(const idx of [3,6,9,12]){
      const sys=sim.generateOuterSystem(seed*104729, idx);
      for(const b of sys.bodies){
        if(b.kind!=='moon') continue;
        const res=orbitInSys(sys,b,2.0,90);
        if(res.phase!=='playing' || res.landed || res.sw>0 || res.max-res.min>2.0){
          const parent=sys.byId[b.parentId];
          out.push({seed,idx,sys:sys.name, moon:b.name,R:+b.R.toFixed(1),soi:+b.soi.toFixed(1),a:+b.orbit.a.toFixed(1),e:+b.orbit.e.toFixed(3),parent:parent.name,pR:+parent.R.toFixed(1),pArch:parent.archetype,pE:+parent.orbit.e.toFixed(3),pA:+parent.orbit.a.toFixed(1),res});
          if(out.length>=8) break outer;
        }
      }
    }
  }
  return out;
});
for(const row of r) console.log(JSON.stringify(row));
console.log(errs.join('\n')||'no errors');
await browser.close();
