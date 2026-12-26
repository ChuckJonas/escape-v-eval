/** Pause: settings, the controls, how to read the instruments, and the stamp album. */
import * as format from '../core/format.ts';
import type { Game } from '../game/game.ts';
import { saveSettings, type Settings } from '../game/run.ts';
import type { TapAction } from '../input/controls.ts';
import { h } from './dom.ts';
import { icon } from './icons.ts';
import { keepFocus, type Menu } from './menu.ts';
import { stamp } from './stamps.ts';

type Tab = 'settings' | 'controls' | 'guide' | 'album';

const KEYS: readonly (readonly [string, string, string])[] = [
  ['← →', '◀ ▶', 'Turn left and right'],
  ['↑ ↓', 'PRO · RETRO', 'Point along your motion, or against it'],
  ['Space', 'ENGINE', 'Main engine'],
  ['S', 'STAB', 'Stabilizer on or off'],
  ['W', 'WARP', 'Time warp'],
  ['- =', 'Pinch', 'Zoom out and in. The mouse wheel works too'],
  ['Tab', 'NEXT', 'Next mission target'],
  ['T', 'MAP', 'Targets and map'],
  ['V', 'SYSTEM', 'Show the whole star system'],
  ['Enter', 'STATION', 'Open the station when landed'],
  ['Esc', 'PAUSE', 'Pause, settings, this help'],
];
const EXTRA_KEYS: readonly (readonly [string, string, string])[] = [
  ['A', 'AUTO', 'Autopilot, once you own a flight computer'],
  ['F', 'TANKER', 'Call the tanker drone when the tank is almost dry'],
  ['Z', 'Tap the zoom', 'Back to the automatic view'],
  ['X', 'Tap the text', 'Skip a message'],
  ['M', 'Here', 'Sound on or off'],
];

const GUIDE: readonly (readonly [string, string, string])[] = [
  ['path', 'Cyan line', 'Your path around the star if you touch nothing. The marks show the time.'],
  ['local', 'Cream line', 'Your path as seen from the nearest body. Use it to land and to orbit.'],
  ['target', 'Magenta', 'The target, and advice. The pointer on the ring says where to turn. The arc shows how much burn is left.'],
  ['rating', 'Green, amber, red', 'What a touchdown would do: safe, risky, fatal.'],
  ['local', 'The two dots on the ring', 'Open circle: where you are going. Crossed circle: the opposite, for braking.'],
  ['path', 'The bar under your speed', 'Reach ORBIT to stay up, ESCAPE to leave for good.'],
  ['target', 'Mark on the fuel bar', 'Fuel that the rest of the trip needs, landing included.'],
  ['target', 'Departures, on the ground', 'Fuel for the trip if you leave now, or later. The magenta bar is the best moment.'],
  ['steel', 'Dotted rings around a body', 'Equal pull. More rings, farther out: more mass. Mass 1 is about your home world.'],
];

export class PauseMenu implements Menu {
  readonly el = h('div', { class: 'menu' });
  private game: Game;
  private touch: boolean;
  private hooks: { close: () => void; settings: () => void; coachReset: () => void };
  private tab: Tab = 'settings';
  private sure = false;

  constructor(game: Game, touch: boolean, hooks: { close: () => void; settings: () => void; coachReset: () => void }) {
    this.game = game;
    this.touch = touch;
    this.hooks = hooks;
    this.build();
    queueMicrotask(() => this.el.querySelector<HTMLElement>('.primary')?.focus());
  }

  tap(action: TapAction): boolean {
    if (action !== 'tabNext' && action !== 'tabPrevious') return false;
    const tabs: Tab[] = ['settings', 'controls', 'guide', 'album'];
    this.show(tabs[(tabs.indexOf(this.tab) + (action === 'tabNext' ? 1 : 3)) % 4]!);
    return true;
  }

  private show(tab: Tab): void {
    this.tab = tab;
    this.sure = false;
    keepFocus(this.el, () => this.build());
  }

