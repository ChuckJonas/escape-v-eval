/**
 * Escape-V — Baseline Keyboard, Mouse Wheel, Touch Button & Pinch-Zoom Input Manager
 *
 * Strictly preserves all baseline key meanings:
 *   ← / → : Turn left (CCW) / right (CW) (hold)
 *   ↑ / ↓ : Point prograde / retrograde (hold)
 *   Space : Main engine (hold)
 *   S     : Stabilizer on / off
 *   W     : Time warp (hold)
 *   - / = : Zoom out / in (hold) or mouse wheel / two-finger pinch
 *   Tab   : Next mission target
 *   T     : Targets menu and map
 *   V     : Show the star system (hold)
 *   Enter : Open the station when landed
 *   Esc   : Pause, settings, and controls help
 *   (New run has NO keyboard hotkey — button only on run-end screen!)
 */

import { CAMERA } from './config.js';
import { hypot2 } from './math.js';

export class InputManager {
  constructor(game, canvas) {
    this.game = game;
    this.canvas = canvas;

    this.controls = {
      turnLeft: false,
      turnRight: false,
      prograde: false,
      retrograde: false,
      engine: false,
      timeWarp: false,
      zoomOut: false,
      zoomIn: false,
      showSystem: false,
    };

    // Separate tracking for keyboard vs touch so releasing one doesn't cancel the other
    this._keyHeld = { ...this.controls };
    this._touchHeld = { ...this.controls };
    this._pinchPointers = new Map();
    this._lastPinchDist = 0;

    this._bindKeyboard();
    this._bindWheelAndPinch();
    this._bindTouchButtons();
  }

  resetAllHeld() {
    for (const k of Object.keys(this.controls)) {
      this._keyHeld[k] = false;
      this._touchHeld[k] = false;
      this.controls[k] = false;
    }
    document.querySelectorAll('.t-btn.pressed').forEach((b) => b.classList.remove('pressed'));
  }

  _syncControl(name) {
    this.controls[name] = Boolean(this._keyHeld[name] || this._touchHeld[name]);
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      this.game.audio.unlock();
      const modal = this.game.ui.activeModal;

      // CRITICAL RULE: On run-end screen, NO key starts a new run!
      if (modal === 'gameover') {
        if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Tab') {
          e.preventDefault();
        }
        return;
      }

      // Modal-level shortcuts (Esc, T, Enter)
      if (e.code === 'Escape' && !e.repeat) {
        e.preventDefault();
        this.resetAllHeld();
        this.game.ui.togglePauseModal();
        return;
      }

      if (e.code === 'KeyT' && !e.repeat) {
        if (modal === null || modal === 'map') {
          e.preventDefault();
          this.resetAllHeld();
          this.game.ui.toggleMapModal();
          return;
        }
      }

