/** Set-up helpers shared by the tests. */

import { TAU } from '../src/core/math';
import { SystemBuilder } from '../src/gen/builder';
import { Galaxy, HOME_ID } from '../src/gen/galaxy';
import type { Run } from '../src/game/run';
import { SHIP_CONTACT, SIM_STEP } from '../src/sim/constants';
import { rk4Step, type Kin } from '../src/sim/integrate';
import type { Trajectory } from '../src/sim/predictor';
import { baseShipSpec, fullThrust, neutralControls, type Controls, type Ship, type ShipSpec } from '../src/sim/ship';
import { Ephemeris, circularSpeed, type Body, type StarSystem } from '../src/sim/system';
import { World } from '../src/sim/world';

/** The home system (its bodies are the same for every run seed). */
export function homeSystem(): StarSystem {
  return new Galaxy(1).system(HOME_ID);
}

/** Systems along a path outward from home, with their siblings: `depth` levels for run seed `seed`. */
export function systemsOutward(seed: number, depth: number): StarSystem[] {
  const galaxy = new Galaxy(seed);
  const out: StarSystem[] = [galaxy.system(HOME_ID)];
  let id = HOME_ID;
  for (let d = 0; d < depth; d++) {
    const node = galaxy.node(id);
    for (const child of node.children) out.push(galaxy.system(child));
    id = node.children[(seed + d) % node.children.length]!;
  }
  return out;
}

/**
 * Empty space: a system with nothing in it but a mote of no mass worth the
 * name.  For tests of the ship alone, without gravity.
 */
export function emptySpace(): StarSystem {
  const builder = new SystemBuilder('void', 'Void', 1, 0);
  builder.star({ name: 'Mote', cls: 'white', gm: 1e-9, radius: 1e-3, heatRadius: 0 });
  builder.foldRadius = 1e12;
  return builder.finish();
}

export function bodyNamed(system: StarSystem, name: string): Body {
  const b = system.bodies.find((x) => x.name === name);
  if (!b) throw new Error(`No body named ${name} in ${system.name}`);
  return b;
}

export function newShip(spec: ShipSpec = baseShipSpec()): Ship {
  return { x: 0, y: 0, vx: 0, vy: 0, angle: Math.PI / 2, spin: 0, fuel: spec.fuelCap, hull: spec.hullMax, power: 0, rcs: 0, landed: -1, landAngle: 0 };
}

/** A world with a stock ship far from everything, at rest; debris never strikes. */
export function newWorld(system: StarSystem, time = 0, spec: ShipSpec = baseShipSpec()): World {
  const ship = newShip(spec);
  ship.x = system.foldRadius * 0.9;
  const world = new World(system, ship, spec, time);
  world.random = () => 1;
  return world;
}

/** Make the ship of `world` proof against heat, radiation and debris: for tests of something else. */
export function immune(world: World): World {
  Object.assign(world.hazards.tolerance, { heat: 1e9, radiation: 0, debris: 0 });
  return world;
}

/** Refresh the telemetry after the ship was moved by hand. */
function settle(world: World): void {
  world.step(0, neutralControls(), null);
  world.events.length = 0;
}

/**
 * Put the ship on an orbit around `body`: at distance `r` and angle `at` from
 * its centre, moving counter-clockwise at `factor` times the circular speed,
 * nose along the direction of travel.
 */
export function setOrbit(world: World, body: Body, r: number, at = 0, factor = 1): void {
  const s = world.ship;
  const eph = world.eph.all(world.time);
  const v = circularSpeed(body, r) * factor;
  s.landed = -1;
  s.x = eph.px[body.index]! + r * Math.cos(at);
  s.y = eph.py[body.index]! + r * Math.sin(at);
  s.vx = eph.vx[body.index]! - v * Math.sin(at);
  s.vy = eph.vy[body.index]! + v * Math.cos(at);
  s.angle = at + Math.PI / 2;
  s.spin = 0;
  s.power = 0;
  settle(world);
}

