/** One run on the screen: the game together with everything that shows it. */
import { Coach } from './game/coach.ts';
import { Game } from './game/game.ts';
import { Timetable } from './guidance/timetable.ts';
import type { Records, SaveGame, Settings } from './game/run.ts';
import type { Controls, TapAction } from './input/controls.ts';
import { Hud } from './ui/hud.ts';
import { Director } from './view/camera.ts';
import { Renderer } from './view/renderer.ts';

/** Share of the frame time for the timetable, so that it fills at the same speed on every screen. */
const PLAN_SHARE = 0.32;
/** A frame longer than this, in seconds, shows a device that is busy enough. It gets a third. */
const SLOW_FRAME = 0.02;

export class Session {
  readonly game: Game;
  readonly director: Director;
  readonly renderer: Renderer;
  readonly coach: Coach;
  readonly hud: Hud;
  private timetable: Timetable;

  constructor(canvas: HTMLCanvasElement, records: Records, settings: Settings, save: SaveGame | null, seed: number, onTap: (action: TapAction) => void) {
    this.game = new Game(records, settings, save, seed);
    this.director = new Director(this.game);
    this.renderer = new Renderer(canvas, this.game, this.director);
    this.coach = new Coach(this.game);
    this.timetable = new Timetable(this.game.flight);
    this.hud = new Hud(this.game, this.coach, this.timetable, onTap);
  }

  /** Works on the timetable while the ship stands, a little in every frame. */
  private plan(dt: number): void {
    const { ship, target, intent } = this.game;
    if (!ship.landed || !target || target.body === ship.landed.body) return;
    const share = dt > SLOW_FRAME ? PLAN_SHARE / 3 : PLAN_SHARE;
    this.timetable.advance(target, intent, Math.min(dt, 0.05) * 1000 * share);
  }

  /** Runs one frame. `running` is false while a menu holds the time. */
  frame(dt: number, controls: Controls, running: boolean): void {
    const { game, director, renderer, hud } = this;
    if (running) {
      game.update(dt, controls.pilot);
      this.coach.update(dt);
    }
    this.plan(dt);
    for (const signal of game.signals) renderer.signal(signal);
    const layout = hud.measure(dt);
    director.fit(layout.free, dt);
    director.update(dt, controls.isHeld('system') && running, running ? controls.zoom : 0);
    renderer.render(running ? dt : 0, layout);
    hud.update(dt, { mode: director.mode, span: director.span, touch: controls.isTouch });
  }
}
