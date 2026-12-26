import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack)); page.on('console', m=>{ if(m.type()==='error' && !m.text().includes('favicon')) logs.push(m.text()); });
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300);
await page.click('[data-act="new-run"]'); await page.waitForTimeout(400);
const res = await page.evaluate(() => {
  const sim=EscapeV.sim, gg=()=>EscapeV.game; const rows=[];
  sim.setInput(null);
  for (let i=0;i<18;i++) {
    if (i>0) { sim.performJump(1); sim.simulate(5,{}); }
    const g=gg(), sys=g.sys;
    const landables=sys.bodies.filter(b=>b.landable);
    const hazards=landables.filter(b=>b.surfaceHazard);
    const refits=sys.bodies.filter(b=>b.upgrades);
    const stars=sys.bodies.filter(b=>b.kind==='star');
    const gas=sys.bodies.filter(b=>b.kind!=='star'&&!b.landable);
    const res = g.target ? window.EscapeV && g.target : null;
    let mainTitle=g.missions.main && g.missions.main.title, mainKind=g.missions.main && g.missions.main.kind, targetOk=!!g.target;
    // path prediction compute timing
    const t0=performance.now(); const pred=sim.predictPath(sys, g.tick, g.ship, 240, {}); const dt=performance.now()-t0;
    rows.push({i, name:sys.name, star:sys.starLabel||sys.starType, scale:+sys.scale.toFixed(2), bodies:sys.bodies.length, landables:landables.length, hazards:hazards.length, refits:refits.length, guns:gas.length, radZones:sys.radZones.length, debris:sys.debrisFields.length, viewR:Math.round(sys.viewRadius), gateR:Math.round(sys.gateRadius), primary:sys.primaryPadId, main:mainKind+':'+mainTitle, targetOk, predMs:+dt.toFixed(1), pts:pred.points.length, err:g.lastErr||null});
  }
  // check all systems regenerated deterministic and primary station exists / count
  return rows;
});
for (const r of res) console.log(JSON.stringify(r));
console.log(logs.join('\n'));
await browser.close();
