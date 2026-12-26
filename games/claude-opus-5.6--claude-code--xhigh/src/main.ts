/** Starts the game, runs its clock, and opens and closes the menus. */
import { Sound } from './audio/sound.ts';
import { loadGame, loadRecords, loadSettings, saveGame, saveRecords, saveSettings, type SaveGame } from './game/run.ts';
import { Controls, type TapAction } from './input/controls.ts';
import { Session } from './session.ts';
import { EndScreen } from './ui/end-screen.ts';
import { MapMenu } from './ui/map-menu.ts';
import { moveFocus, type Menu } from './ui/menu.ts';
import { titleCard } from './ui/overlay.ts';
import { PauseMenu } from './ui/pause-menu.ts';
import { StationMenu } from './ui/station-menu.ts';

/** Longest step of one frame. Below ten frames per second the game slows down instead of jumping. */
const LONGEST_FRAME = 0.1;
/** The wreck burns for a moment before the notice arrives. */
const END_DELAY = 2.6;

const canvas = document.querySelector<HTMLCanvasElement>('#world')!;
const ui = document.querySelector<HTMLElement>('#ui')!;
const records = loadRecords();
const settings = loadSettings();
const sound = new Sound(settings);
const controls = new Controls(canvas);

/** `#test` lets the browser tests look inside. `#test=7` also fixes the universe. */
const test = /^#test(?:=(\d+))?$/.exec(location.hash);
const testSeed = test?.[1] ? Number(test[1]) : null;

let menu: Menu | null = null;
let fadeTitle: () => void = () => {};
let session = start(loadGame());

function start(save: SaveGame | null): Session {
  const seed = testSeed ?? Math.floor(Math.random() * 2 ** 31);
  const next = new Session(canvas, records, settings, save, seed, tap);
  next.game.onSave = (state) => {
    saveGame(state);
    saveRecords(records);
  };
  next.game.onEnd = () => {
    saveRecords(records);
    saveGame(null);
  };
  const title = titleCard(next.game.run.courier, records.bestScore);
  fadeTitle = title.fade;
  setTimeout(title.fade, 7000);
  ui.replaceChildren(next.hud.el, title.el);
  resize(next);
  return next;
}

function resize(target: Session): void {
  target.renderer.resize(innerWidth, innerHeight, devicePixelRatio);
  target.hud.invalidate();
}

// --- Menus ---------------------------------------------------------------------------

function openMenu(next: Menu): void {
  closeMenu();
  menu = next;
  controls.menu = true;
  controls.releaseAll();
  fadeTitle();
  session.hud.hide(true);
  ui.append(next.el);
}

function closeMenu(): void {
  if (!menu) return;
  menu.el.remove();
  menu = null;
  controls.menu = false;
  controls.releaseAll();
  session.hud.hide(false);
}

function openPause(): void {
  openMenu(new PauseMenu(session.game, controls.isTouch, { close: closeMenu, settings: () => sound.applySettings(), coachReset: () => session.coach.reset() }));
}

function openEnd(): void {
  openMenu(new EndScreen(session.game, () => {
    closeMenu();
    session = start(null);
  }));
}

function openMap(jobId = ''): void {
  openMenu(new MapMenu(session.game, closeMenu, jobId));
}

function openStation(): void {
  openMenu(new StationMenu(session.game, closeMenu, openMap));
}

function tap(action: TapAction): void {
  const { game, director } = session;
  // After the loss of the ship only the button for a new run is left.
  if (game.end) {
    if (menu && (action === 'up' || action === 'down')) moveFocus(menu.el, 1);
    return;
  }
  if (menu?.tap?.(action)) return;
  switch (action) {
    case 'map': menu instanceof MapMenu ? closeMenu() : openMap(); return;
    case 'pause': menu ? closeMenu() : openPause(); return;
    case 'back': closeMenu(); return;
    case 'up': case 'down': if (menu) moveFocus(menu.el, action === 'up' ? -1 : 1); return;
    case 'station':
      if (menu) (document.activeElement as HTMLElement | null)?.click();
      else if (game.station) openStation();
      return;
    case 'next': game.nextMission(); return;
    case 'sound':
      settings.sound = !settings.sound;
      saveSettings(settings);
      sound.applySettings();
      return;
    default:
  }
  if (menu) return;
  switch (action) {
    case 'stabilizer': game.toggleStabilizer(); sound.click(); break;
    case 'autopilot': game.setAutopilot(!game.autopilotOn); sound.click(); break;
    case 'autoview': director.auto(); break;
    case 'drone': game.callDrone(); break;
    case 'skip': game.messages.next(); break;
    default:
  }
}

// --- Wiring ------------------------------------------------------------------------------

controls.onTap = tap;
controls.onZoom = (factor) => {
  if (!menu) session.director.zoomBy(factor);
};
controls.onWake = () => sound.wake();
controls.onDevice = (touch) => {
  ui.classList.toggle('touch', touch);
  session.hud.invalidate();
};
ui.classList.toggle('touch', controls.isTouch);
addEventListener('resize', () => resize(session));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  controls.releaseAll();
  sound.suspend();
  if (!menu && !session.game.end && !session.game.ship.landed) openPause();
});

let last = performance.now();
requestAnimationFrame(function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(LONGEST_FRAME, Math.max(0, now - last) / 1000);
  last = now;
  const { game } = session;
  session.frame(dt, controls, !menu);
  for (const signal of game.signals) {
    sound.signal(signal);
    if (signal.type === 'liftoff') fadeTitle();
  }
  game.signals.length = 0;
  sound.update(game, !menu);
  menu?.frame?.();
  if (game.end && !menu && game.sinceLoss > END_DELAY) openEnd();
});

if (test) Object.assign(globalThis, { escapeV: { get session() { return session; }, get menu() { return menu; } } });
