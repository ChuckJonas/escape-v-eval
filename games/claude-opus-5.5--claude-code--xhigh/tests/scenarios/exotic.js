// Visits generated systems of each star type, shows the whole system and a close pass by the star.
const bot = require('./botlib');
module.exports = async ({ page, shot, wait, evalg }) => {
  await page.click('#launch');
  await wait(500);
  await evalg(() => EV.app.hud.clearMessages());
  const found = await evalg(() => {
    const g = EV.app.game, out = {};
    for (let r = 1; r < 14 && Object.keys(out).length < 7; r++) {
      for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) {
        const d = g.galaxy.cell(x, y);
        if (d && !out[d.type]) out[d.type] = { x, y };
      }
    }
    return out;
  });
  console.log('types found:', JSON.stringify(found));
  for (const type of ['binary', 'pulsar', 'blackhole', 'red', 'blue', 'white']) {
    const c = found[type];
    if (!c) { console.log('missing', type); continue; }
    const info = await evalg((c) => {
      const g = EV.app.game;
      g.enterSystem(g.galaxy.cell(c.x, c.y), { vinf: 60 });
      g.ship.hull = g.ship.stats.hullMax;
      const s = g.sys;
      return { name: s.name, type: s.star, depth: +s.depth.toFixed(2), danger: g.sysDesc.danger, planets: s.planets.map((i) => s.bodies[i].type + '/' + s.bodies[i].children.length), belts: s.belts.length, stations: s.stations.length, edgeR: Math.round(s.edgeR) };
    }, c);
    console.log(type, JSON.stringify(info));
    await wait(400);
    await page.keyboard.down('KeyV'); await wait(1100); await shot(type + '-sys'); await page.keyboard.up('KeyV');
    // drift close to the (first) star
    await evalg(() => {
      const g = EV.app.game, sim = g.sim, ship = g.ship, st = ship.st, H = EV.CFG.H;
      const si = g.sys.stars[0], b = g.sys.bodies[si];
      const P = EV.Physics.bodiesAt(g.sys, sim.n * H);
      const r = (b.heatR || b.R * 3) * 0.9, a = 0.7;
      const v = Math.sqrt(g.sys.muCentral / r) * 1.0;
      st.x = P.x[si] + r * Math.cos(a); st.y = P.y[si] + r * Math.sin(a);
      st.vx = P.vx[si] - v * Math.sin(a); st.vy = P.vy[si] + v * Math.cos(a);
      const acc = sim.world.accel(st.x, st.y, sim.n, {});
      st.gx = acc.ax; st.gy = acc.ay; st.dom = acc.dom; st.planet = acc.planet;
      ship.landed = null; ship.prev.x = st.x; ship.prev.y = st.y;
      sim.pred.reset(st, sim.n); g.cam.initialized = false;
    });
    await wait(1500);
    await shot(type + '-star');
    console.log('  near star:', JSON.stringify(await evalg(() => { const s = EV.app.game.ship; return { hull: +s.hull.toFixed(1), heat: +s.heat.toFixed(2), rad: s.rad, dead: s.dead, chips: document.getElementById('c-heat').textContent + ' ' + document.getElementById('c-rad').textContent }; })));
    if (await evalg(() => EV.app.game.ship.dead)) { console.log('  (died, stop)'); break; }
  }
};
