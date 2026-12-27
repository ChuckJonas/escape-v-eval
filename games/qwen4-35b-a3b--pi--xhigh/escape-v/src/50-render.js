// ============================================================================
// ESCAPE-V :: 50-render.js
// Canvas rendering: starfield, bodies, orbits, the predicted path, the ship,
// markers, the close-view inset and particles.
//
// Style: calm retro-technical. Dark blue-black space, thin lines, monospace
// type, cyan/amber accents. Everything that fires is visible in the right place
// and in proportion to its power.
// ============================================================================

const view = { w: 1, h: 1, dpr: 1 };
let canvas = null, ctx = null;

function initRenderer() {
  canvas = document.getElementById('game');
  ctx = canvas.getContext('2d', { alpha: false });
  window.addEventListener('resize', resizeView);
  resizeView();
}

function resizeView() {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  view.w = window.innerWidth;
  view.h = window.innerHeight;
  view.dpr = dpr;
  canvas.width = Math.round(view.w * dpr);
  canvas.height = Math.round(view.h * dpr);
  canvas.style.width = view.w + 'px';
  canvas.style.height = view.h + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  buildStarfield();
}

// ---------------------------------------------------------------------------
// Background: nebulae and a parallax starfield in screen space.
// ---------------------------------------------------------------------------
let stars = [], nebulae = [];

function buildStarfield() {
  const rng = makeRNG(12345);
  stars = [];
  const n = Math.round((view.w * view.h) / 9000);
  for (let i = 0; i < n; i++) {
    stars.push({
      u: rng(), v: rng(),
      p: rng.range(0.015, 0.12),          // parallax depth
      s: rng() < 0.9 ? rng.range(0.5, 1.3) : rng.range(1.4, 2.4),
      a: rng.range(0.25, 0.95),
      tw: rng() * TAU,
    });
  }
  nebulae = [];
  const cols = ['rgba(40,70,140,', 'rgba(90,40,130,', 'rgba(20,90,110,', 'rgba(120,60,60,'];
  for (let i = 0; i < 5; i++) {
    nebulae.push({
      u: rng(), v: rng(), r: rng.range(0.25, 0.6),
      c: cols[i % cols.length], a: rng.range(0.05, 0.12), p: rng.range(0.01, 0.04),
    });
  }
}

