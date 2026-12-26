// Keyboard, mouse wheel, touch buttons and pinch, reduced to held flags and one-shot actions.
const HOLD_KEYS = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'pro', ArrowDown: 'retro',
  Space: 'thrust', KeyW: 'warp', KeyV: 'system', Minus: 'out', Equal: 'in',
  NumpadSubtract: 'out', NumpadAdd: 'in',
};
const PRESS_KEYS = {
  KeyS: 'stab', Tab: 'next', KeyT: 'map', Enter: 'station', NumpadEnter: 'station', Escape: 'pause',
  KeyL: 'autoland', KeyO: 'orbit', KeyX: 'skip',
};

export class Input {
  constructor(canvas, { onAction, onZoom, inMenu }) {
    this.keys = new Set();
    this.touch = new Map(); // pointerId -> {name, button}
    this.fingers = new Map();
    this.pinch = 0;

    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (inMenu()) return onAction('menukey', e);
      const hold = HOLD_KEYS[e.code], press = PRESS_KEYS[e.code];
      if (hold || press) e.preventDefault();
      if (hold) this.keys.add(hold);
      if (press && !e.repeat) onAction(press);
    });
    window.addEventListener('keyup', (e) => {
      const hold = HOLD_KEYS[e.code];
      if (hold) this.keys.delete(hold);
    });
    window.addEventListener('blur', () => this.release());

    for (const button of document.querySelectorAll('[data-hold]')) {
      button.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try { button.setPointerCapture(e.pointerId); } catch { /* synthetic event */ }
        this.touch.set(e.pointerId, { name: button.dataset.hold, button });
        button.classList.add('held');
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        button.addEventListener(type, (e) => { this.touch.delete(e.pointerId); button.classList.remove('held'); });
      }
    }
    for (const button of document.querySelectorAll('[data-action]')) {
      // Fire on press so a second thumb works while the first one is held down.
      button.addEventListener('pointerdown', (e) => { e.preventDefault(); onAction(button.dataset.action); });
    }
    document.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('wheel', (e) => { e.preventDefault(); onZoom(Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    canvas.addEventListener('pointerdown', (e) => this.fingers.set(e.pointerId, [e.clientX, e.clientY]));
    canvas.addEventListener('pointermove', (e) => {
      if (!this.fingers.has(e.pointerId)) return;
      this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.fingers.size !== 2) return;
      const [a, b] = [...this.fingers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (this.pinch && d) onZoom(d / this.pinch);
      this.pinch = d;
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
      canvas.addEventListener(type, (e) => { this.fingers.delete(e.pointerId); this.pinch = 0; });
    }
  }

  held(name) {
    if (this.keys.has(name)) return true;
    for (const t of this.touch.values()) if (t.name === name) return true;
    return false;
  }

  release() {
    this.keys.clear();
    for (const t of this.touch.values()) t.button.classList.remove('held');
    this.touch.clear();
  }

  snapshot() {
    return {
      turn: (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0),
      hold: this.held('pro') ? 1 : this.held('retro') ? -1 : 0,
      thrust: this.held('thrust'),
      warp: this.held('warp'),
    };
  }
}
