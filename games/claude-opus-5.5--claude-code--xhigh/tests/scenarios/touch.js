// Touch controls on a phone: engine hold, turn buttons, STAB toggle, WARP hold, pinch zoom.
module.exports = async ({ page, shot, wait, evalg }) => {
  const cdp = await page.target().createCDPSession();
  const center = async (sel) => evalg((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, sel);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: i + 1 })) });
  const hold = async (sel, ms) => { const c = await center(sel); await touch('touchStart', [c]); await wait(ms); await touch('touchEnd', []); };
  const state = () => evalg(() => { const g = EV.app.game, s = g.ship; return { landed: !!s.landed, power: +s.power.toFixed(2), omega: +s.omega.toFixed(2), stab: s.stab, warp: g.warp, scale: +g.cam.scale.toFixed(3), alt: document.getElementById('f-alt').textContent }; });
  await page.tap('#launch');
  await wait(800);
  console.log('start', JSON.stringify(await state()));
  // warp hold
  const w = await center('[data-hold="warp"]');
  await touch('touchStart', [w]); await wait(1200);
  console.log('warp held', JSON.stringify(await state()));
  await touch('touchEnd', []); await wait(600);
  console.log('warp released', JSON.stringify(await state()));
  // pinch out in the middle of the screen
  const s0 = (await state()).scale;
  await touch('touchStart', [{ x: 180, y: 380 }, { x: 210, y: 380 }]);
  for (let k = 1; k <= 10; k++) { await touch('touchMove', [{ x: 180 - k * 8, y: 380 }, { x: 210 + k * 8, y: 380 }]); await wait(30); }
  await touch('touchEnd', []); await wait(400);
  const s1 = (await state()).scale;
  console.log('pinch out scale', s0, '->', s1);
  await shot('pinched');
  // pinch in
  await touch('touchStart', [{ x: 100, y: 380 }, { x: 290, y: 380 }]);
  for (let k = 1; k <= 10; k++) { await touch('touchMove', [{ x: 100 + k * 8, y: 380 }, { x: 290 - k * 8, y: 380 }]); await wait(30); }
  await touch('touchEnd', []); await wait(400);
  console.log('pinch in scale ->', (await state()).scale);
  // engine: hold 1.2 s
  const e = await center('[data-hold="engine"]');
    await touch('touchStart', [e]); await wait(1200);
  console.log('engine held', JSON.stringify(await state()));
  await shot('engine');
  await touch('touchEnd', []); await wait(100);
  console.log('engine released', JSON.stringify(await state()));
  // turn left (CCW) for 0.4 s, check omega > 0 right after, then stabilizer stops it
  const l = await center('[data-hold="left"]');
  await touch('touchStart', [l]); await wait(400);
  console.log('left held', JSON.stringify(await state()));
  await touch('touchEnd', []); await wait(900);
  console.log('left released (stab)', JSON.stringify(await state()));
  // stabilizer toggle
  await hold('[data-press="stab"]', 80); await wait(100);
  console.log('stab tapped', JSON.stringify(await state()));
  await hold('[data-press="stab"]', 80); await wait(100);
  console.log('stab tapped again', JSON.stringify(await state()));
  // engine + turn at the same time (two thumbs)
  const r = await center('[data-hold="right"]');
  await touch('touchStart', [e]); await wait(50); await touch('touchMove', [e, r]); await touch('touchStart', [e, r]); await wait(500);
  console.log('engine+right', JSON.stringify(await state()));
  await touch('touchEnd', []); await wait(1500);
  // SYS hold
  const sv = await center('[data-hold="sysView"]');
  await touch('touchStart', [sv]); await wait(900); await shot('sysview');
  await touch('touchEnd', []);
  // map
  await hold('[data-press="map"]', 80); await wait(500); await shot('map');
};
