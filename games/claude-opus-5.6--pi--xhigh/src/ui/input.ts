import type { PilotInput } from '../game/game.ts';

/** Controls that work while they are held. */
export type HeldControl =
  | 'left' | 'right' | 'prograde' | 'retrograde' | 'engine' | 'warp' | 'zoomIn' | 'zoomOut' | 'system';

/** Controls that do something once per press. */
export type Action = 'stabilizer' | 'nextTarget' | 'targets' | 'station' | 'menu' | 'autopilot' | 'skip' | 'autoZoom';

const HELD_KEYS: Record<string, HeldControl> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'prograde',
  ArrowDown: 'retrograde',
  Space: 'engine',
  KeyW: 'warp',
  Equal: 'zoomIn',
  NumpadAdd: 'zoomIn',
  Minus: 'zoomOut',
  NumpadSubtract: 'zoomOut',
  KeyV: 'system',
};

const ACTION_KEYS: Record<string, Action> = {
  KeyS: 'stabilizer',
  Tab: 'nextTarget',
  KeyT: 'targets',
  Enter: 'station',
  NumpadEnter: 'station',
  Escape: 'menu',
  KeyA: 'autopilot',
  KeyX: 'skip',
  KeyZ: 'autoZoom',
};

const SIGN_CODES: Record<string, string> = { '=': 'Equal', '+': 'Equal', '-': 'Minus' };

/**
 * What a key is called on an American keyboard. Letters and signs go by what is
 * printed on the key, and only keys of other alphabets go by their place.
 */
function keyName(e: KeyboardEvent): string {
  const key = e.key ?? '';
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  return SIGN_CODES[key] ?? e.code;
}

/** Collects keyboard and touch input into one state. */
export class Input {
  /** Called for every action. While a menu is open, the menu gets the keys instead. */
  onAction: (action: Action) => void = () => {};
  menuIsOpen: () => boolean = () => false;
  onMenuKey: (key: string) => void = () => {};
  /** Called on every key and touch. Browsers only let sound start, or go on, from one. */
  onGesture: () => void = () => {};

  private readonly held = new Map<string, HeldControl>();

  constructor() {
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => {
      this.held.delete(e.code);
      // While Cmd is down, a Mac does not tell when other keys go up.
      if (e.key === 'Meta') this.releaseAll();
    });
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
    for (const type of ['pointerdown', 'pointerup', 'touchend'] as const) {
      window.addEventListener(type, () => this.onGesture(), { capture: true });
    }
    window.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  isHeld(control: HeldControl): boolean {
    for (const c of this.held.values()) if (c === control) return true;
    return false;
  }

  /** Touch buttons press and release controls under their own name. */
  press(source: string, control: HeldControl): void {
    this.held.set(source, control);
  }

  release(source: string): void {
    this.held.delete(source);
  }

  releaseAll(): void {
    this.held.clear();
  }

  get pilot(): PilotInput {
    return {
      left: this.isHeld('left'),
      right: this.isHeld('right'),
      prograde: this.isHeld('prograde'),
      retrograde: this.isHeld('retrograde'),
      engine: this.isHeld('engine'),
      warp: this.isHeld('warp'),
    };
  }

  private keyDown(e: KeyboardEvent): void {
    this.onGesture();
    if (e.ctrlKey || e.metaKey || e.altKey) {
      this.releaseAll();
      return;
    }
    const name = keyName(e);
    const control = HELD_KEYS[name];
    const action = ACTION_KEYS[name];
    if (control || action) e.preventDefault();
    // In menus only the arrows repeat. A held Enter must not press one button after the other.
    const repeats = e.repeat && !name.startsWith('Arrow');
    if (this.menuIsOpen()) {
      e.preventDefault();
      if (!repeats) this.onMenuKey(name);
      return;
    }
    if (control) this.held.set(e.code, control);
    else if (action && !e.repeat) this.onAction(action);
  }
}
