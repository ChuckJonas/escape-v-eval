/** What the player sees: automatic framing, player zoom, and smooth moves between them. */
import { clamp, damp, lerp, motion, smoothstep } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import { bodyMotion } from '../sim/ephemeris.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Maps the world to the screen. `(x, y)` is shown at `(cx, cy)`, in CSS pixels. */
export class Camera {
  x = 0;
  y = 0;
  scale = 1;
  cx = 0;
  cy = 0;

  sx(wx: number): number {
    return (wx - this.x) * this.scale + this.cx;
  }

  sy(wy: number): number {
    return (wy - this.y) * this.scale + this.cy;
  }
}

export type ViewMode = 'close' | 'auto' | 'manual' | 'system';

interface Framing {
  x: number;
  y: number;
  scale: number;
}

const ZOOM_SPEED = 1.9;
/** Smallest height of the close view, in metres. */
const CLOSE_SPAN = 105;

export class Director {
  readonly camera = new Camera();
  mode: ViewMode = 'close';
  /** Part of the screen that the instruments leave free. */
  readonly free: Rect = { x: 0, y: 0, w: 0, h: 0 };
  private game: Game;
  /** Scale chosen by the player, or null for the automatic view. */
  private manual: number | null = null;
  private close = true;
  /** Screen offset from the ship to the centre of the view, in pixels. */
  private offX = 0;
  private offY = 0;
  private logScale = Math.log(5);
  private targetId = '';
  private settled = false;
  private aim: Framing = { x: 0, y: 0, scale: 1 };

  constructor(game: Game) {
    this.game = game;
  }

  /** Back to the automatic view. */
  auto(): void {
    this.manual = null;
  }

  /** `factor` above 1 zooms in. */
  zoomBy(factor: number): void {
    const from = this.manual ?? this.camera.scale;
    this.manual = clamp(from * factor, this.systemScale() * 0.98, this.maxScale());
  }

  private maxScale(): number {
    return clamp(Math.min(this.free.w, this.free.h) / 46, 5, 14);
  }

  private systemScale(): number {
    const { ship } = this.game.view;
    const { system } = this.game;
    const reach = Math.max(system.edge * 1.04, Math.hypot(ship.x - system.x, ship.y - system.y) * 1.06);
    return Math.min(this.free.w, this.free.h) / (2 * reach);
  }

  /** Width of the visible world in metres. */
  get span(): number {
    return this.free.w / this.camera.scale;
  }

  /** Takes over the free part of the screen, smoothly, except after a change of the window. */
  fit(to: Rect, dt: number): void {
    const { free } = this;
    const snap = Math.abs(free.w - to.w) > 1;
    for (const side of ['x', 'y', 'w', 'h'] as const) free[side] = snap ? to[side] : damp(free[side], to[side], 4, dt);
  }

  update(dt: number, showSystem: boolean, zoom: number): void {
    const { game, camera, free, aim } = this;
    if (zoom !== 0) this.zoomBy(Math.exp(zoom * ZOOM_SPEED * dt));
    this.updateClose();
    if (game.target && game.target.id !== this.targetId) {
      this.targetId = game.target.id;
      if (this.settled) this.manual = null;
    }

    if (showSystem) {
      this.mode = 'system';
      aim.x = game.system.x;
      aim.y = game.system.y;
      aim.scale = this.systemScale();
    } else if (this.manual !== null) {
      this.mode = 'manual';
      this.frameManual(this.manual);
    } else if (this.close) {
      this.mode = 'close';
      this.frameGround();
    } else {
      this.mode = 'auto';
      this.frameTarget();
    }

    const { ship } = game.view;
    const wantX = (aim.x - ship.x) * aim.scale;
    const wantY = (aim.y - ship.y) * aim.scale;
    if (!this.settled) {
      this.settled = true;
      this.logScale = Math.log(aim.scale);
      this.offX = wantX;
      this.offY = wantY;
    }
    // The player's own zoom answers fast. Automatic moves are slow and calm.
    const rate = showSystem ? 5 : this.mode === 'manual' ? 9 : 2.3;
    this.logScale = damp(this.logScale, Math.log(aim.scale), rate, dt);
    this.offX = damp(this.offX, wantX, rate, dt);
    this.offY = damp(this.offY, wantY, rate, dt);

    camera.scale = Math.exp(this.logScale);
    camera.cx = free.x + free.w / 2;
    camera.cy = free.y + free.h / 2;
    // The ship never leaves the free part of the screen.
    const limX = free.w * 0.46;
    const limY = free.h * 0.46;
    camera.x = ship.x + clamp(this.offX, -limX, limX) / camera.scale;
    camera.y = ship.y + clamp(this.offY, -limY, limY) / camera.scale;
  }

