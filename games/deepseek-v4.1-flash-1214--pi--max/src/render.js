/* ==========================================================================
 * ESCAPE-V — render.js
 * Canvas presentation: starfield, procedural bodies, camera, ship & thrusters,
 * guidance overlays, close-view inset, particles and the navigation map.
 * All drawing is in CSS pixels with a device-pixel-ratio backing store.
 * ========================================================================== */

let canvas = null, ctx = null, cssW = 0, cssH = 0, dpr = 1;
const MONO = 'ui-monospace, "SFMono-Regular", "Cascadia Mono", Consolas, "Courier New", monospace';
const SANS = '"Trebuchet MS", "Segoe UI", "Helvetica Neue", Arial, sans-serif';

const _bodySprites = new WeakMap();
const _glowSprites = new Map();
const _starfield = { layers: null };

function setupCanvas() {
  canvas = document.getElementById('space');
  ctx = canvas.getContext('2d', { alpha: true });
  resizeCanvas();
  window.addEventListener('resize', () => {
    resizeCanvas();
    if (typeof onWindowResize === 'function') onWindowResize();
  });
  window.addEventListener('orientationchange', () => setTimeout(() => {
    resizeCanvas();
    if (typeof onWindowResize === 'function') onWindowResize();
  }, 120));
}

function resizeCanvas() {
  if (!canvas) return;
  cssW = window.innerWidth;
  cssH = window.innerHeight;
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  canvas.style.width = cssW + 'px';
  canvas.style.height = cssH + 'px';
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (game && game.cam) { game.cam.screenW = cssW; game.cam.screenH = cssH; }
  if (typeof onWindowResize === 'function' && game && game.phase !== 'title') onWindowResize();
}

/* ---------- colour helpers ---------- */

function hexToRgba(hex, a) {
  if (!hex) return `rgba(255,255,255,${a})`;
  if (hex[0] !== '#') return hex;
  let h = hex.slice(1);
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function mixHex(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ar = (pa >> 16) & 255, ag = (pa >> 8) & 255, ab = pa & 255;
  const br = (pb >> 16) & 255, bg = (pb >> 8) & 255, bb = pb & 255;
  const r = Math.round(lerp(ar, br, t)), g = Math.round(lerp(ag, bg, t)), bl = Math.round(lerp(ab, bb, t));
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1);
}

/* ==========================================================================
 * Starfield background
 * ========================================================================== */

function initStarfield() {
  if (_starfield.layers) return;
  const rng = makeRng(0x5ea51de);
  const layers = [];
  const specs = [
    { count: Math.round(Math.min(130, (cssW * cssH) / 11000)), depth: 0.035, size: [0.55, 1.15], alpha: [0.25, 0.65] },
    { count: Math.round(Math.min(80, (cssW * cssH) / 19000)), depth: 0.085, size: [0.7, 1.5], alpha: [0.35, 0.8] },
    { count: Math.min(34, Math.round(cssW * cssH / 44000)), depth: 0.16, size: [1.0, 2.1], alpha: [0.45, 0.95] },
  ];
  const tints = ['#dfe9e6', '#bcd8e5', '#f4dcb4', '#d7c7ef', '#a6d8d3'];
  for (const sp of specs) {
    const stars = [];
    for (let i = 0; i < sp.count; i++) {
      stars.push({
        x: rng(), y: rng(), size: rng.range(sp.size[0], sp.size[1]), alpha: rng.range(sp.alpha[0], sp.alpha[1]),
        tint: rng.pick(tints), tw: rng.range(0.4, 1.8), ph: rng.range(0, TAU),
      });
    }
    layers.push({ depth: sp.depth, stars });
  }
  _starfield.layers = layers;
}

function drawStarfield(now, cam) {
  if (!ctx) return;
  initStarfield();
  const W = cssW, H = cssH;
  // Soft nebula washes anchored loosely to the deepest layer.
  const t = now / 1000;
  for (const layer of _starfield.layers) {
    const ox = -cam.x * cam.zoom * layer.depth * 14;
    const oy = cam.y * cam.zoom * layer.depth * 14;
    for (const st of layer.stars) {
      let x = (st.x * W + ox) % W; if (x < 0) x += W;
      let y = (st.y * H + oy) % H; if (y < 0) y += H;
      const a = st.alpha * (0.8 + 0.2 * Math.sin(t * st.tw + st.ph));
      ctx.globalAlpha = a;
      ctx.fillStyle = st.tint;
      const s = st.size;
      ctx.fillRect(x, y, s, s);
      if (s > 1.55) {
        ctx.globalAlpha = a * 0.25;
        ctx.fillRect(x - 1.4, y + s * 0.5 - 0.35, s + 2.8, 0.7);
        ctx.fillRect(x + s * 0.5 - 0.35, y - 1.4, 0.7, s + 2.8);
      }
    }
  }
  ctx.globalAlpha = 1;
}

/* ==========================================================================
 * Procedural body texture sprites
 * ========================================================================== */

function getBodySprite(body) {
  let c = _bodySprites.get(body);
  if (c) return c;
  const S = 384;
  c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  const rng = makeRng((body.seed || 7) * 7919 + (body.idx + 3) * 131 + 17);
  const pal = body.palette || { base: '#888', dark: '#333', light: '#ccc', accent: '#666' };
  g.save();
  g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, TAU); g.clip();

  // Soft-edged organic patch.
  const soft = (x, y, rx, ry, rot, color, alpha) => {
    g.save();
    g.translate(x, y); g.rotate(rot || 0); g.scale(Math.max(1, rx), Math.max(1, ry));
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    gr.addColorStop(0, hexToRgba(color, alpha));
    gr.addColorStop(0.58, hexToRgba(color, alpha * 0.82));
    gr.addColorStop(1, hexToRgba(color, 0));
    g.fillStyle = gr;
    g.beginPath(); g.arc(0, 0, 1, 0, TAU); g.fill();
    g.restore();
  };
  const blob = (x, y, rx, ry, rot, color, alpha) => {
    g.save();
    g.globalAlpha = alpha == null ? 1 : alpha;
    g.fillStyle = color;
    g.beginPath();
    g.ellipse(x, y, rx, ry, rot || 0, 0, TAU);
    g.fill();
    g.restore();
  };

  if (body.style === 'bands') {
    // Vertical base gradient.
    const bg = g.createLinearGradient(0, 0, 0, S);
    bg.addColorStop(0, pal.dark); bg.addColorStop(0.28, pal.base); bg.addColorStop(0.55, pal.light); bg.addColorStop(0.78, pal.base); bg.addColorStop(1, pal.dark);
    g.globalAlpha = 0.9; g.fillStyle = bg; g.fillRect(0, 0, S, S); g.globalAlpha = 1;
    const bands = 11 + Math.floor(rng() * 4);
    for (let i = 0; i < bands; i++) {
      const y = (i / bands) * S + rng.range(-9, 9);
      const h = S / bands * rng.range(0.45, 1.25);
      const col = rng.pick([pal.dark, pal.base, pal.light, pal.accent, mixHex(pal.base, pal.light, 0.35), mixHex(pal.base, pal.dark, 0.3)]);
      g.globalAlpha = rng.range(0.28, 0.62);
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(-10, y);
      for (let x = -10; x <= S + 10; x += 24) {
        g.lineTo(x, y + Math.sin(x * 0.026 + i * 1.7) * 8 + Math.sin(x * 0.011 + i) * 5);
      }
      for (let x = S + 10; x >= -10; x -= 24) {
        g.lineTo(x, y + h + Math.sin(x * 0.02 + i * 2.3) * 9);
      }
      g.closePath(); g.fill();
    }
    g.globalAlpha = 1;
    // Soft turbulent curls and bright cloud bands.
    for (let i = 0; i < 18; i++) {
      soft(rng.range(20, S - 20), rng.range(30, S - 30), rng.range(26, 74), rng.range(4, 11), rng.range(-0.3, 0.3), rng.chance(0.5) ? pal.light : pal.dark, rng.range(0.16, 0.34));
    }
    // Great storm oval with a soft eye.
    const sx = rng.range(S * 0.3, S * 0.7), sy = rng.range(S * 0.38, S * 0.64);
    soft(sx, sy, rng.range(48, 72), rng.range(24, 34), 0.05, pal.accent, 0.85);
    soft(sx - 5, sy - 2, rng.range(26, 38), rng.range(11, 17), 0.05, pal.light, 0.5);
    g.strokeStyle = hexToRgba(pal.dark, 0.4); g.lineWidth = 2.4;
    for (let i = 0; i < 3; i++) {
      g.beginPath(); g.ellipse(sx, sy, 48 - i * 9, 24 - i * 4.5, 0.05, 0.3, Math.PI * 1.2); g.stroke();
    }
  } else if (body.style === 'ocean') {
    const bg = g.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, mixHex(pal.base, pal.light, 0.18)); bg.addColorStop(0.5, pal.base); bg.addColorStop(1, pal.dark);
    g.fillStyle = bg; g.fillRect(0, 0, S, S);
    // Deep basins and shallow shelves.
    for (let i = 0; i < 9; i++) soft(rng.range(0, S), rng.range(0, S), rng.range(46, 110), rng.range(28, 64), rng.range(0, TAU), pal.dark, rng.range(0.28, 0.46));
    for (let i = 0; i < 6; i++) soft(rng.range(0, S), rng.range(0, S), rng.range(36, 80), rng.range(18, 42), rng.range(0, TAU), mixHex(pal.base, pal.light, 0.55), rng.range(0.18, 0.3));
    // Continents: clusters of soft land blobs with highland centres.
    for (let c = 0; c < 6; c++) {
      const cx = rng.range(48, S - 48), cy = rng.range(62, S - 58);
      const landCol = mixHex(pal.accent, rng.chance(0.55) ? '#5f8c68' : pal.dark, rng.range(0.4, 0.7));
      for (let k = 0; k < 9; k++) {
        soft(cx + rng.range(-52, 52), cy + rng.range(-32, 32), rng.range(14, 38), rng.range(10, 25), rng.range(0, TAU), mixHex(landCol, pal.dark, rng.range(0, 0.25)), rng.range(0.72, 0.92));
      }
      for (let k = 0; k < 4; k++) {
        soft(cx + rng.range(-28, 28), cy + rng.range(-16, 16), rng.range(7, 18), rng.range(5, 11), rng.range(0, TAU), mixHex(pal.accent, pal.light, 0.45), rng.range(0.5, 0.7));
      }
    }
    // Cloud bands and cyclones.
    for (let i = 0; i < 14; i++) {
      soft(rng.range(0, S), rng.range(48, S - 48), rng.range(30, 68), rng.range(4, 9), rng.range(-0.26, 0.26), '#f2fbfb', rng.range(0.10, 0.22));
    }
    for (let i = 0; i < 4; i++) {
      const x = rng.range(70, S - 70), y = rng.range(90, S - 90);
      g.strokeStyle = 'rgba(240,252,252,.18)'; g.lineWidth = 2.5;
      g.beginPath(); g.ellipse(x, y, rng.range(15, 26), rng.range(7, 12), rng.range(0, TAU), 0.3, 5.2); g.stroke();
    }
    // Polar caps.
    soft(S / 2, 2, 165, 42, 0, '#f1fbfb', 0.86);
    soft(S / 2, S - 2, 165, 42, 0, '#f1fbfb', 0.82);
  } else if (body.style === 'ice') {
    const bg = g.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, pal.light); bg.addColorStop(0.45, pal.base); bg.addColorStop(1, pal.dark);
    g.fillStyle = bg; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 12; i++) soft(rng.range(0, S), rng.range(0, S), rng.range(34, 96), rng.range(22, 62), rng.range(0, TAU), rng.chance(0.55) ? pal.dark : pal.light, rng.range(0.18, 0.38));
    // Cracks and pressure ridges.
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (let i = 0; i < 15; i++) {
      let x = rng.range(0, S), y = rng.range(0, S);
      g.strokeStyle = rng.chance(0.55) ? pal.light : pal.dark;
      g.globalAlpha = rng.range(0.25, 0.5);
      g.lineWidth = rng.range(1.2, 3.2);
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 5; k++) { x += rng.range(-46, 46); y += rng.range(-30, 30); g.lineTo(x, y); }
      g.stroke();
    }
    g.globalAlpha = 1; g.setLineDash([12, 7]); g.strokeStyle = hexToRgba(pal.dark, 0.2); g.lineWidth = 7;
    g.beginPath(); g.ellipse(S * 0.48, S * 0.55, 128, 74, 0.35, 0, TAU); g.stroke();
    g.setLineDash([]);
    soft(S / 2, 8, 162, 36, 0, pal.light, 0.7);
    soft(S / 2, S - 8, 166, 38, 0, pal.light, 0.65);
  } else if (body.style === 'lava') {
    g.fillStyle = pal.dark; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 20; i++) soft(rng.range(0, S), rng.range(0, S), rng.range(28, 86), rng.range(18, 56), rng.range(0, TAU), rng.chance(0.55) ? pal.base : mixHex(pal.base, pal.dark, 0.55), rng.range(0.4, 0.7));
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (let i = 0; i < 20; i++) {
      let x = rng.range(0, S), y = rng.range(0, S);
      g.strokeStyle = rng.chance(0.32) ? pal.accent : mixHex(pal.light, '#ffd27a', 0.4);
      g.globalAlpha = rng.range(0.58, 0.95);
      g.lineWidth = rng.range(1.8, 5.2);
      g.shadowColor = '#ff6a2a'; g.shadowBlur = 12;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 4; k++) { x += rng.range(-46, 46); y += rng.range(-34, 34); g.lineTo(x, y); }
      g.stroke();
    }
    g.shadowBlur = 0; g.globalAlpha = 1;
    // Cooled basalt plates.
    for (let i = 0; i < 12; i++) soft(rng.range(0, S), rng.range(0, S), rng.range(12, 32), rng.range(8, 22), rng.range(0, TAU), '#150f13', rng.range(0.45, 0.7));
  } else if (body.style === 'toxic') {
    const bg = g.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, mixHex(pal.base, pal.light, 0.35)); bg.addColorStop(0.55, pal.base); bg.addColorStop(1, pal.dark);
    g.fillStyle = bg; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 18; i++) soft(rng.range(0, S), rng.range(0, S), rng.range(32, 92), rng.range(20, 58), rng.range(0, TAU), rng.pick([pal.dark, mixHex(pal.base, pal.light, 0.5), pal.accent, '#3e5c33']), rng.range(0.28, 0.5));
    for (let i = 0; i < 8; i++) {
      const x = rng.range(50, S - 50), y = rng.range(50, S - 50);
      soft(x, y, rng.range(26, 46), rng.range(16, 28), rng.range(0, TAU), mixHex(pal.accent, pal.light, 0.45), 0.62);
      g.strokeStyle = hexToRgba(pal.light, 0.3); g.lineWidth = 3;
      g.beginPath(); g.arc(x, y, rng.range(12, 24), rng.range(0, TAU), rng.range(0, TAU) + 2.8); g.stroke();
    }
    for (let i = 0; i < 14; i++) soft(rng.range(20, S - 20), rng.range(40, S - 40), rng.range(40, 86), rng.range(4, 9), rng.range(-0.25, 0.25), '#eef2b2', rng.range(0.14, 0.28));
  } else {
    // Rock / desert / scorched: mottled regolith, soft shading and crisp craters.
    const bg = g.createLinearGradient(0, 0, S, S);
    bg.addColorStop(0, mixHex(pal.base, pal.light, 0.25)); bg.addColorStop(0.55, pal.base); bg.addColorStop(1, pal.dark);
    g.fillStyle = bg; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 22; i++) soft(rng.range(0, S), rng.range(0, S), rng.range(28, 96), rng.range(18, 62), rng.range(0, TAU), rng.chance(0.55) ? pal.dark : pal.light, rng.range(0.14, 0.32));
    // Broad maria / dune seas.
    for (let i = 0; i < 5; i++) soft(rng.range(40, S - 40), rng.range(40, S - 40), rng.range(50, 84), rng.range(28, 48), rng.range(0, TAU), pal.dark, 0.26);
    // Craters.
    for (let i = 0; i < 26; i++) {
      const x = rng.range(24, S - 24), y = rng.range(24, S - 24), r = rng.range(5, 24);
      soft(x, y, r * 1.5, r * 1.35, rng.range(0, TAU), pal.dark, 0.34);
      blob(x, y, r * 1.08, r * 0.95, rng.range(0, TAU), pal.dark, 0.5);
      blob(x - r * 0.14, y - r * 0.14, r * 0.82, r * 0.72, 0, mixHex(pal.base, pal.light, 0.18), 0.86);
      g.globalAlpha = 0.45; g.strokeStyle = pal.light; g.lineWidth = Math.max(1.2, r * 0.12);
      g.beginPath(); g.arc(x, y, r, Math.PI * 0.9, Math.PI * 1.82); g.stroke();
      g.globalAlpha = 0.22; g.strokeStyle = '#000';
      g.beginPath(); g.arc(x, y, r, 0.05, Math.PI * 0.85); g.stroke();
      g.globalAlpha = 1;
    }
    // Canyons and ridges.
    for (let i = 0; i < 8; i++) {
      let x = rng.range(0, S), y = rng.range(0, S);
      g.strokeStyle = rng.chance(0.55) ? pal.accent : pal.dark;
      g.globalAlpha = rng.range(0.2, 0.4); g.lineWidth = rng.range(2, 5); g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 4; k++) { x += rng.range(-36, 50); y += rng.range(-28, 28); g.lineTo(x, y); }
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  // Fine speckle.
  for (let i = 0; i < 150; i++) {
    g.globalAlpha = rng.range(0.025, 0.09);
    g.fillStyle = rng.chance(0.5) ? '#ffffff' : '#000000';
    g.fillRect(rng.range(0, S), rng.range(0, S), rng.range(1, 3), rng.range(1, 3));
  }
  g.restore();
  _bodySprites.set(body, c);
  return c;
}

