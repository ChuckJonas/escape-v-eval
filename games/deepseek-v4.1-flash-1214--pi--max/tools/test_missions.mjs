import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack)); page.on('console', m=>{ if(m.type()==='error' && !m.text().includes('favicon')) logs.push(m.text()); });
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300);
await page.click('[data-act="new-run"]'); await page.waitForTimeout(400);

const res = await page.evaluate(() => {
  const sim = EscapeV.sim; const out = [];
  const g = () => EscapeV.game;
  function landSafely(bodyId, alt=6, vIn=5) {
    const gg=g(), s=gg.ship, sys=gg.sys, b=sys.byId[bodyId];
    const st=sim.bodyStatesAt(sys, gg.tick*(1/60))[b.idx];
    const ang=0.7, nx=Math.cos(ang), ny=Math.sin(ang), tx=-ny, ty=nx;
    s.landedBodyId=null; s.launchGuard=null; s.stab=true; s.stabTimer=0.18; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100; s.heat=0; s.rad=0;
    s.x=st.x+nx*(b.R+4.4+alt); s.y=st.y+ny*(b.R+4.4+alt);
    s.vx=st.vx-nx*vIn+tx*0.5; s.vy=st.vy-ny*vIn+ty*0.5; s.heading=ang; s.dominantId=b.id; s.trail.length=0;
    for (let i=0;i<1800 && g().phase==='playing' && !s.landedBodyId;i++) sim.simulate(1,{});
    return {landed:s.landedBodyId, hull:s.hull, tick:g().tick};
  }
  function orbitSurvey(bodyName, seconds=6) {
    const gg=g(), s=gg.ship, sys=gg.sys, b=sys.bodies.find(x=>x.name===bodyName);
    const st=sim.bodyStatesAt(sys, gg.tick*(1/60))[b.idx];
    const r=b.R+70, ang=0.3, nx=Math.cos(ang), ny=Math.sin(ang), tx=-ny, ty=nx;
    s.landedBodyId=null; s.launchGuard=null; s.stab=true; s.stabTimer=0.18; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100; s.heat=0; s.rad=0;
    s.x=st.x+nx*r; s.y=st.y+ny*r;
    const vc=Math.sqrt(b.mu/r);
    s.vx=st.vx+tx*vc; s.vy=st.vy+ty*vc; s.heading=ang; s.dominantId=b.id; s.trail.length=0;
    const t0=gg.tick; const holdStart=gg.missions.main && gg.missions.main.hold;
    sim.simulate(seconds*60+140,{});
    return {mainBefore:null, t0, tick:gg.tick};
  }
  EscapeV.newRun(); sim.setInput(null);
  out.push({step:'start', main:g().missions.main.title, target:JSON.stringify(g().target), money:g().money, score:g().score});
  // 1 Kestrel safe landing
  out.push({step:'land Kestrel', ...landSafely(g().sys.bodies.find(b=>b.name==='Kestrel').id), main:g().missions.main && g().missions.main.title, target:JSON.stringify(g().target), money:g().money, score:g().score});
  // 2 survey Cinder
  const cinder = g().sys.bodies.find(b=>b.name==='Cinder');
  const beforeSurvey = g().missions.main;
  // setup orbit
  {
    const gg=g(), s=gg.ship, sys=gg.sys, b=cinder; const st=sim.bodyStatesAt(sys, gg.tick*(1/60))[b.idx];
    const r=b.R+70, ang=0.3, nx=Math.cos(ang), ny=Math.sin(ang), tx=-ny, ty=nx;
    s.landedBodyId=null; s.launchGuard=null; s.stab=true; s.stabTimer=0.18; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100; s.heat=0; s.rad=0;
    s.x=st.x+nx*r; s.y=st.y+ny*r; const vc=Math.sqrt(b.mu/r); s.vx=st.vx+tx*vc; s.vy=st.vy+ty*vc; s.heading=ang; s.dominantId=b.id; s.trail.length=0;
    sim.simulate(7*60,{});
    out.push({step:'survey Cinder', main:g().missions.main && g().missions.main.title, target:JSON.stringify(g().target), money:g().money, score:g().score, hull:g().ship.hull, landed:g().ship.landedBodyId, phase:g().phase});
  }
  // 3 deliver Thal
  out.push({step:'land Thal', ...landSafely(g().sys.bodies.find(b=>b.name==='Thal').id), main:g().missions.main && g().missions.main.title, target:JSON.stringify(g().target), money:g().money, score:g().score});
  // 4 jump mission: fly into outer gate
  {
    const gg=g(), s=gg.ship, sys=gg.sys; const gate=sys.outerGate; const tkey = gg.missions.main.target;
    out.push({step:'jump mission', kind:gg.missions.main.kind, title:gg.missions.main.title, target:JSON.stringify(tkey), reward:gg.missions.main.reward});
    // Put ship near gate flying through it
    const r=Math.hypot(gate.x,gate.y); const ux=gate.x/r, uy=gate.y/r;
    s.landedBodyId=null; s.launchGuard=null; s.stab=true; s.stabTimer=0.18; s.angVel=0; s.throttle=0; s.assistOn=false; s.hull=100; s.fuel=100;
    s.x=gate.x-ux*180; s.y=gate.y-uy*180; s.vx=ux*45+ (Math.cos(sys.index+1)*5); s.vy=uy*45; s.heading=Math.atan2(uy,ux); s.dominantId=null; s.trail.length=0;
    gg.jumpCooldownUntilTick=0;
    sim.simulate(400,{});
    out.push({step:'after gate', sysIndex:g().sysIndex, sysName:g().sys.name, main:g().missions.main && g().missions.main.title, target:JSON.stringify(g().target), money:g().money, score:g().score, jumps:g().stats.jumps, tick:g().tick, shipPos:{x:g().ship.x,y:g().ship.y}, predHit: g().prediction && g().prediction.hit && g().prediction.hit.safety});
  }
  return out;
});
for (const o of res) console.log(JSON.stringify(o));
console.log(logs.join('\n'));
await browser.close();
