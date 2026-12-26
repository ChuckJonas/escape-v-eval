/** The name of the game over the first seconds of a run. It never waits for anything. */
import { h } from './dom.ts';

export function titleCard(courier: number, best: number): { el: HTMLElement; fade: () => void } {
  const el = h('div', { class: 'title-card', 'aria-hidden': 'true' },
    h('div', { class: 'logo' }, 'ESCAPE', h('i', {}, '-V')),
    h('p', {}, 'Dead Letter Office, outer routes'),
    h('p', { class: 'dim' }, best > 0 ? `Courier No. ${courier} · best run ${best}` : `Courier No. ${courier}`));
  const fade = (): void => el.classList.add('faded');
  return { el, fade };
}
