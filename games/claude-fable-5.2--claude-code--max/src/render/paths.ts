/**
 * Guidance drawn in the world: the predicted paths and their markers.
 *
 * Primary guidance (cyan) is the path relative to the centre of the star
 * system, with time marks and the meeting with the target.
 *
 * Secondary guidance (amber) is the same path seen from the body whose
 * gravity rules the ship: an orbit is a closed ellipse, a descent ends on the
 * ground.  Every stretch of the path inside a sphere of influence is drawn
 * this way.  For the body the ship is at now, it is drawn around the body
 * itself.  For a body the path meets later, it is drawn around a "ghost" of
 * that body at the place where the meeting will happen.  When the ship then
 * enters that sphere, the ghost glides onto the real body: nothing jumps.
 *
 * Landing lock: when the path comes down on a body soon, that body becomes
 * the reference before the ship is inside its sphere.  The whole approach,
 * from the ship to the ground, is then drawn as seen from that body, around
 * the body itself: the pilot sees where on the real surface the path ends.
 */

import { DEG, TAU, clamp, lerp, moveToward, smooth01 } from '../core/math';
import type { Guidance } from '../game/guidance';
import { gateAt, type Target } from '../game/targets';
import { Trajectory, hermite, type PathPoint } from '../sim/predictor';
import { Ephemeris, type StarSystem } from '../sim/system';
import type { World } from '../sim/world';
import { besidePath, type LabelLayer } from './labels';
import { shipScreenRadius } from './shipart';
import { C, classColor, fmtDist, fmtSpeed, fmtTime, withAlpha } from './style';
import type { View } from './view';

const MARK_STEPS = [2, 5, 10, 20, 30, 60, 120, 300, 600];
/** A time mark is gone this many seconds before the ship reaches it, after fading for MARK_FADE_TIME. */
const MARK_FADE_END = 0.5;
const MARK_FADE_TIME = 1;
/** Time marks this close to the meeting with the target (pixels) show no time: the meeting has its own. */
const MEETING_CLEAR = 26;

export class PathArt {
  private system: StarSystem | null = null;
  private ghost!: Ephemeris;
  /** Per body: 0 = drawn as a ghost at the encounter, 1 = drawn at the body itself. */
  private blend = new Float32Array(0);
  /** Per body: where its frame is drawn this frame. */
  private ax = new Float64Array(0);
  private ay = new Float64Array(0);
  private stamp = new Int32Array(0);
  private frame = 0;
  private snap = true;
  /** Anchor of each trajectory segment. */
  private segX: number[] = [];
  private segY: number[] = [];
  private home = -1;
  /** First sample of the bright part of the primary path. */
  private split = 0;
  private markStep = 30;
  private readonly pt: PathPoint = { x: 0, y: 0, vx: 0, vy: 0, t: 0 };
  /** Landing lock: the body the approach is drawn around (kept while it glides back after a release). */
  private lockBody = -1;
  /** Index of the stretch inside the locked body's sphere, when the approach to it is drawn; else -1. */
  private lockSeg = -1;
  /** The approach as drawn: samples 0 .. apN-1 of the path, in world coordinates. */
  private apN = 0;
  private apX = new Float64Array(256);
  private apY = new Float64Array(256);
  private apVX = new Float64Array(256);
  private apVY = new Float64Array(256);
  /**
   * Where the meeting of the path with the target was last drawn (world
   * coordinates): the target's ghost and the ship at the closest pass.  The
   * camera uses it to keep the meeting in view.
   */
  readonly meeting = { valid: false, x: 0, y: 0, r: 0, shipX: 0, shipY: 0 };

  private bind(system: StarSystem): void {
    if (this.system === system) return;
    this.system = system;
    this.ghost = new Ephemeris(system);
    const n = system.bodies.length;
    this.blend = new Float32Array(n);
    this.ax = new Float64Array(n);
    this.ay = new Float64Array(n);
    this.stamp = new Int32Array(n);
    this.snap = true;
    this.lockBody = -1;
  }

  /**
   * Where the frame of body `b` is drawn right now.  Valid after `draw`:
   * bodies on the predicted path have their encounter anchor, all others
   * their true position.
   */
  anchorOf(world: World, b: number): { x: number; y: number } {
    if (this.stamp[b] === this.frame) return { x: this.ax[b]!, y: this.ay[b]! };
    return { x: world.eph.px[b]!, y: world.eph.py[b]! };
  }

