import { wrapAngle } from '../core/math.ts';
import { GameAudio } from '../audio/audio.ts';
import { Game } from '../game/game.ts';
import type { Insets } from '../render/camera.ts';
import { Scene } from '../render/scene.ts';
import { h, setClass } from './dom.ts';
import { endScreen } from './endScreen.ts';
import { Hud, isWarning } from './hud.ts';
import { Input, type Action } from './input.ts';
import { MessageFeed } from './messages.ts';
import { PauseScreen } from './pauseScreen.ts';
import { Screens } from './screens.ts';
import { loadBest, loadNotes, loadSettings, saveBest, saveNotes, saveSettings } from './settings.ts';
import { StationScreen } from './stationScreen.ts';
import { TargetsScreen } from './targetsScreen.ts';
import { TouchControls } from './touch.ts';

/** Time between the loss of the ship and the end screen. */
const LAST_LOOK_SECONDS = 2.2;
const WHEEL_ZOOM = 0.0014;
const MAX_PIXEL_RATIO = 3;

/** Connects the game with the screen, the sound, and the player. */
export class App {
  game!: Game;
  readonly scene: Scene;

  private readonly canvas: HTMLCanvasElement;
  private readonly input = new Input();
  private readonly audio = new GameAudio();
  private readonly hud: Hud;
  private readonly touch: TouchControls;
  private readonly feed: MessageFeed;
  private readonly screens: Screens;
  private readonly settings = loadSettings();
  private readonly titleCard: HTMLElement;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private best = loadBest();
  private notes = loadNotes();
  private lastFrame = 0;
  private sinceLoss = 0;
  private layoutAge = 0;
  /** Edges of the screen that the panels cover. */
  private panelInsets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private titleShown = true;

  constructor(canvas: HTMLCanvasElement, hudRoot: HTMLElement, screenRoot: HTMLElement) {
    this.canvas = canvas;
    this.scene = new Scene(canvas);
    this.hud = new Hud((action) => this.act(action));
    this.touch = new TouchControls(this.input);
    this.feed = new MessageFeed(this.hud.messages);
    this.screens = new Screens(screenRoot);
    this.titleCard = h('div', { id: 'title' },
      h('h1', {}, 'ESCAPE', h('i', { text: '-' }), 'V'),
      h('p', { text: 'One small rocket. One old letter. No last star.' }));
    hudRoot.append(this.hud.root, this.touch.element, this.titleCard);

    this.input.onAction = (action) => this.act(action);
    this.input.menuIsOpen = () => this.screens.current !== null;
    this.input.onMenuKey = (key) => this.screens.handleKey(key);
    this.input.onGesture = () => this.audio.start();
    this.screens.onClose = () => this.input.releaseAll();
    this.feed.onShow = () => {
      this.audio.message();
      this.layoutAge = Infinity;
    };
    this.feed.storyOn = this.settings.story;
    this.audio.setSound(this.settings.sound);
    this.audio.setMusic(this.settings.music);
    this.listenToCanvas();
    window.addEventListener('resize', () => this.layout());
    this.newRun();
  }

  start(): void {
    this.lastFrame = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.25, Math.max(0, (now - this.lastFrame) / 1000));
      this.lastFrame = now;
      this.frame(dt);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  private get isTouch(): boolean {
    return document.body.classList.contains('touch');
  }

  /** Starts over with a fresh universe. A seed in the address (#seed=123) picks a certain one. */
  newRun(): void {
    const fixed = /seed=(\d+)/.exec(location.hash)?.[1];
    const seed = fixed ? Number(fixed) : Math.floor(Math.random() * 1e9) + 1;
    this.screens.close();
    this.feed.clear();
    this.sinceLoss = 0;
    this.game = new Game(seed, this.notes);
    this.scene.setGame(this.game);
    this.layout();
    this.listenToGame(this.game);
    this.game.greet(this.isTouch);
  }

  // ---------------------------------------------------------------- frame

