import { lerp, wrapAngle } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import type { Body } from '../sim/body.ts';
import { DT } from '../sim/constants.ts';

/**
 * The world as it is drawn: between two physics steps. This keeps the motion
 * smooth at every frame rate.
 */
export class Snapshot {
  readonly game: Game;
  /** Simulation time in steps, with a fraction. */
  step = 0;
  time = 0;
  shipX = 0;
  shipY = 0;
  shipAngle = 0;
  private from = 0;
  private fraction = 0;

  constructor(game: Game) {
    this.game = game;
  }

  update(): void {
    const { game } = this;
    const { ship, previous } = game;
    this.from = Math.max(0, game.step - 1);
    this.fraction = game.step === 0 ? 0 : game.alpha;
    this.step = this.from + this.fraction;
    this.time = this.step * DT;
    this.shipX = lerp(previous.x, ship.x, this.fraction);
    this.shipY = lerp(previous.y, ship.y, this.fraction);
    this.shipAngle = previous.angle + wrapAngle(ship.angle - previous.angle) * this.fraction;
  }

  bodyX(body: Body): number {
    const system = this.game.universe.systemOf(body);
    return lerp(system.bodyX(body, this.from), system.bodyX(body, this.from + 1), this.fraction);
  }

  bodyY(body: Body): number {
    const system = this.game.universe.systemOf(body);
    return lerp(system.bodyY(body, this.from), system.bodyY(body, this.from + 1), this.fraction);
  }
}
