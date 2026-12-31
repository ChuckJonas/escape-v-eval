import { FONT } from './palette.ts';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelLine {
  text: string;
  color: string;
  bold?: boolean;
  size: number;
}

/**
 * Places text on the screen so that labels do not cover each other. Labels
 * are placed in order of importance. One that finds no room is left out.
 */
export class Labels {
  private readonly boxes: Box[] = [];
  /** Side on which each label stood last. It stays there while it can. */
  private readonly sides = new Map<string, number>();
  private ctx!: CanvasRenderingContext2D;
  private width = 0;
  private height = 0;

  begin(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    this.ctx = ctx;
    this.width = width;
    this.height = height;
    this.boxes.length = 0;
  }

  /** Keeps labels out of an area, such as a panel. */
  block(x: number, y: number, w: number, h: number): void {
    this.boxes.push({ x, y, w, h });
  }

  /**
   * Draws lines of text next to a point.
   * @param key names the label, so that it keeps its side from frame to frame
   * @param gap distance from the point to the text
   * @param must draw even when it covers something
   */
  place(
    key: string, x: number, y: number, gap: number, lines: LabelLine[], opacity = 1, must = false,
  ): boolean {
    const { ctx } = this;
    const sizes = lines.map((l) => l.size);
    let w = 0;
    lines.forEach((line, i) => {
      ctx.font = this.font(line, sizes[i]!);
      w = Math.max(w, ctx.measureText(line.text).width);
    });
    const h = sizes.reduce((sum, s) => sum + s * 1.32, 0);
    const spots: Box[] = [
      { x: x + gap, y: y - h / 2, w, h },
      { x: x - w / 2, y: y + gap, w, h },
      { x: x - gap - w, y: y - h / 2, w, h },
      { x: x - w / 2, y: y - gap - h, w, h },
    ];
    if (must) {
      // Important labels slide along the edge of the screen before they give up a side.
      for (const s of spots) {
        s.x = Math.min(Math.max(s.x, 6), this.width - w - 6);
        s.y = Math.min(Math.max(s.y, 6), this.height - h - 6);
      }
    }
    const old = this.sides.get(key);
    let side = old !== undefined && this.isFree(spots[old]!) ? old : spots.findIndex((s) => this.isFree(s));
    if (side < 0) {
      if (!must) return false;
      side = old ?? 1;
    }
    this.sides.set(key, side);
    const spot = spots[side]!;
    this.boxes.push(spot);
    this.write(spot, lines, sizes, opacity);
    return true;
  }

  private write(spot: Box, lines: LabelLine[], sizes: number[], opacity: number): void {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    let y = spot.y;
    lines.forEach((line, i) => {
      const size = sizes[i]!;
      ctx.font = this.font(line, size);
      ctx.strokeStyle = 'rgba(8, 11, 19, 0.75)';
      ctx.lineWidth = 3;
      ctx.strokeText(line.text, spot.x, y + size * 0.66);
      ctx.fillStyle = line.color;
      ctx.fillText(line.text, spot.x, y + size * 0.66);
      y += size * 1.32;
    });
    ctx.restore();
  }

  private font(line: LabelLine, size: number): string {
    return `${line.bold ? '700 ' : ''}${size}px ${FONT}`;
  }

  private isFree(a: Box): boolean {
    if (a.x < 4 || a.y < 4 || a.x + a.w > this.width - 4 || a.y + a.h > this.height - 4) return false;
    return !this.boxes.some((b) =>
      a.x < b.x + b.w + 4 && a.x + a.w + 4 > b.x && a.y < b.y + b.h + 2 && a.y + a.h + 2 > b.y);
  }
}
