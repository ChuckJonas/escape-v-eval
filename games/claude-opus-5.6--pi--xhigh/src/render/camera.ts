import { clamp, easeFactor, lerp } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import type { Snapshot } from './snapshot.ts';

/** Screen edges that belong to the interface. The view is centred in what is left. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ZoomInput {
  /** -1 while zooming out, 1 while zooming in. */
  direction: number;
  systemView: boolean;
}

const MAX_ZOOM = 9;
const CLOSE_ZOOM = 3;
const ZOOM_SPEED = 1.5;
const EASE_SECONDS = 0.32;

/** The view turns to the ground this long before an impact, and back again later. */
const CLOSE_ENTER_SECONDS = 9;
const CLOSE_LEAVE_SECONDS = 13;

interface Framing {
  zoom: number;
  /** From the ship to the middle of the view, in world units. */
  offX: number;
  offY: number;
}

/**
 * Frames the ship and its target. Everything it does is a change of zoom and
 * of the ship's place on the screen, and both are always eased.
 */
export class Camera {
  width = 1;
  height = 1;
  insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  /** World position of the middle of the free area. */
  x = 0;
  y = 0;
  /** Pixels per metre. */
  zoom = 1;
  /** True while the player's own zoom overrules the automatic one. */
  manual = false;
  /** True while the view is close on the ship and the ground. */
  close = true;

  private manualZoom = 1;
  private offsetX = 0;
  private offsetY = 0;
  private started = false;

  /** Middle of the free area on the screen. */
  get centerX(): number {
    return this.insets.left + this.freeWidth / 2;
  }

  get centerY(): number {
    return this.insets.top + this.freeHeight / 2;
  }

  get freeWidth(): number {
    return Math.max(80, this.width - this.insets.left - this.insets.right);
  }

  get freeHeight(): number {
    return Math.max(80, this.height - this.insets.top - this.insets.bottom);
  }

  toScreenX(x: number): number {
    return (x - this.x) * this.zoom + this.centerX;
  }

  toScreenY(y: number): number {
    return (y - this.y) * this.zoom + this.centerY;
  }

  /** Whether a circle touches the screen. */
  sees(x: number, y: number, radius: number): boolean {
    const sx = this.toScreenX(x);
    const sy = this.toScreenY(y);
    const r = radius * this.zoom;
    return sx + r > 0 && sx - r < this.width && sy + r > 0 && sy - r < this.height;
  }

  /** Mouse wheel and pinch: multiplies the zoom. */
  zoomBy(factor: number): void {
    if (!this.manual) this.manualZoom = this.zoom;
    this.manual = true;
    this.manualZoom *= factor;
  }

  /** Hands the view back to the automatic framing. */
  release(): void {
    this.manual = false;
  }

  /** Jumps to the right place at the start of a run. */
  reset(): void {
    this.started = false;
    this.manual = false;
    this.close = true;
  }

  update(dt: number, snapshot: Snapshot, input: ZoomInput): void {
    const { game } = snapshot;
    this.updateCloseness(game);
    const auto = this.close ? this.frameGround(snapshot) : this.frameTarget(snapshot);
    const system = this.frameSystem(snapshot, auto);
    let wanted = auto;

    if (input.direction !== 0) this.zoomBy(Math.exp(input.direction * ZOOM_SPEED * dt));
    if (input.systemView) wanted = system;
    else if (this.manual) {
      this.manualZoom = clamp(this.manualZoom, Math.min(system.zoom, auto.zoom) * 0.75, MAX_ZOOM);
      wanted = this.frameByHand(auto, system);
    }

    // The zoom eases in equal ratios. The offset eases in pixels.
    const ease = this.started ? easeFactor(dt, EASE_SECONDS) : 1;
    const direct = this.manual && !input.systemView ? easeFactor(dt, 0.07) : ease;
    this.started = true;
    this.zoom = Math.exp(lerp(Math.log(this.zoom), Math.log(wanted.zoom), direct));
    this.offsetX = lerp(this.offsetX, wanted.offX * wanted.zoom, direct);
    this.offsetY = lerp(this.offsetY, wanted.offY * wanted.zoom, direct);
    this.x = snapshot.shipX + this.offsetX / this.zoom;
    this.y = snapshot.shipY + this.offsetY / this.zoom;
  }

