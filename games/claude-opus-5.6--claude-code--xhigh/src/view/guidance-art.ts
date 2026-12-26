/**
 * The two guidance systems, drawn in the world.
 *
 * Primary (cyan): the path around the star, and how it meets the target.
 * Secondary (cream): the path around the body that leads the flight.
 * Magenta marks the target and everything that advises how to get there.
 */
import { TAU, clamp, damp, lerp, motion, type Motion } from '../core/math.ts';
import * as format from '../core/format.ts';
import type { Game } from '../game/game.ts';
import { currentStep, stepPlace } from '../game/missions.ts';
import { bodyMotion, groundHeight } from '../sim/ephemeris.ts';
import type { Frame } from '../sim/flight.ts';
import { SHIP_FOOT } from '../sim/tuning.ts';
import { groundPoint } from '../guidance/place.ts';
import type { Body } from '../universe/types.ts';
import type { BodyDrawContext } from './body-art.ts';
import type { Camera, Rect } from './camera.ts';
import type { Labels } from './labels.ts';
import { C, FONT, RATING_COLOR, alpha } from './palette.ts';
import { PathView } from './path-view.ts';

/** Seconds ahead at which the path carries a mark. */
const TIME_MARKS = [5, 10, 20, 30, 60, 90, 120, 180, 240, 300, 400];
const RATING_WORD = { safe: 'SAFE', risky: 'RISKY', fatal: 'FATAL' } as const;

/** One reference of the secondary guidance, while it is shown or fades. */
interface LocalView {
  frame: Frame;
  opacity: number;
  view: PathView;
  /** 0: seen from the centre of the body. 1: seen from its turning ground. */
  turning: number;
}

export class GuidanceArt {
  private game: Game;
  private primary = new PathView();
  private locals: LocalView[] = [];
  /** How much the secondary guidance matters now, 0..1. */
  private local = 0;
  private a = motion();
  private b = motion();
  private c = motion();
  private ghostFade = 0;

  constructor(game: Game) {
    this.game = game;
  }

  /** Prepares the paths. Call once per frame before drawing. */
  update(dt: number): void {
    const { game } = this;
    const { nav, flight, view } = game;
    const { frame } = nav;
    const flying = !flight.ship.landed && !flight.destroyed;
    this.primary.build(nav.path, view.ship, view.t, null);

    let current = this.locals.find((l) => l.frame.id === frame.id);
    if (!current && frame.id !== 'space' && flying) {
      current = { frame, opacity: 0, view: new PathView(), turning: 0 };
      this.locals.push(current);
    }
    for (const local of this.locals) {
      const on = local === current && flying && frame.id !== 'space';
      local.opacity = damp(local.opacity, on ? 1 : 0, on ? 5 : 7, dt);
      const grounded = nav.path.end.kind === 'impact' && nav.path.end.body === local.frame.body;
      local.turning = damp(local.turning, grounded ? 1 : 0, 6, dt);
      if (local.opacity > 0.02) this.buildLocal(local);
    }
    this.locals = this.locals.filter((l) => l === current || l.opacity > 0.02);

    this.ghostFade = this.hasGhost() ? damp(this.ghostFade, 1, 5, dt) : 0;
    const { target } = game;
    const family = !!frame.body && !!target?.body && (target.body === frame.body || target.body.parent === frame.body || target.body === frame.body.parent);
    const wanted = frame.id === 'space' ? 0 : family || !frame.body || nav.altitude < frame.body.radius * 0.8 ? 1 : 0.45;
    this.local = damp(this.local, wanted, 4, dt);
  }

  /** True while the path has a meeting with the target worth showing. */
  private hasGhost(): boolean {
    const { target, nav, view } = this.game;
    return !!nav.encounter && !!target && target.kind !== 'gate' && nav.encounter.t - view.t > 2;
  }

  private frameMotion(frame: Frame, t: number, out: Motion): Motion {
    // Bodies answer for any time without touching the shared ephemeris.
    return frame.body ? bodyMotion(this.game.flight.system, frame.body, t, out) : frame.motion(t, out);
  }