  draw(
    v: View,
    world: World,
    g: Guidance,
    target: Target,
    targetName: string,
    routeNames: string[],
    labels: LabelLayer,
    dt: number,
    compact: boolean,
  ): void {
    this.bind(world.system);
    const traj = g.traj;
    this.updateBlend(world, dt);
    this.meeting.valid = false;
    if (!g.hasPath || traj.n < 2) return;
    this.anchors(world, traj);
    this.buildApproach(world, traj);

    const ctx = v.ctx;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    this.drawGhosts(v, world, traj, target, g, labels);
    this.drawPrimary(v, world, traj);
    this.drawSecondary(v, traj);
    this.drawApproach(v, world, g, target, targetName, labels);
    this.drawTimeMarks(v, world, traj, target, labels, compact);
    // Where the target's own label states the closest pass, the low point
    // of the path there needs no second label.
    const stated = target.kind === 'body' && this.passStated(world, g, target) ? target.body : -1;
    this.drawApsides(v, world, traj, stated, stated >= 0 ? g.approach!.t : 0, labels);
    this.drawExit(v, world, g, target, routeNames, labels);
    this.drawBrake(v, world, g, labels);
    this.drawEnd(v, world, g, target, labels);
    ctx.restore();
  }

  private updateBlend(world: World, dt: number): void {
    const bodies = world.system.bodies;
    const ref = world.tele.ref;
    const home = ref >= 0 && bodies[ref]!.kind === 'moon' ? bodies[ref]!.parent : ref;
    this.home = home;
    this.frame++;
    for (let b = 0; b < bodies.length; b++) {
      const want = b === ref || b === home ? 1 : 0;
      this.blend[b] = this.snap ? want : moveToward(this.blend[b]!, want, dt * 2.2);
    }
    this.snap = false;
    if (world.navLock >= 0) this.lockBody = world.navLock;
    else if (this.lockBody >= 0 && this.blend[this.lockBody]! <= 0.002) this.lockBody = -1;
  }

  /**
   * Landing lock: work out the approach to the locked body as it is drawn.
   * Each sample before the body's sphere moves from where its own frame
   * draws it to where the locked body's frame draws it, as the lock blends in.
   */
  private buildApproach(world: World, traj: Trajectory): void {
    this.lockSeg = -1;
    const L = this.lockBody;
    if (L < 0) return;
    const k = traj.segments.findIndex((seg) => seg.ref === L);
    if (k <= 0) return; // Already inside the sphere, or the path does not reach it.
    const w = smooth01(this.blend[L]!);
    if (w <= 0) return;
    const n = traj.segments[k]!.i0 + 1;
    if (n > this.apX.length) {
      const size = Math.max(n, this.apX.length * 2);
      this.apX = new Float64Array(size);
      this.apY = new Float64Array(size);
      this.apVX = new Float64Array(size);
      this.apVY = new Float64Array(size);
    }
    const gh = this.ghost;
    const eph = world.eph;
    for (let j = 0; j < k; j++) {
      const seg = traj.segments[j]!;
      for (let i = seg.i0; i <= seg.i1 && i < n; i++) {
        gh.setTime(traj.t[i]!);
        gh.ensure(L);
        let x = traj.x[i]!;
        let y = traj.y[i]!;
        let vx = traj.vx[i]!;
        let vy = traj.vy[i]!;
        const lx = eph.px[L]! + x - gh.px[L]!;
        const ly = eph.py[L]! + y - gh.py[L]!;
        const lvx = vx - gh.vx[L]!;
        const lvy = vy - gh.vy[L]!;
        if (seg.ref >= 0) {
          const p = seg.pool + (i - seg.i0);
          x = this.segX[j]! + traj.rx[p]!;
          y = this.segY[j]! + traj.ry[p]!;
          vx = traj.rvx[p]!;
          vy = traj.rvy[p]!;
        }
        this.apX[i] = lerp(x, lx, w);
        this.apY[i] = lerp(y, ly, w);
        this.apVX[i] = lerp(vx, lvx, w);
        this.apVY[i] = lerp(vy, lvy, w);
      }
    }
    this.lockSeg = k;
    this.apN = n;
  }

