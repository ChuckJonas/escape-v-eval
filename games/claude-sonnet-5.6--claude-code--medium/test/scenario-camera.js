export default async (p) => {
  await p.tap('#sheet .primary');
  await p.eval(`(()=>{const g=escapeV.game,s=g.sys,h=s.bodies.findIndex(b=>b.name==='Harbor'),b=s.body(h,g.ship.t);
    g.ship.placeFlying(b.x+300,b.y,b.vx+5,b.vy-52); g.mainCount=1; g.missions.length=0; g.addMain(); g.target={type:'mission',id:g.missions[0].id};})()`);
  for (let i = 0; i < 8; i++) {
    await p.wait(700);
    console.log(await p.eval(`(()=>{const c=escapeV.camera,g=escapeV.game,t=g.resolveTarget(),q=t.at(g.ship.t);
      return JSON.stringify({ship:[c.sx(g.ship.x)|0,c.sy(g.ship.y)|0],tgt:[c.sx(q.x)|0,c.sy(q.y)|0],scale:c.scale.toFixed(2),auto:c.auto.toFixed(2),area:c.area,close:c.close,t:g.ship.t.toFixed(1),alt:g.ship.relative().alt|0})})()`));
  }
};