  private buildLocal(local: LocalView): void {
    const { view, nav } = this.game;
    const { frame, turning } = local;
    const now = this.frameMotion(frame, view.t, motion());
    const ref = motion();
    const spin = (frame.body?.spin ?? 0) * turning;
    const project = (p: Motion, t: number): void => {
      this.frameMotion(frame, t, ref);
      let x = p.x - ref.x;
      let y = p.y - ref.y;
      let vx = p.vx - ref.vx;
      let vy = p.vy - ref.vy;
      if (spin !== 0) {
        const back = -spin * (t - view.t);
        const cos = Math.cos(back);
        const sin = Math.sin(back);
        vx += spin * y;
        vy -= spin * x;
        [x, y] = [x * cos - y * sin, x * sin + y * cos];
        [vx, vy] = [vx * cos - vy * sin, vx * sin + vy * cos];
      }
      p.x = now.x + x;
      p.y = now.y + y;
      p.vx = vx;
      p.vy = vy;
    };
    const distance = Math.hypot(view.ship.x - now.x, view.ship.y - now.y);
    const zone = frame.body?.zone ?? 260;
    local.view.build(nav.path, view.ship, view.t, project, { around: now, leaveAt: Math.max(zone * 1.1, distance * 1.05) });
  }

  // --- Paths ----------------------------------------------------------------------

  drawPaths(d: BodyDrawContext, bounds: Rect): void {
    const { game } = this;
    if (game.flight.ship.landed || game.flight.destroyed) return;
    const strength = lerp(0.95, game.nav.altitude < 120 ? 0.18 : 0.34, this.local);
    this.drawEncounter(d, strength);
    this.strokePath(d, this.primary, C.path, strength, 1.6, bounds, this.local < 0.8);
    for (const local of this.locals) {
      const s = local.opacity * lerp(0.35, 1, this.local);
      if (s < 0.03) continue;
      this.strokePath(d, local.view, C.local, s, 1.8, bounds, local.frame.id === game.nav.frame.id && this.local > 0.6);
    }
  }

  private strokePath(d: BodyDrawContext, path: PathView, color: string, strength: number, width: number, bounds: Rect, marks: boolean): void {
    if (path.count < 2) return;
    const { ctx, camera } = d;
    const now = path.t[0]!;
    const end = path.lastTime;
    ctx.lineCap = 'round';
    ctx.lineWidth = width;
    // The far future is fainter than the next seconds.
    let from = now;
    for (const [reach, shade] of [[20, 1], [60, 0.8], [130, 0.58], [Infinity, 0.36]] as const) {
      const to = Math.min(end, now + reach);
      if (to <= from) break;
      ctx.strokeStyle = alpha(color, strength * shade);
      ctx.beginPath();
      path.trace(ctx, camera, from, to);
      ctx.stroke();
      from = to;
    }
    ctx.lineCap = 'butt';
    if (marks) this.drawTimeMarks(d, path, color, strength, bounds);
  }