  private frame(dt: number): void {
    const { game, scene, input } = this;
    const paused = this.screens.current !== null && this.screens.current.name !== 'end';
    if (!paused) game.frame(dt, input.pilot);
    // Text and buttons change size now and then. Measure them again, but not in every frame.
    this.layoutAge += dt;
    if (this.layoutAge > 0.25) this.layout();

    const { panelInsets } = this;
    scene.camera.insets = { ...panelInsets, right: panelInsets.right + scene.insetStrip };
    setClass(document.body, 'inset-left', scene.insetOnLeft);
    const direction = Number(input.isHeld('zoomIn')) - Number(input.isHeld('zoomOut'));
    scene.frame(paused ? 0 : dt, { direction, systemView: input.isHeld('system') });
    this.hud.update(game, scene.outlook!, scene.camera);
    this.feed.update(paused ? 0 : dt);
    this.updateTouch();
    this.updateSound(dt, paused);
    this.screens.current?.frame?.(dt);
    this.updateTitle();

    if (game.over && !this.screens.current) {
      this.sinceLoss += dt;
      if (this.sinceLoss > LAST_LOOK_SECONDS) this.showEnd();
    }
  }

  private updateTouch(): void {
    if (!this.isTouch) return;
    const { game } = this;
    const words = this.scene.guidance.words(game);
    const { heading } = game.director.cue;
    const side = heading === null ? 0 : Math.sign(wrapAngle(heading - game.ship.angle));
    this.touch.update(game, words.control, side);
  }

  private updateSound(dt: number, paused: boolean): void {
    const { game } = this;
    const { exposure } = game;
    const impact = this.scene.outlook?.impact;
    const radiation = exposure.worst === 'radiation' || exposure.worst === 'flare' || exposure.worst === 'beam' ? 1 : 0;
    this.audio.update(dt, {
      power: game.ship.power,
      torque: game.ship.torque,
      airflow: exposure.glow,
      radiation,
      silent: paused || game.over !== null,
    });
    const danger = impact && impact.rating === 'fatal' && impact.seconds < 5 && isWarning(game, impact);
    if (!paused && (danger || exposure.total > 4)) this.audio.warning();
  }

  private updateTitle(): void {
    if (!this.titleShown) return;
    if (this.game.ship.landed && this.game.time < 9 && !this.screens.current) return;
    this.titleShown = false;
    this.titleCard.classList.add('gone');
  }

  private showEnd(): void {
    const { game } = this;
    const isRecord = game.score > this.best;
    if (isRecord) {
      this.best = game.score;
      saveBest(this.best);
    }
    this.feed.clear();
    this.screens.open(endScreen(game, this.best, isRecord, () => this.newRun()));
  }

  // ---------------------------------------------------------------- actions

  private act(action: Action): void {
    const { game } = this;
    if (this.screens.current) return;
    switch (action) {
      case 'stabilizer':
        game.ship.stabilizer = !game.ship.stabilizer;
        this.audio.click();
        break;
      case 'nextTarget':
        if (!game.over) game.log.targetNext();
        this.audio.select();
        break;
      case 'autopilot':
        game.setAutopilot(!game.autopilot);
        break;
      case 'skip':
        this.feed.clear();
        break;
      case 'autoZoom':
        this.scene.camera.release();
        break;
      case 'targets':
        if (game.over) return;
        this.audio.click();
        this.screens.open(new TargetsScreen(game, () => this.screens.close()));
        break;
      case 'station':
        if (!game.port || game.over) return;
        this.audio.click();
        this.screens.open(new StationScreen(game, game.port, () => this.screens.close(), () => this.audio.click()));
        break;
      case 'menu':
        this.openPause();
        break;
    }
    if (this.screens.current) this.input.releaseAll();
  }

  private openPause(): void {
    if (this.game.over) return;
    this.audio.click();
    this.screens.open(new PauseScreen({
      settings: this.settings,
      touch: this.isTouch,
      seed: this.game.universe.seed,
      notes: this.notes,
      onChange: (settings) => {
        saveSettings(settings);
        this.audio.setSound(settings.sound);
        this.audio.setMusic(settings.music);
        this.feed.storyOn = settings.story;
      },
      onClose: () => this.screens.close(),
      onEndRun: () => {
        this.screens.close();
        this.game.giveUp();
      },
    }));
  }

