import type { Game } from '../game/game.ts';
import type { Outlook } from '../nav/outlook.ts';
import type { Camera } from './camera.ts';
import type { Labels } from './labels.ts';
import type { Snapshot } from './snapshot.ts';

/** What every part of the guidance needs to draw itself. */
export interface DrawContext {
  ctx: CanvasRenderingContext2D;
  camera: Camera;
  snapshot: Snapshot;
  labels: Labels;
  game: Game;
  outlook: Outlook;
  /** Size of text and marks. */
  scale: number;
  /**
   * How much the secondary guidance takes over from the primary one, 0 to 1.
   * It grows as the ship comes closer to its reference body.
   */
  nearness: number;
}
