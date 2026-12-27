/**
 * Markers drawn over the world: the fold limit and its gates, spheres of
 * influence, body names with their mass, mission sites, the target marker
 * (or its direction at the edge of the screen) and the ring of flight
 * directions around the ship.
 */

import { TAU, clamp } from '../core/math';
import { GATE_HALF_ANGLE } from '../game/balance';
import type { Target, TargetState } from '../game/targets';
import type { Ephemeris, StarSystem } from '../sim/system';
import { stationArea } from './bodies';
import type { LabelLayer } from './labels';
import { C, fmtDist, fmtMass, fmtSpeed, withAlpha } from './style';
import type { View } from './view';

/** A marked place on a body's surface: a mission site, a wreck. */
export interface SiteMark {
  body: number;
  angle: number;
  label: string;
  kind: 'beacon' | 'crew' | 'wreck' | 'cache';
}

/** Is `site` the place the target marker already names? */
function isTarget(site: SiteMark, target: Target): boolean {
  return target.kind === 'site' && target.body === site.body && Math.abs(target.angle - site.angle) < 1e-6;
}

/** The fold limit of the system and the gates on it. `active` is the targeted route or -1. */
export function drawFoldLimit(
  v: View,
  system: StarSystem,
  routeNames: string[],
  active: number,
  time: number,
  labels: LabelLayer,
): void {
  const ctx = v.ctx;
  const R = system.foldRadius * v.zoom;
  const cx = v.sx(0);
  const cy = v.sy(0);
  // Is any of the ring near the screen?
  const dx = Math.max(0, Math.abs(cx - v.width / 2) - v.width / 2);
  const dy = Math.max(0, Math.abs(cy - v.height / 2) - v.height / 2);
  const nearest = Math.hypot(dx, dy);
  const farthest = Math.hypot(Math.abs(cx - v.width / 2) + v.width / 2, Math.abs(cy - v.height / 2) + v.height / 2);
  if (R < nearest - 20 || R > farthest + 20) return;

  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, TAU);
  ctx.strokeStyle = withAlpha(C.gate, 0.2);
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 8]);
  ctx.stroke();
  ctx.setLineDash([]);

  for (let k = 0; k < system.routes.length; k++) {
    const route = system.routes[k]!;
    const on = k === active;
    // Canvas angles run clockwise on screen, world angles counter-clockwise.
    ctx.beginPath();
    ctx.arc(cx, cy, R, -route.bearing - GATE_HALF_ANGLE, -route.bearing + GATE_HALF_ANGLE);
    ctx.strokeStyle = withAlpha(C.gate, on ? 0.95 : 0.4);
    ctx.lineWidth = on ? 3.5 : 2;
    ctx.stroke();
    if (on) {
      // Chevrons run outward through the middle of the active gate.
      const ux = Math.cos(route.bearing);
      const uy = -Math.sin(route.bearing);
      const gx = cx + ux * R;
      const gy = cy + uy * R;
      ctx.strokeStyle = C.gate;
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 3; i++) {
        const phase = (time * 0.9 + i / 3) % 1;
        const d = -22 + phase * 44;
        ctx.globalAlpha = Math.sin(phase * Math.PI);
        ctx.beginPath();
        ctx.moveTo(gx + ux * d - uy * 7 - ux * 5, gy + uy * d + ux * 7 - uy * 5);
        ctx.lineTo(gx + ux * d, gy + uy * d);
        ctx.lineTo(gx + ux * d + uy * 7 - ux * 5, gy + uy * d - ux * 7 - uy * 5);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    const lx = cx + Math.cos(route.bearing) * (R + 4);
    const ly = cy - Math.sin(route.bearing) * (R + 4);
    // The target marker names the active gate.
    if (!on && lx > -40 && ly > -40 && lx < v.width + 40 && ly < v.height + 40) {
      labels.add({
        text: `${route.back ? '‹ ' : ''}${routeNames[k] ?? '?'}${route.back ? '' : ' ›'}`,
        sub: 'jump gate',
        x: lx,
        y: ly,
        gap: 10,
        side: Math.sin(route.bearing) > 0 ? 'above' : 'below',
        color: C.gate,
        size: 11,
        priority: 3,
        alpha: 0.75,
      });
    }
  }
}

