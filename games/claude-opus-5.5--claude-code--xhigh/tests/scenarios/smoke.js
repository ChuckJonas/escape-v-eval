module.exports = async ({ page, shot, wait, key, evalg, mobile }) => {
  await shot('0-title');
  if (mobile) await page.tap('#launch'); else await page.click('#launch');
  await wait(1500);
  await shot('1-start');
  const info = await evalg(() => {
    const g = EV.app.game;
    return { state: g.state, sys: g.sys.name, landed: !!g.ship.landed, target: g.target, missions: g.missions.active.map((m) => m.title) };
  });
  console.log(JSON.stringify(info));
  // take off
  await page.keyboard.down('Space');
  await wait(1800);
  await shot('2-burn');
  await page.keyboard.up('Space');
  await wait(1500);
  await shot('3-coast');
  const info2 = await evalg(() => {
    const g = EV.app.game;
    return { landed: !!g.ship.landed, alt: g.nearAlt, fuel: g.ship.fuel, n: g.sim.n, predLen: g.sim.pred.len, impact: g.A.impact && g.A.tImpact, dead: g.ship.dead };
  });
  console.log(JSON.stringify(info2));
};