      if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat) {
        if (modal === null && this.game.ship.landed) {
          e.preventDefault();
          this.resetAllHeld();
          this.game.ui.openStationModal();
          return;
        } else if (modal === 'station') {
          e.preventDefault();
          this.game.ui.closeModal();
          return;
        }
      }

      // When a modal is open, suppress flight holds so ship doesn't fire engine behind menus
      if (modal !== null) {
        if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
        return;
      }

      switch (e.code) {
        case 'ArrowLeft':
          e.preventDefault();
          this._keyHeld.turnLeft = true;
          this._syncControl('turnLeft');
          break;
        case 'ArrowRight':
          e.preventDefault();
          this._keyHeld.turnRight = true;
          this._syncControl('turnRight');
          break;
        case 'ArrowUp':
          e.preventDefault();
          this._keyHeld.prograde = true;
          this._syncControl('prograde');
          break;
        case 'ArrowDown':
          e.preventDefault();
          this._keyHeld.retrograde = true;
          this._syncControl('retrograde');
          break;
        case 'Space':
          e.preventDefault();
          // Blur any focused HUD button so Space strictly fires the main engine!
          if (document.activeElement && document.activeElement !== document.body) {
            document.activeElement.blur();
          }
          this._keyHeld.engine = true;
          this._syncControl('engine');
          break;
        case 'KeyS':
          if (!e.repeat) {
            e.preventDefault();
            this.game.toggleStabilizer();
          }
          break;
        case 'KeyW':
          e.preventDefault();
          this._keyHeld.timeWarp = true;
          this._syncControl('timeWarp');
          break;
        case 'Minus':
        case 'NumpadSubtract':
          e.preventDefault();
          this._keyHeld.zoomOut = true;
          this._syncControl('zoomOut');
          break;
        case 'Equal':
        case 'NumpadAdd':
          e.preventDefault();
          this._keyHeld.zoomIn = true;
          this._syncControl('zoomIn');
          break;
        case 'Tab':
          e.preventDefault();
          if (!e.repeat) {
            this.game.cycleMissionTarget();
          }
          break;
        case 'KeyV':
          e.preventDefault();
          this._keyHeld.showSystem = true;
          this._syncControl('showSystem');
          break;
        default:
          // Fallback check for layouts where '-' or '=' map to different codes
          if (e.key === '-' || e.key === '_') {
            this._keyHeld.zoomOut = true;
            this._syncControl('zoomOut');
          } else if (e.key === '=' || e.key === '+') {
            this._keyHeld.zoomIn = true;
            this._syncControl('zoomIn');
          }
          break;
      }
    });

    window.addEventListener('keyup', (e) => {
      switch (e.code) {
        case 'ArrowLeft':
          this._keyHeld.turnLeft = false;
          this._syncControl('turnLeft');
          break;
        case 'ArrowRight':
          this._keyHeld.turnRight = false;
          this._syncControl('turnRight');
          break;
        case 'ArrowUp':
          this._keyHeld.prograde = false;
          this._syncControl('prograde');
          break;
        case 'ArrowDown':
          this._keyHeld.retrograde = false;
          this._syncControl('retrograde');
          break;
        case 'Space':
          this._keyHeld.engine = false;
          this._syncControl('engine');
          break;
        case 'KeyW':
          this._keyHeld.timeWarp = false;
          this._syncControl('timeWarp');
          break;
        case 'Minus':
        case 'NumpadSubtract':
          this._keyHeld.zoomOut = false;
          this._syncControl('zoomOut');
          break;
        case 'Equal':
        case 'NumpadAdd':
          this._keyHeld.zoomIn = false;
          this._syncControl('zoomIn');
          break;
        case 'KeyV':
          this._keyHeld.showSystem = false;
          this._syncControl('showSystem');
          break;
        default:
          if (e.key === '-' || e.key === '_') {
            this._keyHeld.zoomOut = false;
            this._syncControl('zoomOut');
          } else if (e.key === '=' || e.key === '+') {
            this._keyHeld.zoomIn = false;
            this._syncControl('zoomIn');
          }
          break;
      }
    });

    window.addEventListener('blur', () => this.resetAllHeld());
  }

  _bindWheelAndPinch() {
    // Mouse wheel smooth zoom
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.game.ui.isPausedByModal()) return;
        e.preventDefault();
        const factor = Math.exp(-e.deltaY * 0.0014);
        this.game.renderer.adjustManualZoom(factor);
      },
      { passive: false }
    );

    // Two-finger pinch zoom on canvas
    this.canvas.addEventListener('pointerdown', (e) => {
      this.game.audio.unlock();
      this._pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this._pinchPointers.size === 2) {
        const pts = [...this._pinchPointers.values()];
        this._lastPinchDist = hypot2(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this._pinchPointers.has(e.pointerId)) return;
      this._pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this._pinchPointers.size === 2 && !this.game.ui.isPausedByModal()) {
        const pts = [...this._pinchPointers.values()];
        const dist = hypot2(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (this._lastPinchDist > 8 && dist > 8) {
          this.game.renderer.adjustManualZoom(dist / this._lastPinchDist);
        }
        this._lastPinchDist = dist;
      }
    });

    const endPointer = (e) => {
      this._pinchPointers.delete(e.pointerId);
      if (this._pinchPointers.size < 2) {
        this._lastPinchDist = 0;
      }
    };
    this.canvas.addEventListener('pointerup', endPointer);
    this.canvas.addEventListener('pointercancel', endPointer);
  }

  _bindTouchButtons() {
    const bindHold = (id, controlKey) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      const activeIds = new Set();

      const press = (e) => {
        e.preventDefault();
        this.game.audio.unlock();
        activeIds.add(e.pointerId);
        btn.classList.add('pressed');
        this._touchHeld[controlKey] = true;
        this._syncControl(controlKey);
      };

      const release = (e) => {
        if (!activeIds.has(e.pointerId)) return;
        activeIds.delete(e.pointerId);
        if (activeIds.size === 0) {
          btn.classList.remove('pressed');
          this._touchHeld[controlKey] = false;
          this._syncControl(controlKey);
        }
      };

      btn.addEventListener('pointerdown', press);
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    };

    bindHold('touch-left', 'turnLeft');
    bindHold('touch-right', 'turnRight');
    bindHold('touch-prograde', 'prograde');
    bindHold('touch-retrograde', 'retrograde');
    bindHold('touch-engine', 'engine');
    bindHold('touch-warp', 'timeWarp');
    bindHold('touch-sys', 'showSystem');

    // One-tap toggle touch buttons
    const stabBtn = document.getElementById('touch-stab');
    stabBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.game.audio.unlock();
      this.game.toggleStabilizer();
    });

    const dockBtn = document.getElementById('touch-station');
    dockBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.game.audio.unlock();
      if (this.game.ship.landed) {
        this.resetAllHeld();
        this.game.ui.openStationModal();
      }
    });
  }

  /**
   * Apply continuous smooth `-` / `=` zoom holds per real frame dt.
   */
  updateContinuousZoom(realDt) {
    if (this.game.ui.isPausedByModal()) return;
    if (this.controls.zoomIn && !this.controls.zoomOut) {
      this.game.renderer.adjustManualZoom(Math.pow(CAMERA.MANUAL_ZOOM_RATE, realDt));
    } else if (this.controls.zoomOut && !this.controls.zoomIn) {
      this.game.renderer.adjustManualZoom(Math.pow(1 / CAMERA.MANUAL_ZOOM_RATE, realDt));
    }
  }
}
