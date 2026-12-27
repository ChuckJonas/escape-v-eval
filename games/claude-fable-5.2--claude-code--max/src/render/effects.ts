/**
 * Short-lived particles in the world: dust, sparks, wreckage.
 * They are decoration only and never touch the simulation.
 */

import type { View } from './view';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
  /** Drawn as a streak along its motion relative to (bvx, bvy). */
  streak: boolean;
  bvx: number;
  bvy: number;
}

export interface BurstSpec {
  x: number;
  y: number;
  /** Velocity the particles share (that of the ground or the ship). */
  vx: number;
  vy: number;
  count: number;
  speed: number;
  life: number;
  color: string;
  size?: number;
  streak?: boolean;
  /** Direction and half-width of the spray; omit for all directions. */
  angle?: number;
  spread?: number;
}

const LIMIT = 500;

export class Effects {
  private readonly list: Particle[] = [];

  burst(b: BurstSpec): void {
    for (let i = 0; i < b.count && this.list.length < LIMIT; i++) {
      const a = b.angle !== undefined ? b.angle + (Math.random() * 2 - 1) * (b.spread ?? 0.5) : Math.random() * Math.PI * 2;
      const s = b.speed * (0.25 + 0.75 * Math.random());
      this.list.push({
        x: b.x,
        y: b.y,
        vx: b.vx + Math.cos(a) * s,
        vy: b.vy + Math.sin(a) * s,
        age: 0,
        life: b.life * (0.5 + 0.5 * Math.random()),
        size: b.size ?? 1.6,
        color: b.color,
        streak: b.streak ?? false,
        bvx: b.vx,
        bvy: b.vy,
      });
    }
  }

  clear(): void {
    this.list.length = 0;
  }

  /** Advance by `dt` seconds of game time. */
  update(dt: number): void {
    const list = this.list;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i]!;
      p.age += dt;
      if (p.age >= p.life) {
        list[i] = list[list.length - 1]!;
        list.pop();
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  draw(v: View): void {
    const ctx = v.ctx;
    for (const p of this.list) {
      const px = v.sx(p.x);
      const py = v.sy(p.y);
      if (px < -20 || py < -20 || px > v.width + 20 || py > v.height + 20) continue;
      const fade = 1 - p.age / p.life;
      ctx.globalAlpha = fade;
      if (p.streak) {
        const k = 0.09 * v.zoom;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.size;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px - (p.vx - p.bvx) * k, py + (p.vy - p.bvy) * k);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        const s = p.size * (0.6 + 0.8 * (1 - fade));
        ctx.fillRect(px - s / 2, py - s / 2, s, s);
      }
    }
    ctx.globalAlpha = 1;
  }
}
