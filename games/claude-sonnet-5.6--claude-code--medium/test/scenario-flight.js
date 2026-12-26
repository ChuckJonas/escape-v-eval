// Plays the opening with real input events: the in-page pilot presses keys or
// touches buttons according to the navigator cue, as a new player would.
export default async (p) => {
  const tag = p.size[0];
  await p.tap('#sheet .primary');
  await p.eval(`(async()=>{
    const { steer } = await import('./test/pilot.js');
    window.pilot = setInterval(() => steer(window.escapeV), 33);
  })()`);
  for (let i = 1; i <= 16; i++) {
    await p.wait(2500);
    await p.shot(`${tag}-f${String(i).padStart(2, '0')}`);
    console.log(i, await p.eval(`(()=>{const g=escapeV.game,r=g.ship.relative();return [g.missions[0].title, escapeV.cue?.phase, g.sys.bodies[g.ship.dom].name, 'alt', r.alt|0, 'v', r.speed|0, 'hull', g.hull|0, 'fuel', g.fuel|0, g.over?.cause||''].join(' ')})()`));
  }
};
