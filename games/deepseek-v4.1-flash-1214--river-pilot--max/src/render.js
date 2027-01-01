// Canvas renderer: the live flight view, guidance overlays, close-view inset
// and the star-system chart. All world coordinates are kilometres with y up;
// the camera projects them into CSS pixels (canvas scaled by devicePixelRatio).
import { TAU, clamp, lerp, wrapAngle, fmt, fmtDist, fmtTime, makeRng } from './math.js';
import { getBodyState, sampleOrbit, orbitElements } from './physics.js';
import { massInfo } from './universe.js';

const COL = {
  cream: '#f2e8d5',
  muted: '#8797ad',
  amber: '#ffc66d',
  teal: '#6fe3cc',
  orange: '#ff8a5c',
  red: '#ff5d6c',
  safe: '#8fe388',
  ink: '#070c15',
};

const UI_FONT = '"Space Grotesk", "Segoe UI", system-ui, sans-serif';
const MONO_FONT = '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';

function setFont(ctx, weight, px, family = MONO_FONT, spacing = '0px') {
  ctx.font = `${weight} ${px}px ${family}`;
  try { ctx.letterSpacing = spacing; } catch { /* older engines */ }
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function rgba(hex, a) {
  if (!hex) return `rgba(242,232,213,${a})`;
  if (hex.startsWith('rgb')) return hex;
  let h = hex.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function hexToRgb(hex) {
  const h = (hex || '#f2e8d5').replace('#', '');
  const n = parseInt(h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------------------------------------------------------------------------
// Procedural body sprites (cached per body object)
// ---------------------------------------------------------------------------
const spriteCache = new WeakMap();

function bodyBaseColor(body) {
  if (body.kind === 'star' || body.kind === 'blackhole') return (body.color && body.color.mid) || '#ffc66d';
  if (body.palette) return body.palette.base;
  if (body.color) return body.color.base;
  return '#8b8f99';
}

function makePlanetSprite(body, rPix) {
  const pal = body.palette || { base: '#8b8f99', dark: '#565b68', light: '#c2c4ca' };
  const isGas = body.kind === 'gas';
  const hasRing = isGas && body.ring;
  const pad = Math.ceil(rPix * (hasRing ? 0.62 : 0.08)) + 2;
  const dim = Math.ceil((rPix + pad) * 2);
  const cv = document.createElement('canvas');
  cv.width = dim; cv.height = dim;
  const g = cv.getContext('2d');
  const cx = rPix + pad, cy = rPix + pad;
  const rng = makeRng((body.seed || 7) * 2654435761);

  // --- ring (behind + over, drawn to read as a tilted ring) ---
  const drawRing = () => {
    g.save();
    g.translate(cx, cy);
    g.rotate(-0.32);
    g.scale(1, 0.3);
    for (let k = 0; k < 7; k++) {
      const rr = rPix * (1.32 + k * 0.08);
      g.beginPath();
      g.arc(0, 0, rr, 0, TAU);
      g.strokeStyle = rgba(k % 2 ? pal.light : pal.base, k === 3 ? 0.1 : 0.28 + rng.next() * 0.14);
      g.lineWidth = rPix * 0.055;
      g.stroke();
    }
    g.restore();
  };
  if (hasRing) drawRing();

  // --- disc ---
  g.save();
  g.beginPath();
  g.arc(cx, cy, rPix, 0, TAU);
  g.clip();
  const bg = g.createRadialGradient(cx - rPix * 0.32, cy - rPix * 0.34, rPix * 0.08, cx, cy, rPix * 1.12);
  bg.addColorStop(0, pal.light);
  bg.addColorStop(0.45, pal.base);
  bg.addColorStop(1, pal.dark);
  g.fillStyle = bg;
  g.fillRect(cx - rPix, cy - rPix, rPix * 2, rPix * 2);

  if (isGas) {
    // Wavy cloud bands.
    for (let i = 0; i < 11; i++) {
      const yy = cy - rPix + ((i + 0.5) / 11) * rPix * 2;
      const hh = rPix * (0.05 + rng.next() * 0.1);
      g.beginPath();
      g.moveTo(cx - rPix * 1.1, yy);
      for (let x = -rPix * 1.1; x <= rPix * 1.1; x += rPix * 0.22) {
        g.lineTo(x + cx, yy + Math.sin((x / rPix) * 3.6 + i * 1.9) * rPix * 0.045 + rng.range(-1, 1) * rPix * 0.02);
      }
      g.strokeStyle = rgba(i % 3 === 0 ? pal.light : i % 3 === 1 ? pal.dark : pal.base, 0.34 + rng.next() * 0.2);
      g.lineWidth = hh;
      g.stroke();
    }
    // Great spot.
    g.save();
    g.translate(cx + rPix * (rng.range(0.12, 0.34)), cy + rPix * rng.range(-0.12, 0.22));
    g.rotate(-0.2);
    g.beginPath();
    g.ellipse(0, 0, rPix * 0.2, rPix * 0.11, 0, 0, TAU);
    g.fillStyle = rgba(pal.light, 0.5);
    g.fill();
    g.beginPath();
    g.ellipse(0, 0, rPix * 0.11, rPix * 0.055, 0, 0, TAU);
    g.fillStyle = rgba(pal.dark, 0.5);
    g.fill();
    g.restore();
  } else {
    // Continents / maria.
    const blobs = body.kind === 'moon' ? 4 : 6;
    for (let i = 0; i < blobs; i++) {
      const a = rng.range(0, TAU);
      const d = rng.range(0, rPix * 0.68);
      const bx = cx + Math.cos(a) * d;
      const by = cy + Math.sin(a) * d;
      const br = rPix * rng.range(0.22, 0.44);
      const col = body.kind === 'moon' ? pal.dark : rng.chance(0.55) ? pal.light : pal.dark;
      g.beginPath();
      g.ellipse(bx, by, br * rng.range(0.8, 1.5), br * rng.range(0.55, 1.0), rng.range(0, TAU), 0, TAU);
      g.fillStyle = rgba(col, body.kind === 'moon' ? 0.3 : 0.42);
      g.fill();
    }
    // Craters.
    const craters = body.kind === 'moon' ? 18 : 8;
    for (let i = 0; i < craters; i++) {
      const a = rng.range(0, TAU);
      const d = Math.sqrt(rng.next()) * rPix * 0.86;
      const cr = rPix * rng.range(0.035, 0.1);
      g.beginPath();
      g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, cr, 0, TAU);
      g.fillStyle = rgba(pal.dark, 0.42);
      g.fill();
      g.beginPath();
      g.arc(cx + Math.cos(a) * d - cr * 0.25, cy + Math.sin(a) * d - cr * 0.25, cr * 0.75, 0, Math.PI * 1.2);
      g.strokeStyle = rgba(pal.light, 0.34);
      g.lineWidth = Math.max(0.7, cr * 0.25);
      g.stroke();
    }
    // Polar cap on some worlds.
    if (!body.scorched && rng.chance(body.kind === 'moon' ? 0.2 : 0.55)) {
      g.beginPath();
      g.ellipse(cx, cy - rPix * 0.98, rPix * 0.72, rPix * 0.26, 0, 0, TAU);
      g.fillStyle = rgba(pal.light, 0.45);
      g.fill();
    }
    if (body.scorched) {
      // Lava cracks.
      for (let i = 0; i < 6; i++) {
        g.beginPath();
        let px = cx + rng.range(-0.8, 0.8) * rPix;
        let py = cy + rng.range(-0.8, 0.8) * rPix;
        g.moveTo(px, py);
        for (let k = 0; k < 4; k++) {
          px += rng.range(-0.25, 0.25) * rPix;
          py += rng.range(-0.25, 0.25) * rPix;
          g.lineTo(px, py);
        }
        g.strokeStyle = 'rgba(255,150,80,0.5)';
        g.lineWidth = rPix * 0.03;
        g.stroke();
      }
    }
  }
  // Fine grain.
  for (let i = 0; i < 70; i++) {
    const a = rng.range(0, TAU);
    const d = Math.sqrt(rng.next()) * rPix;
    g.fillStyle = rgba(rng.chance(0.5) ? '#ffffff' : '#000000', 0.06);
    g.fillRect(cx + Math.cos(a) * d, cy + Math.sin(a) * d, 1.3, 1.3);
  }
  g.restore();

  // Limb darkening ring.
  g.beginPath();
  g.arc(cx, cy, rPix - 0.6, 0, TAU);
  g.strokeStyle = rgba(pal.dark, 0.75);
  g.lineWidth = Math.max(1, rPix * 0.035);
  g.stroke();

  if (hasRing) {
    g.save();
    g.beginPath();
    g.rect(cx - (rPix + pad), cy, (rPix + pad) * 2, rPix + pad);
    g.clip();
    drawRing();
    g.restore();
  }
  return { canvas: cv, rPix, pad, kind: 'planet' };
}

function makeBodySprite(body) {
  if (spriteCache.has(body)) return spriteCache.get(body);
  let sp = null;
  if (body.kind === 'planet' || body.kind === 'moon' || body.kind === 'gas') {
    const rPix = body.kind === 'gas' ? 128 : body.kind === 'moon' ? 80 : 112;
    sp = makePlanetSprite(body, rPix);
  }
  if (sp) spriteCache.set(body, sp);
  return sp;
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

export class Renderer {
  constructor(viewCanvas, mapCanvas) {
    this.canvas = viewCanvas;
    this.ctx = viewCanvas.getContext('2d');
    this.mapCanvas = mapCanvas;
    this.mapCtx = mapCanvas.getContext('2d');
    this.w = 1; this.h = 1; this.dpr = 1;
    this.sys = null;
    this.starSeed = 1;
    this.starsFar = [];
    this.starsNear = [];
    this.nebula = null;
    this.orbitCache = new WeakMap();
  }

  resize(w, h, dpr) {
    this.w = Math.max(1, w); this.h = Math.max(1, h); this.dpr = dpr || 1;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this._buildBackdrop();
  }

  setSystem(sys) {
    if (this.sys === sys) return;
    this.sys = sys;
    this.starSeed = sys.seed || 1;
    this.orbitCache = new WeakMap();
    this._buildBackdrop();
  }

  _buildBackdrop() {
    const { w, h } = this;
    const rng = makeRng((this.starSeed || 1) * 97 + 13);
    const area = (w * h) / (1920 * 1080);
    const nFar = Math.round(clamp(170 * Math.sqrt(Math.max(0.25, area)), 70, 260));
    const nNear = Math.round(clamp(46 * Math.sqrt(Math.max(0.25, area)), 22, 70));
    this.starsFar = [];
    for (let i = 0; i < nFar; i++) {
      this.starsFar.push({
        x: rng.next() * w, y: rng.next() * h,
        s: rng.range(0.55, 1.35), a: rng.range(0.25, 0.72),
        tw: rng.range(0.4, 1.6), ph: rng.range(0, TAU),
        c: rng.chance(0.14) ? '#a9c9ff' : rng.chance(0.14) ? '#ffd9a0' : '#f2e8d5',
      });
    }
    this.starsNear = [];
    for (let i = 0; i < nNear; i++) {
      this.starsNear.push({
        x: rng.next() * w, y: rng.next() * h,
        s: rng.range(1.2, 2.3), a: rng.range(0.5, 0.9),
        tw: rng.range(0.25, 0.8), ph: rng.range(0, TAU),
        c: rng.chance(0.22) ? '#a9c9ff' : rng.chance(0.2) ? '#ffd9a0' : '#f7efe0',
      });
    }
    // Soft nebula patches behind everything (screen space, calm and faint).
    try {
      const cv = document.createElement('canvas');
      cv.width = Math.max(2, Math.round(w * 0.5)); cv.height = Math.max(2, Math.round(h * 0.5));
      const g = cv.getContext('2d');
      const cols = ['26,62,96', '64,46,96', '18,74,82', '92,58,42'];
      for (let i = 0; i < 4; i++) {
        const cx = rng.range(0.08, 0.92) * cv.width;
        const cy = rng.range(0.1, 0.9) * cv.height;
        const rr = rng.range(0.3, 0.62) * Math.max(cv.width, cv.height);
        const grad = g.createRadialGradient(cx, cy, 0, cx, cy, rr);
        grad.addColorStop(0, `rgba(${cols[i]},0.20)`);
        grad.addColorStop(0.55, `rgba(${cols[i]},0.07)`);
        grad.addColorStop(1, `rgba(${cols[i]},0)`);
        g.fillStyle = grad;
        g.fillRect(0, 0, cv.width, cv.height);
      }
      this.nebula = cv;
    } catch {
      this.nebula = null;
    }
  }

  _orbitSamples(orbit) {
    let pts = this.orbitCache.get(orbit);
    if (!pts) {
      const raw = sampleOrbit(orbit, 110);
      pts = new Float64Array(raw.length * 2);
      for (let i = 0; i < raw.length; i++) { pts[i * 2] = raw[i].x; pts[i * 2 + 1] = raw[i].y; }
      this.orbitCache.set(orbit, pts);
    }
    return pts;
  }

  // =========================================================================
  // Main render
  // =========================================================================
  render(game) {
    const ctx = this.ctx;
    const { w, h, dpr } = this;
    const now = game.now; // real seconds
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);
    if (!game.sys) return;

    if (this.sys !== game.sys) this.setSystem(game.sys);
    const sys = game.sys;
    const cam = game.cam;
    const view = game.view;
    const px = view.px; // safe rect centre in screen px
    const scale = cam.scale;
    const cache = new Map();
    const t = game.t;

    const sxOf = (x) => px.x + (x - cam.x) * scale;
    const syOf = (y) => px.y - (y - cam.y) * scale;

    // ----- backdrop -----
    this._drawBackdrop(ctx, cam, now);

    // World clip is the whole canvas; HUD sits on top via DOM.
    const viewRect = { x0: 0, y0: 0, x1: w, y1: h, w, h };

    // body states at time t (shared cache)
    const states = new Map();
    const stateOf = (b) => getBodyState(sys, b, t, states);

    // ----- orbit guides -----
    this._drawOrbits(ctx, game, cam, px, states, stateOf, t, sxOf, syOf, viewRect, !!game.showSystem);

    // ----- hazard zone rings -----
    this._labelObstacles = [];
    this._drawHazardRings(ctx, game, stateOf, sxOf, syOf, scale, !!game.showSystem);

    // ----- bodies -----
    const drawList = sys.bodies;
    const shipScreen = { x: sxOf(game.ship.x), y: syOf(game.ship.y) };
    for (const b of drawList) {
      const st = stateOf(b);
      const bx = sxOf(st.pos.x), by = syOf(st.pos.y);
      const sr = b.radius * scale;
      if (!b.debris) {
        const margin = Math.max(sr * 3.2, 90) + (b.kind === 'star' ? b.radius * scale * 5 : 0);
        if (bx < -margin || bx > w + margin || by < -margin || by > h + margin) continue;
      } else {
        if (bx < -12 || bx > w + 12 || by < -12 || by > h + 12) continue;
      }
      this._drawBody(ctx, game, b, bx, by, sr, st, t, now, states, scale);
    }

    // ----- guidance -----
    this._drawGuidance(ctx, game, cam, px, scale, sxOf, syOf, states, t, now, shipScreen);

    // ----- ship -----
    if (game.screen !== 'title') {
      const ship = game.ship;
      if (ship.alive) {
        const st = game.stats;
        const pxPerKm = scale;
        const near = game.nearestState;
        const alt = near ? near.altitude : 999;
        drawShip(ctx, shipScreen.x, shipScreen.y, pxPerKm, ship.angle, {
          power: ship.engineFiring ? ship.power : 0,
          rcsL: ship.rcsL, rcsR: ship.rcsR,
          struts: alt < 2.2 || (ship.landed && ship.landedOn),
          now, flick: now * 43 + 1.7, compact: true,
          landed: ship.landed, ship,
        });
        // Ship locator dot when very tiny.
        if (pxPerKm * 2.6 < 7) {
          ctx.save();
          ctx.fillStyle = COL.cream;
          ctx.beginPath(); ctx.arc(shipScreen.x, shipScreen.y, 3.3, 0, TAU); ctx.fill();
          ctx.strokeStyle = 'rgba(7,12,21,0.85)'; ctx.lineWidth = 1.4; ctx.stroke();
          ctx.restore();
        }
      }
    }

    // ----- markers, labels, warnings -----
    this._drawMarkers(ctx, game, cam, px, scale, sxOf, syOf, states, t, now, shipScreen);

    // ----- close-view inset -----
    if (game.screen !== 'title' && game.inset.visible) {
      this._drawInset(ctx, game, now);
    }

    // ----- scale bar -----
    this._drawScaleBar(ctx, game, view);

    // ----- vignettes and warp cues -----
    this._drawScreenFx(ctx, game, now, w, h);
  }

  _drawBackdrop(ctx, cam, now) {
    const { w, h } = this;
    if (this.nebula) {
      ctx.globalAlpha = 0.85;
      ctx.drawImage(this.nebula, 0, 0, w, h);
      ctx.globalAlpha = 1;
    }
    const ox = cam.x * 0.018;
    const oy = -cam.y * 0.018;
    const wrap = (v, m) => ((v % m) + m) % m;
    for (const st of this.starsFar) {
      const a = st.a * (0.72 + 0.28 * Math.sin(now * st.tw + st.ph));
      ctx.globalAlpha = a;
      ctx.fillStyle = st.c;
      const x = wrap(st.x + ox, w), y = wrap(st.y + oy, h);
      ctx.fillRect(x, y, st.s, st.s);
    }
    for (const st of this.starsNear) {
      const a = st.a * (0.72 + 0.28 * Math.sin(now * st.tw + st.ph));
      const x = wrap(st.x + ox * 1.9, w), y = wrap(st.y + oy * 1.9, h);
      ctx.globalAlpha = a * 0.28;
      ctx.fillStyle = st.c;
      ctx.beginPath(); ctx.arc(x, y, st.s * 2.1, 0, TAU); ctx.fill();
      ctx.globalAlpha = a;
      ctx.beginPath(); ctx.arc(x, y, st.s, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  _drawOrbitPath(ctx, samples, ox, oy, sxOf, syOf, w, h) {
    ctx.beginPath();
    let started = false;
    let any = false;
    for (let i = 0; i < samples.length; i += 2) {
      const x = sxOf(ox + samples[i]);
      const y = syOf(oy + samples[i + 1]);
      if (x < -200 || x > w + 200 || y < -200 || y > h + 200) { started = false; continue; }
      any = true;
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    }
    return any;
  }

  _drawOrbits(ctx, game, cam, px, states, stateOf, t, sxOf, syOf, viewRect, all) {
    const sys = game.sys, w = viewRect.x1, h = viewRect.y1;
    const targetId = game.targetId;
    const refBody = game.ref && game.ref.body;
    const refId = refBody ? refBody.id : null;
    const scale = cam.scale;
    ctx.lineWidth = 1;
    for (const b of sys.bodies) {
      if (!b.orbit) continue;
      const isPlanetLevel = b.orbit.parentId == null;
      const isTarget = b.id === targetId;
      const isRefMoon = refId && b.orbit.parentId === refId;
      const isMainBody = game.mainTargetId === b.id;
      if (!all && !isPlanetLevel && !isRefMoon && !isTarget && !isMainBody) continue;
      const parent = b.orbit.parentId ? sys.bodyById.get(b.orbit.parentId) : null;
      let ox = 0, oy = 0;
      if (parent) {
        const ps = stateOf(parent);
        ox = ps.pos.x; oy = ps.pos.y;
      }
      const samples = this._orbitSamples(b.orbit);
      // Skip tiny orbits on screen when they're not interesting.
      const aPx = b.orbit.a * scale;
      if (!all && aPx < 5 && !isTarget) continue;
      let col = 'rgba(242,232,213,0.11)';
      if (all) col = 'rgba(242,232,213,0.16)';
      if (isRefMoon) col = 'rgba(111,227,204,0.2)';
      if (isTarget) col = 'rgba(255,198,109,0.34)';
      if (isMainBody && !isTarget) col = 'rgba(255,198,109,0.2)';
      ctx.strokeStyle = col;
      ctx.setLineDash(b.orbit.parentId && !all ? [] : []);
      if (this._drawOrbitPath(ctx, samples, ox, oy, sxOf, syOf, w, h)) ctx.stroke();
      // Periapsis tick for planets in the system chart.
    }
    // Binary stars: ellipses around the barycentre.
    if (sys.binary) {
      for (const side of ['A', 'B']) {
        const frac = side === 'A' ? -sys.binary.fracB : sys.binary.fracA;
        const orbit = { ...sys.binary.relOrbit, a: sys.binary.relOrbit.a * frac };
        const raw = sampleOrbit(orbit, 80);
        ctx.beginPath();
        let started = false;
        for (const p of raw) {
          const x = sxOf(p.x), y = syOf(p.y);
          if (x < -200 || x > w + 200 || y < -200 || y > h + 200) { started = false; continue; }
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(255,198,109,0.24)';
        ctx.stroke();
      }
      if (all || scale < 1.2) {
        const x = sxOf(0), y = syOf(0);
        if (x > 0 && x < w && y > 0 && y < h) {
          ctx.strokeStyle = 'rgba(242,232,213,0.35)';
          ctx.beginPath();
          ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y); ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6);
          ctx.stroke();
          if (all) {
            setFont(ctx, 500, 10, MONO_FONT, '0.06em');
            ctx.fillStyle = COL.muted;
            ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            ctx.fillText('BARYCENTRE', x + 9, y + 1);
          }
        }
      }
    }
  }

  _drawHazardRings(ctx, game, stateOf, sxOf, syOf, scale, all) {
    const sys = game.sys;
    for (const dz of sys.danger) {
      const b = sys.bodyById.get(dz.bodyId);
      if (!b) continue;
      const st = stateOf(b);
      const cx = sxOf(st.pos.x), cy = syOf(st.pos.y);
      const inView = cx > -60 && cx < this.w + 60 && cy > -60 && cy < this.h + 60;
      if (!inView) continue;
      const r1 = dz.r1 * scale;
      if (r1 < 14) continue;
      ctx.save();
      if (dz.type === 'heat') {
        ctx.strokeStyle = 'rgba(255,138,92,0.34)';
        ctx.setLineDash([4, 7]);
        ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.arc(cx, cy, r1, 0, TAU); ctx.stroke();
        if (r1 > 46) {
          setFont(ctx, 500, 9.5, MONO_FONT, '0.1em');
          ctx.fillStyle = 'rgba(255,150,105,0.7)';
          ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
          const lx = cx, ly = cy - r1 - 6;
          ctx.fillText('HEAT ZONE', lx, ly);
          const tw = ctx.measureText('HEAT ZONE').width;
          this._labelObstacles.push({ x0: lx - tw / 2 - 4, x1: lx + tw / 2 + 4, y0: ly - 12, y1: ly + 3 });
        }
      } else if (dz.type === 'rad') {
        ctx.strokeStyle = 'rgba(190,160,255,0.34)';
        ctx.setLineDash([3, 6]);
        ctx.lineWidth = 1;
        if (dz.r0 * scale > 8) { ctx.beginPath(); ctx.arc(cx, cy, dz.r0 * scale, 0, TAU); ctx.stroke(); }
        ctx.beginPath(); ctx.arc(cx, cy, r1, 0, TAU); ctx.stroke();
        if (r1 > 40) {
          setFont(ctx, 500, 9.5, MONO_FONT, '0.1em');
          ctx.fillStyle = 'rgba(190,160,255,0.72)';
          ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
          const lx = cx, ly = cy - r1 - 6;
          ctx.fillText('RAD BELT', lx, ly);
          const tw = ctx.measureText('RAD BELT').width;
          this._labelObstacles.push({ x0: lx - tw / 2 - 4, x1: lx + tw / 2 + 4, y0: ly - 12, y1: ly + 3 });
        }
      }
      ctx.restore();
    }
  }

  _drawBody(ctx, game, b, bx, by, sr, st, t, now, states, scale) {
    const kind = b.kind;
    if (kind === 'star') {
      this._drawStar(ctx, b, bx, by, sr, now);
      return;
    }
    if (kind === 'blackhole') {
      this._drawBlackHole(ctx, b, bx, by, sr, now);
      return;
    }
    if (kind === 'station') { this._drawStation(ctx, b, bx, by, sr, now, scale); return; }
    if (kind === 'gate') { this._drawGate(ctx, b, bx, by, sr, now, scale); return; }
    if (kind === 'probe') { this._drawProbe(ctx, b, bx, by, sr, now); return; }
    if (b.debris) { this._drawAsteroid(ctx, b, bx, by, sr, now); return; }

    // Planet / moon / gas giant.
    if (sr < 1.1) {
      ctx.fillStyle = bodyBaseColor(b);
      ctx.beginPath(); ctx.arc(bx, by, Math.max(1.4, sr), 0, TAU); ctx.fill();
      return;
    }
    const sp = makeBodySprite(b);
    const dim = (sp.rPix + sp.pad) * 2;
    // Atmosphere halo.
    if (b.atmo && sr > 3) {
      const halo = ctx.createRadialGradient(bx, by, sr * 0.92, bx, by, sr * 1.2);
      halo.addColorStop(0, `rgba(${b.atmo},0.26)`);
      halo.addColorStop(1, `rgba(${b.atmo},0)`);
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(bx, by, sr * 1.22, 0, TAU); ctx.fill();
    }
    if (sr > 260) {
      // very close: still draw from the cached high-res sprite
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(sp.canvas, bx - sr - sp.pad * (sr / sp.rPix), by - sr - sp.pad * (sr / sp.rPix),
        dim * (sr / sp.rPix), dim * (sr / sp.rPix));
    } else {
      ctx.drawImage(sp.canvas, bx - sr - sp.pad * (sr / sp.rPix), by - sr - sp.pad * (sr / sp.rPix),
        dim * (sr / sp.rPix), dim * (sr / sp.rPix));
    }
    // Night side: shade away from the primary star.
    if (sr > 2.2) {
      const star = game.sys.primaryStar;
      const ss = star ? getBodyState(game.sys, star, t, states) : null;
      let lx = 0.6, ly = 0.8;
      if (ss) {
        const dx = ss.pos.x - st.pos.x, dy = ss.pos.y - st.pos.y;
        const dl = Math.hypot(dx, dy) || 1;
        // Screen space: +x right, +y down => world y flips.
        lx = dx / dl; ly = -dy / dl;
      }
      const g = ctx.createLinearGradient(bx + lx * sr * 0.45, by + ly * sr * 0.45, bx - lx * sr * 1.05, by - ly * sr * 1.05);
      g.addColorStop(0, 'rgba(4,8,16,0)');
      g.addColorStop(0.45, 'rgba(4,8,16,0.22)');
      g.addColorStop(1, 'rgba(4,8,16,0.8)');
      ctx.save();
      ctx.beginPath();
      ctx.arc(bx, by, Math.max(0.5, sr - 0.3), 0, TAU);
      ctx.clip();
      ctx.fillStyle = g;
      ctx.fillRect(bx - sr, by - sr, sr * 2, sr * 2);
      ctx.restore();
    }
  }

  _drawStar(ctx, b, bx, by, sr, now) {
    const col = b.color || { core: '#ffe6a6', mid: '#ffc66d', rim: '#e08a3c', glow: '255,198,109' };
    const flick = 0.96 + 0.04 * Math.sin(now * 0.9 + b.seed);
    const gr = Math.max(sr * 6.5, 26) * flick;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glow = ctx.createRadialGradient(bx, by, sr * 0.3, bx, by, gr);
    glow.addColorStop(0, `rgba(${col.glow},0.48)`);
    glow.addColorStop(0.22, `rgba(${col.glow},0.2)`);
    glow.addColorStop(0.55, `rgba(${col.glow},0.06)`);
    glow.addColorStop(1, `rgba(${col.glow},0)`);
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(bx, by, gr, 0, TAU); ctx.fill();

    if (b.starClass === 'pulsar') {
      // Two rotating lighthouse beams.
      const ang = now * 1.4 + (b.seed % 10);
      for (let k = 0; k < 2; k++) {
        const a = ang + k * Math.PI;
        const len = Math.max(90, sr * 14);
        const wdt = Math.max(5, sr * 0.85);
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(a);
        const bg = ctx.createLinearGradient(0, 0, len, 0);
        bg.addColorStop(0, `rgba(${col.glow},0.5)`);
        bg.addColorStop(0.35, `rgba(${col.glow},0.14)`);
        bg.addColorStop(1, `rgba(${col.glow},0)`);
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.moveTo(sr * 0.4, -wdt * 0.25);
        ctx.lineTo(len, -wdt);
        ctx.lineTo(len, wdt);
        ctx.lineTo(sr * 0.4, wdt * 0.25);
        ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();

    const r = Math.max(1.8, sr);
    const disc = ctx.createRadialGradient(bx - r * 0.25, by - r * 0.25, r * 0.05, bx, by, r);
    disc.addColorStop(0, col.core);
    disc.addColorStop(0.62, col.mid);
    disc.addColorStop(1, col.rim);
    ctx.fillStyle = disc;
    ctx.beginPath(); ctx.arc(bx, by, r, 0, TAU); ctx.fill();
    if (sr > 5) {
      ctx.strokeStyle = rgba(col.core, 0.5);
      ctx.lineWidth = Math.max(1, sr * 0.05);
      ctx.beginPath(); ctx.arc(bx, by, r * 0.72, 0, TAU); ctx.stroke();
    }
  }

  _drawBlackHole(ctx, b, bx, by, sr, now) {
    const r = Math.max(2.2, sr);
    // Outer glow and accretion ring.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const halo = ctx.createRadialGradient(bx, by, r * 0.9, bx, by, Math.max(r * 5.5, 34));
    halo.addColorStop(0, 'rgba(255,176,122,0.5)');
    halo.addColorStop(0.18, 'rgba(255,140,90,0.2)');
    halo.addColorStop(1, 'rgba(255,140,90,0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(bx, by, Math.max(r * 5.5, 34), 0, TAU); ctx.fill();
    // Rotating accretion arcs.
    ctx.strokeStyle = 'rgba(255,196,140,0.75)';
    ctx.lineWidth = Math.max(1.2, r * 0.16);
    for (let k = 0; k < 3; k++) {
      const a0 = now * (0.9 + k * 0.2) + k * 2.1;
      ctx.beginPath();
      ctx.ellipse(bx, by, r * (1.55 + k * 0.16), r * (0.5 + k * 0.05), -0.35, a0, a0 + 1.5 + k * 0.4);
      ctx.stroke();
    }
    ctx.restore();
    // Event horizon disc with a thin photon ring.
    ctx.fillStyle = '#05070d';
    ctx.beginPath(); ctx.arc(bx, by, r, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,214,170,0.9)';
    ctx.lineWidth = Math.max(1, r * 0.1);
    ctx.beginPath(); ctx.arc(bx, by, r * 1.06, 0, TAU); ctx.stroke();
    if (sr > 7) {
      ctx.strokeStyle = 'rgba(255,176,122,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(bx, by, r * 1.5, 0, TAU); ctx.stroke();
    }
  }

  _drawStation(ctx, b, bx, by, sr, now, scale) {
    const r = Math.max(3.4, sr);
    const acc = (b.color && b.color.accent) || '#ffc66d';
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(-0.25 + Math.sin(now * 0.15 + b.seed) * 0.08);
    // Solar panels.
    ctx.fillStyle = 'rgba(111,227,204,0.22)';
    ctx.strokeStyle = 'rgba(111,227,204,0.65)';
    ctx.lineWidth = Math.max(0.8, r * 0.07);
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.rect(s * r * 1.35 - (s > 0 ? 0 : r * 1.1), -r * 0.3, r * 1.1, r * 0.6);
      ctx.fill(); ctx.stroke();
    }
    ctx.strokeStyle = rgba(COL.cream, 0.85);
    ctx.beginPath();
    ctx.moveTo(-r * 1.4, 0); ctx.lineTo(r * 1.4, 0);
    ctx.stroke();
    // Ring and hub.
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU);
    ctx.fillStyle = 'rgba(14,24,40,0.9)'; ctx.fill();
    ctx.strokeStyle = rgba(COL.cream, 0.9);
    ctx.lineWidth = Math.max(1, r * 0.2);
    ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.36, 0, TAU);
    ctx.fillStyle = acc; ctx.fill();
    const blink = 0.5 + 0.5 * Math.sin(now * 2.6 + b.seed);
    ctx.fillStyle = rgba(COL.red, 0.35 + 0.65 * blink);
    ctx.beginPath(); ctx.arc(0, -r * 1.25, Math.max(1.2, r * 0.14), 0, TAU); ctx.fill();
    ctx.restore();
  }

  _drawGate(ctx, b, bx, by, sr, now, scale) {
    const r = Math.max(4.2, sr);
    const acc = (b.color && b.color.accent) || COL.teal;
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(0.2);
    // Soft jump glow.
    const glow = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 2.3);
    glow.addColorStop(0, rgba(acc, 0.28));
    glow.addColorStop(1, rgba(acc, 0));
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 0, r * 2.3, 0, TAU); ctx.fill();
    // Outer ring.
    ctx.strokeStyle = rgba(COL.cream, 0.9);
    ctx.lineWidth = Math.max(1.6, r * 0.22);
    ctx.beginPath(); ctx.ellipse(0, 0, r, r * 0.9, 0, 0, TAU); ctx.stroke();
    // Inner rotating teal segments.
    ctx.strokeStyle = acc;
    ctx.lineWidth = Math.max(1.2, r * 0.15);
    ctx.setLineDash([r * 0.6, r * 0.45]);
    ctx.lineDashOffset = -now * r * 1.4;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.68, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
    // Pylons.
    ctx.fillStyle = rgba(COL.cream, 0.8);
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2 + Math.PI / 4;
      ctx.save();
      ctx.rotate(a);
      ctx.fillRect(r * 0.9, -r * 0.1, r * 0.34, r * 0.2);
      ctx.restore();
    }
    ctx.fillStyle = rgba(acc, 0.85);
    ctx.beginPath(); ctx.arc(0, 0, Math.max(1.4, r * 0.16), 0, TAU); ctx.fill();
    ctx.restore();
  }

  _drawProbe(ctx, b, bx, by, sr, now) {
    const r = Math.max(3, sr);
    const acc = (b.color && b.color.accent) || COL.teal;
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(now * 0.25 + b.seed);
    ctx.fillStyle = rgba(COL.cream, 0.9);
    ctx.strokeStyle = rgba(COL.cream, 0.9);
    ctx.lineWidth = Math.max(1, r * 0.14);
    // Body diamond + panels.
    ctx.beginPath();
    ctx.moveTo(r * 0.6, 0); ctx.lineTo(0, r * 0.42); ctx.lineTo(-r * 0.6, 0); ctx.lineTo(0, -r * 0.42);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-r, -r * 0.5); ctx.lineTo(-r * 0.55, -r * 0.5);
    ctx.moveTo(r, r * 0.5); ctx.lineTo(r * 0.55, r * 0.5);
    ctx.stroke();
    ctx.restore();
    // Blinking beacon independent of rotation.
    const blink = 0.5 + 0.5 * Math.sin(now * 3.4 + b.seed);
    ctx.fillStyle = rgba(acc, 0.35 + 0.65 * blink);
    ctx.beginPath(); ctx.arc(bx, by - r * 1.15, Math.max(1.3, r * 0.24), 0, TAU); ctx.fill();
    if (blink > 0.6) {
      ctx.strokeStyle = rgba(acc, (blink - 0.6) * 1.2);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(bx, by - r * 1.15, r * (0.5 + blink), 0, TAU); ctx.stroke();
    }
  }

  _drawAsteroid(ctx, b, bx, by, sr, now) {
    const r = Math.max(1.1, sr);
    if (r < 2.1) {
      ctx.fillStyle = '#8b867f';
      ctx.beginPath(); ctx.arc(bx, by, Math.max(0.9, r), 0, TAU); ctx.fill();
      return;
    }
    const verts = b.verts || [];
    const pal = b.palette || { base: '#77736e', dark: '#494642', light: '#a9a39a' };
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(now * 0.12 * ((b.seed % 5) - 2) * 0.4);
    ctx.beginPath();
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i];
      const x = v.x * r, y = v.y * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = pal.base;
    ctx.fill();
    ctx.strokeStyle = rgba(pal.light, 0.42);
    ctx.lineWidth = 1;
    ctx.stroke();
    // Shaded facet.
    if (r > 5) {
      ctx.beginPath();
      ctx.moveTo(verts[0].x * r, verts[0].y * r);
      ctx.lineTo(verts[1].x * r, verts[1].y * r);
      ctx.lineTo(verts[1].x * r * 0.45, verts[1].y * r * 0.45);
      ctx.closePath();
      ctx.fillStyle = rgba(pal.dark, 0.6); ctx.fill();
    }
    ctx.restore();
  }

  // =========================================================================
  // Guidance overlays: coast path, local path, marks, impact, target
  // =========================================================================
  _drawGuidance(ctx, game, cam, px, scale, sxOf, syOf, states, t, now, shipScreen) {
    const pred = game.pred;
    const ship = game.ship;
    const safe = game.view.safe;
    if (!pred || pred.landed) {
      this._drawDirectionMarkers(ctx, game, shipScreen, t, states, now);
      return;
    }
    const pts = pred.points;
    const n = pts.length;
    const startT = pred.startT;

    // ---- Secondary guidance: path in the frame of the active body ----
    const ref = game.ref;
    if (ref && ref.active && ref.body && ref.state && n > 2) {
      const rb = ref.body;
      const anchorX = ref.state.pos.x, anchorY = ref.state.pos.y;
      const stride = Math.max(1, Math.floor(n / 240));
      const tmp = new Map();
      ctx.save();
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < n; i += stride) {
        const p = pts[i];
        const bs = getBodyState(game.sys, rb, startT + p.t, tmp);
        const wx = anchorX + (p.x - bs.pos.x);
        const wy = anchorY + (p.y - bs.pos.y);
        const x = sxOf(wx), y = syOf(wy);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = 'rgba(111,227,204,0.24)';
      ctx.lineWidth = 5;
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.stroke();
      ctx.strokeStyle = 'rgba(111,227,204,0.78)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();

      // Osculating orbit around the reference body.
      if (!ship.landed && rb.mu > 0) {
        const rx = ship.x - ref.state.pos.x, ry = ship.y - ref.state.pos.y;
        const vx = ship.vx - ref.state.vel.x, vy = ship.vy - ref.state.vel.y;
        const el = orbitElements(rx, ry, vx, vy, rb.mu);
        if (el.bound && el.e < 0.93 && el.a > 0 && el.a < rb.soi * 6) {
          const h = rx * vy - ry * vx;
          let ex = (vy * h) / rb.mu - rx / el.r;
          let ey = (-vx * h) / rb.mu - ry / el.r;
          const e = el.e;
          const wArg = Math.atan2(ey, ex);
          const p = el.pe * (1 + e);
          ctx.save();
          ctx.strokeStyle = 'rgba(111,227,204,0.42)';
          ctx.lineWidth = 1.1;
          ctx.setLineDash([3, 5]);
          ctx.beginPath();
          const N = 72;
          let st2 = false;
          for (let i = 0; i <= N; i++) {
            const nu = (i / N) * TAU;
            const rr = p / (1 + e * Math.cos(nu));
            const ang = wArg + nu;
            const wx = anchorX + Math.cos(ang) * rr;
            const wy = anchorY + Math.sin(ang) * rr;
            const x = sxOf(wx), y = syOf(wy);
            if (!st2) { ctx.moveTo(x, y); st2 = true; } else ctx.lineTo(x, y);
          }
          ctx.stroke();
          ctx.setLineDash([]);
          // Periapsis tick + label.
          const peX = sxOf(anchorX + Math.cos(wArg) * el.pe);
          const peY = syOf(anchorY + Math.sin(wArg) * el.pe);
          if (peX > safe.x0 && peX < safe.x1 && peY > safe.y0 && peY < safe.y1) {
            ctx.fillStyle = COL.teal;
            ctx.beginPath(); ctx.arc(peX, peY, 2.6, 0, TAU); ctx.fill();
            setFont(ctx, 500, 9.5, MONO_FONT, '0.05em');
            ctx.fillStyle = 'rgba(111,227,204,0.85)';
            ctx.textAlign = Math.cos(wArg) > 0 ? 'right' : 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(`Pe ${fmtDist(el.pe)}`, peX + (Math.cos(wArg) > 0 ? -6 : 6), peY - Math.sin(wArg) * 8 + 1);
          }
          ctx.restore();
        }
      }
    }

    // ---- Primary guidance: inertial coast path from system centre ----
    const stride = Math.max(1, Math.floor(n / 340));
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath();
    let first = true;
    for (let i = 0; i < n; i += stride) {
      const p = pts[i];
      const x = sxOf(p.x), y = syOf(p.y);
      if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y);
    }
    const last = pts[n - 1];
    ctx.lineTo(sxOf(last.x), syOf(last.y));
    ctx.strokeStyle = 'rgba(255,198,109,0.16)';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,198,109,0.9)';
    ctx.lineWidth = 1.9;
    ctx.stroke();
    ctx.restore();

    // Time marks.
    if (pred.marks && pred.marks.length) {
      ctx.save();
      for (const m of pred.marks) {
        const x = sxOf(m.x), y = syOf(m.y);
        if (x < 8 || y < 8 || x > this.w - 8 || y > this.h - 8) continue;
        ctx.fillStyle = COL.ink;
        ctx.strokeStyle = COL.amber;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, 3.4, 0, TAU); ctx.fill(); ctx.stroke();
        setFont(ctx, 500, 10, MONO_FONT, '0.04em');
        ctx.fillStyle = 'rgba(255,214,150,0.95)';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        const label = `${m.t}s`;
        const tw = ctx.measureText(label).width;
        const lx = x + 8, ly = y - 8;
        ctx.fillStyle = 'rgba(8,14,25,0.68)';
        roundRectPath(ctx, lx - 3, ly - 7, tw + 6, 14, 3); ctx.fill();
        ctx.fillStyle = 'rgba(255,214,150,0.95)';
        ctx.fillText(label, lx, ly + 0.5);
      }
      ctx.restore();
    }

    // Closest approach to the target.
    if (pred.ca && pred.ca.t > 2.5) {
      const ca = pred.ca;
      const ax = sxOf(ca.shipX), ay = syOf(ca.shipY);
      const tbx = sxOf(ca.tx), tby = syOf(ca.ty);
      if (!pred.impact || pred.impact.bodyId !== game.targetId) {
        ctx.save();
        ctx.setLineDash([3, 5]);
        ctx.strokeStyle = 'rgba(242,232,213,0.5)';
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(tbx, tby); ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(242,232,213,0.85)';
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(ax, ay, 4.2, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.arc(tbx, tby, 5, 0, TAU); ctx.stroke();
        ctx.restore();
        const label = `CPA ${fmtDist(ca.dist)} · +${fmtTime(ca.t)}`;
        this._labelBox(ctx, ax, ay - 12, [{ text: label, font: [500, 10, MONO_FONT, 'rgba(242,232,213,0.95)'] }], safe, { prefer: 'up', noConnector: true });
      }
    }

    // Direction markers around the ship.
    this._drawDirectionMarkers(ctx, game, shipScreen, t, states, now);
  }

  _drawDirectionMarkers(ctx, game, shipScreen, t, states, now) {
    const ship = game.ship;
    if (ship.landed || !game.ref) return;
    const ref = game.ref;
    const rvx = ship.vx - ref.vel.x, rvy = ship.vy - ref.vel.y;
    const sp = Math.hypot(rvx, rvy);
    if (sp < 0.06) return;
    const ux = rvx / sp, uy = -rvy / sp; // screen space (y down)
    const R = clamp(Math.min(this.w, this.h) * 0.05, 30, 50);
    const cx = shipScreen.x, cy = shipScreen.y;
    const drawMark = (dirX, dirY, color, label, dashed) => {
      const x = cx + dirX * R, y = cy + dirY * R;
      ctx.save();
      ctx.fillStyle = 'rgba(8,14,25,0.72)';
      ctx.beginPath(); ctx.arc(x, y, 8.5, 0, TAU); ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.7;
      if (dashed) ctx.setLineDash([2.5, 2.5]);
      ctx.beginPath(); ctx.arc(x, y, 8.5, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      // Triangle pointing along (dirX, dirY) or against it for retro.
      const ang = Math.atan2(dirY, dirX);
      ctx.translate(x, y); ctx.rotate(ang);
      ctx.fillStyle = color;
      const sgn = label === 'RETRO' ? -1 : 1;
      ctx.beginPath();
      ctx.moveTo(sgn * 5.2, 0); ctx.lineTo(-sgn * 2.2, -3.8); ctx.lineTo(-sgn * 2.2, 3.8);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    };
    // Distance line from ship to markers for legibility? keep clean.
    drawMark(ux, uy, COL.cream, 'PRO', false);
    drawMark(-ux, -uy, 'rgba(242,232,213,0.55)', 'RETRO', true);
  }

  // =========================================================================
  // Markers (target, main objective, impact, warning, REF pulse, labels)
  // =========================================================================
  _drawMarkers(ctx, game, cam, px, scale, sxOf, syOf, states, t, now, shipScreen) {
    const safe = game.view.safe;
    const sys = game.sys;
    const ship = game.ship;
    const pred = game.pred;

    // ---- body labels + mass pips ----
    this._drawBodyLabels(ctx, game, safe, scale, sxOf, syOf, states, t);

    // ---- REF change pulse ----
    if (game.refPulse && game.refPulse.t < 1.4 && game.ref && game.ref.body) {
      const st = getBodyState(sys, game.ref.body, t, states);
      const x = sxOf(st.pos.x), y = syOf(st.pos.y);
      const sr = game.ref.body.radius * scale;
      const k = game.refPulse.t / 1.4;
      ctx.save();
      ctx.strokeStyle = `rgba(111,227,204,${(1 - k) * 0.8})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, Math.max(10, sr + 8) + k * 64, 0, TAU); ctx.stroke();
      ctx.restore();
      this._labelBox(ctx, x + Math.max(sr, 10) + 10, y - 16 - k * 16,
        [{ text: `REF → ${game.ref.body.name.toUpperCase()}`, font: [600, 10.5, MONO_FONT, rgba(COL.teal, 1 - k)] }],
        safe, { prefer: 'right', noConnector: true, alpha: 1 - k });
    }

    // ---- impact prediction ----
    if (pred && pred.impact) {
      const imp = pred.impact;
      const x = sxOf(imp.x), y = syOf(imp.y);
      const col = imp.verdict === 'safe' ? COL.safe : imp.verdict === 'rough' ? '#ffb066' : COL.red;
      const pulse = 0.5 + 0.5 * Math.sin(now * 5.2);
      const onScreen = x > safe.x0 - 40 && x < safe.x1 + 40 && y > safe.y0 - 40 && y < safe.y1 + 40;
      if (onScreen) {
        ctx.save();
        const rad = 11 + pulse * 3;
        ctx.strokeStyle = rgba(col, 0.95);
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, rad, 0, TAU); ctx.stroke();
        ctx.strokeStyle = rgba(col, 0.45);
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(x, y, rad + 5 + pulse * 2, 0, TAU); ctx.stroke();
        // Crosshair ticks.
        ctx.strokeStyle = rgba(col, 0.95);
        ctx.lineWidth = 2;
        for (let k = 0; k < 4; k++) {
          const a = k * Math.PI / 2 + Math.PI / 4;
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(a) * (rad - 3), y + Math.sin(a) * (rad - 3));
          ctx.lineTo(x + Math.cos(a) * (rad + 5), y + Math.sin(a) * (rad + 5));
          ctx.stroke();
        }
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(x, y, 2.6, 0, TAU); ctx.fill();
        ctx.restore();

        const isDock = imp.body && imp.body.dockable;
        const verb = imp.verdict === 'safe'
          ? (isDock ? 'DOCKING ALIGNED' : 'SAFE LANDING')
          : imp.verdict === 'rough'
            ? (isDock ? 'HARD DOCKING' : 'ROUGH LANDING') + ` · −${imp.damage} HULL`
            : 'FATAL IMPACT' + (imp.detail ? ` · ${imp.detail}` : '');
        const lines = [
          { text: `${imp.verdict === 'safe' ? (isDock ? 'DOCK' : 'TOUCHDOWN') : 'IMPACT'} T−${fmt(imp.t, 1)}s`, font: [600, 11.5, MONO_FONT, col] },
          { text: `${fmt(imp.speed, 2)} km/s`, font: [500, 10.5, MONO_FONT, COL.cream] },
          { text: verb, font: [600, 10, MONO_FONT, col] },
        ];
        this._labelBox(ctx, x, y, lines, safe, { prefer: 'autoAbove', offset: 16 });
      }
    }

    // ---- target marker ----
    const tInfo = game.targetInfo;
    if (tInfo) {
      const tx = sxOf(tInfo.x), ty = syOf(tInfo.y);
      const tr = tInfo.radius * scale;
      const inside = tx > safe.x0 + 6 && tx < safe.x1 - 6 && ty > safe.y0 + 6 && ty < safe.y1 - 6;
      const col = COL.amber;
      if (inside) {
        const R = Math.max(tr + 10, 17);
        if (R < Math.min(safe.x1 - safe.x0, safe.y1 - safe.y0) * 0.42) {
          ctx.save();
          ctx.translate(tx, ty);
          const flash = game.targetPulse > 0 ? Math.max(0, 1 - game.targetPulse / 0.8) : 0;
          ctx.strokeStyle = rgba(col, 0.92);
          ctx.lineWidth = 2 + flash * 1.5;
          const arm = Math.max(6, R * 0.4);
          for (let k = 0; k < 4; k++) {
            ctx.save();
            ctx.rotate(k * Math.PI / 2);
            ctx.beginPath();
            ctx.moveTo(R, R - arm); ctx.lineTo(R, R); ctx.lineTo(R - arm, R);
            ctx.stroke();
            ctx.restore();
          }
          if (tr < 4) {
            ctx.fillStyle = rgba(col, 0.9);
            ctx.beginPath();
            ctx.moveTo(0, -5); ctx.lineTo(5, 0); ctx.lineTo(0, 5); ctx.lineTo(-5, 0);
            ctx.closePath(); ctx.fill();
          }
          if (flash > 0) {
            ctx.strokeStyle = rgba(col, flash * 0.6);
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(0, 0, R + flash * 18, 0, TAU); ctx.stroke();
          }
          ctx.restore();
        } else if (tr > 60) {
          // Huge body fills the screen: small diamond above the body centre.
          ctx.save();
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(tx, ty - Math.min(tr * 0.5, 70) - 12);
          ctx.lineTo(tx + 5, ty - Math.min(tr * 0.5, 70) - 6);
          ctx.lineTo(tx, ty - Math.min(tr * 0.5, 70));
          ctx.lineTo(tx - 5, ty - Math.min(tr * 0.5, 70) - 6);
          ctx.closePath(); ctx.fill();
          ctx.restore();
        }
        const lines = [
          { text: tInfo.name, font: [600, game.isTouch ? 12 : 13.5, UI_FONT, COL.cream] },
          { text: `${fmtDist(tInfo.dist)} · ${tInfo.approachText}`, font: [500, game.isTouch ? 10 : 11, MONO_FONT, col] },
          { text: `${tInfo.massText}`, font: [500, game.isTouch ? 9 : 10, MONO_FONT, COL.muted] },
        ];
        this._labelBox(ctx, tx + Math.max(tr, 8) + 6, ty - Math.max(tr, 8) - 6, lines, safe, { prefer: 'upRight' });
      } else {
        this._edgeArrow(ctx, safe, shipScreen, tx, ty, tInfo.name, `${fmtDist(tInfo.dist)} · ${tInfo.approachText}`, col, false, now);
      }
    }

    // ---- main mission marker if it differs from the current target ----
    if (game.mainInfo && game.mainInfo.id !== game.targetId) {
      const mi = game.mainInfo;
      const mx = sxOf(mi.x), my = syOf(mi.y);
      const inside = mx > safe.x0 + 8 && mx < safe.x1 - 8 && my > safe.y0 + 8 && my < safe.y1 - 8;
      const col = 'rgba(255,198,109,0.72)';
      if (inside) {
        ctx.save();
        ctx.strokeStyle = col;
        ctx.fillStyle = 'rgba(255,198,109,0.18)';
        ctx.lineWidth = 1.6;
        ctx.translate(mx, my); ctx.rotate(Math.PI / 4);
        ctx.beginPath(); ctx.rect(-8, -8, 16, 16); ctx.fill(); ctx.stroke();
        ctx.restore();
        this._labelBox(ctx, mx + 12, my + 12, [
          { text: `MAIN · ${mi.name}`, font: [600, game.isTouch ? 10 : 11, UI_FONT, COL.amber] },
          { text: `${fmtDist(mi.dist)} · ${mi.approachText}`, font: [500, game.isTouch ? 9 : 10, MONO_FONT, 'rgba(255,214,150,0.9)'] },
        ], safe, { prefer: 'downRight', noConnector: true });
      } else {
        this._edgeArrow(ctx, safe, shipScreen, mx, my, `MAIN · ${mi.name}`, fmtDist(mi.dist), 'rgba(255,198,109,0.78)', true, now);
      }
    }

    // ---- imminent impact / landing banner (only when imminent) ----
    if (pred && pred.impact && pred.impact.t <= 7 && game.screen === 'play') {
      const imp = pred.impact;
      const isDock = imp.body && imp.body.dockable;
      const col = imp.verdict === 'safe' ? COL.safe : imp.verdict === 'rough' ? '#ffb066' : COL.red;
      const isDockBody = isDock;
      let text;
      if (imp.verdict === 'safe') {
        text = `${isDockBody ? 'DOCKING' : 'TOUCHDOWN'} IN ${fmt(imp.t, 1)}s · SAFE · ${fmt(imp.speed, 2)} km/s`;
      } else if (imp.verdict === 'rough') {
        text = `${isDockBody ? 'DOCKING' : 'IMPACT'} IN ${fmt(imp.t, 1)}s · ROUGH −${imp.damage} HULL · ${fmt(imp.speed, 2)} km/s`;
      } else {
        text = `IMPACT IN ${fmt(imp.t, 1)}s · FATAL${imp.detail ? ` · ${imp.detail}` : ''} · ${fmt(imp.speed, 2)} km/s`;
      }
      const px0 = (safe.x0 + safe.x1) / 2;
      const py0 = safe.y1 - (game.isTouch ? 18 : 26);
      setFont(ctx, 600, game.isTouch ? 10.5 : 12, MONO_FONT, '0.07em');
      const tw = ctx.measureText(text).width;
      const bw = Math.min(safe.x1 - safe.x0 - 8, tw + (game.isTouch ? 24 : 36));
      const bh = game.isTouch ? 28 : 32;
      const blink = imp.verdict === 'safe' ? 1 : 0.72 + 0.28 * Math.sin(now * 10);
      ctx.save();
      ctx.globalAlpha = blink;
      ctx.fillStyle = 'rgba(8,14,25,0.9)';
      roundRectPath(ctx, px0 - bw / 2, py0 - bh / 2, bw, bh, 6); ctx.fill();
      ctx.strokeStyle = rgba(col, 0.9); ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = col;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, px0, py0 + 1, bw - 14);
      ctx.restore();
    }
  }

  _drawBodyLabels(ctx, game, safe, scale, sxOf, syOf, states, t) {
    const sys = game.sys;
    const showSystem = game.showSystem;
    const refId = game.ref && game.ref.body ? game.ref.body.id : null;
    const targetId = game.targetId;
    const mainId = game.mainTargetId;
    const labelables = sys.bodies.filter((b) => !b.debris && b.kind !== 'barycentre');
    const placed = (this._labelObstacles || []).slice();
    for (const b of labelables) {
      const st = getBodyState(sys, b, t, states);
      const x = sxOf(st.pos.x), y = syOf(st.pos.y);
      if (x < safe.x0 - 20 || x > safe.x1 + 20 || y < safe.y0 - 20 || y > safe.y1 + 20) continue;
      const sr = b.radius * scale;
      if (b.id === targetId) continue; // target marker has its own label
      const isRef = b.id === refId;
      const isMain = b.id === mainId;
      const isStar = b.kind === 'star' || b.kind === 'blackhole';
      const planetLevel = b.orbit && b.orbit.parentId == null;
      let show = false;
      if (isRef || isMain) show = true;
      else if (showSystem) show = true;
      else show = sr >= 7 || (isStar && sr >= 2.5);
      if (!show) continue;
      if (showSystem && b.kind === 'station') continue; // docked stations label their planet
      if (showSystem && b.kind === 'moon' && sr < 1.2 && !isRef && !isMain) continue;

      const mi = massInfo(b);
      const nameSize = showSystem ? 10.5 : (sr > 12 ? 12 : 10.5);
      const nameCol = isRef ? COL.teal : isMain ? COL.amber : (isStar ? '#ffe0b0' : 'rgba(242,232,213,0.9)');
      if (x < safe.x0 + 20 || x > safe.x1 - 20) continue;

      setFont(ctx, isRef || isMain ? 600 : 500, nameSize, UI_FONT, '0.01em');
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const nameW = ctx.measureText(b.name).width;
      const showMass = b.mu > 0 && (showSystem ? (sr >= 1.2 || isRef || isMain) : sr >= 10 || isRef || isMain);
      const showMu = showMass && (sr >= 16 || isRef || isMain || (showSystem && sr >= 2.5));
      const extraW = showMass ? 6 + 26 + (showMu ? 26 : 0) : 0;
      const rectW0 = x - nameW / 2 - 4, rectW1 = x + nameW / 2 + extraW + 4;
      const baseY = y + Math.max(sr, 3) + (showSystem ? 13 : 15);
      const tryYs = [baseY, baseY + 14, baseY + 28, y - Math.max(sr, 3) - 15, y - Math.max(sr, 3) - 30];
      let yBase = null;
      for (const ty of tryYs) {
        if (ty < safe.y0 + 8 || ty > safe.y1 - 8) continue;
        const rect = { x0: rectW0, x1: rectW1, y0: ty - 8, y1: ty + 8 };
        let hit = false;
        for (const r of placed) {
          if (!(rect.x1 < r.x0 || rect.x0 > r.x1 || rect.y1 < r.y0 || rect.y0 > r.y1)) { hit = true; break; }
        }
        if (!hit) {
          yBase = ty;
          // Reserve the label's box so later labels steer around it.
          placed.push(rect);
          break;
        }
      }
      if (yBase == null) {
        // No free slot: fall back to the standard spot unless it leaves the view.
        if (baseY > safe.y1 - 8) continue;
        yBase = baseY;
      }
      // soft shadow for legibility
      ctx.fillStyle = 'rgba(5,9,16,0.55)';
      ctx.fillText(b.name, x + 0.7, yBase + 0.8);
      ctx.fillStyle = nameCol;
      ctx.fillText(b.name, x, yBase);

      // mass pips + mu right after the name (only when relevant zoom).
      if (showMass) {
        const startX = x + nameW / 2 + 6;
        const py = yBase;
        for (let i = 0; i < 5; i++) {
          ctx.fillStyle = i < mi.pips ? (isRef ? COL.teal : 'rgba(255,198,109,0.9)') : 'rgba(242,232,213,0.16)';
          ctx.fillRect(startX + i * 5, py - 2, 3.2, 4);
        }
        if (showMu) {
          setFont(ctx, 500, 8.8, MONO_FONT, '0.02em');
          ctx.textAlign = 'left';
          ctx.fillStyle = 'rgba(135,151,173,0.92)';
          ctx.fillText(`${Math.round(b.mu)}`, startX + 28, py + 0.5);
        }
      }
    }
  }

  // =========================================================================
  // Labels, edge arrows, scale bar, screen effects
  // =========================================================================
  _labelBox(ctx, anchorX, anchorY, lines, safe, opts = {}) {
    const padX = 9, padY = 6;
    const sizes = lines.map((l) => l.font[1]);
    const lineH = sizes.map((s) => s * 1.3 + 1);
    let tw = 0;
    for (const l of lines) {
      setFont(ctx, l.font[0], l.font[1], l.font[2], l.font[3] && l.font[3].length === 4 ? '0em' : '0.05em');
      tw = Math.max(tw, ctx.measureText(l.text).width);
    }
    const bw = tw + padX * 2, bh = lineH.reduce((a, b) => a + b, 0) + padY * 2 - 2;
    let bx, by;
    const prefer = opts.prefer || 'upRight';
    const off = opts.offset ?? 10;
    if (prefer === 'upRight') { bx = anchorX + off; by = anchorY - bh - off; }
    else if (prefer === 'right') { bx = anchorX + off; by = anchorY - bh / 2; }
    else if (prefer === 'downRight') { bx = anchorX + off; by = anchorY + off; }
    else if (prefer === 'up') { bx = anchorX - bw / 2; by = anchorY - bh - off; }
    else { // autoAbove
      bx = anchorX + off; by = anchorY - bh - off;
    }
    // Try flipping to stay inside the safe rect.
    const m = 4;
    if (bx + bw > safe.x1 - m) {
      if (prefer === 'upRight' || prefer === 'downRight') bx = anchorX - bw - off;
      else bx = safe.x1 - m - bw;
    }
    if (bx < safe.x0 + m) bx = safe.x0 + m;
    if (by < safe.y0 + m) {
      if (prefer === 'downRight') by = anchorY + off; else by = anchorY + off;
    }
    if (by + bh > safe.y1 - m) by = safe.y1 - m - bh;
    if (by < safe.y0 + m) by = safe.y0 + m;

    ctx.save();
    if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
    // connector line
    if (!opts.noConnector) {
      const cx = clamp(anchorX, bx, bx + bw);
      const cy = clamp(anchorY, by, by + bh);
      ctx.strokeStyle = 'rgba(242,232,213,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(anchorX, anchorY); ctx.lineTo(cx, cy); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(8,14,25,0.84)';
    ctx.strokeStyle = 'rgba(242,232,213,0.18)';
    ctx.lineWidth = 1;
    roundRectPath(ctx, bx, by, bw, bh, 5);
    ctx.fill(); ctx.stroke();
    let ty = by + padY;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      setFont(ctx, l.font[0], l.font[1], l.font[2], '0.04em');
      ctx.fillStyle = l.font[3] || COL.cream;
      ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText(l.text, bx + padX, ty);
      ty += lineH[i];
    }
    ctx.restore();
    return { bx, by, bw, bh };
  }

  _edgeArrow(ctx, safe, from, tx, ty, name, sub, col, diamond, now) {
    const cx = from ? clamp(from.x, safe.x0 + 30, safe.x1 - 30) : (safe.x0 + safe.x1) / 2;
    const cy = from ? clamp(from.y, safe.y0 + 30, safe.y1 - 30) : (safe.y0 + safe.y1) / 2;
    let dx = tx - cx, dy = ty - cy;
    const dl = Math.hypot(dx, dy) || 1;
    dx /= dl; dy /= dl;
    const pad = 22;
    const halfW = (safe.x1 - safe.x0) / 2 - pad;
    const halfH = (safe.y1 - safe.y0) / 2 - pad;
    const mx = (safe.x0 + safe.x1) / 2, my = (safe.y0 + safe.y1) / 2;
    const txEdge = dx !== 0 ? halfW / Math.abs(dx) : 1e9;
    const tyEdge = dy !== 0 ? halfH / Math.abs(dy) : 1e9;
    const k = Math.min(txEdge, tyEdge);
    const ex = mx + dx * k, ey = my + dy * k;
    const pulse = 0.86 + 0.14 * Math.sin(now * 4.2);

    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(Math.atan2(dy, dx));
    ctx.fillStyle = rgba(col, pulse);
    if (diamond) {
      ctx.beginPath();
      ctx.moveTo(11, 0); ctx.lineTo(0, -7); ctx.lineTo(-9, 0); ctx.lineTo(0, 7);
      ctx.closePath(); ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(13, 0); ctx.lineTo(-7, -9); ctx.lineTo(-2, 0); ctx.lineTo(-7, 9);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    // Label just inside the safe edge.
    const inset = 38;
    const lx = ex - dx * inset;
    const ly = ey - dy * inset;
    const lines = [
      { text: name, font: [600, 12, UI_FONT, COL.cream] },
      { text: sub, font: [500, 10.5, MONO_FONT, col] },
    ];
    this._labelBox(ctx, lx, ly, lines, safe, { prefer: 'right', noConnector: true, offset: -55 });
    // Reposition: ensure the label stays inside; _labelBox clamped it.
  }

  _drawScaleBar(ctx, game, view) {
    const safe = view.safe;
    const scale = game.cam.scale;
    if (!isFinite(scale) || scale <= 0) return;
    const targetPx = game.isTouch ? 58 : 110;
    const rawKm = targetPx / scale;
    const pow = Math.pow(10, Math.floor(Math.log10(rawKm)));
    const m = rawKm / pow;
    const step = (m >= 5 ? 5 : m >= 2 ? 2 : 1) * pow;
    const px = step * scale;
    const x0 = safe.x0 + 10, y0 = safe.y1 - 14;
    ctx.save();
    ctx.strokeStyle = 'rgba(242,232,213,0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x0, y0 - 5); ctx.lineTo(x0, y0); ctx.lineTo(x0 + px, y0); ctx.lineTo(x0 + px, y0 - 5);
    ctx.stroke();
    setFont(ctx, 500, game.isTouch ? 9 : 10, MONO_FONT, '0.04em');
    ctx.fillStyle = 'rgba(242,232,213,0.72)';
    ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    const label = step >= 1 ? `${step} km` : `${Math.round(step * 1000)} m`;
    ctx.fillText(label, x0 + px + 6, y0 + 2);
    ctx.restore();
  }

  _drawScreenFx(ctx, game, now, w, h) {
    // Time warp border.
    if (game.warping) {
      ctx.save();
      const a = 0.16 + 0.07 * Math.sin(now * 5);
      ctx.strokeStyle = `rgba(255,198,109,${a})`;
      ctx.lineWidth = 5;
      ctx.strokeRect(2.5, 2.5, w - 5, h - 5);
      ctx.strokeStyle = `rgba(111,227,204,${a * 0.8})`;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(7.5, 7.5, w - 15, h - 15);
      ctx.restore();
    }
    const ship = game.ship;
    if (game.screen !== 'play' || !ship) return;
    // Hazard vignettes.
    const heat = ship.heatExposure || 0, rad = ship.radExposure || 0;
    if (heat > 0.02 || rad > 0.02) {
      ctx.save();
      const col = heat >= rad ? '255,120,60' : '170,130,255';
      const k = Math.max(heat, rad) * (0.25 + 0.08 * Math.sin(now * 6));
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.32, w / 2, h / 2, Math.max(w, h) * 0.72);
      g.addColorStop(0, `rgba(${col},0)`);
      g.addColorStop(1, `rgba(${col},${0.42 * k})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
    // Low hull pulse.
    if (ship.alive && ship.hull < game.stats.hullMax * 0.28) {
      const k = 0.22 + 0.1 * Math.sin(now * 5.5);
      ctx.save();
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.4, w / 2, h / 2, Math.max(w, h) * 0.72);
      g.addColorStop(0, 'rgba(255,60,80,0)');
      g.addColorStop(1, `rgba(255,60,80,${k})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  // =========================================================================
  // Close-view inset
  // =========================================================================
  _drawInset(ctx, game, now) {
    const r = game.inset.rect;
    const ship = game.ship;
    const size = r.w;
    const x0 = r.x, y0 = r.y;
    ctx.save();
    // Frame.
    ctx.fillStyle = 'rgba(8,14,25,0.9)';
    ctx.strokeStyle = 'rgba(242,232,213,0.26)';
    ctx.lineWidth = 1;
    roundRectPath(ctx, x0, y0, size, size, 8);
    ctx.fill();
    ctx.save();
    roundRectPath(ctx, x0, y0, size, size, 8);
    ctx.clip();

    const cx = x0 + size * 0.5, cy = y0 + size * 0.5;
    const pxPerKm = size * 0.36 / 1.45; // ship ~72% of the inset
    const near = game.nearestState;
    // Nearby surface (drawn in true orientation).
    if (near && near.body) {
      const b = near.body;
      const bs = near.state;
      const bpx = cx + (bs.pos.x - ship.x) * pxPerKm;
      const bpy = cy - (bs.pos.y - ship.y) * pxPerKm;
      const br = b.radius * pxPerKm;
      if (b.kind === 'star' || b.kind === 'blackhole') {
        if (Math.hypot(bpx - cx, bpy - cy) - br < size) {
          const g = ctx.createRadialGradient(bpx, bpy, Math.max(0, br * 0.9), bpx, bpy, br * 1.5 + 10);
          g.addColorStop(0, 'rgba(255,190,110,0.55)');
          g.addColorStop(1, 'rgba(255,150,80,0)');
          ctx.fillStyle = g;
          ctx.fillRect(x0, y0, size, size);
        }
      } else {
        const pal = b.palette || null;
        const base = pal ? pal.base : bodyBaseColor(b);
        const grad = ctx.createRadialGradient(bpx - br * 0.25, bpy - br * 0.25, br * 0.05, bpx, bpy, Math.max(1, br));
        grad.addColorStop(0, pal ? pal.light : '#c9cbd0');
        grad.addColorStop(0.55, base);
        grad.addColorStop(1, pal ? pal.dark : '#565b68');
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.arc(bpx, bpy, Math.max(1, br), 0, TAU); ctx.fill();
        ctx.strokeStyle = rgba(COL.cream, 0.45);
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }
    // Reference frame ticks.
    ctx.strokeStyle = 'rgba(242,232,213,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, y0 + 12); ctx.lineTo(cx, y0 + 20);
    ctx.moveTo(x0 + 12, cy); ctx.lineTo(x0 + 20, cy);
    ctx.stroke();

    // Velocity arrow relative to reference.
    if (game.ref) {
      const rvx = ship.vx - game.ref.vel.x, rvy = ship.vy - game.ref.vel.y;
      const sp = Math.hypot(rvx, rvy);
      if (sp > 0.05) {
        const ux = rvx / sp, uy = -rvy / sp;
        const len = size * 0.36;
        const sx0 = cx, sy0 = cy;
        const ex = sx0 + ux * len, ey = sy0 + uy * len;
        ctx.strokeStyle = 'rgba(111,227,204,0.9)';
        ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.moveTo(sx0 + ux * 6, sy0 + uy * 6); ctx.lineTo(ex, ey); ctx.stroke();
        const ang = Math.atan2(uy, ux);
        ctx.fillStyle = 'rgba(111,227,204,0.95)';
        ctx.save();
        ctx.translate(ex, ey); ctx.rotate(ang);
        ctx.beginPath(); ctx.moveTo(5, 0); ctx.lineTo(-4, -3.4); ctx.lineTo(-4, 3.4); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    }

    // Ship at large scale with all thrusters.
    const alt = near ? near.altitude : 999;
    drawShip(ctx, cx, cy, pxPerKm, ship.angle, {
      power: ship.engineFiring ? ship.power : 0,
      rcsL: ship.rcsL, rcsR: ship.rcsR,
      struts: alt < 4.5 || ship.landed,
      now, flick: now * 43 + 1.7, compact: false, landed: ship.landed, inset: true,
    });
    ctx.restore(); // clip

    // Legend text.
    setFont(ctx, 600, game.isTouch ? 7.5 : 9, MONO_FONT, '0.12em');
    ctx.fillStyle = 'rgba(242,232,213,0.72)';
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('CLOSE VIEW', x0 + 8, y0 + 6);
    const nearName = near && near.body ? near.body.name.toUpperCase() : '—';
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    setFont(ctx, 500, game.isTouch ? 7.5 : 8.5, MONO_FONT, '0.05em');
    ctx.fillStyle = 'rgba(255,198,109,0.85)';
    ctx.fillText(nearName, x0 + size - 8, y0 + size - 6);
    ctx.restore();
  }

  // =========================================================================
  // Map chart (T overlay)
  // =========================================================================
  drawMap(game, selectedId) {
    const cv = this.mapCanvas;
    if (!cv) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const cw = cv.clientWidth, ch = cv.clientHeight;
    if (cw < 4 || ch < 4) return;
    if (cv.width !== Math.round(cw * dpr) || cv.height !== Math.round(ch * dpr)) {
      cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
    }
    const ctx = this.mapCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    const sys = game.sys;
    const t = game.t;
    const w = cw, h = ch;

    // Background stars.
    ctx.fillStyle = '#060b14';
    ctx.fillRect(0, 0, w, h);
    const rng = makeRng((sys.seed || 1) + 77);
    for (let i = 0; i < 70; i++) {
      ctx.globalAlpha = rng.range(0.15, 0.55);
      ctx.fillStyle = rng.chance(0.2) ? '#a9c9ff' : '#f2e8d5';
      ctx.fillRect(rng.next() * w, rng.next() * h, rng.range(0.7, 1.5), rng.range(0.7, 1.5));
    }
    ctx.globalAlpha = 1;

    const extent = Math.max(sys.extent * 1.06, 60);
    const scale = Math.min(w * 0.44, h * 0.46) / extent;
    const cx = w / 2, cy = h / 2;
    const sx = (x) => cx + x * scale;
    const sy = (y) => cy - y * scale;
    const states = new Map();
    const stateOf = (b) => getBodyState(sys, b, t, states);

    // Hazard envelopes.
    for (const dz of sys.danger) {
      const b = sys.bodyById.get(dz.bodyId);
      if (!b) continue;
      const st = stateOf(b);
      ctx.save();
      ctx.setLineDash([3, 5]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = dz.type === 'heat' ? 'rgba(255,138,92,0.35)' : 'rgba(190,160,255,0.35)';
      ctx.beginPath(); ctx.arc(sx(st.pos.x), sy(st.pos.y), Math.max(2, dz.r1 * scale), 0, TAU); ctx.stroke();
      if (dz.type === 'rad' && dz.r0 > 0) {
        ctx.beginPath(); ctx.arc(sx(st.pos.x), sy(st.pos.y), Math.max(1, dz.r0 * scale), 0, TAU); ctx.stroke();
      }
      ctx.restore();
    }

    // Orbits.
    const targetPlace = game.targetId ? sys.placeById.get(game.targetId) : null;
    const mainPlace = game.mainTargetId ? sys.placeById.get(game.mainTargetId) : null;
    for (const b of sys.bodies) {
      if (!b.orbit) continue;
      const isT = targetPlace && targetPlace.body === b;
      const isM = mainPlace && mainPlace.body === b;
      const parent = b.orbit.parentId ? sys.bodyById.get(b.orbit.parentId) : null;
      let ox = 0, oy = 0;
      if (parent) { const ps = stateOf(parent); ox = ps.pos.x; oy = ps.pos.y; }
      const samples = this._orbitSamples(b.orbit);
      ctx.beginPath();
      for (let i = 0; i < samples.length; i += 2) {
        const x = sx(ox + samples[i]), y = sy(oy + samples[i + 1]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.lineWidth = 1;
      ctx.strokeStyle = isT ? 'rgba(255,198,109,0.55)' : isM ? 'rgba(255,198,109,0.35)'
        : b.orbit.parentId ? 'rgba(242,232,213,0.1)' : 'rgba(242,232,213,0.2)';
      ctx.stroke();
    }
    if (sys.binary) {
      for (const side of ['A', 'B']) {
        const frac = side === 'A' ? -sys.binary.fracB : sys.binary.fracA;
        const raw = sampleOrbit({ ...sys.binary.relOrbit, a: sys.binary.relOrbit.a * frac }, 64);
        ctx.beginPath();
        raw.forEach((p, i) => { if (i === 0) ctx.moveTo(sx(p.x), sy(p.y)); else ctx.lineTo(sx(p.x), sy(p.y)); });
        ctx.closePath();
        ctx.strokeStyle = 'rgba(255,198,109,0.35)'; ctx.stroke();
      }
    }

    // Bodies.
    for (const b of sys.bodies) {
      const st = stateOf(b);
      const x = sx(st.pos.x), y = sy(st.pos.y);
      const col = bodyBaseColor(b);
      const r = Math.max(b.debris ? 0.8 : b.kind === 'gate' || b.kind === 'station' ? 2.4 : 2.2,
        Math.min(16, b.radius * scale * 1.05));
      if (b.debris) {
        ctx.fillStyle = 'rgba(150,144,136,0.55)';
        ctx.fillRect(x - 0.7, y - 0.7, 1.4, 1.4);
        continue;
      }
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
      ctx.fillStyle = col; ctx.fill();
      if (b.kind === 'star' || b.kind === 'blackhole') {
        ctx.strokeStyle = rgba(b.kind === 'blackhole' ? '#ffb07a' : col, 0.55);
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(x, y, r + 3.2, 0, TAU); ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(242,232,213,0.38)'; ctx.lineWidth = 1; ctx.stroke();
      }
      if (b.kind === 'gate') {
        ctx.strokeStyle = COL.teal; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, r + 2, 0, TAU); ctx.stroke();
      }
    }

    // Line from ship to selected place.
    const ship = game.ship;
    const shx = sx(ship.x), shy = sy(ship.y);
    const selPlace = selectedId ? sys.placeById.get(selectedId) : null;
    if (selPlace) {
      const ss = stateOf(selPlace.body);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(242,232,213,0.42)';
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(shx, shy); ctx.lineTo(sx(ss.pos.x), sy(ss.pos.y)); ctx.stroke();
      // Selected highlight ring.
      const r = Math.max(9, Math.min(18, selPlace.body.radius * scale + 6));
      ctx.setLineDash([]);
      ctx.strokeStyle = COL.cream; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(sx(ss.pos.x), sy(ss.pos.y), r, 0, TAU); ctx.stroke();
      ctx.restore();
    }

    // Mission markers.
    const drawDiamond = (px, py, col, size) => {
      ctx.save();
      ctx.translate(px, py); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = col;
      ctx.fillRect(-size, -size, size * 2, size * 2);
      ctx.strokeStyle = 'rgba(7,12,21,0.8)'; ctx.lineWidth = 1.2;
      ctx.strokeRect(-size, -size, size * 2, size * 2);
      ctx.restore();
    };
    if (game.sideTargetId) {
      const pl = sys.placeById.get(game.sideTargetId);
      if (pl) { const s2 = stateOf(pl.body); drawDiamond(sx(s2.pos.x), sy(s2.pos.y), COL.teal, 4.5); }
    }
    if (mainPlace) {
      const s2 = stateOf(mainPlace.body);
      drawDiamond(sx(s2.pos.x), sy(s2.pos.y), COL.amber, 5);
    }
    if (targetPlace) {
      const s2 = stateOf(targetPlace.body);
      const x = sx(s2.pos.x), y = sy(s2.pos.y);
      ctx.strokeStyle = COL.amber; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(x, y, 12, 0, TAU); ctx.stroke();
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * 12, y + Math.sin(a) * 12);
        ctx.lineTo(x + Math.cos(a) * 17, y + Math.sin(a) * 17);
        ctx.stroke();
      }
    }

    // Ship.
    ctx.save();
    ctx.translate(shx, shy);
    ctx.rotate(-ship.angle);
    ctx.fillStyle = COL.cream;
    ctx.strokeStyle = COL.ink; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(9, 0); ctx.lineTo(-6, -5.2); ctx.lineTo(-3.5, 0); ctx.lineTo(-6, 5.2);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    if (!ship.landed) {
      ctx.strokeStyle = 'rgba(111,227,204,0.65)';
      ctx.lineWidth = 1.2;
      const rvx = ship.vx - game.ref.vel.x, rvy = ship.vy - game.ref.vel.y;
      const sp = Math.hypot(rvx, rvy);
      if (sp > 0.05) {
        const l = 16;
        ctx.beginPath(); ctx.moveTo(shx, shy);
        ctx.lineTo(shx + (rvx / sp) * l, shy - (rvy / sp) * l); ctx.stroke();
      }
    }

    // Labels: stars, selected, targets, main, planets. Greedy placement nudges
    // a label up or down when it would sit on top of one already placed.
    const labelled = [];
    const placedRects = [];
    const overlaps = (r) => placedRects.some((o) => !(r.x1 < o.x0 || r.x0 > o.x1 || r.y1 < o.y0 || r.y0 > o.y1));
    const addLabel = (b, text, col, bold) => {
      const st = stateOf(b);
      const x = sx(st.pos.x), y = sy(st.pos.y);
      const r = Math.max(4, Math.min(14, b.radius * scale * 1.05));
      const fs = bold ? 11 : 9.8;
      setFont(ctx, bold ? 600 : 500, fs, UI_FONT, '0.01em');
      const tw = ctx.measureText(text).width;
      let lx = x + r + 5;
      if (lx + tw > w - 6) lx = Math.max(4, x - r - 5 - tw);
      const offsets = [0, 12, -12, 24, -24, 36, -36];
      let ly = y - 3;
      let rect = null;
      for (const off of offsets) {
        const cy = y - 3 + off;
        if (cy < 11 || cy > h - 4) continue;
        const cand = { x0: lx - 2, x1: lx + tw + 2, y0: cy - fs - 1, y1: cy + 3 };
        if (!overlaps(cand)) { ly = cy; rect = cand; break; }
      }
      if (!rect) {
        const cy = y - 3;
        rect = { x0: lx - 2, x1: lx + tw + 2, y0: cy - fs - 1, y1: cy + 3 };
      }
      placedRects.push(rect);
      ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      ctx.fillStyle = 'rgba(6,11,20,0.8)';
      ctx.fillText(text, lx + 1, ly + 1);
      ctx.fillStyle = col;
      ctx.fillText(text, lx, ly);
    };
    for (const p of sys.places) {
      const b = p.body;
      const key = p.id;
      if (labelled.includes(key)) continue;
      const isSel = p.id === selectedId;
      const isTgt = p.id === game.targetId;
      const isMain = p.id === game.mainTargetId;
      const isStar = p.kind === 'star' || p.kind === 'blackhole';
      const isPlanet = p.kind === 'planet' || p.kind === 'gas';
      if (isTgt || isSel || isMain || isStar || (isPlanet && !game.isTouch) || (p.kind === 'gate')) {
        if (labelled.length > 16) break;
        labelled.push(key);
        addLabel(b, p.name, isTgt ? COL.amber : isSel ? COL.cream : isMain ? 'rgba(255,214,150,0.95)' : isStar ? '#ffe0b0' : 'rgba(242,232,213,0.78)', isTgt || isSel);
      }
    }
    ctx.strokeStyle = 'rgba(242,232,213,0.18)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  }
}

// ===========================================================================
// Ship drawing (world-scale vector art + flame + RCS puffs)
// ===========================================================================
function drawShip(ctx, cx, cy, pxPerKm, angle, opts) {
  const power = opts.power || 0;
  const rcsL = opts.rcsL || 0, rcsR = opts.rcsR || 0;
  const lw = clamp(0.5 / Math.max(pxPerKm, 0.2), 0.012, 0.09);
  const tiny = pxPerKm * 2.6 < 8;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(pxPerKm, -pxPerKm);
  ctx.rotate(angle);

  if (tiny && !opts.inset) {
    // Silhouette only at extreme distance.
    ctx.fillStyle = COL.cream;
    ctx.beginPath();
    ctx.moveTo(1.35, 0); ctx.lineTo(-1.0, 0.5); ctx.lineTo(-0.65, 0); ctx.lineTo(-1.0, -0.5);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    return;
  }

  // ---- Thrusters first (under the hull silhouette) ----
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // Main engine glow + flame.
  if (power > 0.01) {
    const flick = 0.9 + 0.1 * Math.sin((opts.flick || 0) * 1.0) + 0.04 * Math.sin((opts.flick || 0) * 2.7);
    const L = (0.55 + 2.35 * power) * flick;
    const w0 = 0.2, w1 = 0.16 * (0.65 + 0.45 * power);
    // Nozzle glow.
    const gg = ctx.createRadialGradient(-1.3, 0, 0.02, -1.3, 0, 0.9 + power * 1.5);
    gg.addColorStop(0, 'rgba(255,236,190,0.85)');
    gg.addColorStop(0.3, 'rgba(255,170,80,0.5)');
    gg.addColorStop(1, 'rgba(255,120,50,0)');
    ctx.fillStyle = gg;
    ctx.beginPath(); ctx.arc(-1.3, 0, 0.9 + power * 1.5, 0, TAU); ctx.fill();

    // Outer flame.
    ctx.beginPath();
    ctx.moveTo(-1.22, -w0);
    ctx.quadraticCurveTo(-1.3 - L * 0.35, -w1 * 1.2, -1.3 - L, 0);
    ctx.quadraticCurveTo(-1.3 - L * 0.35, w1 * 1.2, -1.22, w0);
    ctx.closePath();
    ctx.fillStyle = `rgba(255,138,60,${0.45 + 0.4 * power})`;
    ctx.fill();
    // Mid flame.
    const L2 = L * 0.66;
    ctx.beginPath();
    ctx.moveTo(-1.2, -w0 * 0.62);
    ctx.quadraticCurveTo(-1.3 - L2 * 0.35, -w1 * 0.8, -1.3 - L2, 0);
    ctx.quadraticCurveTo(-1.3 - L2 * 0.35, w1 * 0.8, -1.2, w0 * 0.62);
    ctx.closePath();
    ctx.fillStyle = `rgba(255,214,140,${0.6 + 0.35 * power})`;
    ctx.fill();
    // Core.
    const L3 = L * 0.34;
    ctx.beginPath();
    ctx.moveTo(-1.18, -w0 * 0.36);
    ctx.lineTo(-1.3 - L3, 0);
    ctx.lineTo(-1.18, w0 * 0.36);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,250,235,0.95)';
    ctx.fill();
  }

  // RCS puffs: turning left (CCW, rcsL>0) fires nose-right + tail-left.
  const puff = (x, y, dirY, a) => {
    if (a < 0.06) return;
    const len = (0.34 + 0.62 * a) * (0.9 + 0.1 * Math.sin((opts.flick || 0) * 1.6 + x * 4));
    ctx.beginPath();
    ctx.moveTo(x - 0.08, y);
    ctx.lineTo(x, y + dirY * len);
    ctx.lineTo(x + 0.08, y);
    ctx.closePath();
    ctx.fillStyle = `rgba(200,240,255,${0.35 + 0.55 * a})`;
    ctx.fill();
    const gg2 = ctx.createRadialGradient(x, y + dirY * 0.12, 0.01, x, y + dirY * 0.12, 0.3);
    gg2.addColorStop(0, `rgba(220,245,255,${0.5 * a})`);
    gg2.addColorStop(1, 'rgba(160,220,255,0)');
    ctx.fillStyle = gg2;
    ctx.beginPath(); ctx.arc(x, y + dirY * 0.12, 0.3, 0, TAU); ctx.fill();
  };
  if (rcsL > 0.06) {
    puff(0.98, -0.2, -1, rcsL);
    puff(-0.92, 0.3, 1, rcsL);
  }
  if (rcsR > 0.06) {
    puff(0.98, 0.2, 1, rcsR);
    puff(-0.92, -0.3, -1, rcsR);
  }
  ctx.restore();

  // ---- Landing struts ----
  if (opts.struts) {
    ctx.strokeStyle = '#c9c0ad';
    ctx.lineWidth = 0.075;
    ctx.lineCap = 'round';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(-0.62, s * 0.25);
      ctx.lineTo(-0.9, s * 0.62);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-0.92, s * 0.63, 0.075, 0, TAU);
      ctx.fillStyle = '#a79f8f'; ctx.fill();
    }
  }

  // ---- Fins ----
  ctx.fillStyle = '#d6c9b1';
  ctx.strokeStyle = rgba(COL.ink, 0.55);
  ctx.lineWidth = lw * 0.6;
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(-0.12, s * 0.34);
    ctx.lineTo(-0.84, s * 0.84);
    ctx.lineTo(-1.12, s * 0.8);
    ctx.lineTo(-0.84, s * 0.3);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    // Fin tip stripe.
    ctx.beginPath();
    ctx.moveTo(-0.84, s * 0.84);
    ctx.lineTo(-1.12, s * 0.8);
    ctx.lineTo(-0.99, s * 0.64);
    ctx.closePath();
    ctx.fillStyle = COL.amber; ctx.fill();
    ctx.fillStyle = '#d6c9b1';
  }

  // ---- Engine bell ----
  ctx.beginPath();
  ctx.moveTo(-1.02, -0.2);
  ctx.lineTo(-1.28, -0.28);
  ctx.lineTo(-1.28, 0.28);
  ctx.lineTo(-1.02, 0.2);
  ctx.closePath();
  ctx.fillStyle = '#4a566a';
  ctx.fill(); ctx.strokeStyle = rgba(COL.ink, 0.7); ctx.stroke();

  // ---- Fuselage ----
  const hull = [
    [1.36, 0], [0.96, -0.22], [0.42, -0.36], [-0.46, -0.36], [-0.9, -0.3],
    [-1.04, -0.2], [-1.04, 0.2], [-0.9, 0.3], [-0.46, 0.36], [0.42, 0.36], [0.96, 0.22],
  ];
  ctx.beginPath();
  for (let i = 0; i < hull.length; i++) {
    const [hx, hy] = hull[i];
    if (i === 0) ctx.moveTo(hx, hy); else ctx.lineTo(hx, hy);
  }
  ctx.closePath();
  const hg = ctx.createLinearGradient(0, -0.4, 0, 0.4);
  hg.addColorStop(0, '#fff6e6');
  hg.addColorStop(0.5, '#efe3cd');
  hg.addColorStop(1, '#c9bca6');
  ctx.fillStyle = hg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,28,40,0.85)';
  ctx.lineWidth = lw;
  ctx.stroke();

  // Amber belt.
  ctx.fillStyle = COL.amber;
  ctx.fillRect(0.02, -0.355, 0.15, 0.71);
  // Nose cap.
  ctx.beginPath();
  ctx.moveTo(1.36, 0); ctx.lineTo(1.06, -0.14); ctx.lineTo(1.06, 0.14); ctx.closePath();
  ctx.fillStyle = COL.amber; ctx.fill();

  // Cockpit.
  ctx.beginPath();
  ctx.ellipse(0.62, 0, 0.26, 0.135, 0, 0, TAU);
  ctx.fillStyle = '#143442';
  ctx.fill();
  ctx.strokeStyle = 'rgba(20,28,40,0.8)'; ctx.lineWidth = lw * 0.8; ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0.68, 0.035, 0.14, 0.055, 0, 0, TAU);
  ctx.fillStyle = 'rgba(111,227,204,0.55)'; ctx.fill();

  // Panel lines & hatches.
  ctx.strokeStyle = 'rgba(60,52,40,0.35)';
  ctx.lineWidth = lw * 0.55;
  ctx.beginPath();
  ctx.moveTo(-0.22, -0.35); ctx.lineTo(-0.22, 0.35);
  ctx.moveTo(0.3, -0.35); ctx.lineTo(0.3, 0.35);
  ctx.stroke();
  // RCS nozzle housings.
  ctx.fillStyle = '#3d495c';
  ctx.fillRect(0.9, -0.24, 0.12, 0.07);
  ctx.fillRect(0.9, 0.17, 0.12, 0.07);
  ctx.fillRect(-0.98, 0.25, 0.11, 0.07);
  ctx.fillRect(-0.98, -0.32, 0.11, 0.07);

  // Navigation lights at fin tips.
  ctx.fillStyle = COL.red;
  ctx.beginPath(); ctx.arc(-1.05, 0.8, 0.045, 0, TAU); ctx.fill();
  ctx.fillStyle = COL.safe;
  ctx.beginPath(); ctx.arc(-1.05, -0.8, 0.045, 0, TAU); ctx.fill();

  ctx.restore();
}
