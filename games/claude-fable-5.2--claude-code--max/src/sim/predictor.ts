/**
 * Trajectory prediction: where the ship goes if the player does nothing.
 *
 * The predictor integrates the same force field as the simulation with an
 * adaptive stepper and records everything the guidance needs:
 *
 *  - the path itself, as samples that can be interpolated smoothly,
 *  - "segments": stretches of the path inside one sphere of influence, with
 *    the path relative to that body (for the body-relative guidance and for
 *    encounter previews), its periapsis / apoapsis and the gravity assist a
 *    fly-by yields,
 *  - the impact point, if the path hits something,
 *  - the closest approach to the current target,
 *  - where the path leaves the system across the fold limit,
 *  - the hull damage the path would cost (heat, radiation) and where the
 *    hull would fail.
 *
 * How far ahead it looks: one full revolution around whatever the ship ends
 * up circling (so closed orbits close), or until it hits something, leaves
 * the system, or a time cap is reached.
 */

import { TAU } from '../core/math';
import { Field } from './field';
import { Dp5, type Kin } from './integrate';
import { contactRadius, type StarSystem } from './system';

export const MAX_SAMPLES = 1500;
const POOL = MAX_SAMPLES + 256;

export type EndReason =
  | 'horizon' // time cap reached
  | 'orbit' // completed one revolution
  | 'impact'
  | 'jump' // crosses the fold limit at escape speed: the drive folds
  | 'deep' // far outside the system
  | 'burnup' // predicted hazard damage destroys the hull
  | 'steps'; // sample budget exhausted

export interface Impact {
  body: number;
  t: number;
  /** Ship position at impact, barycentric. */
  x: number;
  y: number;
  /** Body centre at impact, barycentric. */
  bx: number;
  by: number;
  /** Direction from the body centre to the impact point. */
  angle: number;
  /** Speed relative to the body, and its components normal / tangential to the surface. */
  speed: number;
  vn: number;
  vt: number;
}

export interface Apsis {
  t: number;
  /**
   * Distance from the body centre, and the altitude as the flight panel counts
   * it (see `contactRadius`).  Between the planets both are the distance from
   * the centre of the system.
   */
  r: number;
  alt: number;
  /** Position relative to the reference body. */
  x: number;
  y: number;
  speed: number;
}

/** A stretch of the path inside one sphere of influence (or at star level, ref = -1). */
export interface Segment {
  ref: number;
  /** Sample range, inclusive. Neighbouring segments share their boundary sample. */
  i0: number;
  i1: number;
  /** Offset of this segment's relative samples in the trajectory's pool (-1 at star level). */
  pool: number;
  peri: Apsis | null;
  apo: Apsis | null;
  /** The path leaves this sphere before it ends. */
  exits: boolean;
  /** For a completed fly-by: speed gained relative to the level above, in m/s. */
  assist: number;
}

export interface TargetSpec {
  body: number;
  /** A point on the surface (site) rather than the body as a whole. */
  angle: number | null;
}

export interface Approach {
  t: number;
  /** Distance to the body centre (or to the site). */
  dist: number;
  /** Altitude above the body as the flight panel counts it (or distance to the site). */
  alt: number;
  relSpeed: number;
  /** Ship and target positions at that time, barycentric. */
  sx: number;
  sy: number;
  bx: number;
  by: number;
  /** The path enters the target's sphere of influence. */
  inSphere: boolean;
}

export interface FoldExit {
  t: number;
  x: number;
  y: number;
  bearing: number;
  speed: number;
  escapeSpeed: number;
}

export interface AtmoEntry {
  t: number;
  body: number;
  speed: number;
  x: number;
  y: number;
}

/** Deterministic hull damage per second at a state; the field is already evaluated there. */
export type DamageRate = (field: Field, t: number, x: number, y: number, vx: number, vy: number) => number;

export interface PredictInput {
  t0: number;
  state: Kin;
  dragK: number;
  target: TargetSpec | null;
  hull: number;
  damageRate: DamageRate | null;
  /** Seconds of game time to look ahead at most. */
  maxTime: number;
}

/** Result of interpolating a trajectory. */
export interface PathPoint {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
}

