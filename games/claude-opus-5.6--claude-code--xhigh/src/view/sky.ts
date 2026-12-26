/** Background: stars, and dust that shows how fast the ship moves. */
import { clamp } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import type { Camera } from './camera.ts';
import { C, alpha } from './palette.ts';

interface SkyStar {
  x: number;
  y: number;
  size: number;
  shade: string;
  depth: number;
}

interface Mote {
  x: number;
  y: number;
}

const TILE = 900;

export class Sky {
  private stars: SkyStar[] = [];
  private motes: Mote[] = [];
  private gradient: { key: string; fill: CanvasGradient } | null = null;

  constructor(seed: number) {
    const rng = new Rng(seed);
    for (let k = 0; k < 210; k++) {
      const depth = rng.range(0.2, 1);
      const tint = rng.weighted([[C.ink, 6], ['#a9c8ee', 2], ['#f2b98a', 1.5]] as const);
      this.stars.push({
        x: rng.range(0, TILE), y: rng.range(0, TILE), depth,
        size: rng.chance(0.08) ? 1.7 : rng.range(0.6, 1.2), shade: alpha(tint, 0.18 + depth * 0.5),
      });
    }
    for (let k = 0; k < 70; k++) this.motes.push({ x: rng.next(), y: rng.next() });
  }

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, camera: Camera): void {
    const key = `${w}x${h}`;
    if (this.gradient?.key !== key) {
      const fill = ctx.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.5, Math.hypot(w, h) * 0.62);
      fill.addColorStop(0, '#0f1620');
      fill.addColorStop(0.6, '#0a0f17');
      fill.addColorStop(1, '#06080d');
      this.gradient = { key, fill };
    }
    ctx.fillStyle = this.gradient.fill;
    ctx.fillRect(0, 0, w, h);
    for (const star of this.stars) {
      // Far stars drift a little, whatever the zoom.
      const shift = 0.004 + star.depth * 0.012;
      const x0 = mod(star.x - camera.x * shift, TILE);
      const y0 = mod(star.y - camera.y * shift, TILE);
      ctx.fillStyle = star.shade;
      for (let x = x0; x < w; x += TILE) {
        for (let y = y0; y < h; y += TILE) ctx.fillRect(x, y, star.size, star.size);
      }
    }
  }

  /** Streaks of dust. `vx`, `vy` is the ship's speed in its current frame. */
  drawDust(ctx: CanvasRenderingContext2D, w: number, h: number, scale: number, vx: number, vy: number, dt: number): void {
    const px = vx * scale;
    const py = vy * scale;
    const speed = Math.hypot(px, py);
    const strength = clamp((speed - 14) / 160, 0, 1) * 0.4;
    for (const mote of this.motes) {
      mote.x = mod(mote.x - (px * dt) / w, 1);
      mote.y = mod(mote.y - (py * dt) / h, 1);
    }
    if (strength <= 0.01) return;
    const length = clamp(speed * 0.045, 2, 60) / speed;
    ctx.strokeStyle = alpha(C.steel, strength);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const mote of this.motes) {
      const x = mote.x * w;
      const y = mote.y * h;
      ctx.moveTo(x, y);
      ctx.lineTo(x + px * length, y + py * length);
    }
    ctx.stroke();
  }
}

const mod = (v: number, n: number): number => ((v % n) + n) % n;
