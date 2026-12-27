// ============================================================================
// ESCAPE-V :: 70-input.js
// Keyboard, mouse wheel and touch controls.
//
// Baseline control scheme (fixed, so players can move between versions):
//   ← / →        turn left / right (hold)
//   ↑ / ↓        point prograde / retrograde (hold)
//   Space         main engine (hold)
//   S             stabiliser on / off
//   W             time warp (hold)
//   - / =         zoom out / in (hold) or mouse wheel
//   Tab           next mission target
//   T             targets menu and map
//   V             show the star system (hold)
//   Enter         open the station when landed
//   Esc           pause, settings and controls help
// ============================================================================

const input = {
  thrust: false, turnLeft: false, turnRight: false,
  prograde: false, retrograde: false,
  warp: false, systemView: false,
  zoomIn: false, zoomOut: false,
};

let touchActive = false;
let touchButtons = [];

const KEYMAP = {
  ArrowLeft: 'turnLeft', ArrowRight: 'turnRight',
  ArrowUp: 'prograde', ArrowDown: 'retrograde',
  Space: 'thrust', KeyW: 'warp', KeyV: 'systemView',
  Minus: 'zoomOut', Equal: 'zoomIn', NumpadSubtract: 'zoomOut', NumpadAdd: 'zoomIn',
};

function initInput() {
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', releaseAll);
  window.addEventListener('wheel', onWheel, { passive: false });
  initPinch();

  // Touch controls appear on touch devices, or when the player asks for them.
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  if (coarse || 'ontouchstart' in window) enableTouch();
  window.addEventListener('touchstart', function once() {
    window.removeEventListener('touchstart', once);
    if (!touchActive) enableTouch();
  }, { passive: true });
}

function enableTouch() {
  if (touchActive) return;
  touchActive = true;
  document.body.classList.add('touch');
  buildTouchControls();
}

function releaseAll() {
  for (const k in input) input[k] = false;
  for (const b of touchButtons) b.classList.remove('held');
}

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------
function onKeyDown(e) {
  if (e.repeat) {
    // Held keys are already tracked; still swallow browser defaults for game keys.
    if (isGameKey(e.code)) e.preventDefault();
    return;
  }
  const code = e.code;

  // Title screen: any of the start keys begins a run.
  if (game.state === 'title') {
    if (code === 'Space' || code === 'Enter' || code === 'NumpadEnter') {
      e.preventDefault(); audio.init(); game.startRun();
    }
    return;
  }
  // Run-end screen: the new run starts from its button, which has no key.
  if (game.state === 'dead') return;

  if (isGameKey(code)) e.preventDefault();

  if (KEYMAP[code] !== undefined) { input[KEYMAP[code]] = true; return; }

  switch (code) {
    case 'KeyS':
      game.stabilizer = !game.stabilizer;
      message(game.stabilizer ? 'Stabiliser ON' : 'Stabiliser OFF — the ship keeps turning', 'sys');
      audio.play('click');
      break;
    case 'KeyA':
      if (game.upgrades.autopilot) {
        ship.autopilot = !ship.autopilot;
        message(ship.autopilot ? 'Autopilot engaged' : 'Autopilot disengaged', 'sys');
        audio.play('click');
      } else {
        message('Autopilot not installed', 'sys');
      }
      break;
    case 'Tab':
      if (game.state === 'playing') { game.cycleTarget(); e.preventDefault(); }
      break;
    case 'KeyT':
      if (game.state === 'playing') { ui.toggleMap(); e.preventDefault(); }
      break;
    case 'Enter': case 'NumpadEnter':
      if (game.state === 'playing') { ui.enterKey(); e.preventDefault(); }
      break;
    case 'Escape':
      ui.escKey();
      e.preventDefault();
      break;
  }
}

function onKeyUp(e) {
  const code = e.code;
  if (KEYMAP[code] !== undefined) { input[KEYMAP[code]] = false; e.preventDefault(); }
}

function isGameKey(code) {
  return KEYMAP[code] !== undefined || code === 'Tab' || code === 'KeyT' ||
    code === 'Enter' || code === 'NumpadEnter' || code === 'Escape' || code === 'KeyS';
}

