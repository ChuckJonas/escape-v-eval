import type { Game } from '../game/game.ts';
import type { CueControl } from '../nav/cueText.ts';
import { h, setClass } from './dom.ts';
import { icon, type IconName } from './icons.ts';
import type { Action, HeldControl, Input } from './input.ts';

/** The buttons along the bottom edge of a touch screen. */
export class TouchControls {
  readonly element: HTMLElement;
  private readonly buttons = new Map<string, HTMLElement>();
  private readonly input: Input;

  constructor(input: Input) {
    this.input = input;
    this.element = h('div', { id: 'touch', class: 'touch-only' },
      h('div', { class: 'touch-row small' },
        this.tap('stabilizer', 'STAB', 'stabilizer', 'Stabilizer on or off'),
        this.hold('system', 'SYSTEM', 'view', 'Show the star system'),
        this.tap('nextTarget', 'NEXT', 'next', 'Next mission target'),
        this.tap('targets', 'MAP', 'map', 'Targets and map'),
        this.tap('menu', 'MENU', 'menu', 'Pause, settings, and help'),
      ),
      h('div', { class: 'touch-main' },
        h('div', { class: 'touch-left' },
          this.hold('prograde', 'PRO', 'prograde', 'Point along the direction of travel'),
          this.hold('retrograde', 'RETRO', 'retrograde', 'Point against the direction of travel'),
          this.hold('left', '', 'left', 'Turn left', 'turn'),
          this.hold('right', '', 'right', 'Turn right', 'turn'),
        ),
        h('div', { class: 'touch-middle' },
          this.tap('station', 'STATION', 'station', 'Open the station'),
          this.tap('autopilot', 'AUTO', 'autopilot', 'Autopilot on or off'),
          this.hold('warp', 'WARP', 'warp', 'Time warp', 'warp'),
        ),
        this.hold('engine', 'ENGINE', 'engine', 'Main engine', 'engine'),
      ),
    );
  }

  /** Lights up the button that the guidance asks for, and shows what is possible now. */
  update(game: Game, wanted: CueControl, needleSide: number): void {
    const on = (name: string, className: string, value: boolean) => {
      const button = this.buttons.get(name);
      if (button) setClass(button, className, value);
    };
    on('engine', 'wanted', wanted === 'engine');
    on('retrograde', 'wanted', wanted === 'retrograde');
    on('warp', 'wanted', wanted === 'warp');
    on('left', 'wanted', wanted === 'turn' && needleSide < 0);
    on('right', 'wanted', wanted === 'turn' && needleSide > 0);
    on('stabilizer', 'on', game.ship.stabilizer);
    on('autopilot', 'on', game.autopilot);
    on('autopilot', 'hidden', !game.has('autopilot'));
    on('station', 'hidden', game.port === null);
    on('station', 'wanted', game.port !== null);
  }

  private hold(control: HeldControl, text: string, image: IconName, label: string, extra = ''): HTMLElement {
    const button = this.button(control, text, image, label, extra);
    const source = `touch:${control}`;
    // Only the finger that pressed the button can release it.
    let finger: number | null = null;
    button.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (finger !== null) return;
      finger = e.pointerId;
      button.setPointerCapture(e.pointerId);
      button.classList.add('pressed');
      this.input.press(source, control);
      if (control === 'engine') navigator.vibrate?.(12);
    });
    const release = (e: PointerEvent) => {
      if (e.pointerId !== finger) return;
      finger = null;
      button.classList.remove('pressed');
      this.input.release(source);
    };
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
    return button;
  }

  private tap(action: Action, text: string, image: IconName, label: string): HTMLElement {
    const button = this.button(action, text, image, label, '');
    button.addEventListener('pointerdown', () => button.classList.add('pressed'));
    for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) {
      button.addEventListener(type, () => button.classList.remove('pressed'));
    }
    // A click comes last of all events of a tap. Nothing of it is left for a menu that opens now.
    button.addEventListener('click', () => this.input.onAction(action));
    return button;
  }

  private button(name: string, text: string, image: IconName, label: string, extra: string): HTMLElement {
    const button = h('div', { class: `touch-button ${extra}`, html: `${icon(image)}${text ? `<span>${text}</span>` : ''}`, label });
    button.setAttribute('role', 'button');
    button.dataset['control'] = name;
    this.buttons.set(name, button);
    return button;
  }
}