  /** Decide where each sphere segment of the path is drawn. */
  private anchors(world: World, traj: Trajectory): void {
    const { system, eph } = world;
    const bodies = system.bodies;
    const gh = this.ghost;
    const home = this.home;
    const count = traj.segments.length;
    for (let k = 0; k < count; k++) {
      const seg = traj.segments[k]!;
      if (seg.ref < 0) {
        this.segX[k] = 0;
        this.segY[k] = 0;
        continue;
      }
      const R = seg.ref;
      const body = bodies[R]!;
      // The moment of the meeting: closest pass, impact, or the middle of the stay.
      const tEnc = seg.peri
        ? seg.peri.t
        : traj.impact && k === count - 1
          ? traj.impact.t
          : 0.5 * (traj.t[seg.i0]! + traj.t[seg.i1]!);
      gh.setTime(tEnc);
      gh.ensure(R);
      let gx = gh.px[R]!;
      let gy = gh.py[R]!;
      if (body.kind === 'moon') {
        // A moon's ghost sits where its planet is drawn.
        const P = body.parent;
        let pax = gh.px[P]!;
        let pay = gh.py[P]!;
        if (this.stamp[P] === this.frame) {
          pax = this.ax[P]!;
          pay = this.ay[P]!;
        } else if (P === home) {
          pax = eph.px[P]!;
          pay = eph.py[P]!;
        }
        gx = pax + gx - gh.px[P]!;
        gy = pay + gy - gh.py[P]!;
      }
      const w = smooth01(this.blend[R]!);
      const x = lerp(gx, eph.px[R]!, w);
      const y = lerp(gy, eph.py[R]!, w);
      this.segX[k] = x;
      this.segY[k] = y;
      if (this.stamp[R] !== this.frame) {
        this.stamp[R] = this.frame;
        this.ax[R] = x;
        this.ay[R] = y;
      }
    }
  }

  /** Dashed outlines of the bodies the path will meet, at the meeting place. */
  private drawGhosts(v: View, world: World, traj: Trajectory, target: Target, g: Guidance, labels: LabelLayer): void {
    const ctx = v.ctx;
    const bodies = world.system.bodies;
    const seen = new Set<number>();
    const targetIndex = target.kind === 'gate' ? -1 : target.body;
    for (let k = 0; k < traj.segments.length; k++) {
      const seg = traj.segments[k]!;
      const R = seg.ref;
      if (R < 0 || seen.has(R)) continue;
      seen.add(R);
      const fade = 1 - smooth01(this.blend[R]!);
      if (fade < 0.02) continue;
      const body = bodies[R]!;
      const r = body.radius * v.zoom;
      if (r < 1.5) continue;
      const px = v.sx(this.segX[k]!);
      const py = v.sy(this.segY[k]!);
      ctx.beginPath();
      ctx.arc(px, py, r, 0, TAU);
      ctx.fillStyle = withAlpha(body.look.fill, 0.16 * fade);
      ctx.fill();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = withAlpha(body.look.glow, 0.7 * fade);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
      if (R !== targetIndex || !g.approach) {
        const eta = traj.t[seg.i0]! - world.time;
        labels.add({
          text: body.name,
          sub: `in ${fmtTime(eta)}`,
          x: px,
          y: py,
          gap: r + 6,
          side: 'below',
          color: C.secondary,
          size: 11,
          priority: 3,
          alpha: fade,
        });
      }
    }
  }

