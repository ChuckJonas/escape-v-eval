// The parts of a system that are not bodies: orbit lines, the reach of each
// body's gravity, hazard zones, rubble, the jump ring and solar flares.

import { TAU, clamp } from '../core/math.js';
import { Rng } from '../core/rng.js';
import { JUMP_WINDOW } from '../game/game.js';
import { C, label, circle, alpha } from './theme.js';
import { labels, PRIORITY } from './labels.js';

const rubble = new WeakMap();

/** A ring is worth drawing only if part of its line crosses the screen. */
function ringVisible(camera, px, py, r) {
  const dx = Math.max(-px, 0, px - camera.w);
  const dy = Math.max(-py, 0, py - camera.h);
  const nearest = Math.hypot(dx, dy);
  const farthest = Math.hypot(Math.max(Math.abs(px), Math.abs(px - camera.w)), Math.max(Math.abs(py), Math.abs(py - camera.h)));
  return r >= nearest && r <= farthest && r > 6 && r < 2e5;
}

function ring(ctx, camera, x, y, radius, style, width = 1, dash = null) {
  const px = camera.sx(x);
  const py = camera.sy(y);
  const r = radius * camera.zoom;
  if (!ringVisible(camera, px, py, r)) return;
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  if (dash) ctx.setLineDash(dash);
  circle(ctx, px, py, r);
  ctx.stroke();
  if (dash) ctx.setLineDash([]);
}

function band(ctx, camera, x, y, r1, r2, style) {
  const px = camera.sx(x);
  const py = camera.sy(y);
  const inner = r1 * camera.zoom;
  const outer = r2 * camera.zoom;
  if (outer < 2 || !camera.sees(x, y, r2)) return;
  ctx.fillStyle = style;
  ctx.beginPath();
  ctx.arc(px, py, outer, 0, TAU);
  ctx.arc(px, py, inner, 0, TAU, true);
  ctx.fill();
}

export function drawStructures(ctx, camera, game, eph) {
  const system = game.system;
  const z = camera.zoom;
  for (const body of system.bodies) {
    if (body.removed) continue;
    const x = eph.x[body.index];
    const y = eph.y[body.index];
    drawRail(ctx, camera, body, eph);
    if (body.mu && body.kind !== 'comet' && body.kind !== 'asteroid') drawGravity(ctx, camera, body, x, y);
    if (body.soi && body.kind !== 'star' && body.soi * z > 24) ring(ctx, camera, x, y, body.soi, 'rgba(199, 166, 255, 0.16)', 1, [2, 7]);
    if (body.heat && body.kind === 'star') {
      band(ctx, camera, x, y, body.radius, body.heat.radius, 'rgba(255, 130, 60, 0.07)');
      ring(ctx, camera, x, y, body.heat.radius, 'rgba(255, 140, 70, 0.4)', 1, [6, 6]);
    }
    if (body.tidal) ring(ctx, camera, x, y, body.tidal.radius, alpha(C.red, 0.55), 1.2, [3, 5]);
    if (body.radBelt) {
      band(ctx, camera, x, y, body.radBelt.r1, body.radBelt.r2, 'rgba(176, 110, 255, 0.13)');
      ring(ctx, camera, x, y, body.radBelt.r2, 'rgba(190, 140, 255, 0.35)', 1, [1, 5]);
    }
    if (body.rings) drawRubble(ctx, camera, body.rings, body.mu, x, y, eph.t, 5);
  }
  for (const belt of system.belts) drawRubble(ctx, camera, belt, belt.mu, 0, 0, eph.t, 8);
  drawJumpRing(ctx, camera, game);
  drawFlare(ctx, camera, game, eph);
}

function drawRail(ctx, camera, body, eph) {
  const rail = body.rail;
  if (!rail || body.parentIndex < 0 || body.kind === 'derelict' || body.kind === 'leviathan') return;
  const px = eph.x[body.parentIndex];
  const py = eph.y[body.parentIndex];
  if (rail.e) {
    const z = camera.zoom;
    const cx = camera.sx(px - rail.a * rail.e * Math.cos(rail.peri));
    const cy = camera.sy(py - rail.a * rail.e * Math.sin(rail.peri));
    const b = rail.a * Math.sqrt(1 - rail.e * rail.e);
    if (rail.a * z > 2e5) return;
    ctx.strokeStyle = 'rgba(150, 215, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rail.a * z, b * z, -rail.peri, 0, TAU);
    ctx.stroke();
    return;
  }
  ring(ctx, camera, px, py, rail.r, 'rgba(150, 175, 220, 0.14)');
}

/** Contours where the pull is 3 and 9 m/s²: heavy bodies reach further. */
function drawGravity(ctx, camera, body, x, y) {
  for (const [pull, strength] of [[9, 0.2], [3, 0.12]]) {
    const r = Math.sqrt(body.mu / pull);
    if (r < body.radius * 1.2 || (body.kind !== 'star' && r > body.soi)) continue;
    const colour = body.kind === 'star' ? `rgba(255, 200, 130, ${strength})` : `rgba(215, 227, 244, ${strength})`;
    ring(ctx, camera, x, y, r, colour, 1, [1, 4]);
  }
}

