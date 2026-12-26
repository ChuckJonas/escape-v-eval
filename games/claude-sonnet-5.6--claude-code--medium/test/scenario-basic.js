export default async (p) => {
  await p.shot(`${p.size[0]}-title`);
  await p.tap('#sheet .primary');
  await p.wait(2500);
  await p.shot(`${p.size[0]}-start`);
  await p.key('Space', true); await p.wait(1300); await p.shot(`${p.size[0]}-lift`); await p.key('Space', false);
  await p.wait(300);
  await p.shot(`${p.size[0]}-after`);
  console.log(await p.eval(`JSON.stringify({landed:!!escapeV.game.ship.landed, alt:escapeV.game.ship.relative().alt, cue:escapeV.cue?.phase, scale:escapeV.camera.scale, area:escapeV.camera.area})`));
};
