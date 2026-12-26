// Entry point: owns the loop and connects simulation, views and interface.
import { TICK } from './config.js';
import { TAU, clamp } from './util.js';
import { Game } from './game/game.js';
import { Navigator } from './guide/navigator.js';
import { Camera } from './view/camera.js';
import { drawSky, drawWorld, circle } from './view/world.js';
import { drawGuidance } from './view/guidance.js';
import { drawInset } from './view/inset.js';
import { drawShip } from './view/shipart.js';
import { Input } from './ui/input.js';
import { Hud } from './ui/hud.js';
import { Menus } from './ui/menus.js';
import { Audio } from './audio.js';

const canvas = document.getElementById('view');
const ctx = canvas.getContext('2d', { alpha: false });
const hudRoot = document.getElementById('hud');

let game = new Game();
let camera = new Camera();
let navigator_ = new Navigator();
let cue = null;
let width = 0, height = 0;
let debris = null;
let insetLeft = false;
let time = 0;
const hud = new Hud();
const audio = new Audio();
const isTouch = () => document.body.classList.contains('touch');

if (window.matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
window.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') { document.body.classList.add('touch'); layout(); }
  audio.unlock();
}, { capture: true });
window.addEventListener('keydown', () => audio.unlock(), { capture: true });

const menus = new Menus({
  game: () => game,
  touch: isTouch,
  newRun,
  resume: () => { input.release(); hudRoot.hidden = false; layout(); },
});

const input = new Input(canvas, {
  inMenu: () => menus.open !== null,
  onZoom: (factor) => { if (!menus.open) camera.zoomBy(factor, game.sys); },
  onAction(action, event) {
    if (action === 'menukey') return menus.key(event);
    if (menus.open || game.over) return;
    if (action === 'pause') { menus.confirmAbandon = false; open('pause'); }
    else if (action === 'map') open('map');
    else if (action === 'station') {
      if (game.station) { hud.skip(); menus.tab = 'services'; open('station'); } else hud.skip();
    } else if (action === 'stab') game.stab = !game.stab;
    else if (action === 'next') game.cycleMission();
    else if (action === 'autoland') game.toggleAuto('land');
    else if (action === 'orbit') game.toggleAuto('orbit');
    else if (action === 'skip') hud.skip();
  },
});

function open(name) {
  input.release();
  menus.show(name);
}

function newRun() {
  game = new Game();
  camera = new Camera();
  navigator_ = new Navigator();
  debris = null;
  cue = null;
  hud.reset();
  menus.close();
}

/** Resize the canvas to device pixels and find the part of the screen the HUD leaves clear. */
function layout() {
  const dpr = window.devicePixelRatio || 1;
  width = window.innerWidth; height = window.innerHeight;
  const bw = Math.round(width * dpr), bh = Math.round(height * dpr);
  if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const box = (id) => document.getElementById(id).getBoundingClientRect();
  let top = 100, bottom = height - 90;
  if (!hudRoot.hidden) {
    top = Math.max(box('objective').bottom, width < 700 ? box('flight').bottom : 0) + 8;
    // Keep the framing above the strip where messages appear.
    bottom = box('status').top - (width < 700 ? 70 : height < 500 ? 30 : 40);
  }
  const side = isTouch() && height < 500 ? 170 : 12;
  camera.area = { x: side, y: top, w: width - side * 2, h: Math.max(120, bottom - top) };
}
window.addEventListener('resize', layout);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !menus.open && !game.over) open('pause');
});

/** Wreckage after the ship is lost. */
function explosion(dt) {
  if (!debris) {
    debris = Array.from({ length: 70 }, () => {
      const a = Math.random() * TAU, v = 8 + Math.random() * 60;
      return { x: 0, y: 0, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.6 + Math.random() * 1.6 };
    });
  }
  const x = camera.sx(game.ship.x), y = camera.sy(game.ship.y);
  for (const p of debris) {
    p.x += p.vx * dt * 1.6; p.y += p.vy * dt * 1.6; p.life -= dt;
    if (p.life > 0) circle(ctx, x + p.x, y + p.y, p.life * 2.2, p.life > 1 ? '#ffd27a' : '#ff6a3d');
  }
}

function render(dt) {
  drawSky(ctx, camera, width, height);
  drawWorld(ctx, camera, game, time, width, height);
  const ship = game.ship;
  if (!game.over) {
    drawGuidance(ctx, camera, game, cue, dt, width, height);
    // Never smaller than a readable marker.
    const unit = Math.max(camera.scale, 1.5);
    drawShip(ctx, camera.sx(ship.x), camera.sy(ship.y), ship.angle, unit, ship, game.levels, time);
    if (camera.scale < 2.6 && camera.system < 0.5) {
      const phone = width < 700;
      const r = phone ? 46 : clamp(height * 0.085, 56, 110);
      const a = camera.area;
      const y = phone || height < 600 ? a.y + r + 4 : a.y + a.h - r - 6;
      let x = a.x + a.w - r - 4;
      // Never on top of the ship it is showing: change sides if the ship is there.
      const clear = r + 90;
      insetLeft = Math.hypot(camera.sx(ship.x) - x, camera.sy(ship.y) - y) < clear
        || (insetLeft && Math.hypot(camera.sx(ship.x) - x, camera.sy(ship.y) - y) < clear + 30);
      if (insetLeft) x = a.x + r + 4;
      drawInset(ctx, game, x, y, r, time);
    }
  } else explosion(dt);
}

let last = performance.now(), sinceLayout = 0;
function frame(now) {
  const dt = clamp((now - last) / 1000, 0, 0.1);
  last = now;
  const paused = menus.open !== null;
  if (!paused) {
    time += dt;
    // Equal slices no longer than a tick: smooth and identical in speed at any frame rate.
    const steps = Math.max(1, Math.ceil(dt / TICK - 1e-6));
    const control = input.snapshot();
    for (let i = 0; i < steps && dt > 0; i++) game.tick(dt / steps, control);
    if (input.held('out')) camera.zoomBy(Math.exp(-1.6 * dt), game.sys);
    if (input.held('in')) camera.zoomBy(Math.exp(1.6 * dt), game.sys);
    cue = navigator_.update(game, 2.5);
    camera.update(dt, game, input.held('system'));
    hud.update(game, camera, cue, dt, isTouch());
    if (game.over && game.deadFor > 2) open('end');
    sinceLayout += dt;
    if (sinceLayout > 0.5) { sinceLayout = 0; layout(); }
  }
  render(paused ? 0 : dt);
  audio.update(game, !paused && !game.over);
  requestAnimationFrame(frame);
}

hudRoot.hidden = false;
layout();
camera.update(0.016, game, false);
menus.show('title');
requestAnimationFrame(frame);

// A handle for automated tests and the curious.
window.escapeV = {
  get game() { return game; }, get camera() { return camera; }, get cue() { return cue; },
  menus, newRun,
};