export class Trajectory {
  n = 0;
  readonly t = new Float64Array(MAX_SAMPLES);
  readonly x = new Float64Array(MAX_SAMPLES);
  readonly y = new Float64Array(MAX_SAMPLES);
  readonly vx = new Float64Array(MAX_SAMPLES);
  readonly vy = new Float64Array(MAX_SAMPLES);
  /** Sphere the ship is in at each sample: moon, else planet, else -1. */
  readonly ref = new Int16Array(MAX_SAMPLES);
  /** Cumulative predicted hull damage. */
  readonly dmg = new Float32Array(MAX_SAMPLES);

  /** Relative samples of all segments, back to back. */
  readonly rx = new Float64Array(POOL);
  readonly ry = new Float64Array(POOL);
  readonly rvx = new Float64Array(POOL);
  readonly rvy = new Float64Array(POOL);
  poolN = 0;

  segments: Segment[] = [];
  impact: Impact | null = null;
  approach: Approach | null = null;
  exit: FoldExit | null = null;
  atmo: AtmoEntry | null = null;
  end: EndReason = 'horizon';
  /** Total predicted hazard damage along the path. */
  damage = 0;
  /** Monotonic counter, bumped on every prediction. */
  version = 0;

  get t0(): number {
    return this.t[0]!;
  }

  get tEnd(): number {
    return this.n > 0 ? this.t[this.n - 1]! : 0;
  }

  /** Index of the last sample at or before `time`, clamped to a valid interval start. */
  indexAt(time: number): number {
    let lo = 0;
    let hi = this.n - 1;
    if (hi < 1) return 0;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.t[mid]! <= time) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  /** Barycentric state at fraction `s` of the interval that starts at sample `i`. */
  point(i: number, s: number, out: PathPoint): void {
    hermite(this.t, this.x, this.y, this.vx, this.vy, i, i, s, out);
  }

  /** Barycentric state at an absolute time inside the predicted span. */
  stateAt(time: number, out: PathPoint): void {
    const i = this.indexAt(time);
    const h = this.t[i + 1]! - this.t[i]!;
    this.point(i, h > 0 ? Math.min(1, Math.max(0, (time - this.t[i]!) / h)) : 0, out);
  }

  /** State relative to the segment's body, at fraction `s` after sample `i` (i0 <= i < i1). */
  relPoint(seg: Segment, i: number, s: number, out: PathPoint): void {
    if (seg.pool < 0) this.point(i, s, out);
    else hermite(this.t, this.rx, this.ry, this.rvx, this.rvy, i, seg.pool + i - seg.i0, s, out);
  }

  /** The segment that contains sample index `i` (the later one at a boundary). */
  segmentAt(i: number): Segment | null {
    for (let k = this.segments.length - 1; k >= 0; k--) {
      const seg = this.segments[k]!;
      if (i >= seg.i0 && i <= seg.i1) return seg;
    }
    return null;
  }
}

/** Cubic Hermite interpolation of position and velocity between two samples. */
/** Hermite interpolation of a sampled path: the state at fraction `s` after sample `it` (arrays indexed from `ip`). */
export function hermite(
  T: Float64Array,
  X: Float64Array,
  Y: Float64Array,
  VX: Float64Array,
  VY: Float64Array,
  it: number,
  ip: number,
  s: number,
  out: PathPoint,
): void {
  const h = T[it + 1]! - T[it]!;
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  const x0 = X[ip]!;
  const y0 = Y[ip]!;
  const x1 = X[ip + 1]!;
  const y1 = Y[ip + 1]!;
  const vx0 = VX[ip]! * h;
  const vy0 = VY[ip]! * h;
  const vx1 = VX[ip + 1]! * h;
  const vy1 = VY[ip + 1]! * h;
  out.x = h00 * x0 + h10 * vx0 + h01 * x1 + h11 * vx1;
  out.y = h00 * y0 + h10 * vy0 + h01 * y1 + h11 * vy1;
  if (h > 0) {
    const d00 = 6 * s2 - 6 * s;
    const d10 = 3 * s2 - 4 * s + 1;
    const d01 = -d00;
    const d11 = 3 * s2 - 2 * s;
    out.vx = (d00 * x0 + d10 * vx0 + d01 * x1 + d11 * vx1) / h;
    out.vy = (d00 * y0 + d10 * vy0 + d01 * y1 + d11 * vy1) / h;
  } else {
    out.vx = VX[ip]!;
    out.vy = VY[ip]!;
  }
  out.t = T[it]! + s * h;
}

