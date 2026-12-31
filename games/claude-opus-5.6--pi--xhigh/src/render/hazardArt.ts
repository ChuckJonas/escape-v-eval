import { clamp, smoothstep, TAU } from '../core/math.ts';
import { beamAngle, flareFront } from '../game/hazards.ts';
import type { Body } from '../sim/body.ts';
import { SLING_HALF_WIDTH, SLING_LENGTH } from '../sim/motion.ts';
import { beltRings, beltSlots, rockInCell } from '../sim/rocks.ts';
import type { RockBelt, Sling, StarSystem } from '../sim/system.ts';
import type { Camera } from './camera.ts';
import { alpha, COLORS } from './palette.ts';
import type { Snapshot } from './snapshot.ts';

/** Rings of heat, storms, beams, belts, and slings: everything in a system that is not a body. */
export function drawSystemBackdrop(
  ctx: CanvasRenderingContext2D, camera: Camera, snapshot: Snapshot, system: StarSystem,
): void {
  drawOrbits(ctx, camera, snapshot, system);
  drawShadows(ctx, camera, snapshot, system);
  if (system.flare) drawFlare(ctx, camera, snapshot, system);
  if (system.beams) drawBeams(ctx, camera, snapshot, system);
  drawHeat(ctx, camera, snapshot, system);
  for (const belt of system.belts) drawBelt(ctx, camera, snapshot, system, belt);
  for (const planet of system.planets) drawRadiation(ctx, camera, snapshot, planet);
  for (const sling of system.slings) drawSling(ctx, camera, snapshot, sling);
}

function drawOrbits(ctx: CanvasRenderingContext2D, camera: Camera, snapshot: Snapshot, system: StarSystem): void {
  ctx.lineWidth = 1;
  for (const body of system.bodies) {
    const orbit = body.orbit;
    if (!orbit || body.star) continue;
    const px = orbit.a * camera.zoom;
    if (px < 14 || px > 9000) continue;
    const parent = body.parent;
    const cx = camera.toScreenX(parent ? snapshot.bodyX(parent) : system.x);
    const cy = camera.toScreenY(parent ? snapshot.bodyY(parent) : system.y);
    const e = orbit.eccentricity;
    ctx.beginPath();
    ctx.ellipse(
      cx - Math.cos(orbit.periapsisAngle) * px * e, cy - Math.sin(orbit.periapsisAngle) * px * e,
      px, px * Math.sqrt(1 - e * e), orbit.periapsisAngle, 0, TAU,
    );
    const strength = 0.17 * (1 - smoothstep(2500, 9000, px)) * smoothstep(14, 40, px);
    ctx.strokeStyle = `rgba(170, 195, 215, ${strength.toFixed(3)})`;
    ctx.stroke();
  }
}

