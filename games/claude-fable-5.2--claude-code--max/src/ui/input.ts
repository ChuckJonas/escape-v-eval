/**
 * Player input: keyboard, mouse wheel, touch buttons and pinch.
 *
 * Two kinds of action exist.  Hold actions (turn, engine, warp...) are true
 * for as long as a key or a touch button is down; keyboard and touch are
 * tracked separately so that releasing one does not release the other.
 * Tap actions (stabilizer, next target, open the map...) fire once.
 *
 * While a menu is open the flight keys are disconnected and the keys are
 * given to the menu instead (see `menuKeys`).
 */

export type HoldAction = 'left' | 'right' | 'prograde' | 'retrograde' | 'engine' | 'warp' | 'system' | 'zoomIn' | 'zoomOut';

export type TapAction =
  | 'stabilizer'
  | 'nextTarget'
  | 'map'
  | 'port'
  | 'pause'
  | 'skip'
  | 'tow'
  | 'autoland'
  | 'orbit'
  | 'booster'
  | 'autoZoom';

/** Baseline keys, by the character the key produces. */
const HOLD_KEYS: Record<string, HoldAction> = {
  arrowleft: 'left',
  arrowright: 'right',
  arrowup: 'prograde',
  arrowdown: 'retrograde',
  ' ': 'engine',
  w: 'warp',
  v: 'system',
  '-': 'zoomOut',
  _: 'zoomOut',
  '=': 'zoomIn',
  '+': 'zoomIn',
};

const TAP_KEYS: Record<string, TapAction> = {
  s: 'stabilizer',
  tab: 'nextTarget',
  t: 'map',
  enter: 'port',
  escape: 'pause',
  // Additions to the baseline.
  x: 'skip',
  c: 'tow',
  l: 'autoland',
  o: 'orbit',
  b: 'booster',
  z: 'autoZoom',
};

/** The same keys by position, for keyboard layouts that produce other characters. */
const CODE_KEYS: Record<string, string> = {
  Space: ' ',
  Minus: '-',
  Equal: '=',
  NumpadSubtract: '-',
  NumpadAdd: '+',
  NumpadEnter: 'enter',
  KeyS: 's',
  KeyW: 'w',
  KeyV: 'v',
  KeyT: 't',
  KeyX: 'x',
  KeyC: 'c',
  KeyL: 'l',
  KeyO: 'o',
  KeyB: 'b',
  KeyZ: 'z',
};

const WHEEL_ZOOM = 0.0016;
const DOUBLE_TAP_TIME = 320;
const DOUBLE_TAP_DIST = 32;
/** How long after a finger leaves a tap button the browser's click for that tap may still arrive, ms. */
const TAP_CLICK_TIME = 400;

export class Input {
  /** Called once per tap action. */
  onTap: (action: TapAction) => void = () => {};
  /** Called on the first key or touch, so that sound may start. */
  onGesture: () => void = () => {};
  /**
   * Set while a menu is open: receives every key (lower case).  Returns true
   * when it used the key, which also stops the browser's default action.
   */
  menuKeys: ((key: string, ev: KeyboardEvent) => boolean) | null = null;

  private readonly keyHeld = new Set<HoldAction>();
  private readonly keyOf = new Map<string, HoldAction>();
  private readonly touchHeld = new Map<HoldAction, number>();
  private zoom = 1;
  private readonly pinch = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private lastTap = { time: 0, x: 0, y: 0 };
  /** Until this moment (performance.now) a click is the tail of a tap on a touch button: see `bindButtons`. */
  private tapClickUntil = 0;

