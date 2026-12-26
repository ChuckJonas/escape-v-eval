/**
 * The laws of motion: gravity, drag, and stellar currents, and the integrator
 * that moves a craft through them. The flying ship and every predicted path
 * use this same code, so a prediction is exactly what will happen.
 */
import { smoothstep, type Motion } from '../core/math.ts';
import type { Body, Lane, Rock, StarSystem } from '../universe/types.ts';
import type { Universe } from '../universe/universe.ts';
import { Ephemeris, groundHeight, maxGround } from './ephemeris.ts';
import { DRAG, SECTOR, SHIELD_FULL, SHIP_FOOT } from './tuning.ts';

const LANE_CRUISE = 1750;
/** A current this long has room for the full speed. Shorter ones are slower, so that they let every ship out gently. */
const LANE_FULL_LENGTH = 25_000;
const LANE_EXIT_SPEED = 150;
const LANE_MAX_PUSH = 380;
/** A moon's pull ends at this many zone radii. */
const MOON_REACH = 1.9;

/** Share of the outside pull that a body's own motion replaces at distance `d`. */
const shielding = (body: Body, d: number): number => 1 - smoothstep(SHIELD_FULL * body.zone, body.zone, d);

export function airDensity(body: Body, altitude: number): number {
  const air = body.air;
  if (!air || altitude >= air.height) return 0;
  const f = 1 - Math.max(altitude, 0) / air.height;
  return air.density * f * f;
}

export function insideLane(lane: Lane, x: number, y: number): boolean {
  const dx = x - lane.from.x;
  const dy = y - lane.from.y;
  const along = dx * lane.ux + dy * lane.uy;
  const across = -dx * lane.uy + dy * lane.ux;
  return along > 0 && along < lane.length && Math.abs(across) < lane.radius;
}

export interface Contact {
  body: Body | null;
  /** Height of the ship's feet above the ground. Negative means contact. */
  altitude: number;
}

export class Flow {
  readonly universe: Universe;
  /** Results of the last `accelerate` call. */
  ax = 0;
  ay = 0;
  /** Strongest gravity gradient (1/s²). Sets how fine the integrator must step. */
  gradient = 0;
  /** Lane the craft is in, if any. */
  lane: Lane | null = null;
  /** The course plotter blunts the gravity of its target, so it can aim at the centre. */
  softened: Body | null = null;
  private current: StarSystem;
  private e0 = new Ephemeris();
  private eMid = new Ephemeris();
  private e1 = new Ephemeris();

  constructor(universe: Universe) {
    this.universe = universe;
    this.current = universe.system(0, 0);
  }

  locate(x: number, y: number): StarSystem {
    const s = this.current;
    if (Math.abs(x - s.i * SECTOR) <= SECTOR / 2 && Math.abs(y - s.j * SECTOR) <= SECTOR / 2) return s;
    return (this.current = this.universe.systemAt(x, y));
  }

  /** Acceleration of a coasting craft. Leaves the result in `ax`, `ay`. */
  accelerate(system: StarSystem, eph: Ephemeris, x: number, y: number, vx: number, vy: number): void {
    this.ax = 0;
    this.ay = 0;
    this.gradient = 1e-6;
    this.lane = null;

    const cx = x - system.x;
    const cy = y - system.y;
    const fromCentre = Math.sqrt(cx * cx + cy * cy);
    // Between the stars space is flat. The pull fades out before the border.
    const reach = 1 - smoothstep(system.edge * 1.06, system.edge * 1.3, fromCentre);
    if (reach > 0) {
      for (const star of system.stars) this.pull(star, eph, x, y, reach);
      this.addPlanets(system, eph, x, y, vx, vy, reach);
    }
    if (fromCentre > system.edge * 0.9) {
      for (const lane of system.lanes) this.addLane(lane, x, y, vx, vy);
    }
  }

  private pull(body: Body, eph: Ephemeris, x: number, y: number, share: number): void {
    const dx = eph.x[body.index]! - x;
    const dy = eph.y[body.index]! - y;
    const core = body.radius * (body === this.softened ? 1.6 : 0.5);
    const d2 = Math.max(dx * dx + dy * dy, core * core);
    const d = Math.sqrt(d2);
    const g = (body.mu * share) / (d2 * d);
    this.ax += g * dx;
    this.ay += g * dy;
    if (g > this.gradient) this.gradient = g;
  }

  /** Replaces the outside pull by the body's own acceleration, close to the body. */
  private shield(body: Body, eph: Ephemeris, d: number): void {
    const f = shielding(body, d);
    this.ax += (eph.ax[body.index]! - this.ax) * f;
    this.ay += (eph.ay[body.index]! - this.ay) * f;
  }

