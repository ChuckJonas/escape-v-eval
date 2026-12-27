/**
 * Star system data model and ephemeris.
 *
 * Bodies move "on rails": every body follows an exact Kepler orbit around its
 * parent (or around the system barycentre), so its position is an analytic
 * function of time.  That is what lets the guidance predict the future
 * exactly: the predictor asks the same ephemeris the simulation uses.
 *
 * All quantities are SI-like: metres, seconds, m/s, m/s².  The scale is a toy
 * one (a planet is a hundred-odd metres across), which keeps everything close
 * together and fast without changing any of the orbital mechanics.
 */

import { TAU, wrapPi } from '../core/math';
import { SHIP_CONTACT } from './constants';

/**
 * star:   pulls everywhere.
 * planet: pulls everywhere and owns a tide-free sphere of influence.
 * moon:   orbits a planet; pulls only inside its own sphere.
 * minor:  a small body on its own orbit around the star (a comet); pulls only inside its own sphere.
 */
export type BodyKind = 'star' | 'planet' | 'moon' | 'minor';

export type BodyClass =
  | 'yellow' // sun-like star
  | 'red' // red dwarf: dim, close-in planets, flares
  | 'blue' // blue giant: huge heat zone, heavy
  | 'white' // white dwarf: tiny and dense
  | 'neutron' // pulsar: radiation
  | 'hole' // black hole
  | 'rock'
  | 'desert'
  | 'ocean'
  | 'ice'
  | 'lava'
  | 'gas'
  | 'comet';

/** A Kepler orbit around the parent body (or around the barycentre). */
export interface Orbit {
  /** Semi-major axis. */
  a: number;
  /** Eccentricity, 0 <= e < 1. */
  e: number;
  /** Direction of periapsis, radians. */
  argPeri: number;
  /** Mean anomaly at t = 0. */
  m0: number;
  /** Mean motion in rad/s. Negative for a clockwise (retrograde) orbit. */
  n: number;
}

export interface Atmosphere {
  /** Height of the top of the atmosphere above the surface. */
  height: number;
  /** Density at the surface (arbitrary units; drag = dragK * rho * v²). */
  rho0: number;
  /** Exponential scale height. */
  scaleH: number;
  /** A fuel scoop can harvest this atmosphere (gas giants). */
  scoopable: boolean;
  color: string;
}

/** Air density at height `h` above the surface: exponential, and exactly zero at the top. */
/**
 * Distance from the centre of `body` at which the ship touches it: its feet
 * on the ground of a world, its hull at the surface of anything else.  Every
 * altitude the pilot is shown counts from here, so that it reads 0 on the ground.
 */
export function contactRadius(body: Body): number {
  return body.radius + (body.landable ? SHIP_CONTACT : 0);
}

export function airDensity(air: Atmosphere, h: number): number {
  if (h >= air.height) return 0;
  const cut = Math.exp(-air.height / air.scaleH);
  const e = h <= 0 ? 1 : Math.exp(-h / air.scaleH);
  return (air.rho0 * (e - cut)) / (1 - cut);
}

/** A debris ring around a body, or a belt around the barycentre. */
export interface DebrisZone {
  inner: number;
  outer: number;
  /** Expected hits per second at 100 m/s relative to the local circular flow. */
  density: number;
  /** +1 counter-clockwise, -1 clockwise. */
  dir: number;
}

/** A radiation belt around a body. */
export interface RadiationBelt {
  inner: number;
  outer: number;
  /** Hull points per second at the middle of the belt, for an unshielded ship. */
  strength: number;
}

export interface Station {
  name: string;
  /** Where the port sits on the surface: angle from the body centre. */
  angle: number;
  fuel: boolean;
  repair: boolean;
  shipyard: boolean;
  /** 0..n: decides how good the shipyard stock is. */
  tier: number;
  /** Price multiplier (remote stations charge more). */
  priceMul: number;
  keeper: string;
  greeting: string;
}

