import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/local/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const logs=[]; page.on('pageerror', e=>logs.push('PAGEERROR: '+e.stack)); page.on('console', m=>{ if(m.type()==='error' && !m.text().includes('favicon')) logs.push(m.text()); });
await page.goto('http://127.0.0.1:8123/index.html'); await page.waitForTimeout(300);
await page.click('[data-act="new-run"]'); await page.waitForTimeout(400);

const cases = await page.evaluate(() => {
  const out = [];
  const sim = EscapeV.sim;
  const tests = [
    { name: 'safe', alt: 8, vIn: 6, vTan: 1.5, tilt: 2*Math.PI/180, stab: true },
    { name: 'risky_speed', alt: 6, vIn: 24, vTan: 4, tilt: 5*Math.PI/180, stab: true },
    { name: 'risky_tilt', alt: 8, vIn: 8, vTan: 3, tilt: 40*Math.PI/180, stab: true },
    { name: 'fatal_tilt', alt: 8, vIn: 8, vTan: 1, tilt: 90*Math.PI/180, stab: true },
    { name: 'fatal_speed', alt: 6, vIn: 35, vTan: 1, tilt: 0, stab: true },
  ];
  for (const tc of tests) {
    EscapeV.newRun(); sim.setInput(null);
    const g = EscapeV.game, s = g.ship, sys = g.sys;
    const body = sys.bodies.find(b => b.name === 'Kestrel');
    const st = sim.bodyStatesAt(sys, g.tick / 60)[body.idx];
    const ang = 1.0;
    const nx = Math.cos(ang), ny = Math.sin(ang);
    const tx = -ny, ty = nx;
    s.landedBodyId = null; s.launchGuard = null; s.stab = tc.stab; s.stabTimer = 0.18; s.angVel = 0; s.throttle = 0; s.fuel = 100; s.hull = 100; s.assistOn = false;
    s.x = st.x + nx * (body.R + 4.4 + tc.alt); s.y = st.y + ny * (body.R + 4.4 + tc.alt);
    s.vx = st.vx - nx * tc.vIn + tx * tc.vTan; s.vy = st.vy - ny * tc.vIn + ty * tc.vTan;
    s.heading = ang + tc.tilt; s.dominantId = body.id; s.trail.length = 0;
    const pred = sim.predictPath(sys, g.tick, s, 60, {});
    const ph = pred.hit ? { safety: pred.hit.safety, label: pred.hit.label, elapsed: +pred.hit.elapsed.toFixed(2), vIn: +pred.hit.vIn.toFixed(2), vTan: +pred.hit.vTan.toFixed(2), tilt: +(pred.hit.tilt*180/Math.PI).toFixed(1), body: pred.hit.bodyId } : null;
    // simulate to landing (max 20s)
    let steps = 0;
    for (let i = 0; i < 1200 && g.phase === 'playing' && !s.landedBodyId; i++) { sim.simulate(1, {}); steps++; }
    const result = { phase: g.phase, landed: s.landedBodyId, hull: +g.ship.hull.toFixed(1), steps, cause: g.over && g.over.cause, target: g.target && g.target.bodyId, main: g.missions.main && g.missions.main.title, score: g.score, money: g.money };
    out.push({ name: tc.name, pred: ph, result });
  }
  return out;
});
for (const c of cases) console.log(JSON.stringify(c));
console.log(logs.join('\n'));
await browser.close();
