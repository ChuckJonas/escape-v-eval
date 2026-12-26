/** Danger zones and the currents between the stars. */
import { TAU, clamp } from '../core/math.ts';
import { beamAngle, flareState, FLARE_WARNING, heatRadius } from '../sim/hazards.ts';
import type { Lane } from '../universe/types.ts';
import type { BodyDrawContext } from './body-art.ts';
import { C, alpha } from './palette.ts';

/** What the danger zones need. The flight view and the map both have it. */
export type HazardContext = Pick<BodyDrawContext, 'ctx' | 'camera' | 'eph' | 'system' | 't'>;

export function drawHazards(d: HazardContext, heatShield: number): void {
  const { ctx, camera, eph, system, t } = d;
  const cx = camera.sx(system.x);
  const cy = camera.sy(system.y);

  for (const star of system.stars) {
    if (!star.heat) continue;
    const r = heatRadius(star, heatShield) * camera.scale;
    if (r < 6) continue;
    const x = camera.sx(eph.x[star.index]!);
    const y = camera.sy(eph.y[star.index]!);
    ring(ctx, x, y, r, alpha(C.fatal, 0.5), [6, 6]);
    ctx.fillStyle = alpha(C.fatal, 0.045);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  for (const planet of system.planets) {
    const belt = planet.radiation;
    if (!belt) continue;
    const x = camera.sx(eph.x[planet.index]!);
    const y = camera.sy(eph.y[planet.index]!);
    const inner = belt.inner * camera.scale;
    const outer = belt.outer * camera.scale;
    if (outer < 6) continue;
    ctx.lineWidth = outer - inner;
    ctx.strokeStyle = alpha(C.risky, 0.09);
    ctx.beginPath();
    ctx.arc(x, y, (inner + outer) / 2, 0, TAU);
    ctx.stroke();
    if (outer < 26) continue;
    for (let k = 0; k <= 4; k++) {
      ring(ctx, x, y, inner + ((outer - inner) * k) / 4, alpha(C.risky, k === 0 || k === 4 ? 0.5 : 0.22), k % 2 ? [1, 9] : [3, 7], (t * (k % 2 ? 9 : -9)) % 10);
    }
  }

  if (system.beam) {
    const reach = system.edge * camera.scale;
    for (const side of [0, Math.PI]) {
      const a = beamAngle(system.beam, t) + side;
      const half = system.beam.halfWidth;
      const fade = ctx.createRadialGradient(cx, cy, 0, cx, cy, reach);
      fade.addColorStop(0, 'rgba(190,220,255,0.55)');
      fade.addColorStop(0.3, 'rgba(160,200,255,0.2)');
      fade.addColorStop(1, 'rgba(160,200,255,0.03)');
      ctx.fillStyle = fade;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, reach, a - half, a + half);
      ctx.fill();
      // The leading edge is the one to watch.
      ctx.strokeStyle = alpha(C.fatal, 0.55);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a + half) * reach, cy + Math.sin(a + half) * reach);
      ctx.stroke();
    }
  }

  if (system.flare) {
    const flare = flareState(system.flare, t, system.edge);
    const star = system.stars[0]!;
    if (flare.next < FLARE_WARNING) {
      const f = 1 - flare.next / FLARE_WARNING;
      const r = star.radius * camera.scale * (1.05 + 0.25 * f + 0.05 * Math.sin(t * (6 + 14 * f)));
      ctx.strokeStyle = alpha(C.fatal, 0.4 + 0.5 * f);
      ctx.lineWidth = 2 + 3 * f;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(r, 7), 0, TAU);
      ctx.stroke();
    }
    if (flare.wave > 0 && flare.wave < system.edge) {
      const r = flare.wave * camera.scale;
      const fade = clamp(1.2 - flare.wave / system.edge, 0.15, 1);
      ctx.lineWidth = Math.max(3, 130 * camera.scale);
      ctx.strokeStyle = alpha('#ff9b6a', 0.22 * fade);
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(1, r - ctx.lineWidth / 2), 0, TAU);
      ctx.stroke();
      ring(ctx, cx, cy, r, alpha('#ffd9b8', 0.9 * fade), []);
    }
  }
}