export class Predictor {
  readonly field: Field;
  private readonly dp: Dp5;
  private readonly scratch: PathPoint = { x: 0, y: 0, vx: 0, vy: 0, t: 0 };
  private readonly scratch2: PathPoint = { x: 0, y: 0, vx: 0, vy: 0, t: 0 };
  /** Angle swept around each level's centre; index 0 is the star level. */
  private readonly turn: Float64Array;
  private readonly lastDist: Float64Array;
  private readonly lastSeen: Int32Array;
  private readonly starGm: number;

  constructor(readonly system: StarSystem) {
    this.field = new Field(system);
    this.dp = new Dp5(this.field, 0, 2e-5, 2e-6);
    const count = system.bodies.length;
    this.turn = new Float64Array(count + 1);
    this.lastDist = new Float64Array(count);
    this.lastSeen = new Int32Array(count);
    this.starGm = system.stars.reduce((sum, s) => sum + system.bodies[s]!.gm, 0);
  }

  predict(inp: PredictInput, traj: Trajectory): Trajectory {
    const { field, dp, system } = this;
    const eph = field.eph;
    const bodies = system.bodies;
    const tEnd = inp.t0 + inp.maxTime;

    traj.n = 0;
    traj.poolN = 0;
    traj.segments = [];
    traj.impact = null;
    traj.approach = null;
    traj.exit = null;
    traj.atmo = null;
    traj.end = 'horizon';
    traj.damage = 0;
    traj.version++;
    this.turn.fill(0);
    this.lastSeen.fill(-10);

    dp.dragK = inp.dragK;
    dp.start(inp.t0, inp.state, 0.02);

    let ref = field.sphere;
    let planet = field.planet;
    this.pushSample(traj, ref);
    let seg = this.openSegment(traj, ref, 0);
    this.pushRel(traj, seg);
    let prevRv = this.radialSpeed(traj, seg, 0);
    let prevAngle = this.relAngle(traj, seg, 0);

    // Target tracking state.
    const target = inp.target;
    let tgtPrev = { rx: 0, ry: 0, rvx: 0, rvy: 0, rv: 0, d: 0 };
    let tgtBest = Infinity;
    let tgtLocked = false;
    if (target) tgtPrev = this.targetRel(target, dp);
    const tgtStart = tgtPrev.d;

    let damage = 0;
    let prevRate = inp.damageRate ? inp.damageRate(field, dp.t, dp.x, dp.y, dp.vx, dp.vy) : 0;
    let inAtmo = field.rho > 0;
    let stepIndex = 0;
    let capH = this.stepCap(dp, planet, stepIndex);
    let prevR = Math.hypot(dp.x, dp.y);

    for (;;) {
      if (traj.n >= MAX_SAMPLES - 2) {
        traj.end = 'steps';
        break;
      }
      const remaining = tEnd - dp.t;
      if (remaining <= 1e-9) {
        traj.end = 'horizon';
        break;
      }
      const h = dp.step(Math.min(capH, remaining, prevRate > 0 || inAtmo ? 0.4 : 40));
      stepIndex++;
      const i = traj.n;
      const newRef = field.sphere;
      const newPlanet = field.planet;
      this.pushSample(traj, newRef);

      // Relative state in the current segment's frame, at the new sample.
      this.pushRel(traj, seg);
      const local = i - seg.i0;

      // --- impact (may replace the new sample by the impact point)
      const hit = this.findImpact(traj, i, planet, newPlanet, stepIndex, h);
      if (hit) {
        traj.impact = hit;
        traj.end = 'impact';
        this.rewriteRel(traj, seg);
        seg.i1 = i;
        if (target && hit.body === target.body) {
          const site = target.angle;
          const R = bodies[hit.body]!.radius;
          let alt = 0;
          if (site !== null) {
            alt = Math.hypot(
              hit.x - (hit.bx + R * Math.cos(site)),
              hit.y - (hit.by + R * Math.sin(site)),
            );
          }
          traj.approach = {
            t: hit.t,
            dist: site !== null ? alt : R,
            alt,
            relSpeed: hit.speed,
            sx: hit.x,
            sy: hit.y,
            bx: hit.bx,
            by: hit.by,
            inSphere: true,
          };
        }
        break;
      }

      // --- apsides in this segment
      const rv = this.radialSpeed(traj, seg, local);
      if (prevRv < 0 && rv >= 0 && !seg.peri) seg.peri = this.findApsis(traj, seg, i - 1);
      else if (prevRv > 0 && rv <= 0 && !seg.apo) seg.apo = this.findApsis(traj, seg, i - 1);
      prevRv = rv;

      // --- one revolution around this level's centre ends the prediction
      const angle = this.relAngle(traj, seg, local);
      let dAngle = angle - prevAngle;
      if (dAngle > Math.PI) dAngle -= TAU;
      else if (dAngle < -Math.PI) dAngle += TAU;
      prevAngle = angle;
      const level = seg.ref + 1;
      const swept = this.turn[level]! + Math.abs(dAngle);
      this.turn[level] = swept;
      if (swept >= TAU && newRef === seg.ref) {
        // Trim the last step so the loop closes exactly.
        const s = 1 - (swept - TAU) / Math.max(1e-9, Math.abs(dAngle));
        this.truncate(traj, i, s);
        this.rewriteRel(traj, seg);
        seg.i1 = i;
        traj.end = 'orbit';
        break;
      }

      // --- target approach
      if (target) {
        const cur = this.targetRel(target, dp);
        if (!tgtLocked && tgtPrev.rv < 0 && cur.rv >= 0) {
          const found = this.findApproach(traj, target, i - 1, tgtPrev, cur);
          const inSphere = found.dist < bodies[target.body]!.soiOut || bodies[target.body]!.kind === 'star';
          if (found.dist < tgtBest || inSphere) {
            tgtBest = found.dist;
            found.inSphere = inSphere;
            traj.approach = found;
            if (inSphere) tgtLocked = true;
          }
        }
        tgtPrev = cur;
      }

      // --- sphere change: close this segment, open the next
      seg.i1 = i;
      if (newRef !== seg.ref) {
        seg.exits = true;
        this.finishSegment(traj, seg);
        seg = this.openSegment(traj, newRef, i);
        this.pushRel(traj, seg);
        prevRv = this.radialSpeed(traj, seg, 0);
        prevAngle = this.relAngle(traj, seg, 0);
      }
      ref = newRef;
      planet = newPlanet;

      // --- hazards
      if (inp.damageRate) {
        const rate = inp.damageRate(field, dp.t, dp.x, dp.y, dp.vx, dp.vy);
        damage += 0.5 * (rate + prevRate) * h;
        prevRate = rate;
        traj.dmg[i] = damage;
        if (damage >= inp.hull) {
          traj.end = 'burnup';
          break;
        }
      }
      const atmoNow = field.rho > 0;
      if (atmoNow && !inAtmo && !traj.atmo) {
        const b = field.atmoBody;
        eph.setTime(dp.t);
        eph.ensure(b);
        traj.atmo = {
          t: dp.t,
          body: b,
          speed: Math.hypot(dp.vx - eph.vx[b]!, dp.vy - eph.vy[b]!),
          x: dp.x,
          y: dp.y,
        };
      }
      inAtmo = atmoNow;

      // --- fold limit
      const r = Math.hypot(dp.x, dp.y);
      if (prevR < system.foldRadius && r >= system.foldRadius && !traj.exit) {
        const s = (system.foldRadius - prevR) / Math.max(1e-9, r - prevR);
        const p = this.scratch;
        traj.point(i - 1, s, p);
        const speed = Math.hypot(p.vx, p.vy);
        const escapeSpeed = Math.sqrt((2 * this.starGm) / system.foldRadius);
        traj.exit = { t: p.t, x: p.x, y: p.y, bearing: Math.atan2(p.y, p.x), speed, escapeSpeed };
        // Out there the drive folds: the flight in this system ends here.
        if (speed >= escapeSpeed) {
          this.truncate(traj, i, s);
          this.rewriteRel(traj, seg);
          traj.end = 'jump';
          break;
        }
      }
      prevR = r;
      if (r > system.foldRadius * 1.5) {
        traj.end = 'deep';
        break;
      }

      if (traj.poolN >= POOL - 4) {
        traj.end = 'steps';
        break;
      }
      capH = this.stepCap(dp, planet, stepIndex);
    }

    this.finishSegment(traj, seg);
    traj.damage = damage;

    // No closest approach inside the horizon, but still closing in at the end
    // of the path: report the end of the path as the best approach so far.
    if (target && !traj.approach && traj.n > 1) {
      const last = traj.n - 1;
      const endState = { t: traj.t[last]!, x: traj.x[last]!, y: traj.y[last]!, vx: traj.vx[last]!, vy: traj.vy[last]! };
      const rel = this.targetRel(target, endState);
      if (rel.d < tgtStart) {
        const body = bodies[target.body]!;
        traj.approach = {
          t: endState.t,
          dist: rel.d,
          alt: target.angle !== null ? rel.d : rel.d - contactRadius(body),
          relSpeed: Math.hypot(rel.rvx, rel.rvy),
          sx: endState.x,
          sy: endState.y,
          bx: endState.x - rel.rx - (target.angle !== null ? body.radius * Math.cos(target.angle) : 0),
          by: endState.y - rel.ry - (target.angle !== null ? body.radius * Math.sin(target.angle) : 0),
          inSphere: rel.d < body.soiOut,
        };
      }
    }
    return traj;
  }

