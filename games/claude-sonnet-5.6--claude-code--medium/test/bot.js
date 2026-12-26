// Headless playtest: a bot that only does what the on-screen cue says, through the
// same inputs a player has. Usage: node test/bot.js [seed] [minutes]
import { Game, settings } from '../js/game/game.js';
import { Navigator } from '../js/guide/navigator.js';
import { wrapAngle } from '../js/util.js';
import { updatePath } from '../js/view/guidance.js';

export function steer(game, cue) {
  const ship = game.ship, input = { turn: 0, hold: 0, thrust: false, warp: false };
  if (!cue) return input;
  if (cue.coast) {
    if (cue.phase === 'LAND') {
      const off = wrapAngle(cue.angle - ship.angle);
      if (Math.abs(off) > 0.08 && ship.omega * Math.sign(off) < Math.min(2, Math.abs(off) * 3)) input.turn = Math.sign(off);
    } else if (cue.phase === 'ON COURSE' && !(ship.path?.impact && ship.path.impact.t - ship.t < 12)) input.warp = true;
    return input;
  }
  if (cue.angle === undefined) return input;
  const err = wrapAngle(cue.angle - ship.angle);
  if (ship.landed) { input.thrust = true; return input; }
  const want = Math.sign(err) * Math.min(3.2, Math.sqrt(10 * Math.abs(err)));
  if (Math.abs(err) > 0.05) input.turn = Math.sign(want - ship.omega) === Math.sign(err) ? Math.sign(err) : 0;
  input.thrust = !!cue.burn && Math.abs(err) < 0.16;
  return input;
}

export function play(seed, minutes, { verbose = true, cheat = null } = {}) {
  settings.story = false;
  const game = new Game(seed), nav = new Navigator();
  cheat?.(game);
  const dt = 1 / 60;
  let cue = null, seen = '', lastLog = 0, done = 0;
  const tail = [];
  for (let i = 0; i < minutes * 3600 && !game.over; i++) {
    updatePath(game); // the game draws (and so refreshes) the path every frame
    cue = nav.update(game, 2);
    const input = steer(game, cue);
    game.tick(dt / 2, input); game.tick(dt / 2, input);
    if (i % 30 === 0 && !game.over) {
      const r = game.ship.relative(), imp = game.ship.path?.impact;
      tail.push(`${game.sys.bodies[game.ship.dom].name} ${cue?.phase} ${cue?.burn ? 'B' : '-'} alt=${r.alt | 0} vr=${r.vr | 0} vt=${r.vt | 0} impact=${imp ? (imp.t - game.ship.t).toFixed(1) : '-'} tgt=${game.resolveTarget()?.name}`);
      if (tail.length > 24) tail.shift();
    }
    for (const t of game.toasts) if (verbose) console.log(`  [${(i * dt).toFixed(0)}s] ${t.text}`);
    game.toasts.length = 0; game.sounds.length = 0;
    const m = game.missions[0];
    if (m.title !== seen) { seen = m.title; if (verbose) console.log(`[${(i * dt).toFixed(0)}s] mission: ${m.title} (${m.kind}) fuel ${game.fuel | 0} hull ${game.hull | 0}`); }
    if (verbose && i * dt - lastLog > 30) {
      lastLog = i * dt;
      const r = game.ship.relative(), t = game.resolveTarget();
      const p = t.at(game.ship.t);
      console.log(`    .. ${cue?.phase} dom=${game.sys.bodies[game.ship.dom].name} alt=${r.alt | 0} v=${r.speed | 0} dist=${Math.hypot(p.x - game.ship.x, p.y - game.ship.y) | 0} fuel=${game.fuel | 0}`);
    }
    if (game.ship.landed && game.station) { if (game.fuel < game.perf.tank * 0.9) game.buyFuel(); if (game.hull < game.perf.hull) game.repair(); }
    if (game.canCallTug && game.fuel <= 1) { done++; game.callTug(); }
  }
  if (game.over && globalThis.process?.env.TAIL) console.log(tail.join('\n'));
  return { game, mains: game.mainCount, over: game.over, tugs: done };
}

if (globalThis.process?.argv[1]?.endsWith('bot.js')) {
  const r = play(Number(process.argv[2] || 1), Number(process.argv[3] || 6));
  console.log({ mains: r.mains, over: r.over?.cause, score: r.game.score, money: r.game.money | 0, tugs: r.tugs });
}
