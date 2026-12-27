/**
 * Escape-V: entry point.
 *
 * Wires the parts together: one `Run` (the game), the `Renderer` (canvas),
 * the `Hud` and the menu `Screens` (DOM), `Input` and `Sound`; and drives
 * them from the frame loop.
 */

import { Sound, type SoundName } from './audio/sound';
import { clamp } from './core/math';
import { TOW_DELAY } from './game/balance';
import { Run, type Signal } from './game/run';
import { loadSave, recordScore, storeSave, type SaveData } from './game/save';
import { SCHOOL_STAGES } from './game/story';
import { Renderer, type Scene } from './render/renderer';
import { C } from './render/style';
import { neutralControls, type Controls } from './sim/ship';
import { byId } from './ui/dom';
import { Hud } from './ui/hud';
import { Input, type TapAction } from './ui/input';
import { Screens, type Host, type Screen, type ScreenId } from './ui/screens';
import { StationScreen } from './ui/station';
import { MapScreen } from './ui/targets';
import { EndScreen, PauseScreen, TitleScreen } from './ui/title';

/** Longest step the game takes in one frame: below 10 fps it slows down rather than skipping. */
const MAX_FRAME = 0.1;
/** Seconds between the loss of the ship and the run-end screen. */
const END_DELAY = 2.6;

const SIGNAL_SOUNDS: Partial<Record<Signal, SoundName>> = {
  liftoff: 'liftoff',
  landed: 'land',
  rough: 'rough',
  destroyed: 'boom',
  hit: 'hit',
  mission: 'mission',
  fail: 'fail',
  jump: 'jump',
  arrive: 'arrive',
  ref: 'ref',
  buy: 'buy',
  sell: 'sell',
  refuel: 'refuel',
  accept: 'accept',
  target: 'target',
  tow: 'tow',
  boost: 'boost',
  auto: 'auto',
  denied: 'deny',
};

class Game implements Host {
  readonly save: SaveData = loadSave();
  run: Run;
  touch = false;

  private readonly renderer: Renderer;
  private readonly hud: Hud;
  private readonly input: Input;
  private readonly sound = new Sound();
  private readonly screens: Screens;
  private readonly controls: Controls = neutralControls();
  /** False while the title screen is up: the world turns but the run has not begun. */
  private started = false;
  private lastFrame = 0;
  /** Real seconds since start, for animation. */
  private clock = 0;
  private endIn = -1;
  private newBest = false;

  constructor() {
    const canvas = byId<HTMLCanvasElement>('view');
    this.renderer = new Renderer(canvas);
    this.hud = new Hud(this.renderer);
    this.input = new Input(canvas, byId('touch'));
    this.screens = new Screens(byId('overlay'), this, (id) => this.makeScreen(id));

    this.renderer.view.resize();
    this.hud.layout();
    this.touch = this.hud.touch;
    this.run = this.createRun(!this.save.trained);

    this.input.onTap = (action) => this.tap(action);
    this.input.onGesture = () => this.sound.unlock();
    this.hud.onAction = (action) => {
      (document.activeElement as HTMLElement | null)?.blur?.();
      this.tap(action);
    };
    window.addEventListener('pointerdown', () => this.sound.unlock());
    this.sound.setEnabled(this.save.sound, this.save.music);

    this.openScreen('title');
    requestAnimationFrame((t) => {
      this.lastFrame = t;
      this.frame(t);
    });
  }

  // -------------------------------------------------------------------------
  // Runs

  private createRun(school: boolean): Run {
    const fixed = new URLSearchParams(window.location.search).get('seed');
    const seed = fixed !== null && fixed !== '' ? Number(fixed) >>> 0 : (Math.random() * 0x7fffffff) >>> 0;
    const run = new Run(seed, this.touch, school);
    run.messages.dialogue = this.save.dialogue;
    run.messages.hints = this.save.hints;
    if (!this.save.dialogue) run.messages.skipAll();
    return run;
  }

  /** Start flying: from the title screen the first time, with a fresh run afterwards. */
  newRun(school = !this.save.trained): void {
    // The run shown behind the title screen is the one that starts, unless it is the wrong kind.
    if (this.started || this.run.school !== school) {
      this.run = this.createRun(school);
      this.renderer.effects.clear();
    }
    this.started = true;
    this.endIn = -1;
    this.newBest = false;
    this.controls.stabilizer = true;
    this.save.runs++;
    storeSave(this.save);
    this.sound.unlock();
    this.sound.play('accept');
    this.closeScreen();
    this.hud.show(true);
    this.hud.layout();
  }

  // -------------------------------------------------------------------------
  // Screens

