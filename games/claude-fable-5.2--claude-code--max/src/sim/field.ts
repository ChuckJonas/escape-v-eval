/**
 * The force field the ship flies through: gravity and atmospheric drag.
 *
 * Stars and planets pull on the ship everywhere, as a plain Newtonian sum.
 * Two tuned elements keep the toy scale playable and orbits trustworthy:
 *
 * 1. Tide-free spheres.  Inside a body's sphere of influence the rest of the
 *    universe is felt as a uniform pull: it is evaluated at the body's centre
 *    instead of at the ship, so the ship is carried along with the body and
 *    tidal forces vanish.  Close orbits are therefore exact Kepler ellipses
 *    that never decay, however fast the planet swings around its star.
 *    Between the inner and the outer sphere radius the field blends smoothly
 *    into plain superposition, so nothing is ever discontinuous:
 *
 *        planet sphere:  a = g_planet(x) + (1 - w) * A_planet + w * outer(x)
 *
 *    A_planet is the acceleration of the planet along its rail, outer(x) is
 *    the pull of everything else at the ship, and w runs 0 -> 1 across the
 *    blend shell.
 *
 * 2. Moons are local.  A moon pulls only inside its own sphere, and its pull
 *    fades out across its blend shell:
 *
 *        moon sphere:    a = (1 - w) * (g_moon(x) + A_moon) + w * a_planet_level
 *
 *    Outside the moon spheres a ship around a planet feels that planet alone,
 *    so a parking orbit keeps its shape for ever instead of breathing with
 *    every pass of a moon.  Comets are local in the same way.
 *
 * The simulation and the trajectory predictor both call this one function,
 * which is why a coasting ship follows its predicted path.
 */

import { smooth01 } from '../core/math';
import { Ephemeris, type StarSystem } from './system';

/** Fraction of a black hole's horizon radius used as the Paczynski-Wiita radius. */
export const HOLE_PW_FRACTION = 0.6;

export class Field {
  readonly eph: Ephemeris;

  /** Acceleration from the last evaluation. */
  ax = 0;
  ay = 0;
  /** Planet-level body whose sphere contains the point (-1: none). */
  planet = -1;
  /** Moon whose sphere contains the point (-1: none). */
  moon = -1;
  /** Minor body (comet) whose sphere contains the point (-1: none). */
  minor = -1;
  /** Atmospheric density at the point, and the body it belongs to. */
  rho = 0;
  atmoBody = -1;
  /**
   * Drogue chute: extra drag factor at low speed (0 = no chute fitted).  It is
   * part of the field so that the predictor and the simulation agree on it.
   */
  chute = 0;

  private readonly stars: Int32Array;
  private readonly planets: Int32Array;
  private readonly minors: Int32Array;
  private readonly children: Int32Array[];
  private readonly parent: Int32Array;
  private readonly gm: Float64Array;
  private readonly gmOrbit: Float64Array;
  private readonly soiIn: Float64Array;
  private readonly soiOut: Float64Array;
  private readonly radius: Float64Array;
  /** Pseudo-Newtonian (Paczynski-Wiita) radius: non-zero only for black holes. */
  private readonly pw: Float64Array;
  private readonly atmoH: Float64Array;
  private readonly atmoRho0: Float64Array;
  private readonly atmoScale: Float64Array;
  private readonly atmoCut: Float64Array;

  // Scratch for rail accelerations.
  private rx = 0;
  private ry = 0;