  constructor(canvas: HTMLCanvasElement, touchRoot: HTMLElement) {
    window.addEventListener('keydown', (ev) => this.keyDown(ev));
    window.addEventListener('keyup', (ev) => this.keyUp(ev));
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
    window.addEventListener('contextmenu', (ev) => ev.preventDefault());
    // A tap button acts when the finger goes down.  When the finger lifts, the
    // browser still sends a click, to whatever lies under it by then: an entry
    // of the menu that the tap has just opened.  That click is taken away.
    const lifted = (): void => {
      if (this.tapClickUntil === Infinity) this.tapClickUntil = performance.now() + TAP_CLICK_TIME;
    };
    window.addEventListener('pointerup', lifted, true);
    window.addEventListener('pointercancel', lifted, true);
    window.addEventListener(
      'click',
      (ev) => {
        if (performance.now() >= this.tapClickUntil) return;
        this.tapClickUntil = 0;
        ev.stopPropagation();
        ev.preventDefault();
      },
      true,
    );

    canvas.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        const lines = ev.deltaMode === 1 ? 33 : ev.deltaMode === 2 ? 400 : 1;
        this.zoom *= Math.exp(-ev.deltaY * lines * WHEEL_ZOOM);
      },
      { passive: false },
    );
    this.bindPinch(canvas);
    this.bindButtons(touchRoot);
  }

  /** Is a hold action active right now, from the keyboard or from a touch button? */
  held(action: HoldAction): boolean {
    return this.keyHeld.has(action) || (this.touchHeld.get(action) ?? 0) > 0;
  }

  /** Zoom factor from the wheel and from pinching since the last call. */
  takeZoom(): number {
    const z = this.zoom;
    this.zoom = 1;
    return z;
  }

  /** Let go of everything: the window lost focus, or a menu opened. */
  releaseAll(): void {
    this.keyHeld.clear();
    this.keyOf.clear();
    this.touchHeld.clear();
    this.pinch.clear();
    for (const b of Array.from(document.querySelectorAll('button.down'))) b.classList.remove('down');
  }

  // -------------------------------------------------------------------------
  // Keyboard

  /** The name of a key: the character it produces, or else its position on the keyboard. */
  private keyName(ev: KeyboardEvent): string {
    const key = ev.key.toLowerCase();
    if (key in HOLD_KEYS || key in TAP_KEYS) return key;
    return CODE_KEYS[ev.code] ?? key;
  }

  private keyDown(ev: KeyboardEvent): void {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    this.onGesture();
    const key = this.keyName(ev);
    if (this.menuKeys) {
      if (this.menuKeys(key, ev)) ev.preventDefault();
      return;
    }
    const hold = HOLD_KEYS[key];
    if (hold) {
      ev.preventDefault();
      this.keyHeld.add(hold);
      // Remember by physical key: Shift may change the character before release.
      this.keyOf.set(ev.code, hold);
      return;
    }
    const tap = TAP_KEYS[key];
    if (tap) {
      ev.preventDefault();
      if (!ev.repeat) this.onTap(tap);
    }
  }

  private keyUp(ev: KeyboardEvent): void {
    const hold = this.keyOf.get(ev.code) ?? HOLD_KEYS[this.keyName(ev)];
    if (!hold) return;
    this.keyOf.delete(ev.code);
    // Two keys can map to one action (- and _): release only when none is left.
    for (const other of this.keyOf.values()) if (other === hold) return;
    this.keyHeld.delete(hold);
  }

  // -------------------------------------------------------------------------
  // Touch buttons

  /** Wire every button with a `data-hold` or `data-tap` attribute inside `root`. */
  bindButtons(root: HTMLElement): void {
    for (const button of Array.from(root.querySelectorAll<HTMLElement>('[data-hold]'))) {
      const action = button.dataset.hold as HoldAction;
      const pointers = new Set<number>();
      const release = (ev: PointerEvent): void => {
        if (!pointers.delete(ev.pointerId)) return;
        this.touchHeld.set(action, Math.max(0, (this.touchHeld.get(action) ?? 0) - 1));
        if (pointers.size === 0) button.classList.remove('down');
      };
      button.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        this.onGesture();
        if (pointers.has(ev.pointerId)) return;
        pointers.add(ev.pointerId);
        try {
          button.setPointerCapture(ev.pointerId);
        } catch {
          // Capture is a convenience only.
        }
        this.touchHeld.set(action, (this.touchHeld.get(action) ?? 0) + 1);
        button.classList.add('down');
      });
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
    }
    for (const button of Array.from(root.querySelectorAll<HTMLElement>('[data-tap]'))) {
      const action = button.dataset.tap as TapAction;
      button.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        this.onGesture();
        button.classList.add('down');
        this.tapClickUntil = Infinity;
        this.onTap(action);
      });
      const up = (): void => button.classList.remove('down');
      button.addEventListener('pointerup', up);
      button.addEventListener('pointercancel', up);
      button.addEventListener('pointerleave', up);
    }
  }

  // -------------------------------------------------------------------------
  // Pinch and double tap on the flight view

  private bindPinch(canvas: HTMLCanvasElement): void {
    const spread = (): number => {
      const pts = Array.from(this.pinch.values());
      return pts.length >= 2 ? Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y) : 0;
    };
    canvas.addEventListener('pointerdown', (ev) => {
      this.onGesture();
      if (ev.pointerType === 'mouse') return;
      this.pinch.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      this.pinchDist = spread();
      if (this.pinch.size === 1) {
        const now = performance.now();
        const near = Math.hypot(ev.clientX - this.lastTap.x, ev.clientY - this.lastTap.y) < DOUBLE_TAP_DIST;
        if (now - this.lastTap.time < DOUBLE_TAP_TIME && near) {
          this.onTap('autoZoom');
          this.lastTap.time = 0;
        } else {
          this.lastTap = { time: now, x: ev.clientX, y: ev.clientY };
        }
      }
    });
    canvas.addEventListener('pointermove', (ev) => {
      const p = this.pinch.get(ev.pointerId);
      if (!p) return;
      p.x = ev.clientX;
      p.y = ev.clientY;
      if (this.pinch.size >= 2) {
        const d = spread();
        if (this.pinchDist > 10 && d > 10) this.zoom *= d / this.pinchDist;
        this.pinchDist = d;
      }
    });
    const end = (ev: PointerEvent): void => {
      this.pinch.delete(ev.pointerId);
      this.pinchDist = spread();
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', end);
  }
}
