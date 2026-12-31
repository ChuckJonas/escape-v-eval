import { formatDistance, formatTime } from '../core/format.ts';
import { clamp, easeFactor, smoothstep, TAU, wrapAngle } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import type { Body } from '../sim/body.ts';
import { DT, SHIP_FOOT } from '../sim/constants.ts';
import type { DrawContext } from './drawContext.ts';
import { drawGhost, drawImpactMark, impactLines, meetingLines, ratingColor } from './marks.ts';
import { alpha, COLORS } from './palette.ts';
import { HANDOVER } from './primaryPath.ts';

const PULSE_SECONDS = 1.1;

/** A body that is the reference now, or was until a moment ago. */
interface Reference {
  body: Body;
  strength: number;
  /** Seconds since the body became the reference. Drives the pulse. */
  age: number;
}

/** The shape of a path as seen from a body. */
interface RelativePath {
  first: number;
  end: number;
  stride: number;
  /** Turning points: the first lowest and the first highest place. Index -1 when there is none. */
  low: { i: number; distance: number };
  high: { i: number; distance: number };
  /** The path goes all the way around. */
  closed: boolean;
}

/**
 * Secondary guidance: the path as seen from the body nearby, with its low and
 * high points, and the place of the impact. When another body takes over as the
 * reference, one line fades into the other and a ring runs outward from it.
 */
export class SecondaryPath {
  private references: Reference[] = [];

  reset(): void {
    this.references = [];
  }

  update(dt: number, game: Game): void {
    const current = game.reference;
    if (current && !this.references.some((r) => r.body === current)) {
      this.references.push({ body: current, strength: 0, age: 0 });
    }
    for (const r of this.references) {
      r.age += dt;
      r.strength += ((r.body === current ? 1 : 0) - r.strength) * easeFactor(dt, 0.28);
    }
    this.references = this.references.filter((r) => r.body === current || r.strength > 0.02);
  }

  /** @param meeting where the target is met, see PrimaryPath */
  draw(draw: DrawContext, meeting: { step: number; strength: number } | null): void {
    for (const reference of this.references) this.drawAround(draw, reference, meeting);
  }

  private drawAround(
    draw: DrawContext, reference: Reference, meeting: { step: number; strength: number } | null,
  ): void {
    const { ctx, camera, snapshot, game, outlook, scale } = draw;
    const { path } = game;
    const { body } = reference;
    const reach = body.influence * camera.zoom;
    const strength = reference.strength * smoothstep(26, 70, reach);
    if (strength < 0.03) return;
    const system = game.universe.systemOf(body);
    const centerX = camera.toScreenX(snapshot.bodyX(body));
    const centerY = camera.toScreenY(snapshot.bodyY(body));
    if (reference.age < PULSE_SECONDS && game.step > 90) {
      this.drawPulse(draw, body, centerX, centerY, reference.age / PULSE_SECONDS);
    }

    const relX = (i: number) => path.x[i]! - system.bodyX(body, path.start + i);
    const relY = (i: number) => path.y[i]! - system.bodyY(body, path.start + i);
    ctx.beginPath();
    ctx.moveTo(camera.toScreenX(snapshot.shipX), camera.toScreenY(snapshot.shipY));
    const shape = this.trace(draw, body, relX, relY, (x, y) => {
      ctx.lineTo(centerX + x * camera.zoom, centerY + y * camera.zoom);
    });
    ctx.strokeStyle = alpha(COLORS.secondary, 0.95 * strength);
    ctx.lineWidth = 2.2 * scale;
    ctx.stroke();

    if (reach > 90) {
      const mark = (i: number, distance: number, name: string, extra = '') => this.drawTurningPoint(
        draw, centerX + relX(i) * camera.zoom, centerY + relY(i) * camera.zoom,
        name, `${formatDistance(distance - body.radius - SHIP_FOOT)}${extra}`, strength,
      );
      const { low, high, first, end } = shape;
      const orbit = shape.closed ? `  orbit ${formatTime((end - first) * DT)}` : '';
      if (low.i >= 0) mark(low.i, low.distance, 'low', orbit);
      if (high.i >= 0) mark(high.i, high.distance, 'high');
      if (shape.closed && low.i < 0 && high.i < 0) {
        // A perfect circle has no lowest point.
        const i = first + Math.round((end - first) / 4);
        mark(i, Math.hypot(relX(i), relY(i)), 'round', orbit);
      }
    }

    // The target may move around the same planet. Show where it will be.
    const { encounter } = outlook;
    if (encounter && meeting && encounter.body.parent === body && encounter.step <= path.start + shape.end + shape.stride) {
      const step = Math.min(path.end, meeting.step);
      const x = centerX + (system.bodyX(encounter.body, step) - system.bodyX(body, step)) * camera.zoom;
      const y = centerY + (system.bodyY(encounter.body, step) - system.bodyY(body, step)) * camera.zoom;
      const radius = encounter.body.radius * camera.zoom;
      const fade = strength * meeting.strength;
      drawGhost(draw, x, y, radius, fade);
      if (draw.nearness > HANDOVER) draw.labels.place('meeting', x, y, Math.max(radius, 5) + 9, meetingLines(draw), fade);
    }
    if (outlook.impact?.body === body && shape.end === path.length - 1) {
      this.drawImpact(draw, centerX, centerY, strength);
    }
  }