  private makeScreen(id: ScreenId): Screen {
    switch (id) {
      case 'title':
        return new TitleScreen();
      case 'pause':
        return new PauseScreen();
      case 'station':
        return new StationScreen();
      case 'map':
        return new MapScreen();
      case 'end':
        return new EndScreen(this.newBest);
    }
  }

  private openScreen(id: ScreenId): void {
    this.input.releaseAll();
    this.input.menuKeys = (key, ev) => this.screens.key(key, ev);
    this.screens.open(id);
  }

  private closeScreen(): void {
    this.screens.close();
    this.input.menuKeys = null;
    this.input.releaseAll();
  }

  /** Host: close the open screen and go back to the flight. */
  resume(): void {
    this.closeScreen();
  }

  /** Host: a setting was changed in the pause menu. */
  settingsChanged(): void {
    storeSave(this.save);
    this.sound.setEnabled(this.save.sound, this.save.music);
    const msgs = this.run.messages;
    msgs.dialogue = this.save.dialogue;
    msgs.hints = this.save.hints;
    if (!this.save.dialogue && msgs.current?.kind === 'talk') msgs.skip();
    if (!this.save.hints && msgs.current?.kind === 'hint') msgs.skip();
  }

  // -------------------------------------------------------------------------
  // Input

  /** A one-shot control was used (key, touch button or HUD button). */
  private tap(action: TapAction): void {
    const run = this.run;
    if (!this.started || this.screens.current !== null) return;
    if (run.ended) return;
    switch (action) {
      case 'pause':
        this.sound.play('click');
        this.openScreen('pause');
        break;
      case 'map':
        this.sound.play('click');
        this.openScreen('map');
        break;
      case 'port':
        if (run.port()) {
          this.sound.play('click');
          this.openScreen('station');
        } else if (run.ship.landed >= 0) {
          run.messages.info('There is no port here.');
        } else {
          run.messages.info('Land at a port to open it.');
        }
        break;
      case 'stabilizer':
        this.controls.stabilizer = !this.controls.stabilizer;
        this.sound.play('click');
        run.messages.info(this.controls.stabilizer ? 'Stabilizer on.' : 'Stabilizer off: the ship keeps turning until you stop it.');
        break;
      case 'nextTarget':
        run.nextMissionTarget();
        break;
      case 'skip':
        run.messages.skip();
        break;
      case 'tow':
        run.callTow();
        break;
      case 'autoland':
        run.toggleAutopilot('land');
        break;
      case 'orbit':
        run.toggleAutopilot('orbit');
        break;
      case 'booster':
        if (run.boosters > 0 || run.boostLeft > 0) run.fireBooster();
        else run.messages.info('No launch booster aboard. Ports sell them.');
        break;
      case 'autoZoom':
        this.renderer.camera.setAuto();
        run.messages.info('Automatic zoom.');
        break;
    }
  }

  private readControls(): void {
    const input = this.input;
    const c = this.controls;
    c.turn = (input.held('left') ? 1 : 0) - (input.held('right') ? 1 : 0);
    c.prograde = input.held('prograde');
    c.retrograde = input.held('retrograde');
    c.engine = input.held('engine');
    c.warp = input.held('warp');
  }

  // -------------------------------------------------------------------------
  // The frame

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const dt = clamp((now - this.lastFrame) / 1000, 0, MAX_FRAME);
    this.lastFrame = now;
    this.clock += dt;
    if (this.renderer.view.resize()) {
      this.hud.layout();
      this.touch = this.hud.touch;
    }

    const run = this.run;
    const menu = this.screens.current !== null;
    const flying = this.started && !menu;
    const timeBefore = run.clock;

    if (!this.started) {
      // Behind the title screen the home system turns, but the run has not begun.
      run.world.step(dt, this.controls, null, 1);
      run.world.events.length = 0;
      run.guidance.update(run.world, run.target, dt);
    } else if (flying) {
      this.readControls();
      run.update(dt, this.controls);
    }
    this.handleSignals();
    this.renderer.effects.update(run.clock - timeBefore);

    const systemView = !this.started || (flying && this.input.held('system'));
    const scene: Scene = {
      world: run.world,
      guidance: run.guidance,
      target: run.target,
      targetName: run.targetName,
      routeNames: run.routeNames(),
      sites: run.sites(),
      fold: run.fold ? run.fold.t : -1,
      hurt: run.hurt,
      wreckAge: run.wreckAge,
      zoomDir: flying ? (this.input.held('zoomIn') ? 1 : 0) - (this.input.held('zoomOut') ? 1 : 0) : 0,
      zoomFactor: flying ? this.input.takeZoom() : (this.input.takeZoom(), 1),
      systemView,
      clock: this.clock,
      attract: !this.started,
      boost: run.boostLeft > 0,
      tow: run.tow.phase === 'none' ? -1 : run.tow.phase === 'inbound' ? 1 - clamp(run.tow.timer / TOW_DELAY, 0, 1) : 1,
      towPumping: run.tow.phase === 'pumping',
    };
    // While a menu is open the picture stands still.
    this.renderer.draw(scene, this.started && menu ? 0 : dt);

