// Headless check of how well the landing cue works: reports every touchdown.
import { play } from './bot.js';
import { Game } from '../js/game/game.js';
import { wrapAngle } from '../js/util.js';
const orig = Game.prototype.contact;
Game.prototype.contact = function (hit) {
  if (hit.kind === 'body' && this.ship.t - (this.ship.tookOffAt ?? 0) > 1.5) {
    const tilt = Math.abs(wrapAngle(this.ship.angle - Math.atan2(hit.ny, hit.nx))) * 180 / Math.PI;
    console.log(`  hit ${this.sys.bodies[hit.index].name} vn=${hit.vn.toFixed(1)} vt=${hit.vt.toFixed(1)} tilt=${tilt.toFixed(0)}`);
  }
  orig.call(this, hit);
};
for (const seed of [1, 2, 3, 4, 5]) {
  const r = play(seed, 5, { verbose: false });
  console.log(seed, { mains: r.mains, over: r.over?.cause, score: r.game.score, tugs: r.tugs, hull: r.game.hull | 0 });
}