  private pushSample(traj: Trajectory, ref: number): void {
    const dp = this.dp;
    const i = traj.n++;
    traj.t[i] = dp.t;
    traj.x[i] = dp.x;
    traj.y[i] = dp.y;
    traj.vx[i] = dp.vx;
    traj.vy[i] = dp.vy;
    traj.ref[i] = ref;
    traj.dmg[i] = i > 0 ? traj.dmg[i - 1]! : 0;
  }

  private openSegment(traj: Trajectory, ref: number, i0: number): Segment {
    const seg: Segment = {
      ref,
      i0,
      i1: i0,
      pool: ref >= 0 ? traj.poolN : -1,
      peri: null,
      apo: null,
      exits: false,
      assist: 0,
    };
    traj.segments.push(seg);
    return seg;
  }

  /** Append the newest sample's state relative to the segment's body. */
  private pushRel(traj: Trajectory, seg: Segment): void {
    if (seg.ref < 0) return;
    this.writeRel(traj, seg, traj.poolN++, traj.n - 1);
  }

  /** Recompute the newest relative sample after the newest sample was moved. */
  private rewriteRel(traj: Trajectory, seg: Segment): void {
    if (seg.ref < 0) return;
    this.writeRel(traj, seg, traj.poolN - 1, traj.n - 1);
  }

