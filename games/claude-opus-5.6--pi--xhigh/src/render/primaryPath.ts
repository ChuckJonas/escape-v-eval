import { formatTime } from '../core/format.ts';
import { clamp, easeFactor, TAU } from '../core/math.ts';
import { starHeat } from '../game/hazards.ts';
import type { Outlook } from '../nav/outlook.ts';
import { DT, STEPS_PER_SECOND } from '../sim/constants.ts';
import type { DrawContext } from './drawContext.ts';
import { drawGhost, drawImpactMark, impactLines, meetingLines, ratingColor } from './marks.ts';
import { alpha, COLORS, FONT } from './palette.ts';

const MARK_INTERVALS = [2, 5, 10, 20, 30, 60, 120];

/** The meeting point fades out and in again when it moves farther than this. */
const JUMP_STEPS = 40 * STEPS_PER_SECOND;

/** Gains and losses of speed below this are not worth a label. */
const NOTABLE_GAIN = 14;

/** Below this nearness the primary guidance shows meetings and impacts, above it the secondary one. */
export const HANDOVER = 0.45;

/**
 * Primary guidance: the path of the ship around the star, with time marks,
 * the meeting with the target, and whatever the path runs into.
 */
export class PrimaryPath {
  private markInterval = 10;
  private meetingStep: number | null = null;
  private meetingStrength = 0;

  reset(): void {
    this.meetingStep = null;
    this.meetingStrength = 0;
  }

  /** Lets the meeting point glide along the path when the path changes. */
  update(dt: number, outlook: Outlook): void {
    const goal = outlook.encounter;
    if (!goal) {
      this.meetingStrength = 0;
      return;
    }
    if (this.meetingStep === null || Math.abs(goal.step - this.meetingStep) > JUMP_STEPS) {
      this.meetingStrength = Math.max(0, this.meetingStrength - dt * 5);
      if (this.meetingStrength === 0) this.meetingStep = goal.step;
      return;
    }
    this.meetingStep += (goal.step - this.meetingStep) * easeFactor(dt, 0.08);
    this.meetingStrength = Math.min(1, this.meetingStrength + dt * 4);
  }

  /** Where the target is met: the step, and how clearly to show it. Null while there is nothing to show. */
  get meeting(): { step: number; strength: number } | null {
    if (this.meetingStep === null || this.meetingStrength <= 0) return null;
    return { step: Math.round(this.meetingStep), strength: this.meetingStrength };
  }

  draw(draw: DrawContext): void {
    const strength = 1 - 0.72 * draw.nearness;
    const { path, step } = draw.game;
    const first = path.indexOf(step);
    const last = Math.max(first + 1, draw.outlook.pathEnd);
    this.drawLine(draw, first, last, strength);
    this.drawTimeMarks(draw, first, last, strength);
    this.drawMeeting(draw, strength);
    this.drawImpact(draw, strength);
    this.drawFlyby(draw, last, strength);
  }

  /** Whether the secondary guidance covers a body already. */
  private isHandedOver({ game, nearness }: DrawContext, body: { parent: unknown }): boolean {
    return nearness > HANDOVER && (game.reference === body || game.reference === body.parent);
  }

