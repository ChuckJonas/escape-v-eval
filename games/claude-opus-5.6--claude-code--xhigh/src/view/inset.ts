/** The close view: the ship up close, while the main view is too far out to show it. */
import { TAU, clamp, damp, dampAngle, type Vec } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import type { Ephemeris } from '../sim/ephemeris.ts';
import { drawBody, drawStation, type BodyDrawContext } from './body-art.ts';
import { Camera, type Rect } from './camera.ts';
import { C, FONT, alpha } from './palette.ts';
import { drawShip, type ShipLook } from './ship-art.ts';

/** Below this scale the ship is too small to read in the main view. */
const NEEDED_BELOW = 1.4;
/** Seconds that another place has to be better before the close view moves there. */
const PATIENCE = 0.8;

interface Layout {
  insets: Rect[];
  panels: Rect[];
}

export class Inset {
  private game: Game;
  private camera = new Camera();
  private fade = 0;
  private travel = 0;
  private spot = 0;
  private wish = 0;
  private wishing = 0;
  private area: Rect = { x: 0, y: 0, w: 90, h: 90 };

  /** The part of the screen that it covers now. */
  get taken(): Rect[] {
    return this.fade > 0.1 ? [this.area] : [];
  }

  constructor(game: Game) {
    this.game = game;
  }

  /** Finds a corner where it covers nothing that matters. It fades out before it moves. */
  choose({ insets, panels }: Layout, busy: readonly Vec[], ship: Rect, dt: number): void {
    const cost = (k: number): number => {
      const area = insets[k]!;
      let sum = k * 0.4;
      for (const p of busy) if (near(area, p.x, p.y, 16)) sum += 2;
      if (near(area, ship.x + ship.w / 2, ship.y + ship.h / 2, 46)) sum += 8;
      for (const p of panels) if (p.x < area.x + area.w && area.x < p.x + p.w && p.y < area.y + area.h && area.y < p.y + p.h) sum += 3;
      return sum;
    };
    this.spot = Math.min(this.spot, insets.length - 1);
    let best = this.spot;
    for (let k = 0; k < insets.length; k++) if (cost(k) < cost(best) - (best === this.spot ? 0.9 : 0)) best = k;
    this.wishing = best !== this.spot && best === this.wish ? this.wishing + dt : 0;
    this.wish = best;
    if (this.wishing > PATIENCE && this.fade < 0.03) this.spot = best;
    this.area = insets[this.spot]!;
  }

  draw(ctx: CanvasRenderingContext2D, eph: Ephemeris, look: ShipLook, mainScale: number, dt: number): void {
    const { game, camera, area } = this;
    const { view, nav, flight } = game;
    const shown = mainScale < NEEDED_BELOW && !flight.destroyed && this.wishing <= PATIENCE;
    this.fade = damp(this.fade, shown ? 1 : 0, shown ? 6 : 14, dt);
    if (this.fade < 0.02) return;
    const cx = area.x + area.w / 2;
    const cy = area.y + area.h / 2;
    const r = area.w / 2 - 2;
    camera.x = view.ship.x;
    camera.y = view.ship.y;
    camera.cx = cx;
    camera.cy = cy;
    camera.scale = r / 21;
    const color = nav.frame.id === 'space' ? C.path : C.local;

    ctx.save();
    ctx.globalAlpha = this.fade;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fillStyle = '#0a0f17';
    ctx.fill();
    ctx.save();
    ctx.clip();
    const d: BodyDrawContext = { ctx, camera, view: { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r }, t: view.t, eph, system: game.system };
    const near = flight.contact.body ?? flight.leader;
    if (near.kind !== 'star' && flight.contact.altitude < 60) {
      if (near.station) drawStation(d, near, near.station);
      drawBody(d, near);
    }
    this.drawTravel(ctx, cx, cy, r, color, dt);
    drawShip(ctx, cx, cy, camera.scale * 0.86, look);
    ctx.restore();

    ctx.strokeStyle = alpha(C.steel, 0.6);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.stroke();
    // Heading on the rim.
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 2.5;
    const nx = Math.cos(view.ship.angle);
    const ny = Math.sin(view.ship.angle);
    ctx.beginPath();
    ctx.moveTo(cx + nx * (r - 5), cy + ny * (r - 5));
    ctx.lineTo(cx + nx * (r + 3), cy + ny * (r + 3));
    ctx.stroke();
    if (nav.cue && nav.phase !== 'approach') {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(nav.cue.angle);
      ctx.fillStyle = C.target;
      ctx.beginPath();
      ctx.moveTo(r + 8, 0);
      ctx.lineTo(r, -5);
      ctx.lineTo(r, 5);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawTravel(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string, dt: number): void {
    const { travel } = this.game.nav;
    const speed = Math.hypot(travel.vx, travel.vy);
    if (speed < 1.5) return;
    this.travel = dampAngle(this.travel, Math.atan2(travel.vy, travel.vx), 25, dt);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.travel);
    ctx.strokeStyle = alpha(color, 0.85);
    ctx.fillStyle = alpha(color, 0.85);
    ctx.lineWidth = 1.4;
    const from = r * 0.5;
    const to = r * (0.62 + 0.24 * clamp(speed / 160, 0, 1));
    ctx.beginPath();
    ctx.moveTo(from, 0);
    ctx.lineTo(to, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(to + 6, 0);
    ctx.lineTo(to - 1, -3.6);
    ctx.lineTo(to - 1, 3.6);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = alpha(color, 0.9);
    ctx.font = `10px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.round(speed)} m/s`, cx, cy + r * 0.8);
  }
}

const near = (r: Rect, x: number, y: number, by: number): boolean => x > r.x - by && y > r.y - by && x < r.x + r.w + by && y < r.y + r.h + by;