/** Colours the renderer uses for a body. */
export interface BodyLook {
  fill: string;
  shade: string;
  detail: string;
  glow: string;
  /** Number of cloud bands (gas giants) or surface marks. */
  marks: number;
}

export interface Body {
  index: number;
  name: string;
  kind: BodyKind;
  cls: BodyClass;
  /** Index of the body this one orbits, or -1 for the system barycentre. */
  parent: number;
  /** Gravitational parameter G*M in m³/s². */
  gm: number;
  /** Surface radius (cloud deck for gas giants, horizon for black holes). */
  radius: number;
  orbit: Orbit | null;
  /** Inside this radius the outside universe is felt as a uniform pull (tide-free). */
  soiIn: number;
  /** Outside this radius gravity is plain superposition. 0 for stars. */
  soiOut: number;
  children: number[];
  /** False: touching the surface destroys the ship (stars, gas giants). */
  landable: boolean;
  atmosphere: Atmosphere | null;
  ring: DebrisZone | null;
  radBelt: RadiationBelt | null;
  /** Stars only: distance at which an unshielded hull starts to burn. */
  heatRadius: number;
  station: Station | null;
  look: BodyLook;
  seed: number;
}

/** A way out of the system: cross the fold limit near this bearing. */
export interface Route {
  /** Galaxy node id of the destination. */
  to: string;
  /** Direction of the destination, radians. */
  bearing: number;
  /** True for the route back towards home. */
  back: boolean;
}

/** Periodic stellar flares (red dwarfs): heat multiplies during a flare. */
export interface FlareSchedule {
  period: number;
  duration: number;
  phase: number;
  /** Heat flux multiplier at the peak. */
  power: number;
}

export interface StarSystem {
  id: string;
  name: string;
  seed: number;
  /** Jumps from the home system. */
  depth: number;
  /** Parents always come before their children. */
  bodies: Body[];
  stars: number[];
  /** Planets: bodies with a full sphere of influence around the barycentre or a star. */
  planets: number[];
  /** Small bodies on their own orbits (comets). */
  minors: number[];
  belts: DebrisZone[];
  /** Radius of the fold limit: cross it at escape velocity to jump. */
  foldRadius: number;
  routes: Route[];
  flare: FlareSchedule | null;
  /** Short tags for the map: "binary", "flares", "radiation" ... */
  traits: string[];
}

/** Sphere-of-influence sizes as multiples of the Hill radius. */
export const SOI_IN_FACTOR = 0.9;
export const SOI_OUT_FACTOR = 1.3;



/** Solve Kepler's equation M = E - e sin E. */
export function solveKepler(meanAnomaly: number, e: number): number {
  if (e === 0) return meanAnomaly;
  const M = wrapPi(meanAnomaly);
  let E = M + e * Math.sin(M) * (1 + e * Math.cos(M));
  for (let i = 0; i < 16; i++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-13) break;
  }
  return E;
}

export function orbitPeriod(o: Orbit): number {
  return TAU / Math.abs(o.n);
}

/** Mean motion of a circular or elliptic orbit with semi-major axis `a` around `gm`. */
export function meanMotion(gm: number, a: number): number {
  return Math.sqrt(gm / (a * a * a));
}

/**
 * Positions and velocities of every body at one instant.
 *
 * Evaluation is lazy and cached per body, because the gravity field usually
 * needs only the stars, the planets and the moons of one planet.
 */
export class Ephemeris {
  readonly px: Float64Array;
  readonly py: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  private readonly stamp: Int32Array;
  private current = 1;
  private time = NaN;

  // Orbit constants unpacked into flat arrays for the hot loop.
  private readonly parent: Int32Array;
  private readonly a: Float64Array;
  private readonly b: Float64Array;
  private readonly e: Float64Array;
  private readonly m0: Float64Array;
  private readonly n: Float64Array;
  private readonly cw: Float64Array;
  private readonly sw: Float64Array;

