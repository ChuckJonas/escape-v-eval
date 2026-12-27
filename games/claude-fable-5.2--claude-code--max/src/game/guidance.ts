/**
 * Guidance: everything the pilot is told about the flight.
 *
 * Once per frame this runs the trajectory predictor from the ship's current
 * state and derives the readouts the HUD and the renderer show: the orbit
 * around the reference body, the impact warning, the braking point for a
 * powered landing, the touchdown verdict, the approach to the target and the
 * state of a jump.
 */

import { TAU, angleDiff, clamp } from '../core/math';
import { SHIP_CONTACT } from '../sim/constants';
import type { Field } from '../sim/field';
import { rk4Step, type Kin } from '../sim/integrate';
import { Predictor, Trajectory, type Approach, type FoldExit, type Impact, type PathPoint } from '../sim/predictor';
import { ENGINE_IDLE, ENGINE_RAMP, fullThrust } from '../sim/ship';
import { contactRadius, type StarSystem } from '../sim/system';
import { WARP_DEEP, WARP_MAX, classifyImpact, tiltPenalty, type World } from '../sim/world';
import { IMPACT_WARN_TIME, PREDICT_HORIZON, WARP_CUT_TIME } from './balance';
import { gateAt, resolveTarget, targetSpec, type Target, type TargetState } from './targets';

export type OrbitStatus = 'landed' | 'suborbital' | 'aerobrake' | 'orbit' | 'high' | 'escape';

export interface OrbitInfo {
  /** Body the elements refer to (-1: the system's stars). */
  ref: number;
  r: number;
  speed: number;
  /**
   * Periapsis and apoapsis: around a body as altitudes, the way the flight
   * panel counts them; between the planets as distances from the centre of
   * the system.  The apoapsis of an escape path is Infinity.
   */
  peAlt: number;
  apAlt: number;
  ecc: number;
  period: number;
  /** Speed of a circular orbit at this distance. */
  circular: number;
  /**
   * The speed that sets the ship free: escape speed between the planets, and
   * around a body the speed that carries a level-flying ship out of the
   * body's sphere, which is less.  ESC-V on the panel is measured against it.
   */
  escape: number;
  status: OrbitStatus;
}

export type ImpactClass = 'safe' | 'risky' | 'fatal';

export interface ImpactInfo {
  impact: Impact;
  /** Seconds of game time until it happens. */
  eta: number;
  cls: ImpactClass;
  /** Close enough to be a warning rather than a note. */
  imminent: boolean;
}

export interface BrakeInfo {
  body: number;
  /** Absolute game time at which a full retrograde burn must start. */
  tIgnite: number;
  /** Seconds until then; zero or negative means "burn now". */
  eta: number;
  /** Even a burn started right now cannot stop the ship in time. */
  tooLate: boolean;
  /** Delta-v the burn takes, and whether the tank holds that much. */
  dv: number;
  fuelOk: boolean;
  /** Where the burn starts, barycentric (for the marker on the path). */
  x: number;
  y: number;
}

export interface LandingInfo {
  body: number;
  vertSpeed: number;
  horizSpeed: number;
  tilt: number;
  verdict: ImpactClass;
  /** What the verdict would be with the nose straight up: tells a landing that is too fast from one that is too tilted. */
  upright: ImpactClass;
}

/**
 * What the path does at the fold limit: stays inside (`bound`), crosses it
 * too slowly to fold (`slow`), folds through the targeted gate (`ok`),
 * through the arc of another gate (`other`), or outside every arc (`off`:
 * the fold still leads to the targeted gate, and the hull pays).
 */
export type JumpStatus = 'bound' | 'slow' | 'off' | 'other' | 'ok';

export interface JumpInfo {
  /** The targeted gate, and the gate the path would take the ship through (see gateAt). */
  route: number;
  through: number;
  bearing: number;
  /** Ship speed over the system escape speed at its position. */
  escapeFrac: number;
  exit: FoldExit | null;
  /** Angle by which the predicted exit misses the arc of the gate it leads through. */
  offAxis: number;
  status: JumpStatus;
  /** Seconds until the fold limit is crossed, if it is. */
  eta: number;
}

