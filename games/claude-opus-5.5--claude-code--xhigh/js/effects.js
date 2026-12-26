/* Escape-V — cosmetic particles (exhaust, dust, debris, explosions).
 * Particles never touch the physics; they live in world coordinates and
 * drift ballistically for a second or two. */
(function (EV) {
  'use strict';
  const { TAU } = EV.U;
  const MAX = 900;

  const FX = {
    parts: [],
    flashes: [],

    clear() { this.parts.length = 0; this.flashes.length = 0; },

    add(p) {
      if (this.parts.length >= MAX) this.parts.shift();
      this.parts.push(p);
    },

    /** Engine exhaust puffs behind the nozzle. */
    exhaust(x, y, vx, vy, ang, power, dt) {
      const n = Math.random() < power * dt * 40 ? 1 + (Math.random() < power * 0.5 ? 1 : 0) : 0;
      for (let j = 0; j < n; j++) {
        const sp = 25 + 30 * Math.random();
        const a = ang + Math.PI + (Math.random() - 0.5) * 0.35;
        this.add({
          x: x - Math.cos(ang) * 7, y: y - Math.sin(ang) * 7,
          vx: vx + Math.cos(a) * sp, vy: vy + Math.sin(a) * sp,
          life: 0, max: 0.5 + Math.random() * 0.6, size: 0.7, grow: 2.6, kind: 'smoke',
        });
      }
    },

    /** Dust kicked up from a surface. bvx,bvy: body velocity; nx,ny: surface normal. */
    dust(x, y, bvx, bvy, nx, ny, strength, dt) {
      const n = Math.random() < strength * dt * 50 ? 2 : 0;
      for (let j = 0; j < n; j++) {
        const side = Math.random() < 0.5 ? -1 : 1;
        const sp = 8 + 20 * Math.random() * strength;
        this.add({
          x, y,
          vx: bvx + (-ny * side) * sp + nx * sp * 0.3, vy: bvy + (nx * side) * sp + ny * sp * 0.3,
          life: 0, max: 0.8 + Math.random() * 0.8, size: 0.8, grow: 2.2, kind: 'dust',
        });
      }
    },

    /** nx,ny: surface normal when it happened on the ground (debris then sprays upwards). */
    explosion(x, y, vx, vy, nx, ny) {
      const ground = !!(nx || ny);
      const base = ground ? Math.atan2(ny, nx) : 0;
      for (let j = 0; j < 90; j++) {
        const a = ground ? base + (Math.random() - 0.5) * 2.6 : Math.random() * TAU;
        const sp = 4 + Math.random() * Math.random() * 60;
        this.add({ x, y, vx: vx + Math.cos(a) * sp, vy: vy + Math.sin(a) * sp, life: 0, max: 0.8 + Math.random() * 2, size: 0.6 + Math.random() * 1.4, grow: 1.2, kind: j < 60 ? 'fire' : 'debris', spin: Math.random() * 10 });
      }
      this.flashes.push({ x, y, life: 0, max: 0.8, r: 40 });
    },

    impact(x, y, vx, vy, size) {
      for (let j = 0; j < 24; j++) {
        const a = Math.random() * TAU;
        const sp = 3 + Math.random() * 25;
        this.add({ x, y, vx: vx + Math.cos(a) * sp, vy: vy + Math.sin(a) * sp, life: 0, max: 0.8 + Math.random() * 1.5, size: 1 + Math.random() * size * 0.15, grow: 0, kind: 'debris', spin: Math.random() * 10 });
      }
      this.flashes.push({ x, y, life: 0, max: 0.35, r: size * 2 });
    },

    update(dt) {
      const ps = this.parts;
      let w = 0;
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        p.life += dt;
        if (p.life >= p.max) continue;
        p.x += p.vx * dt; p.y += p.vy * dt;
        ps[w++] = p;
      }
      ps.length = w;
      this.flashes = this.flashes.filter((f) => (f.life += dt) < f.max);
    },

    draw(ctx, cam) {
      const s = cam.scale;
      for (const p of this.parts) {
        const k = p.life / p.max;
        const x = cam.sx(p.x), y = cam.sy(p.y);
        if (x < -20 || y < -20 || x > cam.view.x1 + 40 || y > cam.view.y1 + 400) continue;
        const r = Math.max(0.8, (p.size + p.grow * k) * s);
        if (p.kind === 'smoke') ctx.fillStyle = `rgba(${Math.round(255 - 90 * k)},${Math.round(200 - 30 * k)},${Math.round(150 + 25 * k)},${0.32 * (1 - k)})`;
        else if (p.kind === 'dust') ctx.fillStyle = `rgba(190,175,150,${0.5 * (1 - k)})`;
        else if (p.kind === 'fire') ctx.fillStyle = `rgba(255,${Math.round(220 - 160 * k)},${Math.round(120 - 100 * k)},${1 - k})`;
        else ctx.fillStyle = `rgba(200,205,215,${1 - k})`;
        if (p.kind === 'debris') ctx.fillRect(x - r, y - r * 0.4, r * 2, r * 0.8);
        else { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); }
      }
      for (const f of this.flashes) {
        const k = f.life / f.max;
        const x = cam.sx(f.x), y = cam.sy(f.y);
        const r = Math.max(12, f.r * s) * (0.5 + k);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(255,240,200,${0.9 * (1 - k)})`);
        g.addColorStop(1, 'rgba(255,120,40,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      }
    },
  };

  EV.FX = FX;
})(window.EV = window.EV || {});
