/* Escape-V — keyboard, mouse wheel, touch buttons and pinch zoom.
 * Hold actions are read as a state every physics step; one-shot actions are
 * queued and consumed once per frame. When a menu is open, keys go to it. */
(function (EV) {
  'use strict';

  const HOLD_KEYS = {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'pro', ArrowDown: 'retro',
    Space: 'engine', KeyW: 'warp', KeyV: 'sysView',
    Minus: 'zoomOut', NumpadSubtract: 'zoomOut', Equal: 'zoomIn', NumpadAdd: 'zoomIn',
  };
  const PRESS_KEYS = {
    KeyS: 'stab', Tab: 'nextTarget', KeyT: 'map', Enter: 'dock', NumpadEnter: 'dock',
    Escape: 'pause', KeyA: 'auto', KeyX: 'skip', KeyM: 'mute',
  };

  class Input {
    constructor(canvas) {
      this.hold = {};
      this.touchHold = {};
      this.queue = [];
      this.wheel = 0;
      this.pinch = 1;
      this.menuHandler = null;    // function(key, event) -> true if handled
      this.anyKeyHandler = null;
      this.usingTouch = false;
      this.pointers = new Map();
      this.pinchDist = 0;

      window.addEventListener('keydown', (e) => this.onKey(e, true));
      window.addEventListener('keyup', (e) => this.onKey(e, false));
      window.addEventListener('blur', () => { this.hold = {}; this.touchHold = {}; });
      canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        this.wheel += -Math.sign(e.deltaY) * Math.min(3, Math.abs(e.deltaY) / 60 || 1);
      }, { passive: false });
      // pinch zoom on the play area
      canvas.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch') this.usingTouch = true;
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pointers.size === 2) this.pinchDist = this.pDist();
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!this.pointers.has(e.pointerId)) return;
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pointers.size === 2) {
          const d = this.pDist();
          if (this.pinchDist > 0 && d > 0) this.pinch *= d / this.pinchDist;
          this.pinchDist = d;
        }
      });
      const up = (e) => { this.pointers.delete(e.pointerId); this.pinchDist = this.pointers.size === 2 ? this.pDist() : 0; };
      canvas.addEventListener('pointerup', up);
      canvas.addEventListener('pointercancel', up);
      canvas.addEventListener('pointerleave', up);
      window.addEventListener('touchstart', () => { this.usingTouch = true; document.body.classList.add('touch'); }, { passive: true });
    }

    pDist() {
      const p = [...this.pointers.values()];
      return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
    }

    onKey(e, down) {
      const code = e.code;
      if (down && this.anyKeyHandler && this.anyKeyHandler(code, e)) { e.preventDefault(); return; }
      if (down && this.menuHandler && this.menuHandler(code, e)) { e.preventDefault(); this.hold = {}; return; }
      if (HOLD_KEYS[code]) {
        e.preventDefault();
        if (this.menuHandler && down) return;
        this.hold[HOLD_KEYS[code]] = down;
        if (down && this.usingTouch) { this.usingTouch = false; document.body.classList.remove('touch'); }
        return;
      }
      if (PRESS_KEYS[code]) {
        e.preventDefault();
        if (down && !e.repeat) this.queue.push(PRESS_KEYS[code]);
      }
      // "+" typed with shift on some layouts
      if (e.key === '+' ) { this.hold.zoomIn = down; e.preventDefault(); }
    }

    /** Binds on-screen touch buttons: [data-hold] and [data-press] elements. */
    bindTouch(root) {
      root.querySelectorAll('[data-hold]').forEach((el) => {
        const action = el.dataset.hold;
        const ids = new Set();
        const set = () => { this.touchHold[action] = ids.size > 0; el.classList.toggle('on', ids.size > 0); };
        el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); ids.add(e.pointerId); this.usingTouch = true; set(); });
        const rel = (e) => { ids.delete(e.pointerId); set(); };
        el.addEventListener('pointerup', rel);
        el.addEventListener('pointercancel', rel);
        el.addEventListener('lostpointercapture', rel);
        el.addEventListener('contextmenu', (e) => e.preventDefault());
      });
      root.querySelectorAll('[data-press]').forEach((el) => {
        el.addEventListener('pointerdown', (e) => { e.preventDefault(); this.queue.push(el.dataset.press); el.classList.add('on'); });
        const off = () => el.classList.remove('on');
        el.addEventListener('pointerup', off);
        el.addEventListener('pointercancel', off);
        el.addEventListener('pointerleave', off);
        el.addEventListener('contextmenu', (e) => e.preventDefault());
      });
    }

    /** Current hold state (keyboard OR touch). */
    state() {
      const h = this.hold, t = this.touchHold;
      return {
        left: !!(h.left || t.left), right: !!(h.right || t.right),
        pro: !!(h.pro || t.pro), retro: !!(h.retro || t.retro),
        engine: !!(h.engine || t.engine), warp: !!(h.warp || t.warp),
        sysView: !!(h.sysView || t.sysView),
        zoom: (h.zoomIn ? 1 : 0) - (h.zoomOut ? 1 : 0),
      };
    }

    /** One-shot actions since the last call. */
    take() { const q = this.queue; this.queue = []; return q; }
    takeWheel() { const w = this.wheel; this.wheel = 0; return w; }
    takePinch() { const p = this.pinch; this.pinch = 1; return p; }
    releaseAll() { this.hold = {}; this.touchHold = {}; }
  }

  EV.Input = Input;
})(window.EV = window.EV || {});