/**
 * Does the predicted path leave the sphere of body `b` for the space outside
 * it?  (Ending inside it, or going on into the sphere of one of its moons, is
 * not leaving.)
 */
export function leavesSphere(traj: Trajectory, system: StarSystem, b: number): boolean {
  const segments = traj.segments;
  for (let k = 0; k + 1 < segments.length; k++) {
    if (segments[k]!.ref !== b || !segments[k]!.exits) continue;
    const next = segments[k + 1]!.ref;
    if (next < 0 || system.bodies[next]!.parent !== b) return true;
  }
  return false;
}

/**
 * Arriving, from between the planets, at the world the pilot is heading for
 * (the target, or the planet of a targeted moon) on a path that does not
 * stay there: the moment to brake.
 */
export interface ArrivalInfo {
  body: number;
  /** Seconds until the ship enters the sphere of that world; 0 inside it, on the way in. */
  eta: number;
}

/**
 * The speed at which a ship flying level at distance `r` just reaches the
 * edge of a sphere of influence: from the energy and the angular momentum at
 * both ends of the climb.  A sphere without an edge leaves the escape speed.
 * Level flight is the case that matters (a burn in low orbit, the low point
 * of a pass), and the figure stays steady where a steep climb would need
 * next to nothing near the edge.
 */
function leaveSpeed(gm: number, r: number, sphere: number): number {
  if (sphere === Infinity) return Math.sqrt((2 * gm) / r);
  return Math.sqrt((2 * gm * sphere) / (r * (sphere + r)));
}

export class Guidance {
  readonly traj = new Trajectory();
  /** False while landed: there is no path to show. */
  hasPath = false;
  orbit: OrbitInfo;
  impact: ImpactInfo | null = null;
  brake: BrakeInfo | null = null;
  landing: LandingInfo | null = null;
  jump: JumpInfo | null = null;
  approach: Approach | null = null;
  arrival: ArrivalInfo | null = null;
  readonly targetState: TargetState = { x: 0, y: 0, vx: 0, vy: 0, radius: 0, dist: 0, closing: 0 };
  /** Highest time warp the situation allows. */
  warpLimit = WARP_MAX;
  /** Predicted hull loss along the path from heat and radiation. */
  pathDamage = 0;

  private predictor: Predictor | null = null;
  private system: StarSystem | null = null;
  private brakeTimer = 0;
  private readonly pt: PathPoint = { x: 0, y: 0, vx: 0, vy: 0, t: 0 };

  constructor() {
    this.orbit = {
      ref: -1,
      r: 0,
      speed: 0,
      peAlt: 0,
      apAlt: 0,
      ecc: 0,
      period: 0,
      circular: 0,
      escape: 0,
      status: 'landed',
    };
  }