function getGlowSprite(key, color, inner) {
  let c = _glowSprites.get(key);
  if (c) return c;
  c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, inner || color);
  gr.addColorStop(0.18, color);
  gr.addColorStop(0.45, hexToRgba(color, 0.28));
  gr.addColorStop(0.75, hexToRgba(color, 0.07));
  gr.addColorStop(1, hexToRgba(color, 0));
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  _glowSprites.set(key, c);
  return c;
}

/* ==========================================================================
 * Camera
 * ========================================================================== */

function viewport() {
  return { W: cssW, H: cssH };
}

function cameraRectForWorld() {
  const W = cssW, H = cssH;
  const r = game.uiRects || {};
  const mobile = W <= 800;
  if (H <= 560 && W > 800) {
    // Short landscape window: keep the ship and target in the band between top panels and the deck.
    const y0 = r.top ? r.top.bottom + 6 : 84;
    let y1 = (r.condition ? r.condition.top : H - 160) - 8;
    if (y1 - y0 < 74) y1 = y0 + 74;
    const x0 = r.secondary ? r.secondary.right + 10 : 12;
    return { x: x0, y: y0, w: W - x0 - 10, h: y1 - y0, cx: (x0 + W - 10) / 2, cy: (y0 + y1) / 2 };
  }
  let x0 = 14, x1 = W - 14, y0 = r.top ? r.top.bottom + 8 : 150, y1 = r.condition ? r.condition.top - 12 : H - 300;
  if (!mobile) {
    x0 = 22; x1 = W - 22;
    y0 = r.top ? r.top.bottom + 16 : 130;
    y1 = r.condition ? r.condition.top - 22 : H - 90;
    const leftEdge = Math.max(r.flight ? r.flight.right : 0, r.secondary ? r.secondary.right : 0);
    if (leftEdge > 0) x0 = Math.min(leftEdge + 16, W * 0.3);
    if (r.commsVisible) {
      // Reserve a little space above low messages so the ship is rarely hidden by them.
      y1 = Math.min(y1, (r.comms ? r.comms.top : y1) - 6);
    }
  } else {
    y0 = r.top ? r.top.bottom + 8 : 160;
    y1 = (r.condition ? r.condition.top : H - 270) - 10;
    // Reserve the comms band above the condition strip.
    y1 -= 72;
  }
  if (y1 - y0 < 140) y1 = y0 + 140;
  if (x1 - x0 < 120) x1 = x0 + 120;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

function cameraRectForSystem() {
  const W = cssW, H = cssH;
  const r = game.uiRects || {};
  const mobile = W <= 800;
  let x0 = 14, x1 = W - 14;
  let y0 = r.top ? r.top.bottom + 6 : 120;
  let y1 = r.condition ? r.condition.top - 10 : H - 80;
  if (!mobile) { x0 = 26; x1 = W - 26; y0 = r.top ? r.top.bottom + 10 : 120; y1 = r.condition ? r.condition.top - 16 : H - 84; }
  if (y1 - y0 < 150) y1 = y0 + 150;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

function systemMinZoom(sys) {
  return Math.max(CAM_MIN_ZOOM, Math.min(cssW * 0.90, cssH * 0.86) / (2 * (sys.viewRadius || 2000) * 1.04));
}

function cameraCenterForPoint(wx, wy, zoom, rect, screenX, screenY) {
  // Camera position that puts world point (wx,wy) at screen position (screenX,screenY).
  return {
    x: wx - (screenX - cssW / 2) / zoom,
    y: wy + (screenY - cssH / 2) / zoom,
  };
}

function fitWorldPoints(points, rect, maxZoom, padX, padY) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const dx = Math.max(0, maxX - minX), dy = Math.max(0, maxY - minY);
  const px = padX != null ? padX : 0.84, py = padY != null ? padY : 0.78;
  // Small floor extents keep a target right next to the ship from zooming to infinity.
  const zoom = Math.min(rect.w * px / Math.max(dx, 36), rect.h * py / Math.max(dy, 28), maxZoom);
  return { zoom, minX, maxX, minY, maxY, dx, dy, mx: (minX + maxX) / 2, my: (minY + maxY) / 2 };
}

function snapCamera() {
  if (!game.cam) return;
  game.cam.ready = false;
  game.cam.target = null;
}

function keepShipInView(cx, cy, zoom) {
  const ship = game.ship, W = cssW, H = cssH;
  const m = 30;
  let sx = W / 2 + (ship.x - cx) * zoom;
  let sy = H / 2 - (ship.y - cy) * zoom;
  if (sx < m) cx -= (m - sx) / zoom;
  else if (sx > W - m) cx += (sx - (W - m)) / zoom;
  if (sy < m) cy += (m - sy) / zoom;
  else if (sy > H - m) cy -= (sy - (H - m)) / zoom;
  return { x: cx, y: cy };
}

function computeCameraTarget() {
  const ship = game.ship, sys = game.sys, cam = game.cam;
  const mobile = cssW <= 800 || cssH <= 560;
  const rect = cameraRectForWorld();
  const logMin = Math.log(Math.max(CAM_MIN_ZOOM, systemMinZoom(sys) * 0.96));
  const logMax = Math.log(CAM_MAX_ZOOM);
  const ZMIN = Math.exp(logMin), ZMAX = Math.exp(logMax);
  const bias = cam.userBias;

  // Holding V: whole-system view, ignoring manual zoom.
  if (game.input.vHold) {
    const srect = cameraRectForSystem();
    const fit = Math.min(srect.w * 0.92, srect.h * 0.92) / (2 * sys.viewRadius * 1.03);
    const zoom = clamp(fit, CAM_MIN_ZOOM, CAM_MAX_ZOOM);
    const pos = cameraCenterForPoint(0, 0, zoom, srect, srect.cx, srect.cy);
    return { mode: 'system', x: pos.x, y: pos.y, zoom, fitZoom: zoom, rect: srect, ZMIN, ZMAX };
  }

  const pred = game.prediction;
  const simNow = game.tick * H;
  const landedBody = ship.landedBodyId ? sys.byId[ship.landedBodyId] : null;
  const dom = ship.dominantId ? sys.byId[ship.dominantId] : null;
  const states = bodyStatesAt(sys, game.tick * H);
  let tti = Infinity;
  if (pred && pred.hit && pred.sysIndex === sys.index) tti = pred.hit.t - simNow;
  let altGap = Infinity, domState = null;
  if (dom) {
    domState = states[dom.idx];
    altGap = Math.hypot(ship.x - domState.x, ship.y - domState.y) - (dom.R + SHIP_CONTACT_R);
  }

  // Landed: compose the ship on the surface, slightly above centre so the horizon shows below.
  if (landedBody) {
    const baseZoom = mobile ? 5.6 : 5.2;
    const zoom = clamp(baseZoom * Math.pow(2, bias), ZMIN, ZMAX);
    const sb = states[landedBody.idx];
    const nx = Math.cos(ship.landAngle), ny = Math.sin(ship.landAngle);
    const anchorX = sb.x + nx * (landedBody.R + 6), anchorY = sb.y + ny * (landedBody.R + 6);
    const sx = rect.x + rect.w * (mobile ? 0.60 : 0.50);
    const sy = rect.y + rect.h * 0.44;
    const pos = cameraCenterForPoint(anchorX, anchorY, zoom, rect, sx, sy);
    const clamped = keepShipInView(pos.x, pos.y, zoom);
    return { mode: 'close', x: clamped.x, y: clamped.y, zoom, fitZoom: baseZoom, rect, ZMIN, ZMAX };
  }

  // About to land or hit: frame the ship and the predicted contact point.
  if (pred && pred.hit && pred.sysIndex === sys.index && tti >= -0.05 && tti <= 10) {
    const fit = fitWorldPoints([{ x: ship.x, y: ship.y }, { x: pred.hit.x, y: pred.hit.y }], rect, mobile ? 5.0 : 5.2, 0.78, 0.72);
    const baseZoom = clamp(fit.zoom, 2.7, mobile ? 5.0 : 5.2);
    const zoom = clamp(baseZoom * Math.pow(2, bias), ZMIN, ZMAX);
    const fitCam = cameraCenterForPoint(fit.mx, fit.my, zoom, rect, rect.cx, rect.cy);
    const shipCam = cameraCenterForPoint(ship.x, ship.y, zoom, rect, rect.cx, rect.cy);
    const em = smoothstep(0, Math.log(2.2), Math.log(Math.max(1e-6, zoom / baseZoom)));
    const c = keepShipInView(lerp(fitCam.x, shipCam.x, em), lerp(fitCam.y, shipCam.y, em), zoom);
    return { mode: 'close', x: c.x, y: c.y, zoom, fitZoom: baseZoom, rect, ZMIN, ZMAX };
  }

  // Hovering very low over a pad: show the ship and the nearby ground.
  const hovering = dom && dom.landable && altGap < 22 && Math.hypot(ship.vx, ship.vy) < 90;
  if (hovering && domState) {
    const dx = ship.x - domState.x, dy = ship.y - domState.y;
    const d = Math.hypot(dx, dy) || 1;
    const px = domState.x + dx / d * (dom.R + 1), py = domState.y + dy / d * (dom.R + 1);
    const fit = fitWorldPoints([{ x: ship.x, y: ship.y }, { x: px, y: py }], rect, 5.2, 0.64, 0.6);
    const baseZoom = clamp(fit.zoom * 1.08, 2.9, mobile ? 5.2 : 5.2);
    const zoom = clamp(baseZoom * Math.pow(2, bias), ZMIN, ZMAX);
    const fitCam = cameraCenterForPoint(fit.mx, fit.my, zoom, rect, rect.cx, rect.cy);
    const shipCam = cameraCenterForPoint(ship.x, ship.y, zoom, rect, rect.cx, rect.cy);
    const em = smoothstep(0, Math.log(2.2), Math.log(Math.max(1e-6, zoom / baseZoom)));
    const c = keepShipInView(lerp(fitCam.x, shipCam.x, em), lerp(fitCam.y, shipCam.y, em), zoom);
    return { mode: 'close', x: c.x, y: c.y, zoom, fitZoom: baseZoom, rect, ZMIN, ZMAX };
  }

  // Normal travel view: frame ship + target; manual zoom-in slides the camera onto the ship.
  const tRes = resolveTarget(game.target);
  const targetPos = tRes ? { x: tRes.x, y: tRes.y } : { x: ship.x + Math.cos(ship.heading) * 160, y: ship.y + Math.sin(ship.heading) * 160 };
  const fit = fitWorldPoints([{ x: ship.x, y: ship.y }, targetPos], rect, 100, 0.84, 0.78);
  const baseZoom = clamp(fit.zoom, ZMIN, CAM_MAX_ZOOM);
  const zoom = clamp(baseZoom * Math.pow(2, bias), ZMIN, ZMAX);
  const fitCam = cameraCenterForPoint(fit.mx, fit.my, zoom, rect, rect.cx, rect.cy);
  const shipCam = cameraCenterForPoint(ship.x, ship.y, zoom, rect, rect.cx, rect.cy);
  let cx = fitCam.x, cy = fitCam.y;
  if (zoom > baseZoom * 1.01) {
    const em = smoothstep(0, Math.log(2.2), Math.log(zoom / baseZoom));
    cx = lerp(cx, shipCam.x, em); cy = lerp(cy, shipCam.y, em);
  }
  const c = keepShipInView(cx, cy, zoom);
  return { mode: 'auto', x: c.x, y: c.y, zoom, fitZoom: baseZoom, rect, ZMIN, ZMAX };
}

function updateCamera(dt) {
  const cam = game.cam;
  cam.screenW = cssW; cam.screenH = cssH;
  if (game.phase === 'title') { updateTitleCamera(dt); return; }
  const tgt = computeCameraTarget();
  cam.mode = tgt.mode;
  cam.fitZoom = tgt.fitZoom;
  cam.rect = tgt.rect;
  if (tgt.mode === 'auto' || tgt.mode === 'close') {
    // Clamp the persistent user zoom bias so it never becomes stuck beyond the range.
    const fit = Math.max(1e-6, tgt.fitZoom || 1);
    cam.fitZoom = fit;
  }
  if (!cam.ready) {
    cam.x = tgt.x; cam.y = tgt.y; cam.zoom = tgt.zoom; cam.logZoom = Math.log(tgt.zoom);
    cam.ready = true;
    cam.userBias = clamp(cam.userBias, -6, 6);
  } else {
    const zRate = cam.mode === 'system' ? 3.0 : CAM_ZOOM_RATE;
    const pRate = cam.mode === 'system' ? 4.2 : CAM_PAN_RATE;
    const targetLog = Math.log(tgt.zoom);
    cam.logZoom += (targetLog - cam.logZoom) * expSmooth(zRate, dt);
    cam.zoom = Math.exp(cam.logZoom);
    cam.x += (tgt.x - cam.x) * expSmooth(pRate, dt);
    cam.y += (tgt.y - cam.y) * expSmooth(pRate, dt);
  }
  // Hard guarantee: even mid-glide (target switches, zooming from close to system view),
  // the ship may never leave the viewport. Nudge the camera only as much as needed.
  if (game.phase === 'playing') {
    const ship = game.ship, W = cssW, H = cssH, m = 30;
    let sx = W / 2 + (ship.x - cam.x) * cam.zoom;
    let sy = H / 2 - (ship.y - cam.y) * cam.zoom;
    if (sx < m) cam.x -= (m - sx) / cam.zoom;
    else if (sx > W - m) cam.x += (sx - (W - m)) / cam.zoom;
    if (sy < m) cam.y += (m - sy) / cam.zoom;
    else if (sy > H - m) cam.y -= (sy - (H - m)) / cam.zoom;
  }
  cam.shake *= Math.exp(-4.6 * dt);
  if (cam.shake < 0.02) cam.shake = 0;
  // Close-view inset fades in whenever the main view makes the ship too small to read its heading.
  const wantInset = (cam.zoom * SHIP_LEN < 31) ? 1 : 0;
  cam.closeAlpha += (wantInset - cam.closeAlpha) * expSmooth(7, dt);
  if (cam.closeAlpha < 0.005) cam.closeAlpha = 0;
  // Clamp ship on screen after smoothing, just in case a reference change glides past.
}

function updateTitleCamera(dt) {
  const tc = game.title.cam, sys = game.title.sys;
  if (!sys) return;
  const W = cssW, H = cssH;
  const fit = Math.min(W * 0.9, H * 0.62) / (2 * sys.viewRadius * 1.04);
  const zoom = clamp(fit, CAM_MIN_ZOOM, CAM_MAX_ZOOM) * 1.06;
  const wide = W > 900;
  const desired = {
    x: wide ? -W * 0.17 / zoom : 0,
    y: wide ? H * 0.03 / zoom : -H * 0.04 / zoom,
    zoom,
  };
  if (!tc.ready) {
    tc.x = desired.x; tc.y = desired.y; tc.zoom = desired.zoom; tc.ready = true;
  } else {
    tc.x += (desired.x - tc.x) * expSmooth(1.5, dt);
    tc.y += (desired.y - tc.y) * expSmooth(1.5, dt);
    tc.zoom += (desired.zoom - tc.zoom) * expSmooth(1.5, dt);
  }
}

/* ==========================================================================
 * Particles
 * ========================================================================== */

function spawnHitFx(x, y, count) {
  for (let i = 0; i < (count || 8); i++) {
    const a = Math.random() * TAU, sp = 8 + Math.random() * 34;
    game.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.5 + Math.random() * 0.5, maxLife: 1, size: 1 + Math.random() * 2.4, color: Math.random() < 0.5 ? '#f2b866' : '#dce9e6', kind: 'spark', drag: 1.4 });
  }
}

