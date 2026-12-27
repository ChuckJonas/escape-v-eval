/** The title screen, the pause menu and the run-end screen. */

import type { Run } from '../game/run';
import { fmtMoney, fmtTime } from '../render/style';
import { button, el } from './dom';
import { helpColumns, type Host, type Screen } from './screens';

export class TitleScreen implements Screen {
  readonly closable = false;
  readonly clear = true;

  render(host: Host): HTMLElement {
    const best = host.save.best;
    return el(
      'div',
      { class: 'sheet title' },
      el('h1', { text: 'ESCAPE-V' }),
      el('p', { class: 'tagline', text: 'One small rocket. An endless universe. Real orbits.' }),
      button('LAUNCH', () => host.newRun(), { class: 'primary start', 'data-autofocus': '1', 'data-key': 'start' }),
      // A pilot who has passed flight school starts after it, and may ask for it again.
      host.save.trained ? button('LAUNCH WITH FLIGHT SCHOOL', () => host.newRun(true), { class: 'quiet', 'data-key': 'school' }) : null,
      best > 0 ? el('p', { class: 'best', text: `Best score: ${fmtMoney(best)}` }) : null,
      helpColumns(host.touch),
    );
  }
}

export class PauseScreen implements Screen {
  readonly closable = true;
  private confirmAbandon = false;

  render(host: Host, redraw: () => void): HTMLElement {
    const { save, run } = host;
    const toggle = (label: string, hint: string, key: 'sound' | 'music' | 'dialogue' | 'hints'): HTMLElement[] => [
      el('div', null, el('div', { text: label }), el('div', { class: 'dim', text: hint })),
      button(
        save[key] ? 'ON' : 'OFF',
        () => {
          save[key] = !save[key];
          host.settingsChanged();
          redraw();
        },
        { class: save[key] ? 'primary' : '', 'data-key': `set-${key}`, 'aria-pressed': String(save[key]) },
      ),
    ];

    const block = run.towBlock();
    const tow = [
      el(
        'div',
        null,
        el('div', { text: "Call Tully's Towing" }),
        el('div', { class: 'dim', text: block ?? `A tanker brings fuel to wherever you are, for ${run.towFee()} credits.` }),
      ),
      button(
        'CALL',
        () => {
          run.callTow();
          host.resume();
        },
        { disabled: block !== null, 'data-key': 'tow' },
      ),
    ];

    const abandon = button(
      this.confirmAbandon ? 'PRESS AGAIN TO END THIS RUN' : 'ABANDON RUN',
      () => {
        if (!this.confirmAbandon) {
          this.confirmAbandon = true;
          redraw();
          return;
        }
        run.abandonRun();
        host.resume();
      },
      { class: 'danger', 'data-key': 'abandon' },
    );

    return el(
      'div',
      { class: 'sheet' },
      el('div', { class: 'sheet-head' }, el('h1', { text: 'PAUSED' }), button('RESUME', () => host.resume(), { class: 'primary', 'data-autofocus': '1', 'data-key': 'resume' })),
      el(
        'div',
        { class: 'columns' },
        el(
          'div',
          null,
          el('h2', { text: 'SETTINGS' }),
          el(
            'div',
            { class: 'settings' },
            ...toggle('Sound', 'Engine, thrusters, alarms', 'sound'),
            ...toggle('Music', 'Quiet generated music', 'music'),
            ...toggle('Story dialogue', 'What people say to you', 'dialogue'),
            ...toggle('Flight hints', "The ship computer's advice", 'hints'),
          ),
        ),
        el('div', null, el('h2', { text: 'SHIP' }), el('div', { class: 'settings' }, ...tow)),
      ),
      helpColumns(host.touch),
      el('div', { class: 'sheet-foot' }, abandon, el('span', { class: 'dim', text: `Best score: ${fmtMoney(Math.max(save.best, run.score))}` })),
    );
  }
}

export class EndScreen implements Screen {
  readonly closable = false;
  readonly clear = true;

  constructor(private readonly newBest: boolean) {}

  render(host: Host): HTMLElement {
    const run: Run = host.run;
    const end = run.ended ?? { title: 'Run over', text: '' };
    const stat = (name: string, value: string, big = false): HTMLElement[] => [el('span', { class: 'dim', text: name }), el('span', { class: big ? 'n big' : 'n', text: value })];

    // The new run starts from this button only.  It has no key: a click made
    // with the keyboard (detail 0) is ignored, so keys held during the crash cannot restart the game.
    const again = el('button', { type: 'button', class: 'primary start', tabindex: '-1' }, 'NEW RUN');
    again.addEventListener('click', (ev) => {
      if (ev.detail === 0) return;
      host.newRun();
    });

    return el(
      'div',
      { class: 'sheet narrow title' },
      el('h1', { class: 'end-title', text: end.title.toUpperCase() }),
      el('p', { class: 'tagline', text: end.text }),
      el(
        'div',
        { class: 'stats' },
        ...stat('Score', fmtMoney(run.score), true),
        ...stat('Best', `${fmtMoney(host.save.best)}${this.newBest ? '  NEW BEST' : ''}`),
        ...stat('Missions completed', String(run.stats.missions)),
        ...stat('Jumps', String(run.stats.jumps)),
        ...stat('Furthest from home', `${run.stats.deepest} ${run.stats.deepest === 1 ? 'jump' : 'jumps'}`),
        ...stat('Landings', String(run.stats.landings)),
        ...stat('Flight time', fmtTime(run.clock)),
      ),
      el('p', { class: 'dim', text: 'Score is all the money earned from missions, spent or not.' }),
      again,
    );
  }
}
