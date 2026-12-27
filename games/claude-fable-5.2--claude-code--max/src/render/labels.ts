/**
 * Text labels on the canvas, placed so that they do not cover each other.
 *
 * Drawing code adds labels while it paints a frame; `flush` then places them
 * in order of priority.  A label that would overlap a more important one
 * slides along its side of the anchor point, then tries the other sides
 * (see `placesFor`), and is dropped if no place is free.
 */

import { C, font } from './style';
import type { Rect } from './view';

export type Side = 'above' | 'below' | 'left' | 'right';

export interface LabelSpec {
  text: string;
  /** Optional second, smaller line. */
  sub?: string;
  x: number;
  y: number;
  color?: string;
  size?: number;
  bold?: boolean;
  /** Preferred side of the anchor point. */
  side?: Side;
  /**
   * The end of that side with room, when a line runs through the anchor at a
   * slant: -1 left or up, 1 right or down (see `besidePath`).  Default 0: centred.
   */
  slide?: number;
  /** Distance between the anchor point and the text box, pixels. */
  gap?: number;
  /** Higher wins. */
  priority?: number;
  alpha?: number;
  /** Draw on the preferred side even when it overlaps. */
  required?: boolean;
  /** Never move to another side: drop the label instead. */
  fixed?: boolean;
  /**
   * An area this label keeps out of, though other labels may use it:
   * something its anchor wears, like the port on a world.
   */
  avoid?: Rect;
  /** When no place next to the anchor is free, the same places are tried once more this many pixels further out. */
  reach?: number;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A place for a label: a side of its anchor, and where along that side (0 centred, -1 or 1 wholly to one end). */
type Place = readonly [Side, number];

/** The other sides, by preference: the opposite one, then the two across. */
const ORDER: Record<Side, Side[]> = {
  above: ['above', 'below', 'right', 'left'],
  below: ['below', 'above', 'right', 'left'],
  right: ['right', 'left', 'above', 'below'],
  left: ['left', 'right', 'below', 'above'],
};

/**
 * The places a label tries, in order.  Without a preferred end it slides
 * either way along its side before changing sides.  With one (`slide`), a
 * line runs through the anchor at a slant: the room is at that end of the
 * preferred side and at the other end of the opposite side, and the two
 * remaining ends, which lie on the line, come last.
 */
function placesFor(side: Side, slide: number): Place[] {
  const [, opposite, across1, across2] = ORDER[side] as [Side, Side, Side, Side];
  if (slide === 0) return [[side, 0], [side, -1], [side, 1], [opposite, 0], [across1, 0], [across2, 0]];
  return [[side, slide], [side, 0], [opposite, -slide], [opposite, 0], [across1, 0], [across2, 0], [side, -slide], [opposite, slide]];
}

const SIDES: Side[] = ['above', 'below', 'left', 'right'];
/** PLACES[side][slide + 1]: worked out once. */
const PLACES = Object.fromEntries(SIDES.map((side) => [side, [-1, 0, 1].map((slide) => placesFor(side, slide))])) as Record<Side, Place[][]>;
const PINNED = Object.fromEntries(SIDES.map((side) => [side, [[side, 0] as Place]])) as Record<Side, Place[]>;

export class LabelLayer {
  /** All text sizes are multiplied by this (larger on big screens). */
  scale = 1;
  private items: LabelSpec[] = [];
  private placed: Box[] = [];

  add(spec: LabelSpec): void {
    this.items.push(spec);
  }

  /** Keep labels out of a screen area (a HUD element drawn on the canvas). */
  reserve(x: number, y: number, w: number, h: number): void {
    this.placed.push({ x0: x, y0: y, x1: x + w, y1: y + h });
  }

