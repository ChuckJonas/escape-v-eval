/* ==========================================================================
 * ESCAPE-V — ui.js
 * DOM HUD, keyboard/touch/pinch input, comms, station / map / pause overlays.
 * ========================================================================== */

const UI = {
  refs: {},
  lastHudUpdate: -1e9,
  lastHudMeasure: -1e9,
  lastAlertUpdate: -1e9,
  lastTouchState: -1e9,
  lastUiSnapshot: {},
  overlayTab: 'services',
  mapInfo: null,
  stationBodyId: null,
  mapMode: 'nav',
  mapPreviewKey: null,
  overlayScrollTop: 0,
  fx: { damageUntil: 0, jumpUntil: 0, jumpSwitched: false, alertClass: '' },
  titleManual: false,
  blockClicksUntil: 0,
};

/* ==========================================================================
 * Input state
 * ========================================================================== */

const Input = {
  keys: new Set(),
  touch: new Map(),        // pointerId -> { action, btn }
  canvasPointers: new Map(),
  pinchDist: 0,
  zoomKeys: new Set(),
};

const HOLD_KEYS = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'prograde', ArrowDown: 'retrograde',
  Space: 'engine', KeyW: 'warp', KeyV: 'vHold',
};

function detectCoarse() {
  try { return window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0; } catch (e) { return false; }
}

function applyTouchMode() {
  const mode = game.settings.touch || 'auto';
  const coarse = detectCoarse();
  const on = mode === 'on' || (mode === 'auto' && coarse);
  document.body.classList.toggle('touch-on', on);
  document.body.classList.toggle('touch-coarse', coarse);
  if (on && Input.forceTouchClass !== true) Input.forceTouchClass = true;
  setTimeout(() => { measureHud(); }, 0);
}

function touchHeldAction(action) {
  for (const rec of Input.touch.values()) if (rec.action === action) return true;
  return false;
}

function isActionHeld(action, keyCode) {
  if (Input.keys.has(keyCode)) return true;
  return touchHeldAction(action);
}

// Called at the start of each fixed simulation tick.
function updateGameInput() {
  const inp = game.input;
  const active = game.phase === 'playing' && !game.overlay;
  if (!active && !game.inputOverride) {
    inp.left = inp.right = inp.prograde = inp.retrograde = inp.engine = inp.warp = inp.vHold = false;
    return;
  }
  const ov = game.inputOverride;
  const held = (action, code) => {
    if (ov) return !!ov[action];
    return isActionHeld(action, code);
  };
  inp.left = held('left', 'ArrowLeft');
  inp.right = held('right', 'ArrowRight');
  inp.prograde = held('prograde', 'ArrowUp');
  inp.retrograde = held('retrograde', 'ArrowDown');
  inp.engine = held('engine', 'Space');
  inp.warp = held('warp', 'KeyW');
  inp.vHold = held('vHold', 'KeyV');
}

function clearHeldInputs() {
  Input.keys.clear();
  Input.zoomKeys.clear();
  for (const rec of Input.touch.values()) {
    if (rec.btn) rec.btn.classList.remove('held');
  }
  Input.touch.clear();
  Input.canvasPointers.clear();
  Input.pinchDist = 0;
}

/* ==========================================================================
 * Keyboard / wheel / touch events
 * ========================================================================== */

function onKeyDown(e) {
  const code = e.code;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;

  // Hold keys
  if (HOLD_KEYS[code]) {
    if (game.phase === 'playing' && !game.overlay) {
      Input.keys.add(code);
      e.preventDefault();
    }
    return;
  }
  if (code === 'Equal' || code === 'NumpadAdd' || code === 'Minus' || code === 'NumpadSubtract') {
    if (game.phase === 'playing' && !game.overlay) {
      Input.zoomKeys.add(code);
      e.preventDefault();
    }
    return;
  }
  if (e.repeat) return;

  switch (code) {
    case 'KeyS':
      if (game.phase === 'playing' && !game.overlay) { e.preventDefault(); toggleStabilizer(); }
      break;
    case 'Tab':
      if (game.phase === 'playing' && !game.overlay) { e.preventDefault(); cycleTarget(); }
      break;
    case 'KeyT':
      if (game.phase === 'playing') {
        e.preventDefault();
        if (game.overlay === 'map') closeOverlay();
        else if (!game.overlay) openMap('nav');
      }
      break;
    case 'Enter':
      if (game.phase === 'playing') {
        if (!game.overlay) {
          e.preventDefault();
          if (game.ship.landedBodyId) openStation();
        } else if (game.overlay === 'station') {
          const ae = document.activeElement;
          if (ae && ae.tagName === 'BUTTON' && ae.closest('#overlay-root')) break; // let native button activation work
          e.preventDefault();
          closeOverlay();
        }
      }
      break;
    case 'Escape':
      e.preventDefault();
      if (game.overlay) handleEscapeOverlay();
      else if (game.phase === 'playing') openPause();
      break;
    case 'KeyL':
      if (game.phase === 'playing' && !game.overlay) { e.preventDefault(); toggleAssist(); }
      break;
    case 'Digit0':
      if (game.phase === 'playing' && !game.overlay) { resetUserZoom(); showToast('ZOOM RESET', 'info', 1200); }
      break;
    default:
      break;
  }
}

function onKeyUp(e) {
  Input.keys.delete(e.code);
  Input.zoomKeys.delete(e.code);
}

function bindGlobalEvents() {
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  // Touch buttons act on pointerdown; swallow the synthetic click that follows so it
  // cannot land on an overlay that just opened underneath the finger.
  document.addEventListener('click', (e) => {
    if (performance.now() < UI.blockClicksUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  window.addEventListener('blur', () => { clearHeldInputs(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearHeldInputs(); });

  // Mouse wheel zoom.
  window.addEventListener('wheel', (e) => {
    if (game.overlay || game.phase !== 'playing') return;
    // Let scrollable overlays handle their own wheel; the game canvas has none.
    if (e.target && e.target.closest && e.target.closest('.overlay')) return;
    e.preventDefault();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 18;
    const deltaLog = clamp(-dy * 0.0018, -0.25, 0.25);
    adjustUserZoom(deltaLog);
  }, { passive: false });

  // Pinch zoom & tap-to-advance dialogue on the space canvas.
  const cv = document.getElementById('space');
  cv.addEventListener('pointerdown', (e) => {
    if (game.phase === 'playing' && !game.overlay) {
      if (e.pointerType === 'touch' && !document.body.classList.contains('touch-on') && game.settings.touch === 'auto') {
        applyTouchMode();
      }
      Input.canvasPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (Input.canvasPointers.size === 2) {
        const pts = Array.from(Input.canvasPointers.values());
        Input.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
      try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
  });
  cv.addEventListener('pointermove', (e) => {
    if (!Input.canvasPointers.has(e.pointerId)) return;
    const prev = Input.canvasPointers.get(e.pointerId);
    Input.canvasPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (Input.canvasPointers.size === 2) {
      const pts = Array.from(Input.canvasPointers.values());
      const nd = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (Input.pinchDist > 8 && nd > 8) {
        const ratio = nd / Input.pinchDist;
        adjustUserZoom(Math.log(ratio) / Math.LN2 * 1.35);
      }
      Input.pinchDist = nd;
      e.preventDefault();
    } else if (Input.canvasPointers.size === 1 && prev && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) > 12) {
      // Single-finger drag on the canvas dismisses the current comms line.
      if (game.comms.current) { commsAdvance(); Input.canvasPointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); }
    }
  });
  const upCanvas = (e) => {
    Input.canvasPointers.delete(e.pointerId);
    if (Input.canvasPointers.size < 2) Input.pinchDist = 0;
  };
  cv.addEventListener('pointerup', upCanvas);
  cv.addEventListener('pointercancel', upCanvas);
  cv.addEventListener('lostpointercapture', upCanvas);
}

/* ==========================================================================
 * Touch buttons
 * ========================================================================== */

function bindTouchDeck() {
  $all('#touch-deck [data-hold]').forEach((btn) => {
    const action = btn.dataset.hold;
    const down = (e) => {
      if (game.phase !== 'playing' || game.overlay) return;
      e.preventDefault();
      if (e.pointerType === 'touch' && game.settings.touch === 'auto') {
        if (!document.body.classList.contains('touch-on')) applyTouchMode();
      }
      if (!game.ship) return;
      try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      Input.touch.set(e.pointerId, { action, btn });
      btn.classList.add('held');
      if (action === 'engine') Sound.resume();
    };
    const up = (e) => {
      const rec = Input.touch.get(e.pointerId);
      if (rec) {
        Input.touch.delete(e.pointerId);
        if (rec.btn) rec.btn.classList.remove('held');
      }
    };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('lostpointercapture', up);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  });
  $all('#touch-deck [data-tap]').forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => {
      if (game.phase !== 'playing' || game.overlay) return;
      e.preventDefault();
      const act = btn.dataset.tap;
      // These three open an overlay on pointer-down; swallow the ghost click that follows.
      if (act === 'map' || act === 'dock' || act === 'menu') UI.blockClicksUntil = performance.now() + 420;
      btn.classList.add('tap');
      setTimeout(() => btn.classList.remove('tap'), 140);
      handleTouchTap(act);
    });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  });
}

function handleTouchTap(act) {
  switch (act) {
    case 'stab': toggleStabilizer(); break;
    case 'next': cycleTarget(); break;
    case 'map': if (!game.overlay) openMap('nav'); break;
    case 'dock':
      if (game.ship.landedBodyId) openStation();
      else { showToast('LAND ON A PAD TO DOCK', 'warn', 1800); playSfx('deny'); }
      break;
    case 'menu': openPause(); break;
    case 'land': toggleAssist(); break;
    default: break;
  }
}

function setTouchDeckVisible(show) {
  // The deck is styled by body.touch-on; keep a class for explicit suppression during overlays.
  document.body.classList.toggle('deck-suppressed', !show);
  setTimeout(() => { measureHud(); }, 0);
}

function refreshTouchButtons() {
  const stab = document.getElementById('tbtn-stab');
  if (stab) {
    const b = stab.querySelector('b');
    if (b) b.textContent = game.ship && game.ship.stab ? 'ON' : 'OFF';
    stab.classList.toggle('state-on', !!(game.ship && game.ship.stab));
  }
  const dock = document.getElementById('tbtn-dock');
  if (dock) dock.classList.toggle('disabled', !(game.ship && game.ship.landedBodyId));
  const land = document.getElementById('tbtn-land');
  if (land) {
    const owned = game.ship && game.ship.upgrades.lander > 0;
    land.classList.toggle('hidden-btn', !owned);
    land.classList.toggle('state-on', !!(owned && game.ship.assistOn));
    const b = land.querySelector('b');
    if (b) b.textContent = owned && game.ship.assistOn ? 'ON' : 'OFF';
  }
}

/* ==========================================================================
 * Small gameplay helpers invoked by keys / buttons
 * ========================================================================== */

function toggleStabilizer() {
  const ship = game.ship;
  ship.stab = !ship.stab;
  if (ship.stab) ship.stabTimer = STAB_DELAY;
  showToast(`STABILIZER ${ship.stab ? 'ON' : 'OFF'}`, 'info', 1200);
  playSfx('click');
  refreshTouchButtons();
}

function toggleAssist() {
  const ship = game.ship;
  if (!ship.upgrades.lander) {
    showToast('LANDING COMPUTER NOT INSTALLED', 'warn', 1800);
    playSfx('deny');
    return;
  }
  if (ship.landedBodyId) {
    showToast('LANDING COMPUTER STANDBY', 'info', 1500);
    playSfx('deny');
    return;
  }
  ship.assistOn = !ship.assistOn;
  showToast(`LANDING COMPUTER ${ship.assistOn ? 'ON' : 'OFF'}`, 'info', 1600);
  playSfx('click');
  refreshTouchButtons();
}

/* ==========================================================================
 * Comms queue (story, tips, dialogue)
 * ========================================================================== */

function commsQueue(speaker, text, opts) {
  opts = opts || {};
  if (!game.comms) game.comms = { queue: [], current: null, currentStart: 0, shown: 0 };
  const isTip = speaker === 'TIP' || speaker === 'SYSTEM';
  if (!isTip && !game.settings.story) return;
  const c = game.comms;
  if (opts.lowPriority) {
    if (c.current || c.queue.length >= 2) return;
  }
  const now = realNowMs || performance.now();
  const item = {
    speaker, text,
    kind: isTip ? 'tip' : (opts.kind || 'story'),
    delay: opts.delay || 0,
    readyAt: now + (opts.delay || 0) * 1000,
    duration: opts.duration != null ? opts.duration : (isTip ? 7.5 : clamp(3.8 + text.length * 0.028, 4.2, 11)),
    priority: opts.priority != null ? opts.priority : (isTip ? 2 : 1),
    lowPriority: !!opts.lowPriority,
  };
  if (isTip) {
    // A fresh tip replaces an older tip that is currently showing or waiting.
    if (c.current && c.current.kind === 'tip') c.current = null;
    c.queue = c.queue.filter((q) => q.kind !== 'tip');
    c.queue.unshift(item);
  } else {
    c.queue.push(item);
  }
  // Keep story sorted by priority (higher first), stable within same priority.
  c.queue.sort((a, b) => (b.priority - a.priority) || (a.readyAt - b.readyAt));
}

function queueTip(text, duration, delay) {
  let t = text;
  if (document.body.classList.contains('touch-on')) {
    t = t.replace(/Hold SPACE/g, 'Hold THRUST')
      .replace(/Press ENTER/g, 'Tap DOCK')
      .replace(/Press T/g, 'Tap MAP')
      .replace(/hold W/g, 'hold WARP')
      .replace(/Tab to cycle/g, 'NEXT to cycle');
  }
  commsQueue('TIP', t, { duration: duration, delay: delay, kind: 'tip' });
}

function commsSkipStory() {
  game.settings.story = false;
  Store.set('settings', game.settings);
  const c = game.comms;
  if (c.current && c.current.kind !== 'tip') c.current = null;
  c.queue = c.queue.filter((q) => q.kind === 'tip');
  showToast('STORY SKIPPED · RE-ENABLE IN PAUSE', 'info', 2200);
  playSfx('click');
  if (game.overlay === 'pause') renderOverlay();
}

function commsAdvance() {
  const c = game.comms;
  if (!c.current) return;
  if (c.shown < c.current.text.length) {
    c.shown = c.current.text.length;
  } else {
    c.current = null;
  }
}

function commsSpeakerLabel(speaker) {
  if (speaker === 'TIP') return 'FLIGHT TIP';
  if (speaker === 'SYSTEM') return 'SHIPBOARD';
  return speaker;
}

function commsUpdate(now, dt) {
  const c = game.comms;
  if (!c) return;
  if (game.phase !== 'playing' || game.overlay) return;
  if (!c.current) {
    // Pick the next ready item.
    let pick = null;
    for (let i = 0; i < c.queue.length; i++) {
      if (c.queue[i].readyAt <= now) {
        if (!pick || c.queue[i].priority > pick.priority) pick = c.queue[i];
      }
    }
    if (!pick) {
      // If only delayed items remain, wait; hide panel.
      if (!c.queue.length) hideComms();
      return;
    }
    c.queue.splice(c.queue.indexOf(pick), 1);
    c.current = pick;
    c.currentStart = now;
    c.shown = 0;
    c.finishedTypingAt = null;
    renderCommsCurrent(true);
  }
  const cur = c.current;
  if (!cur) return;
  const prevShown = Math.floor(c.shown);
  const cps = 54;
  if (c.shown < cur.text.length) {
    c.shown = Math.min(cur.text.length, c.shown + dt * cps);
    if (Math.floor(c.shown) !== prevShown) renderCommsText();
    if (c.shown >= cur.text.length) c.finishedTypingAt = now;
  } else if (c.finishedTypingAt == null) {
    c.finishedTypingAt = now;
  }
  if (c.finishedTypingAt != null && now - c.finishedTypingAt > cur.duration * 1000) {
    c.current = null;
  }
}

function renderCommsCurrent(showPanel) {
  const c = game.comms;
  const cur = c.current;
  const panel = UI.refs.comms;
  if (!panel || !cur) { hideComms(); return; }
  panel.classList.remove('hidden');
  panel.dataset.speaker = cur.speaker;
  const sp = UI.refs.commsSpeaker, kind = UI.refs.commsKind, skip = UI.refs.commsSkip;
  if (sp) sp.textContent = commsSpeakerLabel(cur.speaker);
  if (kind) kind.textContent = cur.kind === 'tip' ? '// FLIGHT MANUAL' : '// INCOMING';
  if (skip) skip.style.display = cur.kind === 'tip' ? 'none' : '';
  renderCommsText();
}

function renderCommsText() {
  const c = game.comms;
  if (!c.current || !UI.refs.commsText) return;
  const n = Math.floor(c.shown);
  UI.refs.commsText.textContent = c.current.text.slice(0, n);
}

function hideComms() {
  const panel = UI.refs.comms;
  if (panel) panel.classList.add('hidden');
  if (game.comms) {
    game.comms.current = null;
    game.comms.shown = 0;
  }
}

function renderToast() {
  const el = UI.refs.toast;
  if (!el) return;
  const t = game.toast;
  if (!t.text) { el.classList.add('hidden'); return; }
  el.textContent = t.text;
  el.classList.remove('hidden', 'info', 'success', 'warn');
  el.classList.add(t.kind || 'info');
  el.classList.add('show');
}

/* ==========================================================================
 * HUD measurement
 * ========================================================================== */

function rectOf(id) {
  const el = typeof id === 'string' ? document.getElementById(id) : id;
  if (!el || el.classList.contains('hidden') || el.offsetParent === null && getComputedStyle(el).position !== 'fixed') {
    // offsetParent can be null for fixed/hidden elements; rely on getBoundingClientRect if displayed.
  }
  if (!el) return null;
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden') return null;
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height };
}