    if (this.started) {
      this.hud.update(run, { auto: this.renderer.camera.auto, system: systemView, stabilizer: this.controls.stabilizer }, dt);
    }

    const tele = run.world.tele;
    const ship = run.ship;
    this.sound.frame(
      flying && !run.ended && !run.fold
        ? {
            power: ship.power,
            rcs: ship.rcs,
            wind: ship.landed < 0 ? clamp(tele.rho * tele.speed * 0.012, 0, 1) : 0,
            alarm: run.alert ? (run.alert.level === 'danger' ? 2 : 1) : 0,
          }
        : null,
      dt,
    );

    // The run is over: let the wreck be seen, then show the result.
    if (run.ended && this.endIn > 0 && !menu) {
      this.endIn -= dt;
      if (this.endIn <= 0) {
        // The result stands alone over the wreck: the instruments have nothing left to say.
        this.hud.show(false);
        this.openScreen('end');
      }
    }
  }

  /** Sounds and particles for what the run reports. */
  private handleSignals(): void {
    const run = this.run;
    if (this.started && !this.save.trained && run.stage >= SCHOOL_STAGES) {
      // Flight school passed: the next runs begin after it.
      this.save.trained = true;
      storeSave(this.save);
    }
    if (run.signals.length === 0) return;
    // The best score is kept as it grows, not only when the run ends: closing the page must not lose it.
    if (this.started && run.signals.includes('mission') && recordScore(this.save, run.score)) {
      this.newBest = true;
      storeSave(this.save);
    }
    const { ship, world } = run;
    const fx = this.renderer.effects;
    for (const signal of run.signals.splice(0)) {
      const sound = SIGNAL_SOUNDS[signal];
      if (sound) this.sound.play(sound);
      const ground = ship.landed >= 0 ? ship.landed : world.tele.nearest;
      const gvx = world.eph.vx[ground]!;
      const gvy = world.eph.vy[ground]!;
      switch (signal) {
        case 'liftoff':
        case 'landed':
          fx.burst({ x: ship.x, y: ship.y, vx: gvx, vy: gvy, count: 26, speed: 9, life: 0.9, color: C.debris, angle: ship.angle + Math.PI / 2, spread: 0.35 });
          fx.burst({ x: ship.x, y: ship.y, vx: gvx, vy: gvy, count: 26, speed: 9, life: 0.9, color: C.debris, angle: ship.angle - Math.PI / 2, spread: 0.35 });
          break;
        case 'rough':
          fx.burst({ x: ship.x, y: ship.y, vx: gvx, vy: gvy, count: 60, speed: 16, life: 1.1, color: C.risky, streak: true });
          break;
        case 'hit':
          fx.burst({ x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy, count: 16, speed: 22, life: 0.5, color: C.debris, streak: true });
          break;
        case 'destroyed': {
          // The wreck keeps the motion of the ground if it hit something, else its own.
          const onGround = world.tele.altitude < 6;
          const vx = onGround ? gvx : ship.vx;
          const vy = onGround ? gvy : ship.vy;
          fx.burst({ x: ship.x, y: ship.y, vx, vy, count: 110, speed: 34, life: 1.9, color: C.flame, streak: true, size: 2 });
          fx.burst({ x: ship.x, y: ship.y, vx, vy, count: 70, speed: 15, life: 2.6, color: C.flameCore, size: 2.4 });
          fx.burst({ x: ship.x, y: ship.y, vx, vy, count: 40, speed: 9, life: 3.2, color: C.ship, size: 2 });
          this.runEnded();
          break;
        }
      }
    }
  }

  private runEnded(): void {
    if (recordScore(this.save, this.run.score)) this.newBest = true;
    storeSave(this.save);
    this.endIn = END_DELAY;
    // Whatever menu is open (the pause menu after "abandon run") gives way.
    if (this.screens.current !== null) this.closeScreen();
  }
}

/** Start once the fonts are ready, so that no text is measured or drawn with a fallback font. */
function boot(): void {
  const start = (): void => {
    const game = new Game();
    // For tests and debugging from the browser console.
    (window as unknown as { escapeV: Game }).escapeV = game;
  };
  const fonts = document.fonts;
  if (!fonts) {
    start();
    return;
  }
  const wanted = ['400 12px "B612 Mono"', '700 12px "B612 Mono"'].map((f) => fonts.load(f, 'Aa0 ↑↓←→×·▸✓'));
  const timeout = new Promise((resolve) => setTimeout(resolve, 1500));
  void Promise.race([Promise.allSettled(wanted), timeout]).then(start, start);
}

boot();
