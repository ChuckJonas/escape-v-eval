// Interstellar escape: skip to the jump mission, put the ship on a fast outbound
// trajectory, watch the countdown, the cruise and the arrival flyby.
module.exports = async ({ page, shot, wait, evalg, mobile, key }) => {
  if (mobile) await page.tap('#launch'); else await page.click('#launch');
  await wait(600);
  for (let i = 0; i < 4; i++) await evalg(() => { const g = EV.app.game; g.missions.complete(g.missions.active.find((m) => m.main)); });
  await wait(400);
  const T = await evalg(() => { const g = EV.app.game, T = g.rs.target; return { name: T.name, dir: T.dir, req: T.req, ly: T.ly, isSystem: T.isSystem, main: g.missions.active.find((m) => m.main).title }; });
  console.log('target:', JSON.stringify(T));
  await shot('target');
  await evalg((T) => {
    const g = EV.app.game, sim = g.sim, ship = g.ship, st = ship.st;
    const r = g.sys.radius * 1.02, mu = g.sys.muCentral;
    const v = Math.sqrt((T.req * 1.3) ** 2 + 2 * mu / r);
    const a = T.dir + 0.12;
    st.x = r * Math.cos(a); st.y = r * Math.sin(a); st.vx = v * Math.cos(a); st.vy = v * Math.sin(a);
    const acc = sim.world.accel(st.x, st.y, sim.n, {});
    st.gx = acc.ax; st.gy = acc.ay; st.dom = acc.dom; st.planet = acc.planet;
    ship.landed = null; ship.angle = a; ship.prev.x = st.x; ship.prev.y = st.y; ship.prev.angle = a;
    sim.pred.reset(st, sim.n); g.cam.initialized = false;
  }, T);
  await wait(1200);
  await shot('countdown');
  console.log('escape:', JSON.stringify(await evalg(() => ({ e: EV.app.game.escape, alert: document.getElementById('alert').textContent, obj: document.getElementById('objective').textContent.replace(/\s+/g, ' ') }))));
  await wait(2600);
  await shot('cruise');
  console.log('state:', await evalg(() => EV.app.game.state));
  await wait(7600);
  await shot('arrival');
  const arr = await evalg(() => {
    const g = EV.app.game;
    return { state: g.state, sys: g.sys.name, type: g.sys.star, depth: g.sys.depth, bodies: g.sys.bodies.length, planets: g.sys.planets.length, stations: g.sys.stations.length, belts: g.sys.belts.length,
      main: g.missions.active.map((m) => m.title), target: g.target, impact: !!(g.A && g.A.impact), speed: document.getElementById('f-spd').textContent, alt: document.getElementById('f-alt').textContent, near: document.getElementById('f-near').textContent };
  });
  console.log('arrival:', JSON.stringify(arr));
  await wait(6000);
  await shot('arrival2');
  await page.keyboard.down('KeyV'); await wait(1000); await shot('arrival-sys'); await page.keyboard.up('KeyV');
  await page.keyboard.press('KeyT'); await wait(400); await shot('arrival-map'); await page.keyboard.press('Escape');
};
