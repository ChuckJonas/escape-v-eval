import { formatDistance, formatSpeed } from '../core/format.ts';
import { clamp, smoothstep, TAU, wrapAngle } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import { cueWords, type CueWords } from '../nav/cueText.ts';
import { aligned } from '../nav/director.ts';
import type { Outlook } from '../nav/outlook.ts';
import { relativeMass, surfaceGravity, type Body } from '../sim/body.ts';
import type { Camera } from './camera.ts';
import { Dial } from './dial.ts';
import type { DrawContext } from './drawContext.ts';
import type { LabelLine } from './labels.ts';
import { drawEdgeArrow, markArea } from './marks.ts';
import { COLORS } from './palette.ts';
import { PrimaryPath } from './primaryPath.ts';
import { SecondaryPath } from './secondaryPath.ts';

const SLING_COLOR = '#c4b5ff';

/** Everything that is drawn over the world to help the pilot. */
export class GuidanceLayer {
  /** Size of text and marks, larger on large screens. */
  scale = 1;
  touch = false;
  readonly dial = new Dial();
  private readonly primary = new PrimaryPath();
  private readonly secondary = new SecondaryPath();

  reset(): void {
    this.dial.reset();
    this.primary.reset();
    this.secondary.reset();
  }

  update(dt: number, game: Game, outlook: Outlook): void {
    this.dial.update(dt, game);
    this.primary.update(dt, outlook);
    this.secondary.update(dt, game);
  }

  /** See DrawContext. */
  nearness(camera: Camera, game: Game): number {
    const body = game.reference;
    if (!body || body !== game.region) return 0;
    const { distance } = game.stateRelativeTo(body);
    return (1 - smoothstep(0.55, 1, distance / body.influence)) * smoothstep(40, 130, body.influence * camera.zoom);
  }

  drawPaths(draw: DrawContext): void {
    const { game } = draw;
    if (game.ship.landed || game.over || game.path.length < 2) return;
    this.primary.draw(draw);
    this.secondary.draw(draw, this.primary.meeting);
  }