  flush(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    const items = this.items;
    // Required labels first, since nothing can move them; then by priority.
    // The sort is stable: equal labels keep their drawing order.
    const rank = (it: LabelSpec): number => (it.required ? 1000 : 0) + (it.priority ?? 0);
    const order = items.map((_, i) => i).sort((a, b) => rank(items[b]!) - rank(items[a]!) || a - b);
    const placed = this.placed;
    ctx.lineJoin = 'round';
    for (const index of order) {
      const it = items[index]!;
      const size = Math.round((it.size ?? 12) * this.scale);
      const subSize = Math.max(9, size - 2);
      ctx.font = font(size, it.bold);
      let w = ctx.measureText(it.text).width;
      let h = size + 2;
      if (it.sub) {
        ctx.font = font(subSize);
        w = Math.max(w, ctx.measureText(it.sub).width);
        h += subSize + 2;
      }
      const gap = it.gap ?? 8;
      const box = this.place(it, w, h, gap, width, height) ?? (it.reach ? this.place(it, w, h, gap + it.reach, width, height) : null);
      if (!box) continue;
      placed.push(box);

      const alpha = it.alpha ?? 1;
      const cx = (box.x0 + box.x1) / 2;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const line = (text: string, y: number, px: number, bold: boolean | undefined, color: string, a: number): void => {
        ctx.font = font(px, bold);
        ctx.globalAlpha = a * 0.85;
        ctx.lineWidth = 3;
        ctx.strokeStyle = C.bg;
        ctx.strokeText(text, cx, y);
        ctx.globalAlpha = a;
        ctx.fillStyle = color;
        ctx.fillText(text, cx, y);
      };
      line(it.text, box.y0 + 1, size, it.bold, it.color ?? C.text, alpha);
      if (it.sub) line(it.sub, box.y0 + size + 3, subSize, false, C.textDim, alpha);
      ctx.globalAlpha = 1;
    }
    this.items = [];
    this.placed = [];
  }

  /** The first free place for a label of `w` by `h` pixels, `gap` pixels from its anchor; null when there is none. */
  private place(it: LabelSpec, w: number, h: number, gap: number, width: number, height: number): Box | null {
    const preferred = it.side ?? 'above';
    const tries = it.fixed || it.required ? PINNED[preferred] : PLACES[preferred][Math.sign(it.slide ?? 0) + 1]!;
    const own = it.avoid ? { x0: it.avoid.x, y0: it.avoid.y, x1: it.avoid.x + it.avoid.w, y1: it.avoid.y + it.avoid.h } : null;
    for (const [side, slide] of tries) {
      const b = boxFor(side, slide, it.x, it.y, w, h, gap);
      if (b.x1 < 0 || b.y1 < 0 || b.x0 > width || b.y0 > height) continue;
      // Keep the whole text on the screen.  A label beside its anchor
      // would be pushed over the anchor: it goes elsewhere instead.
      const shift = b.x0 < 4 ? 4 - b.x0 : b.x1 > width - 4 ? width - 4 - b.x1 : 0;
      if (shift !== 0 && !it.required && (side === 'left' || side === 'right')) continue;
      b.x0 += shift;
      b.x1 += shift;
      if (it.required) return b;
      if (own && overlaps(b, own)) continue;
      if (!this.placed.some((p) => overlaps(b, p))) return b;
    }
    return null;
  }
}

/** Do two boxes touch, with a little air between them? */
function overlaps(a: Box, b: Box): boolean {
  return a.x0 < b.x1 + 3 && a.x1 > b.x0 - 3 && a.y0 < b.y1 + 1 && a.y1 > b.y0 - 1;
}

/**
 * Where to put the label of the point (x, y) so that it stays off a path
 * running through the point in the direction (dx, dy): out along the normal
 * of the path, on the side that faces away from (cx, cy).
 */
export function besidePath(x: number, y: number, dx: number, dy: number, cx: number, cy: number): { side: Side; slide: number } {
  let nx = -dy;
  let ny = dx;
  if (nx * (cx - x) + ny * (cy - y) > 0) {
    nx = -nx;
    ny = -ny;
  }
  const len = Math.hypot(nx, ny) || 1;
  nx /= len;
  ny /= len;
  // A slanting path leaves room at one end of the side only.
  const lean = (c: number): number => (Math.abs(c) > 0.15 ? Math.sign(c) : 0);
  if (Math.abs(ny) >= Math.abs(nx)) return { side: ny > 0 ? 'below' : 'above', slide: lean(nx) };
  return { side: nx > 0 ? 'right' : 'left', slide: lean(ny) };
}

/**
 * The text box on one side of the anchor (x, y).  `slide` moves it along that
 * side: 0 centred, -1 and 1 so that it lies wholly to one end of the anchor.
 */
function boxFor(side: Side, slide: number, x: number, y: number, w: number, h: number, gap: number): Box {
  if (side === 'above' || side === 'below') {
    const x0 = x - w / 2 + slide * (w / 2 + 2);
    const y0 = side === 'above' ? y - gap - h : y + gap;
    return { x0, y0, x1: x0 + w, y1: y0 + h };
  }
  const x0 = side === 'left' ? x - gap - w : x + gap;
  const y0 = y - h / 2 + slide * (h / 2 + 2);
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}