function spawnClaimFx(x, y) {
  for (let i = 0; i < 18; i++) {
    const a = Math.random() * TAU, sp = 12 + Math.random() * 30;
    game.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.7 + Math.random() * 0.6, maxLife: 1.3, size: 1 + Math.random() * 2.2, color: Math.random() < 0.5 ? '#7de3dc' : '#f2b866', kind: 'spark', drag: 1.6 });
  }
}

function spawnDustFx(body) {
  const sys = game.sys, ship = game.ship;
  if (!ship.landedBodyId) return;
  const bs = bodyStatesAt(sys, game.tick * H)[body.idx];
  const nx = Math.cos(ship.landAngle), ny = Math.sin(ship.landAngle);
  const tx = -ny, ty = nx;
  const px = bs.x + nx * (body.R + 0.5), py = bs.y + ny * (body.R + 0.5);
  for (let i = 0; i < 14; i++) {
    const side = Math.random() < 0.5 ? -1 : 1;
    const sp = 3 + Math.random() * 11;
    game.particles.push({
      x: px + tx * side * Math.random() * 3, y: py + ty * side * Math.random() * 3,
      vx: bs.vx + nx * (2 + Math.random() * 8) + tx * side * sp,
      vy: bs.vy + ny * (2 + Math.random() * 8) + ty * side * sp,
      life: 0.6 + Math.random() * 0.7, maxLife: 1.3, size: 1 + Math.random() * 2,
      color: body.ambient || body.palette && body.palette.light || '#c9c2b2', kind: 'dust', drag: 1.2,
    });
  }
}

function spawnExplosionFx() {
  const ship = game.ship;
  for (let i = 0; i < 46; i++) {
    const a = Math.random() * TAU, sp = 6 + Math.random() * 60;
    game.particles.push({
      x: ship.x, y: ship.y, vx: ship.vx + Math.cos(a) * sp, vy: ship.vy + Math.sin(a) * sp,
      life: 0.5 + Math.random() * 1.1, maxLife: 1.6, size: 1.2 + Math.random() * 3.2,
      color: ['#ffd27a', '#ff8b45', '#ff5c4d', '#f4efe4', '#7de3dc'][Math.floor(Math.random() * 5)],
      kind: 'spark', drag: 1.1,
    });
  }
  for (let i = 0; i < 10; i++) {
    const a = Math.random() * TAU, sp = 3 + Math.random() * 14;
    game.particles.push({
      x: ship.x, y: ship.y, vx: ship.vx + Math.cos(a) * sp, vy: ship.vy + Math.sin(a) * sp,
      life: 1.0 + Math.random() * 1.2, maxLife: 2.2, size: 4 + Math.random() * 7,
      color: '#ff8b45', kind: 'smoke', drag: 0.9,
    });
  }
}

function updateParticles(dt) {
  const ps = game.particles;
  for (let i = ps.length - 1; i >= 0; i--) {
    const p = ps[i];
    p.life -= dt;
    if (p.life <= 0) { ps.splice(i, 1); continue; }
    const drag = Math.exp(-(p.drag || 1) * dt);
    p.vx *= drag; p.vy *= drag;
    p.x += p.vx * dt; p.y += p.vy * dt;
  }
}

/* ---------- player zoom controls ---------- */

function adjustUserZoom(deltaLog) {
  const cam = game.cam;
  if (game.phase !== 'playing' || game.overlay) return;
  cam.userBias += deltaLog;
  // Clamp the bias against the current achievable range so reversing direction responds immediately.
  const baseZoom = cam.fitZoom || 1;
  const sys = game.sys;
  if (sys) {
    const sysMin = Math.min(systemMinZoom(sys), systemMinZoom(sys) * 0.97);
    const logMin = Math.log(sysMin), logMax = Math.log(CAM_MAX_ZOOM);
    const biasMin = logMin - Math.log(baseZoom);
    const biasMax = logMax - Math.log(baseZoom);
    cam.userBias = clamp(cam.userBias, Math.min(-0.5, biasMin), biasMax);
  }
  game.predDirty = false;
}

function resetUserZoom() {
  game.cam.userBias = 0;
}

/* ---------- label collision manager ---------- */

function makeLabelSpace() {
  const boxes = [];
  const r = game.uiRects || {};
  for (const k of ['top', 'flight', 'objective', 'wallet', 'secondary', 'condition']) {
    const b = r[k];
    if (b && b.w > 0 && b.h > 0) boxes.push({ x: b.left - 4, y: b.top - 4, w: b.w + 8, h: b.h + 8 });
  }
  return {
    boxes,
    add(x, y, w, h) { boxes.push({ x, y, w, h }); },
    hits(x, y, w, h, pad) {
      pad = pad == null ? 3 : pad;
      for (const b of boxes) {
        if (x - pad < b.x + b.w && x + w + pad > b.x && y - pad < b.y + b.h && y + h + pad > b.y) return true;
      }
      return false;
    },
  };
}

function roundRectPath(g, x, y, w, h, r) {
  r = Math.min(r, w * 0.5, h * 0.5);
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

function drawGlassLabel(g, x, y, lines, opts) {
  opts = opts || {};
  const padX = opts.padX != null ? opts.padX : 8;
  const padY = opts.padY != null ? opts.padY : 6;
  const lh = opts.lineHeight || 14;
  let w = 0;
  for (const ln of lines) {
    g.font = ln.font || `600 10px ${MONO}`;
    w = Math.max(w, g.measureText(ln.text).width);
  }
  const bw = Math.ceil(w + padX * 2), bh = Math.ceil(lines.length * lh + padY * 2 - 2);
  const bx = clamp(x, 6, cssW - bw - 6);
  const by = clamp(y, 6, cssH - bh - 6);
  g.save();
  g.fillStyle = opts.bg || 'rgba(5,13,20,.84)';
  roundRectPath(g, bx, by, bw, bh, 4);
  g.fill();
  g.strokeStyle = opts.border || 'rgba(125,227,220,.3)';
  g.lineWidth = opts.borderWidth || 1;
  g.stroke();
  if (opts.accent) {
    g.fillStyle = opts.accent;
    g.fillRect(bx, by + 4, 2, bh - 8);
  }
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    g.font = ln.font || `600 10px ${MONO}`;
    g.fillStyle = ln.color || '#dce9e6';
    g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(ln.text, bx + padX, by + padY + lh * i + lh * 0.5);
  }
  g.restore();
  return { x: bx, y: by, w: bw, h: bh };
}

/* ---------- system scene (shared by flight and title) ---------- */

function drawOrbitLines(g, rc, sys, simT) {
  const states = bodyStatesAt(sys, simT);
  for (const b of sys.bodies) {
    if (!b.orbit) continue;
    const parent = b.parentIdx != null ? states[b.parentIdx] : { x: 0, y: 0 };
    const o = b.orbit;
    const sq = Math.sqrt(1 - o.e * o.e);
    const co = Math.cos(o.omega), so = Math.sin(o.omega);
    const N = 72;
    g.beginPath();
    for (let i = 0; i <= N; i++) {
      const E = (i / N) * TAU;
      const xp = o.a * (Math.cos(E) - o.e);
      const yp = o.a * sq * Math.sin(E);
      const wx = parent.x + xp * co - yp * so;
      const wy = parent.y + xp * so + yp * co;
      const sx = rc.W / 2 + (wx - rc.x) * rc.zoom;
      const sy = rc.H / 2 - (wy - rc.y) * rc.zoom;
      if (i === 0) g.moveTo(sx, sy); else g.lineTo(sx, sy);
    }
    if (b.kind === 'moon') {
      g.setLineDash([2, 5]);
      g.strokeStyle = 'rgba(140,185,200,.14)';
    } else if (b.kind === 'star') {
      g.setLineDash([]);
      g.strokeStyle = 'rgba(242,184,102,.18)';
    } else {
      g.setLineDash([]);
      g.strokeStyle = 'rgba(132,183,198,.17)';
    }
    g.lineWidth = 1;
    g.stroke();
    g.setLineDash([]);
  }
}

function drawZones(g, rc, sys, simT, now) {
  const states = bodyStatesAt(sys, simT);
  // Stellar heat coronas.
  for (const id of sys.starIds) {
    const star = sys.byId[id];
    const hr = effectiveHeatRadius(star);
    if (hr <= 0) continue;
    const s = states[star.idx];
    const sx = rc.W / 2 + (s.x - rc.x) * rc.zoom, sy = rc.H / 2 - (s.y - rc.y) * rc.zoom;
    const px = hr * rc.zoom;
    if (px < 18) continue;
    g.save();
    g.strokeStyle = 'rgba(255,160,92,.14)';
    g.lineWidth = 1;
    g.setLineDash([3, 8]);
    g.beginPath(); g.arc(sx, sy, px, 0, TAU); g.stroke();
    g.setLineDash([]);
    // Very faint heat wash at the boundary.
    g.strokeStyle = 'rgba(255,140,70,.028)';
    g.lineWidth = Math.min(px * 0.22, 100);
    g.beginPath(); g.arc(sx, sy, px * 0.92, 0, TAU); g.stroke();
    g.restore();
  }
  // Radiation belts.
  for (const z of sys.radZones) {
    const ps = states[sys.byId[z.parentId].idx];
    const sx = rc.W / 2 + (ps.x - rc.x) * rc.zoom, sy = rc.H / 2 - (ps.y - rc.y) * rc.zoom;
    const r1p = z.r1 * rc.zoom, r0p = z.r0 * rc.zoom;
    if (r1p < 6) continue;
    if (sx + r1p < -30 || sx - r1p > rc.W + 30 || sy + r1p < -30 || sy - r1p > rc.H + 30) continue;
    const mid = (r0p + r1p) * 0.5, wid = Math.max(2, r1p - r0p);
    g.save();
    g.strokeStyle = `rgba(178,116,255,${0.05 + 0.025 * Math.sin(now * 0.0012 + z.r0)})`;
    g.lineWidth = wid;
    g.beginPath(); g.arc(sx, sy, mid, 0, TAU); g.stroke();
    g.strokeStyle = 'rgba(190,130,255,.26)';
    g.lineWidth = 1;
    g.setLineDash([5, 6]);
    g.beginPath(); g.arc(sx, sy, r0p, 0, TAU); g.stroke();
    g.beginPath(); g.arc(sx, sy, r1p, 0, TAU); g.stroke();
    g.setLineDash([]);
    g.restore();
  }
}

function drawDebris(g, rc, sys, simT, now) {
  for (const field of sys.debrisFields) {
    for (const piece of field.pieces) {
      if (!piece.active) continue;
      const p = debrisPiecePos(sys, field, piece, simT);
      const sx = rc.W / 2 + (p.x - rc.x) * rc.zoom, sy = rc.H / 2 - (p.y - rc.y) * rc.zoom;
      if (sx < -12 || sx > rc.W + 12 || sy < -12 || sy > rc.H + 12) continue;
      const rp = Math.max(0.55, piece.size * rc.zoom);
      if (rp < 1.2) {
        g.fillStyle = piece.shade === 0 ? '#7e7b73' : piece.shade === 1 ? '#9a9284' : '#66635f';
        g.fillRect(sx - rp, sy - rp, rp * 2, rp * 2);
      } else {
        const ang = piece.phase * 3 + now * 0.0003 + piece.a;
        g.save(); g.translate(sx, sy); g.rotate(ang);
        g.fillStyle = piece.shade === 0 ? '#77766f' : piece.shade === 1 ? '#8d877b' : '#615f5b';
        g.beginPath();
        g.moveTo(-rp, -rp * 0.3); g.lineTo(-rp * 0.2, -rp); g.lineTo(rp * 0.9, -rp * 0.45);
        g.lineTo(rp * 0.7, rp * 0.6); g.lineTo(-rp * 0.35, rp); g.lineTo(-rp * 0.9, rp * 0.45); g.closePath();
        g.fill();
        g.strokeStyle = 'rgba(230,220,200,.18)'; g.lineWidth = Math.min(1, rp * 0.15); g.stroke();
        g.restore();
      }
    }
  }
}

function drawGateObject(g, rc, sys, gate, isTarget, zoom) {
  if (!gate) return null;
  const sx = rc.W / 2 + (gate.x - rc.x) * rc.zoom, sy = rc.H / 2 - (gate.y - rc.y) * rc.zoom;
  const rp = Math.max(15, 24 * rc.zoom);
  if (sx < -60 || sx > rc.W + 60 || sy < -60 || sy > rc.H + 60) return { x: sx, y: sy, r: rp, visible: false };
  g.save();
  const col = isTarget ? '#f2b866' : 'rgba(125,227,220,.65)';
  g.strokeStyle = col; g.lineWidth = isTarget ? 1.9 : 1.3;
  g.beginPath(); g.arc(sx, sy, rp, 0, TAU); g.stroke();
  g.globalAlpha = 0.75;
  g.beginPath(); g.arc(sx, sy, rp * 0.7, 0, TAU); g.stroke();
  g.setLineDash([3, 5]);
  g.beginPath(); g.arc(sx, sy, rp * 1.16, 0, TAU); g.stroke();
  g.setLineDash([]);
  // Four alignment pylons.
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI * 0.5 + Math.PI * 0.25;
    g.fillStyle = col;
    g.beginPath(); g.arc(sx + Math.cos(a) * rp, sy + Math.sin(a) * rp, Math.max(1.4, rp * 0.07), 0, TAU); g.fill();
  }
  g.globalAlpha = 1;
  // Faint interior shimmer.
  const shimmer = 0.08 + 0.04 * Math.sin(performance.now() * 0.002 + gate.x);
  const gr = g.createRadialGradient(sx, sy, 0, sx, sy, rp * 0.7);
  gr.addColorStop(0, isTarget ? `rgba(242,184,102,${shimmer * 1.8})` : `rgba(125,227,220,${shimmer})`);
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.beginPath(); g.arc(sx, sy, rp * 0.7, 0, TAU); g.fill();
  g.restore();
  return { x: sx, y: sy, r: rp, visible: true };
}