  /** Recompute everything for the current frame. `dt` is real seconds since the last call. */
  update(world: World, target: Target, dt: number): void {
    const { ship, spec, system } = world;
    if (this.system !== system) {
      this.system = system;
      this.predictor = new Predictor(system);
      this.brake = null;
    }
    const predictor = this.predictor!;
    predictor.field.chute = world.field.chute;

    resolveTarget(target, system, world.eph, ship, this.targetState);
    this.updateOrbit(world);

    this.hasPath = ship.landed < 0 && !world.dead;
    this.impact = null;
    this.approach = null;
    this.arrival = null;
    this.jump = null;
    this.pathDamage = 0;
    // Outside the fold limit there is nothing to run into: time may pass much faster.
    this.warpLimit = Math.hypot(ship.x, ship.y) > system.foldRadius ? WARP_DEEP : WARP_MAX;

    if (this.hasPath) {
      const hazards = world.hazards;
      predictor.predict(
        {
          t0: world.time,
          state: ship,
          dragK: spec.dragK,
          target: targetSpec(target),
          hull: ship.hull,
          damageRate: (f: Field, t, x, y, vx, vy) => hazards.rate(f, t, x, y, vx, vy),
          maxTime: PREDICT_HORIZON,
        },
        this.traj,
      );
      const traj = this.traj;
      this.pathDamage = traj.damage;
      this.approach = traj.approach;
      if (traj.impact) {
        const body = system.bodies[traj.impact.body]!;
        const eta = traj.impact.t - world.time;
        const cls: ImpactClass = body.landable ? classifyImpact(traj.impact.speed, spec) : 'fatal';
        // How long a full burn would need to cancel the impact speed decides
        // when a distant impact starts to matter.
        const g = body.gm / (body.radius * body.radius);
        const brakeTime = traj.impact.speed / Math.max(4, fullThrust(spec) - g);
        this.impact = {
          impact: traj.impact,
          eta,
          cls,
          imminent: cls !== 'safe' && eta < Math.max(IMPACT_WARN_TIME, brakeTime * 1.6 + 3),
        };
        if (eta < WARP_CUT_TIME) this.warpLimit = 1;
        else if (eta < WARP_CUT_TIME * 3) this.warpLimit = Math.min(this.warpLimit, 1 + (eta - WARP_CUT_TIME) / 3);
      }
      if (traj.end === 'burnup') {
        const eta = traj.tEnd - world.time;
        if (eta < WARP_CUT_TIME) this.warpLimit = 1;
      }
      this.updateArrival(world, target);
    }

    this.updateBrake(world, dt);
    this.updateLanding(world);
    if (target.kind === 'gate') this.updateJump(world, target.route);
    // Keep the warp gentle while the engine is the only thing between the ship and the ground.
    if (this.brake && this.brake.eta < 4) this.warpLimit = 1;
  }