  private drawLine(draw: DrawContext, first: number, last: number, strength: number): void {
    const { ctx, camera, snapshot, game } = draw;
    const { path } = game;
    let hot = false;
    let x = camera.toScreenX(snapshot.shipX);
    let y = camera.toScreenY(snapshot.shipY);
    let points = 0;
    ctx.lineWidth = 1.8 * draw.scale;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    // The line is drawn in short runs. Each has its own strength, and hot ones are red.
    const finishRun = (i: number) => {
      const fade = strength * (0.95 - 0.55 * ((i - first) / Math.max(1, last - first)));
      ctx.strokeStyle = alpha(hot ? COLORS.heat : COLORS.primary, fade);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y);
      points = 0;
    };
    for (let i = first + 1; i <= last;) {
      x = camera.toScreenX(path.x[i]!);
      y = camera.toScreenY(path.y[i]!);
      ctx.lineTo(x, y);
      if (++points >= 40) finishRun(i);
      if (i === last) break;
      const speed = Math.hypot(path.vx[i]!, path.vy[i]!);
      const stride = clamp(Math.round(7 / (speed * DT * camera.zoom + 1e-6)), 2, 30);
      i = Math.min(last, i + stride);
      let heat = 0;
      for (const system of game.universe.systemsNear(path.x[i]!, path.y[i]!)) {
        heat += starHeat(system, path.x[i]!, path.y[i]!, path.start + i) * game.ship.stats.heatFactor;
      }
      if (heat > 0.8 !== hot) {
        finishRun(i);
        hot = !hot;
      }
    }
    finishRun(last);
  }

  private drawTimeMarks(draw: DrawContext, first: number, last: number, strength: number): void {
    const { ctx, camera, game, scale } = draw;
    const { path } = game;
    let length = 0;
    for (let i = first; i + 60 <= last; i += 60) {
      length += Math.hypot(path.x[i + 60]! - path.x[i]!, path.y[i + 60]! - path.y[i]!) * camera.zoom;
    }
    const seconds = Math.max(1, (last - first) * DT);
    const wanted = (86 * scale) / Math.max(0.01, length / seconds);
    // Change the spacing late, so that it does not flicker between two values.
    if (this.markInterval < wanted * 0.7 || this.markInterval > wanted * 3) {
      this.markInterval = MARK_INTERVALS.find((s) => s >= wanted) ?? 120;
    }
    ctx.font = `${10.5 * scale}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1.8 * scale;
    // Marks stand at round times from now, so they travel along the path with the ship.
    for (let t = this.markInterval; t < seconds; t += this.markInterval) {
      const i = Math.min(last - 1, first + Math.round((t - game.alpha * DT) * STEPS_PER_SECOND));
      const x = camera.toScreenX(path.x[i]!);
      const y = camera.toScreenY(path.y[i]!);
      const speed = Math.hypot(path.vx[i]!, path.vy[i]!) || 1;
      const acrossX = (-path.vy[i]! / speed) * scale;
      const acrossY = (path.vx[i]! / speed) * scale;
      const fade = strength * (0.9 - 0.45 * (t / seconds));
      ctx.beginPath();
      ctx.moveTo(x - acrossX * 4, y - acrossY * 4);
      ctx.lineTo(x + acrossX * 4, y + acrossY * 4);
      ctx.strokeStyle = alpha(COLORS.primary, fade);
      ctx.stroke();
      ctx.fillStyle = alpha(COLORS.primary, fade * 0.85);
      ctx.fillText(formatTime(t), x + acrossX * 9, y + acrossY * 9);
    }
  }

  /** A ghost of the target where it will be, and how far the path misses it. */
  private drawMeeting(draw: DrawContext, strength: number): void {
    const { ctx, camera, game, labels, outlook } = draw;
    const { encounter } = outlook;
    const { meeting } = this;
    if (!encounter || !meeting || this.isHandedOver(draw, encounter.body)) return;
    const { path } = game;
    const { body } = encounter;
    const i = path.indexOf(meeting.step);
    const system = game.universe.systemOf(body);
    const ghostX = camera.toScreenX(system.bodyX(body, path.start + i));
    const ghostY = camera.toScreenY(system.bodyY(body, path.start + i));
    const fade = meeting.strength * Math.max(strength, 0.5);
    drawGhost(draw, ghostX, ghostY, body.radius * camera.zoom, fade);
    if (!encounter.impact) {
      ctx.beginPath();
      ctx.moveTo(camera.toScreenX(path.x[i]!), camera.toScreenY(path.y[i]!));
      ctx.lineTo(ghostX, ghostY);
      ctx.setLineDash([2, 5]);
      ctx.strokeStyle = alpha(COLORS.target, 0.75 * fade);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    labels.place('meeting', ghostX, ghostY, Math.max(body.radius * camera.zoom, 5) + 9, meetingLines(draw), fade);
  }

  /**
   * An impact that the secondary guidance does not cover yet. The path ends on
   * a ghost of the body, and the body itself carries a small mark.
   */
  private drawImpact(draw: DrawContext, strength: number): void {
    const { ctx, camera, snapshot, game, labels, outlook, scale } = draw;
    const { impact } = outlook;
    if (!impact) return;
    const { path } = game;
    const last = path.length - 1;
    const x = camera.toScreenX(path.x[last]!);
    const y = camera.toScreenY(path.y[last]!);
    const color = ratingColor(impact);
    const { body } = impact;
    if (!body) {
      drawImpactMark(ctx, x, y, 0, scale, color, strength);
      labels.place('impact', x, y, 14 * scale, impactLines(impact, scale), strength);
      return;
    }
    if (this.isHandedOver(draw, body)) return;
    const radius = body.radius * camera.zoom;
    if (body !== outlook.target) {
      const system = game.universe.systemOf(body);
      const ghostX = camera.toScreenX(system.bodyX(body, path.end));
      const ghostY = camera.toScreenY(system.bodyY(body, path.end));
      drawGhost(draw, ghostX, ghostY, radius, strength * 0.7, COLORS.inkDim);
      labels.place('impact', ghostX, ghostY, Math.max(radius, 5) + 10, [
        { text: body.name, color: COLORS.inkDim, size: 11.5 * scale }, ...impactLines(impact, scale),
      ], strength);
    }
    const angle = Math.atan2(impact.relY, impact.relX);
    drawImpactMark(ctx, x, y, angle, scale, color, strength);
    if (radius < 4) return;
    drawImpactMark(
      ctx, camera.toScreenX(snapshot.bodyX(body)) + Math.cos(angle) * radius,
      camera.toScreenY(snapshot.bodyY(body)) + Math.sin(angle) * radius, angle, scale, color, strength * 0.8,
    );
  }

  /** What a pass by a planet does to the speed. */
  private drawFlyby(draw: DrawContext, last: number, strength: number): void {
    const { ctx, camera, game, labels, outlook, scale } = draw;
    const { flyby } = outlook;
    if (!flyby || flyby.exit > last || Math.abs(flyby.gain) < NOTABLE_GAIN) return;
    const x = camera.toScreenX(game.path.x[flyby.exit]!);
    const y = camera.toScreenY(game.path.y[flyby.exit]!);
    const color = flyby.gain > 0 ? COLORS.safe : COLORS.inkDim;
    ctx.beginPath();
    ctx.arc(x, y, 3.5 * scale, 0, TAU);
    ctx.fillStyle = color;
    ctx.fill();
    const sign = flyby.gain > 0 ? '+' : '−';
    labels.place('flyby', x, y, 10 * scale, [
      { text: `${flyby.body.name} ${sign}${Math.abs(flyby.gain).toFixed(0)} m/s`, color, size: 11 * scale },
    ], strength);
  }
}