  private drawPrimary(v: View, world: World, traj: Trajectory): void {
    const ctx = v.ctx;
    // Inside a sphere the secondary path is the one to fly by: the primary is
    // drawn dim until it leaves the sphere.
    let split = 0;
    if (world.tele.ref >= 0) {
      split = traj.n - 1;
      for (const seg of traj.segments) {
        if (seg.ref < 0) {
          split = seg.i0;
          break;
        }
      }
    }
    this.split = split;
    if (split > 0) {
      ctx.beginPath();
      traceCurve(v, traj.t, traj.x, traj.y, traj.vx, traj.vy, 0, split, 0, 0, 0);
      ctx.strokeStyle = withAlpha(C.primary, 0.4);
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
    if (split < traj.n - 1) {
      ctx.beginPath();
      traceCurve(v, traj.t, traj.x, traj.y, traj.vx, traj.vy, split, traj.n - 1, split, 0, 0);
      ctx.strokeStyle = withAlpha(C.primary, 0.95);
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }
  }

  private drawSecondary(v: View, traj: Trajectory): void {
    const ctx = v.ctx;
    if (this.lockSeg > 0 && this.apN > 1) {
      ctx.beginPath();
      traceCurve(v, traj.t, this.apX, this.apY, this.apVX, this.apVY, 0, this.apN - 1, 0, 0, 0);
      ctx.strokeStyle = withAlpha(C.secondary, 0.95);
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }
    for (let k = Math.max(0, this.lockSeg); k < traj.segments.length; k++) {
      const seg = traj.segments[k]!;
      if (seg.ref < 0 || seg.i1 <= seg.i0) continue;
      ctx.beginPath();
      traceCurve(v, traj.t, traj.rx, traj.ry, traj.rvx, traj.rvy, seg.i0, seg.i1, seg.pool, this.segX[k]!, this.segY[k]!);
      ctx.strokeStyle = withAlpha(C.secondary, 0.95);
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }
  }

  /**
   * Time marks.  They stand at fixed moments, so a mark stays where it is in
   * space and its countdown reaches zero as the ship passes it.  The marks
   * are set on the primary path and, inside a sphere of influence, on the
   * secondary path as well.  The target's place at the same moments is
   * marked too, in the frame the target moves in.
   */
  private drawTimeMarks(v: View, world: World, traj: Trajectory, target: Target, labels: LabelLayer, compact: boolean): void {
    const ctx = v.ctx;
    const now = world.time;
    const bodies = world.system.bodies;
    const total = traj.tEnd - now;
    const maxMarks = compact ? 4 : 6;
    const count = total / this.markStep;
    if (count > maxMarks + 1.5 || count < maxMarks / 3) {
      this.markStep = MARK_STEPS.find((s) => total / s <= maxMarks) ?? MARK_STEPS[MARK_STEPS.length - 1]!;
    }
    const step = this.markStep;
    const p = this.pt;
    const gh = this.ghost;
    const home = this.home;

    // Frame for the target's marks: -2 none, -1 the star system, else the planet the ship is at.
    let syncFrame = -2;
    const tBody = target.kind === 'gate' ? -1 : target.body;
    if (tBody >= 0 && tBody !== world.tele.ref && tBody !== home && bodies[tBody]!.orbit) {
      const level = bodies[tBody]!.kind === 'moon' ? bodies[tBody]!.parent : tBody;
      syncFrame = home >= 0 && level === home ? home : -1;
    }

    const tick = (px: number, py: number, vx: number, vy: number, color: string): boolean => {
      if (px < -20 || py < -20 || px > v.width + 20 || py > v.height + 20) return false;
      const speed = Math.hypot(vx, vy) || 1;
      const nx = (-vy / speed) * 5;
      const ny = (-vx / speed) * 5;
      ctx.beginPath();
      ctx.moveTo(px - nx, py - ny);
      ctx.lineTo(px + nx, py + ny);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      return true;
    };

    // Right at the meeting with the target, which has a label of its own,
    // marks keep their ticks and lose their times.
    const meet = this.meeting;
    const mx = meet.valid ? v.sx(meet.x) : Infinity;
    const my = meet.valid ? v.sy(meet.y) : Infinity;
    const crowded = (px: number, py: number): boolean => Math.abs(px - mx) < MEETING_CLEAR && Math.abs(py - my) < MEETING_CLEAR;

    // A mark fades out just before the ship reaches it, so it never reads "0s".
    for (let t = Math.ceil((now + MARK_FADE_END) / step) * step; t <= traj.tEnd; t += step) {
      const text = markText(t - now);
      const fade = clamp((t - now - MARK_FADE_END) / MARK_FADE_TIME, 0, 1);
      const i = traj.indexAt(t);
      const h = traj.t[i + 1]! - traj.t[i]!;
      const s = h > 0 ? Math.min(1, Math.max(0, (t - traj.t[i]!) / h)) : 0;

      // Secondary path: the stretch that holds this moment, if it is inside a sphere.
      let onSecondary = false;
      if (this.lockSeg > 0 && i < this.apN - 1) {
        hermite(traj.t, this.apX, this.apY, this.apVX, this.apVY, i, i, s, p);
        const px = v.sx(p.x);
        const py = v.sy(p.y);
        if (tick(px, py, p.vx, p.vy, withAlpha(C.secondary, fade)) && !crowded(px, py)) {
          labels.add({ text, x: px, y: py, gap: 8, color: C.secondary, size: 10, priority: 3, alpha: 0.95 * fade });
        }
        onSecondary = true;
      }
      for (let k = traj.segments.length - 1; k >= 0 && !onSecondary; k--) {
        const seg = traj.segments[k]!;
        if (i < seg.i0 || i >= seg.i1) continue;
        if (seg.ref >= 0) {
          traj.relPoint(seg, i, s, p);
          const px = v.sx(this.segX[k]! + p.x);
          const py = v.sy(this.segY[k]! + p.y);
          if (tick(px, py, p.vx, p.vy, withAlpha(C.secondary, fade)) && !crowded(px, py)) {
            labels.add({ text, x: px, y: py, gap: 8, color: C.secondary, size: 10, priority: 3, alpha: 0.95 * fade });
          }
          onSecondary = true;
        }
        break;
      }

      // Primary path.
      traj.point(i, s, p);
      const dim = i < this.split;
      const px = v.sx(p.x);
      const py = v.sy(p.y);
      if (tick(px, py, p.vx, p.vy, withAlpha(C.primary, (dim ? 0.5 : 1) * fade)) && !crowded(px, py)) {
        labels.add({
          text,
          x: px,
          y: py,
          gap: 8,
          color: C.primary,
          size: 10,
          priority: onSecondary ? 1 : 2,
          alpha: (dim ? 0.55 : 0.9) * fade,
        });
      }

      if (syncFrame > -2) {
        gh.setTime(t);
        gh.ensure(tBody);
        let qx = gh.px[tBody]!;
        let qy = gh.py[tBody]!;
        if (syncFrame >= 0) {
          const a = this.anchorOf(world, syncFrame);
          qx += a.x - gh.px[syncFrame]!;
          qy += a.y - gh.py[syncFrame]!;
        }
        const sx = v.sx(qx);
        const sy = v.sy(qy);
        if (sx > -20 && sy > -20 && sx < v.width + 20 && sy < v.height + 20 && !crowded(sx, sy)) {
          ctx.beginPath();
          ctx.arc(sx, sy, 2.5, 0, TAU);
          ctx.strokeStyle = C.target;
          ctx.lineWidth = 1.2;
          ctx.stroke();
          labels.add({ text, x: sx, y: sy, gap: 7, side: 'below', color: C.target, size: 10, priority: 1, alpha: 0.8 });
        }
      }
    }
  }

  /** Lowest and highest points of each stretch of the path. */
  private drawApsides(v: View, world: World, traj: Trajectory, statedBody: number, statedTime: number, labels: LabelLayer): void {
    const ctx = v.ctx;
    const bodies = world.system.bodies;
    const now = world.time;
    for (let k = Math.max(0, this.lockSeg); k < traj.segments.length; k++) {
      const seg = traj.segments[k]!;
      const color = seg.ref >= 0 ? C.secondary : C.primary;
      const ox = this.segX[k]!;
      const oy = this.segY[k]!;
      const air = seg.ref >= 0 && bodies[seg.ref]!.atmosphere ? bodies[seg.ref]!.atmosphere!.height : 0;
      const mark = (name: string, a: { t: number; alt: number; x: number; y: number } | null, sub?: string): void => {
        if (!a || a.t - now < 0.4) return;
        const px = v.sx(ox + a.x);
        const py = v.sy(oy + a.y);
        if (px < -30 || py < -30 || px > v.width + 30 || py > v.height + 30) return;
        ctx.beginPath();
        ctx.moveTo(px, py - 4.5);
        ctx.lineTo(px + 4.5, py);
        ctx.lineTo(px, py + 4.5);
        ctx.lineTo(px - 4.5, py);
        ctx.closePath();
        ctx.fillStyle = C.bg;
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        if (seg.ref === statedBody && Math.abs(a.t - statedTime) < 0.5) return;
        labels.add({
          text: `${name} ${fmtDist(a.alt)}`,
          sub,
          x: px,
          y: py,
          gap: 9,
          color,
          size: 11,
          priority: 5,
        });
      };
      let periNote: string | undefined;
      if (seg.peri) {
        if (air > 0 && seg.peri.alt < air) periNote = 'in the air';
        else if (seg.exits && seg.i0 > 0 && Math.abs(seg.assist) >= 1) {
          periNote = `assist ${seg.assist > 0 ? '+' : '−'}${Math.abs(seg.assist).toFixed(0)} m/s`;
        } else periNote = `in ${fmtTime(seg.peri.t - now)}`;
      }
      mark('PE', seg.peri, periNote);
      mark('AP', seg.apo, seg.apo ? `in ${fmtTime(seg.apo.t - now)}` : undefined);
    }
  }

  /** Whether the meeting with the target is drawn: not at a gate, and not once the ship is there. */
  private passStated(world: World, g: Guidance, target: Target): boolean {
    const ap = g.approach;
    if (!ap || target.kind === 'gate') return false;
    // Around the target itself the secondary path shows the rest.
    return target.body !== world.tele.ref && ap.t - world.time >= 0.5;
  }

  /** How the path meets the target: the closest pass, with the target where it will be then. */
  private drawApproach(v: View, world: World, g: Guidance, target: Target, name: string, labels: LabelLayer): void {
    const ap = g.approach;
    if (!ap || target.kind === 'gate' || !this.passStated(world, g, target)) return;
    const b = target.body;
    const eta = ap.t - world.time;
    const ctx = v.ctx;
    const bodies = world.system.bodies;
    const body = bodies[b]!;
    const gh = this.ghost;
    const home = this.home;

    // Frame the meeting is drawn in: the planet the ship is at when the target
    // belongs to it, otherwise the star system.
    let ox = 0;
    let oy = 0;
    const level = body.kind === 'moon' ? body.parent : b;
    if (home >= 0 && level === home) {
      gh.setTime(ap.t);
      gh.ensure(home);
      const a = this.anchorOf(world, home);
      ox = a.x - gh.px[home]!;
      oy = a.y - gh.py[home]!;
    }
    const shipX = v.sx(ap.sx + ox);
    const shipY = v.sy(ap.sy + oy);
    // If the path enters the target's sphere, the ghost is already drawn there.
    let cx = ap.bx + ox;
    let cy = ap.by + oy;
    const onPath = this.stamp[b] === this.frame;
    if (onPath) {
      cx = this.ax[b]!;
      cy = this.ay[b]!;
    }
    const meet = this.meeting;
    meet.valid = true;
    meet.x = cx;
    meet.y = cy;
    meet.r = body.radius;
    meet.shipX = ap.sx + ox;
    meet.shipY = ap.sy + oy;
    const px = v.sx(cx);
    const py = v.sy(cy);
    const r = Math.max(body.radius * v.zoom, 3);
    if (!onPath) {
      ctx.beginPath();
      ctx.arc(px, py, r, 0, TAU);
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = withAlpha(C.target, 0.8);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    let tx = px;
    let ty = py;
    if (target.kind === 'site') {
      tx = px + Math.cos(target.angle) * r;
      ty = py - Math.sin(target.angle) * r;
      ctx.beginPath();
      ctx.arc(tx, ty, 3, 0, TAU);
      ctx.fillStyle = C.target;
      ctx.fill();
    }
    if (!onPath) {
      // The gap between the ship and the target at the closest pass.
      ctx.beginPath();
      ctx.moveTo(shipX, shipY);
      ctx.lineTo(tx, ty);
      ctx.setLineDash([2, 4]);
      ctx.strokeStyle = withAlpha(C.target, 0.7);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(shipX, shipY, 3, 0, TAU);
      ctx.fillStyle = C.target;
      ctx.fill();
    }
    const hits = g.impact !== null && g.impact.impact.body === b;
    labels.add({
      text: `${name} in ${fmtTime(eta)}`,
      sub: hits ? 'path ends here' : `pass ${fmtDist(Math.max(0, ap.alt))} · ${fmtSpeed(ap.relSpeed)}`,
      x: px,
      y: py,
      gap: r + 7,
      side: 'above',
      color: C.target,
      size: 11,
      priority: 7,
    });
  }

  /** Where the path crosses the fold limit: whether the jump will work, and where it leads. */
  private drawExit(v: View, world: World, g: Guidance, target: Target, routeNames: string[], labels: LabelLayer): void {
    const exit = g.traj.exit;
    if (!exit) return;
    const escaping = exit.speed >= exit.escapeSpeed;
    if (target.kind !== 'gate' && !escaping) return;
    const ctx = v.ctx;
    const px = v.sx(exit.x);
    const py = v.sy(exit.y);
    const jump = g.jump;
    const gate = gateAt(world.system, exit.bearing, jump ? jump.route : -1);
    const strain = gate.off > 0 ? ` · ${Math.round(gate.off / DEG)}° off the gate: hull strain` : '';
    let color: string = C.gate;
    let text = 'JUMP';
    let sub = `to ${routeNames[gate.route] ?? '?'} in ${fmtTime(exit.t - world.time)}${strain}`;
    if (!jump) {
      // No gate is targeted: the pilot may not mean to leave.
      color = C.risky;
      text = 'LEAVING THE SYSTEM';
    } else if (jump.status === 'slow') {
      color = C.risky;
      text = 'TOO SLOW TO JUMP';
      sub = `${fmtSpeed(exit.speed)} of ${fmtSpeed(exit.escapeSpeed)}`;
    } else if (jump.status === 'off') {
      color = C.risky;
      text = 'OFF THE GATE';
    } else if (jump.status === 'other') {
      color = C.risky;
      text = 'ANOTHER GATE';
    }
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, TAU);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.75;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px, py, 2, 0, TAU);
    ctx.fillStyle = color;
    ctx.fill();
    labels.add({ text, sub, x: px, y: py, gap: 11, color, size: 11, bold: true, priority: 8 });
  }