function ring(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, dash: number[], offset = 0): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash(dash);
  ctx.lineDashOffset = offset;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;
}

/** Streaks that flow along the river. `flow` is 1 toward `to`, -1 toward `from`. */
export function drawLane(d: BodyDrawContext, lane: Lane, flow: number, inside: boolean): void {
  const { ctx, camera, view, t } = d;
  const s = camera.scale;
  const x0 = camera.sx(lane.from.x);
  const y0 = camera.sy(lane.from.y);
  const nx = -lane.uy;
  const ny = lane.ux;
  // Visible part of the river, measured along its axis.
  const mx = view.x + view.w / 2 - x0;
  const my = view.y + view.h / 2 - y0;
  const half = Math.hypot(view.w, view.h) / 2;
  const middle = mx * lane.ux + my * lane.uy;
  const side = mx * nx + my * ny;
  const radius = lane.radius * s;
  if (Math.abs(side) > half + radius) return;
  const length = lane.length * s;
  const from = clamp(middle - half, 0, length);
  const to = clamp(middle + half, 0, length);
  if (to - from < 1) return;

  const glow = ctx.createLinearGradient(x0 - nx * radius, y0 - ny * radius, x0 + nx * radius, y0 + ny * radius);
  glow.addColorStop(0, alpha(C.path, 0));
  glow.addColorStop(0.5, alpha(C.path, inside ? 0.16 : 0.12));
  glow.addColorStop(1, alpha(C.path, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.moveTo(x0 + lane.ux * from + nx * radius, y0 + lane.uy * from + ny * radius);
  ctx.lineTo(x0 + lane.ux * to + nx * radius, y0 + lane.uy * to + ny * radius);
  ctx.lineTo(x0 + lane.ux * to - nx * radius, y0 + lane.uy * to - ny * radius);
  ctx.lineTo(x0 + lane.ux * from - nx * radius, y0 + lane.uy * from - ny * radius);
  ctx.fill();

  const rows = clamp(Math.round(radius / 9), 3, 15);
  const gap = 130;
  const drift = t * (inside ? 260 : 70) * flow;
  ctx.lineWidth = 1;
  ctx.strokeStyle = alpha(C.path, inside ? 0.5 : 0.42);
  ctx.beginPath();
  for (let r = 0; r < rows; r++) {
    const off = ((r + 0.5) / rows - 0.5) * 2 * radius * 0.92;
    const phase = ((r * 0.618) % 1) * gap + drift * (0.7 + 0.5 * ((r * 0.37) % 1));
    const dash = (inside ? 58 : 20) * (0.6 + 0.6 * ((r * 0.71) % 1));
    let p = Math.floor((from - phase) / gap) * gap + phase;
    for (; p < to; p += gap) {
      const a = clamp(p, from, to);
      const b = clamp(p + dash, from, to);
      if (b <= a) continue;
      ctx.moveTo(x0 + lane.ux * a + nx * off, y0 + lane.uy * a + ny * off);
      ctx.lineTo(x0 + lane.ux * b + nx * off, y0 + lane.uy * b + ny * off);
    }
  }
  ctx.stroke();

  // The mouth: arcs that open toward the system.
  ctx.strokeStyle = alpha(C.path, 0.6);
  const along = Math.atan2(lane.uy, lane.ux);
  for (const [end, dir] of [[0, 1], [length, -1]] as const) {
    if (end < middle - half - radius || end > middle + half + radius) continue;
    const ex = x0 + lane.ux * end;
    const ey = y0 + lane.uy * end;
    for (let k = 0; k < 3; k++) {
      ctx.globalAlpha = 1 - k * 0.3;
      ctx.beginPath();
      ctx.ellipse(ex + lane.ux * dir * k * radius * 0.22, ey + lane.uy * dir * k * radius * 0.22, radius * 0.22, radius * (1 - k * 0.1), along, 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}
