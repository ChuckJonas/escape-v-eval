/** One job, as a card. Used on the job board and on the map. */
import * as format from '../core/format.ts';
import type { Game } from '../game/game.ts';
import { currentStep, stepPlace, stepSystemId, type Mission } from '../game/missions.ts';
import { ringOf, parseSector } from '../universe/universe.ts';
import { motion } from '../core/math.ts';
import { h } from './dom.ts';

/** Distance to the next place of a job, in words. */
export function jobDistance(game: Game, mission: Mission): string {
  const step = currentStep(mission);
  const place = stepPlace(game.universe, step);
  const p = place.motion(game.flight.t, motion());
  const d = Math.max(0, Math.hypot(p.x - game.ship.x, p.y - game.ship.y) - place.radius);
  const [i, j] = parseSector(stepSystemId(step));
  const jumps = Math.abs(i - game.system.i) + Math.abs(j - game.system.j);
  return jumps > 0 ? `${jumps} jump${jumps > 1 ? 's' : ''}, ${format.distance(d)}` : format.distance(d);
}

/** Danger of the place, from one to five. Depends on where it is, never on the ship. */
export function danger(mission: Mission): number {
  const [i, j] = parseSector(stepSystemId(currentStep(mission)));
  const extra = ['dive', 'sundive', 'comet', 'finale'].includes(mission.kind) ? 1 : 0;
  return Math.min(5, 1 + ringOf(i, j) + extra);
}

export interface CardOptions {
  label: string;
  disabled?: boolean;
  onAccept: () => void;
  onMap: () => void;
}

export function offerCard(game: Game, mission: Mission, options: CardOptions): HTMLElement {
  const { express, fragile, gift } = mission;
  return h('div', { class: `offer ${mission.kind}` },
    h('div', { class: 'offer-head' }, h('b', {}, mission.title), h('b', { class: 'pay' }, format.money(mission.pay))),
    h('p', {}, mission.brief),
    h('p', { class: 'facts' }, [
      jobDistance(game, mission), `risk ${'●'.repeat(danger(mission))}`,
      express ? `up to +${format.money(express.bonus)} if fast` : '', fragile ? 'fragile' : '', gift ? 'plus a ship part' : '',
    ].filter(Boolean).join(' · ')),
    h('div', { class: 'buttons' },
      h('button', { type: 'button', class: 'buy', 'data-key': `accept-${mission.id}`, disabled: options.disabled ?? false, onclick: options.onAccept }, h('span', {}, options.label)),
      h('button', { type: 'button', class: 'plain', 'data-key': `map-${mission.id}`, onclick: options.onMap }, 'See it on the map')));
}
