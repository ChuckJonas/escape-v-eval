/**
 * The ring around the ship: where the nose points, where the ship moves, and
 * where the guidance advises to burn. Also the sink rate next to the ship
 * during a landing.
 */
import { TAU, clamp, damp, dampAngle, smoothstep, wrapAngle } from '../core/math.ts';
import * as format from '../core/format.ts';
import type { Game } from '../game/game.ts';
import type { Rect } from './camera.ts';
import { rateLanding } from '../sim/ship.ts';
import { C, FONT, RATING_COLOR, alpha } from './palette.ts';

export class Attitude {
  private game: Game;
  private travel = 0;
  private travelFade = 0;
  private cue = 0;
  private cueFade = 0;
  private fade = 0;

  constructor(game: Game) {
    this.game = game;
  }

  draw(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, dt: number): void {
    const { nav, ship, view, flight } = this.game;
    this.readout = null;
    const flying = !ship.landed && !flight.destroyed;
    this.fade = damp(this.fade, flying ? 1 : 0, 7, dt);
    if (this.fade < 0.02) return;
    const r = clamp(12 * scale, 36, 78);
    const { travel, cue } = nav;
    const speed = Math.hypot(travel.vx, travel.vy);
    const color = nav.frame.id === 'space' ? C.path : C.local;

    // Below walking pace the direction of travel means nothing.
    const moving = speed > 1.5;
    if (moving) this.travel = this.travelFade < 0.05 ? Math.atan2(travel.vy, travel.vx) : dampAngle(this.travel, Math.atan2(travel.vy, travel.vx), 25, dt);
    this.travelFade = damp(this.travelFade, moving ? 1 : 0, 8, dt);
    if (cue) this.cue = this.cueFade < 0.05 ? cue.angle : dampAngle(this.cue, cue.angle, 12, dt);
    this.cueFade = damp(this.cueFade, cue ? 1 : 0, 8, dt);

    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = alpha(color, 0.22 * this.fade);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();

    this.drawTravel(ctx, r, color);
    if (this.cueFade > 0.03) this.drawCue(ctx, r, view.ship.angle, cue?.dv ?? 0);

    // The nose.
    ctx.save();
    ctx.rotate(view.ship.angle);
    ctx.strokeStyle = alpha(C.ink, 0.95 * this.fade);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r - 5, 0);
    ctx.lineTo(r + 5, 0);
    ctx.stroke();
    ctx.restore();
    ctx.restore();
    this.drawSink(ctx, x, y, r, scale);
  }

  private drawTravel(ctx: CanvasRenderingContext2D, r: number, color: string): void {
    const a = this.fade * this.travelFade;
    if (a < 0.03) return;
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = alpha(color, a);
    ctx.fillStyle = alpha(color, a);
    // Prograde: circle with a dot. Retrograde: circle with a cross.
    const px = Math.cos(this.travel) * r;
    const py = Math.sin(this.travel) * r;
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px, py, 1.7, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = alpha(color, a * 0.7);
    ctx.beginPath();
    ctx.arc(-px, -py, 5, 0, TAU);
    for (const k of [0.25, 0.75]) {
      const c = Math.cos(this.travel + k * Math.PI) * 5;
      const s = Math.sin(this.travel + k * Math.PI) * 5;
      ctx.moveTo(-px - c, -py - s);
      ctx.lineTo(-px + c, -py + s);
    }
    ctx.stroke();
  }

  private drawCue(ctx: CanvasRenderingContext2D, r: number, nose: number, dv: number): void {
    const { nav, flight } = this.game;
    const a = this.fade * this.cueFade;
    const off = Math.abs(wrapAngle(nose - this.cue));
    const aligned = off < 0.14;
    const waiting = nav.phase === 'approach';
    ctx.save();
    ctx.rotate(this.cue);
    ctx.fillStyle = alpha(C.target, a * (waiting ? 0.6 : 1));
    ctx.strokeStyle = ctx.fillStyle;
    ctx.beginPath();
    ctx.moveTo(r + 17, 0);
    ctx.lineTo(r + 7, -6);
    ctx.lineTo(r + 7, 6);
    ctx.closePath();
    if (waiting) {
      ctx.lineWidth = 1.5;
      ctx.stroke();
    } else ctx.fill();
    ctx.restore();
    if (waiting) return;
    // How much is left to burn, as an arc that closes toward the pointer.
    const span = clamp(dv / (flight.stats.thrust * 5), 0, 1) * 1.15 + 0.12;
    ctx.strokeStyle = alpha(C.target, a * (aligned ? 0.95 : 0.5));
    ctx.lineWidth = aligned ? 4 : 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, r + 4, this.cue - span, this.cue - 0.1);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r + 4, this.cue + 0.1, this.cue + span);
    ctx.stroke();
  }

  /** The part of the screen that the sink rate takes, if it is shown. */
  readout: Rect | null = null;

  /**
   * Sink rate and height beside the ship. High up the colour warns of a speed
   * that the engine can no longer stop. Low down it rates the touchdown ahead.
   */
  private drawSink(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, scale: number): void {
    const { nav, ship, flight } = this.game;
    const { body } = flight.contact;
    const near = (1 - clamp((nav.altitude - 260) / 80, 0, 1)) * smoothstep(0.45, 0.8, scale);
    if (!body?.solid || near <= 0 || ship.landed || nav.verticalSpeed > 14) return;
    // A path that stays above the ground needs no landing advice.
    if (nav.impact?.body !== body && nav.altitude > 45) return;
    const up = Math.atan2(nav.travel.y, nav.travel.x);
    const tilt = nav.altitude < 45 && nav.frame.body === body ? wrapAngle(ship.angle - up) : 0;
    const speed = Math.hypot(nav.verticalSpeed, nav.lateralSpeed);
    let color: string = C.local;
    if (nav.impact?.body === body && nav.altitude < 60) color = RATING_COLOR[rateLanding(flight.stats, ship.hull, nav.impact.speed, tilt)];
    else if (-nav.verticalSpeed > nav.sinkLimit) color = RATING_COLOR[rateLanding(flight.stats, ship.hull, speed) === 'fatal' ? 'fatal' : 'risky'];
    const tx = x + r + 26;
    this.readout = { x: tx - 6, y: y - 20, w: 100, h: 56 };
    ctx.globalAlpha = near * this.fade;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.font = `700 15px ${FONT}`;
    const arrow = nav.verticalSpeed < -0.5 ? '▼' : nav.verticalSpeed > 0.5 ? '▲' : '■';
    ctx.fillText(`${arrow} ${Math.abs(nav.verticalSpeed).toFixed(0)} m/s`, tx, y - 9);
    ctx.font = `11px ${FONT}`;
    ctx.fillStyle = C.local;
    ctx.fillText(format.distance(nav.altitude), tx, y + 9);
    if (Math.abs(nav.lateralSpeed) > 2) {
      const right = nav.lateralSpeed * 1;
      ctx.fillText(`${right > 0 ? '↻' : '↺'} ${Math.abs(nav.lateralSpeed).toFixed(0)} sideways`, tx, y + 24);
    }
    if (Math.abs(tilt) > 0.45) {
      ctx.fillStyle = C.risky;
      ctx.fillText('NOT UPRIGHT', tx, y + (Math.abs(nav.lateralSpeed) > 2 ? 39 : 24));
    }
    ctx.globalAlpha = 1;
  }
}