/** Rocks of a belt or ring, each on its own circular orbit. */
function drawRubble(ctx, camera, zone, mu, x, y, t, size) {
  const z = camera.zoom;
  if (!camera.sees(x, y, zone.r2) || zone.r2 * z < 8) return;
  let rocks = rubble.get(zone);
  if (!rocks) {
    const rng = new Rng(zone.seed ?? Math.round(zone.r1));
    const area = Math.PI * (zone.r2 * zone.r2 - zone.r1 * zone.r1);
    const count = Math.min(1400, Math.round(area / 9000) + 120);
    rocks = [];
    for (let i = 0; i < count; i++) {
      const r = rng.range(zone.r1, zone.r2);
      rocks.push({ r, a: rng.range(0, TAU), n: Math.sqrt(mu / (r * r * r)), s: rng.range(0.4, 1) });
    }
    rubble.set(zone, rocks);
  }
  ctx.fillStyle = 'rgba(176, 162, 140, 0.75)';
  for (const rock of rocks) {
    const a = rock.a + rock.n * t;
    const px = camera.sx(x + Math.cos(a) * rock.r);
    const py = camera.sy(y + Math.sin(a) * rock.r);
    if (px < -6 || py < -6 || px > camera.w + 6 || py > camera.h + 6) continue;
    const d = Math.max(1, rock.s * Math.min(size * z, 9));
    ctx.fillRect(px - d / 2, py - d / 2, d, d);
  }
}

/** The ring beyond which the drive works, with the half-price arc marked. */
function drawJumpRing(ctx, camera, game) {
  const radius = game.system.jumpRadius;
  const z = camera.zoom;
  const target = game.resolveTarget();
  const going = target?.kind === 'system' && !target.unreachable;
  ring(ctx, camera, 0, 0, radius, going ? alpha(C.amber, 0.45) : 'rgba(150, 175, 220, 0.2)', 1, [10, 8]);
  if (!going) return;
  const bearing = game.galaxy.bearing(game.systemId, target.to);
  const px = camera.sx(0);
  const py = camera.sy(0);
  const r = radius * z;
  if (r < 2e5 && ringVisible(camera, px, py, r)) {
    ctx.strokeStyle = alpha(C.amber, 0.9);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(px, py, r, -bearing - JUMP_WINDOW, -bearing + JUMP_WINDOW);
    ctx.stroke();
  }
  const x = camera.sx(Math.cos(bearing) * radius);
  const y = camera.sy(Math.sin(bearing) * radius);
  if (x > 0 && x < camera.w && y > 40 && y < camera.h - 40) {
    // The target's marks sit on this very point, so the words stand off from it.
    const out = Math.sin(bearing) > 0 ? -1 : 1;
    const lx = clamp(x, 80, camera.w - 80);
    const spots = [28, -28, 46, -46].map((d) => ({ x: lx, y: y + d * out, align: 'center' }));
    labels.add(PRIORITY.meeting, [{ text: 'GOLD ARC · half fuel', color: C.amber, size: 11 }], spots, false, 'gold');
  }
}

/** The wave front of a flare, and the shadows that hide from it. */
function drawFlare(ctx, camera, game, eph) {
  const flare = game.encounters.flare;
  if (!flare) return;
  const z = camera.zoom;
  if (flare.eta !== undefined) {
    for (const b of game.system.bodies) {
      if (!['planet', 'moon', 'asteroid'].includes(b.kind)) continue;
      const x = eph.x[b.index];
      const y = eph.y[b.index];
      const d = Math.hypot(x, y) || 1;
      const ux = x / d;
      const uy = y / d;
      const w = b.radius * 1.1;
      const length = 2500;
      ctx.fillStyle = 'rgba(127, 224, 160, 0.12)';
      ctx.beginPath();
      ctx.moveTo(camera.sx(x - uy * w), camera.sy(y + ux * w));
      ctx.lineTo(camera.sx(x - uy * w + ux * length), camera.sy(y + ux * w + uy * length));
      ctx.lineTo(camera.sx(x + uy * w + ux * length), camera.sy(y - ux * w + uy * length));
      ctx.lineTo(camera.sx(x + uy * w), camera.sy(y - ux * w));
      ctx.fill();
      if (z * b.radius > 3) label(ctx, 'SHADOW', camera.sx(x + ux * (b.radius + 120)), camera.sy(y + uy * (b.radius + 120)), C.green, 'center', 10);
    }
  }
  if (flare.radius !== undefined) {
    ring(ctx, camera, 0, 0, flare.radius, 'rgba(255, 150, 70, 0.75)', 5);
    ring(ctx, camera, 0, 0, Math.max(flare.radius - 160, 1), 'rgba(255, 190, 110, 0.3)', 12);
  }
}