/** Shade behind the planets. In a flare it is shelter. */
function drawShadows(ctx: CanvasRenderingContext2D, camera: Camera, snapshot: Snapshot, system: StarSystem): void {
  const star = system.stars[0]!;
  if (star.kind === 'blackhole') return;
  const sheltering = system.flare !== null || system.beams !== null;
  const starX = snapshot.bodyX(star);
  const starY = snapshot.bodyY(star);
  for (const body of system.bodies) {
    if (body.star || body.radius * camera.zoom < 3) continue;
    const bx = snapshot.bodyX(body);
    const by = snapshot.bodyY(body);
    const length = body.radius * (sheltering ? 9 : 6);
    if (!camera.sees(bx, by, length)) continue;
    const angle = Math.atan2(by - starY, bx - starX);
    const r = body.radius * camera.zoom;
    const far = length * camera.zoom;
    ctx.save();
    ctx.translate(camera.toScreenX(bx), camera.toScreenY(by));
    ctx.rotate(angle);
    const shade = ctx.createLinearGradient(0, 0, far, 0);
    shade.addColorStop(0, sheltering ? 'rgba(30, 60, 92, 0.5)' : 'rgba(3, 5, 10, 0.55)');
    shade.addColorStop(1, 'rgba(3, 5, 10, 0)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, -r, far, 2 * r);
    ctx.restore();
  }
}

function drawHeat(ctx: CanvasRenderingContext2D, camera: Camera, snapshot: Snapshot, system: StarSystem): void {
  for (const star of system.stars) {
    const r = star.star!.heatRadius * camera.zoom;
    if (r < 12 || !camera.sees(snapshot.bodyX(star), snapshot.bodyY(star), star.star!.heatRadius)) continue;
    const x = camera.toScreenX(snapshot.bodyX(star));
    const y = camera.toScreenY(snapshot.bodyY(star));
    const inner = star.radius * camera.zoom;
    const glow = ctx.createRadialGradient(x, y, inner, x, y, r);
    glow.addColorStop(0, alpha(COLORS.heat, 0.24));
    glow.addColorStop(1, alpha(COLORS.heat, 0.03));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = alpha(COLORS.heat, 0.5);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawFlare(ctx: CanvasRenderingContext2D, camera: Camera, snapshot: Snapshot, system: StarSystem): void {
  const front = flareFront(system, snapshot.step);
  if (front <= 0) return;
  const x = camera.toScreenX(system.x);
  const y = camera.toScreenY(system.y);
  const outer = front * camera.zoom;
  const inner = Math.max(0, front - system.flare!.thickness) * camera.zoom;
  const fade = 1 - smoothstep(system.radius * 0.8, system.radius * 1.2, front - system.flare!.thickness);
  const shell = ctx.createRadialGradient(x, y, inner, x, y, outer);
  shell.addColorStop(0, alpha(COLORS.radiation, 0.02 * fade));
  shell.addColorStop(0.85, alpha(COLORS.radiation, 0.16 * fade));
  shell.addColorStop(1, alpha(COLORS.radiation, 0.28 * fade));
  ctx.fillStyle = shell;
  ctx.beginPath();
  ctx.arc(x, y, outer, 0, TAU);
  ctx.arc(x, y, inner, 0, TAU, true);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, outer, 0, TAU);
  ctx.strokeStyle = alpha(COLORS.radiation, 0.8 * fade);
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawBeams(ctx: CanvasRenderingContext2D, camera: Camera, snapshot: Snapshot, system: StarSystem): void {
  const beams = system.beams!;
  const x = camera.toScreenX(system.x);
  const y = camera.toScreenY(system.y);
  const reach = system.radius * 1.1 * camera.zoom;
  const angle = beamAngle(system, snapshot.step);
  const light = ctx.createRadialGradient(x, y, 0, x, y, reach);
  light.addColorStop(0, 'rgba(190, 226, 255, 0.42)');
  light.addColorStop(1, 'rgba(190, 226, 255, 0.04)');
  ctx.fillStyle = light;
  for (const a of [angle, angle + Math.PI]) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.arc(x, y, reach, a - beams.halfWidth, a + beams.halfWidth);
    ctx.closePath();
    ctx.fill();
  }
}

function drawRadiation(ctx: CanvasRenderingContext2D, camera: Camera, snapshot: Snapshot, planet: Body): void {
  const belt = planet.radiation;
  if (!belt || !camera.sees(snapshot.bodyX(planet), snapshot.bodyY(planet), belt.outer)) return;
  const x = camera.toScreenX(snapshot.bodyX(planet));
  const y = camera.toScreenY(snapshot.bodyY(planet));
  const inner = belt.inner * camera.zoom;
  const outer = belt.outer * camera.zoom;
  if (outer < 10) return;
  ctx.beginPath();
  ctx.arc(x, y, outer, 0, TAU);
  ctx.arc(x, y, inner, 0, TAU, true);
  ctx.fillStyle = alpha(COLORS.radiation, 0.09);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = alpha(COLORS.radiation, 0.35);
  const lines = 4;
  for (let i = 0; i <= lines; i++) {
    const wobble = Math.sin(snapshot.time * 0.9 + i * 1.7) * 0.03;
    ctx.beginPath();
    ctx.arc(x, y, inner + (outer - inner) * clamp(i / lines + wobble, 0, 1), 0, TAU);
    ctx.setLineDash([3, 5 + i * 2]);
    ctx.lineDashOffset = snapshot.time * (6 + i * 3);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;
}

function drawBelt(
  ctx: CanvasRenderingContext2D, camera: Camera, snapshot: Snapshot, system: StarSystem, belt: RockBelt,
): void {
  const x = camera.toScreenX(system.x);
  const y = camera.toScreenY(system.y);
  const { zoom } = camera;
  ctx.beginPath();
  ctx.arc(x, y, belt.outer * zoom, 0, TAU);
  ctx.arc(x, y, belt.inner * zoom, 0, TAU, true);
  ctx.fillStyle = 'rgba(190, 170, 140, 0.05)';
  ctx.fill();

  if (zoom < 0.045) {
    // Too far away for single rocks. A few dotted circles stand for them.
    ctx.strokeStyle = 'rgba(200, 182, 150, 0.4)';
    ctx.lineWidth = 1.2;
    const turn = belt.angularSpeed * snapshot.time;
    for (let i = 0; i < 4; i++) {
      const r = (belt.inner + (belt.outer - belt.inner) * ((i + 0.5) / 4)) * zoom;
      ctx.beginPath();
      ctx.setLineDash([1.5, 5 + i]);
      ctx.lineDashOffset = -turn * r + i * 3;
      ctx.arc(x, y, r, 0, TAU);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
    return;
  }

  // Walk over the cells that the screen covers.
  const seen = visibleTurn(camera, system, belt);
  const { shatteredRocks } = snapshot.game.universe;
  const hitRock = snapshot.game.path.contact?.rock?.id;
  for (let ring = 0; ring < beltRings(belt); ring++) {
    const slots = beltSlots(belt, ring);
    let from = 0;
    let count = slots;
    if (seen) {
      const start = (seen.middle - seen.half - belt.angularSpeed * snapshot.time) / TAU;
      from = Math.floor((start - Math.floor(start)) * slots);
      count = Math.min(slots, Math.ceil((seen.half / Math.PI) * slots) + 2);
    }
    for (let n = 0; n < count; n++) {
      const rock = rockInCell(system, belt, ring, (from + n) % slots, snapshot.step);
      if (!rock || shatteredRocks.has(rock.id)) continue;
      if (!camera.sees(rock.x, rock.y, rock.radius)) continue;
      drawRock(
        ctx, camera.toScreenX(rock.x), camera.toScreenY(rock.y), Math.max(1.1, rock.radius * zoom),
        rock.shape, snapshot.time, rock.id === hitRock,
      );
    }
  }
}

/** The part of the belt's circle that can be on the screen, or null for all of it. */
function visibleTurn(camera: Camera, system: StarSystem, belt: RockBelt): { middle: number; half: number } | null {
  const reach = Math.hypot(camera.width, camera.height) / camera.zoom;
  const dx = camera.x - system.x;
  const dy = camera.y - system.y;
  const d = Math.hypot(dx, dy);
  if (reach >= belt.inner || d < reach) return null;
  return { middle: Math.atan2(dy, dx), half: Math.asin(clamp(reach / Math.max(d, belt.inner), 0, 1)) + 0.05 };
}

function drawRock(
  ctx: CanvasRenderingContext2D, x: number, y: number, r: number, shape: number, time: number, inTheWay: boolean,
): void {
  ctx.fillStyle = inTheWay ? COLORS.fatal : '#9c8b74';
  if (r < 2.5) {
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    return;
  }
  const spin = time * (((shape >>> 5) & 15) - 7.5) * 0.05;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = spin + (i / 8) * TAU;
    const d = r * (0.8 + (((shape >>> (i * 3)) & 7) / 7) * 0.28);
    if (i) ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
    else ctx.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(232, 214, 184, 0.6)';
  ctx.lineWidth = Math.max(0.8, r * 0.07);
  ctx.stroke();
}

function drawSling(ctx: CanvasRenderingContext2D, camera: Camera, snapshot: Snapshot, sling: Sling): void {
  const { zoom } = camera;
  const x = camera.toScreenX(sling.x);
  const y = camera.toScreenY(sling.y);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + sling.ux * sling.laneLength * zoom, y + sling.uy * sling.laneLength * zoom);
  ctx.setLineDash([2, 10]);
  ctx.lineDashOffset = -snapshot.time * 40;
  ctx.strokeStyle = 'rgba(190, 172, 255, 0.4)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;
  if (!camera.sees(sling.x, sling.y, SLING_LENGTH)) return;
  const half = (SLING_LENGTH / 2) * zoom;
  const wide = SLING_HALF_WIDTH * zoom;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(sling.uy, sling.ux));
  if (half < 6) {
    ctx.fillStyle = '#b7a6ff';
    ctx.fillRect(-4, -2, 8, 4);
    ctx.restore();
    return;
  }
  ctx.fillStyle = 'rgba(160, 140, 255, 0.08)';
  ctx.fillRect(-half, -wide, 2 * half, 2 * wide);
  const rings = 7;
  for (let i = 0; i < rings; i++) {
    const at = -half + (2 * half * i) / (rings - 1);
    const pulse = 0.5 + 0.5 * Math.sin(snapshot.time * 5 - i * 0.9);
    ctx.beginPath();
    ctx.ellipse(at, 0, Math.max(1.5, wide * 0.16), wide, 0, 0, TAU);
    ctx.strokeStyle = `rgba(190, 172, 255, ${(0.35 + 0.55 * pulse).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.2, wide * 0.045);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(half + 10, 0);
  ctx.lineTo(half + 2, -6);
  ctx.lineTo(half + 2, 6);
  ctx.closePath();
  ctx.fillStyle = 'rgba(190, 172, 255, 0.9)';
  ctx.fill();
  ctx.restore();
}

