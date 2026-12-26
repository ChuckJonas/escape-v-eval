/** Exhaust, dust, and wreckage. Particles only decorate; they never touch the physics. */
import { TAU } from '../core/math.ts';
import type { Camera } from './camera.ts';
import { C, alpha } from './palette.ts';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  grow: number;
  color: string;
  /** Wreckage is drawn as a spinning line. */
  shard: boolean;
  spin: number;
}

const LIMIT = 420;

export class Particles {
  private list: Particle[] = [];
  private rings: { x: number; y: number; vx: number; vy: number; age: number }[] = [];
  /** Camera shake in pixels. */
  shake = 0;

  spawn(p: Partial<Particle> & Pick<Particle, 'x' | 'y' | 'vx' | 'vy'>): void {
    if (this.list.length >= LIMIT) this.list.shift();
    this.list.push({ age: 0, life: 0.6, size: 1, grow: 2, color: '#ffb65c', shard: false, spin: 0, ...p });
  }

  /** `vx`, `vy` is the motion of the place where it happens. */
  explode(x: number, y: number, vx: number, vy: number): void {
    for (let k = 0; k < 46; k++) {
      const a = Math.random() * TAU;
      const v = 8 + Math.random() * 46;
      this.spawn({
        x, y, vx: vx + Math.cos(a) * v, vy: vy + Math.sin(a) * v, life: 1.2 + Math.random() * 2.4,
        size: 0.8 + Math.random() * 2, grow: 0, shard: true, spin: (Math.random() - 0.5) * 12,
        color: [C.ink, C.mailRed, C.mailBlue, C.risky][k % 4]!,
      });
    }
    for (let k = 0; k < 40; k++) {
      const a = Math.random() * TAU;
      const v = Math.random() * 26;
      this.spawn({ x, y, vx: vx + Math.cos(a) * v, vy: vy + Math.sin(a) * v, life: 0.5 + Math.random(), size: 2 + Math.random() * 3, grow: 9, color: k % 2 ? '#ffb65c' : '#ff7a45' });
    }
    this.rings.push({ x, y, vx, vy, age: 0 });
    this.shake = 16;
  }

  update(dt: number): void {
    for (const p of this.list) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.size += p.grow * dt;
    }
    this.list = this.list.filter((p) => p.age < p.life);
    for (const r of this.rings) {
      r.age += dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
    }
    this.rings = this.rings.filter((r) => r.age < 1.6);
    this.shake *= Math.exp(-5 * dt);
  }

  draw(ctx: CanvasRenderingContext2D, camera: Camera): void {
    for (const p of this.list) {
      const f = 1 - p.age / p.life;
      const x = camera.sx(p.x);
      const y = camera.sy(p.y);
      const r = Math.max(0.6, p.size * camera.scale);
      if (p.shard) {
        const a = p.spin * p.age;
        ctx.strokeStyle = alpha(p.color, f);
        ctx.lineWidth = Math.max(1, 0.5 * camera.scale);
        ctx.beginPath();
        ctx.moveTo(x - Math.cos(a) * r, y - Math.sin(a) * r);
        ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        ctx.stroke();
      } else {
        ctx.fillStyle = alpha(p.color, f * f * 0.5);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.fill();
      }
    }
    for (const r of this.rings) {
      const f = r.age / 1.6;
      ctx.strokeStyle = alpha(C.ink, (1 - f) * 0.8);
      ctx.lineWidth = 2 * (1 - f) + 0.5;
      ctx.beginPath();
      ctx.arc(camera.sx(r.x), camera.sy(r.y), 150 * Math.sqrt(f) * Math.max(camera.scale, 0.5), 0, TAU);
      ctx.stroke();
    }
  }
}
