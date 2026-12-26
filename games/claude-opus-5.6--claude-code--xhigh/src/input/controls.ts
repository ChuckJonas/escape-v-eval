/**
 * Keyboard, wheel, and touch. Held controls are kept as a set, so the game
 * reads the same state whatever device it comes from.
 */
import type { PilotInput } from '../game/game.ts';

export type HoldAction = 'left' | 'right' | 'prograde' | 'retrograde' | 'engine' | 'warp' | 'zoomOut' | 'zoomIn' | 'system';
export type TapAction =
  | 'stabilizer' | 'next' | 'map' | 'station' | 'pause' // baseline
  | 'autopilot' | 'autoview' | 'drone' | 'skip' | 'sound' // additions
  | 'up' | 'down' | 'tabNext' | 'tabPrevious' | 'back'; // moving through menus

const HOLD_KEYS: Record<string, HoldAction> = {
  arrowleft: 'left', arrowright: 'right', arrowup: 'prograde', arrowdown: 'retrograde',
  ' ': 'engine', w: 'warp', v: 'system', '-': 'zoomOut', '_': 'zoomOut', '=': 'zoomIn', '+': 'zoomIn',
};
const TAP_KEYS: Record<string, TapAction> = {
  s: 'stabilizer', tab: 'next', t: 'map', enter: 'station', escape: 'pause',
  a: 'autopilot', z: 'autoview', f: 'drone', x: 'skip', m: 'sound',
};
/** The arrows move through a menu while one is open. */
const MENU_KEYS: Record<string, TapAction> = { arrowup: 'up', arrowdown: 'down', arrowleft: 'tabPrevious', arrowright: 'tabNext' };
/** For layouts whose keys do not give Latin letters. */
const CODES: Record<string, string> = {
  KeyW: 'w', KeyV: 'v', KeyS: 's', KeyT: 't', KeyA: 'a', KeyZ: 'z', KeyF: 'f', KeyX: 'x', KeyM: 'm',
  Minus: '-', Equal: '=', NumpadSubtract: '-', NumpadAdd: '=', NumpadEnter: 'enter', Space: ' ',
};

export class Controls {
  readonly pilot: PilotInput = { left: false, right: false, prograde: false, retrograde: false, engine: false, warp: false };
  onTap: (action: TapAction) => void = () => {};
  /** `factor` above 1 zooms in. */
  onZoom: (factor: number) => void = () => {};
  /** Called at the first sign of the player, which browsers want before sound may start. */
  onWake: () => void = () => {};
  onDevice: (touch: boolean) => void = () => {};
  /** While a menu is open the ship gets no input. */
  menu = false;

  private held = new Map<string, HoldAction>();
  private fingers = new Map<number, { x: number; y: number }>();
  private spread = 0;
  private touch = false;

  constructor(view: HTMLElement) {
    addEventListener('keydown', (e) => this.keyDown(e));
    addEventListener('keyup', (e) => this.release(`key:${e.code}`));
    addEventListener('blur', () => this.releaseAll());
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('pointerdown', (e) => this.pointerDown(e), { capture: true });
    addEventListener('pointermove', (e) => this.pointerMove(e));
    addEventListener('pointerup', (e) => this.pointerEnd(e));
    addEventListener('pointercancel', (e) => this.pointerEnd(e));
    // Safari has its own pinch gesture, which would zoom the page.
    addEventListener('gesturestart', (e) => e.preventDefault());
    view.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    view.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.spread = this.fingerSpread();
    });
    if (matchMedia('(pointer: coarse)').matches) this.setDevice(true);
  }

  get isTouch(): boolean {
    return this.touch;
  }

  /** -1 out, 1 in. */
  get zoom(): number {
    return (this.isHeld('zoomIn') ? 1 : 0) - (this.isHeld('zoomOut') ? 1 : 0);
  }

  isHeld(action: HoldAction): boolean {
    for (const a of this.held.values()) if (a === action) return true;
    return false;
  }

  releaseAll(): void {
    this.held.clear();
    this.fingers.clear();
    this.sync();
    document.querySelectorAll('.pressed').forEach((el) => el.classList.remove('pressed'));
  }

  private setDevice(touch: boolean): void {
    if (this.touch === touch) return;
    this.touch = touch;
    this.onDevice(touch);
  }

  private sync(): void {
    for (const key of Object.keys(this.pilot) as (keyof PilotInput)[]) this.pilot[key] = !this.menu && this.isHeld(key);
  }

  private hold(source: string, action: HoldAction): void {
    this.held.set(source, action);
    this.sync();
  }

  private release(source: string): void {
    if (this.held.delete(source)) this.sync();
  }

  // --- Keyboard -----------------------------------------------------------------

  private keyDown(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let key = e.key.toLowerCase();
    if (!(key in HOLD_KEYS) && !(key in TAP_KEYS)) key = CODES[e.code] ?? key;
    const hold = HOLD_KEYS[key];
    const tap = TAP_KEYS[key];
    if (!hold && !tap) return;
    e.preventDefault();
    this.onWake();
    this.setDevice(false);
    if (this.menu && !e.repeat && key === ' ') return this.onTap('back');
    if (this.menu && key in MENU_KEYS) return this.onTap(MENU_KEYS[key]!);
    if (e.repeat) return;
    if (hold && !this.menu) this.hold(`key:${e.code}`, hold);
    else if (tap) this.onTap(tap);
  }

  // --- Mouse and touch ---------------------------------------------------------------

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const lines = e.deltaMode === 1 ? 32 : 1;
    this.onZoom(Math.exp(-e.deltaY * lines * (e.ctrlKey ? 0.01 : 0.0014)));
  }

  private fingerSpread(): number {
    const [a, b] = [...this.fingers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  /** Buttons that act while held carry `data-hold`. */
  private pointerDown(e: PointerEvent): void {
    this.onWake();
    if (e.pointerType === 'touch') this.setDevice(true);
    const button = (e.target as Element).closest?.<HTMLElement>('[data-hold]');
    if (!button || e.button !== 0) return;
    e.preventDefault();
    this.press(e.pointerId, button);
  }

  private press(id: number, button: HTMLElement): void {
    document.querySelector(`.pressed[data-finger="${id}"]`)?.classList.remove('pressed');
    button.classList.add('pressed');
    button.dataset['finger'] = String(id);
    this.hold(`touch:${id}`, button.dataset['hold'] as HoldAction);
  }

  private pointerMove(e: PointerEvent): void {
    if (this.held.has(`touch:${e.pointerId}`)) {
      // A thumb may slide from one button of a pad to its neighbour.
      const button = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-pad] [data-hold]');
      if (button && button.dataset['hold'] !== this.held.get(`touch:${e.pointerId}`)) this.press(e.pointerId, button);
      return;
    }
    const finger = this.fingers.get(e.pointerId);
    if (!finger) return;
    finger.x = e.clientX;
    finger.y = e.clientY;
    const spread = this.fingerSpread();
    if (spread > 0 && this.spread > 0) this.onZoom(spread / this.spread);
    this.spread = spread;
  }

  private pointerEnd(e: PointerEvent): void {
    this.fingers.delete(e.pointerId);
    this.spread = this.fingerSpread();
    document.querySelector(`.pressed[data-finger="${e.pointerId}"]`)?.classList.remove('pressed');
    this.release(`touch:${e.pointerId}`);
  }
}