function onWheel(e) {
  if (game.state !== 'playing') return;
  e.preventDefault();
  const f = Math.exp(-e.deltaY * 0.0012);
  const lim = zoomLimits();
  cam.zoomT = clamp(cam.zoomT * f, lim.min, lim.max);
}

// Pinch zoom (touch). Two fingers on the screen.
let pinchDist = 0;
function initPinch() {
  window.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      pinchDist = touchDist(e);
    }
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && pinchDist > 0) {
      e.preventDefault();
      const d = touchDist(e);
      const f = d / pinchDist;
      pinchDist = d;
      const lim = zoomLimits();
      cam.zoomT = clamp(cam.zoomT * f, lim.min, lim.max);
    }
  }, { passive: false });
  window.addEventListener('touchend', (e) => { if (e.touches.length < 2) pinchDist = 0; }, { passive: true });
}
function touchDist(e) {
  const a = e.touches[0], b = e.touches[1];
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

// ---------------------------------------------------------------------------
// Touch controls
// ---------------------------------------------------------------------------
function buildTouchControls() {
  const root = document.getElementById('touch');
  root.textContent = '';
  touchButtons = [];

  // Left thumb: turn.
  const left = el('div', 'tcluster t-left', root);
  touchBtn(left, '◀', 'turnLeft', 't-big');
  touchBtn(left, '▶', 'turnRight', 't-big');

  // Right thumb: engine + everything else.
  const right = el('div', 'tcluster t-right', root);
  const grid = el('div', 'tgrid', right);
  touchBtn(grid, '▲', 'prograde', 't-small');
  touchBtn(grid, '▼', 'retrograde', 't-small');
  touchBtn(grid, 'S', 'stabToggle', 't-small');
  touchBtn(grid, 'W', 'warp', 't-small');
  touchBtn(grid, '−', 'zoomOut', 't-small');
  touchBtn(grid, '=', 'zoomIn', 't-small');
  const row2 = el('div', 'trow', right);
  touchBtn(row2, 'TAB', 'cycleTarget', 't-small t-wide');
  touchBtn(row2, 'MAP', 'toggleMap', 't-small t-wide');
  touchBtn(row2, 'SYS', 'systemView', 't-small t-wide');
  touchBtn(row2, 'DOCK', 'enterKey', 't-small t-wide');
  touchBtn(row2, 'MENU', 'escKey', 't-small t-wide');
  const thrust = el('div', 't-thrust-wrap', right);
  touchBtn(thrust, 'THRUST', 'thrust', 't-huge');

  // A stabiliser indicator that doubles as a toggle is already in the grid (S).
}

function touchBtn(parent, text, action, cls) {
  const b = el('button', 'tbtn ' + cls, parent, text);
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    b.classList.add('held');
    touchAction(action, true);
    audio.init();
  });
  const up = (e) => {
    e.preventDefault();
    b.classList.remove('held');
    touchAction(action, false);
  };
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('pointerleave', up);
  b.addEventListener('contextmenu', e => e.preventDefault());
  touchButtons.push(b);
  return b;
}

function touchAction(action, down) {
  switch (action) {
    case 'turnLeft': input.turnLeft = down; break;
    case 'turnRight': input.turnRight = down; break;
    case 'prograde': input.prograde = down; break;
    case 'retrograde': input.retrograde = down; break;
    case 'thrust': input.thrust = down; break;
    case 'warp': input.warp = down; break;
    case 'systemView': input.systemView = down; break;
    case 'zoomIn': input.zoomIn = down; break;
    case 'zoomOut': input.zoomOut = down; break;
    case 'stabToggle':
      if (down) { game.stabilizer = !game.stabilizer; message(game.stabilizer ? 'Stabiliser ON' : 'Stabiliser OFF', 'sys'); audio.play('click'); }
      break;
    case 'cycleTarget': if (down) game.cycleTarget(); break;
    case 'toggleMap': if (down) ui.toggleMap(); break;
    case 'enterKey': if (down) ui.enterKey(); break;
    case 'escKey': if (down) ui.escKey(); break;
  }
}

// Height of the touch control area, used to keep HUD elements clear of it.
function touchHeight() {
  const root = document.getElementById('touch');
  return touchActive && root ? root.getBoundingClientRect().height : 0;
}