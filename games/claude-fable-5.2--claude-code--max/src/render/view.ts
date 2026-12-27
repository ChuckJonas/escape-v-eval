/**
 * The canvas and the world-to-screen transform.
 *
 * Everything is drawn in CSS pixels on a canvas whose backing store matches
 * the device pixel ratio, so lines and text are sharp on any display.
 * The view never rotates: world +y is up on the screen.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class View {
  readonly ctx: CanvasRenderingContext2D;
  /** Size in CSS pixels. */
  width = 1;
  height = 1;
  dpr = 1;
  /** Camera: world point shown at the focus, and pixels per metre. */
  cx = 0;
  cy = 0;
  zoom = 1;
  /** The part of the screen that is free of HUD panels and touch controls. */
  safe: Rect = { x: 0, y: 0, w: 1, h: 1 };
  /** The HUD panels themselves: nothing worth reading is drawn under them. */
  covered: Rect[] = [];

  constructor(readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
  }

  /** Match the canvas to the window. Returns true when the size changed. */
  resize(): boolean {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    if (w === this.width && h === this.height && dpr === this.dpr) return false;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    return true;
  }

  /** Reset the transform to CSS pixels at the start of a frame. */
  begin(): void {
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  /** Screen position of the camera's focus: the middle of the free area. */
  get fx(): number {
    return this.safe.x + this.safe.w / 2;
  }

  get fy(): number {
    return this.safe.y + this.safe.h / 2;
  }

  sx(x: number): number {
    return this.fx + (x - this.cx) * this.zoom;
  }

  sy(y: number): number {
    return this.fy - (y - this.cy) * this.zoom;
  }

  /** World position under a screen point. */
  wx(px: number): number {
    return this.cx + (px - this.fx) / this.zoom;
  }

  wy(py: number): number {
    return this.cy - (py - this.fy) / this.zoom;
  }

  /** Is a circle around a world point at least partly on the screen? */
  visible(x: number, y: number, radius: number): boolean {
    const px = this.sx(x);
    const py = this.sy(y);
    const r = radius * this.zoom;
    return px + r >= 0 && px - r <= this.width && py + r >= 0 && py - r <= this.height;
  }
}