  /** Close view: on the ground, soon to touch something, or just after takeoff. */
  private updateClose(): void {
    const { nav, ship, flight, target } = this.game;
    const before = this.close;
    if (ship.landed || flight.destroyed) this.close = true;
    else {
      const { impact, altitude, verticalSpeed } = nav;
      const left = impact ? impact.t - flight.t : Infinity;
      // Next to a drifting pod the pod matters more than the ground.
      const meeting = target?.kind === 'craft' && nav.frame.id === target.id;
      const low = altitude < (this.close ? 95 : 60) && !meeting;
      const leaving = verticalSpeed > 14 && altitude > 26 && left > 9;
      const falling = left < (meeting ? 4 : this.close ? 13 : 9) && altitude < 900;
      const landing = nav.phase === 'brake' && altitude < 380;
      // An orbit that holds needs no ground view, however low it is.
      this.close = falling || landing || (low && !leaving && nav.phase !== 'orbit');
    }
    if (this.close && !before) this.manual = null;
  }

  private frameGround(): void {
    const { aim, free, game } = this;
    const { ship, t } = game.view;
    const { flight, nav } = game;
    const body = nav.impact && nav.altitude > 40 ? nav.impact.body : flight.contact.body ?? flight.leader;
    const m = bodyMotion(flight.system, body, t, scratch);
    const up = Math.atan2(ship.y - m.y, ship.x - m.x);
    let angle = up;
    if (nav.impact && nav.impact.body === body && !isLanded(game)) {
      // Lean toward the place where the ship will touch.
      const hit = nav.impact.longitude + body.spinPhase + body.spin * nav.impact.t;
      const off = Math.atan2(Math.sin(hit - up), Math.cos(hit - up));
      angle = up + clamp(off, -0.9, 0.9);
    }
    const gx = m.x + Math.cos(angle) * body.radius;
    const gy = m.y + Math.sin(angle) * body.radius;
    const w = Math.max(CLOSE_SPAN * 0.8, Math.abs(gx - ship.x) * 1.5 + 50);
    const h = Math.max(CLOSE_SPAN, Math.abs(gy - ship.y) * 1.5 + 50);
    aim.scale = clamp(Math.min(free.w / w, free.h / h), 0.02, this.maxScale() * 0.8);
    // Show more of the sky than of the ground.
    aim.x = lerp(ship.x, gx, 0.45) + Math.cos(up) * 8;
    aim.y = lerp(ship.y, gy, 0.45) + Math.sin(up) * 8;
  }

  private frameTarget(): void {
    const { aim, free, game } = this;
    const { ship, t } = game.view;
    const { target, nav, flight } = game;
    let x0 = ship.x;
    let x1 = ship.x;
    let y0 = ship.y;
    let y1 = ship.y;
    const include = (x: number, y: number, r: number): void => {
      x0 = Math.min(x0, x - r);
      x1 = Math.max(x1, x + r);
      y0 = Math.min(y0, y - r);
      y1 = Math.max(y1, y + r);
    };
    if (flight.lane) {
      // In a current, look ahead.
      const v = Math.hypot(ship.vx, ship.vy) || 1;
      const ahead = clamp(v * 2.2, 700, 3200);
      include(ship.x + (ship.vx / v) * ahead, ship.y + (ship.vy / v) * ahead, 200);
      include(ship.x - (ship.vx / v) * ahead * 0.2, ship.y - (ship.vy / v) * ahead * 0.2, 0);
    } else if (target) {
      const p = target.motion(t, scratch);
      include(p.x, p.y, target.body ? target.body.radius * 1.25 : 30);
      const { leader } = flight;
      if (leader === target.body) include(ship.x, ship.y, 30);
      else if (leader.kind !== 'star' && nav.altitude < leader.radius * 1.2) {
        // Leaving a body: keep its near side in the picture for a while.
        const m = bodyMotion(flight.system, leader, t, scratch);
        include(lerp(ship.x, m.x, 0.6), lerp(ship.y, m.y, 0.6), 0);
      }
    }
    const pad = 1.24;
    const w = Math.max((x1 - x0) * pad, 150);
    const h = Math.max((y1 - y0) * pad, 150);
    aim.scale = clamp(Math.min(free.w / w, free.h / h), this.systemScale() * 0.6, this.maxScale() * 0.6);
    aim.x = (x0 + x1) / 2;
    aim.y = (y0 + y1) / 2;
  }

  /** Close up the ship is in the middle. Far out the star takes the middle. */
  private frameManual(scale: number): void {
    const { aim, game } = this;
    const { ship } = game.view;
    const wide = this.systemScale();
    const f = 1 - smoothstep(Math.log(wide * 1.05), Math.log(wide * 7), Math.log(scale));
    aim.scale = scale;
    aim.x = lerp(ship.x, game.system.x, f);
    aim.y = lerp(ship.y, game.system.y, f);
  }
}

const scratch = motion();
const isLanded = (game: Game): boolean => game.ship.landed !== null;