  constructor(readonly system: StarSystem) {
    this.eph = new Ephemeris(system);
    const count = system.bodies.length;
    this.stars = Int32Array.from(system.stars);
    this.planets = Int32Array.from(system.planets);
    this.minors = Int32Array.from(system.minors);
    this.children = system.bodies.map((b) => Int32Array.from(b.children));
    this.parent = new Int32Array(count);
    this.gm = new Float64Array(count);
    this.gmOrbit = new Float64Array(count);
    this.soiIn = new Float64Array(count);
    this.soiOut = new Float64Array(count);
    this.radius = new Float64Array(count);
    this.pw = new Float64Array(count);
    this.atmoH = new Float64Array(count);
    this.atmoRho0 = new Float64Array(count);
    this.atmoScale = new Float64Array(count);
    this.atmoCut = new Float64Array(count);
    for (const b of system.bodies) {
      const i = b.index;
      this.parent[i] = b.parent;
      this.gm[i] = b.gm;
      this.gmOrbit[i] = b.orbit ? b.orbit.n * b.orbit.n * b.orbit.a * b.orbit.a * b.orbit.a : 0;
      this.soiIn[i] = b.soiIn;
      this.soiOut[i] = b.soiOut;
      this.radius[i] = b.radius;
      this.pw[i] = b.cls === 'hole' ? b.radius * HOLE_PW_FRACTION : 0;
      if (b.atmosphere) {
        this.atmoH[i] = b.atmosphere.height;
        this.atmoRho0[i] = b.atmosphere.rho0;
        this.atmoScale[i] = b.atmosphere.scaleH;
        this.atmoCut[i] = Math.exp(-b.atmosphere.height / b.atmosphere.scaleH);
      }
    }
  }

  /** The innermost sphere of influence the last evaluated point is in (-1: none, star level). */
  get sphere(): number {
    return this.minor >= 0 ? this.minor : this.moon >= 0 ? this.moon : this.planet;
  }

  /** Acceleration of body `i` along its rail, into (rx, ry). */
  private railAccel(i: number): void {
    const eph = this.eph;
    let ax = 0;
    let ay = 0;
    let b = i;
    while (b >= 0) {
      const k = this.gmOrbit[b]!;
      const p = this.parent[b]!;
      if (k > 0) {
        let dx = eph.px[b]!;
        let dy = eph.py[b]!;
        if (p >= 0) {
          dx -= eph.px[p]!;
          dy -= eph.py[p]!;
        }
        const d2 = dx * dx + dy * dy;
        const inv = k / (d2 * Math.sqrt(d2));
        ax -= dx * inv;
        ay -= dy * inv;
      }
      b = p;
    }
    this.rx = ax;
    this.ry = ay;
  }

  /** Gravitational acceleration at (x, y) at time t. Sets ax, ay, planet, moon. */
  gravity(t: number, x: number, y: number): void {
    const eph = this.eph;
    eph.setTime(t);
    const gm = this.gm;
    const px = eph.px;
    const py = eph.py;
    let ax = 0;
    let ay = 0;

    const stars = this.stars;
    for (let k = 0; k < stars.length; k++) {
      const s = stars[k]!;
      eph.ensure(s);
      const dx = x - px[s]!;
      const dy = y - py[s]!;
      const d2 = dx * dx + dy * dy;
      const d = Math.sqrt(d2);
      const pw = this.pw[s]!;
      let inv: number;
      if (pw > 0) {
        // Black hole: stronger than Newton close in, which makes orbits precess.
        const dd = Math.max(d - pw, pw * 0.05);
        inv = gm[s]! / (dd * dd * d);
      } else {
        inv = gm[s]! / (d2 * d);
      }
      ax -= dx * inv;
      ay -= dy * inv;
    }

    // Planets: superposition, except for the one whose sphere we are in.
    let P = -1;
    let pdx = 0;
    let pdy = 0;
    let pd2 = 0;
    const planets = this.planets;
    for (let k = 0; k < planets.length; k++) {
      const p = planets[k]!;
      eph.ensure(p);
      const dx = x - px[p]!;
      const dy = y - py[p]!;
      const d2 = dx * dx + dy * dy;
      const so = this.soiOut[p]!;
      if (d2 < so * so) {
        P = p;
        pdx = dx;
        pdy = dy;
        pd2 = d2;
        continue;
      }
      const inv = gm[p]! / (d2 * Math.sqrt(d2));
      ax -= dx * inv;
      ay -= dy * inv;
    }

    this.planet = P;
    this.moon = -1;
    this.minor = -1;
    let fx = ax;
    let fy = ay;

    if (P >= 0) {
      // Inside planet P's sphere: P pulls directly, the outside field is blended
      // towards a uniform pull (the planet's own acceleration along its rail).
      const pd = Math.sqrt(pd2);
      const pinv = gm[P]! / (pd2 * pd);
      this.railAccel(P);
      const wP = smooth01((pd - this.soiIn[P]!) / (this.soiOut[P]! - this.soiIn[P]!));
      fx = -pdx * pinv + (1 - wP) * this.rx + wP * ax;
      fy = -pdy * pinv + (1 - wP) * this.ry + wP * ay;

      // A moon takes over inside its own sphere.
      const kids = this.children[P]!;
      for (let j = 0; j < kids.length; j++) {
        const m = kids[j]!;
        if (this.local(m, x, y, fx, fy)) {
          this.moon = m;
          fx = this.ax;
          fy = this.ay;
          break;
        }
      }
    }

    // So does a comet, wherever it happens to be.
    const minors = this.minors;
    for (let k = 0; k < minors.length; k++) {
      const c = minors[k]!;
      if (this.local(c, x, y, fx, fy)) {
        this.minor = c;
        fx = this.ax;
        fy = this.ay;
        break;
      }
    }
    this.ax = fx;
    this.ay = fy;
  }

