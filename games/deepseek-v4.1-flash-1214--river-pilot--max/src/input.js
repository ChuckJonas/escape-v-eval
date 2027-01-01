// Keyboard, pointer and touch input. Holds are merged across devices so a
// phone finger and a keyboard never fight each other.

const HOLD_KEYS = {
  ArrowLeft: 'turnLeft',
  ArrowRight: 'turnRight',
  ArrowUp: 'prograde',
  ArrowDown: 'retrograde',
  Space: 'engine',
  KeyW: 'warp',
  KeyV: 'showSystem',
  Minus: 'zoomOut',
  NumpadSubtract: 'zoomOut',
  Equal: 'zoomIn',
  NumpadAdd: 'zoomIn',
};
const TAP_KEYS = {
  Tab: 'nextTarget',
  KeyT: 'map',
  Enter: 'station',
  NumpadEnter: 'station',
  Escape: 'pause',
  KeyS: 'stab',
  KeyX: 'skip',
  KeyC: 'fit',
  KeyH: 'gyro',
  KeyR: 'tug',
};
const HOLD_ACTIONS = ['turnLeft', 'turnRight', 'prograde', 'retrograde', 'engine', 'warp', 'showSystem', 'zoomIn', 'zoomOut'];

export function createInput(opts) {
  const { onAction, onZoom, onPinch, isTouch } = opts;
  const keyHeld = new Set();
  const touchCount = Object.create(null);
  const state = Object.create(null);
  const holdButtons = new Map(); // action -> [elements]
  let enabled = true;

  for (const a of HOLD_ACTIONS) { touchCount[a] = 0; state[a] = false; }

  function refresh(action) {
    const kd = keyHeld.has(action);
    const td = (touchCount[action] || 0) > 0;
    const down = kd || td;
    if (state[action] !== down) {
      state[action] = down;
      const els = holdButtons.get(action);
      if (els) for (const el of els) el.classList.toggle('down', down);
    }
  }

  function clearAll() {
    for (const a of HOLD_ACTIONS) {
      keyHeld.delete(a);
      touchCount[a] = 0;
      refresh(a);
    }
  }

  function onKeyDown(e) {
    if (!enabled) return;
    const hold = HOLD_KEYS[e.code];
    if (hold) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      if (!e.repeat) {
        keyHeld.add(hold);
        refresh(hold);
      }
      return;
    }
    const tap = TAP_KEYS[e.code];
    if (tap) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Only swallow keys the game actually uses.
      e.preventDefault();
      if (!e.repeat) onAction(tap, e);
    }
  }

  function onKeyUp(e) {
    const hold = HOLD_KEYS[e.code];
    if (hold) {
      keyHeld.delete(hold);
      refresh(hold);
    }
  }

  window.addEventListener('keydown', onKeyDown, { passive: false });
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', clearAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearAll(); });

  // ---- Hold buttons (touch + mouse click-hold) -----------------------------
  function bindHoldButton(el) {
    const action = el.dataset.hold;
    if (!HOLD_ACTIONS.includes(action)) return;
    if (!holdButtons.has(action)) holdButtons.set(action, []);
    holdButtons.get(action).push(el);
    const pointers = new Set();
    const press = (e) => {
      e.preventDefault();
      pointers.add(e.pointerId);
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      if (touchCount[action] === 0) touchCount[action] = 0;
      touchCount[action]++;
      refresh(action);
    };
    const release = (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      touchCount[action] = Math.max(0, touchCount[action] - 1);
      refresh(action);
    };
    el.addEventListener('pointerdown', press, { passive: false });
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  function bindTapButton(el) {
    const action = el.dataset.tap;
    el.addEventListener('pointerdown', (e) => {
      if (!enabled) return;
      e.preventDefault();
      onAction(action, e);
    }, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  function bindAll(root = document) {
    root.querySelectorAll('[data-hold]').forEach(bindHoldButton);
    root.querySelectorAll('[data-tap]').forEach(bindTapButton);
  }

  // ---- Wheel and pinch zoom -------------------------------------------------
  const canvas = document.getElementById('view');
  canvas.addEventListener('wheel', (e) => {
    if (!enabled) return;
    e.preventDefault();
    const d = Math.max(-240, Math.min(240, e.deltaY)) * 0.0016;
    onZoom(-d);
  }, { passive: false });

  const pinchPointers = new Map();
  let pinchDist = 0;
  const distBetween = () => {
    const pts = [...pinchPointers.values()];
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinchPointers.size === 2) pinchDist = distBetween();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pinchPointers.has(e.pointerId)) return;
    pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinchPointers.size === 2) {
      const d = distBetween();
      if (pinchDist > 8 && d > 8) {
        const delta = Math.log2(d / pinchDist);
        if (Math.abs(delta) > 0.0005) onPinch(delta);
      }
      pinchDist = d;
    }
  });
  const endPinch = (e) => {
    if (pinchPointers.has(e.pointerId)) {
      pinchPointers.delete(e.pointerId);
      pinchDist = 0;
    }
  };
  canvas.addEventListener('pointerup', endPinch);
  canvas.addEventListener('pointercancel', endPinch);

  document.addEventListener('contextmenu', (e) => {
    if (e.target && e.target.closest && e.target.closest('#app')) e.preventDefault();
  });

  return {
    state,
    bindAll,
    clearAll,
    setEnabled(v) { enabled = v; if (!v) clearAll(); },
    isDown(a) { return !!state[a]; },
    isTouch: !!isTouch,
  };
}