  private updateCloseness(game: Game): void {
    let close = game.ship.landed !== null || game.over !== null;
    if (!close && game.path.contact) {
      const seconds = game.path.timeToContact(game.step);
      close = seconds < (this.close ? CLOSE_LEAVE_SECONDS : CLOSE_ENTER_SECONDS);
    }
    // Moving in on the ground is worth more than an old zoom setting.
    if (close !== this.close) this.release();
    this.close = close;
  }

  /** Ship and ground, or ship and point of impact. */
  private frameGround(snapshot: Snapshot): Framing {
    const { game } = snapshot;
    const points: Array<[number, number, number]> = [];
    const body = game.landedOn ?? game.path.hitBody;
    if (body && game.path.contact && !game.ship.landed) {
      const last = game.path.length - 1;
      const system = game.universe.systemOf(body);
      const impactX = game.path.x[last]! - system.bodyX(body, game.path.end) + snapshot.bodyX(body);
      const impactY = game.path.y[last]! - system.bodyY(body, game.path.end) + snapshot.bodyY(body);
      points.push([impactX - snapshot.shipX, impactY - snapshot.shipY, 30]);
    } else if (body) {
      // On the ground, look a little into the sky.
      const dx = snapshot.shipX - snapshot.bodyX(body);
      const dy = snapshot.shipY - snapshot.bodyY(body);
      const d = Math.hypot(dx, dy);
      points.push([(dx / d) * 34, (dy / d) * 34, 45]);
    }
    return this.fit(points, 60, CLOSE_ZOOM);
  }

  /** Ship and target, and the place where they will meet. */
  private frameTarget(snapshot: Snapshot): Framing {
    const target = snapshot.game.log.targetBody;
    const dx = snapshot.bodyX(target) - snapshot.shipX;
    const dy = snapshot.bodyY(target) - snapshot.shipY;
    return this.fit([[dx, dy, target.star ? target.star.heatRadius : target.radius * 1.35]], 40, CLOSE_ZOOM * 0.8);
  }

  private frameSystem(snapshot: Snapshot, auto: Framing): Framing {
    const { system } = snapshot.game;
    const dx = system.x - snapshot.shipX;
    const dy = system.y - snapshot.shipY;
    const reach = Math.max(system.radius * 0.97, Math.hypot(dx, dy) * 1.04);
    const zoom = Math.min(this.freeWidth, this.freeHeight) / (2 * reach);
    return { zoom: Math.min(zoom, auto.zoom), offX: dx, offY: dy };
  }

  /** The player's zoom, with a centre that drifts from the ship to the star on the way out. */
  private frameByHand(auto: Framing, system: Framing): Framing {
    const zoom = this.manualZoom;
    if (zoom >= auto.zoom) {
      const pull = auto.zoom / zoom;
      return { zoom, offX: auto.offX * pull * pull, offY: auto.offY * pull * pull };
    }
    const span = Math.log(auto.zoom / system.zoom);
    const t = span > 0.01 ? clamp(Math.log(auto.zoom / zoom) / span, 0, 1) : 0;
    return { zoom, offX: lerp(auto.offX, system.offX, t), offY: lerp(auto.offY, system.offY, t) };
  }

  /** The largest zoom that shows the ship and all the points, each with some room around it. */
  private fit(points: Array<[number, number, number]>, shipRoom: number, maxZoom: number): Framing {
    let left = -shipRoom;
    let right = shipRoom;
    let top = -shipRoom;
    let bottom = shipRoom;
    for (const [x, y, room] of points) {
      left = Math.min(left, x - room);
      right = Math.max(right, x + room);
      top = Math.min(top, y - room);
      bottom = Math.max(bottom, y + room);
    }
    // Leave room for the ring around the ship and for labels.
    const width = Math.max(40, Math.min(this.freeWidth * 0.86, this.freeWidth - 104));
    const height = Math.max(40, Math.min(this.freeHeight * 0.84, this.freeHeight - 96));
    const zoom = Math.min(width / (right - left), height / (bottom - top), maxZoom);
    return { zoom, offX: (left + right) / 2, offY: (top + bottom) / 2 };
  }
}
