// Browser-side test pilot: drives the real keyboard handlers from the navigator cue.
import { steer as decide } from './bot.js';
const down = new Set();
function hold(code, on) {
  if (on === down.has(code)) return;
  down[on ? 'add' : 'delete'](code);
  window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code }));
}
export function steer(api) {
  if (api.menus.open) return;
  const input = decide(api.game, api.cue);
  hold('ArrowLeft', input.turn < 0);
  hold('ArrowRight', input.turn > 0);
  hold('ArrowDown', input.hold < 0);
  hold('Space', input.thrust);
  hold('KeyW', input.warp);
}