function drawSignals(g, rc, sys, simT, now, target) {
  if (!game.ship.upgrades.scanner) return;
  for (const sig of sys.signals) {
    if (isSignalClaimed(sys, sig)) continue;
    const p = signalPos(sys, sig, simT, {});
    const sx = rc.W / 2 + (p.x - rc.x) * rc.zoom, sy = rc.H / 2 - (p.y - rc.y) * rc.zoom;
    if (sx < -30 || sx > rc.W + 30 || sy < -30 || sy > rc.H + 30) continue;
    const rp = Math.max(7, 11 * rc.zoom);
    g.save(); g.translate(sx, sy); g.rotate(now * 0.0005 + sig.phase);
    g.strokeStyle = 'rgba(125,227,220,.8)'; g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(0, -rp); g.lineTo(rp, 0); g.lineTo(0, rp); g.lineTo(-rp, 0); g.closePath(); g.stroke();
    g.fillStyle = 'rgba(125,227,220,.2)'; g.fill();
    g.restore();
    g.fillStyle = 'rgba(230,255,252,.9)';
    g.beginPath(); g.arc(sx, sy, Math.max(1.5, rp * 0.18), 0, TAU); g.fill();
  }
}

function drawRingArc(g, sx, sy, rp, body, front) {
  const tilt = 0.25 + ((body.seed % 100) / 100 - 0.5) * 0.8;
  const ratio = body.archetype === 'gas' ? 0.26 : 0.22;
  const pal = body.palette;
  const rings = [
    { r: 1.48, w: 0.16, c: hexToRgba(pal.accent || pal.dark, 0.42) },
    { r: 1.7, w: 0.2, c: hexToRgba(pal.light, 0.5) },
    { r: 1.9, w: 0.1, c: hexToRgba(pal.light, 0.28) },
  ];
  for (const rg of rings) {
    g.beginPath();
    g.ellipse(sx, sy, rp * rg.r, rp * rg.r * ratio, tilt, front ? 0 : Math.PI, front ? Math.PI : TAU);
    g.strokeStyle = rg.c;
    g.lineWidth = Math.max(1, rp * rg.w);
    g.stroke();
  }
}

function drawBlackHole(g, body, sx, sy, rp, now) {
  const st = body.star;
  const glow = getGlowSprite('bh-glow', st.glow, 'rgba(255,214,150,.5)');
  const gs = Math.max(rp * 8.5, 64);
  g.save();
  g.globalAlpha = 0.65 + 0.08 * Math.sin(now * 0.002);
  g.drawImage(glow, sx - gs / 2, sy - gs / 2, gs, gs);
  g.globalAlpha = 1;
  // Accretion disk — tilted hot ellipses.
  g.save();
  g.translate(sx, sy);
  g.rotate(-0.22);
  const diskR = rp * 2.75, diskY = rp * 0.82;
  const layers = [
    { r: 1.0, w: 0.34, c: 'rgba(255,128,66,.34)' },
    { r: 0.8, w: 0.24, c: 'rgba(255,184,96,.48)' },
    { r: 0.6, w: 0.16, c: 'rgba(255,235,190,.55)' },
  ];
  for (const l of layers) {
    g.beginPath(); g.ellipse(0, 0, diskR * l.r, diskY * l.r, 0, 0, TAU);
    g.strokeStyle = l.c; g.lineWidth = Math.max(1.2, rp * l.w); g.stroke();
  }
  // A couple of bright orbiting knots.
  for (let k = 0; k < 2; k++) {
    const a = now * 0.0011 * (k ? -0.7 : 1) + k * 2.3;
    g.beginPath(); g.arc(Math.cos(a) * diskR * 0.84, Math.sin(a) * diskY * 0.84, Math.max(1, rp * 0.16), 0, TAU);
    g.fillStyle = 'rgba(255,230,190,.75)'; g.fill();
  }
  g.restore();
  // Event horizon and photon ring.
  g.fillStyle = '#030508';
  g.beginPath(); g.arc(sx, sy, Math.max(rp, 2.5), 0, TAU); g.fill();
  g.strokeStyle = 'rgba(255,214,150,.88)'; g.lineWidth = Math.max(1.2, rp * 0.085);
  g.beginPath(); g.arc(sx, sy, Math.max(rp, 2.5) * 1.07, 0, TAU); g.stroke();
  g.strokeStyle = 'rgba(255,150,80,.35)'; g.lineWidth = Math.max(1, rp * 0.05);
  g.beginPath(); g.arc(sx, sy, Math.max(rp, 2.5) * 1.28, 0, TAU); g.stroke();
  g.restore();
}

function drawStarBody(g, body, sx, sy, rp, now) {
  const st = body.star;
  if (st.blackhole) { drawBlackHole(g, body, sx, sy, rp, now); return; }
  const glow = getGlowSprite(body.starType, st.glow, hexToRgba(st.core, 0.92));
  const gs = Math.max(rp * (st.neutron ? 7 : 5.2), st.neutron ? 52 : 44);
  g.save();
  if (st.neutron) {
    g.globalAlpha = 0.5 + 0.3 * Math.sin(now * 0.012);
    const pulse = rp * (2.8 + 1.2 * Math.sin(now * 0.004));
    g.strokeStyle = hexToRgba(st.glow, 0.35); g.lineWidth = 1;
    g.beginPath(); g.arc(sx, sy, Math.max(pulse, 12), 0, TAU); g.stroke();
    g.globalAlpha = 0.75;
  }
  g.drawImage(glow, sx - gs / 2, sy - gs / 2, gs, gs);
  g.restore();
  rp = Math.max(rp, st.neutron ? 2.4 : 2.2);
  if (st.neutron) {
    // Lighthouse beams.
    g.save(); g.translate(sx, sy); g.rotate(now * 0.0009);
    for (const dir of [0, Math.PI]) {
      const gr = g.createLinearGradient(0, 0, Math.cos(dir) * rp * 28, Math.sin(dir) * rp * 28);
      gr.addColorStop(0, 'rgba(190,235,255,.5)'); gr.addColorStop(1, 'rgba(120,200,255,0)');
      g.fillStyle = gr;
      g.beginPath(); g.moveTo(0, -rp * 0.35); g.lineTo(Math.cos(dir) * rp * 28, Math.sin(dir) * rp * 2.8 - 2); g.lineTo(Math.cos(dir) * rp * 28, Math.sin(dir) * rp * 2.8 + 2); g.lineTo(0, rp * 0.35); g.closePath(); g.fill();
    }
    g.restore();
  }
  const gr = g.createRadialGradient(sx - rp * 0.25, sy - rp * 0.25, rp * 0.04, sx, sy, rp);
  gr.addColorStop(0, st.core); gr.addColorStop(0.55, st.mid); gr.addColorStop(1, st.edge);
  g.fillStyle = gr; g.beginPath(); g.arc(sx, sy, rp, 0, TAU); g.fill();
  // Chromosphere shimmer.
  g.strokeStyle = hexToRgba(st.corona, 0.35 + 0.1 * Math.sin(now * 0.002 + body.idx)); g.lineWidth = Math.max(0.8, rp * 0.045);
  g.beginPath(); g.arc(sx, sy, rp * 1.03, 0, TAU); g.stroke();
  if (st.neutron) {
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(sx, sy, Math.max(1.4, rp * 0.5), 0, TAU); g.fill();
  }
}

function drawPlanetBody(g, body, sx, sy, rp, now) {
  const pal = body.palette;
  if (body.ring) drawRingArc(g, sx, sy, rp, body, false);
  if (rp < 2.0) {
    g.fillStyle = pal.base;
    g.beginPath(); g.arc(sx, sy, Math.max(1.3, rp), 0, TAU); g.fill();
  } else {
    // Soft glow for molten worlds.
    if (body.style === 'lava' && rp > 4) {
      const gg = getGlowSprite('lava-glow', 'rgba(255,110,48,.8)', 'rgba(255,160,80,.6)');
      const gs = rp * 3.2;
      g.globalAlpha = 0.5;
      g.drawImage(gg, sx - gs / 2, sy - gs / 2, gs, gs);
      g.globalAlpha = 1;
    }
    const sp = getBodySprite(body);
    const rot = body.seed * 0.173 + now * 0.0000065 * (body.style === 'bands' ? 6 : 1);
    g.save();
    g.translate(sx, sy); g.rotate(rot);
    g.beginPath(); g.arc(0, 0, rp, 0, TAU); g.clip();
    g.drawImage(sp, -rp, -rp, rp * 2, rp * 2);
    g.restore();
    // Terminator / spherical shading.
    g.save();
    g.beginPath(); g.arc(sx, sy, rp, 0, TAU); g.clip();
    const sh = g.createRadialGradient(sx - rp * 0.38, sy - rp * 0.4, rp * 0.08, sx, sy, rp * 1.04);
    sh.addColorStop(0, 'rgba(255,255,255,.13)');
    sh.addColorStop(0.42, 'rgba(0,0,0,0)');
    sh.addColorStop(1, 'rgba(0,4,12,.64)');
    g.fillStyle = sh; g.fillRect(sx - rp, sy - rp, rp * 2, rp * 2);
    g.restore();
    // Atmosphere rim.
    if (body.atmo > 0.05 && pal.atmo) {
      const ag = g.createRadialGradient(sx, sy, rp * 0.9, sx, sy, rp * 1.08);
      ag.addColorStop(0, 'rgba(0,0,0,0)');
      ag.addColorStop(0.72, hexToRgba(pal.atmo, 0.2 * body.atmo));
      ag.addColorStop(1, hexToRgba(pal.atmo, 0));
      g.fillStyle = ag; g.beginPath(); g.arc(sx, sy, rp * 1.1, 0, TAU); g.fill();
      g.strokeStyle = hexToRgba(pal.atmo, 0.3 * body.atmo);
      g.lineWidth = Math.max(0.8, rp * 0.035);
      g.beginPath(); g.arc(sx, sy, rp * 1.015, 0, TAU); g.stroke();
    }
    if (body.surfaceHazard && body.surfaceHazard.type === 'heat') {
      g.strokeStyle = 'rgba(255,140,70,.55)'; g.lineWidth = Math.max(0.9, rp * 0.04);
      g.beginPath(); g.arc(sx, sy, rp * 1.04, 0, TAU); g.stroke();
    } else if (body.surfaceHazard && body.surfaceHazard.type === 'rad') {
      g.strokeStyle = 'rgba(195,140,255,.55)'; g.lineWidth = Math.max(0.9, rp * 0.04);
      g.setLineDash([Math.max(2, rp * 0.12), Math.max(2, rp * 0.09)]);
      g.beginPath(); g.arc(sx, sy, rp * 1.055, 0, TAU); g.stroke();
      g.setLineDash([]);
    }
  }
  if (body.ring) drawRingArc(g, sx, sy, rp, body, true);
}

function drawBodies(g, rc, sys, simT, now) {
  const states = bodyStatesAt(sys, simT);
  for (const b of sys.bodies) {
    const s = states[b.idx];
    const sx = rc.W / 2 + (s.x - rc.x) * rc.zoom, sy = rc.H / 2 - (s.y - rc.y) * rc.zoom;
    const rp = b.R * rc.zoom;
    const pad = Math.max(rp * 3.2, 34) + (b.ring ? rp * 2 : 0);
    if (sx < -pad || sx > rc.W + pad || sy < -pad || sy > rc.H + pad) continue;
    if (b.kind === 'star') drawStarBody(g, b, sx, sy, rp, now);
    else drawPlanetBody(g, b, sx, sy, rp, now);
  }
}

/**
 * Draw orbit lines, hazards, gates, signals, debris, bodies and optional callbacks.
 * opts.mid(rc, states) runs after orbital/debris background and before bodies.
 * opts.post(rc, states) runs after bodies.
 */
function renderSystemLayer(rc, sys, simT, now, opts) {
  opts = opts || {};
  // Heat/rad visual zones
  if (!opts.title) {
    drawZones(ctx, rc, sys, simT, now);
  }
  drawOrbitLines(ctx, rc, sys, simT);
  if (!opts.title) drawDebris(ctx, rc, sys, simT, now);
  // Gates
  const gateHits = [];
  if (sys.innerGate) gateHits.push({ gate: sys.innerGate, hit: drawGateObject(ctx, rc, sys, sys.innerGate, opts.title ? false : targetKey(game.target) === targetKey(tGate('inner')), rc.zoom) });
  if (sys.outerGate) gateHits.push({ gate: sys.outerGate, hit: drawGateObject(ctx, rc, sys, sys.outerGate, opts.title ? false : targetKey(game.target) === targetKey(tGate('outer')), rc.zoom) });
  if (!opts.title) drawSignals(ctx, rc, sys, simT, now, game.target);
  const states = bodyStatesAt(sys, simT);
  if (opts.mid) opts.mid(rc, states, gateHits);
  drawBodies(ctx, rc, sys, simT, now);
  if (opts.post) opts.post(rc, states, gateHits);
  return states;
}

/* ==========================================================================
 * Ship & thrusters
 * ========================================================================== */

