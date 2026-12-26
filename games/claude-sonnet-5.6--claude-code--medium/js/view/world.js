// Draws the universe: sky, stars, planets, belts, objects and labels.
import { TAU, makeRng, hypot, clamp } from '../util.js';
import { COLORS } from '../config.js';

const sky = (() => {
  const rng = makeRng(7);
  return Array.from({ length: 420 }, () => ({ x: rng(), y: rng(), d: rng.range(0.004, 0.05), s: rng.range(0.5, 1.6), a: rng.range(0.25, 0.9) }));
})();

export function drawSky(ctx, cam, w, h) {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#cfd8ea';
  const span = Math.max(w, h);
  for (const s of sky) {
    const x = ((((s.x * span - cam.x * s.d * 0.4) % span) + span) % span);
    const y = ((((s.y * span - cam.y * s.d * 0.4) % span) + span) % span);
    if (x > w || y > h) continue;
    ctx.globalAlpha = s.a * 0.7;
    ctx.fillRect(x, y, s.s, s.s);
  }
  ctx.globalAlpha = 1;
}

export function circle(ctx, x, y, r, fill, stroke, width = 1) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

/** Skip circles that cannot touch the screen (huge arcs are slow and imprecise). */
function ringVisible(x, y, r, w, h) {
  const nx = clamp(x, 0, w), ny = clamp(y, 0, h);
  const near = hypot(x - nx, y - ny);
  const far = hypot(Math.max(x, w - x), Math.max(y, h - y));
  return r >= near - 2 && r <= far + 2;
}

function ring(ctx, x, y, r, color, dash, w, h, width = 1) {
  if (!ringVisible(x, y, r, w, h)) return;
  ctx.setLineDash(dash);
  circle(ctx, x, y, r, null, color, width);
  ctx.setLineDash([]);
}

export function massPips(body) {
  const n = clamp(Math.floor(Math.log10(body.mu) - 2.9), 1, 5);
  return '●'.repeat(n) + '○'.repeat(5 - n);
}

export function label(ctx, text, x, y, color = COLORS.ink, size = 12, align = 'center') {
  ctx.font = `${size}px ui-monospace, "DejaVu Sans Mono", Menlo, monospace`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  // Keep the whole text on screen.
  const half = ctx.measureText(text).width / 2, screen = ctx.canvas.clientWidth;
  if (align === 'center' && x > 0 && x < screen) x = clamp(x, half + 4, Math.max(half + 4, screen - half - 4));
  ctx.strokeStyle = 'rgba(7,11,20,0.85)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function drawStar(ctx, b, x, y, r, time) {
  if (b.type === 'blackhole') {
    for (let i = 0; i < 5; i++) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(time * (0.5 - i * 0.07) + i);
      ctx.strokeStyle = `rgba(${200 - i * 20},${150 + i * 10},255,${0.5 - i * 0.07})`;
      ctx.lineWidth = Math.max(1, r * 0.18);
      ctx.beginPath(); ctx.arc(0, 0, r * (1.35 + i * 0.32), 0, TAU * 0.8); ctx.stroke();
      ctx.restore();
    }
    circle(ctx, x, y, Math.max(r, 3), '#000', '#e7dcff', 1.5);
    return;
  }
  const glow = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 2.6 + 14);
  glow.addColorStop(0, `${b.color}aa`);
  glow.addColorStop(1, `${b.color}00`);
  circle(ctx, x, y, r * 2.6 + 14, glow);
  circle(ctx, x, y, Math.max(r, 4), b.color, '#fff3cf', 1);
}

function drawPlanet(ctx, b, x, y, r, sun) {
  r = Math.max(r, b.isMoon ? 2 : 3);
  if (b.atmo) {
    const outer = r * (1 + b.atmo / b.R);
    const g = ctx.createRadialGradient(x, y, r, x, y, outer);
    g.addColorStop(0, `${b.color}66`); g.addColorStop(1, `${b.color}00`);
    circle(ctx, x, y, outer, g);
  }
  circle(ctx, x, y, r, b.color);
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.clip();
  // Surface detail: bands on giants, craters elsewhere (flat, so the ground stays true).
  const rng = makeRng(Math.round(b.R * 1000 + b.index));
  if (b.type === 'gas') {
    for (let i = -3; i <= 3; i++) {
      ctx.fillStyle = i % 2 ? 'rgba(255,240,210,0.18)' : 'rgba(90,40,20,0.22)';
      ctx.fillRect(x - r, y + (i * r) / 3.6 + rng.range(-0.05, 0.05) * r, r * 2, r * rng.range(0.07, 0.18));
    }
  } else if (r > 8) {
    for (let i = 0; i < 9; i++) {
      const a = rng.range(0, TAU), d = rng.range(0, 0.9) * r, s = rng.range(0.03, 0.13) * r;
      circle(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d, s, 'rgba(10,14,30,0.16)');
    }
  }
  // Night side, facing away from the star.
  const d = hypot(sun.x - x, sun.y - y) || 1, ux = (sun.x - x) / d, uy = (sun.y - y) / d;
  const shade = ctx.createLinearGradient(x + ux * r, y + uy * r, x - ux * r, y - uy * r);
  shade.addColorStop(0.35, 'rgba(5,8,18,0)');
  shade.addColorStop(1, 'rgba(5,8,18,0.72)');
  ctx.fillStyle = shade;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();
  circle(ctx, x, y, r, null, 'rgba(232,224,200,0.75)', 1.2);
}

