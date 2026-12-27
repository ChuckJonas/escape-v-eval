/**
 * Unified keyboard, mouse wheel, pointer, and multi-touch input manager.
 * Preserves all baseline bindings strictly and supports desktop & mobile play.
 */

export class InputManager {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.cb = callbacks;

    this.heldKeys = new Set();
    this.touchHeld = {
      turnLeft: false,
      turnRight: false,
      prograde: false,
      retrograde: false,
      thrust: false,
      warp: false,
      systemView: false,
    };

    // Active pinch gesture state on canvas
    this.activePointers = new Map();
    this.prevPinchDist = null;
    this.pinchZoomFactor = 1;

    this.isTouchDevice =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window || navigator.maxTouchPoints > 0);

    this._bindKeyboard();
    this._bindWheelAndPinch();
  }

  consumePinchScale() {
    const f = this.pinchZoomFactor;
    this.pinchZoomFactor = 1;
    return f;
  }

  getFlightInput() {
    const k = this.heldKeys;
    const t = this.touchHeld;
    return {
      turnLeft: k.has('ArrowLeft') || t.turnLeft,
      turnRight: k.has('ArrowRight') || t.turnRight,
      prograde: k.has('ArrowUp') || t.prograde,
      retrograde: k.has('ArrowDown') || t.retrograde,
      thrust: k.has('Space') || t.thrust,
      warp: k.has('KeyW') || t.warp,
      systemView: k.has('KeyV') || t.systemView,
      zoomOut: k.has('Minus') || k.has('NumpadSubtract'),
      zoomIn: k.has('Equal') || k.has('NumpadAdd'),
    };
  }

  clearHeldInputs() {
    this.heldKeys.clear();
    for (const key of Object.keys(this.touchHeld)) {
      this.touchHeld[key] = false;
    }
    this.activePointers.clear();
    this.prevPinchDist = null;
    this.pinchZoomFactor = 1;
  }

  bindHoldButton(el, actionName) {
    if (!el) return;
    const down = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.cb.onUserInteract?.();
      if (e.pointerId !== undefined && el.setPointerCapture) {
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // ignore if synthetic event
        }
      }
      this.touchHeld[actionName] = true;
      el.classList.add('is-active');
    };
    const up = (e) => {
      e.preventDefault();
      this.touchHeld[actionName] = false;
      el.classList.remove('is-active');
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      this.cb.onUserInteract?.();

      const blockDefaultCodes = [
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'Space',
        'Tab',
        'Minus',
        'Equal',
      ];
      if (blockDefaultCodes.includes(e.code)) {
        e.preventDefault();
      }

      if (e.repeat) return;

      // Run-end screen explicitly has NO keyboard shortcut to start a new run
      if (this.cb.isGameOver?.()) {
        if (e.code === 'Escape') {
          this.cb.onTogglePause?.();
        }
        return;
      }

      if (e.code === 'Escape') {
        e.preventDefault();
        this.cb.onEscape?.();
        return;
      }

      if (e.code === 'Tab') {
        this.cb.onNextTarget?.();
        return;
      }

      if (e.code === 'KeyT') {
        this.cb.onToggleTargetsMenu?.();
        return;
      }

      if (e.code === 'KeyS') {
        this.cb.onToggleStabilizer?.();
        return;
      }

      if (e.code === 'Enter') {
        e.preventDefault();
        this.cb.onOpenStation?.();
        return;
      }

      if (e.code === 'KeyA') {
        this.cb.onToggleAutopilot?.();
        return;
      }

      if (e.code === 'KeyZ') {
        this.cb.onResetAutoZoom?.();
        return;
      }

      this.heldKeys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.heldKeys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.clearHeldInputs();
    });
  }

  _bindWheelAndPinch() {
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.cb.onUserInteract?.();
        const factor = Math.exp(-e.deltaY * 0.0014);
        this.cb.onWheelZoom?.(factor);
      },
      { passive: false }
    );

    this.canvas.addEventListener('pointerdown', (e) => {
      this.cb.onUserInteract?.();
      if (e.pointerType === 'touch') {
        this.isTouchDevice = true;
      }
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        this.prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.activePointers.has(e.pointerId)) return;
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (this.prevPinchDist && this.prevPinchDist > 8 && dist > 8) {
          this.pinchZoomFactor *= dist / this.prevPinchDist;
        }
        this.prevPinchDist = dist;
      }
    });

    const endPtr = (e) => {
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size < 2) {
        this.prevPinchDist = null;
      }
    };
    this.canvas.addEventListener('pointerup', endPtr);
    this.canvas.addEventListener('pointercancel', endPtr);
  }
}