  /**
   * Local body `b` (moon or comet): if (x, y) is inside its sphere, blend the
   * surrounding field (fx, fy) into the body's own two-body field, store the
   * result in (ax, ay) and return true.
   */
  private local(b: number, x: number, y: number, fx: number, fy: number): boolean {
    const eph = this.eph;
    eph.ensure(b);
    const dx = x - eph.px[b]!;
    const dy = y - eph.py[b]!;
    const d2 = dx * dx + dy * dy;
    const so = this.soiOut[b]!;
    if (d2 >= so * so) return false;
    const d = Math.sqrt(d2);
    const inv = this.gm[b]! / (d2 * d);
    this.railAccel(b);
    const w = smooth01((d - this.soiIn[b]!) / (so - this.soiIn[b]!));
    this.ax = (1 - w) * (-dx * inv + this.rx) + w * fx;
    this.ay = (1 - w) * (-dy * inv + this.ry) + w * fy;
    return true;
  }

  /** Atmospheric density at altitude `h` above body `i`. */
  density(i: number, h: number): number {
    const top = this.atmoH[i]!;
    if (top === 0 || h >= top) return 0;
    const cut = this.atmoCut[i]!;
    const e = h <= 0 ? 1 : Math.exp(-h / this.atmoScale[i]!);
    return (this.atmoRho0[i]! * (e - cut)) / (1 - cut);
  }

  /**
   * Gravity plus drag for a body moving at (vx, vy).
   * `dragK` is the ship's drag coefficient; drag = dragK * rho * |v_rel| * v_rel.
   */
  accel(t: number, x: number, y: number, vx: number, vy: number, dragK: number): void {
    this.gravity(t, x, y);
    this.rho = 0;
    this.atmoBody = -1;
    // Only the body whose sphere we are in can have air around us.
    const b = this.minor >= 0 ? this.minor : this.moon >= 0 ? this.moon : this.planet;
    if (b < 0 || this.atmoH[b] === 0) return;
    const eph = this.eph;
    const dx = x - eph.px[b]!;
    const dy = y - eph.py[b]!;
    const h = Math.sqrt(dx * dx + dy * dy) - this.radius[b]!;
    const rho = this.density(b, h);
    if (rho <= 0) return;
    this.rho = rho;
    this.atmoBody = b;
    const rvx = vx - eph.vx[b]!;
    const rvy = vy - eph.vy[b]!;
    const v = Math.sqrt(rvx * rvx + rvy * rvy);
    let k = dragK * rho * v;
    if (this.chute > 0) {
      const sink = -(rvx * dx + rvy * dy) / (h + this.radius[b]!);
      k *= 1 + this.chute * chuteOpen(v, sink);
    }
    this.ax -= k * rvx;
    this.ay -= k * rvy;
  }
}

/** The drogue chute is fully open below this airspeed and closed above speed + band. */
export const CHUTE_OPEN_SPEED = 45;
export const CHUTE_OPEN_BAND = 25;
/** ...and only while the ship sinks: fully open when it sinks faster than this, m/s. */
export const CHUTE_OPEN_SINK = 3;

/**
 * How far the drogue chute is open (0..1) at airspeed `v` and sink rate `sink`
 * (m/s towards the ground).  It opens by itself when the ship comes down
 * slowly enough not to tear it off, and never on the way up.
 */
export function chuteOpen(v: number, sink: number): number {
  return (1 - smooth01((v - CHUTE_OPEN_SPEED) / CHUTE_OPEN_BAND)) * smooth01(sink / CHUTE_OPEN_SINK);
}
