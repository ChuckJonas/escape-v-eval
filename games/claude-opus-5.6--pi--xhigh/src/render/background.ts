import { hashSeed, Rng } from '../core/rng.ts';
import type { Camera } from './camera.ts';
import { COLORS } from './palette.ts';

interface StarLayer {
  /** Pixels that the layer moves per metre of camera motion. */
  parallax: number;
  size: number;
  alpha: number;
  stars: Array<{ x: number; y: number; tint: string }>;
}

const TILE = 640;
const TINTS = ['#ffffff', '#ffe9c9', '#cfe4ff', '#ffd9c2'];

/** The far sky, and a grid that shows motion through empty space. */
export class Background {
  private readonly layers: StarLayer[];

  constructor(seed: number) {
    const rng = new Rng(hashSeed(seed, 'sky'));
    const layer = (parallax: number, size: number, alpha: number, count: number): StarLayer => ({
      parallax, size, alpha,
      stars: Array.from({ length: count }, () => ({
        x: rng.range(0, TILE), y: rng.range(0, TILE), tint: rng.pick(TINTS),
      })),
    });
    this.layers = [layer(0.004, 0.9, 0.4, 70), layer(0.01, 1.2, 0.55, 34), layer(0.022, 1.7, 0.8, 12)];
  }

  draw(ctx: CanvasRenderingContext2D, camera: Camera): void {
    const { width, height } = camera;
    const sky = ctx.createRadialGradient(
      width / 2, height * 0.45, 0, width / 2, height * 0.45, Math.hypot(width, height) * 0.62,
    );
    sky.addColorStop(0, COLORS.space);
    sky.addColorStop(1, COLORS.spaceDeep);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    for (const layer of this.layers) {
      const shiftX = -camera.x * layer.parallax;
      const shiftY = -camera.y * layer.parallax;
      const startX = (((shiftX % TILE) + TILE) % TILE) - TILE;
      const startY = (((shiftY % TILE) + TILE) % TILE) - TILE;
      ctx.globalAlpha = layer.alpha;
      for (let tx = startX; tx < width; tx += TILE) {
        for (let ty = startY; ty < height; ty += TILE) {
          for (const star of layer.stars) {
            const x = tx + star.x;
            const y = ty + star.y;
            if (x < -2 || y < -2 || x > width + 2 || y > height + 2) continue;
            ctx.fillStyle = star.tint;
            ctx.fillRect(x, y, layer.size, layer.size);
          }
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Grid lines at the two scales that suit the zoom. They fade into each other. */
  drawGrid(ctx: CanvasRenderingContext2D, camera: Camera): void {
    const ideal = 110 / camera.zoom;
    const exponent = Math.log(ideal) / Math.log(5);
    const base = Math.floor(exponent);
    const t = exponent - base;
    this.gridLines(ctx, camera, 5 ** base, 0.075 * (1 - t));
    this.gridLines(ctx, camera, 5 ** (base + 1), 0.075);
  }

  private gridLines(ctx: CanvasRenderingContext2D, camera: Camera, spacing: number, strength: number): void {
    if (strength < 0.004) return;
    const { width, height, zoom } = camera;
    const px = spacing * zoom;
    const originX = camera.toScreenX(Math.floor((camera.x - width / zoom) / spacing) * spacing);
    const originY = camera.toScreenY(Math.floor((camera.y - height / zoom) / spacing) * spacing);
    ctx.beginPath();
    for (let x = originX; x < width; x += px) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = originY; y < height; y += px) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.strokeStyle = `rgba(${COLORS.grid}, ${strength.toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}
