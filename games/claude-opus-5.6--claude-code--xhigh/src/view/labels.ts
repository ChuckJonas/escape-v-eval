/**
 * Labels in the world. They keep out of each other's way, stay on the side
 * they chose, and fade in and out, so that nothing jumps or flickers.
 */
import { damp, type Vec } from '../core/math.ts';
import type { Rect } from './camera.ts';
import { FONT } from './palette.ts';

export interface LabelRequest {
  id: string;
  x: number;
  y: number;
  /** Clear space around the anchor. */
  gap: number;
  lines: { text: string; color: string; size?: number; bold?: boolean }[];
  /** Higher goes first. */
  priority: number;
  /** Stay visible even when it overlaps something. */
  force?: boolean;
}

interface LabelState {
  side: number;
  ox: number;
  oy: number;
  opacity: number;
  seen: number;
}

/** Labels of the target, of meetings, and of impacts have at least this priority. */
const IMPORTANT = 45;

/** Offsets to try: right, left, below, above. */
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;

export class Labels {
  private requests: LabelRequest[] = [];
  private states = new Map<string, LabelState>();
  private frame = 0;
  /** What the important labels of the last frame point at. */
  readonly busy: Vec[] = [];
  /** Base text size in CSS pixels. */
  size = 11;

  add(request: LabelRequest): void {
    this.requests.push(request);
  }

  draw(ctx: CanvasRenderingContext2D, bounds: Rect, keepOut: readonly Rect[], dt: number): void {
    this.frame++;
    const taken: Rect[] = [...keepOut];
    this.requests.sort((a, b) => b.priority - a.priority);
    this.busy.length = 0;
    for (const { x, y, priority } of this.requests) if (priority >= IMPORTANT) this.busy.push({ x, y });
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (const request of this.requests) this.place(ctx, request, bounds, taken, dt);
    this.requests.length = 0;
    for (const [id, state] of this.states) if (this.frame - state.seen > 30) this.states.delete(id);
  }

  private place(ctx: CanvasRenderingContext2D, request: LabelRequest, bounds: Rect, taken: Rect[], dt: number): void {
    let w = 0;
    let h = 0;
    for (const line of request.lines) {
      ctx.font = this.font(line);
      w = Math.max(w, ctx.measureText(line.text).width);
      h += this.lineHeight(line);
    }
    let state = this.states.get(request.id);
    const fresh = !state;
    if (!state) {
      state = { side: 0, ox: 0, oy: 0, opacity: 0, seen: 0 };
      this.states.set(request.id, state);
    }
    state.seen = this.frame;

    const { gap, x, y } = request;
    const boxAt = (side: number): Rect => {
      const [dx, dy] = SIDES[side]!;
      return {
        x: x + (dx > 0 ? gap : dx < 0 ? -gap - w : -w / 2),
        y: y + (dy > 0 ? gap : dy < 0 ? -gap - h : -h / 2), w, h,
      };
    };
    let found = -1;
    for (let k = 0; k < 4 && found < 0; k++) {
      // Try the side it already has first.
      const side = k === 0 ? state.side : k <= state.side ? k - 1 : k;
      const box = boxAt(side);
      if (inside(box, bounds) && !taken.some((r) => overlap(r, box))) found = side;
    }
    if (found < 0 && request.force) {
      // Overlapping is better than leaving the screen. Take the side that hides the least.
      let least = Infinity;
      for (let k = 0; k < 4; k++) {
        const box = boxAt(k);
        const hidden = taken.reduce((sum, r) => sum + shared(r, box), 0) + (inside(box, bounds) ? 0 : 1e6) - (k === state.side ? 60 : 0);
        if (hidden < least) {
          least = hidden;
          found = k;
        }
      }
    }
    if (found >= 0) state.side = found;
    const box = boxAt(state.side);
    if (fresh) {
      state.ox = box.x - x;
      state.oy = box.y - y;
    }
    state.ox = damp(state.ox, box.x - x, 10, dt);
    state.oy = damp(state.oy, box.y - y, 10, dt);
    state.opacity = damp(state.opacity, found >= 0 ? 1 : 0, 8, dt);
    if (found >= 0) taken.push({ x: box.x - 3, y: box.y - 2, w: box.w + 6, h: box.h + 4 });
    if (state.opacity < 0.02) return;

    let ty = y + state.oy;
    ctx.globalAlpha = state.opacity;
    for (const line of request.lines) {
      const lh = this.lineHeight(line);
      ctx.font = this.font(line);
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(8,11,17,0.8)';
      ctx.lineJoin = 'round';
      ctx.strokeText(line.text, x + state.ox, ty + lh / 2);
      ctx.fillStyle = line.color;
      ctx.fillText(line.text, x + state.ox, ty + lh / 2);
      ty += lh;
    }
    ctx.globalAlpha = 1;
  }

  private font(line: LabelRequest['lines'][number]): string {
    return `${line.bold ? '700 ' : ''}${line.size ?? this.size}px ${FONT}`;
  }

  private lineHeight(line: LabelRequest['lines'][number]): number {
    return (line.size ?? this.size) * 1.3;
  }
}

const inside = (r: Rect, b: Rect): boolean => r.x >= b.x && r.y >= b.y && r.x + r.w <= b.x + b.w && r.y + r.h <= b.y + b.h;
/** Area that two boxes have in common. */
const shared = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