  /** Turns events of the game into sound and news. */
  private listenToGame(game: Game): void {
    const { events } = game;
    const { audio, feed } = this;
    events.on('message', (message) => feed.add(message));
    events.on('landed', ({ speed, damage }) => (damage > 0 ? audio.hit() : audio.touchdown(speed)));
    events.on('hit', () => audio.hit());
    events.on('destroyed', () => audio.explosion());
    events.on('referenceChanged', () => {
      if (!game.ship.landed) audio.reference();
    });
    events.on('missionDone', ({ mission, pay, bonus }) => {
      if (mission.kind === 'main') audio.fanfare();
      else audio.reward();
      feed.add({
        speaker: 'ship',
        text: `Done: ${mission.title}. +${pay} cr${bonus ? `, and ${bonus} cr for being quick` : ''}.`,
      });
    });
    // A new target deserves a new view.
    events.on('targetChanged', () => this.scene.camera.release());
    events.on('missionStep', () => audio.select());
    events.on('noteFound', ({ index }) => {
      this.notes = index + 1;
      saveNotes(this.notes);
    });
    events.on('addressBook', ({ body, pay }) => feed.add({
      speaker: 'ship', text: `New address: ${body.name}. The Union pays ${pay} cr.`,
    }));
    events.on('systemEntered', ({ system, first }) => {
      audio.fanfare();
      feed.add({ speaker: 'ship', text: `${first ? 'New star' : 'Back at'}: ${system.name}.` });
    });
    events.on('escaped', ({ system }) => {
      audio.select();
      feed.add({ speaker: 'ship', text: `Escape speed. ${system.name} cannot hold you now.` });
    });
    events.on('slingEntered', () => audio.whoosh());
    events.on('assist', ({ body, gain }) => {
      audio.reward();
      feed.add({ speaker: 'ship', text: `Slingshot. ${body.name} gave you ${Math.round(gain)} m/s.` });
    });
    events.on('flareWarning', () => audio.warning());
    events.on('fuelOut', () => audio.warning());
    events.on('droneArrived', ({ fee }) => feed.add({ speaker: 'ship', text: `Paid ${fee} cr for fuel.` }));
    events.on('autopilot', () => audio.select());
  }

  // ---------------------------------------------------------------- pointer and layout

  /** Mouse wheel and pinch on the view. */
  private listenToCanvas(): void {
    const { canvas, pointers } = this;
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const pixels = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      this.scene.camera.zoomBy(Math.exp(-pixels * WHEEL_ZOOM));
    }, { passive: false });
    canvas.addEventListener('pointerdown', (e) => pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }));
    canvas.addEventListener('pointermove', (e) => {
      const old = pointers.get(e.pointerId);
      if (!old) return;
      const spread = () => {
        const [a, b] = [...pointers.values()];
        return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
      };
      const before = spread();
      old.x = e.clientX;
      old.y = e.clientY;
      const after = spread();
      if (before > 10 && after > 10) this.scene.camera.zoomBy(after / before);
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) {
      canvas.addEventListener(type, (e) => pointers.delete(e.pointerId));
    }
  }

  /** Measures the page, so that the view knows which part of the screen is free. */
  private layout(): void {
    this.layoutAge = 0;
    const width = window.innerWidth;
    const height = window.innerHeight;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    setClass(document.body, 'touch', coarse || Math.min(width, height) < 500);
    const ratio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
    const { camera } = this.scene;
    if (this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)
      || camera.width !== width) {
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;
      this.scene.resize(width, height, ratio);
    }
    this.scene.guidance.touch = this.isTouch;
    const { insets, inset } = this.hud.measure(width, height);
    this.panelInsets = insets;
    this.scene.insetSlot = inset;
    this.scene.insetChangesSides = this.isTouch;
    this.scene.covered = this.hud.covered();
  }
}