  private addPlanets(system: StarSystem, eph: Ephemeris, x: number, y: number, vx: number, vy: number, reach: number): void {
    let host: Body | null = null;
    let hostDistance = 0;
    let comet: Body | null = null;
    let cometDistance = 0;
    for (const planet of system.planets) {
      const d = Math.hypot(eph.x[planet.index]! - x, eph.y[planet.index]! - y);
      if (d >= planet.zone) this.pull(planet, eph, x, y, reach);
      else if (planet.kind === 'comet') {
        comet = planet;
        cometDistance = d;
      } else {
        // The zones of planets never overlap.
        host = planet;
        hostDistance = d;
      }
    }
    // A comet can cross the zone of a planet. It must not sweep up what circles
    // there, so it leads only in open space, and elsewhere counts as an outside pull.
    if (comet && !host) this.shield(comet, eph, cometDistance);
    if (comet) this.pull(comet, eph, x, y, reach);
    if (host) this.addHost(host, hostDistance, eph, x, y, vx, vy, reach);
  }

  /** The planet whose zone the craft is in, with its moons and its air. */
  private addHost(host: Body, distance: number, eph: Ephemeris, x: number, y: number, vx: number, vy: number, reach: number): void {
    this.shield(host, eph, distance);
    this.pull(host, eph, x, y, reach);
    let nearMoon: Body | null = null;
    let moonDistance = 0;
    for (const moon of host.moons) {
      const d = Math.hypot(eph.x[moon.index]! - x, eph.y[moon.index]! - y);
      if (d < moon.zone) {
        nearMoon = moon;
        moonDistance = d;
      } else {
        // The planet runs on rails and does not answer a moon's pull, so that
        // pull must fade with distance or it would stir every orbit below.
        const share = 1 - smoothstep(moon.zone, moon.zone * MOON_REACH, d);
        if (share > 0) this.pull(moon, eph, x, y, share);
      }
    }
    if (nearMoon) {
      this.shield(nearMoon, eph, moonDistance);
      this.pull(nearMoon, eph, x, y, 1);
    }
    if (host.air) this.addDrag(host, eph, x, y, vx, vy, distance);
  }

  private addDrag(body: Body, eph: Ephemeris, x: number, y: number, vx: number, vy: number, d: number): void {
    const density = airDensity(body, d - body.radius);
    if (density <= 0) return;
    const k = body.index;
    const rx = vx - eph.vx[k]! + body.spin * (y - eph.y[k]!);
    const ry = vy - eph.vy[k]! - body.spin * (x - eph.x[k]!);
    const drag = DRAG * density * Math.sqrt(rx * rx + ry * ry);
    this.ax -= drag * rx;
    this.ay -= drag * ry;
    // The rate of the slow-down also limits the step.
    this.gradient = Math.max(this.gradient, drag * drag);
  }

  /** A current strengthens motion along its axis, in the direction the craft already has. */
  private addLane(lane: Lane, x: number, y: number, vx: number, vy: number): void {
    const dx = x - lane.from.x;
    const dy = y - lane.from.y;
    const along = dx * lane.ux + dy * lane.uy;
    if (along <= 0 || along >= lane.length) return;
    const across = -dx * lane.uy + dy * lane.ux;
    if (Math.abs(across) >= lane.radius) return;

    const hold = 1 - smoothstep(lane.radius * 0.6, lane.radius, Math.abs(across));
    const f = along / lane.length;
    // The river slows down well before its mouth.
    const bump = smoothstep(0, 0.26, f) * (1 - smoothstep(0.66, 0.93, f));
    const vAlong = vx * lane.ux + vy * lane.uy;
    const vAcross = -vx * lane.uy + vy * lane.ux;
    const cruise = LANE_CRUISE * Math.min(1, Math.sqrt(lane.length / LANE_FULL_LENGTH));
    const wanted = (LANE_EXIT_SPEED + (cruise - LANE_EXIT_SPEED) * bump) * Math.tanh(vAlong / 18);
    const ends = smoothstep(0, 400, Math.min(along, lane.length - along));
    const push = Math.max(-LANE_MAX_PUSH, Math.min(LANE_MAX_PUSH, (wanted - vAlong) * 1.8)) * hold * ends;
    const centre = (-0.35 * across - 0.9 * vAcross) * hold * ends;
    this.ax += push * lane.ux - centre * lane.uy;
    this.ay += push * lane.uy + centre * lane.ux;
    this.gradient = Math.max(this.gradient, 1.2);
    this.lane = lane;
  }