  constructor(readonly system: StarSystem) {
    const count = system.bodies.length;
    this.px = new Float64Array(count);
    this.py = new Float64Array(count);
    this.vx = new Float64Array(count);
    this.vy = new Float64Array(count);
    this.stamp = new Int32Array(count);
    this.parent = new Int32Array(count);
    this.a = new Float64Array(count);
    this.b = new Float64Array(count);
    this.e = new Float64Array(count);
    this.m0 = new Float64Array(count);
    this.n = new Float64Array(count);
    this.cw = new Float64Array(count);
    this.sw = new Float64Array(count);
    for (const body of system.bodies) {
      const i = body.index;
      this.parent[i] = body.parent;
      const o = body.orbit;
      if (o) {
        this.a[i] = o.a;
        this.b[i] = o.a * Math.sqrt(1 - o.e * o.e);
        this.e[i] = o.e;
        this.m0[i] = o.m0;
        this.n[i] = o.n;
        this.cw[i] = Math.cos(o.argPeri);
        this.sw[i] = Math.sin(o.argPeri);
      }
    }
  }

  get t(): number {
    return this.time;
  }

  /** Select the instant. Nothing is computed until `ensure` is called. */
  setTime(t: number): void {
    if (t !== this.time) {
      this.time = t;
      this.current++;
    }
  }

  /** Make sure body `i` (and its parents) are computed for the current time. */
  ensure(i: number): void {
    if (this.stamp[i] === this.current) return;
    this.stamp[i] = this.current;
    const a = this.a[i]!;
    if (a === 0) {
      // A lone star sits at the barycentre.
      this.px[i] = 0;
      this.py[i] = 0;
      this.vx[i] = 0;
      this.vy[i] = 0;
      return;
    }
    const e = this.e[i]!;
    const n = this.n[i]!;
    const E = solveKepler(this.m0[i]! + n * this.time, e);
    const cosE = Math.cos(E);
    const sinE = Math.sin(E);
    const b = this.b[i]!;
    const xo = a * (cosE - e);
    const yo = b * sinE;
    const eDot = n / (1 - e * cosE);
    const vxo = -a * sinE * eDot;
    const vyo = b * cosE * eDot;
    const cw = this.cw[i]!;
    const sw = this.sw[i]!;
    let x = cw * xo - sw * yo;
    let y = sw * xo + cw * yo;
    let vx = cw * vxo - sw * vyo;
    let vy = sw * vxo + cw * vyo;
    const p = this.parent[i]!;
    if (p >= 0) {
      this.ensure(p);
      x += this.px[p]!;
      y += this.py[p]!;
      vx += this.vx[p]!;
      vy += this.vy[p]!;
    }
    this.px[i] = x;
    this.py[i] = y;
    this.vx[i] = vx;
    this.vy[i] = vy;
  }

  /** Compute every body. Use for rendering and game logic, not in hot loops. */
  all(t: number): this {
    this.setTime(t);
    for (let i = 0; i < this.px.length; i++) this.ensure(i);
    return this;
  }
}

/** Position of a point on a body's orbit at a given true anomaly-like parameter (for drawing). */
export function orbitPoint(o: Orbit, eccentricAnomaly: number, out: { x: number; y: number }): void {
  const b = o.a * Math.sqrt(1 - o.e * o.e);
  const xo = o.a * (Math.cos(eccentricAnomaly) - o.e);
  const yo = b * Math.sin(eccentricAnomaly);
  const cw = Math.cos(o.argPeri);
  const sw = Math.sin(o.argPeri);
  out.x = cw * xo - sw * yo;
  out.y = sw * xo + cw * yo;
}

/** Hill radius of a body of gravitational parameter `gm` orbiting `gmParent` with periapsis `rp`. */
export function hillRadius(gm: number, gmParent: number, rp: number): number {
  return rp * Math.cbrt(gm / (3 * gmParent));
}

export function surfaceGravity(body: Body): number {
  return body.gm / (body.radius * body.radius);
}

export function escapeSpeed(body: Body, r: number = body.radius): number {
  return Math.sqrt((2 * body.gm) / r);
}

export function circularSpeed(body: Body, r: number): number {
  return Math.sqrt(body.gm / r);
}