  private writeRel(traj: Trajectory, seg: Segment, p: number, i: number): void {
    const eph = this.field.eph;
    const b = seg.ref;
    eph.setTime(traj.t[i]!);
    eph.ensure(b);
    traj.rx[p] = traj.x[i]! - eph.px[b]!;
    traj.ry[p] = traj.y[i]! - eph.py[b]!;
    traj.rvx[p] = traj.vx[i]! - eph.vx[b]!;
    traj.rvy[p] = traj.vy[i]! - eph.vy[b]!;
  }

  /** Radial speed relative to the segment's centre at local sample index `k`. */
  private radialSpeed(traj: Trajectory, seg: Segment, k: number): number {
    if (seg.ref < 0) {
      const i = seg.i0 + k;
      const x = traj.x[i]!;
      const y = traj.y[i]!;
      return (x * traj.vx[i]! + y * traj.vy[i]!) / Math.max(1e-9, Math.hypot(x, y));
    }
    const p = seg.pool + k;
    const x = traj.rx[p]!;
    const y = traj.ry[p]!;
    return (x * traj.rvx[p]! + y * traj.rvy[p]!) / Math.max(1e-9, Math.hypot(x, y));
  }

  private relAngle(traj: Trajectory, seg: Segment, k: number): number {
    if (seg.ref < 0) return Math.atan2(traj.y[seg.i0 + k]!, traj.x[seg.i0 + k]!);
    return Math.atan2(traj.ry[seg.pool + k]!, traj.rx[seg.pool + k]!);
  }