  /** The braking point: where a full retrograde burn must begin to stop above the ground. */
  private drawBrake(v: View, world: World, g: Guidance, labels: LabelLayer): void {
    const br = g.brake;
    if (!br || br.tooLate) return;
    const gh = this.ghost;
    gh.setTime(br.tIgnite);
    gh.ensure(br.body);
    const a = this.anchorOf(world, br.body);
    const px = v.sx(a.x + br.x - gh.px[br.body]!);
    const py = v.sy(a.y + br.y - gh.py[br.body]!);
    const ctx = v.ctx;
    const urgent = br.eta < 1.5;
    const color = urgent ? C.fatal : C.risky;
    ctx.beginPath();
    ctx.arc(px, py, 5.5, 0, TAU);
    ctx.fillStyle = C.bg;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(px - 2.5, py);
    ctx.lineTo(px + 2.5, py);
    ctx.stroke();
    labels.reserve(px - 6, py - 6, 12, 12);
    // When the mark has reached the ship, its label stands beside the ship, not on it.
    const shipX = v.sx(world.ship.x);
    const shipY = v.sy(world.ship.y);
    const clear = shipScreenRadius(v.zoom);
    const atShip = Math.abs(px - shipX) < clear + 10 && Math.abs(py - shipY) < clear + 10;
    // The path runs on from here to the ground: the label stands beside it.
    const cx = v.sx(a.x);
    const cy = v.sy(a.y);
    const hit = g.impact && g.impact.impact.body === br.body ? g.impact.impact : null;
    const toX = hit ? v.sx(a.x + hit.x - hit.bx) : cx;
    const toY = hit ? v.sy(a.y + hit.y - hit.by) : cy;
    labels.add({
      text: br.eta > 0.05 ? `BRAKE in ${fmtTime(br.eta)}` : 'BRAKE NOW',
      sub: br.fuelOk ? `needs ${Math.round(br.dv)} m/s` : 'not enough fuel',
      x: atShip ? shipX : px,
      y: atShip ? shipY : py,
      gap: atShip ? clear + 6 : 10,
      ...besidePath(px, py, toX - px, toY - py, cx, cy),
      color,
      size: 11,
      bold: true,
      priority: 9,
    });
  }

