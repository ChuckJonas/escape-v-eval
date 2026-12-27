/**
 * What lies behind the world: distant stars and a faint survey grid.
 *
 * The grid is fixed in the world, so it shows the motion of the view and its
 * scale.  Its spacing follows the zoom in powers of ten and fades between
 * levels, so it never pops.
 */

import { smoothstep } from '../core/math';
import { Rng } from '../core/rng';
import type { View } from './view';

interface Star {
  x: number;
  y: number;
  size: number;
  alpha: number;
  phase: number;
}

export class Backdrop {
  private readonly stars: Star[] = [];

  constructor(seed: number) {
    const rng = new Rng(seed ^ 0x2545f491);
    for (let i = 0; i < 260; i++) {
      const bright = rng.next();
      this.stars.push({
        x: rng.next(),
        y: rng.next(),
        size: bright > 0.94 ? 1.6 : bright > 0.7 ? 1.1 : 0.8,
        alpha: 0.18 + 0.5 * bright * bright,
        phase: rng.range(0, 6.28),
      });
    }
  }

  draw(v: View, time: number): void {
    const ctx = v.ctx;
    const tile = Math.max(v.width, v.height, 600);
    // Far stars drift a little with the view, for a sense of travel.
    const shiftX = -v.cx * 0.012;
    const shiftY = v.cy * 0.012;
    ctx.fillStyle = '#cfe0f0';
    for (const s of this.stars) {
      const x = (((s.x * tile + shiftX) % tile) + tile) % tile;
      const y = (((s.y * tile + shiftY) % tile) + tile) % tile;
      if (x > v.width || y > v.height) continue;
      ctx.globalAlpha = s.alpha * (0.85 + 0.15 * Math.sin(time * 0.7 + s.phase));
      ctx.fillRect(x, y, s.size, s.size);
    }
    ctx.globalAlpha = 1;
    this.grid(v);
  }

  private grid(v: View): void {
    const ctx = v.ctx;
    const level = Math.ceil(Math.log10(70 / v.zoom));
    for (let k = 0; k < 2; k++) {
      const spacing = Math.pow(10, level + k);
      const px = spacing * v.zoom;
      const alpha = 0.13 * smoothstep(70, 220, px);
      if (alpha < 0.005) continue;
      ctx.strokeStyle = `rgba(130, 170, 210, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const x0 = Math.floor(v.wx(0) / spacing) * spacing;
      const y0 = Math.floor(v.wy(v.height) / spacing) * spacing;
      for (let x = x0; v.sx(x) < v.width + 4; x += spacing) {
        const sx = Math.round(v.sx(x)) + 0.5;
        for (let y = y0; v.sy(y) > -4; y += spacing) {
          // Finer marks coincide with coarser ones: draw each only once.
          if (k === 0 && isMultiple(x, spacing * 10) && isMultiple(y, spacing * 10)) continue;
          const sy = Math.round(v.sy(y)) + 0.5;
          ctx.moveTo(sx - 3, sy);
          ctx.lineTo(sx + 3, sy);
          ctx.moveTo(sx, sy - 3);
          ctx.lineTo(sx, sy + 3);
        }
      }
      ctx.stroke();
    }
  }
}

function isMultiple(value: number, of: number): boolean {
  const q = value / of;
  return Math.abs(q - Math.round(q)) < 1e-6;
}
