/** Stamps for the album: one for every world the courier has landed on. */
import { WHALE_STAMP } from '../game/run.ts';
import type { Universe } from '../universe/universe.ts';
import { h } from './dom.ts';
import { icon } from './icons.ts';

export function stamp(universe: Universe, id: string): HTMLElement {
  if (id === WHALE_STAMP) {
    return h('div', { class: 'stamp whale' }, h('i', {}, icon('whale')), h('b', {}, 'Whale'), h('span', {}, 'the currents'));
  }
  const body = universe.body(id);
  const { base, light, dark, accent } = body.palette;
  const system = universe.systemById(id.split('/')[0]!);
  return h('div', { class: 'stamp', style: `--base:${base};--light:${light};--dark:${dark};--accent:${accent}` },
    h('i', { class: body.kind }), h('b', {}, body.name), h('span', {}, system.name));
}
