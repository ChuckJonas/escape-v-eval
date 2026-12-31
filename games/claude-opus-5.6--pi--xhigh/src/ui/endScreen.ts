import { formatMoney } from '../core/format.ts';
import type { Game } from '../game/game.ts';
import { h } from './dom.ts';
import type { Screen } from './screens.ts';

/** The end of a run. The only way on is the button, so that a held key cannot start a new run. */
export function endScreen(game: Game, best: number, isRecord: boolean, onNewRun: () => void): Screen {
  const { over, stats } = game;
  const facts: Array<[string, string]> = [
    ['Missions', String(stats.missions)],
    ['Stars reached', String(stats.stars)],
    ['Landings', `${stats.landings}, ${stats.softLandings} of them soft`],
    ['Top speed', `${Math.round(stats.topSpeed)} m/s`],
  ];
  if (stats.bestAssist > 0) facts.push(['Best slingshot', `+${Math.round(stats.bestAssist)} m/s`]);
  const button = h('button', { class: 'primary wide', text: 'New run', onclick: onNewRun });
  button.tabIndex = -1;
  return {
    name: 'end',
    closable: false,
    element: h('div', { class: 'screen end' },
      h('div', { class: 'dialog end' },
        h('h2', { text: 'Ship lost' }),
        h('p', { class: 'cause', text: over!.cause }),
        h('div', { class: 'score' },
          h('span', { text: isRecord ? 'New best score' : 'Score' }),
          h('b', { text: formatMoney(game.score) }),
          h('span', { text: isRecord ? 'Mags has framed it.' : `Best: ${formatMoney(best)}` })),
        h('dl', {}, ...facts.flatMap(([name, value]) => [h('dt', { text: name }), h('dd', { text: value })])),
        h('p', { class: 'epitaph', text: over!.epitaph }),
        button)),
  };
}