  /** The end of the path: an impact, or the point where the hull gives up. */
  private drawEnd(v: View, world: World, g: Guidance, target: Target, labels: LabelLayer): void {
    const traj = g.traj;
    const ctx = v.ctx;
    const last = traj.segments.length - 1;
    const seg = traj.segments[last];
    if (!seg) return;
    // The last sample in the frame of the last stretch.
    let x = traj.x[traj.n - 1]!;
    let y = traj.y[traj.n - 1]!;
    if (seg.ref >= 0) {
      const p = seg.pool + seg.i1 - seg.i0;
      x = this.segX[last]! + traj.rx[p]!;
      y = this.segY[last]! + traj.ry[p]!;
    }
    const px = v.sx(x);
    const py = v.sy(y);
    const now = world.time;

    if (traj.end === 'burnup') {
      cross(ctx, px, py, 6, C.fatal);
      labels.add({
        text: 'HULL FAILS HERE',
        sub: `in ${fmtTime(traj.tEnd - now)}`,
        x: px,
        y: py,
        gap: 11,
        color: C.fatal,
        size: 11,
        bold: true,
        priority: 9,
      });
      return;
    }
    const info = g.impact;
    if (!info) return;
    const hit = info.impact;
    const body = world.system.bodies[hit.body]!;
    const color = classColor(info.cls);
    cross(ctx, px, py, 6, color);
    ctx.beginPath();
    ctx.arc(px, py, 9, 0, TAU);
    ctx.strokeStyle = withAlpha(color, 0.6);
    ctx.lineWidth = 1;
    ctx.stroke();
    labels.reserve(px - 8, py - 8, 16, 16);
    let text: string;
    if (!body.landable) text = `FATAL: ${body.name}`;
    else if (info.cls === 'safe') text = `TOUCHDOWN ${fmtSpeed(hit.speed)}`;
    else if (info.cls === 'risky') text = `ROUGH ${fmtSpeed(hit.speed)}`;
    else text = `CRASH ${fmtSpeed(hit.speed)}`;
    let sub = `in ${fmtTime(info.eta)}`;
    if (target.kind === 'site' && target.body === hit.body) {
      const miss = Math.abs(shortAngle(hit.angle - target.angle)) * body.radius;
      sub += ` · ${fmtDist(miss)} off`;
    }
    // The label stands beside the incoming path, on the side away from the body.
    const centre = this.anchorOf(world, hit.body);
    const ca = Math.cos(hit.angle);
    const sa = Math.sin(hit.angle);
    const beside = besidePath(px, py, -hit.vn * ca - hit.vt * sa, hit.vn * sa - hit.vt * ca, v.sx(centre.x), v.sy(centre.y));
    labels.add({ text, sub, x: px, y: py, gap: 13, ...beside, color, size: 11, bold: true, priority: info.imminent ? 10 : 6 });
  }
}