/** A small outpost. It stands on the surface at `angle`. */
function drawStation(ctx, x, y, angle, scale) {
  const u = Math.max(scale, 0.45);
  ctx.save();
  ctx.translate(x, y); ctx.rotate(angle + Math.PI / 2); ctx.scale(u, u);
  ctx.strokeStyle = COLORS.teal; ctx.fillStyle = '#10253a'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(-18, 0, 8, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(20, 0); ctx.lineTo(20, -18); ctx.moveTo(15, -15); ctx.lineTo(25, -21); ctx.stroke();
  ctx.fillStyle = COLORS.amber; ctx.fillRect(18.5, -21, 3, 3);
  ctx.restore();
}

/** A flag on the surface, with the arc that counts as "at the beacon" marked on the ground. */
export function drawBeacon(ctx, cx, cy, radius, angle, scale, time) {
  const u = clamp(scale, 0.7, 1.6), r = radius * scale;
  ctx.save();
  ctx.strokeStyle = COLORS.amber; ctx.fillStyle = COLORS.amber;
  ctx.globalAlpha = 0.5 + 0.35 * Math.sin(time * 5);
  ctx.lineWidth = 4;
  const half = 45 / radius;
  ctx.beginPath(); ctx.arc(cx, cy, r, angle - half, angle + half); ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.translate(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
  ctx.rotate(angle + Math.PI / 2); ctx.scale(u, u);
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -20); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -20); ctx.lineTo(12, -16); ctx.lineTo(0, -12); ctx.fill();
  ctx.restore();
}

export function drawObject(ctx, o, x, y, s, time, sunAngle, unit) {
  const u = Math.max(unit, o.kind === 'whale' ? 0.5 : 0.9);
  ctx.save();
  ctx.translate(x, y);
  if (o.kind === 'comet') {
    ctx.rotate(sunAngle);
    const tail = ctx.createLinearGradient(0, 0, 90 * u, 0);
    tail.addColorStop(0, 'rgba(160,220,255,0.6)'); tail.addColorStop(1, 'rgba(160,220,255,0)');
    ctx.fillStyle = tail;
    ctx.beginPath(); ctx.moveTo(0, -7 * u); ctx.lineTo(90 * u, -16 * u); ctx.lineTo(90 * u, 16 * u); ctx.lineTo(0, 7 * u); ctx.fill();
    circle(ctx, 0, 0, 7 * u, '#dcefff');
  } else if (o.kind === 'whale') {
    ctx.rotate(Math.atan2(s.vy - 0, s.vx - 0));
    ctx.scale(u, u);
    const sway = Math.sin(time * 1.3) * 8;
    ctx.fillStyle = 'rgba(95,214,196,0.22)'; ctx.strokeStyle = COLORS.teal; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(34, 0); ctx.bezierCurveTo(26, -18, -8, -16, -30, sway * 0.3);
    ctx.lineTo(-48, -12 + sway); ctx.lineTo(-42, sway); ctx.lineTo(-48, 12 + sway); ctx.lineTo(-30, sway * 0.3);
    ctx.bezierCurveTo(-8, 16, 26, 18, 34, 0);
    ctx.fill(); ctx.stroke();
    for (let i = 0; i < 5; i++) circle(ctx, 16 - i * 9, 3 * Math.sin(time * 2 + i), 1.6, COLORS.amber);
  } else {
    ctx.rotate(time * 0.5);
    ctx.scale(u, u);
    ctx.strokeStyle = o.kind === 'cargo' ? COLORS.amber : COLORS.violet; ctx.lineWidth = 1.5; ctx.fillStyle = '#151d33';
    if (o.kind === 'cargo') { ctx.fillRect(-6, -6, 12, 12); ctx.strokeRect(-6, -6, 12, 12); ctx.beginPath(); ctx.moveTo(-6, -6); ctx.lineTo(6, 6); ctx.stroke(); }
    else {
      circle(ctx, 0, 0, 5, '#151d33', ctx.strokeStyle, 1.5);
      ctx.beginPath(); ctx.moveTo(-13, 0); ctx.lineTo(-5, 0); ctx.moveTo(5, 0); ctx.lineTo(13, 0); ctx.stroke();
      ctx.strokeRect(-16, -4, 5, 8); ctx.strokeRect(11, -4, 5, 8);
    }
    if (Math.sin(time * 4) > 0.5) circle(ctx, 0, -8, 1.8, COLORS.red);
  }
  ctx.restore();
}