  /** Find the apsis between samples i and i+1 of a segment by bisection on the radial speed. */
  private findApsis(traj: Trajectory, seg: Segment, i: number): Apsis {
    const p = this.scratch;
    let lo = 0;
    let hi = 1;
    traj.relPoint(seg, i, 0, p);
    const sLo = Math.sign(p.x * p.vx + p.y * p.vy);
    for (let k = 0; k < 30; k++) {
      const mid = 0.5 * (lo + hi);
      traj.relPoint(seg, i, mid, p);
      if (Math.sign(p.x * p.vx + p.y * p.vy) === sLo) lo = mid;
      else hi = mid;
    }
    traj.relPoint(seg, i, 0.5 * (lo + hi), p);
    const r = Math.hypot(p.x, p.y);
    // Around a body: the altitude the flight panel shows.  Between the planets: the distance from the centre.
    const radius = seg.ref >= 0 ? contactRadius(this.system.bodies[seg.ref]!) : 0;
    return { t: p.t, r, alt: r - radius, x: p.x, y: p.y, speed: Math.hypot(p.vx, p.vy) };
  }

  /** Close a segment: compute the gravity assist of a completed fly-by. */
  private finishSegment(traj: Trajectory, seg: Segment): void {
    if (seg.ref < 0 || !seg.exits || seg.i0 === 0) return;
    const eIn = this.parentEnergy(traj, seg.ref, seg.i0);
    const eOut = this.parentEnergy(traj, seg.ref, seg.i1);
    if (eOut.speed > 1e-6) seg.assist = (eOut.energy - eIn.energy) / eOut.speed;
  }

  /** Specific orbital energy of sample `i` in the frame one level above body `b`. */
  private parentEnergy(traj: Trajectory, b: number, i: number): { energy: number; speed: number } {
    const eph = this.field.eph;
    const bodies = this.system.bodies;
    const parent = bodies[b]!.kind === 'moon' ? bodies[b]!.parent : -1;
    const x = traj.x[i]!;
    const y = traj.y[i]!;
    eph.setTime(traj.t[i]!);
    if (parent >= 0) {
      eph.ensure(parent);
      const vx = traj.vx[i]! - eph.vx[parent]!;
      const vy = traj.vy[i]! - eph.vy[parent]!;
      const d = Math.hypot(x - eph.px[parent]!, y - eph.py[parent]!);
      const speed = Math.hypot(vx, vy);
      return { energy: 0.5 * speed * speed - bodies[parent]!.gm / d, speed };
    }
    let pot = 0;
    for (const s of this.system.stars) {
      eph.ensure(s);
      pot -= bodies[s]!.gm / Math.hypot(x - eph.px[s]!, y - eph.py[s]!);
    }
    const speed = Math.hypot(traj.vx[i]!, traj.vy[i]!);
    return { energy: 0.5 * speed * speed + pot, speed };
  }

  /** Replace sample `i` by the state at fraction `s` of the step that led to it. */
  private truncate(traj: Trajectory, i: number, s: number): void {
    const p = this.scratch;
    traj.point(i - 1, Math.min(1, Math.max(0, s)), p);
    traj.t[i] = p.t;
    traj.x[i] = p.x;
    traj.y[i] = p.y;
    traj.vx[i] = p.vx;
    traj.vy[i] = p.vy;
  }

  /** Target-relative state of the stepper's current state. */
  private targetRel(
    target: TargetSpec,
    s: { t: number; x: number; y: number; vx: number; vy: number },
  ): { rx: number; ry: number; rvx: number; rvy: number; rv: number; d: number } {
    const eph = this.field.eph;
    const b = target.body;
    eph.setTime(s.t);
    eph.ensure(b);
    let bx = eph.px[b]!;
    let by = eph.py[b]!;
    if (target.angle !== null) {
      const R = this.system.bodies[b]!.radius;
      bx += R * Math.cos(target.angle);
      by += R * Math.sin(target.angle);
    }
    const rx = s.x - bx;
    const ry = s.y - by;
    const rvx = s.vx - eph.vx[b]!;
    const rvy = s.vy - eph.vy[b]!;
    const d = Math.hypot(rx, ry);
    return { rx, ry, rvx, rvy, rv: (rx * rvx + ry * rvy) / Math.max(1e-9, d), d };
  }