function shortAngle(a: number): number {
  let d = a % TAU;
  if (d > Math.PI) d -= TAU;
  else if (d < -Math.PI) d += TAU;
  return d;
}

function markText(s: number): string {
  if (s < 60) return `${Math.max(0, Math.round(s))}s`;
  const m = Math.floor(s / 60);
  const r = Math.floor(s - m * 60);
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

function cross(ctx: CanvasRenderingContext2D, px: number, py: number, size: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(px - size, py - size);
  ctx.lineTo(px + size, py + size);
  ctx.moveTo(px + size, py - size);
  ctx.lineTo(px - size, py + size);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
}

/**
 * Add the samples [i0, i1] of a path to the current canvas path.  Between two
 * samples the path is a Hermite cubic, which a Bezier curve reproduces
 * exactly.  `T` is indexed by sample, the state arrays from `p0` on;
 * (ox, oy) moves the whole curve (the anchor of a body-relative path).
 */
function traceCurve(
  v: View,
  T: Float64Array,
  X: Float64Array,
  Y: Float64Array,
  VX: Float64Array,
  VY: Float64Array,
  i0: number,
  i1: number,
  p0: number,
  ox: number,
  oy: number,
): void {
  const ctx = v.ctx;
  const zoom = v.zoom;
  const W = v.width + 40;
  const H = v.height + 40;
  let pen = false;
  let x0 = v.sx(X[p0]! + ox);
  let y0 = v.sy(Y[p0]! + oy);
  for (let i = i0; i < i1; i++) {
    const p = p0 + (i - i0);
    const k = ((T[i + 1]! - T[i]!) / 3) * zoom;
    const x3 = v.sx(X[p + 1]! + ox);
    const y3 = v.sy(Y[p + 1]! + oy);
    const x1 = x0 + VX[p]! * k;
    const y1 = y0 - VY[p]! * k;
    const x2 = x3 - VX[p + 1]! * k;
    const y2 = y3 + VY[p + 1]! * k;
    const out =
      Math.max(x0, x1, x2, x3) < -40 ||
      Math.min(x0, x1, x2, x3) > W ||
      Math.max(y0, y1, y2, y3) < -40 ||
      Math.min(y0, y1, y2, y3) > H;
    if (out) {
      pen = false;
    } else {
      if (!pen) {
        ctx.moveTo(x0, y0);
        pen = true;
      }
      ctx.bezierCurveTo(x1, y1, x2, y2, x3, y3);
    }
    x0 = x3;
    y0 = y3;
  }
}
