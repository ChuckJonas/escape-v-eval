// Title, pause/help and map screens; plus a frame-rate independence check.
module.exports = async ({ page, shot, wait, evalg, mobile }) => {
  await shot('title');
  if (mobile) await page.tap('#launch'); else await page.click('#launch');
  await wait(600);
  if (mobile) await page.tap('[data-press="pause"]'); else await page.keyboard.press('Escape');
  await wait(400);
  await shot('pause');
  await evalg(() => { const b = document.getElementById('overlay-box'); b.scrollTop = b.scrollHeight * 0.45; });
  await wait(200);
  await shot('pause-help');
  await evalg(() => { const b = document.getElementById('overlay-box'); b.scrollTop = b.scrollHeight; });
  await wait(200);
  await shot('pause-help2');
  if (mobile) await page.tap('#overlay .close').catch(async () => { await page.keyboard.press('Escape'); }); else await page.keyboard.press('Escape');
  await wait(300);
  if (mobile) await page.tap('[data-press="map"]'); else await page.keyboard.press('KeyT');
  await wait(500);
  await shot('map');
  await evalg(() => { const b = document.getElementById('overlay-box'); b.scrollTop = b.scrollHeight; });
  await wait(200);
  await shot('map-bottom');
  // frame-rate independence: same 3 s of thrust + turn at 30 fps and 240 fps
  const res = await evalg(() => {
    const g = EV.app.game;
    g.app.ui.closeAll();
    const run = (fps) => {
      g.newRun();
      g.app.ui.closeAll();
      g.app.hud.clearMessages();
      const hold = EV.app.input.hold;
      const n = Math.round(3 * fps);
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / fps; hold.engine = true; hold.left = t >= 0.5 && t < 1.0;
        g.frame(1 / fps);
      }
      hold.engine = false; hold.left = false;
      const st = g.ship.st, b = g.sys.bodies[g.sys.home.planet];
      return { x: st.x - g.P.x[b.i], y: st.y - g.P.y[b.i], ang: g.ship.angle, fuel: g.ship.fuel, n: g.sim.n };
    };
    // same seed for both runs
    const origRandom = Math.random;
    let seed = 7; Math.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const a = run(30);
    seed = 7;
    const b = run(240);
    Math.random = origRandom;
    return { a, b };
  });
  console.log('30fps :', JSON.stringify(res.a));
  console.log('240fps:', JSON.stringify(res.b));
};
