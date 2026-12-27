import { DT } from './world.js';
import { Game, predict } from './flight.js';
import { FlightView } from './view.js';
import { Interface } from './ui.js';
import { FlightAudio } from './audio.js';

const heldKeys = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'pro',
  ArrowDown: 'retro',
  Space: 'thrust',
  KeyW: 'warp',
  Minus: 'zoomout',
  Equal: 'zoomin',
  NumpadSubtract: 'zoomout',
  NumpadAdd: 'zoomin',
  KeyV: 'system',
};
const commands = { KeyS: 'stabilizer', Tab: 'next', KeyT: 'map', Enter: 'station', Escape: 'pause' };
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];

class FlightDeck {
  constructor() {
    this.input = {};
    this.held = new Map();
    this.fingers = new Map();
    this.game = new Game(newSeed(), this.readBest());
    this.audio = new FlightAudio(this.read('sound') !== 'off');
    this.view = new FlightView(document.getElementById('space'), document.getElementById('scope'), this.game);
    this.ui = new Interface(this);
    this.accumulator = 0;
    this.lastTime = null;
    this.lastHUD = 0;
    this.refreshForecast();
    this.bind();
    this.ui.update();
    this.view.draw(0, this.forecast);
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
    document.fonts.ready.then(() => {
      this.ui.update();
      this.view.draw(0, this.forecast);
    });
  }
  read(key) {
    try {
      return localStorage.getItem('escape-v.' + key);
    } catch {
      return null;
    }
  }
  store(key, v) {
    try {
      localStorage.setItem('escape-v.' + key, v);
    } catch {
      /* Flight also works with ephemeral storage. */
    }
  }
  readBest() {
    return Math.max(0, Number(this.read('best')) || 0);
  }
  saveBest() {
    this.game.best = Math.max(this.readBest(), this.game.best);
    this.store('best', String(this.game.best));
  }
  newRun() {
    if (!this.game.ended) return;
    this.saveBest();
    const best = this.game.best;
    this.releaseInputs();
    this.game = new Game(newSeed(), best);
    this.view.setGame(this.game);
    this.ui.reset();
    this.accumulator = 0;
    this.lastTime = null;
    this.refreshForecast();
    this.ui.update();
    this.view.draw(0, this.forecast);
  }
  refreshForecast() {
    this.forecast = predict(this.game);
    this.lastPrediction = this.game.tick;
  }
  process(action) {
    if (this.ui.mode || this.game.ended) return;
    this.audio.unlock();
    if (['map', 'pause', 'help', 'station'].includes(action)) {
      this.ui.show(action);
      return;
    }
    if (action === 'next') {
      this.game.nextMission();
      this.refreshForecast();
      this.ui.notice = null;
    }
    if (action === 'stabilizer') {
      this.game.ship.stabilizer = !this.game.ship.stabilizer;
      this.audio.effect('switch');
      this.refreshForecast();
    }
    if (action === 'auto') this.view.manual = null;
    this.ui.update();
  }
  hold(source, action) {
    if (this.held.get(source) === action) return;
    this.held.set(source, action);
    this.syncInputs();
  }
  unhold(source) {
    if (this.held.delete(source)) this.syncInputs();
  }
  syncInputs() {
    this.input = Object.fromEntries([...this.held.values()].map((key) => [key, true]));
    this.view.overview = !!this.input.system;
    document
      .querySelectorAll('[data-hold]')
      .forEach((el) => el.classList.toggle('held', !!this.input[el.dataset.hold]));
  }
  releaseInputs() {
    this.held.clear();
    this.fingers.clear();
    this.pinchDist = 0;
    this.syncInputs();
  }
  bind() {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (this.ui.mode) {
        if (!(e.repeat && commands[e.code])) this.ui.menuKey(e);
        return;
      }
      const hold = heldKeys[e.code],
        action = commands[e.code];
      if (!hold && !action) return;
      e.preventDefault();
      this.audio.unlock();
      if (hold) this.hold('key-' + e.code, hold);
      else if (!e.repeat) this.process(action);
    });
    window.addEventListener('keyup', (e) => {
      if (this.held.has('key-' + e.code)) {
        e.preventDefault();
        this.unhold('key-' + e.code);
      }
    });
    document
      .querySelectorAll('[data-action]')
      .forEach((el) => el.addEventListener('click', () => this.process(el.dataset.action)));
    document.querySelectorAll('[data-hold]').forEach((el) => {
      el.addEventListener('pointerdown', (e) => {
        if (this.ui.mode || e.button !== 0) return;
        e.preventDefault();
        this.audio.unlock();
        el.setPointerCapture(e.pointerId);
        if (el.dataset.hold === 'zoomin' || el.dataset.hold === 'zoomout')
          this.view.zoom(el.dataset.hold === 'zoomin' ? 1.12 : 1 / 1.12);
        this.hold('pointer-' + e.pointerId, el.dataset.hold);
      });
      const stop = (e) => this.unhold('pointer-' + e.pointerId);
      el.addEventListener('pointerup', stop);
      el.addEventListener('pointercancel', stop);
      el.addEventListener('lostpointercapture', stop);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    });
    const field = document.getElementById('field');
    field.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (!this.ui.mode)
          this.view.zoom(
            Math.exp(-Math.max(-240, Math.min(240, e.deltaY * (e.deltaMode === 1 ? 14 : 1))) * 0.002),
          );
      },
      { passive: false },
    );
    const screen = document.getElementById('space');
    screen.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || this.ui.mode) return;
      screen.setPointerCapture(e.pointerId);
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.pinchDist = this.fingerDistance();
    });
    screen.addEventListener('pointermove', (e) => {
      if (!this.fingers.has(e.pointerId)) return;
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const d = this.fingerDistance();
      if (this.pinchDist > 4 && d > 4) this.view.zoom(d / this.pinchDist);
      this.pinchDist = d;
    });
    const clearFinger = (e) => {
      this.fingers.delete(e.pointerId);
      this.pinchDist = this.fingerDistance();
    };
    screen.addEventListener('pointerup', clearFinger);
    screen.addEventListener('pointercancel', clearFinger);
    const suspend = () => {
      this.releaseInputs();
      this.accumulator = 0;
      this.lastTime = null;
      this.audio.update(0, 0);
      if (!this.ui.mode && !this.game.ship.landed && !this.game.ended) this.ui.show('pause');
    };
    window.addEventListener('blur', suspend);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) suspend();
      else this.lastTime = null;
    });
    let pendingResize = false;
    new ResizeObserver(() => {
      if (pendingResize) return;
      pendingResize = true;
      requestAnimationFrame(() => {
        pendingResize = false;
        this.view.resize();
        this.ui.drawPortrait();
        this.ui.update();
        if (this.ui.mode === 'map') this.ui.refreshMapSelection();
      });
    }).observe(field);
  }
  fingerDistance() {
    if (this.fingers.size !== 2) return 0;
    const [a, b] = this.fingers.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  loop(time) {
    const dt = this.lastTime === null ? 0 : Math.min(0.25, Math.max(0, (time - this.lastTime) / 1000));
    this.lastTime = time;
    if (!this.ui.mode && !document.hidden) {
      if (this.input.zoomin || this.input.zoomout)
        this.view.zoom(Math.exp((Number(!!this.input.zoomin) - Number(!!this.input.zoomout)) * dt * 1.75));
      this.accumulator += dt * (this.input.warp ? 3 : 1);
      const landedBefore = this.game.ship.landed,
        powerBefore = this.game.ship.power;
      while (this.accumulator + 1e-10 >= DT && !this.game.ended) {
        this.game.tickFlight(this.input);
        this.accumulator -= DT;
      }
      if (this.game.ended) {
        this.saveBest();
        this.ui.update();
        this.ui.show('end');
      } else if (
        this.game.ship.landed !== landedBefore ||
        powerBefore > 0 !== this.game.ship.power > 0 ||
        this.forecast.target !== this.game.target ||
        this.forecast.ref !== this.game.ref ||
        this.game.tick - this.lastPrediction >=
          (this.game.ship.power > 0 ? 5 : this.game.ship.landed ? 24 : 12)
      )
        this.refreshForecast();
      this.view.draw(dt, this.forecast);
    }
    if (time - this.lastHUD > 72 || this.game.signals.length) {
      this.ui.update();
      this.lastHUD = time;
      this.audio.update(this.ui.mode ? 0 : this.game.ship.power, this.ui.mode ? 0 : this.game.ship.rcs);
    }
    requestAnimationFrame(this.loop);
  }
}

export const flightDeck = new FlightDeck();