  /**
   * One Runge-Kutta 4 step of length `h`. `tx`, `ty` is the engine's
   * acceleration, constant during the step. Updates `s` in place.
   */
  step(s: Motion, t: number, h: number, tx = 0, ty = 0): StarSystem {
    const system = this.locate(s.x, s.y);
    if (this.e1.t === t && this.e1.system === system) {
      const swap = this.e0;
      this.e0 = this.e1;
      this.e1 = swap;
    }
    const e0 = this.e0.compute(system, t);
    const eMid = this.eMid.compute(system, t + h / 2);
    const e1 = this.e1.compute(system, t + h);
    const { x, y, vx, vy } = s;

    this.accelerate(system, e0, x, y, vx, vy);
    const a1x = this.ax + tx;
    const a1y = this.ay + ty;
    const v2x = vx + (a1x * h) / 2;
    const v2y = vy + (a1y * h) / 2;
    this.accelerate(system, eMid, x + (vx * h) / 2, y + (vy * h) / 2, v2x, v2y);
    const a2x = this.ax + tx;
    const a2y = this.ay + ty;
    const v3x = vx + (a2x * h) / 2;
    const v3y = vy + (a2y * h) / 2;
    this.accelerate(system, eMid, x + (v2x * h) / 2, y + (v2y * h) / 2, v3x, v3y);
    const a3x = this.ax + tx;
    const a3y = this.ay + ty;
    const v4x = vx + a3x * h;
    const v4y = vy + a3y * h;
    this.accelerate(system, e1, x + v3x * h, y + v3y * h, v4x, v4y);
    const a4x = this.ax + tx;
    const a4y = this.ay + ty;

    s.x = x + (h / 6) * (vx + 2 * v2x + 2 * v3x + v4x);
    s.y = y + (h / 6) * (vy + 2 * v2y + 2 * v3y + v4y);
    s.vx = vx + (h / 6) * (a1x + 2 * a2x + 2 * a3x + a4x);
    s.vy = vy + (h / 6) * (a1y + 2 * a2y + 2 * a3y + a4y);
    return system;
  }

  /** Body positions at the end of the last step. */
  get after(): Ephemeris {
    return this.e1;
  }
}

/** The body whose surface is nearest, and the height above its ground. */
export function nearestSurface(system: StarSystem, eph: Ephemeris, x: number, y: number, out: Contact): Contact {
  out.body = null;
  out.altitude = Infinity;
  for (const body of system.bodies) {
    const dx = x - eph.x[body.index]!;
    const dy = y - eph.y[body.index]!;
    let altitude = Math.sqrt(dx * dx + dy * dy) - body.radius - SHIP_FOOT;
    if (altitude < maxGround(body) + 1) altitude -= groundHeight(body, Math.atan2(dy, dx), eph.t);
    if (altitude < out.altitude) {
      out.altitude = altitude;
      out.body = body;
    }
  }
  return out;
}

const ROCK_MARGIN = 6;

/** True within `margin` of a debris belt. */
export function nearBelt(system: StarSystem, eph: Ephemeris, at: { x: number; y: number }, margin: number): boolean {
  for (const belt of system.belts) {
    const hx = belt.host ? eph.x[belt.host.index]! : system.x;
    const hy = belt.host ? eph.y[belt.host.index]! : system.y;
    const r = Math.hypot(at.x - hx, at.y - hy);
    if (r > belt.inner - margin && r < belt.outer + margin) return true;
  }
  return false;
}

export interface RockHit {
  rock: Rock;
  /** Rock position and velocity at the moment of the hit. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Seconds before the end of the step. */
  back: number;
}

/** Finds a rock that the craft touched during the last `h` seconds. */
export function hitRock(system: StarSystem, eph: Ephemeris, s: Motion, h: number): RockHit | null {
  for (const belt of system.belts) {
    const k = belt.host ? belt.host.index : -1;
    const hx = k < 0 ? system.x : eph.x[k]!;
    const hy = k < 0 ? system.y : eph.y[k]!;
    const hvx = k < 0 ? 0 : eph.vx[k]!;
    const hvy = k < 0 ? 0 : eph.vy[k]!;
    const r = Math.hypot(s.x - hx, s.y - hy);
    const travel = Math.hypot(s.vx - hvx, s.vy - hvy) * h;
    if (r < belt.inner - 40 - travel || r > belt.outer + 40 + travel) continue;
    for (const rock of belt.rocks) {
      const reach = rock.size + ROCK_MARGIN;
      if (Math.abs(r - rock.orbitRadius) > reach + travel) continue;
      const angle = rock.phase + rock.rate * eph.t;
      const c = Math.cos(angle);
      const n = Math.sin(angle);
      const rx = hx + rock.orbitRadius * c;
      const ry = hy + rock.orbitRadius * n;
      const rvx = hvx - rock.orbitRadius * rock.rate * n;
      const rvy = hvy + rock.orbitRadius * rock.rate * c;
      // Closest approach during the step, on straight lines.
      const dx = s.x - rx;
      const dy = s.y - ry;
      const wx = s.vx - rvx;
      const wy = s.vy - rvy;
      const w2 = wx * wx + wy * wy;
      const back = w2 > 0 ? Math.max(0, Math.min(h, (dx * wx + dy * wy) / w2)) : 0;
      const mx = dx - wx * back;
      const my = dy - wy * back;
      const receding = mx * wx + my * wy > 1e-3 * reach * Math.sqrt(w2);
      if (!receding && mx * mx + my * my < reach * reach) {
        return { rock, x: rx - rvx * back, y: ry - rvy * back, vx: rvx, vy: rvy, back };
      }
    }
  }
  return null;
}