function drawShip(g, sx, sy, scale, heading, ship, now, opts) {
  opts = opts || {};
  const s = clamp(Math.max(scale, 0.52), 0.52, 9);
  const landed = !!ship.landedBodyId;
  const throttle = landed ? 0 : clamp01(ship.throttle);
  const rcsMag = Math.abs(ship.rcsTorque || 0);
  const rcsSign = sign(ship.rcsTorque || (ship.rcsActive ? ship.rcsDir : 0));
  const rcsOn = !landed && ship.rcsActive && rcsMag > 0.02 && rcsSign !== 0;
  const flick = 0.84 + 0.12 * Math.sin(now * 0.045 + heading * 7) + 0.06 * Math.sin(now * 0.11 + 1.7);
  const lw = (px) => px / s;

  g.save();
  g.translate(sx, sy);
  g.rotate(-heading);
  g.scale(s, s);

  /* landing skids */
  if (landed) {
    g.strokeStyle = '#7f9093'; g.lineWidth = lw(1.2); g.lineCap = 'round';
    for (const side of [-1, 1]) {
      g.beginPath();
      g.moveTo(-1.0, side * 1.45);
      g.lineTo(-2.25, side * 2.55);
      g.lineTo(-3.25, side * 2.7);
      g.stroke();
      g.fillStyle = '#a8b6b3';
      g.beginPath(); g.ellipse(-3.35, side * 2.72, 0.5, 0.2, 0, 0, TAU); g.fill();
    }
  }

  /* main engine flame — anchored to the engine bell at the tail */
  if (throttle > 0.015 && ship.fuel > 0) {
    const len = (2.6 + 14.5 * throttle) * flick;
    const wid = 0.72 + 1.25 * throttle;
    const bx = -5.05;
    g.save();
    g.globalCompositeOperation = 'lighter';
    const glow = g.createRadialGradient(bx - len * 0.15, 0, 0, bx - len * 0.15, 0, 2.2 + 3.4 * throttle);
    glow.addColorStop(0, 'rgba(255,190,110,.5)');
    glow.addColorStop(0.45, 'rgba(255,130,70,.2)');
    glow.addColorStop(1, 'rgba(255,110,60,0)');
    g.fillStyle = glow;
    g.beginPath(); g.arc(bx - len * 0.15, 0, 2.2 + 3.4 * throttle, 0, TAU); g.fill();
    // Outer plume
    const gr = g.createLinearGradient(bx, 0, bx - len, 0);
    gr.addColorStop(0, 'rgba(255,178,84,.92)');
    gr.addColorStop(0.45, 'rgba(255,120,58,.68)');
    gr.addColorStop(1, 'rgba(255,84,54,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(bx, -wid);
    g.quadraticCurveTo(bx - len * 0.5, -wid * 0.95, bx - len, 0);
    g.quadraticCurveTo(bx - len * 0.5, wid * 0.95, bx, wid);
    g.closePath(); g.fill();
    // Middle plume
    const gr2 = g.createLinearGradient(bx, 0, bx - len * 0.72, 0);
    gr2.addColorStop(0, 'rgba(255,244,200,.95)');
    gr2.addColorStop(0.6, 'rgba(255,196,104,.6)');
    gr2.addColorStop(1, 'rgba(255,160,80,0)');
    g.fillStyle = gr2;
    g.beginPath();
    g.moveTo(bx, -wid * 0.58);
    g.quadraticCurveTo(bx - len * 0.35, -wid * 0.48, bx - len * 0.7, 0);
    g.quadraticCurveTo(bx - len * 0.35, wid * 0.48, bx, wid * 0.58);
    g.closePath(); g.fill();
    // White-hot core
    const gr3 = g.createLinearGradient(bx, 0, bx - len * 0.4, 0);
    gr3.addColorStop(0, 'rgba(235,252,255,.95)');
    gr3.addColorStop(1, 'rgba(160,230,255,0)');
    g.fillStyle = gr3;
    g.beginPath();
    g.moveTo(bx, -wid * 0.28);
    g.quadraticCurveTo(bx - len * 0.22, -wid * 0.2, bx - len * 0.42, 0);
    g.quadraticCurveTo(bx - len * 0.22, wid * 0.2, bx, wid * 0.28);
    g.closePath(); g.fill();
    g.restore();
  }

  /* RCS puffs — visible at the nose and tail corners that produce the torque */
  if (rcsOn) {
    const amp = clamp01(rcsMag / RCS_ACC + 0.25);
    const puffLen = (1.7 + 1.7 * amp) * (0.82 + 0.18 * Math.sin(now * 0.13));
    const dirn = rcsSign;
    const jets = [
      { x: 3.35, y: dirn * 0.98, sign: dirn, w: 0.42 },
      { x: -3.55, y: -dirn * 1.6, sign: -dirn, w: 0.5 },
    ];
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (const j of jets) {
      const gr = g.createLinearGradient(j.x, j.y, j.x, j.y + j.sign * puffLen);
      gr.addColorStop(0, 'rgba(235,255,255,.95)');
      gr.addColorStop(0.45, 'rgba(160,235,240,.6)');
      gr.addColorStop(1, 'rgba(125,220,235,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(j.x - j.w, j.y);
      g.lineTo(j.x + j.w, j.y);
      g.lineTo(j.x + j.w * 0.35, j.y + j.sign * puffLen * 0.6);
      g.lineTo(j.x, j.y + j.sign * puffLen);
      g.lineTo(j.x - j.w * 0.35, j.y + j.sign * puffLen * 0.6);
      g.closePath(); g.fill();
      // A couple of bright streaks for readable thrust.
      g.strokeStyle = 'rgba(220,252,255,.62)'; g.lineWidth = 0.16;
      g.beginPath(); g.moveTo(j.x - j.w * 0.4, j.y + j.sign * 0.15); g.lineTo(j.x - j.w * 0.25, j.y + j.sign * puffLen * 0.7); g.stroke();
      g.beginPath(); g.moveTo(j.x + j.w * 0.4, j.y + j.sign * 0.15); g.lineTo(j.x + j.w * 0.25, j.y + j.sign * puffLen * 0.7); g.stroke();
    }
    g.restore();
  }

  /* engine bell */
  g.fillStyle = '#566570'; g.strokeStyle = '#10202a'; g.lineWidth = lw(1.1); g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(-4.25, -0.95); g.lineTo(-5.15, -1.22); g.lineTo(-5.15, 1.22); g.lineTo(-4.25, 0.95); g.closePath();
  g.fill(); g.stroke();
  if (throttle > 0.02) {
    g.fillStyle = `rgba(255,196,104,${0.35 + 0.55 * throttle})`;
    g.beginPath(); g.ellipse(-5.12, 0, 0.26, 0.92, 0, 0, TAU); g.fill();
  }

  /* fins */
  for (const side of [-1, 1]) {
    g.fillStyle = '#b95643'; g.strokeStyle = '#10202a'; g.lineWidth = lw(1.15);
    g.beginPath();
    g.moveTo(-1.55, side * 1.64);
    g.lineTo(-4.0, side * 2.82);
    g.lineTo(-4.35, side * 1.15);
    g.closePath();
    g.fill(); g.stroke();
    g.strokeStyle = 'rgba(255,204,160,.35)'; g.lineWidth = lw(0.8);
    g.beginPath(); g.moveTo(-2.15, side * 1.9); g.lineTo(-3.82, side * 2.55); g.stroke();
  }

  /* main hull */
  const hullPath = () => {
    g.beginPath();
    g.moveTo(5.7, 0);
    g.lineTo(3.05, -1.16);
    g.lineTo(1.25, -1.74);
    g.lineTo(-2.25, -1.74);
    g.lineTo(-4.42, -1.18);
    g.lineTo(-4.42, 1.18);
    g.lineTo(-2.25, 1.74);
    g.lineTo(1.25, 1.74);
    g.lineTo(3.05, 1.16);
    g.closePath();
  };
  hullPath();
  const hg = g.createLinearGradient(0, -1.8, 0, 1.8);
  hg.addColorStop(0, '#f1f3e6');
  hg.addColorStop(0.45, '#d7dfd6');
  hg.addColorStop(1, '#93a5a5');
  g.fillStyle = hg; g.fill();
  g.strokeStyle = '#0c1b24'; g.lineWidth = lw(1.35); g.stroke();

  /* nose cap */
  g.save();
  hullPath(); g.clip();
  g.fillStyle = '#de7451';
  g.beginPath(); g.moveTo(6.0, 0); g.lineTo(4.02, -1.45); g.lineTo(4.02, 1.45); g.closePath(); g.fill();
  // centre stripe and panel seams
  g.fillStyle = 'rgba(242,184,102,.85)';
  g.fillRect(-3.4, -0.28, 5.9, 0.56);
  g.strokeStyle = 'rgba(15,35,44,.3)'; g.lineWidth = 0.11;
  g.beginPath(); g.moveTo(1.2, -1.8); g.lineTo(1.2, 1.8); g.moveTo(-2.3, -1.8); g.lineTo(-2.3, 1.8); g.stroke();
  // little V-insignia on the flank
  g.strokeStyle = '#b95643'; g.lineWidth = 0.32; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(-2.05, -0.65); g.lineTo(-1.35, 0.62); g.lineTo(-0.65, -0.65); g.stroke();
  g.restore();

  /* V insignia tail fin highlight */
  g.strokeStyle = 'rgba(255,255,255,.2)'; g.lineWidth = lw(0.9);
  g.beginPath(); g.moveTo(3.0, -1.08); g.lineTo(1.25, -1.62); g.stroke();

  /* cockpit window */
  g.fillStyle = '#102e3b'; g.beginPath(); g.arc(2.32, 0, 0.68, 0, TAU); g.fill();
  g.fillStyle = '#7de3dc'; g.beginPath(); g.arc(2.42, -0.12, 0.38, 0, TAU); g.fill();
  g.fillStyle = 'rgba(255,255,255,.8)'; g.beginPath(); g.arc(2.52, -0.23, 0.13, 0, TAU); g.fill();
  g.strokeStyle = '#e9eee2'; g.lineWidth = lw(0.9); g.beginPath(); g.arc(2.32, 0, 0.68, 0, TAU); g.stroke();

  /* RCS nozzle dots (always visible, tiny) */
  g.fillStyle = '#1a2b34';
  for (const p of [[3.35, 0.98], [3.35, -0.98], [-3.55, 1.6], [-3.55, -1.6]]) {
    g.beginPath(); g.arc(p[0], p[1], 0.17, 0, TAU); g.fill();
  }
  g.restore();
}

function drawParticleLayer(g, rc, now) {
  const ps = game.particles;
  for (const p of ps) {
    const sx = rc.W / 2 + (p.x - rc.x) * rc.zoom;
    const sy = rc.H / 2 - (p.y - rc.y) * rc.zoom;
    if (sx < -30 || sx > rc.W + 30 || sy < -30 || sy > rc.H + 30) continue;
    const lifeFrac = clamp01(p.life / (p.maxLife || 1));
    if (p.kind === 'smoke') {
      g.globalAlpha = 0.22 * lifeFrac;
      g.fillStyle = p.color;
      g.beginPath(); g.arc(sx, sy, Math.max(2, p.size * rc.zoom * (2.2 - lifeFrac)), 0, TAU); g.fill();
    } else if (p.kind === 'dust') {
      g.globalAlpha = 0.6 * lifeFrac;
      g.fillStyle = p.color;
      const rp = Math.max(1, p.size * rc.zoom * 0.9);
      g.beginPath(); g.arc(sx, sy, rp, 0, TAU); g.fill();
    } else {
      g.globalAlpha = Math.min(1, lifeFrac * 1.4);
      g.fillStyle = p.color;
      const rp = Math.max(1.1, p.size * Math.min(2.2, Math.max(rc.zoom, 0.8)));
      g.beginPath(); g.arc(sx, sy, rp, 0, TAU); g.fill();
    }
  }
  g.globalAlpha = 1;
}

/* ==========================================================================
 * Guidance paths & in-world markers
 * ========================================================================== */

function targetGap(res) {
  return shipDistanceToResolved(res);
}

function drawGuidancePaths(rc, pred, simNow, now, states) {
  const g = ctx, sys = game.sys, ship = game.ship;
  // Past trail breadcrumbs.
  if (ship.trail.length > 2 && game.phase === 'playing') {
    g.save();
    g.beginPath();
    let started = false;
    for (const p of ship.trail) {
      const sx = rc.W / 2 + (p.x - rc.x) * rc.zoom, sy = rc.H / 2 - (p.y - rc.y) * rc.zoom;
      if (!started) { g.moveTo(sx, sy); started = true; } else g.lineTo(sx, sy);
    }
    g.strokeStyle = 'rgba(125,227,220,.2)'; g.lineWidth = 1; g.setLineDash([2, 4]); g.stroke();
    g.restore();
  }
  if (!pred || pred.sysIndex !== sys.index) return;

  // Primary path — heliocentric / system-barycentre coast.
  const pts = [];
  pts.push({ x: ship.x, y: ship.y });
  for (const p of pred.points) {
    if (p.t > simNow + 0.02) {
      if (pts.length === 1 && p.t < simNow + 0.05) continue;
      pts.push(p);
    }
  }
  if (pts.length >= 2) {
    g.save();
    g.lineJoin = 'round'; g.lineCap = 'round';
    const trace = () => {
      g.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const sx = rc.W / 2 + (pts[i].x - rc.x) * rc.zoom;
        const sy = rc.H / 2 - (pts[i].y - rc.y) * rc.zoom;
        if (i === 0) g.moveTo(sx, sy); else g.lineTo(sx, sy);
      }
    };
    trace();
    g.strokeStyle = 'rgba(125,227,220,.10)'; g.lineWidth = 5.5; g.stroke();
    trace();
    g.strokeStyle = 'rgba(125,227,220,.86)'; g.lineWidth = 1.45; g.stroke();
    // Soft glow near the current position.
    trace();
    g.strokeStyle = 'rgba(190,255,250,.30)'; g.lineWidth = 0.7; g.stroke();
    g.restore();
    // Time marks.
    g.save();
    g.font = `600 9px ${MONO}`;
    g.textBaseline = 'middle'; g.textAlign = 'left';
    for (const m of pred.marks || []) {
      const absT = m.absT != null ? m.absT : pred.t0 + m.t;
      if (absT < simNow + 0.35) continue;
      if (m.x == null) continue;
      const sx = rc.W / 2 + (m.x - rc.x) * rc.zoom, sy = rc.H / 2 - (m.y - rc.y) * rc.zoom;
      if (sx < -20 || sx > rc.W + 20 || sy < -20 || sy > rc.H + 20) continue;
      g.beginPath(); g.arc(sx, sy, 2.7, 0, TAU);
      g.fillStyle = 'rgba(6,18,26,.92)'; g.fill();
      g.strokeStyle = 'rgba(125,227,220,.92)'; g.lineWidth = 1.2; g.stroke();
      const label = '+' + Math.max(1, Math.round(absT - simNow)) + 's';
      const lx = sx + 6, ly = sy - 7;
      g.lineWidth = 3; g.strokeStyle = 'rgba(4,12,18,.82)'; g.strokeText(label, lx, ly);
      g.fillStyle = 'rgba(196,246,240,.92)'; g.fillText(label, lx, ly);
    }
    g.restore();
  }

  // Secondary path — motion relative to the dominant non-star body.
  if (pred.relPoints && pred.relPoints.length > 2 && pred.relBodyId && pred.domNow && states) {
    const domBody = sys.byId[pred.relBodyId];
    if (domBody && domBody.idx != null) {
      const domCur = states[domBody.idx];
      const ox = domCur.x - pred.domNow.x, oy = domCur.y - pred.domNow.y;
      const rp = [];
      rp.push({ x: ship.x, y: ship.y });
      for (const p of pred.relPoints) {
        if (p.t > simNow + 0.05) rp.push({ x: p.x + ox, y: p.y + oy });
      }
      if (rp.length >= 2) {
        g.save();
        g.lineJoin = 'round'; g.lineCap = 'round';
        const trace = () => {
          g.beginPath();
          for (let i = 0; i < rp.length; i++) {
            const sx = rc.W / 2 + (rp[i].x - rc.x) * rc.zoom;
            const sy = rc.H / 2 - (rp[i].y - rc.y) * rc.zoom;
            if (i === 0) g.moveTo(sx, sy); else g.lineTo(sx, sy);
          }
        };
        trace();
        g.setLineDash([5, 5]);
        g.strokeStyle = 'rgba(242,184,102,.09)'; g.lineWidth = 5; g.stroke();
        trace();
        g.strokeStyle = 'rgba(242,184,102,.62)'; g.lineWidth = 1.25; g.stroke();
        g.setLineDash([]);
        // End-of-path diamond.
        const last = rp[rp.length - 1];
        const ex = rc.W / 2 + (last.x - rc.x) * rc.zoom, ey = rc.H / 2 - (last.y - rc.y) * rc.zoom;
        g.save(); g.translate(ex, ey); g.rotate(Math.PI / 4);
        g.fillStyle = 'rgba(6,16,24,.9)'; g.strokeStyle = 'rgba(242,184,102,.8)'; g.lineWidth = 1.2;
        g.fillRect(-3.2, -3.2, 6.4, 6.4); g.strokeRect(-3.2, -3.2, 6.4, 6.4);
        g.restore();
        g.restore();
      }
    }
  }
}

function drawClosestGhost(rc, pred, simNow, now, res, labels) {
  const g = ctx, sys = game.sys, ship = game.ship;
  if (!pred || !pred.closest || pred.sysIndex !== sys.index) return;
  const c = pred.closest;
  if (c.t < simNow + 0.75) return;
  if (c.hit) return;
  if (c.miss > 400 * (sys.scale || 1)) return;
  const gx = rc.W / 2 + (c.tx - rc.x) * rc.zoom, gy = rc.H / 2 - (c.ty - rc.y) * rc.zoom;
  const qx = rc.W / 2 + (c.x - rc.x) * rc.zoom, qy = rc.H / 2 - (c.y - rc.y) * rc.zoom;
  if (gx < -80 || gx > rc.W + 80 || gy < -80 || gy > rc.H + 80) return;
  const resNow = res || resolveTarget(game.target);
  const ghostR = Math.max(9, ((resNow && resNow.kind === 'body') ? resNow.radius * rc.zoom + 6 : 13));
  g.save();
  g.strokeStyle = 'rgba(125,227,220,.32)'; g.lineWidth = 1; g.setLineDash([3, 5]);
  g.beginPath(); g.moveTo(qx, qy); g.lineTo(gx, gy); g.stroke();
  g.setLineDash([4, 4]);
  g.strokeStyle = 'rgba(190,246,240,.72)'; g.lineWidth = 1.2;
  g.beginPath(); g.arc(gx, gy, ghostR, 0, TAU); g.stroke();
  g.setLineDash([]);
  g.fillStyle = 'rgba(6,18,26,.9)'; g.beginPath(); g.arc(gx, gy, 2.2, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(190,246,240,.8)'; g.stroke();
  g.restore();
  const eta = Math.max(1, Math.round(c.t - simNow));
  const missTxt = c.miss <= 0.8 ? 'INTERCEPT' : `${fmtDist(c.miss)} MISS`;
  const lines = [{ text: `T+${eta}s · ${missTxt}`, font: `600 9px ${MONO}`, color: 'rgba(190,246,240,.9)' }];
  const size = measureGlassLabel(g, lines, { padX: 6, padY: 4, lineHeight: 12 });
  const bx = clamp(gx + ghostR + 8, 6, cssW - size.w - 6), by = clamp(gy - size.h - 8, 6, cssH - size.h - 6);
  if (!labels || !labels.hits(bx, by, size.w, size.h, 2)) {
    drawGlassLabel(g, bx, by, lines, { bg: 'rgba(5,13,20,.72)', border: 'rgba(125,227,220,.25)', padX: 6, padY: 4, lineHeight: 12 });
    if (labels) labels.add(bx, by, size.w, size.h);
  }
}

function drawImpactMarker(rc, pred, simNow, now, labels) {
  const g = ctx, sys = game.sys, ship = game.ship;
  if (!pred || !pred.hit || pred.sysIndex !== sys.index) return null;
  const h = pred.hit;
  const tti = h.t - simNow;
  if (tti < -0.08 || tti > PRED_HORIZON + 1) return null;
  const body = sys.byId[h.bodyId];
  const sx = rc.W / 2 + (h.x - rc.x) * rc.zoom, sy = rc.H / 2 - (h.y - rc.y) * rc.zoom;
  const col = h.safety === 'safe' ? '#92db9c' : h.safety === 'risky' ? '#f2b866' : '#ff7373';
  const imm = tti <= WARN_TTI;
  const pulse = imm ? 0.72 + 0.28 * Math.sin(now * 0.011) : 1;
  const nxS = h.nx, nyS = -h.ny;
  const ttiClamped = Math.max(0, tti);
  // Marker right where the coast line meets the surface.
  g.save();
  g.translate(sx, sy);
  g.rotate(Math.atan2(nyS, nxS));
  g.strokeStyle = hexToRgba(col, imm ? pulse : 0.8);
  g.fillStyle = hexToRgba(col, imm ? 0.15 * pulse : 0.08);
  g.lineWidth = imm ? 1.9 : 1.3;
  g.beginPath(); g.arc(0, 0, imm ? 11 : 8, 0, TAU); g.fill(); g.stroke();
  g.beginPath(); g.moveTo(-15, 0); g.lineTo(-6, 0); g.moveTo(6, 0); g.lineTo(15, 0); g.stroke();
  // inward-pointing chevron (towards the body)
  g.beginPath(); g.moveTo(4, 0); g.lineTo(-3, -4); g.lineTo(-3, 4); g.closePath();
  g.fillStyle = hexToRgba(col, imm ? 0.95 : 0.8); g.fill();
  if (imm) {
    g.globalAlpha = 0.35 * (0.5 + 0.5 * Math.sin(now * 0.008));
    g.beginPath(); g.arc(0, 0, 19 + 3 * Math.sin(now * 0.008), 0, TAU); g.stroke();
  }
  g.restore();

  // Label
  const speedTxt = `${fmtSpeed(h.speed)} km/s`;
  let lines;
  if (imm) {
    const safeWord = h.safety === 'safe' ? 'SAFE TOUCHDOWN' : h.safety === 'risky' ? h.label : 'FATAL';
    lines = [
      { text: (h.safety === 'fatal' ? 'IMPACT IN ' : 'TOUCHDOWN IN ') + ttiClamped.toFixed(1) + 's · ' + speedTxt, font: `700 10px ${MONO}`, color: col },
      { text: safeWord + ' · ' + body.name.toUpperCase(), font: `600 9px ${MONO}`, color: 'rgba(230,242,238,.9)' },
    ];
  } else {
    const tag = h.safety === 'safe' ? 'SAFE LANDING' : h.safety === 'risky' ? `RISKY −${h.damage} HULL` : (h.label || 'FATAL');
    lines = [
      { text: `T+${tti.toFixed(tti < 10 ? 1 : 0)}s · ${speedTxt} · ${body.name.toUpperCase()}`, font: `600 9.5px ${MONO}`, color: col },
      { text: tag, font: `600 9px ${MONO}`, color: hexToRgba(col, 0.88) },
    ];
  }
  const size = measureGlassLabel(g, lines, { padX: 8, padY: 5, lineHeight: 13 });
  const ox = nxS * 34, oy = nyS * 34;
  let bx = sx + ox - size.w / 2;
  let by = sy + oy - (nyS < -0.1 ? size.h : -4);
  if (nyS >= -0.1) by = sy + oy - size.h / 2;
  bx = clamp(bx, 6, cssW - size.w - 6);
  by = clamp(by, 6, cssH - size.h - 6);
  drawGlassLabel(g, bx, by, lines, {
    border: hexToRgba(col, imm ? 0.85 * pulse : 0.4),
    borderWidth: imm ? 1.5 : 1,
    accent: col,
    bg: imm ? 'rgba(9,15,20,.92)' : 'rgba(5,13,20,.82)',
    padX: 8, padY: 5, lineHeight: 13,
  });
  if (labels) labels.add(bx, by, size.w, size.h);
  return { tti, safety: h.safety, bodyName: body.name };
}

function drawTargetMarker(rc, res, simNow, now, labels) {
  if (!res) return;
  const g = ctx, W = cssW, H = cssH, ship = game.ship;
  const sx = W / 2 + (res.x - rc.x) * rc.zoom, sy = H / 2 - (res.y - rc.y) * rc.zoom;
  const gap = targetGap(res);
  const closing = targetClosingSpeed(res);
  const landedThere = ship.landedBodyId && res.kind === 'body' && ship.landedBodyId === res.body.id;
  const closingTxt = landedThere ? 'ON SITE' : (closing >= 0 ? 'CLOSING ' : 'RECEDING ') + fmtSpeed(Math.abs(closing)) + ' km/s';
  const distTxt = landedThere ? 'LANDED · 0 km' : fmtDist(gap);
  const accent = '#f2b866';
  const onScreen = sx >= 8 && sx <= W - 8 && sy >= 8 && sy <= H - 8;
  if (onScreen) {
    const rad = Math.max(17, (res.kind === 'body' ? res.radius * rc.zoom + 11 : res.markerRadius * rc.zoom + 11));
    // Reticle arcs + ticks.
    g.save();
    g.translate(sx, sy);
    g.strokeStyle = hexToRgba(accent, 0.9); g.lineWidth = 1.6; g.lineCap = 'round';
    for (let k = 0; k < 4; k++) {
      const a0 = k * Math.PI * 0.5 + Math.PI * 0.25 - 0.3;
      g.beginPath(); g.arc(0, 0, rad, a0, a0 + 0.6); g.stroke();
    }
    g.strokeStyle = hexToRgba(accent, 0.45); g.lineWidth = 1;
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI * 0.5;
      g.beginPath(); g.moveTo(Math.cos(a) * (rad + 3), Math.sin(a) * (rad + 3)); g.lineTo(Math.cos(a) * (rad + 8), Math.sin(a) * (rad + 8)); g.stroke();
    }
    if (res.kind !== 'body') {
      g.fillStyle = hexToRgba(accent, 0.9);
      g.beginPath(); g.arc(0, 0, 2.2, 0, TAU); g.fill();
    }
    g.restore();
    const subLine = (res.kind === 'body' ? `M ${fmtMass(res.body.mu)} · ` : '') + `${distTxt} · ${closingTxt}`;
    const lines = [
      { text: res.name.toUpperCase(), font: `700 10.5px ${MONO}`, color: '#f4e2bf' },
      { text: subLine, font: `600 8.8px ${MONO}`, color: 'rgba(210,235,230,.9)' },
    ];
    const size = measureGlassLabel(g, lines, { padX: 8, padY: 5, lineHeight: 14 });
    let bx = sx + rad + 12;
    if (bx + size.w > W - 8) bx = sx - rad - 12 - size.w;
    bx = clamp(bx, 6, W - size.w - 6);
    let by = clamp(sy - size.h / 2, 8, H - size.h - 8);
    drawGlassLabel(g, bx, by, lines, { border: 'rgba(242,184,102,.55)', accent, bg: 'rgba(7,15,22,.85)', padX: 8, padY: 5, lineHeight: 14 });
    if (labels) labels.add(bx, by, size.w, size.h);
    return;
  }
  // Off-screen direction arrow at the edge of the visible flight area.
  const r = game.uiRects || {};
  const topB = Math.max(58, (r.top ? r.top.bottom + 20 : 70));
  const botB = Math.min(H - 78, (r.condition ? r.condition.top - 22 : H - 96));
  const leftB = 48, rightB = W - 48;
  const cxs = W / 2, cys = (topB + botB) / 2;
  let dx = sx - W / 2, dy = sy - H / 2;
  if (Math.abs(dx) + Math.abs(dy) < 1) { dx = 1; dy = 0; }
  const ox = cxs, oy = cys;
  dx = (W / 2 + dx) - ox; dy = (H / 2 + dy) - oy;
  // Choose the nearest point on the safe rectangle along the ray.
  let tBest = Infinity;
  if (dx > 1e-5) tBest = Math.min(tBest, (rightB - ox) / dx);
  if (dx < -1e-5) tBest = Math.min(tBest, (leftB - ox) / dx);
  if (dy > 1e-5) tBest = Math.min(tBest, (botB - oy) / dy);
  if (dy < -1e-5) tBest = Math.min(tBest, (topB - oy) / dy);
  if (!isFinite(tBest) || tBest < 0) tBest = 0;
  const px = clamp(ox + dx * tBest, leftB, rightB), py = clamp(oy + dy * tBest, topB, botB);
  const ang = Math.atan2(dy, dx);
  g.save();
  g.translate(px, py);
  g.fillStyle = 'rgba(7,15,22,.9)'; g.strokeStyle = 'rgba(242,184,102,.85)'; g.lineWidth = 1.6;
  g.beginPath(); g.arc(0, 0, 17, 0, TAU); g.fill(); g.stroke();
  g.rotate(ang);
  g.fillStyle = accent;
  g.beginPath(); g.moveTo(12, 0); g.lineTo(1, -6.5); g.lineTo(3.5, 0); g.lineTo(1, 6.5); g.closePath(); g.fill();
  g.restore();
  const lines = [
    { text: res.name.toUpperCase(), font: `700 10px ${MONO}`, color: '#f4e2bf' },
    { text: (res.kind === 'body' ? `M ${fmtMass(res.body.mu)} · ` : '') + distTxt, font: `600 8.3px ${MONO}`, color: 'rgba(210,235,230,.9)' },
    { text: closingTxt, font: `600 8.3px ${MONO}`, color: 'rgba(190,225,221,.85)' },
  ];
  const size = measureGlassLabel(g, lines, { padX: 7, padY: 4, lineHeight: 12 });
  let bx = px > W / 2 ? px - 24 - size.w : px + 24;
  bx = clamp(bx, 6, W - size.w - 6);
  let by = clamp(py - size.h / 2, 6, H - size.h - 6);
  drawGlassLabel(g, bx, by, lines, { border: 'rgba(242,184,102,.5)', accent, bg: 'rgba(7,15,22,.85)', padX: 7, padY: 4, lineHeight: 12 });
  if (labels) labels.add(bx, by, size.w, size.h);
}

function measureGlassLabel(g, lines, opts) {
  opts = opts || {};
  const padX = opts.padX != null ? opts.padX : 8;
  const padY = opts.padY != null ? opts.padY : 6;
  const lh = opts.lineHeight || 14;
  let w = 0;
  for (const ln of lines) {
    g.font = ln.font || `600 10px ${MONO}`;
    w = Math.max(w, g.measureText(ln.text).width);
  }
  return { w: Math.ceil(w + padX * 2), h: Math.ceil(lines.length * lh + padY * 2 - 2) };
}

/* ==========================================================================
 * World labels (names + masses, decluttered around HUD & markers)
 * ========================================================================== */

function drawWorldLabels(rc, states, pred, simNow, now, labels, targetRes) {
  const g = ctx, sys = game.sys, ship = game.ship;
  const target = game.target;
  const occupied = labels;
  const W = cssW, H = cssH;
  // Sort bodies: stars, planets, moons, target last-ish but target label skipped here.
  const order = { star: 0, planet: 1, moon: 2 };

  // Non-target gates.
  const gates = [];
  if (sys.innerGate) gates.push({ g: sys.innerGate, gate: 'inner', dir: -1 });
  if (sys.outerGate) gates.push({ g: sys.outerGate, gate: 'outer', dir: 1 });
  for (const gg of gates) {
    if (target && target.kind === 'gate' && target.gate === gg.gate) continue;
    const sx = W / 2 + (gg.g.x - rc.x) * rc.zoom, sy = H / 2 - (gg.g.y - rc.y) * rc.zoom;
    if (sx < 30 || sx > W - 30 || sy < 30 || sy > H - 30) continue;
    const dest = nextSystemName(game.seed, sys.index, gg.dir);
    const lines = [
      { text: (gg.gate === 'outer' ? 'OUTER GATE → ' : 'INNER GATE → ') + (dest || '—'), font: `600 9.5px ${MONO}`, color: 'rgba(196,238,234,.9)' },
    ];
    const size = measureGlassLabel(g, lines, { padX: 6, padY: 4, lineHeight: 12 });
    const bx = clamp(sx - size.w / 2, 6, W - size.w - 6), by = clamp(sy + Math.max(18, 24 * rc.zoom) + 8, 6, H - size.h - 6);
    if (occupied.hits(bx, by, size.w, size.h, 2)) continue;
    drawGlassLabel(g, bx, by, lines, { bg: 'rgba(5,13,20,.62)', border: 'rgba(125,227,220,.2)', padX: 6, padY: 4, lineHeight: 12 });
    occupied.add(bx, by, size.w, size.h);
  }

  // Scanner signals.
  if (ship.upgrades.scanner) {
    for (const sig of sys.signals) {
      if (isSignalClaimed(sys, sig)) continue;
      if (target && target.kind === 'signal' && target.signalId === sig.id) continue;
      const p = signalPos(sys, sig, simNow, {});
      const sx = W / 2 + (p.x - rc.x) * rc.zoom, sy = H / 2 - (p.y - rc.y) * rc.zoom;
      if (sx < 20 || sx > W - 20 || sy < 20 || sy > H - 20) continue;
      const lines = [{ text: `SALVAGE · CR ${fmtCredits(sig.value)}`, font: `600 9px ${MONO}`, color: 'rgba(196,240,235,.9)' }];
      const size = measureGlassLabel(g, lines, { padX: 5, padY: 3, lineHeight: 11 });
      const bx = clamp(sx - size.w / 2, 6, W - size.w - 6), by = clamp(sy + 15, 6, H - size.h - 6);
      if (occupied.hits(bx, by, size.w, size.h, 2)) continue;
      drawGlassLabel(g, bx, by, lines, { bg: 'rgba(5,13,20,.58)', border: 'rgba(125,227,220,.2)', padX: 5, padY: 3, lineHeight: 11 });
      occupied.add(bx, by, size.w, size.h);
    }
  }

  const sorted = sys.bodies.slice().sort((a, b) => order[a.kind] - order[b.kind]);
  for (const b of sorted) {
    if (target && target.kind === 'body' && target.bodyId === b.id) continue;
    const s = states[b.idx];
    const sx = W / 2 + (s.x - rc.x) * rc.zoom, sy = H / 2 - (s.y - rc.y) * rc.zoom;
    const rp = b.R * rc.zoom;
    if (sx < -rp || sx > W + rp || sy < -rp || sy > H + rp) continue;
    if (rp < 1.2 && b.kind === 'moon') continue;
    const accent = b.kind === 'star' ? 'rgba(242,184,102,.85)' : (b.landable ? (b.upgrades ? '#f2b866' : (b.surfaceHazard ? '#ff8a78' : '#7de3dc')) : 'rgba(135,155,166,.6)');
    const lines = [
      { text: b.name.toUpperCase(), font: `700 9.5px ${MONO}`, color: '#e9f1ec' },
      { text: `M ${fmtMass(b.mu)}`, font: `500 8.5px ${MONO}`, color: 'rgba(165,196,198,.9)' },
    ];
    const size = measureGlassLabel(g, lines, { padX: 6, padY: 3, lineHeight: 12 });
    const gap = MaxLabelGap(rp);
    let bx = clamp(sx - size.w / 2, 5, W - size.w - 5);
    let by = sy - rp - 8 - size.h - (b.ring ? rp * 0.25 : 0);
    let placed = false;
    if (by >= 5 + gap && !occupied.hits(bx, by, size.w, size.h, 3)) placed = true;
    if (!placed) {
      const by2 = sy + rp + 10 + (b.ring ? rp * 0.3 : 0);
      if (by2 + size.h < H - 5 && !occupied.hits(bx, by2, size.w, size.h, 3)) { by = by2; placed = true; }
    }
    if (!placed) continue;
    // Leader tick for clarity when zoomed out.
    if (rp > 2) {
      g.save(); g.strokeStyle = 'rgba(180,220,215,.25)'; g.lineWidth = 1;
      const ly = by > sy ? by : by + size.h;
      g.beginPath(); g.moveTo(sx, ly); g.lineTo(sx, sy + (by > sy ? rp : -rp) * 0.95); g.stroke();
      g.restore();
    }
    drawGlassLabel(g, bx, by, lines, { bg: 'rgba(5,13,20,.6)', border: 'rgba(125,227,220,.17)', accent, padX: 6, padY: 3, lineHeight: 12 });
    occupied.add(bx, by, size.w, size.h);
  }
}
function MaxLabelGap(rp) { return Math.min(rp * 0.12, 22); }

/* ==========================================================================
 * Close-view inset
 * ========================================================================== */

function getInsetRect() {
  const W = cssW, H = cssH;
  const r = game.uiRects || {};
  const mobile = W <= 800;
  const short = H <= 560;
  let size, x, y;
  if (short) {
    size = 74;
    x = W - size - 10;
    y = (r.top ? r.top.bottom : 80) + 6;
    const condTop = r.condition ? r.condition.top : H - 160;
    if (y + size > condTop - 8) y = Math.max(46, condTop - size - 8);
    return { x, y, w: size, h: size };
  }
  if (mobile) {
    size = short ? 76 : 96;
    x = W - size - 10;
    const top = (r.top ? r.top.bottom : 150) + 8;
    y = top;
    const condTop = r.condition ? r.condition.top : H - 260;
    if (y + size > condTop - 8) y = Math.max(46, condTop - size - 8);
  } else {
    size = 162;
    x = W - size - 20;
    const condTop = r.condition ? r.condition.top : H - 74;
    y = condTop - size - 16;
    if (y < 18) y = 18;
  }
  return { x, y, w: size, h: size };
}

function drawInset(rc, states, simNow, now) {
  const cam = game.cam;
  if (cam.closeAlpha < 0.015 || game.phase !== 'playing') return;
  const g = ctx, ship = game.ship, sys = game.sys;
  const r = getInsetRect();
  const alpha = clamp01(cam.closeAlpha);
  const header = 16;
  const inner = { x: r.x + 3, y: r.y + header, w: r.w - 6, h: r.h - header - 3 };
  const icx = inner.x + inner.w / 2, icy = inner.y + inner.h / 2;

  g.save();
  g.globalAlpha = alpha;
  // Panel shell.
  g.fillStyle = 'rgba(5,14,21,.9)';
  roundRectPath(g, r.x, r.y, r.w, r.h, 7); g.fill();
  g.strokeStyle = 'rgba(125,227,223,.4)'; g.lineWidth = 1; g.stroke();
  g.fillStyle = 'rgba(125,227,223,.1)';
  g.fillRect(r.x + 8, r.y + header - 1, r.w - 16, 1);
  const compactInset = r.w < 120;
  g.font = `700 ${compactInset ? 7.5 : 8}px ${MONO}`; g.textBaseline = 'middle'; g.textAlign = 'left';
  g.fillStyle = 'rgba(160,214,212,.82)';
  g.fillText(compactInset ? 'CLOSE' : 'CLOSE VIEW', r.x + (compactInset ? 6 : 8), r.y + header / 2 + 0.5);
  const bearing = (Math.round((normAngle(Math.PI / 2 - ship.heading) * 180 / Math.PI)) % 360 + 360) % 360;
  g.textAlign = 'right'; g.fillStyle = 'rgba(242,184,102,.88)';
  g.fillText(compactInset ? String(bearing).padStart(3, '0') + '°' : 'HDG ' + String(bearing).padStart(3, '0'), r.x + r.w - (compactInset ? 6 : 8), r.y + header / 2 + 0.5);

  // Clip to inner view.
  g.save();
  roundRectPath(g, inner.x, inner.y, inner.w, inner.h, 4); g.clip();
  g.fillStyle = 'rgba(4,11,17,.94)'; g.fillRect(inner.x, inner.y, inner.w, inner.h);
  // A few inset stars.
  g.fillStyle = 'rgba(220,235,235,.45)';
  for (let i = 0; i < 16; i++) {
    const px = inner.x + ((i * 73.13 + 11) % inner.w);
    const py = inner.y + ((i * 39.77 + 7) % inner.h);
    g.fillRect(px, py, i % 5 === 0 ? 1.5 : 1, i % 5 === 0 ? 1.5 : 1);
  }

  const domBody = ship.dominantId ? sys.byId[ship.dominantId] : null;
  let gap = Infinity;
  if (domBody) {
    const ds = states[domBody.idx];
    gap = Math.max(0, Math.hypot(ship.x - ds.x, ship.y - ds.y) - (domBody.R + SHIP_CONTACT_R));
  }
  if (ship.landedBodyId) gap = 0;
  const innerH = inner.h;
  const insetScale = clamp((innerH * 0.43) / Math.max(6, gap + SHIP_CONTACT_R), 2.45, 6.4);
  const worldToInset = (wx, wy) => ({ x: icx + (wx - ship.x) * insetScale, y: icy - (wy - ship.y) * insetScale });

  // Nearby bodies, drawn at true relative geometry.
  let nearestSurfaceVisible = !isFinite(gap);
  for (const b of sys.bodies) {
    const bs = states[b.idx];
    const p = worldToInset(bs.x, bs.y);
    const rp = b.R * insetScale;
    if (p.x + rp < inner.x - 4 || p.x - rp > inner.x + inner.w + 4 || p.y + rp < inner.y - 4 || p.y - rp > inner.y + inner.h + 4) continue;
    if (b === domBody) {
      // Track whether the nearest point of the dominant surface lies inside the inset.
      const ddx = p.x - icx, ddy = p.y - icy;
      const dl = Math.hypot(ddx, ddy) || 1;
      const surfX = p.x - (ddx / dl) * rp, surfY = p.y - (ddy / dl) * rp;
      if (surfX >= inner.x - 2 && surfX <= inner.x + inner.w + 2 && surfY >= inner.y - 2 && surfY <= inner.y + inner.h + 2) nearestSurfaceVisible = true;
    }
    if (b.kind === 'star') {
      const gg = getGlowSprite(b.starType, b.star.glow, hexToRgba(b.star.core, 0.9));
      g.drawImage(gg, p.x - rp * 2.5, p.y - rp * 2.5, rp * 5, rp * 5);
      g.fillStyle = b.star.core; g.beginPath(); g.arc(p.x, p.y, Math.max(2, rp), 0, TAU); g.fill();
    } else {
      if (b.ring) drawRingArc(g, p.x, p.y, rp, b, false);
      if (rp < 1.6) {
        g.fillStyle = b.palette.base; g.beginPath(); g.arc(p.x, p.y, Math.max(1, rp), 0, TAU); g.fill();
      } else {
        const sp = getBodySprite(b);
        g.save(); g.beginPath(); g.arc(p.x, p.y, rp, 0, TAU); g.clip();
        g.drawImage(sp, p.x - rp, p.y - rp, rp * 2, rp * 2);
        g.restore();
        g.strokeStyle = b.palette.atmo ? hexToRgba(b.palette.atmo, 0.25) : 'rgba(200,220,220,.15)';
        g.lineWidth = 1; g.beginPath(); g.arc(p.x, p.y, rp, 0, TAU); g.stroke();
      }
      if (b.ring) drawRingArc(g, p.x, p.y, rp, b, true);
    }
  }
  // If the real nearby surface sits outside this tiny window, show a contextual horizon.
  if (domBody && !nearestSurfaceVisible && gap < 95) {
    const hy = inner.y + inner.h - (8 + clamp(gap / Math.max(1, 95), 0, 1) * inner.h * 0.45);
    const curve = clamp(domBody.R * 3.2, 34, inner.w * 0.8);
    g.save();
    g.fillStyle = domBody.palette ? hexToRgba(domBody.palette.dark || domBody.palette.base, 0.92) : 'rgba(60,70,76,.92)';
    g.strokeStyle = domBody.palette && domBody.palette.atmo ? hexToRgba(domBody.palette.atmo, 0.4) : 'rgba(190,210,210,.28)';
    g.lineWidth = 1.2;
    g.beginPath();
    g.ellipse(icx, hy + curve * 1.05, curve * 1.35, curve, 0, Math.PI, TAU);
    g.lineTo(inner.x + inner.w + 4, inner.y + inner.h + 4);
    g.lineTo(inner.x - 4, inner.y + inner.h + 4);
    g.closePath(); g.fill(); g.stroke();
    g.restore();
  }

  // Heading ray (amber) and velocity direction (cyan).
  if (!ship.landedBodyId) {
    const hAng = -ship.heading;
    g.save();
    g.strokeStyle = 'rgba(242,184,102,.28)'; g.lineWidth = 1; g.setLineDash([2, 3]);
    g.beginPath(); g.moveTo(icx, icy); g.lineTo(icx + Math.cos(hAng) * inner.w * 0.48, icy + Math.sin(hAng) * inner.h * 0.48); g.stroke();
    g.setLineDash([]);
    g.restore();
  }
  if (domBody && !ship.landedBodyId) {
    const ds = states[domBody.idx];
    const rvx = ship.vx - ds.vx, rvy = ship.vy - ds.vy;
    const sp = Math.hypot(rvx, rvy);
    if (sp > 0.35) {
      const ang = Math.atan2(-rvy, rvx);
      const len = clamp(10 + sp * 0.45, 13, Math.min(inner.w, inner.h) * 0.38);
      g.save();
      g.strokeStyle = '#7de3dc'; g.fillStyle = '#7de3dc'; g.lineWidth = 1.5; g.lineCap = 'round';
      g.beginPath(); g.moveTo(icx, icy); g.lineTo(icx + Math.cos(ang) * len, icy + Math.sin(ang) * len); g.stroke();
      const ax = icx + Math.cos(ang) * len, ay = icy + Math.sin(ang) * len;
      g.beginPath();
      g.moveTo(ax + Math.cos(ang) * 5, ay + Math.sin(ang) * 5);
      g.lineTo(ax + Math.cos(ang + 2.5) * 4.5, ay + Math.sin(ang + 2.5) * 4.5);
      g.lineTo(ax + Math.cos(ang - 2.5) * 4.5, ay + Math.sin(ang - 2.5) * 4.5);
      g.closePath(); g.fill();
      g.restore();
    }
  }
  // Ship close-up (flames and RCS react to real inputs).
  drawShip(g, icx, icy, insetScale, ship.heading, ship, now, { inset: true });
  g.restore(); // end clip

  // Bottom hint when an engine or RCS puff is burning.
  if (ship.rcsActive && !ship.landedBodyId && inner.h > 72) {
    g.font = `600 7.5px ${MONO}`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.fillStyle = 'rgba(180,240,240,.8)';
    g.fillText('RCS FIRING', icx, r.y + r.h - 5);
  }
  g.restore();
}

/* ==========================================================================
 * Main game rendering
 * ========================================================================== */

function renderGame(now) {
  const g = ctx, sys = game.sys, ship = game.ship;
  if (!sys) return;
  const simNow = game.tick * H;
  let camx = game.cam.x, camy = game.cam.y, zoom = game.cam.zoom;
  if (game.cam.shake > 0.01) {
    const sh = game.cam.shake;
    camx += Math.sin(now * 0.093) * sh / zoom * 0.55 + Math.sin(now * 0.17) * sh / zoom * 0.25;
    camy += Math.cos(now * 0.117) * sh / zoom * 0.55 + Math.cos(now * 0.21) * sh / zoom * 0.2;
  }
  const rc = { x: camx, y: camy, zoom, W: cssW, H: cssH };
  drawStarfield(now, rc);

  let statesRef = null;
  const pred = game.prediction;
  renderSystemLayer(rc, sys, simNow, now, {
    mid: (r, states) => {
      statesRef = states;
      if (game.phase === 'playing') drawGuidancePaths(r, pred, simNow, now, states);
    },
    post: (r, states) => {
      statesRef = states;
      if (game.phase === 'playing') {
        const sx = r.W / 2 + (ship.x - r.x) * r.zoom, sy = r.H / 2 - (ship.y - r.y) * r.zoom;
        drawShip(g, sx, sy, r.zoom, ship.heading, ship, now);
        // Engine glow lightly lights the ship's surroundings in close view.
      }
      drawParticleLayer(g, r, now);
    },
  });

  // Markers and labels (also shown faintly behind the run-end overlay).
  const labels = makeLabelSpace();
  if (game.cam.closeAlpha > 0.2) {
    const ir = getInsetRect();
    labels.add(ir.x, ir.y, ir.w, ir.h);
  }
  if (game.phase === 'playing' && !game.overlay) {
    const res = statesRef ? resolveTarget(game.target, statesRef) : resolveTarget(game.target);
    drawClosestGhost(rc, pred, simNow, now, res, labels);
    // Draw important markers first so their label boxes reserve space before world names.
    drawTargetMarker(rc, res, simNow, now, labels);
    drawImpactMarker(rc, pred, simNow, now, labels);
    drawWorldLabels(rc, statesRef || bodyStatesAt(sys, simNow), pred, simNow, now, labels, res);
  } else if (game.phase === 'playing') {
    const res = resolveTarget(game.target);
    drawTargetMarker(rc, res, simNow, now, labels);
  }
  // Close-view inset (above world labels, below DOM HUD).
  drawInset(rc, statesRef || bodyStatesAt(sys, simNow), simNow, now);
}

function renderTitle(now) {
  const g = ctx;
  const sys = game.title.sys;
  if (!sys) return;
  const tc = game.title.cam;
  const rc = { x: tc.x, y: tc.y, zoom: tc.zoom, W: cssW, H: cssH };
  drawStarfield(now, rc);
  const simT = ((now - game.title.t0) / 1000) * 2.4 + 12;
  renderSystemLayer(rc, sys, simT, now, { title: true });
  // A faint decorative orbit line leading the eye to the title panel.
  g.save();
  const grd = g.createLinearGradient(0, 0, cssW * 0.55, 0);
  grd.addColorStop(0, 'rgba(4,12,19,.82)');
  grd.addColorStop(0.62, 'rgba(4,12,19,.35)');
  grd.addColorStop(1, 'rgba(4,12,19,0)');
  g.fillStyle = grd; g.fillRect(0, 0, cssW, cssH);
  g.restore();
}

function render(now) {
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  if (game.phase === 'title') renderTitle(now);
  else renderGame(now);
}

/* ==========================================================================
 * Navigation map canvas
 * ========================================================================== */

/**
 * Draw a clean schematic of the current system onto a separate canvas.
 * Returns projection + hit targets (in CSS pixels) for click/tap selection.
 */
function drawSystemMap(canvasEl, sys, opts) {
  opts = opts || {};
  const rect = canvasEl.getBoundingClientRect();
  const W = Math.max(200, rect.width || canvasEl.clientWidth || 600);
  const H = Math.max(160, rect.height || canvasEl.clientHeight || 360);
  const mdpr = Math.min(window.devicePixelRatio || 1, 3);
  canvasEl.width = Math.round(W * mdpr); canvasEl.height = Math.round(H * mdpr);
  const g = canvasEl.getContext('2d');
  g.setTransform(mdpr, 0, 0, mdpr, 0, 0);
  const simT = game.tick * H;
  const states = bodyStatesAt(sys, simT);
  const cx = W / 2, cy = H / 2;
  const scale = Math.min(W * 0.44, H * 0.44) / (sys.viewRadius * 1.02);
  const mx = (wx) => cx + wx * scale, my = (wy) => cy - wy * scale;
  const objects = [];

  // Backdrop.
  const bg = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.7);
  bg.addColorStop(0, '#0b1c27'); bg.addColorStop(0.65, '#07121b'); bg.addColorStop(1, '#040b11');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const rng = makeRng(hash32(sys.seedBase || 1, sys.index, 0x3a9));
  g.fillStyle = 'rgba(210,232,232,.28)';
  for (let i = 0; i < 70; i++) g.fillRect(rng() * W, rng() * H, rng() < 0.2 ? 1.5 : 1, 1);

  // Range rings.
  g.strokeStyle = 'rgba(125,227,220,.07)'; g.lineWidth = 1;
  for (let r = 0.25; r <= 1.01; r += 0.25) {
    g.beginPath(); g.arc(cx, cy, sys.viewRadius * scale * r, 0, TAU); g.stroke();
  }
  g.strokeStyle = 'rgba(125,227,220,.045)';
  g.beginPath(); g.moveTo(cx, 10); g.lineTo(cx, H - 10); g.moveTo(10, cy); g.lineTo(W - 10, cy); g.stroke();

  // Heat halo + radiation zones.
  for (const id of sys.starIds) {
    const star = sys.byId[id];
    const hr = effectiveHeatRadius(star);
    if (hr > 0) {
      g.strokeStyle = 'rgba(255,160,92,.22)'; g.lineWidth = 1; g.setLineDash([3, 5]);
      g.beginPath(); g.arc(mx(states[star.idx].x), my(states[star.idx].y), hr * scale, 0, TAU); g.stroke();
      g.setLineDash([]);
    }
  }
  for (const z of sys.radZones) {
    const ps = states[sys.byId[z.parentId].idx];
    const zx = mx(ps.x), zy = my(ps.y);
    g.strokeStyle = 'rgba(188,128,255,.2)'; g.lineWidth = Math.max(1, (z.r1 - z.r0) * scale * 0.45);
    g.beginPath(); g.arc(zx, zy, (z.r0 + z.r1) * 0.5 * scale, 0, TAU); g.stroke();
    g.strokeStyle = 'rgba(196,142,255,.4)'; g.lineWidth = 1; g.setLineDash([3, 4]);
    g.beginPath(); g.arc(zx, zy, z.r0 * scale, 0, TAU); g.stroke();
    g.beginPath(); g.arc(zx, zy, z.r1 * scale, 0, TAU); g.stroke();
    g.setLineDash([]);
  }

  // Orbit ellipses.
  for (const b of sys.bodies) {
    if (!b.orbit) continue;
    const o = b.orbit;
    const parent = b.parentIdx != null ? states[b.parentIdx] : { x: 0, y: 0 };
    const sq = Math.sqrt(1 - o.e * o.e);
    const co = Math.cos(o.omega), so = Math.sin(o.omega);
    g.beginPath();
    for (let i = 0; i <= 56; i++) {
      const E = (i / 56) * TAU;
      const xp = o.a * (Math.cos(E) - o.e), yp = o.a * sq * Math.sin(E);
      const wx = parent.x + xp * co - yp * so, wy = parent.y + xp * so + yp * co;
      if (i === 0) g.moveTo(mx(wx), my(wy)); else g.lineTo(mx(wx), my(wy));
    }
    g.strokeStyle = b.kind === 'moon' ? 'rgba(140,180,195,.16)' : 'rgba(130,190,200,.25)';
    g.lineWidth = 1; g.stroke();
  }

  // Debris belts as faint rings of dots.
  for (const field of sys.debrisFields) {
    const base = field.parentId ? states[sys.byId[field.parentId].idx] : { x: 0, y: 0 };
    g.fillStyle = 'rgba(170,160,145,.35)';
    for (const pc of field.pieces) {
      if (!pc.active) continue;
      const ang = pc.phase + pc.n * simT;
      g.fillRect(mx(base.x + pc.a * Math.cos(ang)) - 0.7, my(base.y + pc.a * Math.sin(ang)) - 0.7, 1.4, 1.4);
    }
  }

  // Gates.
  const gateDefs = [];
  if (sys.innerGate) gateDefs.push({ key: 'gate:inner', gate: 'inner', g: sys.innerGate, dir: -1 });
  if (sys.outerGate) gateDefs.push({ key: 'gate:outer', gate: 'outer', g: sys.outerGate, dir: 1 });
  for (const gd of gateDefs) {
    const gx = mx(gd.g.x), gy = my(gd.g.y);
    g.strokeStyle = opts.selectedKey === gd.key ? '#f2b866' : 'rgba(125,227,220,.75)';
    g.lineWidth = opts.selectedKey === gd.key ? 2 : 1.4;
    g.beginPath(); g.arc(gx, gy, 8, 0, TAU); g.stroke();
    g.setLineDash([2, 3]); g.beginPath(); g.arc(gx, gy, 12, 0, TAU); g.stroke(); g.setLineDash([]);
    g.fillStyle = 'rgba(125,227,220,.8)'; g.beginPath(); g.arc(gx, gy, 1.8, 0, TAU); g.fill();
    const dest = nextSystemName(game.seed, sys.index, gd.dir);
    objects.push({ key: gd.key, type: 'gate', x: gx, y: gy, r: 14, name: gd.gate === 'outer' ? 'Outer Gate' : 'Inner Gate', sub: '→ ' + dest });
    if (opts.selectedKey === gd.key || opts.previewKey === gd.key) {
      drawMapLabel(g, gx, gy + 18, (gd.gate === 'outer' ? 'OUTER GATE' : 'INNER GATE'), dest ? '→ ' + dest : '', opts.selectedKey === gd.key ? '#f2b866' : '#c9efec');
    }
  }

  // Scanner signals.
  if (game.ship.upgrades.scanner) {
    for (const sig of sys.signals) {
      if (isSignalClaimed(sys, sig)) continue;
      const p = signalPos(sys, sig, simT, {});
      const x = mx(p.x), y = my(p.y);
      g.save(); g.translate(x, y); g.rotate(Math.PI / 4);
      g.strokeStyle = 'rgba(125,227,220,.9)'; g.lineWidth = 1.3; g.strokeRect(-4, -4, 8, 8);
      g.restore();
      objects.push({ key: 'signal:' + sig.id, type: 'signal', x, y, r: 11, name: sig.name, sub: 'Salvage' });
    }
  }

  // Bodies.
  const bodyOrder = { star: 0, planet: 1, moon: 2 };
  const sorted = sys.bodies.slice().sort((a, b) => bodyOrder[a.kind] - bodyOrder[b.kind]);
  for (const b of sorted) {
    const s = states[b.idx];
    const x = mx(s.x), y = my(s.y);
    const rp = Math.max(b.kind === 'moon' ? 2.6 : 4.2, b.R * scale);
    if (b.kind === 'star') {
      const gg = getGlowSprite(b.starType, b.star.glow, hexToRgba(b.star.core, 0.9));
      const gs = Math.max(rp * 6, 26);
      g.drawImage(gg, x - gs / 2, y - gs / 2, gs, gs);
      g.fillStyle = b.star.core; g.beginPath(); g.arc(x, y, Math.max(rp * 0.55, 3.2), 0, TAU); g.fill();
    } else if (b.kind !== 'moon' && rp >= 6) {
      const sp = getBodySprite(b);
      g.save(); g.beginPath(); g.arc(x, y, rp, 0, TAU); g.clip();
      g.drawImage(sp, x - rp, y - rp, rp * 2, rp * 2); g.restore();
      g.strokeStyle = b.palette.atmo ? hexToRgba(b.palette.atmo, 0.4) : 'rgba(255,255,255,.15)';
      g.lineWidth = 1; g.beginPath(); g.arc(x, y, rp, 0, TAU); g.stroke();
    } else {
      g.fillStyle = b.surfaceHazard ? (b.surfaceHazard.type === 'heat' ? '#ff8a55' : '#c18cff') : (b.palette ? b.palette.base : '#9aa');
      g.beginPath(); g.arc(x, y, rp, 0, TAU); g.fill();
      if (b.landable) {
        g.strokeStyle = b.upgrades ? 'rgba(242,184,102,.8)' : 'rgba(180,235,230,.45)';
        g.lineWidth = 1; g.beginPath(); g.arc(x, y, rp + 1.8, 0, TAU); g.stroke();
      }
    }
    objects.push({ key: 'body:' + b.id, type: 'body', x, y, r: rp + 5, name: b.name, sub: bodyTypeName(b), body: b });
  }

  // Labels for major bodies (and anything selected/previewed).
  const markKey = opts.previewKey || opts.selectedKey;
  const markObj = objects.find((q) => q.key === markKey);
  const selBody = markObj && markObj.type === 'body' ? markObj.body : null;
  const selParentId = selBody && selBody.parentId ? selBody.parentId : null;
  const labeled = [];
  for (const b of sorted) {
    const o = objects.find((q) => q.key === 'body:' + b.id);
    const selected = opts.selectedKey === o.key, preview = opts.previewKey === o.key;
    if (b.kind === 'moon') {
      if (selected || preview) {
        const lx = clamp(o.x + 16, 30, W - 30), ly = clamp(o.y + 12, 16, H - 16);
        drawMapLabel(g, lx, ly, b.name.toUpperCase(), null, preview ? '#7de3dc' : '#f2b866');
        labeled.push({ x: lx, y: ly, r: 26 });
      }
      continue;
    }
    if (b.kind === 'planet' || b.kind === 'star') {
      if (selParentId === b.id) continue; // keep the spotlight on the selected moon
      const ly = b.kind === 'star' ? o.y - o.r - 18 : o.y + o.r + 13;
      drawMapLabel(g, o.x, ly, b.name.toUpperCase(), null, selected ? '#f2b866' : preview ? '#7de3dc' : 'rgba(220,238,235,.9)', b.kind === 'star');
      labeled.push({ x: o.x, y: ly, r: b.kind === 'star' ? 20 : 24 });
    }
  }
  if (markObj) {
    const rr = Math.max(16, markObj.r + 8);
    g.save();
    g.translate(markObj.x, markObj.y);
    g.strokeStyle = opts.previewKey ? '#7de3dc' : '#f2b866'; g.lineWidth = 1.6;
    const rot = (performance.now() / 2600) % TAU;
    g.rotate(rot);
    for (let k = 0; k < 4; k++) {
      const a0 = k * Math.PI * 0.5 + 0.2;
      g.beginPath(); g.arc(0, 0, rr, a0, a0 + 0.5); g.stroke();
    }
    g.restore();
    if (opts.previewLabel) drawMapLabel(g, markObj.x, markObj.y - rr - 22, opts.previewLabel, null, '#7de3dc');
  }

  // Ship.
  const ship = game.ship;
  const sx = mx(ship.x), sy = my(ship.y);
  g.save();
  g.translate(sx, sy);
  g.rotate(-ship.heading);
  g.fillStyle = '#e9f2e8'; g.strokeStyle = '#0a171f'; g.lineWidth = 2; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(9, 0); g.lineTo(-6, -5.5); g.lineTo(-3.5, 0); g.lineTo(-6, 5.5); g.closePath(); g.fill(); g.stroke();
  g.restore();
  g.font = `700 9px ${MONO}`; g.fillStyle = '#e9f2e8'; g.textAlign = 'center'; g.textBaseline = 'middle';
  if (!labeled.some((l) => Math.hypot(l.x - sx, l.y - sy) < 26)) {
    drawMapLabel(g, sx, sy + 17, 'SHIP', null, '#e9f2e8', true);
  }

  return { W, H, cx, cy, scale, objects, sysIndex: sys.index };
}

