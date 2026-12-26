/** The controls for thumbs. Hold buttons carry `data-hold`, which `Controls` listens for. */
import type { HoldAction, TapAction } from '../input/controls.ts';
import { h } from './dom.ts';
import { icon, type IconName } from './icons.ts';

function hold(action: HoldAction, name: IconName | null, label: string, className = ''): HTMLElement {
  const el = h('button', { type: 'button', class: `pad ${className}`, 'data-hold': action, 'aria-label': label }, h('span', {}, label));
  if (name) el.prepend(icon(name));
  return el;
}

export function touchPads(onTap: (action: TapAction) => void): HTMLElement {
  const stabilizer = h('button', { type: 'button', class: 'pad small', 'aria-label': 'Stabilizer', onclick: () => onTap('stabilizer') }, h('span', {}, 'STAB'));
  stabilizer.prepend(icon('stabilizer'));
  return h('section', { class: 'pads', 'aria-label': 'Controls' },
    h('div', { class: 'thumb', 'data-pad': 'turn' },
      hold('prograde', 'prograde', 'PRO', 'small'), hold('retrograde', 'retrograde', 'RETRO', 'small'),
      hold('left', 'left', 'LEFT', 'turn'), hold('right', 'right', 'RIGHT', 'turn')),
    h('div', { class: 'middle' }, stabilizer, hold('system', 'system', 'SYSTEM', 'small')),
    h('div', { class: 'thumb right' }, hold('warp', 'warp', 'WARP', 'wide'), hold('engine', null, 'ENGINE', 'engine')));
}
