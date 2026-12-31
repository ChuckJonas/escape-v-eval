import { formatDistance, formatSpeed, formatTime } from '../core/format.ts';
import { clamp, TAU } from '../core/math.ts';
import { secondsUntil } from '../nav/encounter.ts';
import type { Impact } from '../nav/outlook.ts';
import type { DrawContext } from './drawContext.ts';
import type { LabelLine } from './labels.ts';
import { alpha, COLORS, mix } from './palette.ts';

/** Marks and words that several parts of the guidance share. */

/** An impact is a warning, not just information, from this time before it on. */
export const IMMINENT_SECONDS = 9;

const RATING_COLORS = { safe: COLORS.safe, risky: COLORS.risky, fatal: COLORS.fatal } as const;
const RATING_WORDS = { safe: 'SAFE', risky: 'RISKY', fatal: 'FATAL' } as const;

/** Quiet while the impact is far away, clear when it is close. */
export function ratingColor(impact: Impact): string {
  const color = RATING_COLORS[impact.rating];
  return impact.seconds < IMMINENT_SECONDS ? color : mix(color, COLORS.inkDim, 0.45);
}

/** Speed, rating, and time of an impact. */
export function impactLines(impact: Impact, scale: number): LabelLine[] {
  const imminent = impact.seconds < IMMINENT_SECONDS;
  const word = RATING_WORDS[impact.rating];
  const speed = formatSpeed(impact.speed);
  const time = impact.seconds < 10 ? `${impact.seconds.toFixed(1)} s` : formatTime(impact.seconds);
  return [
    {
      text: imminent ? `${speed} m/s ${word}` : `${speed} m/s, ${word.toLowerCase()}`,
      color: ratingColor(impact), bold: imminent, size: (imminent ? 13 : 11.5) * scale,
    },
    { text: `in ${time}`, color: COLORS.ink, size: 11.5 * scale },
  ];
}

/** When the ship meets the target, and how. */
export function meetingLines({ game, outlook, scale }: DrawContext): LabelLine[] {
  const encounter = outlook.encounter!;
  const { impact } = outlook;
  const size = 11.5 * scale;
  const time = formatTime(secondsUntil(encounter, game.step));
  if (encounter.impact && impact) {
    return [
      { text: `arrives in ${time}`, color: COLORS.target, size },
      {
        text: `${formatSpeed(impact.speed)} m/s, ${RATING_WORDS[impact.rating].toLowerCase()}`,
        color: ratingColor(impact), size,
      },
    ];
  }
  return [
    { text: `passes at ${formatDistance(encounter.altitude)}`, color: COLORS.target, size },
    { text: `in ${time}`, color: COLORS.inkDim, size },
  ];
}

/** A gap in the ground line with a post above it: the place of an impact. */
export function drawImpactMark(
  ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, scale: number, color: string, strength: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle + Math.PI / 2);
  ctx.scale(scale, scale);
  ctx.strokeStyle = alpha(color, strength);
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-14, 0);
  ctx.lineTo(-5, 0);
  ctx.moveTo(5, 0);
  ctx.lineTo(14, 0);
  ctx.moveTo(0, -4);
  ctx.lineTo(0, -12);
  ctx.stroke();
  ctx.restore();
}

/** A body where it will be, not where it is. */
export function drawGhost(
  { ctx, scale }: DrawContext, x: number, y: number, radius: number, strength: number, color: string = COLORS.target,
): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(radius, 5), 0, TAU);
  ctx.fillStyle = alpha(color, 0.1 * strength);
  ctx.fill();
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1.4 * scale;
  ctx.strokeStyle = alpha(color, 0.9 * strength);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** The part of the screen in which marks may stand. */
export function markArea({ camera, scale }: DrawContext): { left: number; right: number; top: number; bottom: number } {
  const { insets } = camera;
  const pad = 18 * scale;
  return {
    left: insets.left + pad,
    right: camera.width - insets.right - pad,
    top: insets.top + pad,
    bottom: camera.height - insets.bottom - pad,
  };
}

/** For things outside the view: an arrow on the edge, on the line from the ship to the thing. */
export function drawEdgeArrow(
  draw: DrawContext, key: string, x: number, y: number, color: string, lines: LabelLine[],
): void {
  const { ctx, camera, snapshot, labels, scale } = draw;
  const { left, right, top, bottom } = markArea(draw);
  const fromX = clamp(camera.toScreenX(snapshot.shipX), left, right);
  const fromY = clamp(camera.toScreenY(snapshot.shipY), top, bottom);
  const angle = Math.atan2(y - fromY, x - fromX);
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const tx = dx > 0 ? (right - fromX) / dx : dx < 0 ? (left - fromX) / dx : Infinity;
  const ty = dy > 0 ? (bottom - fromY) / dy : dy < 0 ? (top - fromY) / dy : Infinity;
  const t = Math.min(tx, ty);
  const edgeX = fromX + dx * t;
  const edgeY = fromY + dy * t;
  ctx.save();
  ctx.translate(edgeX, edgeY);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.beginPath();
  arrowPath(ctx, 10, 8);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
  labels.place(`${key}-edge`, edgeX - dx * 14, edgeY - dy * 14, 12 * scale, lines, 1, true);
}

/** An arrowhead that points along the x axis. */
export function arrowPath(ctx: CanvasRenderingContext2D, tip: number, half: number): void {
  ctx.moveTo(tip, 0);
  ctx.lineTo(tip - 16, -half);
  ctx.lineTo(tip - 12, 0);
  ctx.lineTo(tip - 16, half);
  ctx.closePath();
}
