// Short-lived effects: dust, sparks and wreckage, the tow drone, the jump and
// the tint that warns of a hostile environment.

import { TAU } from '../core/math.js';
import { C, label, circle, alpha } from './theme.js';

/** Particles live in the frame of a body, so they travel along with it. */
export class Effects {
  constructor() {
    this.particles = [];
    this.flash = 0;
    this.arrival = 0;
  }

  clear() {
    this.particles.length = 0;
    this.flash = 0;
    this.arrival = 0;
  }

  /** Spawns particles around the ship. */
  burst(game, count, { speed = 20, life = 1, size = 1.5, colour = C.white, lift = 0, offset = 0 } = {}) {
    const m = game.ship.motion;
    const d = Math.hypot(m.x, m.y) || 1;
    const ux = m.x / d;
    const uy = m.y / d;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const s = speed * (0.3 + Math.random());
      this.particles.push({
        ref: m.ref,
        x: m.x - ux * offset + (Math.random() - 0.5) * 3,
        y: m.y - uy * offset + (Math.random() - 0.5) * 3,
        vx: m.vx + Math.cos(a) * s + ux * lift,
        vy: m.vy + Math.sin(a) * s + uy * lift,
        life: life * (0.5 + Math.random()),
        age: 0,
        size: size * (0.6 + Math.random() * 0.8),
        colour,
      });
    }
  }

  dust(game) {
    this.burst(game, 18, { speed: 9, life: 0.8, size: 1.4, colour: '#b9ab96', offset: 6 });
  }

  explode(game) {
    this.burst(game, 70, { speed: 45, life: 1.8, size: 1.6, colour: '#ffb454' });
    this.burst(game, 40, { speed: 18, life: 2.2, size: 2.4, colour: '#ff5f6d' });
    this.burst(game, 24, { speed: 28, life: 2.4, size: 1.2, colour: '#e8eef8' });
    this.flash = 1;
  }

  update(dt) {
    this.flash = Math.max(0, this.flash - dt * 2.5);
    this.arrival = Math.max(0, this.arrival - dt * 1.4);
    const list = this.particles;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += dt;
      if (p.age > p.life) {
        list.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  draw(ctx, camera, state) {
    for (const p of this.particles) {
      const x = camera.sx(state.eph.x[p.ref] + p.x);
      const y = camera.sy(state.eph.y[p.ref] + p.y);
      ctx.globalAlpha = 1 - p.age / p.life;
      ctx.fillStyle = p.colour;
      const size = Math.max(1.2, p.size * Math.min(camera.zoom, 3));
      ctx.fillRect(x - size / 2, y - size / 2, size, size);
    }
    ctx.globalAlpha = 1;
  }
}

/** Gus's tow drone on its way with a can of fuel. */
export function drawTow(ctx, camera, game, state, time) {
  const offset = game.encounters.towOffset();
  if (!offset) return;
  const x = camera.sx(state.x) + offset.x * camera.zoom;
  const y = camera.sy(state.y) - offset.y * camera.zoom;
  if (offset.f > 0.75) {
    ctx.strokeStyle = alpha(C.amber, 0.7);
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(camera.sx(state.x), camera.sy(state.y));
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#c9a46a';
  ctx.fillRect(-9, -5, 18, 10);
  ctx.fillStyle = '#5d4a2c';
  ctx.fillRect(-13, -2, 4, 4);
  ctx.fillRect(9, -2, 4, 4);
  ctx.fillStyle = Math.sin(time * 9) > 0 ? C.red : C.amber;
  circle(ctx, 0, -8, 2.5);
  ctx.fill();
  ctx.restore();
  label(ctx, 'GUS', x, y + 14, C.amber, 'center', 10);
}

/** Streaks while the drive runs; a flash on the way out. */
export function drawJump(ctx, camera, progress) {
  const { w, h } = camera;
  const cx = w / 2;
  const cy = h / 2;
  const reach = Math.hypot(cx, cy);
  const power = Math.sin(Math.min(1, progress) * Math.PI);
  ctx.fillStyle = `rgba(4, 7, 18, ${0.85 * Math.min(1, progress * 4)})`;
  ctx.fillRect(0, 0, w, h);
  ctx.lineWidth = 2;
  for (let i = 0; i < 150; i++) {
    const a = i * 2.39996;
    const f = (((i * 0.6180339) % 1) + progress * 2.2) % 1;
    const r0 = reach * f * f;
    const r1 = r0 + reach * 0.22 * power * f;
    ctx.strokeStyle = i % 5 ? `rgba(190, 220, 255, ${f * power})` : `rgba(255, 190, 110, ${f * power})`;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }
  if (progress > 0.85) {
    ctx.fillStyle = `rgba(220, 235, 255, ${(progress - 0.85) / 0.15})`;
    ctx.fillRect(0, 0, w, h);
  }
}

/** Colours the edges of the screen when something is cooking the hull. */
export function drawHazardTint(ctx, camera, hazard, time) {
  const { heat, aero, radiation, tidal } = hazard;
  const total = heat + aero + radiation + tidal;
  if (total <= 0.05) return;
  const colour = tidal >= radiation && tidal >= heat + aero ? '#ff5f6d' : radiation >= heat + aero ? '#b06eff' : '#ff8a3c';
  const strength = Math.min(0.6, 0.18 + total * 0.03) * (0.8 + 0.2 * Math.sin(time * 7));
  const { w, h } = camera;
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) / 2);
  g.addColorStop(0, alpha(colour, 0));
  g.addColorStop(1, alpha(colour, strength));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}
