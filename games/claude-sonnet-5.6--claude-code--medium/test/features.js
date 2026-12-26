// Headless checks of the systems a short playtest does not reach.
import { Game, settings } from '../js/game/game.js';
import { Navigator } from '../js/guide/navigator.js';
import { updatePath } from '../js/view/guidance.js';
import { orbitElements } from '../js/game/missions.js';
import { UPGRADES } from '../js/game/upgrades.js';
import { hypot } from '../js/util.js';
import { steer } from './bot.js';

settings.story = false;
const idle = { turn: 0, hold: 0, thrust: false, warp: false };
let failures = 0;
const check = (ok, text) => { if (!ok) failures++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); };
const run = (g, s, input = idle, each) => {
  for (let i = 0; i < s * 60 && !g.over; i++) { g.tick(1 / 120, input); g.tick(1 / 120, input); updatePath(g); if (each?.()) return true; }
  return false;
};
const find = (g, name) => g.sys.bodies.findIndex((b) => b.name === name);
function inOrbit(g, name, mult = 2) {
  const i = find(g, name), b = g.sys.bodies[i], p = g.sys.body(i, g.ship.t), r = b.R * mult;
  g.ship.placeFlying(p.x + r, p.y, p.vx, p.vy - Math.sqrt(b.mu / r));
}

// Landing computer, from orbit, around several bodies.
for (const name of ['Harbor', 'Pip', 'Rust', 'Flint', 'Oriel', 'Cinder']) {
  const g = new Game(2);
  g.levels.autoland = 1; g.levels.heat = 1; g.refit(); g.hazards = () => {};
  inOrbit(g, name, 1.8);
  g.toggleAuto('land');
  const landed = run(g, 60, idle, () => !!g.ship.landed);
  check(landed && g.hull === g.perf.hull, `autoland ${name}: ${landed ? 'landed' : 'not down'} hull ${g.hull | 0} fuel ${g.fuel | 0}`);
}
// Orbit autopilot, from a lopsided path.
for (const name of ['Harbor', 'Pip', 'Bellows', 'Tin']) {
  const g = new Game(2);
  g.levels.orbiter = 1; g.refit(); g.hazards = () => {};
  inOrbit(g, name, 1.7);
  g.ship.vx += 6; g.ship.vy *= 0.75; g.ship.path = null;
  g.toggleAuto('orbit');
  run(g, 40, idle, () => !g.auto);
  check(!g.over && orbitElements(g.ship, find(g, name)).stable, `orbit autopilot ${name}`);
}
// Fly out to the jump line and jump, steering only by the navigator.
for (const seed of [1, 2, 3]) {
  const g = new Game(seed), nav = new Navigator();
  g.levels.jump = 1; g.levels.tank = 1; g.refit(); g.fuel = g.perf.tank;
  g.target = { type: 'system', id: '1,0' };
  let cue = null, t = 0;
  for (; t < 200 * 60 && !g.over && g.sys.id === '0,0'; t++) {
    updatePath(g); cue = nav.update(g, 2);
    const input = steer(g, cue);
    g.tick(1 / 120, input); g.tick(1 / 120, input);
  }
  check(g.sys.id === '1,0', `jump by navigator seed ${seed}: ${g.sys.name} after ${(t / 60) | 0}s, fuel ${g.fuel | 0} ${g.over?.cause ?? ''}`);
  if (g.sys.id === '1,0') { const hull = g.hull; run(g, 30); check(!g.over && g.hull === hull, 'arrival is safe while idle for 30 s'); }
}
// Every system within reach generates sanely; arrivals are safe.
{
  const g = new Game(11);
  let n = 0; const bad = [], kinds = new Set();
  for (let q = -4; q <= 4; q++) for (let r = -4; r <= 4; r++) {
    const s = g.system(q, r); n++; kinds.add(s.starType);
    if (!s.bodies.some((b) => b.station)) bad.push(`${s.name} has no station`);
    if (s.ring === 0) continue;
    const h = new Game(11);
    h.jump(h.system(q, r));
    run(h, 60);
    if (h.over || h.hull < h.perf.hull) bad.push(`${s.name} (${s.starType}) arrival: ${h.over?.cause ?? `hull ${h.hull | 0}`}`);
  }
  check(!bad.length, `${n} systems, star types ${[...kinds].join(' ')}: ${bad.slice(0, 6).join('; ') || 'all have stations and safe arrivals'}`);
}
// Story to the end, contracts in far systems, station trade, tug.
{
  const g = new Game(4);
  for (const id of Object.keys(UPGRADES)) g.levels[id] = UPGRADES[id].prices.length;
  g.refit(); g.fuel = g.perf.tank; g.hull = g.perf.hull;
  const seen = new Set();
  for (let i = 0; i < 60; i++) {
    const m = g.missions[0];
    seen.add(m.kind);
    const t = g.resolveTarget({ type: 'mission', id: m.id });
    if (!t) { check(false, `unresolvable ${m.kind}`); break; }
    if (m.sysId !== g.sys.id) g.jump(g.system(...m.sysId.split(',').map(Number)));
    g.complete(m);
  }
  check(g.echoes === 4 && g.missions.length >= 1, `60 missions chained; echoes ${g.echoes}; kinds ${[...seen].join(' ')}; score ${g.score}`);
}
{
  const g = new Game(6);
  g.money = 5000;
  g.buyUpgrade('tank'); g.buyUpgrade('hull');
  const rich = g.money;
  g.sellUpgrade('tank');
  check(g.money > rich && g.perf.tank === 900 && g.perf.hull === 145, 'buy and sell upgrades');
  g.money = 10; g.fuel = 0; inOrbit(g, 'Rust');
  g.callTug();
  check(!!g.ship.landed && g.fuel > 200 && g.debt === 140 && g.money === 0, `tug: debt ${g.debt}`);
  g.earn(500);
  check(g.debt === 0 && g.money === 360 && g.score === 500, 'debt is repaid from earnings and score counts all');
  check(g.stationJobs().length === 3, 'three jobs on offer');
  g.acceptJob(g.stationJobs()[0]);
  g.cycleMission();
  check(g.missions.length === 2 && g.target.id === g.missions[1].id, 'accept a job and Tab to it');
}
// Rendezvous: match an object and collect it.
{
  const g = new Game(8);
  const m = g.missions[0];
  g.mainCount = 3; g.missions.length = 0; g.addMain();
  const echo = g.missions[0]; g.target = { type: 'mission', id: echo.id };
  const o = g.sys.objects.find((x) => x.id === echo.object);
  const s = g.sys.objectAt(o, g.ship.t);
  g.ship.placeFlying(s.x + 30, s.y, s.vx, s.vy); g.hazards = () => {};
  run(g, 4);
  check(g.echoes === 1 && !!m, 'echo rendezvous completes');
}
process.exit(failures ? 1 : 0);
