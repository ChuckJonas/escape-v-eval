/**
 * Drawing the star system: background stars, bodies with light from the star, orbit lines,
 * gates and debris belts. Read-only: it draws what the game and the camera say.
 */

import { KIND } from '../sim/system.js';
import { UNIVERSE } from '../core/config.js';

const ORBIT_SEGMENTS = 160;
const shapeCache = new WeakMap();

/** Seeded background stars, in screen fractions, so they never shimmer between frames. */
export function makeStars(count) {
  const stars = [];
  let s = 0x9e3779b9;
  const next = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    stars.push({ u: next(), v: next(), r: 0.3 + next() * 0.9, a: 0.25 + next() * 0.65 });
  }
  return stars;
}

export function drawBackground(ctx, stars, w, h) {
  ctx.fillStyle = '#05070c';
  ctx.fillRect(0, 0, w, h);
  for (const s of stars) {
    ctx.globalAlpha = s.a;
    ctx.fillStyle = '#cdd8e8';
    ctx.beginPath();
    ctx.arc(s.u * w, s.v * h, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/**
 * Orbit outline of one body, in its parent's frame (relative positions), cached per system.
 * Orbit shapes never change, so they are computed once.
 */
function orbitShape(system, index) {
  let cache = shapeCache.get(system);
  if (!cache) {
    cache = new Map();
    shapeCache.set(system, cache);
  }
  let pts = cache.get(index);
  if (!pts) {
    const o = system.bodies[index].orbit;
    pts = new Float64Array(2 * (ORBIT_SEGMENTS + 1));
    const cw = Math.cos(o.omega);
    const sw = Math.sin(o.omega);
    for (let k = 0; k <= ORBIT_SEGMENTS; k++) {
      const E = (k / ORBIT_SEGMENTS) * Math.PI * 2;
      const xp = o.a * (Math.cos(E) - o.e);
      const yp = o.dir * o.b * Math.sin(E);
      pts[2 * k] = xp * cw - yp * sw;
      pts[2 * k + 1] = xp * sw + yp * cw;
    }
    cache.set(index, pts);
  }
  return pts;
}

/** Draw the orbit lines of every body, centred on each body's parent. */
export function drawOrbits(ctx, cam, system, state) {
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(120, 146, 180, 0.22)';
  for (let i = 1; i < system.count; i++) {
    const b = system.bodies[i];
    if (!b.orbit) continue;
    const pts = orbitShape(system, i);
    const p = 4 * b.parent;
    const px = state[p];
    const py = state[p + 1];
    // Skip orbits far too small to see.
    if (b.orbit.a * cam.scale < 1.5) continue;
    ctx.beginPath();
    for (let k = 0; k <= ORBIT_SEGMENTS; k++) {
      const sx = cam.toScreenX(px + pts[2 * k]);
      const sy = cam.toScreenY(py + pts[2 * k + 1]);
      if (k === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();
  }
}

/** Debris belts: a faint band with dotted edges. */
export function drawBelts(ctx, cam, system) {
  for (const belt of system.belts) {
    const r0 = belt.r0 * cam.scale;
    const r1 = belt.r1 * cam.scale;
    if (r1 < 1) continue;
    const cx = cam.toScreenX(0);
    const cy = cam.toScreenY(0);
    ctx.fillStyle = 'rgba(170, 130, 96, 0.06)';
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(r1, 0.5), 0, Math.PI * 2);
    ctx.arc(cx, cy, Math.max(r0, 0), 0, Math.PI * 2, true);
    ctx.fill();
    ctx.setLineDash([2, 6]);
    ctx.strokeStyle = 'rgba(190, 150, 110, 0.35)';
    for (const r of [r0, r1]) {
      if (r < 1) continue;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
}

/** Gates: a ring at a fixed radius from the star, bright inside the passable arc. */
export function drawGates(ctx, cam, system, labelFont) {
  const cx = cam.toScreenX(0);
  const cy = cam.toScreenY(0);
  const half = UNIVERSE.GATE_HALF_WIDTH;
  for (const g of system.gates) {
    const r = g.radius * cam.scale;
    if (r < 2) continue;
    const outbound = g.kind === 'out';
    ctx.lineWidth = outbound ? 2 : 1.2;
    ctx.strokeStyle = outbound ? 'rgba(150, 205, 255, 0.85)' : 'rgba(120, 150, 190, 0.5)';
    // Passable arc (the gate opening) drawn solid.
    ctx.beginPath();
    ctx.arc(cx, cy, r, -g.angle - half, -g.angle + half, false);
    ctx.stroke();
    // Ring outside the opening, dashed and dim.
    ctx.setLineDash([3, 7]);
    ctx.strokeStyle = 'rgba(120, 150, 190, 0.25)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, -g.angle + half, -g.angle - half + Math.PI * 2, false);
    ctx.stroke();
    ctx.setLineDash([]);
    if (outbound) {
      const lx = cx + Math.cos(-g.angle) * (r + 8);
      const ly = cy + Math.sin(-g.angle) * (r + 8);
      ctx.font = labelFont;
      ctx.fillStyle = 'rgba(170, 215, 255, 0.9)';
      ctx.fillText(`gate to sector ${g.toIndex}`, lx, ly);
    }
  }
}

/** Draw a body disc: lit from the star's side, with bands on gas giants. */
export function drawBody(ctx, body, sx, sy, rPx, light) {
  if (body.kind === KIND.STAR) {
    const glow = Math.max(rPx * 3.2, 24);
    const g = ctx.createRadialGradient(sx, sy, rPx * 0.6, sx, sy, glow);
    g.addColorStop(0, 'rgba(255, 228, 160, 0.9)');
    g.addColorStop(0.35, 'rgba(255, 180, 90, 0.35)');
    g.addColorStop(1, 'rgba(255, 150, 60, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(sx, sy, glow, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe2a0';
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(rPx, 3), 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  if (body.kind === KIND.BLACKHOLE) {
    const ring = ctx.createRadialGradient(sx, sy, rPx, sx, sy, rPx * 3);
    ring.addColorStop(0, 'rgba(255, 170, 80, 0.9)');
    ring.addColorStop(1, 'rgba(255, 120, 40, 0)');
    ctx.fillStyle = ring;
    ctx.beginPath();
    ctx.arc(sx, sy, rPx * 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(rPx, 2), 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  if (body.kind === KIND.STATION) {
    drawStation(ctx, sx, sy, Math.max(rPx, 3.5), body);
    return;
  }
  if (body.kind === KIND.DERELICT) {
    ctx.strokeStyle = '#8f9aa8';
    ctx.lineWidth = 1;
    const s = 3;
    ctx.beginPath();
    ctx.moveTo(sx - s, sy - s);
    ctx.lineTo(sx + s, sy + s);
    ctx.moveTo(sx + s, sy - s);
    ctx.lineTo(sx - s, sy + s);
    ctx.stroke();
    return;
  }

  const r = Math.max(rPx, 1.5);
  ctx.fillStyle = body.color;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.fill();
  if (r < 4) return;

  // Shading: a soft highlight toward the star, a shadow away from it.
  ctx.save();
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.clip();
  const hx = sx + light[0] * r * 0.45;
  const hy = sy - light[1] * r * 0.45;
  const shade = ctx.createRadialGradient(hx, hy, r * 0.1, sx, sy, r * 1.05);
  shade.addColorStop(0, 'rgba(255, 255, 255, 0.18)');
  shade.addColorStop(0.6, 'rgba(0, 0, 0, 0)');
  shade.addColorStop(1, 'rgba(0, 0, 0, 0.72)');
  ctx.fillStyle = shade;
  ctx.fillRect(sx - r, sy - r, 2 * r, 2 * r);
  if (body.kind === KIND.GASGIANT) {
    ctx.globalAlpha = 0.22;
    for (let i = -4; i <= 4; i++) {
      ctx.fillStyle = i % 2 ? '#ffffff' : '#000000';
      ctx.fillRect(sx - r, sy + (i / 5) * r - r * 0.06, 2 * r, r * 0.12);
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

/** A station is a symbol, not a disc: a square with an arm, kept at a readable size. */
function drawStation(ctx, sx, sy, rPx, body) {
  const r = Math.min(Math.max(rPx, 3.5), 9);
  ctx.strokeStyle = body.color;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(sx - r * 0.7, sy - r * 0.7, r * 1.4, r * 1.4);
  ctx.beginPath();
  ctx.moveTo(sx - r * 1.6, sy);
  ctx.lineTo(sx + r * 1.6, sy);
  ctx.stroke();
}

/** Name label beside a body. */
export function drawLabel(ctx, text, sx, sy, rPx, font, color = 'rgba(200, 214, 232, 0.85)') {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(4, 6, 12, 0.85)';
  ctx.strokeText(text, sx + rPx + 6, sy - rPx - 4);
  ctx.fillText(text, sx + rPx + 6, sy - rPx - 4);
}
