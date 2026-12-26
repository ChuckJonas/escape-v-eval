import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack));
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300);
await page.click('[data-act="new-run"]'); await page.waitForTimeout(600);

// 1. predictor vs live coasting
const predTest = await page.evaluate(() => {
  const g = EscapeV.game, s = g.ship, sys = g.sys, sim = EscapeV.sim;
  const haven = sys.byId[s.landedBodyId];
  g.overlay = null; sim.setInput(null);
  const st = sim.bodyStatesAt(sys, g.tick / 60)[haven.idx];
  const r = haven.R + 100;
  s.landedBodyId = null; s.launchGuard = null; s.angVel = 0; s.throttle = 0; s.stab = true; s.stabTimer = 0.18;
  s.x = st.x + r; s.y = st.y; 
  const vc = Math.sqrt(haven.mu / r);
  s.vx = st.vx; s.vy = st.vy + vc; s.heading = Math.atan2(s.vy, s.vx);
  s.dominantId = haven.id;
  const horizon = 30;
  const pred = sim.predictPath(sys, g.tick, s, horizon, {});
  const tick0 = g.tick;
  // coast for 1800 ticks
  const n = sim.simulate(30 * 60, {});
  const sx = s.x, sy = s.y;
  // compare with end point
  const end = pred.end;
  const endErr = Math.hypot(end.x - sx, end.y - sy);
  // compare point at 15s (900 ticks) if sample exists
  let midErr = null, midTick = null;
  // we only have end; approximate via stored points: find point closest to tick0+900 (0.1s sampling)
  let best = null, bestDt = 1e9;
  for (const p of pred.points) { const dt = Math.abs(p.t - (tick0 + 900) / 60); if (dt < bestDt) { bestDt = dt; best = p; } }
  return { n, tick0, tickEnd: g.tick, horizon, endErr, points: pred.points.length, hit: pred.hit && {body: pred.hit.bodyId, elapsed: pred.hit.elapsed}, live: {x: sx, y: sy}, predEnd: end, landed: s.landedBodyId, hull: s.hull };
});
console.log('predictor test', JSON.stringify(predTest, null, 1));

// 2. takeoff from all sides of moving bodies
const takeoffTest = await page.evaluate(() => {
  const g = EscapeV.game, sim = EscapeV.sim, s = g.ship, sys = g.sys;
  const results = [];
  // Reload-like reset via newRun to clear state, then test Haven & Kestrel & Thal at two orbital phases
  EscapeV.newRun(); sim.setInput(null);
  // let rAF not run inside evaluate
  const bodies = ['Haven', 'Kestrel', 'Thal', 'Borealis'].map(n => sys.bodies.find(b => b.name === n).id);
  for (const bodyId of bodies) {
    for (let k = 0; k < 16; k++) {
      const angle = (k / 16) * Math.PI * 2;
      // pick landed, then advance a few ticks so body moves before launch
      sim.placeLanded(bodyId, angle);
      sim.simulate(10, {});
      const hull0 = s.hull;
      const body = sys.byId[bodyId];
      sim.simulate(180, { engine: true }); // 3 s of real hold
      const st = sim.bodyStatesAt(sys, g.tick / 60)[body.idx];
      const gap = Math.hypot(s.x - st.x, s.y - st.y) - (body.R + 4.4);
      results.push({ bodyId, angle: +angle.toFixed(2), landed: s.landedBodyId, gap: +gap.toFixed(1), hull: s.hull, hull0, fuel: +s.fuel.toFixed(1), ok: !s.landedBodyId && s.hull === hull0 && gap > 20 });
      // reset landed state for next iteration
      s.hull = 100; s.fuel = 100; s.heat = 0; s.rad = 0;
    }
  }
  return { total: results.length, failures: results.filter(r => !r.ok).slice(0, 10), minGap: Math.min(...results.map(r => r.gap)), sample: results.slice(0, 3) };
});
console.log('takeoff test', JSON.stringify(takeoffTest, null, 1));
console.log(logs.join('\n'));
await browser.close();
