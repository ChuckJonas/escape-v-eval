/* Escape-V — world rendering on a 2D canvas: starfield, stars, planets with
 * terrain, stations and sites, hazard zones, belts, the ship with its engine
 * flame and RCS jets, and particles. Retro-technical style: dark field, thin
 * vector strokes, muted fills. Guidance overlays live in guidance.js. */
(function (EV) {
  'use strict';
  const { TAU, clamp } = EV.U;
  const { surfaceR } = EV.Universe;
  const CFG = EV.CFG;

  const COL = {
    bg: '#05080f',
    orbit: 'rgba(140,170,215,0.16)',
    primary: '#5fd4ff',
    secondary: '#ffb547',
    encounter: '#ffe0a0',
    target: '#e892ff',
    ok: '#7dffa0',
    warn: '#ffc04d',
    bad: '#ff5c5c',
    text: '#d4e6ff',
    dim: 'rgba(190,210,240,0.6)',
    faint: 'rgba(190,210,240,0.35)',
  };
  const FONT = '"DejaVu Sans Mono", ui-monospace, Menlo, Consolas, monospace';

  /** Mass shown as 1–5 pips on a log scale (moon ≈ 1, giant ≈ 4, star = 5). */
  function massPips(mu) {
    const n = clamp(Math.round((Math.log10(mu) - 3.6) / 0.9), 1, 5);
    return '●'.repeat(n) + '○'.repeat(5 - n);
  }

  // ------------------------------------------------------------------ ship art
  /** Draws the ship centred at screen (x,y), nose along world angle `ang`, `ppm` px per metre. */
  function drawShip(ctx, x, y, ang, ppm, ship, opts) {
    opts = opts || {};
    const inst = ship.installed;
    const has = (id) => inst.includes(id);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 2 - ang);
    ctx.scale(ppm, ppm);
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(0.12, 1.1 / ppm);
    // ---- main engine flame (local +y is down/aft on the canvas)
    if (ship.power > 0 && !ship.dead) {
      const flick = 0.85 + 0.15 * Math.sin(opts.time * 53) + 0.08 * Math.sin(opts.time * 97);
      const big = has('engine3') ? 1.35 : has('engine2') ? 1.15 : 1;
      const len = (3 + 11 * ship.power) * flick * big;
      const w = (1.1 + 0.7 * ship.power) * big;
      const y0 = 5.4;
      const gr = ctx.createLinearGradient(0, y0, 0, y0 + len);
      gr.addColorStop(0, 'rgba(255,250,225,0.95)');
      gr.addColorStop(0.25, 'rgba(255,196,110,0.85)');
      gr.addColorStop(0.7, 'rgba(255,110,60,0.35)');
      gr.addColorStop(1, 'rgba(255,80,40,0)');
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.moveTo(-w, y0);
      ctx.quadraticCurveTo(-w * 0.9, y0 + len * 0.45, 0, y0 + len);
      ctx.quadraticCurveTo(w * 0.9, y0 + len * 0.45, w, y0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,240,0.9)';
      ctx.beginPath();
      ctx.moveTo(-w * 0.45, y0);
      ctx.quadraticCurveTo(0, y0 + len * 0.45, w * 0.45, y0);
      ctx.fill();
    }
    // ---- RCS jets: CCW torque fires nose-right and tail-left
    const a = ship.alpha / (ship.stats.rcsAccel || 1);
    if (Math.abs(a) > 0.02 && !ship.dead) {
      const L = 1.2 + 2.4 * Math.min(1, Math.abs(a));
      const sgn = a > 0 ? 1 : -1;
      ctx.fillStyle = 'rgba(220,240,255,0.85)';
      jet(ctx, 2.2 * sgn, -3.6, sgn, L);     // nose port
      jet(ctx, -2.3 * sgn, 3.4, -sgn, L);    // tail port
    }
    // ---- legs
    ctx.strokeStyle = '#9fb0c4';
    ctx.lineWidth = Math.max(0.18, (has('struts') ? 1.9 : 1.3) / ppm);
    ctx.beginPath();
    ctx.moveTo(-1.9, 2.6); ctx.lineTo(-3.5, 6);
    ctx.moveTo(1.9, 2.6); ctx.lineTo(3.5, 6);
    ctx.moveTo(-4.3, 6); ctx.lineTo(-2.7, 6);
    ctx.moveTo(2.7, 6); ctx.lineTo(4.3, 6);
    ctx.stroke();
    // ---- side tanks
    const tanks = EV.Upgrades.count(inst, 'tank');
    if (tanks) {
      ctx.fillStyle = '#5d6f86'; ctx.strokeStyle = '#a9bdd6'; ctx.lineWidth = Math.max(0.1, 1 / ppm);
      const h = 2.2 + tanks * 1.1;
      roundRect(ctx, -3.6, 1.6 - h, 1.3, h, 0.6); ctx.fill(); ctx.stroke();
      roundRect(ctx, 2.3, 1.6 - h, 1.3, h, 0.6); ctx.fill(); ctx.stroke();
    }
    // ---- engine bell
    const bell = has('engine3') ? 1.5 : has('engine2') ? 1.25 : 1;
    ctx.fillStyle = has('nozzle') ? '#8c6d4a' : '#4c5563';
    ctx.strokeStyle = '#b4c0cf';
    ctx.lineWidth = Math.max(0.1, 1 / ppm);
    ctx.beginPath();
    ctx.moveTo(-0.8, 3.7); ctx.lineTo(0.8, 3.7);
    ctx.lineTo(1.35 * bell, 5.5); ctx.lineTo(-1.35 * bell, 5.5);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    // ---- hull
    const hullCol = ship.dead ? '#3a3f47' : '#d9dee6';
    const gr = ctx.createLinearGradient(-2.2, 0, 2.2, 0);
    gr.addColorStop(0, '#8d97a6'); gr.addColorStop(0.45, hullCol); gr.addColorStop(1, '#7d8796');
    ctx.fillStyle = gr;
    ctx.strokeStyle = '#eef3fa';
    ctx.beginPath();
    ctx.moveTo(-2.1, 3.8);
    ctx.lineTo(-2.1, -2.0);
    ctx.quadraticCurveTo(-2.0, -4.6, 0, -6);
    ctx.quadraticCurveTo(2.0, -4.6, 2.1, -2.0);
    ctx.lineTo(2.1, 3.8);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    // bands and details
    if (has('heat')) { ctx.fillStyle = '#d8a647'; ctx.beginPath(); ctx.moveTo(-1.2, -4.9); ctx.quadraticCurveTo(0, -6.4, 1.2, -4.9); ctx.quadraticCurveTo(0, -5.4, -1.2, -4.9); ctx.fill(); }
    if (has('rad')) { ctx.fillStyle = '#6f7682'; ctx.fillRect(-2.1, 0.6, 4.2, 1.0); }
    if (has('cryo')) { ctx.fillStyle = '#7fd0ff'; ctx.fillRect(-2.1, -1.2, 4.2, 0.45); }
    const armor = EV.Upgrades.count(inst, 'armor');
    if (armor) {
      ctx.strokeStyle = '#7b8594'; ctx.lineWidth = Math.max(0.1, 0.9 / ppm);
      for (let j = 0; j < armor + 1; j++) { ctx.beginPath(); ctx.moveTo(-2.1, 2.9 - j * 1.1); ctx.lineTo(2.1, 2.9 - j * 1.1); ctx.stroke(); }
    }
    ctx.fillStyle = '#c44b3c';
    ctx.fillRect(-2.1, 2.8, 4.2, 0.6);
    // window
    ctx.fillStyle = ship.dead ? '#222' : '#1d3a55';
    ctx.strokeStyle = '#9fd8ff';
    ctx.beginPath(); ctx.arc(0, -2.4, 0.95, 0, TAU); ctx.fill(); ctx.stroke();
    if (has('computer')) { ctx.strokeStyle = '#cfd8e3'; ctx.beginPath(); ctx.moveTo(0.9, -4.3); ctx.lineTo(1.9, -6.6); ctx.stroke(); }
    if (has('scanner')) { ctx.strokeStyle = '#cfd8e3'; ctx.beginPath(); ctx.arc(-2.6, -2.8, 0.9, -0.6, 2.2); ctx.stroke(); }
    // RCS port nubs
    ctx.fillStyle = '#5b6573';
    ctx.fillRect(-2.5, -3.9, 0.4, 0.7); ctx.fillRect(2.1, -3.9, 0.4, 0.7);
    ctx.fillRect(-2.5, 3.0, 0.4, 0.7); ctx.fillRect(2.1, 3.0, 0.4, 0.7);
    // heat glow
    if (ship.heat > 1 && !ship.dead) {
      ctx.fillStyle = `rgba(255,90,30,${clamp((ship.heat - 1) * 0.35, 0, 0.55)})`;
      ctx.beginPath(); ctx.ellipse(0, 0, 3.4, 7, 0, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }
  function jet(ctx, x, y, dir, L) {
    ctx.beginPath();
    ctx.moveTo(x, y - 0.35);
    ctx.lineTo(x + dir * L, y - 0.7);
    ctx.lineTo(x + dir * L, y + 0.7);
    ctx.lineTo(x, y + 0.35);
    ctx.closePath();
    ctx.fill();
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /** A small chevron used when the ship is too small to draw. */
  function drawShipMarker(ctx, x, y, ang, col) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 2 - ang);
    ctx.fillStyle = col || '#ffffff';
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -8); ctx.lineTo(5.5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5.5, 6);
    ctx.closePath(); ctx.stroke(); ctx.fill();
    ctx.restore();
  }

  // ------------------------------------------------------------------ renderer
  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.w = 1; this.h = 1; this.dpr = 1;
      this.stars = null;
      this.spotCache = new Map();
    }

    resize(w, h, dpr) {
      this.w = w; this.h = h; this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      this.buildStarfield();
    }

    buildStarfield() {
      const c = document.createElement('canvas');
      c.width = this.canvas.width; c.height = this.canvas.height;
      const g = c.getContext('2d');
      const rng = new EV.U.RNG(777);
      g.fillStyle = COL.bg;
      g.fillRect(0, 0, c.width, c.height);
      // faint nebula wash
      for (let j = 0; j < 4; j++) {
        const x = rng.range(0, c.width), y = rng.range(0, c.height), r = rng.range(0.3, 0.7) * Math.max(c.width, c.height);
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        const hue = rng.pick(['40,60,110', '70,40,100', '30,80,100']);
        gr.addColorStop(0, `rgba(${hue},0.10)`); gr.addColorStop(1, `rgba(${hue},0)`);
        g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height);
      }
      const n = Math.round((c.width * c.height) / (2600 * this.dpr));
      for (let j = 0; j < n; j++) {
        const b = Math.pow(rng.next(), 3);
        const s = (0.5 + b * 1.3) * this.dpr;
        const tint = rng.pick(['255,255,255', '200,220,255', '255,230,200', '220,200,255']);
        g.fillStyle = `rgba(${tint},${0.25 + 0.7 * b})`;
        g.fillRect(rng.range(0, c.width), rng.range(0, c.height), s, s);
      }
      this.stars = c;
    }

    /** Main world pass. g = game render snapshot (see Game.renderState). */
    draw(g) {
      const ctx = this.ctx;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.stars, 0, 0);
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const cam = g.cam;
      this.cam = cam;
      const sys = g.sys;
      this.drawEdge(g);
      this.drawHazardZones(g);
      this.drawOrbits(g);
      this.drawBelts(g);
      for (const b of sys.bodies) this.drawBody(g, b);
      for (const b of sys.bodies) this.drawSurfaceThings(g, b);
      this.drawObjects(g);
    }

    vis(x, y, r) {
      return x + r > -50 && x - r < this.w + 50 && y + r > -50 && y - r < this.h + 50;
    }

    /** Circle that stays crisp even when its radius is millions of pixels. */
    circlePath(x, y, r) {
      const ctx = this.ctx;
      if (r < 30000) { ctx.arc(x, y, r, 0, TAU); return; }
      const mx = this.w / 2, my = this.h / 2;
      const d = Math.hypot(mx - x, my - y);
      if (Math.abs(d - r) > Math.hypot(this.w, this.h)) return;
      const c = Math.atan2(my - y, mx - x);
      const span = (Math.hypot(this.w, this.h) / r) * 1.2;
      const N = 64;
      for (let j = 0; j <= N; j++) {
        const a = c - span + (2 * span * j) / N;
        const px = x + r * Math.cos(a), py = y + r * Math.sin(a);
        if (j === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
    }

    drawEdge(g) {
      const ctx = this.ctx, cam = g.cam;
      const r = g.sys.edgeR * cam.scale;
      if (r > this.w * 3) return;
      ctx.save();
      ctx.strokeStyle = 'rgba(150,180,255,0.18)';
      ctx.setLineDash([3, 9]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      this.circlePath(cam.sx(0), cam.sy(0), r);
      ctx.stroke();
      ctx.restore();
    }

    drawHazardZones(g) {
      const ctx = this.ctx, cam = g.cam, s = cam.scale, P = g.P;
      for (const i of g.sys.stars) {
        const b = g.sys.bodies[i];
        const x = cam.sx(P.x[i]), y = cam.sy(P.y[i]);
        const hr = b.heatR * s;
        if (hr > 4 && this.vis(x, y, hr)) {
          const gr = ctx.createRadialGradient(x, y, b.R * s, x, y, hr);
          gr.addColorStop(0, 'rgba(255,120,40,0.16)');
          gr.addColorStop(1, 'rgba(255,120,40,0.02)');
          ctx.fillStyle = gr;
          ctx.beginPath(); this.circlePath(x, y, hr); ctx.fill();
          ctx.save();
          ctx.strokeStyle = 'rgba(255,140,60,0.5)';
          ctx.setLineDash([6, 6]);
          ctx.beginPath(); this.circlePath(x, y, hr); ctx.stroke();
          ctx.restore();
        }
        if (b.beam) this.drawBeam(g, b, x, y);
        if (b.disk) this.drawDisk(g, b, x, y);
      }
      for (const i of g.sys.planets) {
        const b = g.sys.bodies[i];
        if (!b.radBelt) continue;
        const x = cam.sx(P.x[i]), y = cam.sy(P.y[i]);
        const r1 = b.radBelt.r1 * s, r2 = b.radBelt.r2 * s;
        if (r2 < 3 || !this.vis(x, y, r2)) continue;
        ctx.save();
        ctx.fillStyle = 'rgba(170,110,255,0.09)';
        ctx.beginPath(); ctx.arc(x, y, r2, 0, TAU); ctx.arc(x, y, r1, 0, TAU, true); ctx.fill();
        ctx.strokeStyle = 'rgba(190,140,255,0.35)';
        ctx.setLineDash([2, 6]);
        ctx.beginPath(); ctx.arc(x, y, r2, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, r1, 0, TAU); ctx.stroke();
        ctx.restore();
      }
    }

    drawBeam(g, b, x, y) {
      const ctx = this.ctx;
      const L = g.sys.edgeR * g.cam.scale;
      const a0 = b.beam.omega * g.t;
      ctx.save();
      for (const off of [0, Math.PI]) {
        const a = a0 + off;
        const gr = ctx.createRadialGradient(x, y, 0, x, y, L);
        gr.addColorStop(0, 'rgba(200,170,255,0.45)');
        gr.addColorStop(1, 'rgba(200,170,255,0.03)');
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.arc(x, y, L, -(a + b.beam.width), -(a - b.beam.width));
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    drawDisk(g, b, x, y) {
      const ctx = this.ctx, s = g.cam.scale;
      const r1 = b.disk.r1 * s, r2 = b.disk.r2 * s;
      if (r2 < 2) return;
      const gr = ctx.createRadialGradient(x, y, r1, x, y, r2);
      gr.addColorStop(0, 'rgba(255,220,160,0.85)');
      gr.addColorStop(0.3, 'rgba(255,150,70,0.5)');
      gr.addColorStop(1, 'rgba(200,70,40,0)');
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(x, y, r2, 0, TAU); ctx.arc(x, y, r1, 0, TAU, true); ctx.fill();
    }

    drawOrbits(g) {
      const ctx = this.ctx, cam = g.cam, s = cam.scale, P = g.P, sys = g.sys;
      ctx.save();
      ctx.lineWidth = 1;
      for (const b of sys.bodies) {
        if (b.dist <= 0) continue;
        const px = b.parent >= 0 ? P.x[b.parent] : 0;
        const py = b.parent >= 0 ? P.y[b.parent] : 0;
        const r = b.dist * s;
        if (r < 6) continue;
        const isTarget = g.targetBody === b.i;
        ctx.strokeStyle = isTarget ? 'rgba(232,146,255,0.35)' : b.kind === 'star' ? 'rgba(255,200,140,0.18)' : COL.orbit;
        ctx.beginPath();
        this.circlePath(cam.sx(px), cam.sy(py), r);
        ctx.stroke();
      }
      ctx.restore();
    }

    drawBelts(g) {
      const ctx = this.ctx, cam = g.cam, s = cam.scale;
      for (const belt of g.sys.belts) {
        const rot = belt.omega * g.t;
        const cx = cam.sx(0), cy = cam.sy(0);
        if (belt.r2 * s > 8) {
          ctx.fillStyle = 'rgba(160,150,130,0.05)';
          ctx.beginPath(); this.circlePath(cx, cy, belt.r2 * s); ctx.fill();
        }
        ctx.fillStyle = '#8a8172';
        ctx.strokeStyle = '#b9ae9a';
        ctx.lineWidth = 1;
        for (const r of belt.rocks) {
          if (!r.alive) continue;
          const a = r.ang + rot;
          const x = cx + r.r * Math.cos(a) * s, y = cy - r.r * Math.sin(a) * s;
          const rr = Math.max(1.1, r.size * s);
          if (!this.vis(x, y, rr)) continue;
          if (rr < 3) { ctx.fillRect(x - rr / 2, y - rr / 2, rr, rr); continue; }
          ctx.beginPath();
          for (let j = 0; j < 7; j++) {
            const aa = (j / 7) * TAU + r.spin * g.t * 0.3;
            const k = 0.75 + 0.25 * Math.sin(r.shape * 0.37 + j * 2.1);
            const qx = x + Math.cos(aa) * rr * k, qy = y + Math.sin(aa) * rr * k;
            if (j === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
          }
          ctx.closePath(); ctx.fill(); ctx.stroke();
        }
      }
    }

    lightDir(g, b) {
      // direction from the body toward the brightest star
      const P = g.P;
      const s = g.sys.stars[0];
      const dx = P.x[s] - P.x[b.i], dy = P.y[s] - P.y[b.i];
      const d = Math.hypot(dx, dy) || 1;
      return { x: dx / d, y: dy / d };
    }

    drawBody(g, b) {
      const ctx = this.ctx, cam = g.cam, s = cam.scale;
      const x = cam.sx(g.P.x[b.i]), y = cam.sy(g.P.y[b.i]);
      const r = b.R * s;
      if (b.kind === 'star') return this.drawStar(g, b, x, y, r);
      if (!this.vis(x, y, Math.max(r * (b.rings ? 2 : 1.15), 4))) return;
      if (r < 2.2) {
        ctx.fillStyle = b.colors[2];
        ctx.beginPath(); ctx.arc(x, y, 2.2, 0, TAU); ctx.fill();
        return;
      }
      const L = this.lightDir(g, b);
      const lx = x + L.x * r * 0.55, ly = y - L.y * r * 0.55;
      const gr = ctx.createRadialGradient(lx, ly, r * 0.05, x - L.x * r * 0.2, y + L.y * r * 0.2, r * 1.25);
      gr.addColorStop(0, b.colors[2]);
      gr.addColorStop(0.45, b.colors[0]);
      gr.addColorStop(1, b.colors[1]);
      if (b.rings) this.drawRings(b, x, y, s, true);
      // atmosphere
      if (b.atmo && r > 6) {
        const ag = ctx.createRadialGradient(x, y, r * 0.98, x, y, r * 1.12);
        ag.addColorStop(0, b.atmo + '55'); ag.addColorStop(1, b.atmo + '00');
        ctx.fillStyle = ag;
        ctx.beginPath(); ctx.arc(x, y, r * 1.12, 0, TAU); ctx.fill();
      }
      ctx.fillStyle = gr;
      ctx.strokeStyle = b.colors[2];
      ctx.lineWidth = 1;
      if (b.terrain && r > 220) {
        this.terrainPath(g, b, x, y, s);
        ctx.fill();
        ctx.save();
        ctx.clip();
        this.drawSpots(b, x, y, r);
        ctx.restore();
        ctx.strokeStyle = 'rgba(230,240,255,0.55)';
        ctx.lineWidth = 1.2;
        this.terrainPath(g, b, x, y, s, true);
        ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
        if (b.gas) this.drawBands(b, x, y, r, L);
        else if (r > 5) { ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip(); this.drawSpots(b, x, y, r); ctx.restore(); }
        ctx.strokeStyle = 'rgba(230,240,255,0.35)';
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
      }
      if (b.rings) this.drawRings(b, x, y, s, false);
      if (b.hot && r > 8) {
        ctx.strokeStyle = 'rgba(255,110,50,0.35)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, r + 1, 0, TAU); ctx.stroke();
      }
    }

    /** Surface outline over the visible arc (closed through the centre unless openOnly). */
    terrainPath(g, b, x, y, s, openOnly) {
      const ctx = this.ctx, cam = g.cam;
      const bx = g.P.x[b.i], by = g.P.y[b.i];
      const d = Math.hypot(cam.cx - bx, cam.cy - by);
      const hd = Math.hypot(this.w, this.h) / 2 / s;
      const c = Math.atan2(cam.cy - by, cam.cx - bx);
      const R = b.R;
      const arg = (d * d + R * R - hd * hd) / (2 * Math.max(d, 1e-6) * R);
      const span = arg <= -1 ? Math.PI : Math.min(Math.PI, Math.acos(clamp(arg, -1, 1)) * 1.15 + 0.02);
      const n = clamp(Math.round((span * R * s) / 3), 24, 1400);
      ctx.beginPath();
      for (let j = 0; j <= n; j++) {
        const a = c - span + (2 * span * j) / n;
        const rr = surfaceR(b, a) * s;
        const px = x + rr * Math.cos(a), py = y - rr * Math.sin(a);
        if (j === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      if (!openOnly) {
        if (span < Math.PI) ctx.lineTo(x, y);
        ctx.closePath();
      }
    }

    drawSpots(b, x, y, r) {
      let spots = this.spotCache.get(b);
      if (!spots) {
        const rng = new EV.U.RNG(Math.floor(b.R * 1000 + b.i * 7));
        spots = [];
        const n = b.kind === 'moon' ? 14 : 9;
        for (let j = 0; j < n; j++) spots.push({ a: rng.range(0, TAU), d: Math.sqrt(rng.next()) * 0.85, s: rng.range(0.05, b.kind === 'moon' ? 0.2 : 0.3), o: rng.range(0.08, 0.2) });
        this.spotCache.set(b, spots);
      }
      const ctx = this.ctx;
      const fade = 1 - EV.U.smoothstep(300, 900, r);
      if (fade <= 0) return;
      ctx.globalAlpha = fade;
      for (const sp of spots) {
        ctx.fillStyle = b.type === 'ocean' ? `rgba(120,150,90,${sp.o * 2})` : `rgba(0,0,0,${sp.o})`;
        ctx.beginPath();
        ctx.arc(x + Math.cos(sp.a) * sp.d * r, y + Math.sin(sp.a) * sp.d * r, sp.s * r, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    drawBands(b, x, y, r, L) {
      const ctx = this.ctx;
      ctx.save();
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip();
      for (const band of b.bands) {
        ctx.fillStyle = band.c;
        ctx.globalAlpha = band.a;
        ctx.fillRect(x - r, y + band.y * r - band.h * r / 2, 2 * r, band.h * r);
      }
      ctx.globalAlpha = 1;
      const sh = ctx.createRadialGradient(x + L.x * r * 0.5, y - L.y * r * 0.5, r * 0.2, x, y, r * 1.2);
      sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.55)');
      ctx.fillStyle = sh;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      ctx.restore();
    }

    drawRings(b, x, y, s, back) {
      if (back) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = b.rings.color;
      ctx.globalAlpha = 0.25;
      const r1 = b.rings.r1 * s, r2 = b.rings.r2 * s;
      ctx.lineWidth = Math.max(1, (r2 - r1) * 0.5);
      ctx.beginPath(); ctx.arc(x, y, (r1 + r2) / 2, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 0.4; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x, y, r1, 0, TAU); ctx.stroke();
      ctx.restore();
    }

    drawStar(g, b, x, y, r) {
      const ctx = this.ctx;
      const glowR = Math.max(r * 3.2, 14);
      if (!this.vis(x, y, glowR)) return;
      if (b.type === 'blackhole') {
        ctx.fillStyle = '#000';
        ctx.beginPath(); ctx.arc(x, y, Math.max(r, 3), 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(255,210,160,0.9)';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, Math.max(r * 1.5, 4), 0, TAU); ctx.stroke();
        return;
      }
      const gr = ctx.createRadialGradient(x, y, Math.max(1, r * 0.6), x, y, glowR);
      gr.addColorStop(0, b.glow + 'aa');
      gr.addColorStop(0.35, b.glow + '33');
      gr.addColorStop(1, b.glow + '00');
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(x, y, glowR, 0, TAU); ctx.fill();
      ctx.fillStyle = b.colors[0];
      ctx.beginPath(); ctx.arc(x, y, Math.max(r, 3), 0, TAU); ctx.fill();
      if (r > 20) {
        // retro granulation rings
        ctx.strokeStyle = 'rgba(255,255,255,0.25)';
        ctx.lineWidth = 1;
        for (let j = 1; j <= 3; j++) { ctx.beginPath(); ctx.arc(x, y, r * (1 - j * 0.18), 0, TAU); ctx.stroke(); }
      }
    }

    /** Stations, pads and mission sites on a body's surface. */
    drawSurfaceThings(g, b) {
      if (!b.landable) return;
      const s = g.cam.scale;
      const r = b.R * s;
      if (r < 10) return;
      const cam = g.cam;
      const bx = g.P.x[b.i], by = g.P.y[b.i];
      for (const si of b.stations) {
        const st = g.sys.stations[si];
        this.drawPad(g, b, bx, by, st.ang, s, 'station', st, g.targetStation === si);
      }
      for (const sid of b.sites) {
        const site = g.sys.sites[sid];
        if (!g.activeSites.has(sid)) continue;
        this.drawPad(g, b, bx, by, site.ang, s, g.activeSites.get(sid), site, g.targetSite === sid);
      }
      void cam;
    }

    drawPad(g, b, bx, by, ang, s, kind, obj, isTarget) {
      const ctx = this.ctx, cam = g.cam;
      const rr = surfaceR(b, ang);
      const wx = bx + rr * Math.cos(ang), wy = by + rr * Math.sin(ang);
      const x = cam.sx(wx), y = cam.sy(wy);
      if (!this.vis(x, y, 60 * s + 10)) return;
      const blink = (Math.sin(g.t * 4 + ang * 10) > 0.2);
      if (s < 0.35) {
        // marker only
        ctx.fillStyle = kind === 'station' ? '#9fe8ff' : kind === 'relay' ? COL.target : COL.warn;
        ctx.save();
        ctx.translate(x, y); ctx.rotate(Math.PI / 4);
        ctx.fillRect(-3, -3, 6, 6);
        ctx.restore();
        return;
      }
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 2 - ang);
      ctx.scale(s, s);
      ctx.lineWidth = 1.2 / s;
      if (kind === 'station') {
        // pad
        ctx.fillStyle = '#39414c';
        ctx.fillRect(-26, -1.2, 52, 2.4);
        ctx.fillStyle = blink ? '#7dffa0' : '#2f6d44';
        for (let j = -24; j <= 24; j += 8) ctx.fillRect(j - 0.6, -1.8, 1.2, 0.8);
        // tower + dome
        ctx.fillStyle = '#56606e'; ctx.strokeStyle = '#b8c6d8';
        ctx.fillRect(30, -22, 6, 22); ctx.strokeRect(30, -22, 6, 22);
        ctx.beginPath(); ctx.arc(46, 0, 9, Math.PI, 0); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#ffd27a';
        for (let j = 0; j < 3; j++) ctx.fillRect(31.5, -19 + j * 6, 3, 2);
        ctx.fillStyle = blink ? '#ff6050' : '#552020';
        ctx.beginPath(); ctx.arc(33, -24, 1.4, 0, TAU); ctx.fill();
        ctx.strokeStyle = '#b8c6d8';
        ctx.beginPath(); ctx.moveTo(-32, 0); ctx.lineTo(-32, -10); ctx.lineTo(-38, -12); ctx.stroke();
      } else if (kind === 'relay') {
        ctx.strokeStyle = '#e8c8ff';
        ctx.beginPath(); ctx.moveTo(-5, 0); ctx.lineTo(0, -18); ctx.lineTo(5, 0); ctx.moveTo(-3, -7); ctx.lineTo(3, -7); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, -20, 4, Math.PI * 0.1, Math.PI * 0.9, true); ctx.stroke();
        ctx.fillStyle = blink ? COL.target : '#553366';
        ctx.beginPath(); ctx.arc(0, -19, 1.6, 0, TAU); ctx.fill();
      } else if (kind === 'wreck') {
        ctx.fillStyle = '#5a5f66'; ctx.strokeStyle = '#a0a6ae';
        ctx.rotate(1.1);
        ctx.fillRect(-2, -10, 4.4, 9); ctx.strokeRect(-2, -10, 4.4, 9);
        ctx.rotate(-1.1);
        ctx.fillStyle = blink ? COL.warn : '#5a4520';
        ctx.beginPath(); ctx.arc(-6, -3, 1.3, 0, TAU); ctx.fill();
      } else {
        // survey beacon
        ctx.strokeStyle = '#ffd27a';
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -12); ctx.stroke();
        ctx.fillStyle = '#ffd27a';
        ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(6, -10); ctx.lineTo(0, -8); ctx.fill();
        ctx.fillStyle = blink ? COL.warn : '#5a4520';
        ctx.beginPath(); ctx.arc(0, -13, 1.4, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(255,210,122,0.4)';
        ctx.setLineDash([2, 2]);
        ctx.beginPath(); ctx.moveTo(-20, 0.5); ctx.lineTo(20, 0.5); ctx.stroke();
      }
      ctx.restore();
      if (isTarget) {
        // landing zone: the stretch of surface that counts as "at" this place
        const half = CFG.LANDING.siteRadius / b.R;
        ctx.strokeStyle = COL.target;
        ctx.globalAlpha = 0.75;
        ctx.lineWidth = 2;
        ctx.beginPath();
        const n = 16;
        for (let j = 0; j <= n; j++) {
          const a = ang - half + (2 * half * j) / n;
          const r2 = surfaceR(b, a) + 1.5 / s;
          const px = cam.sx(bx + r2 * Math.cos(a)), py = cam.sy(by + r2 * Math.sin(a));
          if (j === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
        // end ticks
        for (const a of [ang - half, ang + half]) {
          const r2 = surfaceR(b, a);
          const ca = Math.cos(a), sa = Math.sin(a);
          ctx.beginPath();
          ctx.moveTo(cam.sx(bx + r2 * ca), cam.sy(by + r2 * sa));
          ctx.lineTo(cam.sx(bx + r2 * ca) + ca * 8, cam.sy(by + r2 * sa) - sa * 8);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }

    /** Derelicts and other free-flying mission objects. */
    drawObjects(g) {
      const ctx = this.ctx, cam = g.cam;
      for (const o of g.objects) {
        const x = cam.sx(o.x), y = cam.sy(o.y);
        if (!this.vis(x, y, 20)) continue;
        const s = cam.scale;
        if (s * 8 < 6) {
          ctx.strokeStyle = COL.warn; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.rect(x - 3.5, y - 3.5, 7, 7); ctx.stroke();
          continue;
        }
        ctx.save();
        ctx.translate(x, y); ctx.rotate(g.t * 0.4 + o.spin); ctx.scale(s, s);
        ctx.fillStyle = '#6b6f62'; ctx.strokeStyle = '#d8d0a8'; ctx.lineWidth = 1 / s;
        ctx.fillRect(-4, -3, 8, 6); ctx.strokeRect(-4, -3, 8, 6);
        ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(-9, 0); ctx.moveTo(4, 0); ctx.lineTo(9, 0); ctx.stroke();
        ctx.fillStyle = (Math.sin(g.t * 5) > 0) ? COL.warn : '#5a4520';
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
      }
    }

    /** Ship, particles; called after guidance paths so the ship sits on top. */
    drawShipLayer(g) {
      const ctx = this.ctx, cam = g.cam;
      const x = cam.sx(g.shipX), y = cam.sy(g.shipY);
      EV.FX.draw(ctx, cam, g.t);
      if (g.ship.dead && g.deadTime > 0.15) {
        if (g.ship.wreck && !g.ship.wreck.gone) this.drawWreck(g, x, y);
        return;
      }
      const ppm = cam.scale;
      if (EV.CFG.SHIP.length * ppm >= 10) drawShip(ctx, x, y, g.shipAngle, ppm, g.ship, { time: g.realTime });
      else {
        drawShipMarker(ctx, x, y, g.shipAngle, '#ffffff');
        if (g.ship.power > 0) {
          ctx.fillStyle = 'rgba(255,170,80,0.9)';
          const a = g.shipAngle + Math.PI;
          ctx.beginPath(); ctx.arc(x + Math.cos(a) * 9, y - Math.sin(a) * 9, 2.5 + g.ship.power * 2, 0, TAU); ctx.fill();
        }
      }
    }

    /** What is left after a crash: scattered hull plates and a thin smoke trail. */
    drawWreck(g, x, y) {
      const ctx = this.ctx, s = Math.max(g.cam.scale, 0.6);
      const w = g.ship.wreck;
      const up = w.ang;
      const ux = Math.cos(up), uy = -Math.sin(up), tx = -uy, ty = ux;
      ctx.save();
      for (let j = 0; j < 7; j++) {
        const off = ((j * 37) % 11 - 5) * 2.2 * s;
        const px = x + tx * off - ux * 2 * s, py = y + ty * off - uy * 2 * s;
        ctx.save();
        ctx.translate(px, py); ctx.rotate(j * 1.7);
        ctx.fillStyle = j % 3 === 0 ? '#c64a3c' : '#8a929e';
        ctx.fillRect(-1.6 * s, -0.7 * s, 3.2 * s, 1.4 * s);
        ctx.restore();
      }
      // smoke curling up from the crash site
      for (let j = 0; j < 6; j++) {
        const k = ((g.realTime * 0.4 + j / 6) % 1);
        const h = k * 26 * s;
        const wob = Math.sin(g.realTime * 1.3 + j) * 3 * s * k;
        ctx.fillStyle = `rgba(120,120,128,${0.35 * (1 - k)})`;
        ctx.beginPath(); ctx.arc(x + ux * h + tx * wob, y + uy * h + ty * wob, (1.5 + 4 * k) * s, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }

    /** The little fuel drone that flies in when called. */
    drawDrone(g, d) {
      const ctx = this.ctx, cam = g.cam;
      let k;
      if (d.t < d.arrive) k = 1 - Math.pow(Math.min(1, d.t / d.arrive), 0.6);
      else k = Math.max(0, (d.t - d.arrive - 2) / 4);
      const wx = g.shipX + 14 + d.ox * k, wy = g.shipY + 6 + d.oy * k;
      const x = cam.sx(wx), y = cam.sy(wy);
      const s = Math.max(cam.scale, 0.8);
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = '#c9b46a'; ctx.strokeStyle = '#fff3c0'; ctx.lineWidth = 1;
      ctx.fillRect(-3 * s, -2 * s, 6 * s, 4 * s); ctx.strokeRect(-3 * s, -2 * s, 6 * s, 4 * s);
      ctx.fillStyle = Math.sin(g.realTime * 9) > 0 ? '#7dffa0' : '#245a35';
      ctx.beginPath(); ctx.arc(0, -2.6 * s, Math.max(1.2, 0.8 * s), 0, TAU); ctx.fill();
      if (d.t >= d.arrive && d.t < d.arrive + 2) {
        ctx.strokeStyle = 'rgba(125,255,160,0.6)'; ctx.setLineDash([2, 2]);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(cam.sx(g.shipX) - x, cam.sy(g.shipY) - y); ctx.stroke();
      }
      ctx.restore();
    }

    /** Interstellar cruise: streaking stars and a tiny star map. */
    drawCruise(c, time) {
      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.fillStyle = '#020309';
      ctx.fillRect(0, 0, this.w, this.h);
      const cx = this.w / 2, cy = this.h * 0.42;
      const k = Math.min(1, c.t / c.dur);
      const speed = Math.sin(Math.PI * Math.min(1, k * 1.05)) * 0.9 + 0.1;
      if (!this.streaks) {
        const rng = new EV.U.RNG(99);
        this.streaks = Array.from({ length: 260 }, () => ({ a: rng.range(0, TAU), d: rng.range(0, 1), s: rng.range(0.3, 1) }));
      }
      ctx.lineCap = 'round';
      const maxR = Math.hypot(this.w, this.h) / 2;
      for (const st of this.streaks) {
        st.d = (st.d + 0.004 * st.s * (0.3 + speed * 3)) % 1;
        const r0 = Math.pow(st.d, 2) * maxR;
        const r1 = r0 * (1 + 0.04 + speed * 0.25 * st.s);
        ctx.strokeStyle = `rgba(${200 + 55 * st.s},${210 + 30 * st.s},255,${0.2 + 0.7 * st.d})`;
        ctx.lineWidth = 0.6 + st.d * 1.6;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(st.a) * r0, cy + Math.sin(st.a) * r0);
        ctx.lineTo(cx + Math.cos(st.a) * r1, cy + Math.sin(st.a) * r1);
        ctx.stroke();
      }
      // star map strip
      const y = this.h * 0.78, x0 = this.w * 0.2, x1 = this.w * 0.8;
      ctx.strokeStyle = 'rgba(232,146,255,0.5)';
      ctx.setLineDash([4, 6]);
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      ctx.setLineDash([]);
      const col = (t) => EV.Universe.STAR_TYPES[t].glow;
      ctx.fillStyle = col(c.from.type); ctx.beginPath(); ctx.arc(x0, y, 6, 0, TAU); ctx.fill();
      ctx.fillStyle = col(c.to.type); ctx.beginPath(); ctx.arc(x1, y, 7, 0, TAU); ctx.fill();
      drawShipMarker(ctx, x0 + (x1 - x0) * k, y - 16, 0, '#ffffff');
      void time;
    }

    /** Body names with mass pips. */
    drawLabels(g) {
      const ctx = this.ctx, cam = g.cam, s = cam.scale;
      ctx.font = `11px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const b of g.sys.bodies) {
        const x = cam.sx(g.P.x[b.i]), y = cam.sy(g.P.y[b.i]);
        const r = Math.max(b.R * s, b.kind === 'star' ? 4 : 2.2);
        if (!this.vis(x, y, r)) continue;
        if (b.kind === 'moon' && b.dist * s < 26) continue;
        if (r > this.h * 0.6) continue;
        const ly = y + r + 5;
        ctx.fillStyle = g.targetBody === b.i ? COL.target : 'rgba(210,225,250,0.85)';
        ctx.fillText(b.name.toUpperCase(), x, ly);
        ctx.fillStyle = 'rgba(210,225,250,0.5)';
        ctx.fillText(massPips(b.mu), x, ly + 13);
      }
    }
  }

  EV.Render = { Renderer, drawShip, drawShipMarker, COL, FONT, massPips };
})(window.EV = window.EV || {});
