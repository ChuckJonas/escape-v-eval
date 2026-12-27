// Keyboard, mouse wheel and touch, turned into two things: controls that are
// held down, and one-shot actions. Several sources may hold the same control
// (a key and a finger), so each is tracked until all of them let go.

const HELD_KEYS = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'prograde',
  ArrowDown: 'retrograde',
  Space: 'throttle',
  KeyW: 'warp',
  Minus: 'zoomOut',
  NumpadSubtract: 'zoomOut',
  Equal: 'zoomIn',
  NumpadAdd: 'zoomIn',
  KeyV: 'view',
};

const ACTION_KEYS = {
  KeyS: 'stab',
  Tab: 'next',
  KeyT: 'map',
  Enter: 'station',
  NumpadEnter: 'station',
  Escape: 'pause',
  // Extras, never needed to play.
  KeyO: 'orbit',
  KeyL: 'land',
  KeyK: 'approach',
  KeyX: 'skip',
  Backspace: 'skip',
  KeyZ: 'autozoom',
  Digit0: 'autozoom',
};

/**
 * Calls `action` when a press is released over the element. Unlike `click`,
 * this also works for a second finger while the first one holds the engine.
 */
export function onTap(element, action) {
  const armed = new Set();
  element.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    e.preventDefault();
    armed.add(e.pointerId);
  });
  element.addEventListener('pointerup', (e) => {
    if (!armed.delete(e.pointerId)) return;
    const r = element.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) action(e);
  });
  element.addEventListener('pointercancel', (e) => armed.delete(e.pointerId));
  // No synthetic click afterwards: it could land on a screen that just opened.
  element.addEventListener('touchend', (e) => e.preventDefault(), { passive: false });
}

export class Input {
  constructor(canvas, onAction) {
    this.held = new Map(); // control -> set of sources holding it
    this.onAction = onAction;
    this.zoomFactor = 1; // from the wheel and pinching, consumed each frame
    this.pinch = new Map();
    this.bindKeys();
    this.bindCanvas(canvas);
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => this.releaseAll());
  }

  press(control, source) {
    if (!this.held.has(control)) this.held.set(control, new Set());
    this.held.get(control).add(source);
  }

  release(control, source) {
    this.held.get(control)?.delete(source);
  }

  releaseAll() {
    this.held.clear();
    this.pinch.clear();
    for (const el of document.querySelectorAll('[data-hold].down')) el.classList.remove('down');
  }

  isHeld(control) {
    return (this.held.get(control)?.size ?? 0) > 0;
  }

  /** The flight controls in the form the game expects. */
  controls() {
    return {
      turn: (this.isHeld('left') ? 1 : 0) - (this.isHeld('right') ? 1 : 0),
      prograde: this.isHeld('prograde'),
      retrograde: this.isHeld('retrograde'),
      throttle: this.isHeld('throttle'),
      warp: this.isHeld('warp'),
    };
  }

  /** Zoom change for this frame, as a factor. */
  zoom(dt) {
    let factor = this.zoomFactor;
    this.zoomFactor = 1;
    if (this.isHeld('zoomIn')) factor *= Math.exp(1.8 * dt);
    if (this.isHeld('zoomOut')) factor *= Math.exp(-1.8 * dt);
    return factor;
  }

  bindKeys() {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const held = HELD_KEYS[e.code];
      const action = ACTION_KEYS[e.code];
      // Stop scrolling, focus moving, and Space or Enter pressing a button.
      if (held || action) e.preventDefault();
      if (held) this.press(held, e.code);
      else if (action && !e.repeat) this.onAction(action);
    });
    window.addEventListener('keyup', (e) => {
      const held = HELD_KEYS[e.code];
      // Some browsers press a focused button when Space comes up.
      if (held || ACTION_KEYS[e.code]) e.preventDefault();
      if (held) this.release(held, e.code);
      if (held || ACTION_KEYS[e.code]) e.preventDefault();
    });
  }

  bindCanvas(canvas) {
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const delta = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
        this.zoomFactor *= Math.exp(-Math.max(-240, Math.min(240, delta)) * 0.0016);
      },
      { passive: false },
    );
    // Pinch with two fingers on the view.
    const spread = () => {
      const [a, b] = [...this.pinch.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      this.pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = this.pinch.get(e.pointerId);
      if (!p) return;
      const before = this.pinch.size === 2 ? spread() : 0;
      p.x = e.clientX;
      p.y = e.clientY;
      if (before > 10) this.zoomFactor *= spread() / before;
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
      canvas.addEventListener(type, (e) => this.pinch.delete(e.pointerId));
    }
  }

  /**
   * Wires up on-screen buttons: data-hold="control" is held while touched,
   * data-action="name" fires once per press.
   */
  bindButtons(root) {
    for (const button of root.querySelectorAll('[data-hold]')) {
      const control = button.dataset.hold;
      const end = (e) => {
        this.release(control, e.pointerId);
        if (!this.isHeld(control)) button.classList.remove('down');
      };
      button.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        button.setPointerCapture(e.pointerId);
        button.classList.add('down');
        this.press(control, e.pointerId);
      });
      button.addEventListener('pointerup', end);
      button.addEventListener('pointercancel', end);
      button.addEventListener('lostpointercapture', end);
    }
    for (const button of root.querySelectorAll('[data-action]')) {
      onTap(button, () => this.onAction(button.dataset.action));
    }
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }
}