/** Put the ship at a position and velocity relative to `body` (or to the barycentre when null). */
export function setState(world: World, body: Body | null, x: number, y: number, vx: number, vy: number): void {
  const s = world.ship;
  const eph = world.eph.all(world.time);
  const i = body ? body.index : -1;
  s.landed = -1;
  s.x = (i >= 0 ? eph.px[i]! : 0) + x;
  s.y = (i >= 0 ? eph.py[i]! : 0) + y;
  s.vx = (i >= 0 ? eph.vx[i]! : 0) + vx;
  s.vy = (i >= 0 ? eph.vy[i]! : 0) + vy;
  s.spin = 0;
  s.power = 0;
  settle(world);
}

/**
 * Put the ship just above the ground of `body` at `angle`, upright unless
 * `tilt` is given, sinking at `speed`.  It touches down within a few frames.
 */
export function setAboveGround(world: World, body: Body, angle: number, speed: number, height = 0.4, tilt = 0): void {
  const r = body.radius + SHIP_CONTACT + height;
  setState(world, body, r * Math.cos(angle), r * Math.sin(angle), -speed * Math.cos(angle), -speed * Math.sin(angle));
  world.ship.angle = angle + tilt;
}

/** Fly for `seconds` of real time at `fps` with the given controls held. */
export function fly(world: World, seconds: number, held: Partial<Controls> = {}, fps = 60): void {
  const c = { ...neutralControls(), ...held };
  const frames = Math.round(seconds * fps);
  for (let i = 0; i < frames && !world.dead; i++) world.step(1 / fps, c, null);
}

/** Advance a run for `seconds` of real time (or until `done`) with the given controls held. Returns whether `done` came true. */
export function advance(run: Run, seconds: number, held: Partial<Controls> = {}, done: () => boolean = () => false, fps = 60): boolean {
  const c = { ...neutralControls(), ...held };
  const frames = Math.round(seconds * fps);
  for (let i = 0; i < frames; i++) {
    if (done()) return true;
    run.update(1 / fps, c);
    run.signals.length = 0;
  }
  return done();
}

/** Distance, speed, altitude and climb rate of the ship relative to `body`. */
export function relative(world: World, body: Body): { dist: number; speed: number; altitude: number; climb: number } {
  const eph = world.eph.all(world.time);
  const s = world.ship;
  const i = body.index;
  const rx = s.x - eph.px[i]!;
  const ry = s.y - eph.py[i]!;
  const vx = s.vx - eph.vx[i]!;
  const vy = s.vy - eph.vy[i]!;
  const dist = Math.hypot(rx, ry);
  return { dist, speed: Math.hypot(vx, vy), altitude: dist - body.radius - (body.landable ? SHIP_CONTACT : 0), climb: (rx * vx + ry * vy) / Math.max(dist, 1e-9) };
}

/** Surface gravity of a body, m/s². */
export function gravity(body: Body): number {
  return body.gm / (body.radius * body.radius);
}

/** Period of a circular orbit of radius `r` around `body`. */
export function periodAt(body: Body, r: number): number {
  return TAU * Math.sqrt((r * r * r) / body.gm);
}

/**
 * The bands of radii around `body` in which a circular orbit meets nothing:
 * above the ground and the air, clear of rings, radiation belts and the
 * spheres of moons, and inside the body's own tide-free sphere.  Widest first.
 */
export function freeBands(system: StarSystem, body: Body): Array<{ lo: number; hi: number }> {
  const blocked: Array<[number, number]> = [];
  blocked.push([0, body.radius + (body.landable ? SHIP_CONTACT : 0) + (body.atmosphere ? body.atmosphere.height : 0) + 2]);
  if (body.ring) blocked.push([body.ring.inner - 2, body.ring.outer + 2]);
  if (body.radBelt) blocked.push([body.radBelt.inner, body.radBelt.outer]);
  for (const c of body.children) {
    const moon = system.bodies[c]!;
    const o = moon.orbit!;
    blocked.push([o.a * (1 - o.e) - moon.soiOut - 2, o.a * (1 + o.e) + moon.soiOut + 2]);
  }
  blocked.sort((a, b) => a[0] - b[0]);
  const bands: Array<{ lo: number; hi: number }> = [];
  let floor = 0;
  for (const [lo, hi] of [...blocked, [body.soiIn, Infinity] as [number, number]]) {
    const top = Math.min(lo, body.soiIn);
    if (top - floor >= 4) bands.push({ lo: floor, hi: top });
    floor = Math.max(floor, hi);
  }
  return bands.sort((a, b) => b.hi - b.lo - (a.hi - a.lo));
}

