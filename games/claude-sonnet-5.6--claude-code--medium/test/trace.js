import { Game, settings } from '../js/game/game.js';
import { Navigator } from '../js/guide/navigator.js';
import { steer } from './bot.js';
settings.story = false;
const game = new Game(Number(process.argv[2] || 1)), nav = new Navigator(), dt = 1 / 60;
for (let i = 0; i < 5000 && !game.over; i++) {
  const cue = nav.update(game, 2), input = steer(game, cue); if (game.mainCount >= 1 && i % 40 === 0) console.log(game.sys.bodies[game.ship.dom].name, cue?.phase, game.ship.relative().alt | 0, game.ship.relative().speed | 0, game.ship.path?.impact ? (game.ship.path.impact.t - game.ship.t).toFixed(1) : "-", game.fuel|0);
  game.tick(dt, input);
  if (i % 20 === 0 && game.mainCount < 0) {
    const r = game.ship.relative();
    console.log((i * dt).toFixed(1), cue?.phase, cue?.burn ? 'B' : '-', 'alt', r.alt.toFixed(0), 'vr', r.vr.toFixed(1), 'vt', r.vt.toFixed(1), 'head', (game.ship.angle * 57.3).toFixed(0), 'cue', (cue?.angle * 57.3).toFixed(0), 'pw', game.ship.power.toFixed(1));
  }
}
