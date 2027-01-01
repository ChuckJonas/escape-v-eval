// Escape-V entry point: wires the renderer, DOM UI, input and the game
// controller together, keeps the canvas matched to the viewport and runs the
// requestAnimationFrame loop with a real-time delta (the simulation advances
// in fixed 50 ms steps inside Game.stepFlight, so speed is independent of FPS).

import { Renderer } from './render.js';
import { createUI } from './ui.js';
import { createInput } from './input.js';
import { Game } from './game.js';

function isTouchDevice() {
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
    if (navigator.maxTouchPoints > 0 && window.matchMedia && window.matchMedia('(hover: none)').matches) return true;
    if ('ontouchstart' in window && Math.min(window.innerWidth, window.innerHeight) <= 900) return true;
  } catch { /* ignore */ }
  return window.innerWidth <= 700;
}

function boot() {
  const viewCanvas = document.getElementById('view');
  const mapCanvas = document.getElementById('mapCanvas');
  if (!viewCanvas || !mapCanvas || !document.getElementById('app')) {
    throw new Error('Escape-V: page skeleton is missing required elements.');
  }

  const isTouch = isTouchDevice();
  document.body.classList.toggle('touch', isTouch);
  document.documentElement.classList.toggle('touch', isTouch);

  const renderer = new Renderer(viewCanvas, mapCanvas);
  const ui = createUI();
  const game = new Game({ renderer, ui, isTouch });

  function onAction(action, ev) {
    try { game.sound.unlock(); } catch { /* ignore */ }
    game.onAction(action, ev);
  }
  const input = createInput({
    onAction,
    onZoom: (d) => game.onZoom(d),
    onPinch: (d) => game.onPinch(d),
    isTouch,
  });
  game.attachInput(input);
  input.bindAll(document);

  // One delegated listener handles every [data-act], map row and station
  // button, including markup re-rendered by the UI module.
  const app = document.getElementById('app');
  app.addEventListener('click', (e) => {
    game.onClick(e.target);
  });
  // Buttons should not keep keyboard focus after a click, otherwise a later
  // Space/Enter press can re-trigger them instead of flying the ship.
  app.addEventListener('click', (e) => {
    const b = e.target && e.target.closest ? e.target.closest('button') : null;
    if (b && b.blur) b.blur();
  });

  // Prevent iOS pinch/double-tap zoom outside the input manager.
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());

  let resizeQueued = false;
  function resize() {
    resizeQueued = false;
    const w = Math.max(1, Math.round(window.innerWidth || document.documentElement.clientWidth || 1));
    const h = Math.max(1, Math.round(window.innerHeight || document.documentElement.clientHeight || 1));
    // Cap DPR at 3: crisp on high-DPI phones without exploding the fill cost.
    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    renderer.resize(w, h, dpr);
    game.setViewport(w, h, dpr);
  }
  function queueResize() {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(resize);
  }
  window.addEventListener('resize', queueResize);
  window.addEventListener('orientationchange', () => setTimeout(queueResize, 60));
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', queueResize);
  }
  resize();

  let last = null;
  function frame(ts) {
    if (last === null) last = ts;
    let dt = (ts - last) / 1000;
    last = ts;
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    // A long pause (background tab, debugger) never teleports the ship.
    if (dt > 0.1) dt = 0.1;
    try {
      game.update(dt);
      game.render();
    } catch (err) {
      // Surface a single readable error instead of silently stopping the loop.
      if (!frame.failed) {
        frame.failed = true;
        console.error('Escape-V frame error:', err);
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      input.clearAll();
      if (game.sound && game.sound.ctx && game.sound.ctx.state === 'running') {
        try { game.sound.ctx.suspend(); } catch { /* ignore */ }
      }
    } else {
      last = null;
      if (game.sound && game.sound.ctx && game.sound.ctx.state === 'suspended' && game.sound.enabled) {
        game.sound.ctx.resume().catch(() => {});
      }
    }
  });

  // Small diagnostics/test surface (used by browser smoke tests and handy in
  // the console). It exposes live objects only; no hidden cheats.
  window.__escapev = {
    game, renderer, ui, input, isTouch,
    resize,
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
