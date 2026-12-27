/**
 * The menu screens and the manager that shows one of them at a time over the
 * flight view.  The game is paused while a screen is open.
 *
 * A screen is an object with a `render` method that builds its DOM from the
 * current state of the game.  After every action the manager simply renders
 * it again; the scroll position and the keyboard focus are carried over.
 */

import type { Run } from '../game/run';
import type { SaveData } from '../game/save';
import { el, moveFocus } from './dom';

export type ScreenId = 'title' | 'pause' | 'station' | 'map' | 'end';

/** What the screens may ask of the game. */
export interface Host {
  readonly run: Run;
  readonly save: SaveData;
  /** Touch controls are in use: wording of help texts. */
  readonly touch: boolean;
  /** Close the open screen and return to the flight. */
  resume(): void;
  /**
   * Throw the current run away and start a new one.  `school`: begin with the
   * two flight-school stages (default: only for a pilot who has not passed them).
   */
  newRun(school?: boolean): void;
  /** A setting in `save` was changed: apply and store it. */
  settingsChanged(): void;
}

export interface Screen {
  /** Esc closes the screen. */
  readonly closable: boolean;
  /** Lighter backdrop: the flight view stays visible behind the sheet. */
  readonly clear?: boolean;
  /** Build the screen. `redraw` renders it again after a change. */
  render(host: Host, redraw: () => void): HTMLElement;
  /** Draw canvases; called after the screen is in the page, and when the window changes. */
  paint?(host: Host): void;
  /** Keys of its own. Return true when the key was used. */
  key?(key: string, host: Host, redraw: () => void): boolean;
}

export class Screens {
  /** The open screen, or null during flight. */
  current: ScreenId | null = null;
  private screen: Screen | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly host: Host,
    private readonly make: (id: ScreenId) => Screen,
  ) {
    window.addEventListener('resize', () => this.screen?.paint?.(this.host));
  }

  open(id: ScreenId): void {
    this.current = id;
    this.screen = this.make(id);
    this.root.hidden = false;
    this.root.classList.toggle('clear', this.screen.clear === true);
    this.draw(true);
  }

  close(): void {
    this.current = null;
    this.screen = null;
    this.root.hidden = true;
    this.root.replaceChildren();
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  /** Render the open screen again after something changed. */
  redraw(): void {
    if (this.screen) this.draw(false);
  }

  private draw(first: boolean): void {
    const screen = this.screen!;
    const oldSheet = this.root.firstElementChild as HTMLElement | null;
    const scroll = oldSheet ? oldSheet.scrollTop : 0;
    const listScroll = oldSheet?.querySelector<HTMLElement>('[data-scroll]')?.scrollTop ?? 0;
    const focusKey = (document.activeElement as HTMLElement | null)?.dataset?.key;

    const sheet = screen.render(this.host, () => this.redraw());
    this.root.replaceChildren(sheet);
    screen.paint?.(this.host);

    if (!first) {
      sheet.scrollTop = scroll;
      const list = sheet.querySelector<HTMLElement>('[data-scroll]');
      if (list) list.scrollTop = listScroll;
    }
    // Keyboard focus: where it was, or else the screen's main button.
    const again = focusKey ? sheet.querySelector<HTMLElement>(`[data-key="${focusKey}"]:not(:disabled)`) : null;
    const target = again ?? (first ? sheet.querySelector<HTMLElement>('[data-autofocus]') : null);
    if (target) target.focus({ preventScroll: !first });
  }

  /** A key was pressed while a screen is open. Returns true when it was used. */
  key(key: string, ev: KeyboardEvent): boolean {
    const screen = this.screen;
    if (!screen) return false;
    if (key === 'escape') {
      if (screen.closable && !ev.repeat) this.host.resume();
      return true;
    }
    // A held key must not press the button that just got the focus.
    if (ev.repeat && (key === 'enter' || key === ' ')) return true;
    if (screen.key?.(key, this.host, () => this.redraw())) return true;
    if (key.startsWith('arrow')) return moveFocus(this.root, ev.key);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Shared pieces

/** The controls, as a two-column table. */
export function controlsTable(touch: boolean): HTMLElement {
  const rows: Array<[string, string]> = touch
    ? [
        ['← →', 'Turn. The ship keeps turning until stopped'],
        ['PRO / RETRO', 'Hold: point along / against your path'],
        ['ENGINE', 'Main engine. Power builds while held'],
        ['STAB', 'Stabilizer on / off: stops the spin for you'],
        ['WARP', 'Hold: time passes faster while you coast'],
        ['Pinch', 'Zoom. Double tap: automatic zoom'],
        ['NEXT', 'Next mission target'],
        ['MAP', 'Targets, map and galaxy chart'],
        ['SYS', 'Hold: show the whole star system'],
        ['PORT', 'Open the port. Appears when landed at one'],
        ['MENU', 'Pause, settings, this help'],
        ['Tap the text', 'Skip the dialogue line'],
        ['Other buttons', 'CALL TULLY, AUTOLAND, ORBIT COMPUTER and BOOSTER appear when they can be used'],
      ]
    : [
        ['← →', 'Turn. The ship keeps turning until stopped'],
        ['↑ ↓', 'Hold: point along / against your path'],
        ['Space', 'Main engine. Power builds while held'],
        ['S', 'Stabilizer on / off: stops the spin for you'],
        ['W', 'Hold: time passes faster while you coast'],
        ['− =  wheel', 'Zoom out / in. Z: automatic zoom'],
        ['Tab', 'Next mission target'],
        ['T', 'Targets, map and galaxy chart'],
        ['V', 'Hold: show the whole star system'],
        ['Enter', 'Open the port when landed at one'],
        ['Esc', 'Pause, settings, this help'],
        ['X', 'Skip the dialogue line'],
        ['C', "Call Tully's Towing when the tank is nearly empty"],
        ['L  O  B', 'Autoland, orbit computer, launch booster (when fitted)'],
      ];
  const table = el('div', { class: 'keys' });
  for (const [key, text] of rows) table.append(el('span', { class: 'key', text: key }), el('span', { text }));
  return table;
}

/** A short guide to reading the flight view. */
export function guideList(): HTMLElement {
  const rows: Array<[string, string, string]> = [
    ['primary', 'Cyan line', 'your path around the star if you do nothing'],
    ['secondary', 'Amber line', 'the same path as seen from the nearby planet or moon'],
    ['target', 'Pink', 'your target, and where it will be when you get there'],
    ['safe', 'Green / yellow / red', 'a touchdown that is safe / rough / fatal'],
  ];
  const list = el('div', { class: 'keys' });
  for (const [cls, name, text] of rows) list.append(el('span', { class: `key swatch ${cls}`, text: name }), el('span', { text }));
  return list;
}

/** The controls and the guide to the view: side by side where there is room. */
export function helpColumns(touch: boolean): HTMLElement {
  return el(
    'div',
    { class: 'columns' },
    el('div', null, el('h2', { text: 'CONTROLS' }), controlsTable(touch)),
    el('div', null, el('h2', { text: 'READING THE VIEW' }), guideList()),
  );
}