function drawMapLabel(g, x, y, text, sub, color, small) {
  g.save();
  g.font = `600 ${small ? 8 : 9}px ${MONO}`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const w = g.measureText(text).width;
  const w2 = sub ? (g.measureText(sub).width) : 0;
  const bw = Math.max(w, w2) + 10;
  const bh = sub ? 24 : 15;
  let bx = clamp(x - bw / 2, 3, (g.canvas.width / (window.devicePixelRatio || 1)) - bw - 3);
  let by = clamp(y - bh / 2, 3, 99999);
  g.fillStyle = 'rgba(4,11,17,.72)';
  g.fillRect(bx, by, bw, bh);
  g.fillStyle = color || '#dce9e6';
  g.fillText(text, x, by + (sub ? 8 : bh / 2));
  if (sub) {
    g.font = `500 8px ${MONO}`; g.fillStyle = 'rgba(170,200,200,.85)';
    g.fillText(sub, x, by + 18);
  }
  g.restore();
}

function mapPick(mapInfo, px, py) {
  if (!mapInfo) return null;
  let best = null, bestD = Infinity;
  // Prefer non-moon bodies and gates close to the pointer.
  for (const o of mapInfo.objects) {
    const d = Math.hypot(o.x - px, o.y - py);
    const lim = Math.max(13, o.r + 2);
    if (d <= lim && d < bestD) { best = o; bestD = d; }
  }
  return best;
}
