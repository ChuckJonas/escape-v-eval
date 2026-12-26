/**
 * Entry point. Builds the game, the view, the HUD, the menus and the sound, then runs the frame
 * loop. Each frame: read the input, advance the simulation by the real frame time (at fixed
 * physics steps, so speed does not depend on the frame rate), update the camera, draw, and
 * update the HUD and sound.
 */

import { Game } from './game/game.js';
import { Input, syncControls } from './ui/input.js';
import { Camera } from './ui/camera.js';
import { Renderer } from './ui/render.js';
import { HUD } from './ui/hud.js';
import { Screens } from './ui/screens.js';
import { Sound } from './audio/sound.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const seedParam = Number(params.get('seed'));

const game = new Game(Number.isFinite(seedParam) && params.has('seed') ? seedParam : undefined);
const sound = new Sound();
const cam = new Camera();
const renderer = new Renderer($('view'));
const hud = new HUD({
  flight: $('flight'),
  objective: $('objective'),
  messages: $('messages'),
  status: $('status'),
});
const screens = new Screens(
  game,
  {
    title: $('title'),
    pause: $('pause'),
    help: $('help'),
    station: $('station'),
    map: $('map'),
    over: $('over'),
  },
  {
    newRun,
    toggleSound: () => sound.toggle(),
    soundOn: () => sound.enabled,
  },
);

const input = new Input(onAction);
for (const el of document.querySelectorAll('[data-hold], [data-action]')) input.bindButton(el);
input.bindView($('view'));
// Tapping the dialogue line skips it, as Q does on a keyboard.
$('messages').addEventListener('pointerdown', (e) => {
  if (e.target.closest('.line')) onAction('skip');
});

/** Browsers only allow sound after a gesture, so the first press or touch unlocks it. */
const unlock = () => sound.unlock();
window.addEventListener('pointerdown', unlock);
window.addEventListener('keydown', unlock);

function newRun() {
  sound.unlock();
  game.startRun();
  screens.close();
}

/** One-shot actions from keys and buttons. */
function onAction(action) {
  const open = screens.open;
  switch (action) {
    case 'cycle':
      if (game.run && !open) game.cycleTarget();
      break;
    case 'map':
      if (open === 'map') screens.close();
      else if (game.run && !open) screens.show('map');
      break;
    case 'station':
      if (open === 'station') screens.close();
      else if (!open && game.stationState()) screens.show('station');
      break;
    case 'pause':
      if (open === 'pause') screens.close();
      else if (open === 'help') screens.show(screens.returnTo || 'pause');
      else if (open === 'station' || open === 'map') screens.close();
      else if (!open && game.run && !game.over) screens.show('pause');
      break;
    case 'skip':
      game.story.skip();
      break;
    default:
      break;
  }
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  renderer.resize(window.innerWidth, window.innerHeight, dpr);
  cam.resize(window.innerWidth, window.innerHeight);
  // Keep off-screen arrows clear of the bars along the bottom edge (touch bar included).
  cam.bottomInset = $('status').offsetHeight + $('touch').offsetHeight + 12;
  cam.topInset = 0;
}

/** Sound cues: the game's events, a new line of dialogue, and an impact warning appearing. */
let lastLine = null;
let lastWarn = false;
function playCues() {
  for (const name of game.sfx) sound.play(name);
  game.sfx.length = 0;
  const line = game.story.current;
  if (line !== lastLine) {
    lastLine = line;
    if (line) sound.play('message');
  }
  const impact = game.guide.impact;
  const warn = !!impact && !game.ship?.landed && impact.eta < 30 && impact.outcome !== 'safe';
  if (warn && !lastWarn) sound.play('warn');
  lastWarn = warn;
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
  last = now;
  syncControls(game, input);
  if (game.run) {
    game.advance(dt, input.has('warp'));
    if (!game.paused) game.story.update(dt);
  }
  cam.update(dt, game, input);
  renderer.draw(game, cam, now / 1000);
  if (game.run) {
    hud.update(game, input, cam);
    playCues();
  }
  sound.update(game);
  if (game.over && screens.open !== 'over') screens.show('over');
  screens.tick(now);
  requestAnimationFrame(frame);
}

// Leaving the tab pauses the run, so nothing happens while the player is away.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.run && !game.over && !screens.open) screens.show('pause');
});

window.addEventListener('resize', resize);
resize();
screens.show('title');
if (params.has('debug')) window.escapeV = { game, input, cam };
requestAnimationFrame((t) => {
  last = t;
  requestAnimationFrame(frame);
});
