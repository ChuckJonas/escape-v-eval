/** The end of a run: a notice from the Office, the score, and a new ship. */
import * as format from '../core/format.ts';
import type { Game } from '../game/game.ts';
import { moduleDef } from '../game/modules.ts';
import { DEATHS } from '../game/story.ts';
import { h } from './dom.ts';
import type { Menu } from './menu.ts';
import { stamp } from './stamps.ts';

export class EndScreen implements Menu {
  readonly el: HTMLElement;

  constructor(game: Game, onNewRun: () => void) {
    const end = game.end!;
    const { run, records, universe } = game;
    const { tally } = run;
    const gift = records.wreck?.gift;
    const fact = (label: string, value: string): HTMLElement => h('div', {}, h('span', { class: 'dim' }, label), h('b', {}, value));
    this.el = h('div', { class: 'menu end-menu' }, h('div', { class: 'sheet notice-of-loss', role: 'dialog', 'aria-label': 'End of the run' },
      h('header', {}, h('div', {}, h('p', { class: 'dim' }, 'Dead Letter Office · Notice of loss'), h('h1', {}, `Courier No. ${end.courier}`))),
      h('p', { class: 'cause' }, `${end.where}: the courier ${DEATHS[end.cause] ?? 'did not come back'}. The mail is late.`),
      h('div', { class: 'result' }, h('span', { class: 'dim' }, 'Score'), h('b', {}, String(end.score)),
        h('span', { class: end.isBest ? 'best' : 'dim' }, end.isBest ? 'Best run so far' : `Best ${end.best}`)),
      h('div', { class: 'facts' },
        fact('Deliveries', String(tally.missions)), fact('Landings', String(tally.landings)), fact('Slingshots', String(tally.assists)),
        fact('Farthest', `${tally.farthest} jump${tally.farthest === 1 ? '' : 's'}`), fact('Softest landing', Number.isFinite(tally.softest) ? `${tally.softest.toFixed(1)} m/s` : 'none'),
        fact('Flight time', format.duration(game.flight.t - run.startedAt))),
      h('div', { class: 'stamps' }, ...run.stamps.slice(-12).map((id) => stamp(universe, id))),
      gift ? h('p', { class: 'dim small' }, `The wreck still carries a ${moduleDef(gift.module).name}. The next courier may find it.`) : null,
      h('footer', {}, h('button', { type: 'button', class: 'primary', onclick: onNewRun }, `Sign on as Courier No. ${end.courier + 1}`))));
  }
}
