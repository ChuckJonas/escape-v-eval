const { load, CORE } = require('./harness');
const EV = load(CORE);
const H = EV.CFG.H;
const gal = new EV.Universe.Galaxy(12345);
const home = EV.Universe.generateSystem(gal.cell(0, 0), 12345);
console.log('System', home.name, 'radius', home.radius.toFixed(0), 'edge', home.edgeR.toFixed(0));
for (const b of home.bodies) {
  const T = b.omega ? (2 * Math.PI / Math.abs(b.omega)) : 0;
  console.log(`${b.kind.padEnd(6)} ${b.name.padEnd(12)} R=${b.R.toFixed(0).padStart(4)} g=${b.g.toFixed(1).padStart(5)} dist=${b.dist.toFixed(0).padStart(6)} T=${T.toFixed(0).padStart(4)}s soi=${b.soi.toFixed(0)} v=${(Math.abs(b.omega)*b.dist).toFixed(0)} st=${b.stations.length} sites=${b.sites.length}`);
}
// --- 1. orbit stability around home planet and moon
function orbitTest(bi, alt, orbits) {
  const ship = new EV.Ship([]);
  const sim = new EV.Sim(home, ship, 1000);
  const b = home.bodies[bi];
  const P = EV.Physics.bodiesAt(home, sim.t);
  const r = b.R + alt;
  const v = Math.sqrt(b.mu / r);
  ship.st.x = P.x[bi] + r; ship.st.y = P.y[bi];
  ship.st.vx = P.vx[bi]; ship.st.vy = P.vy[bi] + v;
  const g = sim.world.accel(ship.st.x, ship.st.y, sim.n, {});
  Object.assign(ship.st, { gx: g.ax, gy: g.ay, dom: g.dom, planet: g.planet });
  const T = 2 * Math.PI * Math.sqrt(r ** 3 / b.mu);
  let rmin = 1e9, rmax = 0;
  const steps = Math.round(orbits * T / H);
  const input = {};
  for (let k = 0; k < steps; k++) {
    sim.tick(input);
    const Q = EV.Physics.bodiesAt(home, sim.t);
    const d = Math.hypot(ship.st.x - Q.x[bi], ship.st.y - Q.y[bi]);
    rmin = Math.min(rmin, d); rmax = Math.max(rmax, d);
    if (ship.dead || ship.landed) { console.log('  ended', ship.dead, ship.landed); break; }
  }
  console.log(`orbit ${b.name} alt ${alt}: T=${T.toFixed(1)}s, ${orbits} orbits r in [${(rmin - r).toFixed(3)}, ${(rmax - r).toFixed(3)}]`);
}
orbitTest(home.home.planet, 40, 20);
orbitTest(home.home.moon, 25, 20);
orbitTest(home.home.giant, 200, 10);
orbitTest(home.home.planet, 600, 5);
// --- 2. prediction exactness
{
  const ship = new EV.Ship([]);
  const sim = new EV.Sim(home, ship, 5000);
  const bi = home.home.planet;
  const b = home.bodies[bi];
  const P = EV.Physics.bodiesAt(home, sim.t);
  const r = b.R + 60;
  ship.st.x = P.x[bi]; ship.st.y = P.y[bi] + r;
  ship.st.vx = P.vx[bi] - Math.sqrt(b.mu / r) * 1.25; ship.st.vy = P.vy[bi];
  const g = sim.world.accel(ship.st.x, ship.st.y, sim.n, {});
  Object.assign(ship.st, { gx: g.ax, gy: g.ay, dom: g.dom, planet: g.planet });
  sim.predict(100000);
  const n0 = sim.n, len = sim.pred.len;
  const px = sim.pred.px.slice(), py = sim.pred.py.slice();
  let maxErr = 0; let checked = 0;
  for (let k = 0; k < len - 1 && !ship.dead && !ship.landed; k++) {
    sim.tick({});
    if (k % 7 === 0) sim.predict(5);
    const i = sim.n % sim.pred.cap;
    maxErr = Math.max(maxErr, Math.abs(ship.st.x - px[i]), Math.abs(ship.st.y - py[i]));
    checked++;
  }
  console.log(`prediction: ${len} pts, checked ${checked}, max error ${maxErr}, version ${sim.pred.version}, impact`, sim.pred.impact && sim.pred.impact.body);
}
// --- 3. takeoff from every side of moving bodies
function takeoffTest(bi) {
  let bad = 0;
  const b = home.bodies[bi];
  for (let deg = 0; deg < 360; deg += 10) {
    for (const t0 of [0, 3000, 7777]) {
      const ship = new EV.Ship([]);
      const sim = new EV.Sim(home, ship, t0);
      ship.landOn(sim.world, bi, deg * Math.PI / 180, sim.n);
      let lifted = false, minAlt = 1e9;
      for (let k = 0; k < 240; k++) {
        sim.tick({ engine: true });
        if (!ship.landed) lifted = true;
        const ev = sim.events.find((e) => e.type === 'landed' || e.type === 'dead');
        if (ev) { bad++; console.log('  fail', b.name, deg, t0, ev); break; }
      }
      if (!lifted) { bad++; console.log('  no liftoff', b.name, deg); }
    }
  }
  console.log(`takeoff ${b.name}: ${bad} failures`);
}
for (const i of [home.home.planet, home.home.moon, home.home.inner, home.home.cold, ...home.bodies[home.home.giant].children]) takeoffTest(i);
// --- 4. gentle takeoff: slow power ramp and tilted
{
  let bad = 0;
  for (const bi of [home.home.moon, home.home.planet]) for (let deg = 0; deg < 360; deg += 30) {
    for (const tilt of [-0.6, 0.6]) {
      const ship = new EV.Ship([]);
      const sim = new EV.Sim(home, ship, 2000);
      ship.landOn(sim.world, bi, deg * Math.PI / 180, sim.n);
      for (let k = 0; k < 400; k++) {
        const engine = k % 3 !== 0; // stutter
        sim.tick({ engine, left: k < 30 && tilt > 0 && !ship.landed, right: k < 30 && tilt < 0 && !ship.landed });
        const ev = sim.events.find((e) => e.type === 'dead');
        if (ev) { bad++; console.log('  fail gentle', deg, ev); break; }
      }
    }
  }
  console.log('gentle/tilted takeoff failures:', bad);
}
