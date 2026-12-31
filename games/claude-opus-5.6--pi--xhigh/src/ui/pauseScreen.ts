import { noteText } from '../game/story.ts';
import { h } from './dom.ts';
import { dialog, stepTab, tabBar, type Screen, type Tab } from './screens.ts';
import type { Settings } from './settings.ts';

type TabId = 'pause' | 'controls' | 'flying' | 'letters';

const TABS: ReadonlyArray<Tab<TabId>> = [
  { id: 'pause', name: 'Pause' }, { id: 'controls', name: 'Controls' }, { id: 'flying', name: 'Flying' },
  { id: 'letters', name: 'Letters' },
];

const KEYS: ReadonlyArray<readonly [string, string]> = [
  ['← →', 'Turn left, turn right'],
  ['↑ ↓', 'Point along, or against, the direction of travel'],
  ['Space', 'Main engine'],
  ['S', 'Stabilizer on or off'],
  ['W', 'Time warp'],
  ['− =', 'Zoom out, zoom in (or mouse wheel)'],
  ['Tab', 'Next mission target'],
  ['T', 'Targets menu and map'],
  ['V', 'Show the star system'],
  ['Enter', 'Open the station when landed'],
  ['Esc', 'Pause, settings, and this help'],
  ['A', 'Autopilot, if you own one'],
  ['Z', 'Back to the automatic zoom'],
  ['X', 'Put messages away'],
];

const BUTTONS: ReadonlyArray<readonly [string, string]> = [
  ['Round arrows', 'Turn left, turn right'],
  ['PRO  RETRO', 'Point along, or against, the direction of travel'],
  ['ENGINE', 'Main engine'],
  ['STAB', 'Stabilizer on or off'],
  ['WARP', 'Time warp, while held'],
  ['SYSTEM', 'Show the star system, while held'],
  ['NEXT', 'Next mission target'],
  ['MAP', 'Targets menu and map'],
  ['STATION', 'Fuel, repairs, contracts, upgrades. Appears after landing.'],
  ['Pinch', 'Zoom. Tap the zoom display for the automatic zoom.'],
  ['Tap a message', 'Put it away'],
];

const LESSONS: ReadonlyArray<readonly [string, string]> = [
  ['Follow the needle', 'The yellow needle on the ring around the ship shows where to point. When it turns green, burn. The arc inside the ring runs empty as the burn completes. Then let go and coast.'],
  ['Land', 'Hold “against travel”, and slow down when the ring says so. The mark on the ground shows the speed at impact: green is safe. Touch down upright.'],
  ['Read the lines', 'Blue is your path around the star, with time marks. Yellow is your path as seen from the planet nearby. Both are exact: coast, and you will be there at that moment.'],
  ['Use gravity', 'Pass behind a moving planet to gain speed, in front of it to lose some. A label at the end of the pass shows how much. The rings around a planet show how heavy it is.'],
  ['Mind the fuel', 'Buy it at ports. If the tank runs dry, a drone brings some, for a price. Parts can be sold at every port.'],
];

/** Pause, settings, and help. */
export class PauseScreen implements Screen {
  readonly name = 'pause';
  readonly closable = true;
  readonly element = h('div', { class: 'screen' });
  private tab: TabId = 'pause';
  private confirming = false;
  private readonly options: {
    settings: Settings;
    touch: boolean;
    seed: number;
    /** Notes by E. V. found so far. */
    notes: number;
    onChange: (settings: Settings) => void;
    onClose: () => void;
    onEndRun: () => void;
  };

  constructor(options: PauseScreen['options']) {
    this.options = options;
    this.render();
  }

  onKey(code: string): boolean {
    const tab = stepTab(TABS, this.tab, code);
    if (!tab) return false;
    this.tab = tab;
    this.render();
    return true;
  }

  private render(): void {
    const { onClose } = this.options;
    const pages = { pause: () => this.pause(), controls: () => this.controls(), flying: () => this.flying(), letters: () => this.letters() };
    const content = pages[this.tab]();
    this.element.replaceChildren(dialog('Paused', 'Escape-V', 'pause', [
      h('div', { class: 'bar-row' }, tabBar(TABS, this.tab, (id) => {
        this.tab = id;
        this.render();
      })),
      h('div', { class: 'dialog-body' }, content),
    ], onClose));
    this.element.querySelector<HTMLElement>('.dialog-body button')?.focus();
  }

  private pause(): HTMLElement {
    const { settings, onChange, onClose, onEndRun, seed } = this.options;
    const toggle = (key: keyof Settings, name: string, text: string) => h('button', {
      class: `switch ${settings[key] ? 'on' : ''}`,
      onclick: () => {
        settings[key] = !settings[key];
        onChange(settings);
        this.render();
        this.element.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus();
      },
      data: { key },
    }, h('span', { class: 'name', text: name }), h('span', { class: 'sub', text }), h('i', { text: settings[key] ? 'on' : 'off' }));
    return h('div', { class: 'pause-list' },
      h('button', { class: 'primary wide', text: 'Back to the ship', onclick: onClose }),
      toggle('sound', 'Sound', 'Engine, thrusters, signals, and music'),
      toggle('music', 'Music', 'Quiet, and never the same twice'),
      toggle('story', 'Story', 'Letters and chatter on the radio'),
      h('button', {
        class: 'minor wide', text: this.confirming ? 'Really? The ship will be lost.' : 'Give up this run',
        onclick: () => {
          if (this.confirming) onEndRun();
          else {
            this.confirming = true;
            this.render();
          }
        },
      }),
      h('p', { class: 'note', text: `Universe ${seed}` }));
  }

  private controls(): HTMLElement {
    const rows = this.options.touch ? BUTTONS : KEYS;
    return h('dl', { class: 'keys' }, ...rows.flatMap(([key, text]) => [
      h('dt', {}, h('kbd', { text: key })), h('dd', { text }),
    ]));
  }

  private flying(): HTMLElement {
    return h('div', { class: 'lessons' }, ...LESSONS.map(([title, text]) =>
      h('section', {}, h('h3', { text: title }), h('p', { text }))));
  }

  /** Everything that E. V. has left behind so far, to read again. */
  private letters(): HTMLElement {
    const { notes } = this.options;
    if (notes === 0) {
      return h('p', { class: 'note', text: 'Nothing yet. The first address is still ahead.' });
    }
    return h('ol', { class: 'letters' }, ...Array.from({ length: Math.min(notes, 40) }, (_, i) => h('li', { text: noteText(i) })));
  }
}
