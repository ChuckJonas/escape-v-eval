// Frame time and input behaviour in the real browser, plus a landscape phone shot.
export default async (p) => {
  await p.tap('#sheet .primary');
  const measure = () => p.eval(`new Promise((res)=>{const d=[];let last=performance.now();function f(t){d.push(t-last);last=t;d.length<180?requestAnimationFrame(f):(d.sort((a,b)=>a-b),res('median '+d[90].toFixed(1)+' ms, 95th '+d[171].toFixed(1)+' ms'))}requestAnimationFrame(f)})`);
  console.log('landed        ', await measure());
  await p.eval(`(()=>{const g=escapeV.game; g.levels.nav=2; g.refit(); g.ship.placeFlying(2600,-2400,70,40); g.target={type:'body',sysId:g.sys.id,index:g.sys.bodies.findIndex(b=>b.name==='Oriel')};})()`);
  console.log('cruise, search', await measure());
  await p.key('Space', true); console.log('thrusting     ', await measure()); await p.key('Space', false);
  await p.eval(`(()=>{const g=escapeV.game; const s=g.sys; const d=s.objects[0]; g.levels.jump=3; g.refit(); g.jump(g.system(2,0));})()`);
  await p.wait(500);
  console.log('far system    ', await measure());
  await p.shot(`${p.size[0]}-perf`);
};