/** Spread (largest minus smallest) of the distance between a predicted path and `body`. */
export function pathSpread(system: StarSystem, traj: Trajectory, body: Body): number {
  const eph = new Ephemeris(system);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < traj.n; i++) {
    eph.setTime(traj.t[i]!);
    eph.ensure(body.index);
    const d = Math.hypot(traj.x[i]! - eph.px[body.index]!, traj.y[i]! - eph.py[body.index]!);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  return hi - lo;
}

/** A source of "random" numbers that repeats: for frame-time jitter in tests. */
export function dice(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Checks, frame by frame, that the ship moves only as physics allows:
 * gravity and drag, plus a push along its nose that matches the engine power
 * shown, plus a turn that matches the thruster command shown.  Whoever flies
 * (the pilot, the stabilizer, an autopilot), nothing else may move the ship.
 *
 * Call `before()` and `after()` around every frame.  Frames must be flown at
 * 120 fps or more and without time warp, so that a frame is one simulation
 * step; frames on the ground, and jumps, are not audited.
 */
export class Audit {
  /** Largest unexplained change of velocity (m/s), position (m) and spin (rad/s) in any frame. */
  worstVelocity = 0;
  worstPosition = 0;
  worstSpin = 0;
  /** Frames audited, and how many of them had the engine or the thrusters firing. */
  frames = 0;
  burning = 0;
  turning = 0;
  private readonly ghost: Kin = { x: 0, y: 0, vx: 0, vy: 0 };
  private time = 0;
  private spin = 0;
  private fuel = 0;
  private flying = false;

  constructor(private readonly world: () => World) {}

  before(): void {
    const world = this.world();
    const s = world.ship;
    this.flying = s.landed < 0 && !world.dead;
    this.time = world.time;
    this.spin = s.spin;
    this.fuel = s.fuel;
    this.ghost.x = s.x;
    this.ghost.y = s.y;
    this.ghost.vx = s.vx;
    this.ghost.vy = s.vy;
  }

  after(): void {
    const world = this.world();
    const s = world.ship;
    const dt = world.time - this.time;
    if (!this.flying || s.landed >= 0 || world.dead || dt <= 0) return;
    if (dt > SIM_STEP * 1.0001) throw new Error('Audit: fly at 120 fps or more, without time warp');
    // Where gravity, drag and the engine's push along the nose take the ship.
    const { effort, aim } = world.control;
    const push = fullThrust(world.spec) * effort;
    rk4Step(world.field, this.ghost, this.time, dt, push * Math.cos(aim), push * Math.sin(aim), world.spec.dragK);
    this.worstVelocity = Math.max(this.worstVelocity, Math.hypot(s.vx - this.ghost.vx, s.vy - this.ghost.vy));
    this.worstPosition = Math.max(this.worstPosition, Math.hypot(s.x - this.ghost.x, s.y - this.ghost.y));
    this.worstSpin = Math.max(this.worstSpin, Math.abs(s.spin - this.spin - s.rcs * world.spec.rcsAccel * dt));
    if (Math.abs(s.rcs) > 1 + 1e-12) throw new Error(`Audit: thruster command ${s.rcs}`);
    if (effort > 1 + 1e-12) throw new Error(`Audit: engine power ${effort}`);
    // Thrust is paid for in fuel, and it shows: the flame is drawn from ship.power.
    const burnt = this.fuel - s.fuel;
    if (effort > 0 && s.fuel > 0 && !(s.power > 0)) throw new Error('Audit: thrust without a flame');
    if (effort > 0 && burnt <= 0 && world.tele.scooping === 0) throw new Error('Audit: thrust without fuel');
    this.frames++;
    if (effort > 0) this.burning++;
    if (s.rcs !== 0) this.turning++;
  }

  /** Throw unless every audited frame was explained by gravity, engine and thrusters. */
  verify(): void {
    if (this.worstVelocity > 1e-8) throw new Error(`Audit: velocity changed by ${this.worstVelocity} m/s that no thruster explains`);
    if (this.worstPosition > 1e-8) throw new Error(`Audit: position changed by ${this.worstPosition} m that no thruster explains`);
    if (this.worstSpin > 1e-9) throw new Error(`Audit: spin changed by ${this.worstSpin} rad/s that no thruster explains`);
  }
}
