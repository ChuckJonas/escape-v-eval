/**
 * Input: keys, touch buttons and the mouse wheel become named "holds" (while the key or button
 * is down) and one-shot "actions" (once per press). The game reads holds through
 * syncControls(); nothing in this file changes the simulation directly.
 */

/** Keys held down. Physical key codes, so the layout does not matter. */
/** Zoom factor for one step of pinch or wheel; the same as the camera's wheel notch. */
const PINCH_FACTOR = 1.25;

const HOLD_KEYS = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'prograde',
  ArrowDown: 'retro',
  Space: 'engine',
  KeyW: 'warp',
  KeyV: 'system',
  Minus: 'zoomOut',
  NumpadSubtract: 'zoomOut',
  Equal: 'zoomIn',
  NumpadAdd: 'zoomIn',
};

/** Keys that act once per press. */
const ACTION_KEYS = {
  Tab: 'cycle',
  KeyT: 'map',
  KeyS: 'stab',
  Enter: 'station',
  NumpadEnter: 'station',
  Escape: 'pause',
  KeyQ: 'skip',
};

export class Input {
  /** @param {(action: string) => void} onAction called once for each press */
  constructor(onAction) {
    this.onAction = onAction;
    this.holds = new Set();
    /** Stabilizer switch (S toggles it). On by default. */
    this.stabOn = true;
    /** Zoom steps from the mouse wheel since the last read (positive = zoom in). */
    this.wheelSteps = 0;

    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.keyUp(e));
    // A key released while the window had focus elsewhere would otherwise stay held.
    window.addEventListener('blur', () => this.holds.clear());
  }

  keyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const hold = HOLD_KEYS[e.code];
    if (hold) {
      e.preventDefault();
      this.holds.add(hold);
      return;
    }
    const action = ACTION_KEYS[e.code];
    if (action) {
      e.preventDefault();
      if (!e.repeat) this.act(action);
    }
  }

  keyUp(e) {
    const hold = HOLD_KEYS[e.code];
    if (hold) this.holds.delete(hold);
  }

  /** Route an action. The stabilizer switch is kept here, so every input source shares it. */
  act(action) {
    if (action === 'stab') this.stabOn = !this.stabOn;
    this.onAction(action);
  }

  press(name) {
    this.holds.add(name);
  }

  release(name) {
    this.holds.delete(name);
  }

  has(name) {
    return this.holds.has(name);
  }

  /** Mouse wheel over the view: each notch is one zoom step. */
  wheel(e) {
    e.preventDefault();
    this.wheelSteps += e.deltaY < 0 ? 1 : -1;
  }

  /** Read and clear the accumulated wheel steps. */
  takeWheel() {
    const s = this.wheelSteps;
    this.wheelSteps = 0;
    return s;
  }

  /**
   * The game view. The mouse wheel zooms by notches. A two-finger pinch zooms by the ratio of
   * the finger spacing, in the same units, so the zoom follows the fingers.
   */
  bindView(el) {
    el.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    const touches = new Map();
    let spacing = 0;
    const gap = () => {
      const [a, b] = [...touches.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) spacing = gap();
    });
    el.addEventListener('pointermove', (e) => {
      if (!touches.has(e.pointerId)) return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size !== 2) return;
      const now = gap();
      if (spacing > 0 && now > 0) this.wheelSteps += Math.log(now / spacing) / Math.log(PINCH_FACTOR);
      spacing = now;
    });
    const release = (e) => {
      touches.delete(e.pointerId);
      if (touches.size === 2) spacing = gap();
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
  }

  /**
   * Bind a button element. data-hold="name" holds while pressed; data-action="name" fires once
   * per press. The pointer is captured so a drag off the button still releases it.
   */
  bindButton(el) {
    const hold = el.dataset.hold;
    const action = el.dataset.action;
    const down = (e) => {
      e.preventDefault();
      el.setPointerCapture?.(e.pointerId);
      if (hold) this.holds.add(hold);
      if (action) this.act(action);
    };
    const up = () => {
      if (hold) this.holds.delete(hold);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }
}

/** Copy the held inputs into the game's control state for the next physics steps. */
export function syncControls(game, input) {
  const c = game.controls;
  const flying = !game.paused && !game.over && !!game.ship;
  c.left = flying && input.has('left');
  c.right = flying && input.has('right');
  c.prograde = flying && input.has('prograde');
  c.retro = flying && input.has('retro');
  c.engine = flying && input.has('engine');
  c.stab = input.stabOn;
}
