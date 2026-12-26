/* Escape-V — boot: builds the app, sizes the canvas for the device pixel
 * ratio, and runs the frame loop. Game speed is independent of frame rate:
 * the game consumes real elapsed time in fixed physics steps. */
(function (EV) {
  'use strict';
  const SETTINGS_KEY = 'escapev.settings';

  function loadSettings() {
    const def = { sound: true, music: true, dialogue: true };
    try { return Object.assign(def, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (e) { return def; }
  }

  const canvas = document.getElementById('world');
  const app = {
    settings: loadSettings(),
    renderer: new EV.Render.Renderer(canvas),
    input: new EV.Input(canvas),
    audio: new EV.Audio(),
    hud: new EV.HUD(),
    inset: new EV.Inset(document.getElementById('inset'), document.getElementById('insetWrap')),
  };
  app.ui = new EV.UI(app);
  app.game = new EV.Game(app);
  app.audio.enabled = app.settings.sound;
  app.audio.musicOn = app.settings.music;
  app.toggleSetting = (k) => {
    app.settings[k] = !app.settings[k];
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(app.settings));
    if (k === 'sound') app.audio.setEnabled(app.settings.sound);
    if (k === 'music') app.audio.setMusic(app.settings.music);
    if (k === 'dialogue' && !app.settings.dialogue) app.hud.clearMessages();
    if (app.game.state !== 'title') app.game.msg(`${{ sound: 'Sound', music: 'Music', dialogue: 'Story dialogue' }[k]} ${app.settings[k] ? 'on' : 'off'}`, 'info');
  };
  app.input.bindTouch(document.getElementById('touch'));
  if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) { app.input.usingTouch = true; document.body.classList.add('touch'); }
  // first gesture unlocks audio
  const unlock = () => { app.audio.start(); };
  window.addEventListener('pointerdown', unlock, { once: false, passive: true });
  window.addEventListener('keydown', unlock, { once: false });

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    app.renderer.resize(w, h, dpr);
    app.hud.layout(w, h);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 200));
  resize();

  // pause when the tab is hidden
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && app.game.state === 'flight' && !app.ui.isBlocking()) app.ui.openPause();
  });

  app.ui.openTitle();
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(EV.CFG.MAX_FRAME_DT, Math.max(0, (now - last) / 1000));
    last = now;
    try {
      if (app.game.state === 'title') app.game.titleFrame(dt);
      else app.game.frame(dt);
    } catch (err) {
      console.error(err);
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  EV.app = app;
})(window.EV = window.EV || {});
