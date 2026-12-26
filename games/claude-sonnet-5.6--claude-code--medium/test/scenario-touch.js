// Flies on a phone using only real touch events, including two thumbs at once.
export default async (p) => {
  await p.tap('#sheet .primary');
  const at = async (s) => { const c = await p.center(s); return { x: c.x, y: c.y }; };
  const engine = await at('#t-thrust'), right = await at('[data-hold="right"]'), warp = await at('[data-hold="warp"]');
  const state = () => p.eval(`(()=>{const g=escapeV.game;return JSON.stringify({landed:!!g.ship.landed,power:+g.ship.power.toFixed(2),angle:+(g.ship.angle*57.3).toFixed(0),omega:+g.ship.omega.toFixed(2),stab:g.stab,warp:g.warp,alt:g.ship.relative().alt|0,fuel:g.fuel|0})})()`);
  await p.touch('touchStart', [{ ...engine, id: 1 }]); await p.wait(900); console.log('engine held   ', await state());
  await p.touch('touchStart', [{ ...engine, id: 1 }, { ...right, id: 2 }]); await p.wait(300); console.log('plus turn     ', await state());
  await p.touch('touchEnd', [{ ...engine, id: 1 }]); await p.wait(500); console.log('turn released ', await state());
  await p.touch('touchEnd', []); await p.wait(600); console.log('all released  ', await state());
  await p.shot('390-touch');
  await p.tap('#t-stab'); console.log('stab toggled  ', await state());
  await p.touch('touchStart', [{ ...warp, id: 3 }]); await p.wait(200); console.log('warp held     ', await state()); await p.touch('touchEnd', []); await p.wait(100);
  console.log('warp released ', await state());
  // Pinch on the canvas.
  const z = () => p.eval('escapeV.camera.scale.toFixed(3) + " " + (escapeV.camera.manual===null?"auto":"manual")');
  console.log('zoom', await z());
  await p.touch('touchStart', [{ x: 120, y: 330, id: 1 }, { x: 280, y: 330, id: 2 }]);
  for (let i = 1; i <= 8; i++) { await p.touch('touchMove', [{ x: 120 + i * 8, y: 330, id: 1 }, { x: 280 - i * 8, y: 330, id: 2 }]); await p.wait(30); }
  await p.touch('touchEnd', []); await p.wait(500);
  console.log('pinched in->', await z());
  await p.tap('[data-action="next"]'); await p.tap('[data-action="map"]'); await p.shot('390-touchmap');
  console.log('menu', await p.eval('escapeV.menus.open'));
};
