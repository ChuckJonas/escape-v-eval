import { clamp, easeFactor, smoothstep, TAU, wrapAngle } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import { aligned } from '../nav/director.ts';
import { arrowPath } from './marks.ts';
import { alpha, COLORS } from './palette.ts';

/** The last seconds before braking run down on the ring. */
const COUNTDOWN_SECONDS = 10;

/**
 * The ring around the ship: where the nose points, where the ship travels, and
 * the needle to follow. The main view and the close view both show it.
 */
export class Dial {
  private needleAngle: number | null = null;
  private needleStrength = 0;
  /** Size of the current burn, to show how much of it is left. */
  private burnSize = 1;

  reset(): void {
    this.needleAngle = null;
    this.needleStrength = 0;
  }

  /** The needle turns and fades. It never jumps. */
  update(dt: number, game: Game): void {
    const { cue } = game.director;
    const show = cue.heading !== null && cue.phase !== 'none' && !game.over;
    this.needleStrength += ((show ? 1 : 0) - this.needleStrength) * easeFactor(dt, 0.15);
    if (cue.heading !== null) {
      this.needleAngle = this.needleAngle === null || this.needleStrength < 0.05
        ? cue.heading
        : wrapAngle(this.needleAngle + wrapAngle(cue.heading - this.needleAngle) * easeFactor(dt, 0.09));
    }
    const burning = cue.phase === 'burn' || cue.phase === 'circularize';
    this.burnSize = burning ? Math.max(this.burnSize, cue.deltaV) : 1;
  }

  draw(
    ctx: CanvasRenderingContext2D, game: Game, shipAngle: number, x: number, y: number, radius: number, scale: number,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.strokeStyle = alpha(COLORS.ink, 0.2);
    ctx.lineWidth = 1;
    ctx.stroke();
    this.mark(ctx, shipAngle, radius, scale, () => {
      ctx.moveTo(7, 0);
      ctx.lineTo(-3, -4.5);
      ctx.lineTo(-3, 4.5);
      ctx.closePath();
      ctx.fillStyle = COLORS.ink;
      ctx.fill();
    });
    if (!game.ship.landed) this.drawTravel(ctx, game, radius, scale);
    this.drawNeedle(ctx, game, shipAngle, radius, scale);

    const { cue } = game.director;
    if (cue.awaiting === 'braking' && cue.countdown < COUNTDOWN_SECONDS) {
      this.drawRest(ctx, cue.countdown / COUNTDOWN_SECONDS, radius, scale, alpha(COLORS.risky, 0.9));
    }
    ctx.restore();
  }

  /** Direction of travel: a circle with a dot. Against it: a circle with a cross. */
  private drawTravel(ctx: CanvasRenderingContext2D, game: Game, radius: number, scale: number): void {
    const v = game.travelVelocity();
    const strength = smoothstep(1, 5, Math.hypot(v.x, v.y));
    if (strength <= 0) return;
    const color = game.reference ? COLORS.secondary : COLORS.primary;
    const angle = Math.atan2(v.y, v.x);
    this.mark(ctx, angle, radius, scale, () => {
      ctx.arc(0, 0, 5.5, 0, TAU);
      ctx.moveTo(1.6, 0);
      ctx.arc(0, 0, 1.6, 0, TAU);
      ctx.strokeStyle = alpha(color, strength);
      ctx.lineWidth = 1.7;
      ctx.stroke();
    });
    this.mark(ctx, angle + Math.PI, radius, scale, () => {
      ctx.arc(0, 0, 5.5, 0, TAU);
      ctx.moveTo(-3.8, -3.8);
      ctx.lineTo(3.8, 3.8);
      ctx.moveTo(3.8, -3.8);
      ctx.lineTo(-3.8, 3.8);
      ctx.strokeStyle = alpha(color, 0.75 * strength);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
  }

  /** The needle, the way from the nose to it, and what is left of the burn. */
  private drawNeedle(
    ctx: CanvasRenderingContext2D, game: Game, shipAngle: number, radius: number, scale: number,
  ): void {
    if (this.needleAngle === null || this.needleStrength < 0.03) return;
    const { cue } = game.director;
    const good = aligned(game.ship, cue);
    const strength = this.needleStrength * (cue.phase === 'coast' ? 0.45 : 1);
    if (!good && cue.throttle > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, shipAngle, this.needleAngle, wrapAngle(this.needleAngle - shipAngle) < 0);
      ctx.strokeStyle = alpha(COLORS.needle, 0.55 * strength);
      ctx.lineWidth = 3 * scale;
      ctx.stroke();
    }
    this.mark(ctx, this.needleAngle, radius + 9 * scale, scale, () => {
      arrowPath(ctx, 9, 8);
      ctx.fillStyle = alpha(good ? COLORS.safe : COLORS.needle, strength);
      ctx.fill();
    });
    if (cue.phase === 'burn' || cue.phase === 'circularize') {
      this.drawRest(ctx, cue.deltaV / this.burnSize, radius, scale, alpha(COLORS.needle, 0.85 * strength));
    }
  }

  /** An arc inside the ring that runs empty. */
  private drawRest(ctx: CanvasRenderingContext2D, share: number, radius: number, scale: number, color: string): void {
    ctx.beginPath();
    ctx.arc(0, 0, radius - 6 * scale, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(share, 0, 1));
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.6 * scale;
    ctx.stroke();
  }

  /** Draws something on the ring, as if the ring were the x axis. */
  private mark(ctx: CanvasRenderingContext2D, angle: number, radius: number, scale: number, draw: () => void): void {
    ctx.save();
    ctx.rotate(angle);
    ctx.translate(radius, 0);
    ctx.scale(scale, scale);
    ctx.beginPath();
    draw();
    ctx.restore();
  }
}