function measureHud() {
  if (!game) return;
  const topHud = rectOf('top-hud');
  const flight = rectOf('hud-flight');
  const objective = rectOf('hud-objective');
  const wallet = rectOf('hud-wallet');
  const condition = rectOf('hud-condition');
  const comms = rectOf('comms');
  const deck = rectOf('touch-deck');
  const secondary = rectOf('hud-secondary');
  let top = topHud;
  if (!top && (flight || objective || wallet)) {
    const items = [flight, objective, wallet].filter(Boolean);
    top = {
      left: Math.min(...items.map((r) => r.left)), top: Math.min(...items.map((r) => r.top)),
      right: Math.max(...items.map((r) => r.right)), bottom: Math.max(...items.map((r) => r.bottom)),
    };
    top.w = top.right - top.left; top.h = top.bottom - top.top;
  }
  if (deck) {
    document.documentElement.style.setProperty('--deck-h', Math.round(deck.h) + 'px');
  } else {
    document.documentElement.style.setProperty('--deck-h', '0px');
  }
  // Stack secondary console below the top HUD block.
  const secEl = document.getElementById('hud-secondary');
  if (secEl && top) {
    secEl.style.top = Math.round(top.bottom + (window.innerWidth <= 800 ? 7 : 10)) + 'px';
  }
  const topBottom = top ? top.bottom : 150;
  document.documentElement.style.setProperty('--top-hud-bottom', Math.round(topBottom) + 'px');
  game.uiRects = {
    top, flight, objective, wallet, secondary: rectOf('hud-secondary'), condition,
    comms, commsVisible: !!comms, deck,
  };
  UI.lastHudMeasure = realNowMs;
  if (game.overlay === 'map' && UI.mapInfo) {
    // Layout may have shifted (orientation); the map is redrawn on overlay render only.
  }
}

function onWindowResize() {
  if (typeof measureHud === 'function') measureHud();
  if (game && game.overlay === 'map') renderOverlay();
}

/* ==========================================================================
 * FX: damage vignette, jump flash
 * ========================================================================== */