  /** Refine the closest approach to the target between samples i and i+1. */
  private findApproach(
    traj: Trajectory,
    target: TargetSpec,
    i: number,
    a: { rx: number; ry: number; rvx: number; rvy: number },
    b: { rx: number; ry: number; rvx: number; rvy: number },
  ): Approach {
    // Bisection on the radial speed of the relative motion, interpolated with
    // a Hermite cubic in the target's frame.
    const h = traj.t[i + 1]! - traj.t[i]!;
    const rel = (s: number, out: PathPoint): void => {
      const s2 = s * s;
      const s3 = s2 * s;
      const h00 = 2 * s3 - 3 * s2 + 1;
      const h10 = (s3 - 2 * s2 + s) * h;
      const h01 = -2 * s3 + 3 * s2;
      const h11 = (s3 - s2) * h;
      out.x = h00 * a.rx + h10 * a.rvx + h01 * b.rx + h11 * b.rvx;
      out.y = h00 * a.ry + h10 * a.rvy + h01 * b.ry + h11 * b.rvy;
      const d00 = (6 * s2 - 6 * s) / h;
      const d10 = 3 * s2 - 4 * s + 1;
      const d11 = 3 * s2 - 2 * s;
      out.vx = d00 * a.rx + d10 * a.rvx - d00 * b.rx + d11 * b.rvx;
      out.vy = d00 * a.ry + d10 * a.rvy - d00 * b.ry + d11 * b.rvy;
    };
    const p = this.scratch;
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 30; k++) {
      const mid = 0.5 * (lo + hi);
      rel(mid, p);
      if (p.x * p.vx + p.y * p.vy < 0) lo = mid;
      else hi = mid;
    }
    const s = 0.5 * (lo + hi);
    rel(s, p);
    const dist = Math.hypot(p.x, p.y);
    const relSpeed = Math.hypot(p.vx, p.vy);
    const ship = this.scratch2;
    traj.point(i, s, ship);
    const R = contactRadius(this.system.bodies[target.body]!);
    return {
      t: ship.t,
      dist,
      alt: target.angle !== null ? dist : dist - R,
      relSpeed,
      sx: ship.x,
      sy: ship.y,
      bx: ship.x - p.x - (target.angle !== null ? R * Math.cos(target.angle) : 0),
      by: ship.y - p.y - (target.angle !== null ? R * Math.sin(target.angle) : 0),
      inSphere: false,
    };
  }

  /**
   * Largest safe next step: the ship must not move more than a fraction of
   * its distance to any body it could hit, must not jump over a sphere of
   * influence, and should not sweep a large angle around the body it is
   * circling (keeps the drawn path smooth).  `planet` is the planet sphere
   * the ship is in, or -1.
   */
  private stepCap(dp: Dp5, planet: number, stepIndex: number): number {
    const eph = this.field.eph;
    const bodies = this.system.bodies;
    eph.setTime(dp.t);
    let cap = 60;
    // A body the ship could hit during the next step.
    const solid = (b: number): void => {
      eph.ensure(b);
      const body = bodies[b]!;
      const d = Math.hypot(dp.x - eph.px[b]!, dp.y - eph.py[b]!);
      const v = Math.max(1e-6, Math.hypot(dp.vx - eph.vx[b]!, dp.vy - eph.vy[b]!));
      this.lastDist[b] = d;
      this.lastSeen[b] = stepIndex;
      const room = Math.max(0.5 * (d - body.radius), 0.25 * body.radius);
      cap = Math.min(cap, room / v, (0.35 * d) / v);
    };
    // A sphere the ship is outside of and should enter gently.
    const sphere = (b: number): boolean => {
      eph.ensure(b);
      const body = bodies[b]!;
      const d = Math.hypot(dp.x - eph.px[b]!, dp.y - eph.py[b]!);
      if (d < body.soiOut) return true;
      const v = Math.max(1e-6, Math.hypot(dp.vx - eph.vx[b]!, dp.vy - eph.vy[b]!));
      cap = Math.min(cap, Math.max(0.5 * (d - body.soiOut), 0.3 * body.soiOut) / v);
      return false;
    };
    for (const s of this.system.stars) solid(s);
    for (const c of this.system.minors) if (sphere(c)) solid(c);
    if (planet >= 0) {
      solid(planet);
      for (const m of bodies[planet]!.children) solid(m);
    } else {
      // At star level, keep steps short relative to the distance to the barycentre.
      const d = Math.hypot(dp.x, dp.y);
      const v = Math.max(1e-6, Math.hypot(dp.vx, dp.vy));
      cap = Math.min(cap, (0.35 * d) / v);
      for (const p of this.system.planets) sphere(p);
    }
    return Math.max(cap, 0.01);
  }

  /**
   * Did the step ending at sample `i` cross a surface?  Checks the end point
   * and three interior points of the step for every body in reach.  On a hit
   * the sample is moved back to the moment of contact.
   */
  private findImpact(
    traj: Trajectory,
    i: number,
    planetBefore: number,
    planetAfter: number,
    stepIndex: number,
    h: number,
  ): Impact | null {
    const bodies = this.system.bodies;
    const eph = this.field.eph;
    const p = this.scratch;
    let hitBody = -1;
    let hitS = 2;

    const test = (b: number): void => {
      const body = bodies[b]!;
      const limit = contactRadius(body);
      eph.setTime(traj.t[i]!);
      eph.ensure(b);
      const d1 = Math.hypot(traj.x[i]! - eph.px[b]!, traj.y[i]! - eph.py[b]!);
      const v = Math.hypot(traj.vx[i]! - eph.vx[b]!, traj.vy[i]! - eph.vy[b]!);
      const d0 = this.lastSeen[b] === stepIndex - 1 ? this.lastDist[b]! : Infinity;
      // Far enough that even a straight dive could not reach the surface.
      if (Math.min(d0, d1) - limit > v * h * 1.5) return;
      let prev = 0;
      for (let k = 1; k <= 4; k++) {
        const s = k / 4;
        if (s >= hitS) break;
        let inside: boolean;
        if (k === 4) inside = d1 < limit;
        else inside = this.distAt(traj, i - 1, s, b) < limit;
        if (inside) {
          // Bisect for the moment of contact between `prev` (outside) and `s`.
          let lo = prev;
          let hi = s;
          for (let it = 0; it < 26; it++) {
            const mid = 0.5 * (lo + hi);
            if (this.distAt(traj, i - 1, mid, b) < limit) hi = mid;
            else lo = mid;
          }
          if (hi < hitS) {
            hitS = hi;
            hitBody = b;
          }
          break;
        }
        prev = s;
      }
    };

    for (const s of this.system.stars) test(s);
    for (const c of this.system.minors) test(c);
    if (planetBefore >= 0) {
      test(planetBefore);
      for (const m of bodies[planetBefore]!.children) test(m);
    }
    if (planetAfter >= 0 && planetAfter !== planetBefore) {
      test(planetAfter);
      for (const m of bodies[planetAfter]!.children) test(m);
    }
    if (hitBody < 0) return null;

    traj.point(i - 1, hitS, p);
    traj.t[i] = p.t;
    traj.x[i] = p.x;
    traj.y[i] = p.y;
    traj.vx[i] = p.vx;
    traj.vy[i] = p.vy;
    eph.setTime(p.t);
    eph.ensure(hitBody);
    const bx = eph.px[hitBody]!;
    const by = eph.py[hitBody]!;
    const rx = p.x - bx;
    const ry = p.y - by;
    const d = Math.hypot(rx, ry);
    const rvx = p.vx - eph.vx[hitBody]!;
    const rvy = p.vy - eph.vy[hitBody]!;
    const nx = rx / d;
    const ny = ry / d;
    return {
      body: hitBody,
      t: p.t,
      x: p.x,
      y: p.y,
      bx,
      by,
      angle: Math.atan2(ry, rx),
      speed: Math.hypot(rvx, rvy),
      vn: -(rvx * nx + rvy * ny),
      vt: -rvx * ny + rvy * nx,
    };
  }

  /** Distance from body `b` to the path at fraction `s` after sample `i`. */
  private distAt(traj: Trajectory, i: number, s: number, b: number): number {
    const p = this.scratch2;
    traj.point(i, s, p);
    const eph = this.field.eph;
    eph.setTime(p.t);
    eph.ensure(b);
    return Math.hypot(p.x - eph.px[b]!, p.y - eph.py[b]!);
  }
}
