// Headless rule checks: prediction fidelity, takeoff from every side, stable orbits.
import { Game, settings } from '../js/game/game.js';
import { Path } from '../js/sim/path.js';
import { orbitElements } from '../js/game/missions.js';
import { hypot } from '../js/util.js';

settings.story = false;
const idle = { turn: 0, hold: 0, thrust: false, warp: false };
let failures = 0;
const check = (ok, text) => { if (!ok) failures++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); };

// 1. Takeoff from every side of every landable body, several times of the orbit.
{
  let total = 0; const bad = [];
  for (let seed = 1; seed <= 4; seed++) {
    const base = new Game(seed);
    const systems = [base.system(0, 0), base.system(1, 0), base.system(1, 1), base.system(3, -1)];
    for (const sys of systems) {
      for (const b of sys.bodies.filter((x) => x.landable && x.g * 1.5 < 46)) {
        for (let k = 0; k < 16; k++) {
          for (const warp of [false, true]) {
            const g = new Game(seed);
            g.sys = sys; g.ship.sys = sys; g.ship.t = k * 37.7;
            g.ship.placeLanded(b.index, (k / 16) * Math.PI * 2);
            g.hazards = () => {};
            const run = (s, input) => { for (let i = 0; i < s * 120; i++) g.tick(1 / 120, input); };
            total++;
            run(2.5, { ...idle, thrust: true, warp });
            // Only the body being left counts: a warped launch may run into something else.
            const elsewhere = g.over && !g.over.cause.includes(` ${b.name} at`);
            const up = elsewhere || (!g.ship.landed && g.ship.relative(b.index).alt > 15 && g.hull === g.perf.hull);
            if (!up) bad.push(`${sys.name}/${b.name} side ${k} warp ${warp} alt ${g.ship.relative(b.index).alt.toFixed(1)} hull ${g.hull} ${g.over?.cause ?? ""}`);
          }
        }
      }
    }
  }
  check(!bad.length, `takeoff from all sides: ${total} launches, ${bad.length} failures ${bad.slice(0, 4).join(' | ')}`);
}

// 2. A coasting ship follows the predicted path exactly, at any frame rate and under warp.
for (const [fps, warp] of [[30, false], [60, false], [240, false], [60, true]]) {
  const g = new Game(5);
  const h = g.sys.bodies.findIndex((b) => b.name === 'Harbor');
  const p = g.sys.body(h, 0), b = g.sys.bodies[h];
  g.ship.placeFlying(p.x + 300, p.y, p.vx + 20, p.vy - Math.sqrt(b.mu / 300) * 1.15);
  const predicted = new Path(g.sys, g.ship);
  predicted.extend(60);
  let worst = 0, frames = 0;
  while (g.ship.t < 50) {
    const steps = Math.ceil((1 / fps) * 120);
    for (let i = 0; i < steps; i++) g.tick(1 / fps / steps, { ...idle, warp });
    const s = predicted.sample(g.ship.t);
    worst = Math.max(worst, hypot(s.x - g.ship.x, s.y - g.ship.y));
    if (frames++ > 1e5) break;
  }
  check(worst < 0.5, `prediction fidelity ${fps} fps warp=${warp}: worst ${worst.toFixed(5)} m over ${g.ship.t.toFixed(0)} s`);
}

// 3. Low orbits stay stable around every body of the home system for ten minutes.
{
  const g = new Game(3);
  for (const b of g.sys.bodies.filter((x) => !x.isStar)) {
    for (const [mult, dir] of [[1.45, 1], [1.45, -1], [1.8, 1]]) {
      const radius = Math.max(b.R * mult, b.R + b.atmo + 30);
      const p = g.sys.body(b.index, 0), v = Math.sqrt(b.mu / radius) * dir;
      const path = new Path(g.sys, { t: 0, x: p.x + radius, y: p.y, vx: p.vx, vy: p.vy + v });
      path.extend(600, 1e6);
      let lo = Infinity, hi = 0;
      for (const n of path.nodes) {
        const c = g.sys.body(b.index, n.t), d = hypot(n.x - c.x, n.y - c.y);
        lo = Math.min(lo, d); hi = Math.max(hi, d);
      }
      check(!path.impact && lo > b.R + b.atmo && hi < b.soiIn * 1.25, `orbit ${b.name} r=${radius.toFixed(0)} dir=${dir}: ${lo.toFixed(0)}..${hi.toFixed(0)} period ${(2 * Math.PI * radius / Math.abs(v)).toFixed(0)}s`);
    }
  }
}

// 4. Waiting on the start pad is safe.
{
  const g = new Game(9);
  for (let i = 0; i < 120 * 600; i++) g.tick(1 / 120, { ...idle, warp: true });
  check(!g.over && g.hull === g.perf.hull && !!g.ship.landed, 'idle on the start pad for 50 game-minutes');
}

process.exit(failures ? 1 : 0);