function drawBackground(t) {
  ctx.fillStyle = '#04060d';
  ctx.fillRect(0, 0, view.w, view.h);

  // Nebulae: very soft, very dim, slow parallax.
  ctx.globalCompositeOperation = 'lighter';
  for (const nb of nebulae) {
    const x = ((nb.u * view.w - cam.x * nb.p) % view.w + view.w) % view.w;
    const y = ((nb.v * view.h - cam.y * nb.p) % view.h + view.h) % view.h;
    const r = nb.r * Math.max(view.w, view.h);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, nb.c + nb.a + ')');
    g.addColorStop(1, nb.c + '0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Stars.
  for (const s of stars) {
    const x = ((s.u * view.w - cam.x * s.p) % view.w + view.w) % view.w;
    const y = ((s.v * view.h - cam.y * s.p) % view.h + view.h) % view.h;
    const tw = 0.75 + 0.25 * Math.sin(t * 1.7 + s.tw);
    ctx.globalAlpha = s.a * tw;
    ctx.fillStyle = '#cfe4ff';
    ctx.fillRect(x, y, s.s, s.s);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

// ---------------------------------------------------------------------------
// Orbit paths (precomputed ellipses, cached on the orbit object).
// ---------------------------------------------------------------------------
function orbitPoints(orb) {
  if (orb.pts) return orb.pts;
  const N = 96;
  const pts = new Float32Array(N * 2);
  const tmp = { x: 0, y: 0 };
  for (let i = 0; i < N; i++) {
    // Sample by mean anomaly so eccentric orbits get points where they matter.
    const M = (i / N) * TAU;
    const o2 = { a: orb.a, e: orb.e, w: 0, phase: M, n: 1, mu: orb.mu, cw: 1, sw: 0 };
    orbitPos(o2, 0, tmp);
    pts[i * 2] = tmp.x; pts[i * 2 + 1] = tmp.y;
  }
  orb.pts = pts;
  return pts;
}

function drawOrbits() {
  const sys = universe.current;
  if (!sys) return;
  ctx.lineWidth = 1;
  for (const b of sys.bodies) {
    if (!b.orbit) continue;
    // Draw the orbit of this body around its parent.
    const orb = b.orbit;
    const pts = orbitPoints(orb);
    let px = sys.cx, py = sys.cy;
    if (b.parent) { px = b.parent.x; py = b.parent.y; }
    const isTarget = game.targetBody === b;
    ctx.strokeStyle = isTarget ? 'rgba(110,231,255,0.35)' : 'rgba(120,160,200,0.10)';
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) {
      const x = w2sX(px + pts[i]), y = w2sY(py + pts[i + 1]);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }
}

// ---------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------
function drawBodies(t) {
  const sys = universe.current;
  for (const s of universe.systems) {
    for (const b of s.bodies) {
      const x = w2sX(b.x), y = w2sY(b.y);
      const r = Math.max(b.radius * cam.zoom, 0.6);
      if (x < -r - 40 || x > view.w + r + 40 || y < -r - 40 || y > view.h + r + 40) continue;
      drawBody(b, x, y, r, t);
    }
  }
}

function drawBody(b, x, y, r, t) {
  switch (b.kind) {
    case B_STAR: drawStar(b, x, y, r, t); break;
    case B_BLACKHOLE: drawBlackHole(b, x, y, r, t); break;
    case B_STATION: drawStation(b, x, y, r, t); break;
    case B_ANOMALY: drawAnomaly(b, x, y, r, t); break;
    case B_ROCK: case B_DEBRIS: drawSmallBody(b, x, y, r); break;
    default: drawPlanet(b, x, y, r); break;
  }
}

function drawStar(b, x, y, r, t) {
  const glow = Math.max(r * 6, 26);
  const g = ctx.createRadialGradient(x, y, r * 0.2, x, y, glow);
  g.addColorStop(0, 'rgba(255,240,200,0.9)');
  g.addColorStop(0.25, 'rgba(255,190,110,0.35)');
  g.addColorStop(1, 'rgba(255,150,60,0)');
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g;
  ctx.fillRect(x - glow, y - glow, glow * 2, glow * 2);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = b.color;
  ctx.beginPath(); ctx.arc(x, y, Math.max(r, 1.2), 0, TAU); ctx.fill();
  // subtle corona pulse
  ctx.globalAlpha = 0.25 + 0.1 * Math.sin(t * 0.8);
  ctx.strokeStyle = b.color;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(x, y, Math.max(r, 1.2) + 3, 0, TAU); ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawBlackHole(b, x, y, r, t) {
  const glow = Math.max(r * 5, 20);
  const g = ctx.createRadialGradient(x, y, r, x, y, glow);
  g.addColorStop(0, 'rgba(160,120,255,0.5)');
  g.addColorStop(0.4, 'rgba(90,60,180,0.18)');
  g.addColorStop(1, 'rgba(40,20,80,0)');
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = g;
  ctx.fillRect(x - glow, y - glow, glow * 2, glow * 2);
  ctx.globalCompositeOperation = 'source-over';
  // accretion ring
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(t * 0.15);
  ctx.strokeStyle = 'rgba(200,170,255,0.8)';
  ctx.lineWidth = Math.max(1, r * 0.18);
  ctx.beginPath(); ctx.ellipse(0, 0, r * 2.1, r * 0.7, 0, 0, TAU); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#000';
  ctx.beginPath(); ctx.arc(x, y, Math.max(r, 1), 0, TAU); ctx.fill();
}

function drawStation(b, x, y, r, t) {
  const s = Math.max(r, 1.2);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(t * 0.15 + b.id);
  // solar panels
  ctx.fillStyle = 'rgba(90,130,170,0.9)';
  ctx.fillRect(-s * 2.4, -s * 0.5, s * 1.5, s);
  ctx.fillRect(s * 0.9, -s * 0.5, s * 1.5, s);
  // hub
  ctx.fillStyle = b.color;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    const px = Math.cos(a) * s, py = Math.sin(a) * s;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath(); ctx.fill();
  ctx.restore();
  // beacon light
  const blink = 0.5 + 0.5 * Math.sin(t * 3 + b.id);
  ctx.fillStyle = 'rgba(255,180,84,' + (0.4 + 0.6 * blink) + ')';
  ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
}

function drawAnomaly(b, x, y, r, t) {
  const pulse = 0.6 + 0.4 * Math.sin(t * 2 + b.id);
  const s = Math.max(r, 1.5) * (1 + 0.3 * pulse);
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(x, y, 0, x, y, s * 4);
  g.addColorStop(0, 'rgba(196,138,255,0.8)');
  g.addColorStop(1, 'rgba(196,138,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x - s * 4, y - s * 4, s * 8, s * 8);
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = b.color;
  ctx.beginPath(); ctx.arc(x, y, s, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(122,255,217,' + (0.3 + 0.4 * pulse) + ')';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(x, y, s * 2.2, 0, TAU); ctx.stroke();
}

function drawSmallBody(b, x, y, r) {
  ctx.fillStyle = b.color;
  ctx.beginPath(); ctx.arc(x, y, Math.max(r, 0.8), 0, TAU); ctx.fill();
}

function drawPlanet(b, x, y, r) {
  // Light direction: from the system's primary star.
  const star = b.system.stars[0];
  let lx = 0, ly = -1;
  if (star) {
    const dx = star.x - b.x, dy = star.y - b.y;
    const d = Math.hypot(dx, dy) + 1e-9;
    lx = dx / d; ly = dy / d;
  }
  // Atmosphere glow.
  if (b.atmo > 0) {
    const ar = r * b.atmo;
    const g = ctx.createRadialGradient(x, y, r * 0.8, x, y, ar);
    g.addColorStop(0, 'rgba(140,190,255,0.16)');
    g.addColorStop(1, 'rgba(140,190,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, ar, 0, TAU); ctx.fill();
  }
  // Rings (behind).
  if (b.rings > 0 && r > 2) drawRings(b, x, y, r, true);
  // Body with day/night shading.
  const g2 = ctx.createRadialGradient(x + lx * r * 0.5, y + ly * r * 0.5, r * 0.1, x, y, r * 1.05);
  g2.addColorStop(0, b.color);
  g2.addColorStop(0.75, shade(b.color, -0.35));
  g2.addColorStop(1, shade(b.color, -0.75));
  ctx.fillStyle = g2;
  ctx.beginPath(); ctx.arc(x, y, Math.max(r, 0.8), 0, TAU); ctx.fill();
  // Rings (front half).
  if (b.rings > 0 && r > 2) drawRings(b, x, y, r, false);
  // Settlement lights.
  if (b.settlement && r > 3) {
    ctx.fillStyle = 'rgba(255,210,122,0.9)';
    const n = 3;
    for (let i = 0; i < n; i++) {
      const a = b.id * 1.7 + i * 2.1;
      ctx.fillRect(x + Math.cos(a) * r * 0.55 - 0.5, y + Math.sin(a) * r * 0.55 - 0.5, 1.5, 1.5);
    }
  }
}

function drawRings(b, x, y, r, back) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(0.5 + b.id * 0.3);
  ctx.strokeStyle = b.color2 || b.color;
  ctx.globalAlpha = 0.35 * b.rings;
  ctx.lineWidth = Math.max(1, r * 0.16);
  ctx.beginPath();
  // ellipse; only draw the half facing away from the viewer when `back`
  ctx.ellipse(0, 0, r * 1.9, r * 0.5, 0, back ? Math.PI : 0, back ? TAU : Math.PI);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.restore();
}

// Lighten/darken a hex colour by f (-1..1).
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (f >= 0) { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
  else { r *= 1 + f; g *= 1 + f; b *= 1 + f; }
  return 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')';
}

// ---------------------------------------------------------------------------
// The predicted path
// ---------------------------------------------------------------------------
function drawPredictedPath() {
  const n = ghost.pts.length / 2;
  if (n < 2) return;
  const i0 = clamp(ghostShipIndex(), 0, n - 1);
  const impactIdx = ghost.impact ? Math.round((ghost.impact.t - ghost.t0) / CONFIG.DT) : n;
  const iEnd = Math.min(n - 1, Math.max(i0, impactIdx));

  ctx.lineWidth = 1.4;
  ctx.strokeStyle = 'rgba(110,231,255,0.55)';
  ctx.beginPath();
  let lx = 0, ly = 0, have = false;
  const markEvery = Math.round(CONFIG.MARK_EVERY / CONFIG.DT);
  for (let i = i0; i <= iEnd; i++) {
    const x = w2sX(ghost.pts[i * 2]), y = w2sY(ghost.pts[i * 2 + 1]);
    if (!have) { ctx.moveTo(x, y); have = true; }
    else {
      const dx = x - lx, dy = y - ly;
      if (dx * dx + dy * dy > 4) { ctx.lineTo(x, y); lx = x; ly = y; }
    }
  }
  ctx.stroke();

  // Time marks.
  ctx.fillStyle = 'rgba(110,231,255,0.8)';
  for (let i = i0; i <= iEnd; i += markEvery) {
    const x = w2sX(ghost.pts[i * 2]), y = w2sY(ghost.pts[i * 2 + 1]);
    if (x < -10 || x > view.w + 10 || y < -10 || y > view.h + 10) continue;
    ctx.fillRect(x - 1, y - 1, 2, 2);
  }

  // Impact point on the body.
  if (ghost.impact && impactIdx < n) {
    drawImpactMarker(ghost.impact);
  }
}

function drawImpactMarker(imp) {
  const b = imp.body;
  const x = w2sX(imp.x), y = w2sY(imp.y);
  const dt = imp.t - game.time;
  const imminent = dt < 20;
  const col = !b.settlement && b.kind !== B_MOON ? '255,107,107'
    : imp.speed <= CONFIG.LAND_SAFE ? '125,255,168'
    : imp.speed <= CONFIG.LAND_ROUGH ? '255,180,84' : '255,107,107';
  ctx.strokeStyle = 'rgba(' + col + ',' + (imminent ? 0.95 : 0.5) + ')';
  ctx.lineWidth = imminent ? 2 : 1;
  const s = 7;
  ctx.beginPath();
  ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y + s);
  ctx.moveTo(x + s, y - s); ctx.lineTo(x - s, y + s);
  ctx.stroke();
  if (imminent) {
    ctx.beginPath(); ctx.arc(x, y, s + 4 + 2 * Math.sin(game.wallTime * 6), 0, TAU); ctx.stroke();
    label(x + 12, y - 8, 'IMPACT ' + fmtTime(dt) + '  ' + fmtSpeed(imp.speed) + ' u/s', 'rgba(' + col + ',0.95)');
  }
}

// ---------------------------------------------------------------------------
// The ship
// ---------------------------------------------------------------------------
function drawShip(t) {
  const S = ship;
  if (S.dead) return;
  const x = w2sX(S.x), y = w2sY(S.y);
  const zoom = cam.zoom;
  // Visual size: true scale, with a floor so it is never invisible.
  const scale = Math.max(zoom, 0.9);
  const L = 13 * scale;          // ship length in px
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(S.ang);

  // Engine flame.
  if (S.throttle > 0.01) {
    const fl = L * (0.5 + 1.9 * S.throttle) * (0.85 + 0.3 * Math.sin(t * 40));
    const g = ctx.createLinearGradient(-L * 0.5, 0, -L * 0.5 - fl, 0);
    g.addColorStop(0, 'rgba(255,255,240,0.95)');
    g.addColorStop(0.35, 'rgba(255,190,90,0.8)');
    g.addColorStop(1, 'rgba(255,90,40,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-L * 0.45, -L * 0.16);
    ctx.lineTo(-L * 0.45 - fl, 0);
    ctx.lineTo(-L * 0.45, L * 0.16);
    ctx.closePath(); ctx.fill();
  }

  // RCS puffs (bow and stern, opposite sides, sized by power).
  if (S.rcsPower > 0.01) {
    const p = S.rcsPower;
    const side = S.rcsDir;   // +1 = clockwise torque
    ctx.fillStyle = 'rgba(160,220,255,' + (0.5 + 0.4 * p) + ')';
    // bow puff
    ctx.beginPath();
    ctx.moveTo(L * 0.32, side * L * 0.1);
    ctx.lineTo(L * 0.32 + L * 0.22 * p, side * L * 0.34);
    ctx.lineTo(L * 0.32, side * L * 0.26);
    ctx.closePath(); ctx.fill();
    // stern puff
    ctx.beginPath();
    ctx.moveTo(-L * 0.34, -side * L * 0.1);
    ctx.lineTo(-L * 0.34 - L * 0.22 * p, -side * L * 0.34);
    ctx.lineTo(-L * 0.34, -side * L * 0.26);
    ctx.closePath(); ctx.fill();
  }

  // Hull.
  ctx.fillStyle = '#dfe9f2';
  ctx.beginPath();
  ctx.moveTo(L * 0.5, 0);
  ctx.lineTo(L * 0.12, -L * 0.2);
  ctx.lineTo(-L * 0.42, -L * 0.18);
  ctx.lineTo(-L * 0.5, 0);
  ctx.lineTo(-L * 0.42, L * 0.18);
  ctx.lineTo(L * 0.12, L * 0.2);
  ctx.closePath(); ctx.fill();
  // Fins.
  ctx.fillStyle = '#8fa3b8';
  ctx.beginPath();
  ctx.moveTo(-L * 0.3, -L * 0.16); ctx.lineTo(-L * 0.52, -L * 0.34); ctx.lineTo(-L * 0.44, -L * 0.1);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-L * 0.3, L * 0.16); ctx.lineTo(-L * 0.52, L * 0.34); ctx.lineTo(-L * 0.44, L * 0.1);
  ctx.closePath(); ctx.fill();
  // Cockpit.
  ctx.fillStyle = '#57e6ff';
  ctx.beginPath(); ctx.arc(L * 0.18, 0, L * 0.09, 0, TAU); ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------
function burstParticles(x, y, color, n) {
  const out = [];
  const rng = Math.random;
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, sp = 10 + rng() * 60;
    out.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: 0.4 + rng() * 0.8, max: 1.2, color, size: 1 + rng() * 2 });
  }
  return out;
}

function updateParticles(dt) {
  const P = game.particles;
  for (let i = P.length - 1; i >= 0; i--) {
    const p = P[i];
    p.life -= dt;
    if (p.life <= 0) { P.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= 0.98; p.vy *= 0.98;
  }
}

function drawParticles() {
  for (const p of game.particles) {
    const x = w2sX(p.x), y = w2sY(p.y);
    if (x < -20 || x > view.w + 20 || y < -20 || y > view.h + 20) continue;
    ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
    ctx.fillStyle = p.color;
    ctx.fillRect(x - p.size / 2, y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------
function label(x, y, text, color, align) {
  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.textAlign = align || 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(4,6,13,0.75)';
  const w = ctx.measureText(text).width;
  const ax = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  ctx.fillRect(ax - 3, y - 7, w + 6, 14);
  ctx.fillStyle = color || '#c9d8e8';
  ctx.fillText(text, x, y);
}

// ---------------------------------------------------------------------------
// Edge arrows for things off screen
// ---------------------------------------------------------------------------
function drawEdgeArrow(x, y, text, color) {
  const m = 26;
  const sx = w2sX(x), sy = w2sY(y);
  if (sx > m && sx < view.w - m && sy > m && sy < view.h - m) return;
  const cx = view.w / 2, cy = view.h / 2;
  let dx = sx - cx, dy = sy - cy;
  const d = Math.hypot(dx, dy) + 1e-9;
  dx /= d; dy /= d;
  // Clamp to the screen edge rectangle.
  const hw = view.w / 2 - m, hh = view.h / 2 - m;
  const k = Math.min(hw / Math.abs(dx || 1e-9), hh / Math.abs(dy || 1e-9));
  const ex = cx + dx * k, ey = cy + dy * k;
  ctx.save();
  ctx.translate(ex, ey);
  ctx.rotate(Math.atan2(dy, dx));
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(8, 0); ctx.lineTo(-4, -5); ctx.lineTo(-4, 5);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  if (text) label(ex - dx * 14, ey - dy * 14, text, color, dx > 0.3 ? 'right' : dx < -0.3 ? 'left' : 'center');
}

// ---------------------------------------------------------------------------
// Close view inset: the ship up close when the main view is too far out.
// ---------------------------------------------------------------------------
function drawCloseInset(t) {
  // Only when the ship is too small on the main view to show orientation.
  if (cam.zoom > 1.6 || ship.dead) return;
  const size = Math.min(150, Math.min(view.w, view.h) * 0.32);
  const pad = 14;
  const x = view.w - size - pad, y = view.h - size - pad - (touchActive ? touchHeight() : 0);
  // panel
  ctx.fillStyle = 'rgba(8,12,22,0.82)';
  ctx.strokeStyle = 'rgba(110,231,255,0.35)';
  ctx.lineWidth = 1;
  ctx.fillRect(x, y, size, size);
  ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, size, size); ctx.clip();
  const cx = x + size / 2, cy = y + size / 2;
  const zoom = size / 90;   // fixed close scale: 90 world units across
  // nearby surface: draw the edge of the closest body if it is near
  const near = nearestBody(ship.x, ship.y);
  if (near) {
    const dx = near.x - ship.x, dy = near.y - ship.y;
    const d = Math.hypot(dx, dy);
    const sr = near.radius * zoom;
    if (d - near.radius < 80 / zoom) {
      ctx.strokeStyle = 'rgba(140,180,220,0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx - dx * zoom, cy - dy * zoom, sr, 0, TAU);
      ctx.stroke();
    }
  }
  // velocity vector
  const sp = Math.hypot(ship.vx, ship.vy);
  if (sp > 0.5) {
    const vx = ship.vx / sp, vy = ship.vy / sp;
    ctx.strokeStyle = 'rgba(125,255,168,0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + vx * 34, cy + vy * 34);
    ctx.stroke();
    // arrow head
    ctx.beginPath();
    ctx.moveTo(cx + vx * 34, cy + vy * 34);
    ctx.lineTo(cx + vx * 34 - vx * 6 - vy * 4, cy + vy * 34 - vy * 6 + vx * 4);
    ctx.moveTo(cx + vx * 34, cy + vy * 34);
    ctx.lineTo(cx + vx * 34 - vx * 6 + vy * 4, cy + vy * 34 - vy * 6 - vx * 4);
    ctx.stroke();
  }
  // ship
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(ship.ang);
  const L = 30;
  if (ship.throttle > 0.01) {
    const fl = L * (0.5 + 1.6 * ship.throttle);
    const g = ctx.createLinearGradient(-L * 0.45, 0, -L * 0.45 - fl, 0);
    g.addColorStop(0, 'rgba(255,255,240,0.95)');
    g.addColorStop(1, 'rgba(255,90,40,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-L * 0.45, -L * 0.14); ctx.lineTo(-L * 0.45 - fl, 0); ctx.lineTo(-L * 0.45, L * 0.14);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#dfe9f2';
  ctx.beginPath();
  ctx.moveTo(L * 0.5, 0); ctx.lineTo(L * 0.1, -L * 0.2); ctx.lineTo(-L * 0.42, -L * 0.16);
  ctx.lineTo(-L * 0.5, 0); ctx.lineTo(-L * 0.42, L * 0.16); ctx.lineTo(L * 0.1, L * 0.2);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#57e6ff';
  ctx.beginPath(); ctx.arc(L * 0.16, 0, L * 0.08, 0, TAU); ctx.fill();
  ctx.restore();
  ctx.restore();
  label(x + 6, y + 10, 'CLOSE VIEW', 'rgba(110,231,255,0.8)');
}

// ---------------------------------------------------------------------------
// Master render
// ---------------------------------------------------------------------------
function render(t) {
  drawBackground(t);
  drawOrbits();
  drawBodies(t);
  drawPredictedPath();
  drawParticles();
  drawShip(t);

  // Target bracket and edge arrows.
  drawTargetMarkers();

  drawCloseInset(t);

  // Damage vignette.
  if (game.hullFlash > 0.01) {
    const a = Math.min(0.5, game.hullFlash * 0.5);
    const g = ctx.createRadialGradient(view.w / 2, view.h / 2, Math.min(view.w, view.h) * 0.35,
      view.w / 2, view.h / 2, Math.max(view.w, view.h) * 0.75);
    g.addColorStop(0, 'rgba(255,60,60,0)');
    g.addColorStop(1, 'rgba(255,60,60,' + a + ')');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, view.w, view.h);
  }
}

function drawTargetMarkers() {
  // Current mission target.
  const b = game.targetBody;
  if (b) {
    const x = w2sX(b.x), y = w2sY(b.y);
    const r = Math.max(b.radius * cam.zoom, 3);
    ctx.strokeStyle = 'rgba(110,231,255,0.9)';
    ctx.lineWidth = 1.5;
    const s = r + 8;
    const c = 6;
    ctx.beginPath();
    // corner brackets
    ctx.moveTo(x - s, y - s + c); ctx.lineTo(x - s, y - s); ctx.lineTo(x - s + c, y - s);
    ctx.moveTo(x + s - c, y - s); ctx.lineTo(x + s, y - s); ctx.lineTo(x + s, y - s + c);
    ctx.moveTo(x + s, y + s - c); ctx.lineTo(x + s, y + s); ctx.lineTo(x + s - c, y + s);
    ctx.moveTo(x - s + c, y + s); ctx.lineTo(x - s, y + s); ctx.lineTo(x - s, y + s - c);
    ctx.stroke();
    const dist = bodyDistance(ship.x, ship.y, b);
    const closing = closingSpeed(b);
    label(x, y - s - 10, b.name + '  ' + fmtDist(dist) + (closing !== null ? '  ' + fmtSpeed(Math.abs(closing)) + ' u/s' : ''),
      'rgba(110,231,255,0.95)', 'center');
    if (!onScreen(b.x, b.y, 0)) drawEdgeArrow(b.x, b.y, b.name, 'rgba(110,231,255,0.9)');
  }
}

function closingSpeed(b) {
  const dx = b.x - ship.x, dy = b.y - ship.y;
  const d = Math.hypot(dx, dy) + 1e-9;
  const rvx = (b.vx - ship.vx), rvy = (b.vy - ship.vy);
  return -(rvx * dx / d + rvy * dy / d);
}