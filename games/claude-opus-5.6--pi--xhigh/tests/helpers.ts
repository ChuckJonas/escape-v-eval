import { Game, type PilotInput } from '../src/game/game.ts';
import { surfaceAngle, type Body } from '../src/sim/body.ts';
import { DT, SHIP_FOOT } from '../src/sim/constants.ts';

export const IDLE: PilotInput = {
  left: false, right: false, prograde: false, retrograde: false, engine: false, warp: false,
};

/** Runs the game for some seconds of real time at a frame rate. */
export function run(game: Game, seconds: number, input: Partial<PilotInput> = {}, fps = 60): void {
  const frames = Math.round(seconds * fps);
  for (let i = 0; i < frames; i++) game.frame(1 / fps, { ...IDLE, ...input });
}

/** Puts the ship on the ground of a body, at a world angle. */
export function landOn(game: Game, body: Body, angle: number): void {
  game.ship.landed = { bodyId: body.id, offset: angle - surfaceAngle(body, 0, game.step * DT) };
  game.ship.power = 0;
  game.ship.hull = game.ship.stats.maxHull;
  game.ship.fuel = game.ship.stats.fuelCapacity;
  game.region = body;
  game.reference = body;
  // Let the ship settle upright.
  run(game, 1.5);
}

/** Puts the ship on a circular orbit around a body. */
export function orbitAround(game: Game, body: Body, altitude: number, angle = 0): void {
  const system = game.universe.systemOf(body);
  const r = body.radius + SHIP_FOOT + altitude;
  const speed = Math.sqrt(body.mu / r);
  const v = { x: 0, y: 0 };
  system.bodyVelocity(body, game.step, v);
  const { ship } = game;
  ship.landed = null;
  ship.power = 0;
  ship.x = system.bodyX(body, game.step) + Math.cos(angle) * r;
  ship.y = system.bodyY(body, game.step) + Math.sin(angle) * r;
  ship.vx = v.x - Math.sin(angle) * speed;
  ship.vy = v.y + Math.cos(angle) * speed;
  game.path.restart(ship, game.step);
}