/** Faint rings at the edge of each sphere of influence: where the reference body changes. */
export function drawSpheres(v: View, system: StarSystem, eph: Ephemeris, ref: number, flash: number): void {
  const ctx = v.ctx;
  ctx.lineWidth = 1;
  for (const body of system.bodies) {
    if (body.soiOut <= 0) continue;
    const r = body.soiOut * v.zoom;
    if (r < 14 || r > 6000) continue;
    const x = eph.px[body.index]!;
    const y = eph.py[body.index]!;
    if (!v.visible(x, y, body.soiOut)) continue;
    const current = body.index === ref;
    ctx.beginPath();
    ctx.arc(v.sx(x), v.sy(y), r, 0, TAU);
    ctx.setLineDash([1, 6]);
    ctx.strokeStyle = withAlpha(C.secondary, current ? 0.3 + 0.6 * flash : 0.14);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

/**
 * Names of the bodies in view, each with its mass.  The target marker names
 * its body itself, unless the target is a port or a site on that body: then
 * the body keeps its own label, since messages speak of it by name.
 */
export function drawBodyLabels(
  v: View,
  system: StarSystem,
  eph: Ephemeris,
  targetBody: number,
  targetName: string,
  ref: number,
  labels: LabelLayer,
): void {
  for (const body of system.bodies) {
    const i = body.index;
    const px = v.sx(eph.px[i]!);
    const py = v.sy(eph.py[i]!);
    const r = body.radius * v.zoom;
    if (px < -r - 20 || py < -r - 20 || px > v.width + r + 20 || py > v.height + r + 20) continue;
    // Moons and comets are named once their orbit is big enough on screen to tell them apart.
    if (body.kind === 'moon' && body.orbit && body.orbit.a * v.zoom < 26 && i !== targetBody && i !== ref) continue;
    if (i === targetBody && body.name === targetName) continue;
    // A body that fills the screen needs no label under it.
    if (r > Math.min(v.width, v.height) * 0.6) continue;
    const big = body.kind === 'star' || body.kind === 'planet';
    // The name does not write over the port: where the port is in its way, it stands clear of the roofs.
    const port = stationArea(v, body, px, py);
    labels.add({
      text: body.name,
      sub: `mass ${fmtMass(body.gm)}${body.station ? ' · port' : ''}`,
      x: px,
      y: py,
      // Clear of the target brackets, where the body wears them.
      gap: Math.max(r, 2) + (i === targetBody ? 12 : 6),
      side: 'below',
      color: C.text,
      size: big ? 12 : 11,
      priority: i === ref || i === targetBody ? 5 : big ? 4 : 2,
      alpha: 0.9,
      avoid: port ?? undefined,
      reach: port ? Math.min(port.w, port.h) + 4 : undefined,
    });
  }
}

/** Mission sites and wrecks on the surface of bodies. */
export function drawSites(v: View, eph: Ephemeris, system: StarSystem, sites: SiteMark[], target: Target, time: number, labels: LabelLayer): void {
  const ctx = v.ctx;
  for (const site of sites) {
    const body = system.bodies[site.body];
    if (!body) continue;
    const r = body.radius * v.zoom;
    if (r < 3) continue;
    const ca = Math.cos(site.angle);
    const sa = Math.sin(site.angle);
    const px = v.sx(eph.px[site.body]!) + ca * r;
    const py = v.sy(eph.py[site.body]!) - sa * r;
    if (px < -30 || py < -30 || px > v.width + 30 || py > v.height + 30) continue;
    const color = site.kind === 'wreck' ? C.textDim : C.target;
    const z = clamp(v.zoom, 1.2, 8);
    if (site.kind === 'wreck') {
      // A broken hull lying on its side.
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(Math.PI / 2 - site.angle);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-2.6 * z, -0.2 * z);
      ctx.lineTo(-1.6 * z, -1.3 * z);
      ctx.lineTo(1.2 * z, -1.1 * z);
      ctx.lineTo(2.8 * z, -0.2 * z);
      ctx.moveTo(-0.4 * z, -1.25 * z);
      ctx.lineTo(0.3 * z, -2.3 * z);
      ctx.stroke();
      ctx.restore();
    } else {
      // A mast with a pulsing light.
      const tipX = px + ca * 3.2 * z;
      const tipY = py - sa * 3.2 * z;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();
      const pulse = (time * 0.8) % 1;
      ctx.beginPath();
      ctx.arc(tipX, tipY, 2 + pulse * 9, 0, TAU);
      ctx.strokeStyle = withAlpha(color, 0.8 * (1 - pulse));
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(tipX, tipY, 2, 0, TAU);
      ctx.fillStyle = color;
      ctx.fill();
    }
    if (v.zoom > 0.5 && !isTarget(site, target)) {
      labels.add({
        text: site.label,
        x: px + ca * 4 * z,
        y: py - sa * 4 * z,
        gap: 9,
        side: sa > 0 ? 'above' : 'below',
        color,
        size: 10,
        priority: 3,
      });
    }
  }
}

/** The target: brackets with name, distance and approach speed, or an arrow at the screen edge. */
export function drawTarget(
  v: View,
  state: TargetState,
  name: string,
  labels: LabelLayer,
  compact: boolean,
): void {
  const ctx = v.ctx;
  const px = v.sx(state.x);
  const py = v.sy(state.y);
  const safe = v.safe;
  const closing = state.closing;
  const speedText = `${closing >= 0 ? 'closing' : 'opening'} ${fmtSpeed(Math.abs(closing))}`;
  const sub = `${fmtDist(state.dist)} · ${speedText}`;

  const m = compact ? 20 : 30;
  const r = state.radius * v.zoom;
  const inside = px > safe.x + m && px < safe.x + safe.w - m && py > safe.y + m && py < safe.y + safe.h - m;
  // The target is always named: its label is placed before every other.
  const text = { text: name, sub, color: C.target, size: 12, bold: true, priority: 20 } as const;

  if (inside && r < Math.min(safe.w, safe.h) * 0.45) {
    const box = Math.max(r + 6, 11);
    // Brackets pick out a small target; a large disc needs none.
    if (r < 70) {
      const c = Math.max(4, Math.min(12, box * 0.4));
      ctx.strokeStyle = C.target;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const) {
        ctx.moveTo(px + sx * box, py + sy * (box - c));
        ctx.lineTo(px + sx * box, py + sy * box);
        ctx.lineTo(px + sx * (box - c), py + sy * box);
      }
      ctx.stroke();
    }
    labels.add({ ...text, x: px, y: py, gap: box + 5, side: 'above' });
    return;
  }

  // The point of the free area nearest to the target.
  const ex = clamp(px, safe.x + m, safe.x + safe.w - m);
  const ey = clamp(py, safe.y + m, safe.y + safe.h - m);
  const gap = Math.hypot(px - ex, py - ey);
  const horizontal = Math.abs(px - ex) > Math.abs(py - ey);
  const side = horizontal ? (px > ex ? 'left' : 'right') : py > ey ? 'above' : 'below';
  if (gap <= r) {
    // A large body that is partly in view (the ship stands on it, or is close): just name it.
    labels.add({ ...text, x: ex, y: ey, gap: 4, side: inside ? 'above' : side, required: true });
    return;
  }

  // Off the view: an arrow on the edge of the free area, pointing at the target.
  const cx = safe.x + safe.w / 2;
  const cy = safe.y + safe.h / 2;
  const dx = px - cx;
  const dy = py - cy;
  const k = Math.min((safe.w / 2 - m) / Math.max(1e-6, Math.abs(dx)), (safe.h / 2 - m) / Math.max(1e-6, Math.abs(dy)));
  const ax = cx + dx * k;
  const ay = cy + dy * k;
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(Math.atan2(dy, dx));
  ctx.beginPath();
  ctx.moveTo(12, 0);
  ctx.lineTo(-4, -8);
  ctx.lineTo(0, 0);
  ctx.lineTo(-4, 8);
  ctx.closePath();
  ctx.fillStyle = C.target;
  ctx.fill();
  ctx.restore();
  // The label goes on the inner side of the arrow.
  const flat = Math.abs(dx) * (safe.h / 2 - m) > Math.abs(dy) * (safe.w / 2 - m);
  labels.add({
    ...text,
    x: ax,
    y: ay,
    gap: 14,
    side: flat ? (dx > 0 ? 'left' : 'right') : dy > 0 ? 'above' : 'below',
    required: true,
  });
}