export function drawWorld(ctx, cam, game, time, w, h) {
  const sys = game.sys, t = game.ship.t, v = sys.stateAt(t).slice(), sc = cam.scale;
  const pos = (i) => ({ x: cam.sx(v[i * 6]), y: cam.sy(v[i * 6 + 1]) });
  const sun = { x: cam.sx(0), y: cam.sy(0) };

  // Orbits and zones.
  for (const b of sys.bodies) {
    const p = pos(b.index);
    if (b.orbitR > 0) {
      const c = b.parent >= 0 ? pos(b.parent) : sun;
      ring(ctx, c.x, c.y, b.orbitR * sc, b.isMoon ? '#26324a' : '#1e2a40', [2, 6], w, h);
    }
    if (b.rad) {
      ring(ctx, p.x, p.y, b.rad.r * sc, 'rgba(183,156,255,0.5)', [10, 6], w, h);
      if (b.rad.r * sc > 40) label(ctx, '☢ radiation belt', p.x, p.y - b.rad.r * sc, COLORS.violet, 11);
    }
    // Gravity contours: more and wider rings mean more mass.
    if (!b.isStar) {
      for (const g of [8, 4, 2, 1]) {
        const r = Math.sqrt(b.mu / g);
        if (r > b.R * 1.15 && r < b.soi * 1.6 && r * sc > 14) ring(ctx, p.x, p.y, r * sc, 'rgba(111,177,255,0.13)', [1, 5], w, h);
      }
    }
    if (b.index === game.ship.dom && !b.isStar) {
      ring(ctx, p.x, p.y, b.soi * sc * 0.85, 'rgba(95,214,196,0.35)', [3, 9], w, h);
      if (b.soi * sc > 80) label(ctx, `${b.name} gravity`, p.x, p.y + b.soi * sc * 0.85, 'rgba(95,214,196,0.75)', 10);
    }
  }
  ring(ctx, sun.x, sun.y, sys.heat.r * sc, 'rgba(255,93,93,0.3)', [4, 8], w, h);
  if (sys.heat.r * sc > 60) label(ctx, 'heat', sun.x, sun.y - sys.heat.r * sc, 'rgba(255,120,110,0.8)', 10);
  if (game.resolveTarget()?.goal === 'jump' || cam.system > 0) {
    ring(ctx, sun.x, sun.y, sys.edge * sc, 'rgba(183,156,255,0.65)', [12, 10], w, h, 1.5);
    label(ctx, 'jump line', sun.x, sun.y + sys.edge * sc, COLORS.violet, 10);
  }

  // Asteroids.
  for (const belt of sys.belts) {
    for (const rock of belt.rocks) {
      const p = sys.rockAt(belt, rock, t), x = cam.sx(p.x), y = cam.sy(p.y), r = rock.size * sc;
      if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
      if (r < 1.3) { ctx.fillStyle = '#77798a'; ctx.fillRect(x - 0.7, y - 0.7, 1.6, 1.6); continue; }
      ctx.beginPath();
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * TAU + rock.shape * 6, k = r * (0.82 + 0.3 * ((Math.sin(i * 9.7 + rock.shape * 40) + 1) / 2));
        ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * k, y + Math.sin(a) * k);
      }
      ctx.closePath();
      ctx.fillStyle = '#3b3d4d'; ctx.fill();
      ctx.strokeStyle = '#8b8d9e'; ctx.lineWidth = 1; ctx.stroke();
    }
  }

  // Bodies.
  for (const b of sys.bodies) {
    const p = pos(b.index), r = b.R * sc;
    const reach = r * 3 + 40;
    if (p.x < -reach || p.y < -reach || p.x > w + reach || p.y > h + reach) continue;
    if (b.isStar) drawStar(ctx, b, p.x, p.y, r, time);
    else drawPlanet(ctx, b, p.x, p.y, r, sun);
    if (b.station && r > 5) {
      const a = b.station.angle;
      drawStation(ctx, p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, a, sc);
    }
  }

  // Names with mass.
  for (const b of sys.bodies) {
    const p = pos(b.index), r = Math.max(b.R * sc, 3);
    if (b.isMoon && sys.bodies[b.parent].R * sc < 14) continue;
    if (p.x < -60 || p.x > w + 60) continue;
    const y = p.y + r + (b.station && r > 5 ? 14 : 12);
    label(ctx, b.name, p.x, y, COLORS.ink, 12);
    if (r > 7 || cam.system > 0.5) label(ctx, `${massPips(b)}${b.station ? ' ⌂' : ''}`, p.x, y + 13, '#8fa3bf', 9);
  }

  // Free objects.
  for (const o of sys.objects) {
    if (o.hidden) continue;
    const s = sys.objectAt(o, t), x = cam.sx(s.x), y = cam.sy(s.y);
    if (x < -120 || y < -120 || x > w + 120 || y > h + 120) continue;
    drawObject(ctx, o, x, y, s, time, Math.atan2(y - sun.y, x - sun.x), sc);
    if (sc > 0.08) label(ctx, o.name, x, y + 24, '#aab6cc', 11);
  }

  // Beacons for missions on this system's bodies.
  for (const m of game.missions) {
    if (m.sysId !== sys.id || m.kind !== 'hop') continue;
    const b = sys.bodies[m.body], p = pos(m.body);
    if (b.R * sc < 6) continue;
    drawBeacon(ctx, p.x, p.y, b.R, m.site, sc, time);
  }
}