function flashDamage() {
  UI.fx.damageUntil = realNowMs + 520;
  const el = document.getElementById('damage-vignette');
  if (el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
  game.cam.shake = Math.max(game.cam.shake, 6);
}

function flashSecondaryConsole() {
  const el = UI.refs.secondary;
  if (!el) return;
  el.classList.remove('ref-flash'); void el.offsetWidth; el.classList.add('ref-flash');
}

function triggerJumpFxDom() {
  UI.fx.jumpUntil = realNowMs + 1150;
  const el = document.getElementById('jump-fx');
  if (el) { el.classList.remove('active'); void el.offsetWidth; el.classList.add('active'); }
}

function updateFxDom(dt) {
  const el = document.getElementById('jump-fx');
  if (el && UI.fx.jumpUntil && realNowMs > UI.fx.jumpUntil) {
    el.classList.remove('active');
    UI.fx.jumpUntil = 0;
  }
}

/* ==========================================================================
 * HUD value computation & rendering
 * ========================================================================== */

function setTxt(el, text) {
  if (!el) return;
  if (el._t !== text) { el._t = text; el.textContent = text; }
}
function setCls(el, cls, on) {
  if (el && el.classList.contains(cls) !== !!on) el.classList.toggle(cls, !!on);
}

function hudOrbitText(ship, ds, dom) {
  if (ship.landedBodyId) return 'ON SURFACE';
  const dx = ship.x - ds.x, dy = ship.y - ds.y;
  const r = Math.hypot(dx, dy) || 1;
  const rvx = ship.vx - ds.vx, rvy = ship.vy - ds.vy;
  const v2 = rvx * rvx + rvy * rvy;
  const mu = dom.mu;
  const rv = dx * rvx + dy * rvy;
  const energy = v2 * 0.5 - mu / r;
  const h = dx * rvy - dy * rvx;
  const ex = ((v2 - mu / r) * dx - rv * rvx) / mu;
  const ey = ((v2 - mu / r) * dy - rv * rvy) / mu;
  const e = Math.hypot(ex, ey);
  if (energy < 0 && e < 1) {
    const a = -mu / (2 * energy);
    const pe = a * (1 - e) - dom.R - SHIP_CONTACT_R;
    const ap = a * (1 + e) - dom.R - SHIP_CONTACT_R;
    if (!isFinite(a) || a > 1e7) return '—';
    if (Math.abs(pe) > 15000 || Math.abs(ap) > 30000) return 'WIDE ORBIT';
    return `Pe ${fmtDist(Math.max(0, pe))} · Ap ${fmtDist(Math.max(0, ap))}`;
  }
  const rp = (h * h) / mu / (1 + e);
  const peAlt = rp - dom.R - SHIP_CONTACT_R;
  return `ESCAPE · Pe ${fmtDist(Math.max(0, peAlt))}`;
}

function updateHud(now, force) {
  if (!game || !game.sys || !game.ship) return;
  const sys = game.sys, ship = game.ship, cam = game.cam;
  if (!UI.refs.flight) cacheRefs();
  const states = bodyStatesAt(sys, game.tick * H);
  const simNow = game.tick * H;
  const dom = ship.dominantId ? sys.byId[ship.dominantId] : null;
  const ds = dom ? states[dom.idx] : null;

  /* nearest body */
  let near = null, nearGap = Infinity;
  for (const b of sys.bodies) {
    const s = states[b.idx];
    const gap = Math.hypot(ship.x - s.x, ship.y - s.y) - (b.R + SHIP_CONTACT_R);
    if (gap < nearGap) { nearGap = gap; near = b; }
  }
  nearGap = Math.max(0, nearGap);

  /* flight panel */
  let speedRel = 0, helio = Math.hypot(ship.vx, ship.vy);
  if (dom && ds) speedRel = Math.hypot(ship.vx - ds.vx, ship.vy - ds.vy);
  setTxt(UI.refs.flSystem, `${sys.name.toUpperCase()} · ${sys.danger}`);
  setTxt(UI.refs.hudSpeed, fmtSpeed(speedRel));
  setTxt(UI.refs.hudSpeedRef, `km/s · ${dom ? dom.name : 'system'}`);
  setTxt(UI.refs.hudAlt, nearGap < 9.95 ? nearGap.toFixed(1) : Math.round(nearGap).toLocaleString('en-US'));
  setTxt(UI.refs.hudHelio, helio < 10 ? helio.toFixed(2) : helio.toFixed(1));
  setTxt(UI.refs.hudNearest, near ? near.name : '—');
  setTxt(UI.refs.hudNearestGap, near ? fmtDist(nearGap) : '');
  setTxt(UI.refs.hudZoom, `${cam.zoom < 1 ? cam.zoom.toFixed(2) : cam.zoom.toFixed(1)}×`);
  const warp = game.warpActive || 1;
  setTxt(UI.refs.hudWarp, `×${warp}`);
  setCls(UI.refs.hudWarp, 'active', warp > 1);

  /* wallet */
  setTxt(UI.refs.hudMoney, fmtCredits(game.money));
  setTxt(UI.refs.hudScore, fmtCredits(game.score));
  setTxt(UI.refs.hudBest, fmtCredits(game.best));
  const wallet = UI.refs.wallet;
  if (wallet) {
    setCls(wallet, 'pulse', now - (game.hudPulse || 0) < 500);
  }

  /* condition */
  const maxHull = maxHullAt(ship.upgrades.hull), maxFuel = fuelCapAt(ship.upgrades.tank);
  const hullPct = clamp01(ship.hull / maxHull), fuelPct = clamp01(ship.fuel / maxFuel), engPct = clamp01(ship.throttle);
  if (game.phase === 'playing' && !ship.landedBodyId && ship.fuel < maxFuel * 0.25 && !game.flags.lowFuelTip) {
    game.flags.lowFuelTip = true;
    queueTip('Fuel below 25%. Any landing pad can refuel. If you run dry, call an Emergency Tow from the pause menu.', 8);
  }
  setTxt(UI.refs.valHull, `${Math.ceil(ship.hull)}`);
  setTxt(UI.refs.valFuel, `${Math.ceil(ship.fuel)}`);
  setTxt(UI.refs.valEngine, `${Math.round(engPct * 100)}%`);
  setBar(UI.refs.barHull, hullPct, 'hull');
  setBar(UI.refs.barFuel, fuelPct, 'fuel');
  setBar(UI.refs.barEngine, engPct, 'engine');
  setCls(UI.refs.barHull.parentElement, 'low', hullPct < 0.3);
  setCls(UI.refs.barFuel.parentElement, 'low', fuelPct < 0.2);
  setTxt(UI.refs.chipStab, `STAB ${ship.stab ? 'ON' : 'OFF'}`);
  setCls(UI.refs.chipStab, 'on', ship.stab);
  setCls(UI.refs.chipStab, 'off', !ship.stab);
  setTxt(UI.refs.chipWarp, warp > 1 ? `WARP ×${warp}` : `WARP ×1`);
  setCls(UI.refs.chipWarp, 'hot', warp > 1);
  // heat chip
  const heat = ship.heat || 0, rad = ship.rad || 0;
  const showHeat = heat > 3;
  if (showHeat) {
    setTxt(UI.refs.chipHeat, `HEAT ${Math.round(heat)}%`);
    setCls(UI.refs.chipHeat, 'hidden', false);
    setCls(UI.refs.chipHeat, 'warn', heat > 65 && heat <= 100);
    setCls(UI.refs.chipHeat, 'crit', heat > 100);
  } else setCls(UI.refs.chipHeat, 'hidden', true);
  if (rad > 3) {
    setTxt(UI.refs.chipRad, `RAD ${Math.round(rad)}%`);
    setCls(UI.refs.chipRad, 'hidden', false);
    setCls(UI.refs.chipRad, 'warn', rad > 65 && rad <= 100);
    setCls(UI.refs.chipRad, 'crit', rad > 100);
  } else setCls(UI.refs.chipRad, 'hidden', true);
  const assist = ship.assist || {};
  if (ship.upgrades.lander) {
    setCls(UI.refs.chipAssist, 'hidden', false);
    setTxt(UI.refs.chipAssist, !ship.assistOn ? 'LAND AUTO STBY' : assist.engaged ? 'LAND AUTO ACTIVE' : assist.armed ? 'LAND AUTO ARMED' : 'LAND AUTO ON');
    setCls(UI.refs.chipAssist, 'on', !!ship.assistOn);
    setCls(UI.refs.chipAssist, 'hot', !!assist.engaged);
  } else setCls(UI.refs.chipAssist, 'hidden', true);

  /* objective */
  const tRes = resolveTarget(game.target, states);
  const tKeyNow = targetKey(game.target);
  const list = activeMissions();
  let owner = null;
  const hinted = list[game.cycleIdx];
  if (hinted && targetKey(hinted.target) === tKeyNow) owner = hinted;
  else owner = list.find((m) => targetKey(m.target) === tKeyNow) || null;
  if (!tRes) {
    // Defensive fallback: should not happen, but never leave the objective blank.
    setTxt(UI.refs.objTag, 'OBJECTIVE');
    setTxt(UI.refs.objTitle, 'Awaiting contract');
    setTxt(UI.refs.objDesc, 'Open the Nav Map with T.');
    setTxt(UI.refs.objReward, '');
    setTxt(UI.refs.objTargetLine, '—');
    setTxt(UI.refs.objProgress, '');
    setTxt(UI.refs.objCoast, '');
  } else {
    const tagEl = UI.refs.objTag;
    let tag = 'NAV TARGET';
    if (owner) tag = owner.side ? 'SIDE CONTRACT' : 'MAIN OBJECTIVE';
    setTxt(tagEl, tag);
    tagEl.dataset.kind = owner ? (owner.side ? 'side' : 'main') : 'nav';
    if (owner) {
      setTxt(UI.refs.objTitle, owner.title);
      setTxt(UI.refs.objDesc, owner.desc || '');
      setTxt(UI.refs.objReward, `REWARD CR ${fmtCredits(owner.reward)}`);
    } else {
      setTxt(UI.refs.objTitle, tRes.name);
      setTxt(UI.refs.objDesc, 'Free navigation target. Press Tab to cycle missions or T for the Nav Map.');
      setTxt(UI.refs.objReward, 'NO CONTRACT');
    }
    const gap = targetGap(tRes);
    const landedThere = ship.landedBodyId && tRes.kind === 'body' && ship.landedBodyId === tRes.body.id;
    const closing = targetClosingSpeed(tRes);
    const closeTxt = landedThere ? 'ON SITE' : (closing >= 0 ? 'CLOSING ' : 'RECEDING ') + fmtSpeed(Math.abs(closing)) + ' km/s';
    setTxt(UI.refs.objTargetLine, `→ ${tRes.name} · ${fmtDist(gap)} · ${closeTxt}`);
    let progress = '';
    let urgent = false;
    if (owner) {
      if (owner.kind === 'survey') {
        progress = `SCAN ${Math.round(clamp01(owner.hold / owner.holdNeed) * 100)}% · HOLD WITHIN ${Math.round(owner.surveyRadius)} km`;
      } else if (owner.kind === 'express') {
        const rem = Math.max(0, owner.deadline - simNow);
        progress = `WINDOW ${fmtClock(rem)}`;
        urgent = rem < 25;
      } else if (owner.kind === 'rescue') {
        progress = owner.step === 0 ? 'STEP 1/2 · RETRIEVE SURVEYOR' : `STEP 2/2 · RETURN TO ${sys.byId[owner.returnBodyId].name.toUpperCase()}`;
      } else if (owner.kind === 'jump') {
        progress = `JUMP TO ${tRes.destName ? tRes.destName.toUpperCase() : 'NEXT SYSTEM'}`;
      } else {
        progress = landedThere ? 'TOUCHDOWN · DELIVERED' : `LAND ON ${tRes.name.toUpperCase()}`;
      }
    }
    setTxt(UI.refs.objProgress, progress);
    setCls(UI.refs.objProgress, 'urgent', urgent);
    let coast = '';
    const pred = game.prediction;
    if (!ship.landedBodyId && pred && pred.targetKey === tKeyNow && pred.sysIndex === sys.index) {
      if (pred.hit && pred.sysIndex === sys.index && game.target && game.target.kind === 'body' && pred.hit.bodyId === game.target.bodyId) {
        const dt = pred.hit.t - simNow;
        if (dt >= -0.05) coast = `COAST · ${pred.hit.safety === 'fatal' ? 'IMPACT' : 'LANDING'} +${Math.max(0, Math.round(dt))}s`;
      } else if (pred.closest) {
        const dt = pred.closest.t - simNow;
        if (dt >= 0.75) coast = `COAST · ${pred.closest.hit || pred.closest.miss <= 0.8 ? 'INTERCEPT' : fmtDist(pred.closest.miss) + ' MISS'} @ +${Math.round(dt)}s`;
      }
      // If the closest pass is right now or no intercept exists, leave the coast note quiet.
    }
    setTxt(UI.refs.objCoast, coast);
  }

  /* secondary console & landing guidance */
  if (dom && ds) {
    setTxt(UI.refs.secRef, dom.name.toUpperCase());
    setTxt(UI.refs.secDom, dom.name + (dom.surfaceHazard ? ' · ' + HEAT_LEVEL_NAMES[dom.surfaceHazard.type][dom.surfaceHazard.level - 1].toUpperCase() : ''));
    setTxt(UI.refs.secMass, `M ${fmtMass(dom.mu)}`);
    const relv = Math.hypot(ship.vx - ds.vx, ship.vy - ds.vy);
    const dx = ship.x - ds.x, dy = ship.y - ds.y;
    const r = Math.hypot(dx, dy) || 1;
    const nx = dx / r, ny = dy / r;
    const rvx = ship.vx - ds.vx, rvy = ship.vy - ds.vy;
    const radial = rvx * nx + rvy * ny; // positive = outward
    const vInNow = -radial;
    const vTanNow = Math.abs(rvx * -ny + rvy * nx);
    const tiltNow = Math.abs(angleDiff(ship.heading, Math.atan2(ny, nx)));
    setTxt(UI.refs.secRelv, `${fmtSpeed(relv)} km/s`);
    if (ship.landedBodyId) setTxt(UI.refs.secComp, 'ON SURFACE');
    else setTxt(UI.refs.secComp, `${vInNow >= 0 ? '↓' : '↑'} ${Math.abs(vInNow).toFixed(1)} · → ${vTanNow.toFixed(1)}`);
    setTxt(UI.refs.secOrbit, hudOrbitText(ship, ds, dom));

    const th = landingThresholds(dom);
    let landLabel, landCls, vIn, vTan, tilt, note, noteLabel = 'LANDING';
    const pred = game.prediction;
    const hitDom = pred && pred.hit && pred.sysIndex === sys.index && pred.hit.bodyId === dom.id && pred.hit.t - simNow >= -0.05;
    const hitOther = pred && pred.hit && pred.sysIndex === sys.index && pred.hit.bodyId !== dom.id && pred.hit.t - simNow >= -0.05;
    if (ship.landedBodyId) {
      landLabel = 'LANDED'; landCls = 'good'; vIn = 0; vTan = 0; tilt = 0;
      note = dom.serviceName ? `ENTER — ${dom.serviceName.toUpperCase()}` : 'ENTER — STATION';
      noteLabel = 'SERVICES';
    } else if (hitDom) {
      const h = pred.hit;
      landLabel = h.safety === 'safe' ? 'SAFE' : h.safety === 'risky' ? `RISKY −${h.damage}` : 'FATAL';
      landCls = h.safety === 'safe' ? 'good' : h.safety === 'risky' ? 'warn' : 'bad';
      vIn = h.vIn; vTan = h.vTan; tilt = h.tilt;
      note = (h.reasons && h.reasons.length) ? h.reasons[0] : (h.safety === 'safe' ? 'TOUCHDOWN NOMINAL' : 'TOUCHDOWN IMMINENT');
      if (!dom.landable) note = h.label || 'NO SURFACE';
      else if (dom.surfaceHazard && !hazardRequirementMet(ship, dom)) note = h.reasons[0] || h.label;
      else if (h.safety === 'risky') note = `EST. DAMAGE −${h.damage} HULL`;
      noteLabel = `CONTACT ${Math.max(0, pred.hit.t - simNow).toFixed(1)}s`;
    } else {
      vIn = vInNow; vTan = vTanNow; tilt = tiltNow;
      const bad = !dom.landable ? false : (vIn > th.safeSpeed * 1.75 || vTan > th.fatalTan || tilt > FATAL_TILT);
      landLabel = dom.landable ? 'NO CONTACT' : 'NO SURFACE';
      landCls = 'neutral';
      if (hitOther) {
        note = `COAST HITS ${sys.byId[pred.hit.bodyId].name.toUpperCase()} · ${pred.hit.safety.toUpperCase()}`;
        noteLabel = 'CONTACT';
      } else if (dom.landable) {
        const descending = vIn > 0.5;
        note = descending ? 'COAST PATH CLEAR — DESCENDING' : 'COAST PATH CLEAR — ORBIT';
        noteLabel = 'TRAJECTORY';
      } else {
        note = dom.kind === 'star' && dom.star && dom.star.blackhole ? 'EVENT HORIZON — KEEP CLEAR' : 'NO LANDING — KEEP CLEAR';
        noteLabel = 'HAZARD';
      }
    }
    const landEl = UI.refs.secLand;
    setTxt(landEl, landLabel);
    landEl.className = 'sec-v ' + landCls;
    UI.refs.secBody.className = 'sec-body ' + (landCls === 'bad' ? 'land-bad' : landCls === 'warn' ? 'land-warn' : landCls === 'good' ? 'land-good' : '');
    // bars
    setLandingBar(UI.refs.ldDesc, UI.refs.ldDescFill, UI.refs.ldDescSafe, vIn, dom.landable ? th.safeSpeed : 1, dom.landable ? th.fatalSpeed : 1, dom.landable, 1);
    setLandingBar(UI.refs.ldDrift, UI.refs.ldDriftFill, UI.refs.ldDriftSafe, vTan, dom.landable ? th.safeTan : 1, dom.landable ? th.fatalTan : 1, dom.landable, 1);
    setLandingBar(UI.refs.ldTilt, UI.refs.ldTiltFill, UI.refs.ldTiltSafe, tilt / DEG, SAFE_TILT / DEG, FATAL_TILT / DEG, dom.landable, 0);
    setTxt(UI.refs.secNoteLabel, noteLabel);
    setTxt(UI.refs.secNote, note.toUpperCase());
    UI.refs.secNote.className = 'sec-note ' + (landCls === 'bad' ? 'bad' : landCls === 'warn' ? 'warn' : landCls === 'good' ? 'good' : '');
  }
  // Reference flash chip style
  setCls(UI.refs.secondary, 'stab-off', !ship.stab);

  /* HUD-level environment/assist warning beeps (throttled) */
  if ((ship.heat > 85 || ship.rad > 85 || (assist.engaged && ship.fuel / maxFuel < 0.08)) && game.phase === 'playing' && !game.overlay) {
    if (now - (game.fx.envSfxAt || -1e9) > 2400) {
      game.fx.envSfxAt = now;
      playSfx('warn');
    }
  }
}

function setBar(el, value, type) {
  if (!el) return;
  const pct = Math.round(clamp01(value) * 1000) / 10;
  if (el._p !== pct) {
    el._p = pct;
    el.style.width = pct + '%';
  }
}

function setLandingBar(valEl, fillEl, safeEl, value, safe, fatal, enabled, decimals) {
  if (!valEl || !fillEl) return;
  if (!enabled) {
    setTxt(valEl, '—');
    if (fillEl._p !== 0) { fillEl._p = 0; fillEl.style.width = '0%'; }
    setCls(fillEl, 'good', false); setCls(fillEl, 'warn', false); setCls(fillEl, 'bad', false);
    return;
  }
  const v = Math.max(0, value);
  const pct = clamp01(v / fatal) * 100;
  const txt = `${v.toFixed(decimals)} / ${safe.toFixed(decimals)}`;
  setTxt(valEl, txt);
  if (fillEl._p !== pct) { fillEl._p = pct; fillEl.style.width = pct.toFixed(1) + '%'; }
  const cls = v > fatal ? 'bad' : v > safe ? 'warn' : 'good';
  setCls(fillEl, 'good', cls === 'good'); setCls(fillEl, 'warn', cls === 'warn'); setCls(fillEl, 'bad', cls === 'bad');
  if (safeEl && safeEl._l !== (safe / fatal * 100)) {
    const sp = (safe / fatal * 100).toFixed(1) + '%';
    safeEl._l = safe / fatal * 100; safeEl.style.left = sp;
  }
}

function updateImpactAlert(now) {
  const el = UI.refs.alert;
  if (!el) return;
  if (now - UI.lastAlertUpdate < 70) return;
  UI.lastAlertUpdate = now;
  const pred = game.prediction;
  const simNow = game.tick * H;
  let show = false, cls = 'safe', text = '';
  if (game.phase === 'playing' && !game.overlay && pred && pred.hit && pred.sysIndex === game.sysIndex) {
    const tti = pred.hit.t - simNow;
    if (tti > -0.05 && tti <= WARN_TTI) {
      show = true;
      const h = pred.hit;
      const speed = fmtSpeed(h.speed) + ' km/s';
      if (h.safety === 'fatal') { cls = 'fatal'; text = `IMPACT IN ${Math.max(0, tti).toFixed(1)}s · ${speed} · FATAL`; }
      else if (h.safety === 'risky') { cls = 'risky'; text = `IMPACT IN ${Math.max(0, tti).toFixed(1)}s · ${speed} · RISKY −${h.damage} HULL`; }
      else { cls = 'safe'; text = `TOUCHDOWN IN ${Math.max(0, tti).toFixed(1)}s · ${speed} · SAFE`; }
      if (h.safety !== 'safe' && h.label && h.label !== 'FATAL IMPACT' && h.safety === 'fatal') text += ` · ${h.label}`;
    }
  }
  if (!show) {
    if (!el.classList.contains('hidden')) el.classList.add('hidden');
    UI.fx.alertClass = '';
    return;
  }
  const key = cls + '|' + text;
  if (UI.fx.alertClass !== key) {
    UI.fx.alertClass = key;
    el.className = 'impact-alert ' + cls;
    el.textContent = text;
  }
}

/* ==========================================================================
 * Frame UI loop
 * ========================================================================== */

function frameUI(now, dt) {
  if (!game) return;
  if (game.phase === 'title' || game.phase === 'over') {
    // keep any title/end overlay animations to CSS
  }
  if (game.phase === 'playing' && !game.overlay) {
    // Continuous zoom keys.
    if (Input.zoomKeys.size) {
      let dir = 0;
      if (Input.zoomKeys.has('Equal') || Input.zoomKeys.has('NumpadAdd')) dir += 1;
      if (Input.zoomKeys.has('Minus') || Input.zoomKeys.has('NumpadSubtract')) dir -= 1;
      if (dir !== 0) adjustUserZoom(dir * CAM_KEY_ZOOM_RATE * dt);
    }
    commsUpdate(now, dt);
  }
  if (!game.uiRects || now - UI.lastHudMeasure > 420) measureHud();
  if (game.phase === 'playing') {
    if (now - UI.lastHudUpdate > 65) {
      UI.lastHudUpdate = now;
      updateHud(now, false);
    }
    updateImpactAlert(now);
    // Toast expiry.
    const tEl = UI.refs.toast;
    if (tEl && game.toast.text && now > game.toast.until + 180) {
      game.toast.text = '';
      tEl.classList.add('hidden');
      tEl.classList.remove('show');
    }
    if (now - UI.lastTouchState > 110) {
      UI.lastTouchState = now;
      updateTouchDeckVisual(now);
    }
  }
  // Retrigger ref-flash class cleanup not needed (CSS animation runs once).
}

function updateTouchDeckVisual(now) {
  const ship = game.ship;
  if (!ship) return;
  const eng = document.getElementById('engine-btn');
  if (eng) {
    const p = clamp01(ship.throttle);
    const pct = Math.round(p * 100);
    if (eng._p !== pct) { eng._p = pct; eng.style.setProperty('--power', (pct / 100).toFixed(2)); }
    setCls(eng, 'firing', p > 0.03 && !ship.landedBodyId);
  }
  const stab = document.getElementById('tbtn-stab');
  if (stab) {
    const b = stab.querySelector('b');
    setTxt(b, ship.stab ? 'ON' : 'OFF');
    setCls(stab, 'state-on', ship.stab);
  }
  const warp = document.getElementById('tbtn-warp');
  if (warp) setCls(warp, 'held', touchHeldAction('warp'));
  const sysBtn = document.getElementById('tbtn-sys');
  if (sysBtn) setCls(sysBtn, 'held', touchHeldAction('vHold'));
  const dock = document.getElementById('tbtn-dock');
  if (dock) setCls(dock, 'disabled', !ship.landedBodyId);
  const land = document.getElementById('tbtn-land');
  if (land) {
    setCls(land, 'hidden-btn', !(ship.upgrades.lander > 0));
    const b = land.querySelector('b');
    setTxt(b, ship.assistOn ? 'ON' : 'OFF');
    setCls(land, 'state-on', !!ship.assistOn);
  }
}

/* ==========================================================================
 * Initialisation
 * ========================================================================== */

function cacheRefs() {
  const r = UI.refs;
  const id = (x) => document.getElementById(x);
  r.flight = id('hud-flight'); r.objective = id('hud-objective'); r.wallet = id('hud-wallet');
  r.secondary = id('hud-secondary'); r.condition = id('hud-condition');
  r.flSystem = id('fl-system'); r.hudSpeed = id('hud-speed'); r.hudSpeedRef = id('hud-speed-ref');
  r.hudAlt = id('hud-alt'); r.hudHelio = id('hud-helio'); r.hudNearest = id('hud-nearest'); r.hudNearestGap = id('hud-nearest-gap');
  r.hudZoom = id('hud-zoom'); r.hudWarp = id('hud-warp');
  r.objTag = id('obj-tag'); r.objReward = id('obj-reward'); r.objTitle = id('obj-title'); r.objDesc = id('obj-desc');
  r.objTargetLine = id('obj-target-line'); r.objProgress = id('obj-progress'); r.objCoast = id('obj-coast');
  r.hudMoney = id('hud-money'); r.hudScore = id('hud-score'); r.hudBest = id('hud-best');
  r.secRef = id('sec-ref'); r.secDom = id('sec-dom'); r.secMass = id('sec-mass'); r.secRelv = id('sec-relv'); r.secComp = id('sec-comp');
  r.secOrbit = id('sec-orbit'); r.secLand = id('sec-land'); r.secBody = id('sec-body'); r.secNote = id('sec-note'); r.secNoteLabel = id('sec-note-label');
  r.ldDesc = id('ld-desc'); r.ldDescFill = id('ld-desc-fill'); r.ldDescSafe = id('ld-desc-safe');
  r.ldDrift = id('ld-drift'); r.ldDriftFill = id('ld-drift-fill'); r.ldDriftSafe = id('ld-drift-safe');
  r.ldTilt = id('ld-tilt'); r.ldTiltFill = id('ld-tilt-fill'); r.ldTiltSafe = id('ld-tilt-safe');
  r.valHull = id('val-hull'); r.barHull = id('bar-hull'); r.valFuel = id('val-fuel'); r.barFuel = id('bar-fuel');
  r.valEngine = id('val-engine'); r.barEngine = id('bar-engine');
  r.chipStab = id('chip-stab'); r.chipWarp = id('chip-warp'); r.chipHeat = id('chip-heat'); r.chipRad = id('chip-rad'); r.chipAssist = id('chip-assist');
  r.alert = id('impact-alert'); r.toast = id('toast');
  r.comms = id('comms'); r.commsSpeaker = id('comms-speaker'); r.commsKind = id('comms-kind'); r.commsSkip = id('comms-skip'); r.commsText = id('comms-text');
  r.secondary = id('hud-secondary');
  r.overlayRoot = id('overlay-root');
  r.touchDeck = id('touch-deck');
}

function initUI() {
  cacheRefs();
  bindGlobalEvents();
  bindTouchDeck();
  UI.refs.comms.addEventListener('click', (e) => {
    if (e.target === UI.refs.commsSkip) return;
    commsAdvance();
  });
  UI.refs.commsSkip.addEventListener('click', (e) => {
    e.stopPropagation();
    commsSkipStory();
  });
  UI.refs.overlayRoot.addEventListener('click', onOverlayClick);
  UI.refs.overlayRoot.addEventListener('pointerdown', (e) => {
    // Tap on dark backdrop closes dismissible overlays.
    if (e.target === UI.refs.overlayRoot && (game.overlay === 'pause' || game.overlay === 'map' || game.overlay === 'station')) {
      if (game.overlay === 'map' && UI.mapMode === 'preview') closeOverlay();
      else if (game.overlay === 'pause' || game.overlay === 'station') closeOverlay();
    }
  });
  applyTouchMode();
  measureHud();
}

function enterPlayingUI() {
  document.body.classList.remove('is-title', 'is-over');
  document.body.classList.add('is-playing');
  UI.refs.overlayRoot.innerHTML = '';
  UI.fx.alertClass = '';
  UI.lastHudUpdate = -1e9;
  UI.lastHudMeasure = -1e9;
  clearHeldInputs();
  hideComms();
  applyTouchMode();
  refreshTouchButtons();
  requestAnimationFrame(() => { measureHud(); refreshAllHud(); });
}

function refreshAllHud() {
  if (!game || !game.sys) return;
  UI.lastHudUpdate = -1e9;
  updateHud(realNowMs || performance.now(), true);
  measureHud();
  updateHud(realNowMs || performance.now(), true);
}

/* ==========================================================================
 * Overlay framework
 * ========================================================================== */

const CONTROLS_HELP_HTML = `
<div class="controls-help">
  <div class="help-col">
    <div class="help-title">KEYBOARD</div>
    <table class="keytable">
      <tr><td><kbd>←</kbd> <kbd>→</kbd></td><td>Turn left / right (RCS). Tap to nudge; the stabiliser stops the spin after release.</td></tr>
      <tr><td><kbd>↑</kbd> / <kbd>↓</kbd></td><td>Hold to point prograde / retrograde relative to the dominant body.</td></tr>
      <tr><td><kbd>Space</kbd></td><td>Hold for main engine. On a pad it lifts off automatically. Power builds while held; release cuts it.</td></tr>
      <tr><td><kbd>S</kbd></td><td>Stabiliser on / off. On by default.</td></tr>
      <tr><td><kbd>W</kbd></td><td>Hold for time warp (×6, more with Warp Coil). Controls keep normal strength.</td></tr>
      <tr><td><kbd>-</kbd> <kbd>=</kbd> / wheel</td><td>Zoom out / in smoothly. <kbd>0</kbd> resets zoom bias.</td></tr>
      <tr><td><kbd>Tab</kbd></td><td>Step through active missions.</td></tr>
      <tr><td><kbd>T</kbd></td><td>Nav Map: places to go, distance, services, contracts.</td></tr>
      <tr><td><kbd>V</kbd></td><td>Hold to show the whole star system.</td></tr>
      <tr><td><kbd>Enter</kbd></td><td>Open the station when landed.</td></tr>
      <tr><td><kbd>L</kbd></td><td>Toggle Landing Computer (after buying it). Off by default.</td></tr>
      <tr><td><kbd>Esc</kbd></td><td>Pause, settings, sound, tow and this manual.</td></tr>
    </table>
  </div>
  <div class="help-col">
    <div class="help-title">TOUCH</div>
    <table class="keytable">
      <tr><td>◀ ▶ / TURN</td><td>Hold the two left-thumb turn buttons.</td></tr>
      <tr><td>PRO / RETRO</td><td>Hold to point along or against your travel.</td></tr>
      <tr><td>THRUST</td><td>Large right-thumb button. Hold to build power and burn or lift off; release cuts the engine.</td></tr>
      <tr><td>STAB · WARP · SYS</td><td>Stabiliser tap · hold WARP for time warp · hold SYS for the whole system.</td></tr>
      <tr><td>NEXT · MAP · DOCK · MENU</td><td>Cycle missions · Nav Map · open station when landed · pause &amp; help.</td></tr>
      <tr><td>LAND</td><td>Appears after buying the Landing Computer. Toggle it, then let the autopilot work.</td></tr>
      <tr><td>Pinch</td><td>Zoom in / out on the flight view. Tap the comms strip to advance dialogue.</td></tr>
    </table>
    <div class="help-notes">
      <b>FLIGHT NOTES</b>
      <p>Prograde and retrograde are measured against the dominant body (amber console). The dominant body is your local gravitational primary: a moon's sphere of influence first, then its planet's, then the star. The cyan line is your coast path relative to the system; the dashed amber line is the same coast relative to that body. Time marks count up from now.</p>
      <p>Land upright and slow. Green bars are inside the safe envelope; amber is a rough landing that costs hull; red destroys the ship. Gas giants and stars cannot be landed on. Hazard worlds need Thermal Plating or Rad Shielding.</p>
      <p>Out of fuel? Open the pause menu below 15% fuel and call an Emergency Tow.</p>
    </div>
  </div>
</div>`;

function overlayBodyClass() {
  document.body.classList.add('has-overlay');
}

function clearOverlayDom() {
  if (!UI.refs.overlayRoot) return;
  UI.refs.overlayRoot.innerHTML = '';
  document.body.classList.remove('has-overlay');
  UI.mapInfo = null;
}

function closeAllOverlaysDom() {
  clearOverlayDom();
  clearHeldInputs();
}

function showTitleOverlay() {
  game.overlay = null;
  document.body.classList.remove('is-playing', 'is-over', 'has-overlay');
  document.body.classList.add('is-title');
  clearHeldInputs();
  UI.refs.overlayRoot.innerHTML = titleHtml();
  measureHud();
}

function titleHtml() {
  const help = UI.titleManual ? `<div class="title-help"><div class="title-help-head"><span>FLIGHT MANUAL</span><button class="btn small ghost" data-act="title-help">CLOSE</button></div>${CONTROLS_HELP_HTML}</div>` : '';
  return `
  <div class="overlay title-overlay" data-overlay="title">
    <div class="title-scrim"></div>
    <div class="title-panel">
      <div class="title-kicker"><span class="tick"></span> A SMALL GRAVITY GAME <span class="tick"></span></div>
      <h1 class="logo" aria-label="Escape-V">ESCAPE<span class="logo-dash">-</span><span class="logo-v">V</span></h1>
      <p class="title-sub">Vela Reach is only the first gate. Follow the V-signal outward, fly a rocket you can barely afford to replace, and see how far the dark lets you go.</p>
      <div class="title-actions">
        <button class="btn primary big" data-act="new-run">NEW RUN</button>
        <button class="btn ghost" data-act="title-help">${UI.titleManual ? 'HIDE MANUAL' : 'HOW TO FLY'}</button>
      </div>
      <div class="title-meta">
        <span>Best score <b>${fmtCredits(game.best)}</b></span>
        <button class="link-btn" data-act="title-sound">SOUND · ${game.settings.sound ? 'ON' : 'OFF'}</button>
      </div>
      <div class="title-tagline">Gravity bends every path. Hold <kbd>W</kbd> to hurry time, not your engine.</div>
      ${help}
    </div>
    <div class="title-footer">Escape-V 1.0 · Endless procedural systems · Keyboard &amp; touch</div>
  </div>`;
}

function showRunEndOverlay(cause) {
  document.body.classList.remove('is-title', 'is-playing', 'has-overlay');
  document.body.classList.add('is-over');
  clearHeldInputs();
  const newBest = game.score > (game.bestAtStart || 0) && game.score > 0;
  const realSec = Math.max(0, Math.floor((Date.now() - (game.stats.startedAt || Date.now())) / 1000));
  const abandoned = game.over && game.over.causeKind === 'abandon';
  const kicker = abandoned ? 'FLIGHT LOG CLOSED' : 'SIGNAL LOST';
  const title = abandoned ? 'RUN ENDED' : 'SHIP LOST';
  const causeLine = abandoned ? 'You powered down and logged the flight. The rocket is still out there.' : (cause || 'The rocket gave everything it had.');
  UI.refs.overlayRoot.innerHTML = `
  <div class="overlay runend-overlay" data-overlay="runend">
    <div class="runend-panel">
      <div class="runend-kicker">${kicker}</div>
      <h2 class="runend-title">${title}</h2>
      <p class="runend-cause">${escapeHtml(causeLine)}</p>
      <div class="runend-score">
        <div class="score-cell"><label>SCORE</label><b>${fmtCredits(game.score)}</b><small>mission income</small></div>
        <div class="score-cell best"><label>BEST</label><b>${fmtCredits(game.best)}</b>${newBest ? '<small class="newbest">NEW BEST</small>' : '<small>saved locally</small>'}</div>
      </div>
      <div class="runend-stats">
        <div><label>MISSIONS</label><b>${game.stats.missions}</b></div>
        <div><label>JUMPS</label><b>${game.stats.jumps}</b></div>
        <div><label>LANDINGS</label><b>${game.stats.landings}</b></div>
        <div><label>SALVAGE</label><b>${game.stats.salvage}</b></div>
        <div><label>FURTHEST SYSTEM</label><b>${game.maxIndexReached + 1}</b></div>
        <div><label>RUN TIME</label><b>${fmtClock(realSec)}</b></div>
      </div>
      <div class="runend-credits"><span>Credits left in the hold</span><b>${fmtCredits(game.money)}</b></div>
      <button class="btn primary big" data-act="new-run">NEW RUN</button>
      <p class="runend-note">New runs start from this button only. Best score is kept between runs on this device.</p>
    </div>
  </div>`;
  measureHud();
}

/* ---------- Escape / backdrop handling ---------- */

function handleEscapeOverlay() {
  if (!game.overlay) return;
  if (game.overlay === 'pause') { closeOverlay(); return; }
  if (game.overlay === 'map') { closeOverlay(); return; }
  if (game.overlay === 'station') { closeOverlay(); return; }
}

function closeOverlay() {
  const returnTo = game.overlayReturn;
  const wasOverlay = game.overlay;
  game.overlay = null;
  game.overlayReturn = null;
  clearHeldInputs();
  if (returnTo === 'station' && game.phase === 'playing' && game.ship.landedBodyId) {
    openStation(true);
    return;
  }
  clearOverlayDom();
  Sound.resume();
  measureHud();
  // Refresh immediately so stale HUD values from before the pause are replaced.
  UI.lastHudUpdate = -1e9;
}

/* ==========================================================================
 * Pause / settings / help
 * ========================================================================== */

function openPause() {
  if (game.phase !== 'playing') return;
  game.overlay = 'pause';
  game.overlayReturn = null;
  clearHeldInputs();
  UI.overlayTab = 'pause';
  renderOverlay();
}

function pauseHtml() {
  const ship = game.ship, sys = game.sys;
  const s = game.settings;
  const fuelMax = fuelCapAt(ship.upgrades.tank);
  const canTow = !ship.landedBodyId && ship.fuel < fuelMax * 0.15;
  const towCost = 120 + 30 * Math.min(sys.index, 8);
  const touchLabel = s.touch === 'auto' ? 'AUTO' : s.touch === 'on' ? 'ON' : 'OFF';
  const towText = ship.landedBodyId
    ? 'EMERGENCY TOW · LANDED'
    : canTow ? `EMERGENCY TOW · CR ${fmtCredits(Math.min(game.money, towCost))}` : 'EMERGENCY TOW · NEED &lt;15% FUEL';
  return `
  <div class="overlay pause-overlay" data-overlay="pause">
    <div class="modal pause-panel">
      <header class="modal-head">
        <div><div class="kicker">FLIGHT PAUSED · ${escapeHtml(sys.name.toUpperCase())}</div><h2>FLIGHT MANUAL</h2></div>
        <button class="close-btn" data-act="resume">ESC</button>
      </header>
      <div class="pause-layout">
        <aside class="pause-menu">
          <button class="btn primary" data-act="resume">RESUME FLIGHT</button>
          <button class="btn row-btn" data-act="toggle-sound"><span>SOUND</span><b>${s.sound ? 'ON' : 'OFF'}</b></button>
          <button class="btn row-btn" data-act="toggle-story"><span>STORY &amp; DIALOGUE</span><b>${s.story ? 'ON' : 'OFF'}</b></button>
          <button class="btn row-btn" data-act="cycle-touch"><span>TOUCH CONTROLS</span><b>${touchLabel}</b></button>
          <button class="btn row-btn" data-act="reset-zoom"><span>ZOOM BIAS</span><b>RESET</b></button>
          <button class="btn row-btn tow-btn" data-act="tow" ${canTow ? '' : 'disabled'}><span>${towText}</span></button>
          <button class="btn row-btn danger" data-act="abandon"><span>ABANDON RUN</span><b>END</b></button>
          <div class="pause-note">
            <p><b>EMERGENCY TOW</b> is available while flying with under 15% fuel. It costs CR ${fmtCredits(towCost)} (or whatever you have), 10 hull (never fatal) and 20 seconds, and sets you down on the primary pad with 25% fuel.</p>
            <p>Story can be skipped here or from the comms strip. Turning it off never blocks missions or controls.</p>
          </div>
        </aside>
        <div class="pause-scroll pause-help-wrap">${CONTROLS_HELP_HTML}</div>
      </div>
    </div>
  </div>`;
}

function doToggleSound() {
  game.settings.sound = !game.settings.sound;
  Store.set('settings', game.settings);
  Sound.init();
  Sound.setEnabled(game.settings.sound);
  if (game.settings.sound) Sound.play('click');
  renderOverlay();
}

function doToggleStory() {
  game.settings.story = !game.settings.story;
  Store.set('settings', game.settings);
  if (!game.settings.story) {
    const c = game.comms;
    if (c.current && c.current.kind !== 'tip') c.current = null;
    c.queue = c.queue.filter((q) => q.kind === 'tip');
    showToast('STORY & DIALOGUE OFF', 'info', 1800);
  } else {
    showToast('STORY & DIALOGUE ON', 'info', 1800);
  }
  Sound.play('click');
  renderOverlay();
}

function doCycleTouch() {
  const order = ['auto', 'on', 'off'];
  const idx = order.indexOf(game.settings.touch);
  game.settings.touch = order[(idx + 1) % order.length];
  Store.set('settings', game.settings);
  applyTouchMode();
  Sound.play('click');
  renderOverlay();
}

function doEmergencyTow() {
  const ship = game.ship, sys = game.sys;
  const fuelMax = fuelCapAt(ship.upgrades.tank);
  if (ship.landedBodyId || ship.fuel >= fuelMax * 0.15) return;
  const cost = 120 + 30 * Math.min(sys.index, 8);
  const fee = Math.min(game.money, cost);
  const body = sys.byId[sys.primaryPadId] || sys.bodies.find((b) => b.landable);
  if (!body) return;
  game.money -= fee;
  game.stats.towed++;
  game.stats.failed += 0; // towing is not a failed contract
  ship.hull = Math.max(1, ship.hull - 10);
  ship.fuel = clamp(ship.fuel + fuelMax * 0.25, 0, fuelMax);
  ship.heat = 0; ship.rad = 0; ship.heatIn = 0; ship.radIn = 0;
  ship.throttle = 0; ship.thrustAccel = 0; ship.angVel = 0; ship.stab = true; ship.stabTimer = STAB_DELAY;
  ship.assistOn = false; ship.assist = { armed: false, engaged: false };
  ship.launchGuard = null; ship.trail.length = 0;
  ship.landedBodyId = body.id;
  ship.landAngle = 1.05;
  ship.dominantId = body.id;
  game.tick += 20 * 60; // rescue takes twenty seconds of universe time
  holdLandedAtTick(game.tick);
  game.jumpCooldownUntilTick = game.tick + 60;
  game.dockedBodyId = body.id;
  game.predDirty = true; game.prediction = null; game.predSys = -1;
  snapCamera();
  closeOverlay();
  playSfx('tow');
  showToast(`EMERGENCY TOW · −CR ${fmtCredits(fee)} · −10 HULL · 20s · ${body.name.toUpperCase()}`, 'warn', 3400);
  queueDialogue('MOTH', 'Tow cable attached. The mechanic says the hull is "mostly there".', { delay: 0.8, lowPriority: true });
  refreshTouchButtons();
  const alertEl = document.getElementById('impact-alert');
  if (alertEl) alertEl.classList.add('hidden');
}

/* ==========================================================================
 * Station overlay
 * ========================================================================== */

function fuelUnitPrice(body) {
  return 1.15 * (body.priceMul || 1) * (1 + 0.025 * Math.min(game.sys.index, 8));
}
function repairUnitPrice(body) {
  return 1.35 * (body.priceMul || 1) * (1 + 0.03 * Math.min(game.sys.index, 8));
}

function openStation(keepTab) {
  if (game.phase !== 'playing') return;
  const ship = game.ship;
  if (!ship.landedBodyId) return;
  const body = game.sys.byId[ship.landedBodyId];
  if (!body) return;
  if (!game.overlay) clearHeldInputs();
  game.overlay = 'station';
  game.overlayReturn = null;
  UI.stationBodyId = body.id;
  if (!keepTab || !['services', 'refit', 'contracts'].includes(UI.overlayTab)) UI.overlayTab = 'services';
  renderOverlay();
  playSfx('click');
  if (!game.flags.firstStation) {
    game.flags.firstStation = true;
    if (game.settings.story) queueDialogue(STORY.firstStation[0][0], STORY.firstStation[0][1], { delay: 0.4, lowPriority: true });
  }
  clearHeldInputs();
}

function stationHtml() {
  const sys = game.sys, ship = game.ship;
  const body = sys.byId[UI.stationBodyId] || sys.byId[ship.landedBodyId];
  if (!body) return '';
  const maxHull = maxHullAt(ship.upgrades.hull), maxFuel = fuelCapAt(ship.upgrades.tank);
  const tab = UI.overlayTab;
  const tabs = [
    ['services', 'SERVICES'],
    ['refit', body.upgrades ? 'REFIT BAY' : 'REFIT BAY · CLOSED'],
    ['contracts', `CONTRACTS`],
  ];
  let content = '';
  if (tab === 'services') content = stationServicesHtml(body, maxHull, maxFuel);
  else if (tab === 'refit') content = stationRefitHtml(body);
  else content = stationContractsHtml(body);
  return `
  <div class="overlay station-overlay" data-overlay="station">
    <div class="modal station-panel">
      <header class="modal-head station-head">
        <div class="station-title">
          <div class="kicker">${body.upgrades ? 'SPACEDOCK SERVICES' : 'FIELD PAD SERVICES'} · ${escapeHtml(sys.name.toUpperCase())} · ${escapeHtml(body.name.toUpperCase())}</div>
          <h2>${escapeHtml(body.serviceName || body.name + ' Landing Pad')}</h2>
        </div>
        <div class="station-status">
          <div><label>CREDITS</label><b>${fmtCredits(game.money)}</b></div>
          <div><label>FUEL</label><b>${Math.ceil(ship.fuel)} / ${maxFuel}</b></div>
          <div><label>HULL</label><b>${Math.ceil(ship.hull)} / ${maxHull}</b></div>
        </div>
        <button class="close-btn" data-act="close-overlay">ESC</button>
      </header>
      <div class="station-tabs">
        ${tabs.map(([id, label]) => `<button class="tab-btn ${tab === id ? 'active' : ''}" data-act="station-tab" data-tab="${id}">${label}</button>`).join('')}
      </div>
      <div class="station-scroll">${content}</div>
      <footer class="modal-foot">
        <span>${body.priceMul > 1.001 ? `Frontier prices ×${body.priceMul.toFixed(2)}` : 'Standard prices'} · Refit-bay upgrades can also be sold here for cash.</span>
        <span><kbd>Enter</kbd> / <kbd>Esc</kbd> close</span>
      </footer>
    </div>
  </div>`;
}

function stationServicesHtml(body, maxHull, maxFuel) {
  const ship = game.ship;
  const maxedFuel = ship.fuel >= maxFuel - 1e-6, maxedHull = ship.hull >= maxHull - 1e-6;
  const fuelPrice = fuelUnitPrice(body), repairPrice = repairUnitPrice(body);
  const fuelAdd = Math.min(10, Math.ceil(maxFuel - ship.fuel));
  const fuelAddCost = Math.ceil(fuelAdd * fuelPrice);
  const fuelFullCost = Math.ceil((maxFuel - ship.fuel) * fuelPrice);
  const repairAdd = Math.min(10, Math.ceil(maxHull - ship.hull));
  const repairAddCost = Math.ceil(repairAdd * repairPrice);
  const repairFullCost = Math.ceil((maxHull - ship.hull) * repairPrice);
  return `
  <div class="services-grid">
    <div class="service-card">
      <div class="service-head"><span class="service-glyph">▤</span><div><h3>FUEL</h3><p class="service-sub">${maxedFuel ? 'Tanks are full.' : `${fuelPrice.toFixed(2)} CR per unit`}${body.priceMul > 1.001 ? ` · frontier markup ×${body.priceMul.toFixed(2)}` : ''}</p></div></div>
      <div class="big-gauge"><i style="width:${(ship.fuel / maxFuel * 100).toFixed(1)}%"></i></div>
      <div class="gauge-caption"><span>${Math.ceil(ship.fuel)} / ${maxFuel} units</span><span>${((ship.fuel / maxFuel) * 100).toFixed(0)}%</span></div>
      <div class="service-actions">
        <button class="btn" data-act="buy-fuel" data-amount="10" ${maxedFuel || game.money < fuelAddCost ? 'disabled' : ''}>${maxedFuel ? 'TANK FULL' : `FUEL +${fuelAdd} · CR ${fmtCredits(fuelAddCost)}`}</button>
        <button class="btn primary" data-act="buy-fuel" data-amount="full" ${maxedFuel || game.money < fuelFullCost ? 'disabled' : ''}>FILL TANK · CR ${fmtCredits(fuelFullCost)}</button>
      </div>
    </div>
    <div class="service-card">
      <div class="service-head"><span class="service-glyph">⬡</span><div><h3>HULL REPAIR</h3><p class="service-sub">${maxedHull ? 'Plating is at full strength.' : `${repairPrice.toFixed(2)} CR per hull point`}</p></div></div>
      <div class="big-gauge hull"><i style="width:${(ship.hull / maxHull * 100).toFixed(1)}%"></i></div>
      <div class="gauge-caption"><span>${Math.ceil(ship.hull)} / ${maxHull} hull</span><span>${((ship.hull / maxHull) * 100).toFixed(0)}%</span></div>
      <div class="service-actions">
        <button class="btn" data-act="repair-hull" data-amount="10" ${maxedHull || game.money < repairAddCost ? 'disabled' : ''}>${maxedHull ? 'NO DAMAGE' : `REPAIR +${repairAdd} · CR ${fmtCredits(repairAddCost)}`}</button>
        <button class="btn primary" data-act="repair-hull" data-amount="full" ${maxedHull || game.money < repairFullCost ? 'disabled' : ''}>REPAIR ALL · CR ${fmtCredits(repairFullCost)}</button>
      </div>
    </div>
    <div class="service-card info-card">
      <div class="service-head"><span class="service-glyph">${body.upgrades ? '⚙' : '▲'}</span><div><h3>${body.upgrades ? 'REFIT BAY OPEN' : 'AUTOMATED FIELD PAD'}</h3><p class="service-sub">${escapeHtml(body.desc || '')}</p></div></div>
      <p class="info-copy">${body.upgrades
        ? 'This station has a full refit bay. Open <b>REFIT BAY</b> to buy upgrades, or sell an owned module back for 45% of its list price.'
        : 'Fuel and repairs are handled by an automated fabricator. There is no refit bay here, but owned modules can still be salvaged for cash in <b>REFIT BAY</b>.'}</p>
      <p class="info-copy dim">Landing pad: fuel, repair, contracts. Every landable world has at least a beacon fabricator; major stations are marked with a gold dot on the Nav Map.</p>
    </div>
  </div>`;
}

function stationRefitHtml(body) {
  const ship = game.ship;
  const canBuy = !!body.upgrades;
  const cards = [];
  for (const def of UPGRADES) {
    const lvl = ship.upgrades[def.id] || 0;
    const next = lvl + 1;
    const price = next <= def.max ? upgradeBuyPrice(def, next - 1, body.priceMul || 1) : null;
    const sell = lvl > 0 ? upgradeSellPrice(def, lvl) : 0;
    const blockSell = wouldSellBreakLanding(def.id, lvl);
    const effectNow = def.effect(lvl);
    const effectNext = next <= def.max ? def.effect(next) : effectNow;
    const pips = Array.from({ length: def.max }, (_, i) => `<i class="${i < lvl ? 'on' : ''}"></i>`).join('');
    let actions = '';
    if (canBuy && next <= def.max) {
      const afford = game.money >= price;
      actions += `<button class="btn small" data-act="buy-upgrade" data-id="${def.id}" ${afford ? '' : 'disabled'}>BUY L${next} · CR ${fmtCredits(price)}</button>`;
    } else if (!canBuy) {
      actions += `<span class="no-bay">NO REFIT BAY HERE</span>`;
    } else {
      actions += `<span class="maxed">MAX LEVEL</span>`;
    }
    if (lvl > 0) {
      actions += `<button class="btn small ghost sell-btn" data-act="sell-upgrade" data-id="${def.id}" ${blockSell ? 'disabled' : ''}>SELL L${lvl} · +CR ${fmtCredits(sell)}</button>`;
    }
    cards.push(`
      <div class="upgrade-card ${lvl > 0 ? 'owned' : ''}">
        <div class="up-head">
          <span class="up-glyph">${def.glyph}</span>
          <div class="up-name"><b>${def.name}</b><span class="pips">${pips}</span></div>
          <span class="up-level">L${lvl}/${def.max}</span>
        </div>
        <p class="up-desc">${def.desc}</p>
        <div class="up-effect"><span>NOW</span> ${effectNow}${next <= def.max ? `<br><span>NEXT</span> ${effectNext}` : ''}</div>
        <div class="up-actions">${actions}</div>
        ${blockSell ? '<div class="up-warn">Cannot sell while landed on this hazard world.</div>' : ''}
      </div>`);
  }
  return `
  <div class="refit-intro">
    ${canBuy
      ? `<b>REFIT BAY OPEN.</b> Prices here ${body.priceMul <= 1.0 ? 'are standard' : `include a ${Math.round((body.priceMul - 1) * 100)}% frontier surcharge`}. Upgrades are permanent for this run and can be sold back for 45% of list price.`
      : `<b>NO REFIT BAY AT THIS PAD.</b> Fuel and repairs are available under Services; upgrades can only be bought at major stations (marked with a gold ring on the map). You can still sell owned modules below for 45% of list price.`}
  </div>
  <div class="upgrade-grid">${cards.join('')}</div>`;
}

function wouldSellBreakLanding(upgradeId, level) {
  if (upgradeId !== 'thermal' && upgradeId !== 'rad') return false;
  const newLevel = level - 1;
  // Cannot remove shielding needed on the world we are standing on.
  const body = game.sys.byId[UI.stationBodyId];
  if (body && body.surfaceHazard && body.surfaceHazard.type === upgradeId && newLevel < body.surfaceHazard.level) return true;
  // Cannot remove shielding needed by an active landing contract.
  for (const m of activeMissions()) {
    let needsLanding = m.kind === 'deliver' || m.kind === 'express' || (m.kind === 'rescue' && m.step === 1);
    if (!needsLanding) continue;
    if (!m.target || m.target.kind !== 'body') continue;
    const tb = game.sys.byId[m.target.bodyId];
    if (tb && tb.surfaceHazard && tb.surfaceHazard.type === upgradeId && newLevel < tb.surfaceHazard.level) return true;
  }
  return false;
}

function doBuyUpgrade(id) {
  const def = UPGRADE_BY_ID[id]; if (!def) return;
  const body = game.sys.byId[UI.stationBodyId];
  const ship = game.ship;
  if (!body || !body.upgrades) { showToast('NO REFIT BAY AT THIS PAD', 'warn', 1800); playSfx('deny'); return; }
  const lvl = ship.upgrades[id] || 0;
  if (lvl >= def.max) return;
  const price = upgradeBuyPrice(def, lvl, body.priceMul || 1);
  if (game.money < price) { showToast('NOT ENOUGH CREDITS', 'warn', 1600); playSfx('deny'); return; }
  game.money -= price;
  ship.upgrades[id] = lvl + 1;
  if (id === 'hull') ship.hull = Math.min(maxHullAt(ship.upgrades.hull), ship.hull + HULL_STEP);
  if (id === 'tank') ship.fuel = Math.min(fuelCapAt(ship.upgrades.tank), ship.fuel + FUEL_TANK_STEP);
  if (id === 'lander') { ship.assistOn = false; refreshTouchButtons(); }
  if (!game.flags.firstUpgrade) {
    game.flags.firstUpgrade = true;
    const line = STORY.firstUpgrade[0];
    queueDialogue(line[0], line[1], { lowPriority: true });
  }
  showToast(`${def.name.toUpperCase()} L${lvl + 1} INSTALLED`, 'success', 1900);
  playSfx('purchase');
  renderOverlay(true);
}

function doSellUpgrade(id) {
  const def = UPGRADE_BY_ID[id]; if (!def) return;
  const ship = game.ship;
  const lvl = ship.upgrades[id] || 0;
  if (lvl <= 0) return;
  if (wouldSellBreakLanding(id, lvl)) {
    showToast('CANNOT SELL · HAZARD LANDING REQUIREMENT', 'warn', 2200);
    playSfx('deny');
    return;
  }
  const refund = upgradeSellPrice(def, lvl);
  ship.upgrades[id] = lvl - 1;
  game.money += refund;
  if (id === 'hull') ship.hull = Math.min(ship.hull, maxHullAt(ship.upgrades.hull));
  if (id === 'tank') ship.fuel = Math.min(ship.fuel, fuelCapAt(ship.upgrades.tank));
  if (id === 'lander') { ship.assistOn = false; ship.assist = { armed: false, engaged: false }; refreshTouchButtons(); }
  if (id === 'scanner' && game.target && game.target.kind === 'signal' && game.missions.main) setTarget(game.missions.main.target, { silent: true });
  showToast(`${def.name.toUpperCase()} SOLD · +CR ${fmtCredits(refund)}`, 'info', 1900);
  playSfx('sell');
  renderOverlay(true);
}

function doBuyFuel(amountArg) {
  const body = game.sys.byId[UI.stationBodyId]; if (!body) return;
  const ship = game.ship, maxFuel = fuelCapAt(ship.upgrades.tank);
  const missing = maxFuel - ship.fuel;
  if (missing <= 1e-6) return;
  let units = amountArg === 'full' ? missing : Math.min(10, missing);
  const cost = Math.ceil(units * fuelUnitPrice(body));
  if (game.money < cost) { showToast('NOT ENOUGH CREDITS', 'warn', 1600); playSfx('deny'); return; }
  game.money -= cost;
  ship.fuel = Math.min(maxFuel, ship.fuel + units);
  showToast(`FUEL +${Math.ceil(units)} · −CR ${fmtCredits(cost)}`, 'info', 1600);
  playSfx('purchase');
  renderOverlay(true);
}

function doRepairHull(amountArg) {
  const body = game.sys.byId[UI.stationBodyId]; if (!body) return;
  const ship = game.ship, maxHull = maxHullAt(ship.upgrades.hull);
  const missing = maxHull - ship.hull;
  if (missing <= 1e-6) return;
  let units = amountArg === 'full' ? missing : Math.min(10, missing);
  const cost = Math.ceil(units * repairUnitPrice(body));
  if (game.money < cost) { showToast('NOT ENOUGH CREDITS', 'warn', 1600); playSfx('deny'); return; }
  game.money -= cost;
  ship.hull = Math.min(maxHull, ship.hull + units);
  showToast(`HULL REPAIRED +${Math.ceil(units)} · −CR ${fmtCredits(cost)}`, 'info', 1600);
  playSfx('purchase');
  renderOverlay(true);
}

function stationContractsHtml(body) {
  const sys = game.sys, ship = game.ship;
  const offers = getStationOffers(body);
  const sides = game.missions.sides;
  const activeHtml = sides.length ? sides.map((m) => {
    const res = resolveTarget(m.target);
    const gap = res ? targetDistanceNow(m.target) : 0;
    const prog = m.kind === 'survey' ? `SCAN ${Math.round(clamp01(m.hold / m.holdNeed) * 100)}%`
      : m.kind === 'rescue' ? `STEP ${m.step + 1}/2`
      : m.kind === 'express' && m.deadline != null ? `WINDOW ${fmtClock(Math.max(0, m.deadline - game.tick * H))}`
      : 'ACTIVE';
    return `
    <div class="contract-card active">
      <div class="contract-head"><span class="tag side">ACTIVE SIDE</span><b>${escapeHtml(m.title)}</b><span class="reward">CR ${fmtCredits(m.reward)}</span></div>
      <p>${escapeHtml(m.desc)}</p>
      <div class="contract-meta"><span>${escapeHtml(res ? res.name : '—')}</span><span>${fmtDist(gap)}</span><span>${prog}</span></div>
      <div class="contract-actions"><button class="btn small ghost" data-act="drop-side" data-id="${m.id}">DROP CONTRACT</button></div>
    </div>`;
  }).join('') : `<div class="empty-note">No active side contracts. Accept up to two below — they are optional, but they pay.</div>`;
  const offerHtml = offers.length ? offers.map((m) => {
    const res = resolveTarget(m.target);
    const gap = res ? targetDistanceNow(m.target) : 0;
    const problem = sideAcceptanceProblem(m);
    const kindLabel = { deliver: 'DELIVER', survey: 'SURVEY', express: 'URGENT', rescue: 'RESCUE' }[m.kind] || m.kind.toUpperCase();
    const meta = [
      `TARGET ${escapeHtml(res ? res.name : '—')}`,
      `ABOUT ${fmtDist(gap)}`,
      m.timeLimit ? `LIMIT ${fmtTime(m.timeLimit)}` : null,
      m.kind === 'rescue' ? '2 STEPS' : null,
    ].filter(Boolean).map((t) => `<span>${t}</span>`).join('');
    return `
    <div class="contract-card">
      <div class="contract-head"><span class="tag side">${kindLabel}</span><b>${escapeHtml(m.title)}</b><span class="reward">CR ${fmtCredits(m.reward)}</span></div>
      <p>${escapeHtml(m.desc)}</p>
      <div class="contract-meta">${meta}</div>
      <div class="contract-actions">
        <button class="btn small primary" data-act="accept-side" data-id="${m.id}" ${problem ? 'disabled' : ''}>ACCEPT</button>
        <button class="btn small ghost" data-act="view-contract-map" data-id="${m.id}">VIEW ON MAP</button>
      </div>
      ${problem ? `<div class="contract-warn">${escapeHtml(problem)}</div>` : ''}
    </div>`;
  }).join('') : `<div class="empty-note">This board is empty. Other pads and stations in the system have their own offers.</div>`;
  return `
  <div class="contracts-intro">
    <b>SIDE CONTRACTS</b> · Up to two active side contracts. They never replace your main objective. Accepting one starts its timer; jumping to another system drops local side work. Distance is measured from your ship right now and every offer can be previewed on the map before you accept.
  </div>
  <div class="contracts-section-title">ACTIVE SIDE CONTRACTS · ${sides.length}/2</div>
  <div class="contracts-list">${activeHtml}</div>
  <div class="contracts-section-title">OFFERS AT ${escapeHtml((body.serviceName || body.name).toUpperCase())}</div>
  <div class="contracts-list">${offerHtml}</div>`;
}

/* ==========================================================================
 * Map overlay
 * ========================================================================== */

function openMap(mode, opts) {
  opts = opts || {};
  if (game.phase !== 'playing') return;
  clearHeldInputs();
  game.overlay = 'map';
  UI.mapMode = mode || 'nav';
  UI.mapPreviewKey = opts.previewKey || null;
  UI.mapPreviewLabel = opts.previewLabel || null;
  game.overlayReturn = opts.returnTo || null;
  renderOverlay();
  playSfx('click');
}

function descriptorForKey(key, sys) {
  if (!key) return null;
  if (key.startsWith('body:')) return tBody({ id: key.slice(5) });
  if (key === 'gate:outer') return tGate('outer');
  if (key === 'gate:inner') return tGate('inner');
  if (key.startsWith('signal:')) return tSignal(key.slice(7));
  return null;
}

function mapHtml() {
  const sys = game.sys, ship = game.ship;
  const sysStates = bodyStatesAt(sys, game.tick * H);
  const previewMode = UI.mapMode === 'preview';
  const selectedKey = previewMode ? UI.mapPreviewKey : targetKey(game.target);
  const rows = [];
  const pushRow = (key, name, sub, desc, tags, color) => {
    const descr = descriptorForKey(key, sys);
    const res = resolveTargetAt(sys, descr, game.tick, sysStates);
    const gap = res ? shipDistanceToResolved(res) : 0;
    const selected = selectedKey === key;
    const isTarget = targetKey(game.target) === key;
    const tagHtml = tags.map((t) => `<span class="mini-tag ${t.cls || ''}">${escapeHtml(t.text || t)}</span>`).join('');
    rows.push(`
      <button class="place-row ${selected ? 'selected' : ''} ${isTarget ? 'is-target' : ''}" data-act="map-pick" data-key="${key}">
        <span class="place-dot" style="background:${color};box-shadow:0 0 8px ${color}88"></span>
        <span class="place-main">
          <span class="place-name">${escapeHtml(name)} ${isTarget ? '<em class="now-target">TARGET</em>' : ''}${selected && !isTarget ? '<em class="preview-mark">SELECTED</em>' : ''}</span>
          <span class="place-sub">${escapeHtml(sub)}</span>
          <span class="place-tags">${tagHtml}</span>
        </span>
        <span class="place-right"><b>${fmtDist(gap)}</b><small>${res && res.kind === 'body' ? 'surface' : 'to gate'}</small></span>
      </button>`);
  };
  // Bodies in system order (star, planets, moons as generated).
  for (const b of sys.bodies) {
    const tags = [];
    const res = resolveTargetAt(sys, tBody(b), game.tick, sysStates);
    const locked = b.landable && b.surfaceHazard && !hazardRequirementMet(ship, b);
    if (b.kind === 'star') {
      tags.push({ text: 'STELLAR HAZARD', cls: 'warn' });
      if (effectiveHeatRadius(b) > 0) tags.push({ text: `HEAT ${Math.round(effectiveHeatRadius(b))} km`, cls: 'dim' });
      else tags.push({ text: 'EVENT HORIZON', cls: 'dim' });
    } else if (!b.landable) {
      tags.push({ text: 'NO LANDING', cls: 'warn' }, { text: b.archetype === 'gas' ? 'GAS GIANT' : 'ICE GIANT', cls: 'dim' });
    } else {
      tags.push({ text: 'LANDING', cls: 'ok' }, { text: 'FUEL', cls: 'ok' }, { text: 'REPAIR', cls: 'ok' });
      if (b.upgrades) tags.push({ text: 'REFIT BAY', cls: 'gold' });
      if (locked) tags.push({ text: `LOCKED · ${b.surfaceHazard.type === 'heat' ? 'THERMAL' : 'RAD'} ${roman(b.surfaceHazard.level)}`, cls: 'bad' });
      if (b.id === sys.primaryPadId) tags.push({ text: 'PRIMARY PAD', cls: 'gold' });
    }
    if (b.surfaceHazard && !locked) tags.push({ text: HEAT_LEVEL_NAMES[b.surfaceHazard.type][b.surfaceHazard.level - 1].toUpperCase(), cls: 'warn' });
    const color = b.kind === 'star' ? (b.star.core || '#ffd27a') : b.landable ? (b.upgrades ? '#f2b866' : (locked ? '#ff8a78' : '#7de3dc')) : '#8aa0ac';
    pushRow('body:' + b.id, b.name, `${bodyTypeName(b)} · M ${fmtMass(b.mu)}`, b.desc || '', tags, color);
  }
  // Signals (scanner only).
  if (ship.upgrades.scanner) {
    for (const sig of sys.signals) {
      if (isSignalClaimed(sys, sig)) continue;
      pushRow('signal:' + sig.id, sig.name, 'Derelict signal · drifting in orbit', 'Resonance Scanner contact. Claim for salvage.', [{ text: 'SALVAGE', cls: 'ok' }, { text: `CR ${fmtCredits(sig.value)}`, cls: 'gold' }], '#7de3dc');
    }
  }
  // Gates.
  const gateRows = [];
  const gateDefs = [];
  if (sys.innerGate) gateDefs.push(['inner', sys.innerGate, -1]);
  if (sys.outerGate) gateDefs.push(['outer', sys.outerGate, 1]);
  for (const [gname, g, dir] of gateDefs) {
    const dest = nextSystemName(game.seed, sys.index, dir);
    const destSys = getSystem(game.seed, sys.index + dir);
    pushRow('gate:' + gname, (gname === 'outer' ? 'Outer Gate' : 'Inner Gate') + ' → ' + dest, `Jump to ${dest} · ${dangerLabel(sys.index + dir)} · tier ${sys.index + dir + 1}`, destSys.tagline || '', [{ text: 'JUMP GATE', cls: 'gold' }, { text: 'NEXT SYSTEM', cls: 'dim' }, { text: `SCALE ×${destSys.scale.toFixed(2)}`, cls: 'dim' }], '#f2b866');
  }
  // Active contracts summary.
  const allMissions = activeMissions();
  const contractRows = allMissions.map((m) => {
    const res = resolveTarget(m.target);
    const gap = targetDistanceNow(m.target);
    const meta = m.kind === 'survey' ? `SCAN ${Math.round(clamp01(m.hold / m.holdNeed) * 100)}%`
      : m.kind === 'jump' ? `JUMP → ${res && res.destName ? res.destName : 'next system'}`
      : m.kind === 'express' && m.deadline != null ? `WINDOW ${fmtClock(Math.max(0, m.deadline - game.tick * H))}`
      : m.kind === 'rescue' ? (m.step === 0 ? 'STEP 1/2 · PICKUP' : 'STEP 2/2 · RETURN')
      : 'LAND TO DELIVER';
    const selected = selectedKey === targetKey(m.target);
    return `
      <div class="map-contract ${selected ? 'selected' : ''}">
        <div class="mc-head"><span class="tag ${m.side ? 'side' : 'main'}">${m.side ? 'SIDE' : 'MAIN'}</span><b>${escapeHtml(m.title)}</b><span class="reward">CR ${fmtCredits(m.reward)}</span></div>
        <div class="mc-meta"><span>${escapeHtml(res ? res.name : '—')} · ${fmtDist(gap)}</span><span>${meta}</span></div>
        ${previewMode ? '' : `<button class="btn tiny ghost" data-act="target-mission" data-id="${m.id}" data-key="${targetKey(m.target)}">SET TARGET</button>`}
      </div>`;
  }).join('');
  const focusKey = selectedKey;
  const focusRes = focusKey ? resolveTargetAt(sys, descriptorForKey(focusKey, sys), game.tick, sysStates) : null;
  const focusOwner = allMissions.find((m) => targetKey(m.target) === focusKey);
  const statusHtml = focusRes
    ? `<b>${previewMode ? 'CONTRACT SITE' : focusKey === targetKey(game.target) ? 'CURRENT TARGET' : 'HIGHLIGHTED'} · ${escapeHtml(focusRes.name)}</b><span>${escapeHtml(focusRes.sub)}${focusOwner ? ' · ' + escapeHtml(focusOwner.title) : ''}${focusOwner ? ' · ' + fmtDist(targetDistanceNow(focusOwner.target)) : ''}</span>`
    : 'Click a place to choose it.';
  return `
  <div class="overlay map-overlay" data-overlay="map">
    <div class="modal map-panel">
      <header class="modal-head map-head">
        <div>
          <div class="kicker">${previewMode ? 'CONTRACT PREVIEW · MAP PAUSED' : 'NAVIGATION · MAP PAUSED'} · ${escapeHtml(sys.danger)}</div>
          <h2>${escapeHtml(sys.name)} <span class="map-sub">${escapeHtml(sys.tagline || '')}</span></h2>
        </div>
        <div class="map-head-right">
          <span class="map-coords">SYSTEM ${sys.index + 1} · SCALE ×${sys.scale.toFixed(2)} · ${sys.starLabel || sys.starType}</span>
          <button class="close-btn" data-act="close-overlay">${previewMode ? 'BACK' : 'T / ESC'}</button>
        </div>
      </header>
      <div class="map-layout">
        <div class="map-canvas-wrap">
          <canvas id="map-canvas"></canvas>
          <div class="map-legend">
            <span><i class="lg cy"></i>ship</span><span><i class="lg am"></i>${previewMode ? 'contract site' : 'target'}</span><span><i class="lg rd"></i>hazard zone</span><span><i class="lg gy"></i>gate</span>
          </div>
          <div class="map-status" id="map-status">${statusHtml}</div>
        </div>
        <div class="map-side">
          <div class="map-section-title">${previewMode ? 'PLACES IN SYSTEM · PREVIEW' : 'PLACES TO GO · DISTANCE &amp; OFFERINGS'}</div>
          <div class="map-list">${rows.join('')}</div>
          <div class="map-section-title">ACTIVE CONTRACTS · ${allMissions.length}</div>
          <div class="map-contracts">${contractRows || '<div class="empty-note">No active contracts.</div>'}</div>
        </div>
      </div>
      <footer class="modal-foot">
        <span>${previewMode ? 'Map is paused. Highlight places freely, then return to the contract board to accept.' : 'Select any place to set it as your target. T / Esc closes. The ship and orbits are frozen while this map is open.'}</span>
        <span><button class="link-btn" data-act="reset-zoom">RESET ZOOM</button></span>
      </footer>
    </div>
  </div>`;
}

/* ==========================================================================
 * Overlay rendering & actions
 * ========================================================================== */

function renderOverlay(preserveScroll) {
  if (!UI.refs.overlayRoot) cacheRefs();
  const root = UI.refs.overlayRoot;
  const prev = root.querySelector('.station-scroll, .map-list, .pause-scroll');
  const prevScroll = (preserveScroll && prev) ? prev.scrollTop : 0;
  let html = '';
  if (game.overlay === 'pause') html = pauseHtml();
  else if (game.overlay === 'map') html = mapHtml();
  else if (game.overlay === 'station') html = stationHtml();
  root.innerHTML = html;
  overlayBodyClass();
  afterOverlayRender();
  const next = root.querySelector('.station-scroll, .map-list, .pause-scroll');
  if (next && prevScroll) next.scrollTop = prevScroll;
}

function afterOverlayRender() {
  if (game.overlay === 'map') {
    const cv = document.getElementById('map-canvas');
    const sys = game.sys;
    if (!cv || !sys) return;
    const previewMode = UI.mapMode === 'preview';
    try {
      const info = drawSystemMap(cv, sys, {
        selectedKey: previewMode ? UI.mapPreviewKey : targetKey(game.target),
        previewKey: previewMode ? UI.mapPreviewKey : null,
        previewLabel: previewMode ? (UI.mapPreviewLabel || 'CONTRACT SITE') : null,
      });
      UI.mapInfo = info;
      cv.style.cursor = 'crosshair';
      cv.onclick = (ev) => {
        const rect = cv.getBoundingClientRect();
        const x = ev.clientX - rect.left, y = ev.clientY - rect.top;
        const pick = mapPick(UI.mapInfo, x, y);
        if (pick) handleMapPick(pick.key);
      };
    } catch (err) {
      UI.mapInfo = null;
    }
  }
  if (game.overlay === 'station') {
    const body = game.sys.byId[UI.stationBodyId];
    if (!body || !game.ship.landedBodyId) closeOverlay();
  }
  measureHud();
}

function handleMapPick(key) {
  if (!key) return;
  if (UI.mapMode === 'preview') {
    UI.mapPreviewKey = key;
    UI.mapPreviewLabel = null;
    playSfx('click');
    renderOverlay(true);
    return;
  }
  const desc = descriptorForKey(key, game.sys);
  if (!desc) return;
  const res = resolveTarget(desc);
  if (!res) { showToast('PLACE UNAVAILABLE', 'warn', 1600); playSfx('deny'); return; }
  setTarget(desc);
  closeOverlay();
}

function onOverlayClick(e) {
  const actEl = e.target.closest('[data-act]');
  const overlayEl = e.target.closest('.overlay');
  if (!actEl) {
    // Click on the dim backdrop outside a modal dismisses dismissible overlays.
    if (overlayEl && e.target === overlayEl) {
      const kind = overlayEl.dataset.overlay;
      if (kind === 'pause' || kind === 'station' || (kind === 'map' && game.overlay === 'map')) {
        closeOverlay();
      }
    }
    return;
  }
  const act = actEl.dataset.act;
  switch (act) {
    case 'new-run':
      newRun();
      break;
    case 'title-help':
      UI.titleManual = !UI.titleManual;
      showTitleOverlay();
      break;
    case 'title-sound':
      game.settings.sound = !game.settings.sound;
      Store.set('settings', game.settings);
      Sound.init();
      Sound.setEnabled(game.settings.sound);
      showTitleOverlay();
      break;
    case 'resume':
    case 'close-overlay':
      closeOverlay();
      break;
    case 'toggle-sound':
      doToggleSound();
      break;
    case 'toggle-story':
      doToggleStory();
      break;
    case 'cycle-touch':
      doCycleTouch();
      break;
    case 'reset-zoom':
      resetUserZoom();
      if (game.overlay === 'pause') { playSfx('click'); renderOverlay(true); }
      break;
    case 'tow':
      doEmergencyTow();
      break;
    case 'abandon':
      endRun('Run abandoned by pilot', { abandon: true });
      break;
    case 'station-tab':
      UI.overlayTab = actEl.dataset.tab;
      playSfx('click');
      renderOverlay(false);
      break;
    case 'buy-fuel':
      doBuyFuel(actEl.dataset.amount);
      break;
    case 'repair-hull':
      doRepairHull(actEl.dataset.amount);
      break;
    case 'buy-upgrade':
      doBuyUpgrade(actEl.dataset.id);
      break;
    case 'sell-upgrade':
      doSellUpgrade(actEl.dataset.id);
      break;
    case 'accept-side': {
      const body = game.sys.byId[UI.stationBodyId];
      if (body && acceptSideOffer(body, actEl.dataset.id)) {
        refreshTouchButtons();
        renderOverlay(true);
      }
      break;
    }
    case 'drop-side':
      dropSideMission(actEl.dataset.id);
      renderOverlay(true);
      break;
    case 'view-contract-map': {
      const body = game.sys.byId[UI.stationBodyId];
      if (!body) break;
      const offers = getStationOffers(body);
      const m = offers.find((q) => q.id === actEl.dataset.id);
      if (m) openMap('preview', { previewKey: targetKey(m.target), previewLabel: 'CONTRACT SITE', returnTo: 'station' });
      break;
    }
    case 'map-pick':
      handleMapPick(actEl.dataset.key);
      break;
    case 'target-mission': {
      const desc = descriptorForKey(actEl.dataset.key, game.sys);
      if (desc) { setTarget(desc); closeOverlay(); }
      break;
    }
    default:
      break;
  }
}

// Kept for compatibility with gameplay hooks; a station overlay pauses the simulation
// so the landed body cannot change while it is open.
function closeStationIfWrongBody() { /* no-op by design */ }

function refreshAllHudNow() {
  UI.lastHudUpdate = -1e9;
  updateHud(realNowMs || performance.now(), true);
}