export interface NavRingState {
  /** Ship heading. */
  heading: number;
  /** Direction of travel relative to the reference body, or null at rest. */
  travel: number | null;
  /** The reference is a body (amber) rather than the star system (cyan). */
  local: boolean;
  /** Direction to the target. */
  target: number;
  /** Direction away from the ground, when a landing is near. */
  up: number | null;
  /** The direction to leave this planet in for the target (see game/windows.ts), or null. */
  departure: number | null;
}

/**
 * A ring around the ship that shows directions: where the ship is going
 * (prograde, a dot in a circle), the opposite (retrograde, a cross in a
 * circle), where the target is, which way is up when landing, and which way
 * to leave the planet for a target elsewhere (a double chevron).
 */
export function drawNavRing(ctx: CanvasRenderingContext2D, px: number, py: number, radius: number, s: NavRingState): void {
  ctx.save();
  ctx.translate(px, py);
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.strokeStyle = 'rgba(160, 200, 230, 0.16)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Heading: a tick outside the ring.
  const hx = Math.cos(s.heading);
  const hy = -Math.sin(s.heading);
  ctx.beginPath();
  ctx.moveTo(hx * (radius - 4), hy * (radius - 4));
  ctx.lineTo(hx * (radius + 5), hy * (radius + 5));
  ctx.strokeStyle = C.ship;
  ctx.lineWidth = 2;
  ctx.stroke();

  if (s.up !== null) {
    const ux = Math.cos(s.up);
    const uy = -Math.sin(s.up);
    ctx.beginPath();
    ctx.moveTo(ux * (radius + 2), uy * (radius + 2));
    ctx.lineTo(ux * (radius + 9), uy * (radius + 9));
    ctx.strokeStyle = C.safe;
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  if (s.travel !== null) {
    const color = s.local ? C.secondary : C.primary;
    const mark = (angle: number, retro: boolean): void => {
      const mx = Math.cos(angle) * radius;
      const my = -Math.sin(angle) * radius;
      ctx.beginPath();
      ctx.arc(mx, my, 5, 0, TAU);
      ctx.fillStyle = C.bg;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      if (retro) {
        ctx.moveTo(mx - 3, my - 3);
        ctx.lineTo(mx + 3, my + 3);
        ctx.moveTo(mx + 3, my - 3);
        ctx.lineTo(mx - 3, my + 3);
        ctx.stroke();
      } else {
        ctx.arc(mx, my, 1.4, 0, TAU);
        ctx.fillStyle = color;
        ctx.fill();
      }
    };
    mark(s.travel, false);
    mark(s.travel + Math.PI, true);
  }

  if (s.departure !== null) drawDeparture(ctx, radius + 4, s.departure);

  // Target: a small triangle pointing outward.
  ctx.rotate(-s.target);
  ctx.beginPath();
  ctx.moveTo(radius + 7, 0);
  ctx.lineTo(radius - 1, -4);
  ctx.lineTo(radius - 1, 4);
  ctx.closePath();
  ctx.fillStyle = C.target;
  ctx.fill();
  ctx.restore();
}

/** The departure mark: a double chevron at distance `r` from the origin, pointing outward along `angle`. */
export function drawDeparture(ctx: CanvasRenderingContext2D, r: number, angle: number): void {
  ctx.save();
  ctx.rotate(-angle);
  ctx.beginPath();
  for (const x of [r, r + 5]) {
    ctx.moveTo(x, -4.5);
    ctx.lineTo(x + 4.5, 0);
    ctx.lineTo(x, 4.5);
  }
  ctx.strokeStyle = C.primary;
  ctx.lineWidth = 1.75;
  ctx.stroke();
  ctx.restore();
}