  /** Walks along the path until it leaves the body, hits something, or has gone around once. */
  private trace(
    { camera, game }: DrawContext, body: Body, relX: (i: number) => number, relY: (i: number) => number,
    visit: (x: number, y: number) => void,
  ): RelativePath {
    const { path } = game;
    const first = path.indexOf(game.step);
    const last = path.length - 1;
    const low = { i: -1, distance: 0 };
    const high = { i: -1, distance: 0 };
    const typicalSpeed = Math.max(30, Math.sqrt(body.mu / body.radius) * camera.zoom);
    const stride = clamp(Math.round(260 / typicalSpeed), 2, 10);
    const leaveAt = Math.max(body.influence * 1.02, Math.hypot(relX(first), relY(first)) + 1);
    let direction = Math.atan2(relY(first), relX(first));
    let swept = 0;
    let end = first;
    let previous = NaN;
    let beforePrevious = NaN;
    for (let i = first; i <= last; i = i === last ? last + 1 : Math.min(last, i + stride)) {
      const x = relX(i);
      const y = relY(i);
      const distance = Math.hypot(x, y);
      visit(x, y);
      const angle = Math.atan2(y, x);
      swept += wrapAngle(angle - direction);
      direction = angle;
      // A turning point is where the distance stops shrinking or growing.
      if (previous < beforePrevious && previous < distance && low.i < 0) {
        low.i = i - stride;
        low.distance = previous;
      }
      if (previous > beforePrevious && previous > distance && high.i < 0) {
        high.i = i - stride;
        high.distance = previous;
      }
      beforePrevious = previous;
      previous = distance;
      end = i;
      if (distance > leaveAt || Math.abs(swept) > TAU * 1.01) break;
    }
    return { first, end, stride, low, high, closed: Math.abs(swept) > TAU };
  }

  private drawPulse({ ctx, camera, scale }: DrawContext, body: Body, x: number, y: number, t: number): void {
    ctx.beginPath();
    ctx.arc(x, y, (body.radius + (body.influence - body.radius) * t) * camera.zoom, 0, TAU);
    ctx.strokeStyle = alpha(COLORS.secondary, (1 - t) * 0.8);
    ctx.lineWidth = 2 * scale;
    ctx.stroke();
  }

  private drawTurningPoint(
    { ctx, labels, scale }: DrawContext, x: number, y: number, name: string, value: string, strength: number,
  ): void {
    ctx.beginPath();
    ctx.arc(x, y, 3 * scale, 0, TAU);
    ctx.fillStyle = alpha(COLORS.secondary, strength);
    ctx.fill();
    labels.place(name, x, y, 8 * scale, [
      { text: `${name} ${value}`, color: COLORS.secondary, size: 11 * scale },
    ], strength);
  }

  /** The mark on the body where the ship will come down. */
  private drawImpact(
    { ctx, camera, labels, outlook, scale }: DrawContext, centerX: number, centerY: number, strength: number,
  ): void {
    const impact = outlook.impact!;
    const angle = Math.atan2(impact.relY, impact.relX);
    const radius = impact.body!.radius * camera.zoom;
    const x = centerX + Math.cos(angle) * radius;
    const y = centerY + Math.sin(angle) * radius;
    drawImpactMark(ctx, x, y, angle, scale, ratingColor(impact), strength);
    labels.place(
      'impact', x - Math.cos(angle) * 12, y - Math.sin(angle) * 12, 16 * scale, impactLines(impact, scale), strength, true,
    );
  }
}
