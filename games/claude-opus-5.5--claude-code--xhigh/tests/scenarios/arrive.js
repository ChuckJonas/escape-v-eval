// Arrival: jump straight to a neighbour system and watch the flyby set-up.
module.exports = async ({ page, shot, wait, evalg }) => {
  await page.click('#launch');
  await wait(500);
  await evalg(() => { EV.app.hud.clearMessages(); });
  const info = await evalg(() => {
    const g = EV.app.game;
    const nb = g.galaxy.neighbors(g.sysDesc, 2.7);
    g.enterSystem(nb[0].desc, { vinf: 90 });
    return { sys: g.sys.name, gw: g.sys.bodies[g.sys.gateway].name };
  });
  console.log(JSON.stringify(info));
  for (const t of [300, 3000, 10000, 20000]) {
    await wait(t === 300 ? 300 : t - 3000 > 0 ? 7000 : 2700);
    await shot('t' + t);
    console.log(t, JSON.stringify(await evalg(() => { const g = EV.app.game; return { dom: g.ship.st.dom, spd: document.getElementById('f-spd').textContent + ' ' + document.getElementById('f-ref').textContent, orb: document.getElementById('f-orb').textContent, zoom: g.cam.scale.toFixed(3) }; })));
  }
};
