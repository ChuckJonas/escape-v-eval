// Visits every screen and takes a picture of each.
export default async (p) => {
  const tag = p.size[0];
  const phone = p.size[3];
  await p.tap('#sheet .primary');
  await p.wait(400);
  if (phone) await p.tap('#dialogue'); else await p.press('KeyX');
  // Put the ship in a mid-flight state.
  await p.eval(`(()=>{const g=escapeV.game,s=g.sys,h=s.bodies.findIndex(b=>b.name==='Harbor'),b=s.body(h,g.ship.t);
    g.ship.placeFlying(b.x+300,b.y,b.vx+5,b.vy-52); g.tookOff=true; g.levels.nav=1; g.levels.autoland=1; g.levels.orbiter=1; g.refit();
    g.mainCount=1; g.missions.length=0; g.addMain(); g.target={type:'mission',id:g.missions[0].id};})()`);
  await p.wait(3500);
  await p.shot(`${tag}-s1-flight`);
  if (phone) {
    const c = await p.center('[data-hold="system"]');
    await p.touch('touchStart', [{ x: c.x, y: c.y, id: 1 }]); await p.wait(900); await p.shot(`${tag}-s2-system`); await p.touch('touchEnd', []);
    await p.tap('[data-action="map"]');
  } else {
    await p.key('KeyV', true); await p.wait(900); await p.shot(`${tag}-s2-system`); await p.key('KeyV', false);
    await p.press('KeyT');
  }
  await p.wait(300);
  await p.shot(`${tag}-s3-map`);
  await p.eval(`document.querySelector('#sheet').scrollTop = 620`);
  await p.shot(`${tag}-s3b-map`);
  await p.eval(`escapeV.menus.close()`);
  await p.eval(`(()=>{const g=escapeV.game,h=g.sys.bodies.findIndex(b=>b.name==='Harbor'); g.ship.placeLanded(h,-1.2); g.money=2400; g.fuel=420; g.hull=61;})()`);
  await p.wait(600);
  if (phone) await p.tap('#t-station'); else await p.press('Enter');
  await p.wait(300);
  await p.shot(`${tag}-s4-station`);
  await p.eval(`[...document.querySelectorAll('.tabs button')].find(b=>b.textContent==='Upgrades').click()`);
  await p.shot(`${tag}-s5-upgrades`);
  await p.eval(`[...document.querySelectorAll('.tabs button')].find(b=>b.textContent==='Jobs').click()`);
  await p.shot(`${tag}-s6-jobs`);
  await p.eval(`escapeV.menus.close()`);
  if (phone) await p.tap('[data-action="pause"]'); else await p.press('Escape');
  await p.shot(`${tag}-s7-pause`);
  await p.eval(`escapeV.menus.close()`);
  // Far away on a long coast: inset, edge arrow and primary guidance.
  await p.eval(`(()=>{const g=escapeV.game; g.ship.placeFlying(2600,-2400,70,40); g.target={type:'body',sysId:g.sys.id,index:g.sys.bodies.findIndex(b=>b.name==='Bellows')};})()`);
  await p.wait(4000);
  await p.shot(`${tag}-s8-deep`);
  // Another star system (a black hole, if the run has one nearby).
  console.log(await p.eval(`(()=>{const g=escapeV.game; g.levels.jump=3; g.refit(); g.fuel=g.perf.tank;
    let dest; for(let q=-4;q<=4&&!dest;q++)for(let r=-4;r<=4;r++){const s=g.system(q,r); if(s.starType==='blackhole'){dest=s;break;}}
    g.jump(dest); return dest.name+' '+dest.ring})()`));
  await p.wait(3000);
  await p.shot(`${tag}-s9-blackhole`);
  if (phone) { const c = await p.center('[data-hold="system"]'); await p.touch('touchStart', [{ x: c.x, y: c.y, id: 1 }]); await p.wait(900); await p.shot(`${tag}-s10-farsystem`); await p.touch('touchEnd', []); }
  else { await p.key('KeyV', true); await p.wait(900); await p.shot(`${tag}-s10-farsystem`); await p.key('KeyV', false); }
  await p.eval(`escapeV.game.damage(1e9,'Test of the end screen')`);
  await p.wait(2800);
  await p.shot(`${tag}-s11-end`);
  // No key may start a new run.
  for (const k of ['Enter', 'Space', 'Escape', 'Tab', 'Enter', 'Space']) await p.press(k);
  console.log('after keys, still over:', await p.eval(`!!escapeV.game.over && escapeV.menus.open`));
  await p.tap('#sheet .primary');
  console.log('after button, new run:', await p.eval(`!escapeV.game.over && !escapeV.menus.open && escapeV.game.score === 0`));
};
