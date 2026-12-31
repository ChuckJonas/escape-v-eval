import { TAU } from '../core/math.ts';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
}

const LIMIT = 260;

/** Dust, exhaust, and debris, in world coordinates. They are only for show. */
export class Particles {
  private readonly list: Particle[] = [];

  spawn(p: Omit<Particle, 'age'>): void {
    if (this.list.length >= LIMIT) this.list.shift();
    this.list.push({ ...p, age: 0 });
  }

  /** A ring of particles that fly apart around a common velocity. */
  burst(
    x: number, y: number, vx: number, vy: number, count: number, speed: number,
    size: number, life: number, colors: readonly string[],
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const s = speed * (0.25 + Math.random() * 0.9);
      this.spawn({
        x, y, vx: vx + Math.cos(a) * s, vy: vy + Math.sin(a) * s,
        life: life * (0.5 + Math.random() * 0.8), size: size * (0.5 + Math.random()),
        color: colors[i % colors.length]!,
      });
    }
  }

  update(dt: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i]!;
      p.age += dt;
      if (p.age >= p.life) {
        this.list.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  draw(ctx: CanvasRenderingContext2D, toX: (x: number) => number, toY: (y: number) => number, zoom: number): void {
    for (const p of this.list) {
      const t = 1 - p.age / p.life;
      ctx.globalAlpha = t * 0.8;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(toX(p.x), toY(p.y), Math.max(0.6, p.size * zoom * (1.4 - t * 0.6)), 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  clear(): void {
    this.list.length = 0;
  }
}