  private build(): void {
    const tabs = ([['settings', 'Settings'], ['controls', 'Controls'], ['guide', 'Instruments'], ['album', 'Album']] as const).map(([id, label]) =>
      h('button', { type: 'button', class: `tab ${this.tab === id ? 'on' : ''}`, 'data-key': `tab-${id}`, onclick: () => this.show(id) }, label));
    const page = { settings: () => this.settings(), controls: () => this.controls(), guide: () => this.guide(), album: () => this.album() }[this.tab]();
    this.el.replaceChildren(h('div', { class: 'glass-sheet', role: 'dialog', 'aria-label': 'Pause' },
      h('header', {}, h('div', { class: 'logo' }, 'ESCAPE', h('i', {}, '-V')), h('span', { class: 'dim' }, `Courier No. ${this.game.run.courier}`)),
      h('nav', { class: 'tabs' }, ...tabs),
      h('div', { class: 'page' }, page),
      h('footer', {}, h('button', { type: 'button', class: 'primary', 'data-key': 'resume', onclick: this.hooks.close }, 'Back to the flight', this.touch ? null : h('kbd', {}, 'Esc')))));
  }

  private settings(): HTMLElement {
    const { settings, run, records } = this.game;
    const option = (key: keyof Settings, name: string, detail: string): HTMLElement =>
      h('button', {
        type: 'button', class: `option ${settings[key] ? 'on' : ''}`, role: 'switch', 'aria-checked': String(settings[key]), 'data-key': key,
        onclick: () => {
          settings[key] = !settings[key];
          if (key === 'coach' && settings.coach) this.hooks.coachReset();
          this.game.messages.storyOn = settings.story;
          if (!settings.story) this.game.messages.skipAll();
          saveSettings(settings);
          this.hooks.settings();
          keepFocus(this.el, () => this.build());
        },
      }, h('span', { class: 'lamp' }), h('span', { class: 'name' }, name), h('span', { class: 'dim' }, detail), h('b', {}, settings[key] ? 'on' : 'off'));
    const fact = (label: string, value: string): HTMLElement => h('div', {}, h('span', { class: 'dim' }, label), h('b', {}, value));
    return h('div', { class: 'settings' },
      option('sound', 'Sound', 'engine, thrusters, warnings'),
      option('music', 'Music', 'slow and far away'),
      option('coach', 'Flight coach', 'tells you what to do next'),
      option('story', 'Dialogue', 'letters and radio talk'),
      h('div', { class: 'facts' },
        fact('Score', String(run.score)), fact('Best', String(Math.max(records.bestScore, run.score))),
        fact('Deliveries', String(run.tally.missions)), fact('Slingshots', String(run.tally.assists)),
        fact('Farthest', `${run.tally.farthest} jumps`), fact('Softest landing', Number.isFinite(run.tally.softest) ? `${run.tally.softest.toFixed(1)} m/s` : 'none yet')),
      h('p', { class: 'dim small' }, 'The run is saved at every landing.'),
      h('button', {
        type: 'button', class: 'danger', 'data-key': 'scuttle',
        onclick: () => {
          if (this.sure) {
            this.game.scuttle();
            this.hooks.close();
            return;
          }
          this.sure = true;
          keepFocus(this.el, () => this.build());
        },
      }, this.sure ? 'Really give up this ship? Press again.' : 'Give up this run'));
  }

  private controls(): HTMLElement {
    const table = (rows: typeof KEYS): HTMLElement => h('dl', { class: 'keys' }, ...rows.flatMap(([key, touch, what]) => [
      h('dt', {}, ...(this.touch ? [h('kbd', {}, touch)] : key.split(' ').map((k) => h('kbd', {}, k)))), h('dd', {}, what),
    ]));
    return h('div', {}, table(KEYS), h('h2', {}, 'Extras'), table(EXTRA_KEYS));
  }

  private guide(): HTMLElement {
    return h('dl', { class: 'guide' }, ...GUIDE.flatMap(([tone, name, text]) => [h('dt', { class: tone }, name), h('dd', {}, text)]));
  }

  private album(): HTMLElement {
    const { run, universe } = this.game;
    return h('div', {},
      h('p', { class: 'dim' }, `${run.stamps.length} stamp${run.stamps.length === 1 ? '' : 's'}. One for every world you land on, and some for things you meet.`),
      h('div', { class: 'stamps' }, ...run.stamps.map((id) => stamp(universe, id))),
      h('p', { class: 'dim small' }, icon('station'), ` Home is ${universe.system(0, 0).planets[1]!.name}. Total earned: ${format.money(run.score)}.`));
  }
}