  private drawTimeMarks(d: BodyDrawContext, path: PathView, color: string, strength: number, bounds: Rect): void {
    const { ctx, camera } = d;
    const now = path.t[0]!;
    let px = camera.sx(path.x[0]!);
    let py = camera.sy(path.y[0]!);
    ctx.font = `10px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1.4;
    for (const mark of TIME_MARKS) {
      const t = now + mark;
      if (t > path.lastTime) break;
      const p = path.at(t, this.a);
      const x = camera.sx(p.x);
      const y = camera.sy(p.y);
      const gap = Math.hypot(x - px, y - py);
      if (gap < 58) continue;
      px = x;
      py = y;
      if (!within(bounds, x, y, 0)) continue;
      const v = Math.hypot(p.vx, p.vy) || 1;
      const nx = -p.vy / v;
      const ny = p.vx / v;
      const fade = strength * clamp((gap - 58) / 24, 0, 1);
      ctx.strokeStyle = alpha(color, fade);
      ctx.beginPath();
      ctx.moveTo(x - nx * 4.5, y - ny * 4.5);
      ctx.lineTo(x + nx * 4.5, y + ny * 4.5);
      ctx.stroke();
      ctx.fillStyle = alpha(color, fade * 0.95);
      ctx.fillText(format.duration(mark), x + nx * 17, y + ny * 14);
    }
  }

  /** Where the target will be when the ship is nearest to it. */
  private drawEncounter(d: BodyDrawContext, strength: number): void {
    const { ctx, camera } = d;
    const { game } = this;
    const { target, nav, view } = game;
    const e = nav.encounter;
    if (!e || !target || !this.hasGhost()) return;
    const s = strength * this.ghostFade;
    const gx = camera.sx(e.target.x);
    const gy = camera.sy(e.target.y);
    const r = Math.max(target.radius * camera.scale, 5);

    // The target's own way to the meeting point.
    ctx.strokeStyle = alpha(C.target, 0.4 * s);
    ctx.lineWidth = 1.2;
    ctx.setLineDash([2, 5]);
    ctx.beginPath();
    const steps = 32;
    for (let k = 0; k <= steps; k++) {
      const p = target.motion(lerp(view.t, e.t, k / steps), this.b);
      ctx.lineTo(camera.sx(p.x), camera.sy(p.y));
    }
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = alpha(C.target, 0.85 * s);
    ctx.fillStyle = alpha(C.target, 0.08 * s);
    ctx.beginPath();
    ctx.arc(gx, gy, r, 0, TAU);
    ctx.fill();
    ctx.stroke();
    if (e.hit) return;
    // The gap at the closest moment.
    const sx = camera.sx(e.ship.x);
    const sy = camera.sy(e.ship.y);
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    const gap = Math.hypot(gx - sx, gy - sy) || 1;
    ctx.lineTo(gx - ((gx - sx) / gap) * Math.min(r, gap), gy - ((gy - sy) / gap) * Math.min(r, gap));
    ctx.stroke();
    ctx.setLineDash([]);
    dot(ctx, sx, sy, 2.4, alpha(C.target, s));
  }

  // --- Labels and marks on the paths ----------------------------------------------------

  drawMarks(d: BodyDrawContext, labels: Labels, bounds: Rect): void {
    const { game } = this;
    if (game.flight.destroyed) return;
    this.markOtherMissions(d, bounds);
    if (game.flight.ship.landed) return;
    this.markEncounter(d, labels, bounds);
    this.markFlybys(d, labels, bounds);
    this.markApsides(d, labels, bounds);
    this.markBrake(d, labels, bounds);
    this.markImpact(d, labels, bounds);
  }

  private markEncounter(d: BodyDrawContext, labels: Labels, bounds: Rect): void {
    const { game } = this;
    const { target, nav, view } = game;
    const e = nav.encounter;
    if (!e || !target || target.kind === 'gate' || e.t - view.t <= 3 || e.hit) return;
    // Close to the target the secondary guidance takes over.
    if (nav.frame.id === target.id && nav.targetDistance < target.radius * 2) return;
    const x = d.camera.sx(e.target.x);
    const y = d.camera.sy(e.target.y);
    if (!within(bounds, x, y, 20)) return;
    const miss = Math.max(0, e.distance - target.radius);
    labels.add({
      id: 'encounter', x, y, gap: Math.max(target.radius * d.camera.scale, 5) + 10, priority: 60,
      lines: [
        { text: `in ${format.duration(e.t - view.t)}`, color: C.target },
        { text: `${format.distance(miss)} off`, color: alpha(C.target, 0.75) },
      ],
    });
  }

  private markFlybys(d: BodyDrawContext, labels: Labels, bounds: Rect): void {
    for (const flyby of this.game.nav.flybys) {
      if (Math.abs(flyby.gain) < 6 || flyby.t < this.game.view.t || flyby.body === this.game.target?.body) continue;
      const x = d.camera.sx(flyby.x);
      const y = d.camera.sy(flyby.y);
      if (!within(bounds, x, y, 10)) continue;
      diamond(d.ctx, x, y, 4, C.path);
      labels.add({
        id: `flyby:${flyby.body.id}`, x, y, gap: 10, priority: 45,
        lines: [
          { text: flyby.gain > 0 ? 'SLINGSHOT' : 'BRAKING PASS', color: C.path, size: 10 },
          { text: format.signedSpeed(flyby.gain), color: C.path, bold: true },
        ],
      });
    }
  }

  private markApsides(d: BodyDrawContext, labels: Labels, bounds: Rect): void {
    const { nav } = this.game;
    const local = this.locals.find((l) => l.frame.id === nav.frame.id);
    if (!local?.frame.body || local.opacity < 0.4) return;
    const { body } = local.frame;
    let shown = 0;
    for (const apsis of local.view.apsides) {
      if (shown++ > 1) break;
      const p = local.view.at(apsis.t, this.a);
      const x = d.camera.sx(p.x);
      const y = d.camera.sy(p.y);
      if (!within(bounds, x, y, 4)) continue;
      dot(d.ctx, x, y, 2.6, alpha(C.local, local.opacity));
      labels.add({
        id: apsis.low ? 'low' : 'high', x, y, gap: 9, priority: 40,
        lines: [{ text: `${apsis.low ? 'LOW' : 'HIGH'} ${format.distance(apsis.distance - body.radius)}`, color: C.local, size: 10 }],
      });
    }
  }

  /** Path that the braking and impact marks sit on: the one that belongs to the body. */
  private pathOf(body: Body | null): PathView {
    const local = this.locals.find((l) => l.frame.id === this.game.nav.frame.id);
    return local && (local.frame.body === body || body === null) ? local.view : this.primary;
  }

  private markBrake(d: BodyDrawContext, labels: Labels, bounds: Rect): void {
    const { nav, view, target } = this.game;
    const { brake, impact } = nav;
    if (!brake || (nav.phase !== 'approach' && nav.phase !== 'coast' && nav.phase !== 'brake')) return;
    if (impact && target?.body && impact.body !== target.body && impact.body !== nav.frame.body) return;
    const left = brake.t - view.t;
    if (left < -0.2 || (impact && impact.rating === 'safe')) return;
    const path = this.pathOf(impact?.body ?? nav.frame.body);
    if (brake.t > path.lastTime) return;
    const p = path.at(brake.t, this.a);
    const x = d.camera.sx(p.x);
    const y = d.camera.sy(p.y);
    if (!within(bounds, x, y, 6)) return;
    const v = Math.hypot(p.vx, p.vy) || 1;
    const { ctx } = d;
    ctx.strokeStyle = C.target;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x - (p.vy / v) * 9, y + (p.vx / v) * 9);
    ctx.lineTo(x + (p.vy / v) * 9, y - (p.vx / v) * 9);
    ctx.stroke();
    labels.add({
      id: 'brake', x, y, gap: 15, priority: 80,
      lines: [{ text: left > 0.5 ? `BRAKE in ${format.duration(left)}` : 'BRAKE', color: C.target, bold: true }],
    });
  }

  private markImpact(d: BodyDrawContext, labels: Labels, bounds: Rect): void {
    const { nav, view, system } = this.game;
    const { impact } = nav;
    if (!impact || impact.t <= view.t) return;
    const { ctx, camera } = d;
    const color = RATING_COLOR[impact.rating];
    const left = impact.t - view.t;
    // Far ahead it is information, not yet a concern.
    const soon = left < 20;
    const ink = soon ? color : alpha(color, 0.7);
    const lines = [
      { text: `${impact.rating === 'safe' ? 'TOUCHDOWN' : 'IMPACT'} ${format.duration(left)}`, color: ink, bold: soon },
      { text: `${format.speed(impact.speed)} · ${RATING_WORD[impact.rating]}`, color: ink },
    ];
    const here = system.bodies.includes(impact.body);
    const local = nav.frame.body === impact.body;

    if (here) {
      // On the ground of the body as it stands now.
      const p = groundPoint(system, impact.body, impact.longitude, view.t, this.b);
      const m = bodyMotion(system, impact.body, view.t, this.c);
      const up = Math.atan2(p.y - m.y, p.x - m.x);
      const lift = groundHeight(impact.body, up, view.t);
      const x = camera.sx(p.x + Math.cos(up) * lift);
      const y = camera.sy(p.y + Math.sin(up) * lift);
      drawImpact(ctx, x, y, up, color, left);
      // The path follows the middle of the ship. This is the last bit, down to its feet.
      const feet = camera.scale * SHIP_FOOT;
      if (local && feet > 6) {
        ctx.strokeStyle = alpha(C.local, 0.5);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(up) * feet, y + Math.sin(up) * feet);
        ctx.stroke();
      }
      if (local && within(bounds, x, y, 10)) labels.add({ id: 'impact', x, y, gap: 20, priority: 90, lines, force: true });
    }
    if (local) return;
    // On the primary path: the body where it will be at that time.
    const { end } = nav.path;
    if (end.kind !== 'impact' || impact.t > this.primary.lastTime + 0.01) return;
    const at = bodyMotion(end.system, end.body, end.t, this.c);
    const p = this.primary.at(end.t, this.b);
    const x = camera.sx(p.x);
    const y = camera.sy(p.y);
    ctx.strokeStyle = alpha(color, 0.6);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(camera.sx(at.x), camera.sy(at.y), Math.max(4, end.body.radius * camera.scale), 0, TAU);
    ctx.stroke();
    cross(ctx, x, y, 4.5, color);
    if (within(bounds, x, y, 10)) {
      labels.add({ id: 'impact', x, y, gap: Math.max(14, end.body.radius * camera.scale + 8), priority: 70, lines: [{ text: end.body.name.toUpperCase(), color: ink, size: 10 }, ...lines] });
    }
  }

  private markOtherMissions(d: BodyDrawContext, bounds: Rect): void {
    const { game } = this;
    for (const mission of game.run.missions) {
      if (mission === game.activeMission) continue;
      const place = stepPlace(game.universe, currentStep(mission));
      if (place.system !== game.system || place.id === game.target?.id) continue;
      const p = place.motion(game.view.t, this.a);
      const x = d.camera.sx(p.x);
      const y = d.camera.sy(p.y);
      if (!within(bounds, x, y, 0)) continue;
      diamond(d.ctx, x, y - place.radius * d.camera.scale - 9, 4, alpha(C.target, 0.7));
    }
  }
}

// --- Small marks --------------------------------------------------------------------

const within = (r: Rect, x: number, y: number, margin: number): boolean =>
  x > r.x + margin && y > r.y + margin && x < r.x + r.w - margin && y < r.y + r.h - margin;

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.fill();
}

function cross(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - r, y - r);
  ctx.lineTo(x + r, y + r);
  ctx.moveTo(x + r, y - r);
  ctx.lineTo(x - r, y + r);
  ctx.stroke();
}

/** A target on the ground with a ring that closes as the contact comes near. */
function drawImpact(ctx: CanvasRenderingContext2D, x: number, y: number, up: number, color: string, left: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(up + Math.PI / 2);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-12, 0);
  ctx.lineTo(12, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-4.5, -8);
  ctx.lineTo(4.5, -8);
  ctx.fill();
  const reach = clamp(left / 8, 0, 1);
  if (reach < 1) {
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, 13 + reach * 26, Math.PI, 0);
    ctx.stroke();
  }
  ctx.restore();
}

/** Corner brackets around the target. Returns their half size. */
export function drawBracket(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, pulse: number): number {
  const r = Math.max(radius + 7, 11) + pulse * 26;
  const l = clamp(r * 0.4, 5, 16);
  ctx.strokeStyle = alpha(C.target, 1 - pulse * 0.4);
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    ctx.moveTo(x + sx * r, y + sy * (r - l));
    ctx.lineTo(x + sx * r, y + sy * r);
    ctx.lineTo(x + sx * (r - l), y + sy * r);
  }
  ctx.stroke();
  return r;
}

/** Pointer at the edge of the view. Returns where it was drawn. */
export function drawEdgeArrow(ctx: CanvasRenderingContext2D, camera: Camera, bounds: Rect, panels: readonly Rect[], wx: number, wy: number): { x: number; y: number; angle: number } {
  const cx = bounds.x + bounds.w / 2;
  const cy = bounds.y + bounds.h / 2;
  const dx = camera.sx(wx) - cx;
  const dy = camera.sy(wy) - cy;
  const f = Math.min((bounds.w / 2 - 14) / Math.max(1e-6, Math.abs(dx)), (bounds.h / 2 - 14) / Math.max(1e-6, Math.abs(dy)));
  let x = cx + dx * f;
  let y = cy + dy * f;
  // Slide inward until no panel covers the arrow.
  for (let k = 1; k < 20 && panels.some((r) => x > r.x - 16 && x < r.x + r.w + 16 && y > r.y - 16 && y < r.y + r.h + 16); k++) {
    x = cx + dx * f * (1 - k * 0.05);
    y = cy + dy * f * (1 - k * 0.05);
  }
  const angle = Math.atan2(dy, dx);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = C.target;
  ctx.beginPath();
  ctx.moveTo(11, 0);
  ctx.lineTo(-6, -8);
  ctx.lineTo(-2, 0);
  ctx.lineTo(-6, 8);
  ctx.fill();
  ctx.restore();
  return { x, y, angle };
}