  /** Osculating orbit of the ship around its reference body (or the stars). */
  private updateOrbit(world: World): void {
    const { ship, system, eph, tele } = world;
    const o = this.orbit;
    const ref = tele.ref;
    o.ref = ref;
    let gm: number;
    let rx = ship.x;
    let ry = ship.y;
    let radius = 0;
    let sphere = Infinity;
    let core = Infinity;
    let air = 0;
    if (ref >= 0) {
      const body = system.bodies[ref]!;
      gm = body.gm;
      rx -= eph.px[ref]!;
      ry -= eph.py[ref]!;
      radius = contactRadius(body);
      sphere = body.soiOut;
      core = body.soiIn;
      air = body.atmosphere ? body.atmosphere.height : 0;
    } else {
      gm = world.starGm();
      for (const s of system.stars) radius = Math.max(radius, system.bodies[s]!.radius);
    }
    const vx = tele.relVx;
    const vy = tele.relVy;
    const r = Math.hypot(rx, ry);
    const v2 = vx * vx + vy * vy;
    const energy = v2 / 2 - gm / r;
    const h = rx * vy - ry * vx;
    const ecc = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (gm * gm)));
    // From the energy rather than from h²/gm: a climb straight up has no
    // angular momentum at all, and still has a well-defined top.
    const bound = energy < 0;
    const semi = bound ? -gm / (2 * energy) : 0;
    const pe = bound ? semi * (1 - ecc) : (h * h) / gm / (1 + ecc);
    const ap = bound ? semi * (1 + ecc) : Infinity;
    o.r = r;
    o.speed = Math.sqrt(v2);
    o.ecc = ecc;
    // Around a body: altitudes.  Between the planets: distances from the centre of the system, as on the path.
    const base = ref >= 0 ? radius : 0;
    o.peAlt = pe - base;
    o.apAlt = ap - base;
    o.period = energy < 0 ? TAU * Math.sqrt(Math.pow(-gm / (2 * energy), 3) / gm) : Infinity;
    o.circular = Math.sqrt(gm / r);
    o.escape = leaveSpeed(gm, r, sphere);
    if (ship.landed >= 0) o.status = 'landed';
    else if (energy >= 0 || ap >= sphere) o.status = 'escape';
    else if (pe < radius) o.status = 'suborbital';
    else if (pe < radius + air) o.status = 'aerobrake';
    else if (ap > core) o.status = 'high';
    else o.status = 'orbit';
  }

  /**
   * The braking point: the last moment a full retrograde burn still stops the
   * ship above the ground.  Found by simulating the burn from points along
   * the predicted path.  Refreshed a few times per second, it is not cheap.
   */
  private updateBrake(world: World, dt: number): void {
    const info = this.impact;
    const { spec, system, ship } = world;
    if (!info || !this.hasPath || !system.bodies[info.impact.body]!.landable || info.cls === 'safe' || info.eta > BRAKE_HORIZON) {
      this.brake = null;
      this.brakeTimer = 0;
      return;
    }
    if (this.brake) this.brake.eta = this.brake.tIgnite - world.time;
    this.brakeTimer -= dt;
    if (this.brakeTimer > 0 && this.brake && this.brake.body === info.impact.body) return;
    this.brakeTimer = info.eta < 12 ? 0.08 : 0.25;

    const body = info.impact.body;
    const traj = this.traj;
    const t0 = world.time;
    const tHit = info.impact.t;
    const now = this.simulateBrake(world, body, t0);
    let tIgnite = t0;
    let tooLate = false;
    let dv = now.dv;
    if (!now.stops) {
      tooLate = true;
    } else {
      // Bisect for the latest ignition time that still stops above the ground.
      let lo = t0;
      let hi = tHit;
      for (let k = 0; k < 11; k++) {
        const mid = 0.5 * (lo + hi);
        const res = this.simulateBrake(world, body, mid);
        if (res.stops) {
          lo = mid;
          dv = res.dv;
        } else {
          hi = mid;
        }
      }
      // The mark is shown a moment before the true limit: a pilot who reacts
      // to it still stops in time, one who anticipates it stops a little high.
      tIgnite = Math.max(t0, lo - BRAKE_LEAD);
    }
    traj.stateAt(clamp(tIgnite, traj.t0, traj.tEnd), this.pt);
    this.brake = {
      body,
      tIgnite,
      eta: tIgnite - t0,
      tooLate,
      dv,
      fuelOk: ship.fuel * spec.efficiency >= dv,
      x: this.pt.x,
      y: this.pt.y,
    };
  }

  /**
   * Fly a full-power retrograde burn starting at time `tStart` on the
   * predicted path.  Returns whether the ship comes to a stop relative to the
   * body before touching it, and the delta-v spent.
   */
  private simulateBrake(world: World, body: number, tStart: number): { stops: boolean; dv: number } {
    const predictor = this.predictor!;
    const field = predictor.field;
    const eph = field.eph;
    const spec = world.spec;
    const traj = this.traj;
    traj.stateAt(clamp(tStart, traj.t0, traj.tEnd), this.pt);
    const s: Kin = { x: this.pt.x, y: this.pt.y, vx: this.pt.vx, vy: this.pt.vy };
    const ground = world.system.bodies[body]!;
    // Stop a little above the ground, but never so high that the drop from there is a rough landing.
    const gravity = ground.gm / (ground.radius * ground.radius);
    const R = ground.radius + SHIP_CONTACT + Math.min(BRAKE_MARGIN, (BRAKE_DROP * spec.gearSafe * spec.gearSafe) / (2 * gravity));
    let t = this.pt.t;
    let burn = 0;
    let dv = 0;
    const h = 0.05;
    for (let k = 0; k < 600; k++) {
      eph.setTime(t);
      eph.ensure(body);
      const rx = s.x - eph.px[body]!;
      const ry = s.y - eph.py[body]!;
      const rvx = s.vx - eph.vx[body]!;
      const rvy = s.vy - eph.vy[body]!;
      const d = Math.hypot(rx, ry);
      const speed = Math.hypot(rvx, rvy);
      if (d <= R) return { stops: false, dv };
      const radial = (rx * rvx + ry * rvy) / d;
      // Stopped, or no longer falling: the burn has done its job.
      if (speed < 1.5 || radial >= 0) return { stops: true, dv };
      const power = Math.min(1, ENGINE_IDLE + burn / ENGINE_RAMP);
      const a = fullThrust(spec) * power;
      rk4Step(field, s, t, h, (-rvx / speed) * a, (-rvy / speed) * a, spec.dragK);
      t += h;
      burn += h;
      dv += a * h;
    }
    return { stops: true, dv };
  }

  private updateLanding(world: World): void {
    const { ship, spec, system, tele } = world;
    this.landing = null;
    if (ship.landed >= 0 || world.dead) return;
    const body = system.bodies[tele.nearest]!;
    if (!body.landable) return;
    const info = this.impact;
    const impactHere = info && info.impact.body === tele.nearest ? info : null;
    const dx = ship.x - world.eph.px[tele.nearest]!;
    const dy = ship.y - world.eph.py[tele.nearest]!;
    // Low and slow (well below orbital speed), or about to come down here.
    const near = tele.altitude < Math.max(40, body.radius * 0.5);
    const slow = Math.hypot(tele.vertSpeed, tele.horizSpeed) < 0.6 * Math.sqrt(body.gm / Math.hypot(dx, dy));
    if (!(near && slow) && !(impactHere && impactHere.eta < 15)) return;
    if (!impactHere && tele.vertSpeed > 1) return;
    // Not during a powered climb: the verdict is about coming down.
    if (ship.power > 0 && tele.vertSpeed > 0.5) return;
    const up = Math.atan2(dy, dx);
    const tilt = Math.abs(angleDiff(ship.angle, up));
    const speed = impactHere ? impactHere.impact.speed : tele.speed;
    this.landing = {
      body: tele.nearest,
      vertSpeed: tele.vertSpeed,
      horizSpeed: tele.horizSpeed,
      tilt,
      verdict: classifyImpact(speed + tiltPenalty(tilt, spec), spec),
      upright: classifyImpact(speed, spec),
    };
  }

  /** Is the ship arriving at the world of its target on a path that passes it by? Time warp eases off for it. */
  private updateArrival(world: World, target: Target): void {
    if (target.kind === 'gate') return;
    const bodies = world.system.bodies;
    const body = bodies[target.body]!;
    const goal = body.kind === 'moon' ? body.parent : body.index;
    const sphere = world.tele.sphere;
    if (bodies[goal]!.kind !== 'planet' || (sphere >= 0 && sphere !== goal)) return;
    const traj = this.traj;
    const seg = traj.segments.find((s) => s.ref === goal);
    if (!seg || !leavesSphere(traj, world.system, goal)) return;
    // Inside the sphere it is an arrival until the closest point of the pass.
    if (sphere === goal && !(seg.peri && seg.peri.t > world.time)) return;
    const eta = sphere === goal ? 0 : Math.max(0, traj.t[seg.i0]! - world.time);
    this.arrival = { body: goal, eta };
    if (eta < WARP_CUT_TIME) this.warpLimit = 1;
    else if (eta < WARP_CUT_TIME * 3) this.warpLimit = Math.min(this.warpLimit, 1 + (eta - WARP_CUT_TIME) / 3);
  }

  private updateJump(world: World, routeIndex: number): void {
    const { system, ship, tele } = world;
    const route = system.routes[routeIndex];
    if (!route) return;
    const speed = Math.hypot(ship.vx, ship.vy);
    const escapeFrac = speed / world.systemEscapeSpeed(tele.radius);
    const exit = this.hasPath ? this.traj.exit : null;
    let offAxis = 0;
    let through = routeIndex;
    let status: JumpStatus = 'bound';
    let eta = Infinity;
    if (exit) {
      const gate = gateAt(system, exit.bearing, routeIndex);
      through = gate.route;
      offAxis = gate.off;
      eta = exit.t - world.time;
      if (exit.speed < exit.escapeSpeed) status = 'slow';
      else if (through !== routeIndex) status = 'other';
      else if (offAxis > 0) status = 'off';
      else status = 'ok';
    }
    this.jump = { route: routeIndex, through, bearing: route.bearing, escapeFrac, exit, offAxis, status, eta };
  }
}

/** The braking point is worked out once the ground is this close (seconds): before that it is only clutter. */
const BRAKE_HORIZON = 45;
/** The braking point aims to stop this many metres above the surface... */
const BRAKE_MARGIN = 1.5;
/** ...or lower on a heavy world: the fall from there may reach this share of the safe touchdown energy. */
const BRAKE_DROP = 0.5;
/** ...and is shown this many seconds before the last possible moment. */
const BRAKE_LEAD = 0.25;
