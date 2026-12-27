// Entry point: owns the current run and the screen being shown, and drives the
// frame loop. The game logic runs only while flying (and gently behind the
// title), so every menu pauses it.

import { Game } from './game/game.js';
import { impactReport } from './game/readouts.js';
import { loadSave, writeSave } from './core/storage.js';
import { Renderer } from './view/renderer.js';
import { Input } from './ui/input.js';
import { Hud } from './ui/hud.js';
import { Dialogue } from './ui/dialogue.js';
import { Screens, titleScreen, pauseScreen, runOverScreen } from './ui/screens.js';
import { MapScreen } from './ui/map.js';
import { StationScreen } from './ui/station.js';
import { bindEvents } from './ui/events.js';
import { Audio } from './audio/audio.js';

const IDLE = Object.freeze({ turn: 0, prograde: false, retrograde: false, throttle: false, warp: false });

class App {
  constructor() {
    const $ = (id) => document.getElementById(id);
    this.save = loadSave();
    this.params = new URLSearchParams(location.search);
    this.canvas = $('view');
    this.hudRoot = $('hud');
    this.renderer = new Renderer(this.canvas);
    this.input = new Input(this.canvas, (action) => this.act(action));
    this.hud = new Hud(this.hudRoot);
    this.dialogue = new Dialogue($('dialogue'));
    this.dialogue.enabled = this.save.settings.dialogue;
    this.screens = new Screens($('screens'));
    this.audio = new Audio(this.save.settings);
    this.input.bindButtons(this.hudRoot);
    this.touch = false;
    this.layoutTimer = 0;
    this.stationTab = 'services';

    this.setTouch(matchMedia('(pointer: coarse)').matches || this.params.has('touch'));
    window.addEventListener('touchstart', () => this.setTouch(true), { once: true, passive: true });
    window.addEventListener('pointerdown', () => this.audio.unlock());
    window.addEventListener('keydown', () => this.audio.unlock());
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'play') this.openPause();
    });

    this.newGame();
    this.showTitle();
    this.resize();
    this.watchPixelRatio();
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  setTouch(touch) {
    this.touch = touch;
    document.body.classList.toggle('touch', touch);
    if (this.renderer.layout) this.resize();
  }

  /** A move to another screen can change the pixel density and nothing else. */
  watchPixelRatio() {
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const changed = () => {
      this.resize();
      this.watchPixelRatio();
    };
    query.addEventListener('change', changed, { once: true });
  }

  // ----------------------------------------------------------------- runs

  newGame() {
    const fixed = Number(this.params.get('seed'));
    const seed = fixed || Math.floor(Math.random() * 2 ** 31);
    this.game = new Game({ seed, save: this.save, persist: writeSave });
    this.renderer.reset();
    this.hud.reset();
    this.dialogue.clear();
    this.input.releaseAll();
    bindEvents(this, this.game);
  }

  showTitle() {
    this.state = 'title';
    this.hudRoot.hidden = true;
    this.screens.open(
      'title',
      titleScreen({
        best: this.save.best,
        sound: this.save.settings.sound,
        onSound: () => (this.toggle('sound'), this.save.settings.sound),
        onStart: () => this.startFlying(),
      }),
    );
  }

  startFlying() {
    this.audio.unlock();
    this.screens.close();
    this.state = 'play';
    this.hudRoot.hidden = false;
    this.game.playTime = 0;
    const main = this.game.missions.main;
    if (main.intro) this.dialogue.say(main.intro);
    this.resize();
  }

  showRunOver(summary) {
    this.state = 'over';
    this.input.releaseAll();
    this.hudRoot.hidden = true;
    this.screens.open(
      'over',
      runOverScreen(summary, () => {
        this.newGame();
        this.startFlying();
      }),
    );
  }

  // ---------------------------------------------------------------- menus

  openScreen(name, element) {
    this.state = name;
    this.input.releaseAll();
    this.screens.open(name, element);
  }

  resume() {
    this.screens.close();
    this.input.releaseAll();
    this.state = 'play';
  }

  openPause() {
    this.openScreen(
      'pause',
      pauseScreen({
        settings: this.save.settings,
        canAbandon: this.game.status === 'playing',
        onResume: () => this.resume(),
        onToggle: (key) => this.toggle(key),
        onAbandon: () => {
          this.resume();
          this.game.destroy('Run abandoned');
        },
      }),
    );
  }

  openMap({ focus = null, back = null } = {}) {
    const map = new MapScreen({
      game: this.game,
      focus,
      closeLabel: back ? 'Back' : 'Close',
      onClose: () => (back ? back() : this.resume()),
      onTarget: (target) => {
        this.game.chooseTarget(target);
        this.audio.play('blip');
        this.resume();
      },
      onDrop: (id) => this.game.missions.abandon(id),
    });
    this.openScreen('map', map.element);
    map.mount();
  }

  openStation(tab = this.stationTab) {
    if (!this.game.currentStation()) return;
    const station = new StationScreen({
      game: this.game,
      tab,
      onClose: () => {
        this.stationTab = station.tab;
        this.resume();
      },
      onShowOnMap: (focus) => this.openMap({ focus, back: () => this.openStation('jobs') }),
    });
    this.openScreen('station', station.element);
  }

  toggle(key) {
    const settings = this.save.settings;
    settings[key] = !settings[key];
    writeSave(this.save);
    this.audio.unlock();
    this.audio.apply();
    this.dialogue.enabled = settings.dialogue;
    if (!settings.dialogue) this.dialogue.clear();
  }

  // -------------------------------------------------------------- actions

  act(action) {
    const { game, state } = this;
    if (state === 'title' || state === 'over') return;
    if (action === 'pause') {
      if (state === 'play') this.openPause();
      else this.resume();
      return;
    }
    if (action === 'map') {
      if (state === 'map') this.resume();
      else if (state === 'play') this.openMap();
      return;
    }
    if (state === 'station' && action === 'station') {
      this.resume();
      return;
    }
    if (state !== 'play' || game.status !== 'playing') return;
    switch (action) {
      case 'station':
        if (game.currentStation()) this.openStation();
        else this.hud.toast('Land at a station to open it');
        break;
      case 'stab':
        game.ship.stabilizer = !game.ship.stabilizer;
        this.audio.play('blip', game.ship.stabilizer ? 1.2 : 0.8);
        this.hud.toast(`Stabilizer ${game.ship.stabilizer ? 'on' : 'off'}`);
        break;
      case 'next':
        game.nextTarget();
        this.audio.play('blip');
        break;
      case 'orbit':
      case 'land':
      case 'approach':
        game.toggleAid(action);
        break;
      case 'skip':
        this.dialogue.clear();
        break;
      case 'autozoom':
        this.renderer.camera.auto();
        break;
      default:
        break;
    }
  }

  // --------------------------------------------------------------- layout

  resize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const compact = width < 700 || height < 520;
    document.body.classList.toggle('compact', compact);
    document.body.classList.toggle('landscape', width > height);
    this.compact = compact;
    const insets = this.hudRoot.hidden ? { top: 20, bottom: 20, left: 20, right: 20 } : this.hud.insets(width, height, compact);
    this.renderer.resize({ width, height, compact, insets, inset: this.insetBox(width, height, compact, insets) });
  }

  /** Where the close view goes: top right, or under the flight data on an upright phone. */
  insetBox(width, height, compact, insets) {
    const r = compact ? 44 : 64;
    if (compact && height > width) return { r, x: r + 8, y: (insets.flight ?? insets.top + 140) + r + 8 };
    const box = { r, x: width - r - (compact ? 10 : 24), y: compact ? insets.top + r + 8 : 96 + r };
    // Keep clear of the buttons: below them, or beside them in a small window.
    const { corner } = insets;
    if (corner && !compact) box.y = Math.max(box.y, corner.bottom + r + 12);
    else if (corner && box.y + r + 16 > corner.top && box.y - r < corner.bottom) box.x = corner.left - r - 12;
    return box;
  }

  /** Panels change height with their text; keep the view's clear area current. */
  refreshInsets() {
    const { camera, layout } = this.renderer;
    if (!layout || this.hudRoot.hidden) return;
    const insets = this.hud.insets(layout.width, layout.height, this.compact);
    layout.insets = insets;
    layout.inset = this.insetBox(layout.width, layout.height, this.compact, insets);
    camera.cover(insets, layout.inset);
  }

  // ----------------------------------------------------------------- loop

  frame(now) {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const { game, renderer, input } = this;
    const playing = this.state === 'play';
    const controls = playing ? input.controls() : IDLE;
    if (playing || this.state === 'title') game.update(dt, controls);

    const zoom = input.zoom(dt);
    if (playing && zoom !== 1) renderer.camera.zoomBy(zoom, game);
    renderer.render(dt, game, {
      showSystem: playing && input.isHeld('view'),
      showKeys: !this.touch,
      guidance: this.state !== 'title' && this.state !== 'over',
    });

    // Menus pause the game, but what they change shows at once.
    if (this.state !== 'title' && this.state !== 'over') {
      this.hud.update(dt, game, renderer.camera, { touch: this.touch, warpHeld: controls.warp });
    }
    if (playing) {
      this.dialogue.update(dt);
      this.layoutTimer -= dt;
      if (this.layoutTimer <= 0) {
        this.layoutTimer = 0.5;
        this.refreshInsets();
      }
    }
    this.audio.update({
      power: game.ship.power,
      rcs: game.ship.rcs,
      alarm: playing && this.alarm(),
      charge: playing ? game.jumpCharge : 0,
      active: playing,
    });
    requestAnimationFrame((t) => this.frame(t));
  }

  /** Beeps only for an unsafe impact that is nearly here. */
  alarm() {
    const impact = impactReport(this.game);
    return !!impact?.imminent && impact.time < 5;
  }
}

window.app = new App();