  /**
   * Rings of equal gravity: 16, 8, 4, 2, 1, and 0.5 m/s². The more of them a
   * body has, and the wider they are, the heavier it is.
   */
  drawGravity({ ctx, camera, snapshot }: DrawContext, body: Body): void {
    const reach = body.influence * camera.zoom;
    if (body.star || reach < 46 || !camera.sees(snapshot.bodyX(body), snapshot.bodyY(body), body.influence)) return;
    const x = camera.toScreenX(snapshot.bodyX(body));
    const y = camera.toScreenY(snapshot.bodyY(body));
    const shown = smoothstep(46, 110, reach);
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(150, 185, 215, ${(0.13 * shown).toFixed(3)})`;
    for (const g of [16, 8, 4, 2, 1, 0.5]) {
      const d = Math.sqrt(body.mu / g);
      if (d < body.radius * 1.08 || d > body.influence * 0.97) continue;
      ctx.beginPath();
      ctx.arc(x, y, d * camera.zoom, 0, TAU);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, reach, 0, TAU);
    ctx.setLineDash([3, 9]);
    ctx.strokeStyle = `rgba(150, 185, 215, ${(0.3 * shown).toFixed(3)})`;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** Name, and with some room also mass and gravity. */
  bodyLabel(body: Body, detail: boolean): LabelLine[] {
    const lines: LabelLine[] = [{ text: body.name, color: COLORS.ink, size: 12 * this.scale }];
    if (detail) {
      const g = body.star ? '' : `  g ${surfaceGravity(body).toFixed(1)}`;
      lines.push({ text: `mass ${formatMass(body)}${g}`, color: COLORS.inkDim, size: 10.5 * this.scale });
    }
    return lines;
  }

  /** Four corners around the target, or an arrow on the edge of the view, with name, distance, and speed. */
  drawTarget(draw: DrawContext): void {
    const { ctx, camera, snapshot, labels, game, outlook, scale } = draw;
    const { target } = outlook;
    const x = camera.toScreenX(snapshot.bodyX(target));
    const y = camera.toScreenY(snapshot.bodyY(target));
    const r = Math.max(target.radius * camera.zoom, 5) + 9 * scale;
    const { left, right, top, bottom } = markArea(draw);
    const lines: LabelLine[] = [
      { text: target.name, color: COLORS.target, bold: true, size: 13 * scale },
      { text: `${formatDistance(outlook.distance)}  ${closingText(outlook.closing)}`, color: COLORS.ink, size: 12 * scale },
    ];
    if (x + r < left || x - r > right || y + r < top || y - r > bottom) {
      drawEdgeArrow(draw, 'target', x, y, COLORS.target, lines);
      return;
    }
    if (game.ship.landed?.bodyId === target.id) return;
    const arm = Math.min(12 * scale, r * 0.5);
    ctx.strokeStyle = COLORS.target;
    ctx.lineWidth = 1.6 * scale;
    ctx.beginPath();
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      ctx.moveTo(x + sx * r, y + sy * (r - arm));
      ctx.lineTo(x + sx * r, y + sy * r);
      ctx.lineTo(x + sx * (r - arm), y + sy * r);
    }
    ctx.stroke();
    if (!camera.close) lines.push({ text: `mass ${formatMass(target)}`, color: COLORS.inkDim, size: 10.5 * scale });
    labels.place('target', clamp(x, left, right), clamp(y, top, bottom), Math.min(r + 8, 200), lines, 1, true);
  }

  /** Slings carry their destination. The one that leads to the target is also marked on the edge. */
  drawSlings(draw: DrawContext): void {
    const { camera, snapshot, labels, game, outlook, scale } = draw;
    if (game.ship.landed) return;
    for (const sling of game.system.slings) {
      const wanted = sling.toSystemId === outlook.target.systemId;
      const x = camera.toScreenX(sling.x);
      const y = camera.toScreenY(sling.y);
      const distance = Math.hypot(sling.x - snapshot.shipX, sling.y - snapshot.shipY);
      const lines: LabelLine[] = [
        { text: `Sling to ${game.universe.system(sling.toSystemId).name}`, color: SLING_COLOR, size: 11.5 * scale },
        { text: formatDistance(distance), color: COLORS.inkDim, size: 11 * scale },
      ];
      if (camera.sees(sling.x, sling.y, 0)) labels.place(sling.id, x, y, 16, lines, wanted ? 1 : 0.7);
      else if (wanted && !camera.close) drawEdgeArrow(draw, sling.id, x, y, SLING_COLOR, lines);
    }
  }

  /** What to do now, next to the ship. The most important words on the screen, so they choose their place first. */
  placeCue({ camera, snapshot, labels, game, scale }: DrawContext, shipPixels: number): void {
    const words = this.words(game);
    if (game.over || !words.title) return;
    labels.place(
      'cue', camera.toScreenX(snapshot.shipX), camera.toScreenY(snapshot.shipY),
      this.ringRadius(shipPixels) + 12 * scale,
      [
        { text: words.title, color: COLORS.needle, bold: true, size: 13.5 * scale },
        { text: words.hint, color: COLORS.ink, size: 11.5 * scale },
      ], 1, true,
    );
  }

  /** The dial around the ship. */
  drawRing({ ctx, camera, snapshot, game, scale }: DrawContext, shipPixels: number): void {
    if (game.over) return;
    this.dial.draw(
      ctx, game, snapshot.shipAngle, camera.toScreenX(snapshot.shipX), camera.toScreenY(snapshot.shipY),
      this.ringRadius(shipPixels), scale,
    );
  }

  words(game: Game): CueWords {
    if (game.ship.fuel <= 0) {
      return { title: 'TANK EMPTY', hint: game.port ? 'buy fuel at the station' : 'help is on its way', control: null };
    }
    if (game.autopilot) return { title: 'AUTOPILOT', hint: game.director.cue.phase, control: null };
    const { cue } = game.director;
    const v = game.travelVelocity();
    const backward = cue.heading !== null && Math.abs(wrapAngle(cue.heading - Math.atan2(-v.y, -v.x))) < 0.35;
    return cueWords(cue, aligned(game.ship, cue), game.ship.power > 0, backward, this.touch);
  }

  /** The ring keeps clear of the ship. */
  private ringRadius(shipPixels: number): number {
    return Math.max(34 * this.scale, shipPixels * 0.5 + 22 * this.scale);
  }
}

export function closingText(speed: number): string {
  if (Math.abs(speed) < 0.5) return 'holding';
  return `${speed > 0 ? 'closing' : 'leaving'} ${formatSpeed(Math.abs(speed))} m/s`;
}

export function formatMass(body: Body): string {
  const m = relativeMass(body);
  if (m < 0.095) return m.toFixed(3);
  return m < 10 ? m.toFixed(2) : Math.round(m).toString();
}
