/**
 * Arriving in a star system after a jump.
 *
 * The fold lanes were laid to the ports.  Where the system has a port the
 * ship can use, it arrives on a coasting path that passes the world of that
 * port, slowly and at a safe height: a lane.  The pilot who does nothing is
 * carried there; a short braking burn at the pass makes the ship stay.  The
 * lane is the orbit around the star that leads from the arrival point to
 * where the port's world will be (Lambert's problem), aimed past the world
 * rather than at it, and then checked and corrected with the same predictor
 * the guidance uses, so it holds with every body of the system pulling.
 *
 * Where there is no such port, or no lane that is safe, the ship appears on
 * a closed orbit around the new star instead: at ARRIVAL_RADIUS, on the side
 * of the system it came from, on the inbound leg of an ellipse that neither
 * leaves the system again nor comes close to the star.  A planet may happen
 * to be in the way, so that orbit is checked too, and if the first revolution
 * would hit something, be flung out of the system or cost hull, the arrival
 * is moved: the other way round the star, a little along the gate, further
 * in or out, or onto a rounder orbit.
 *
 * Either way the pilot gets a full revolution to look around: a path that
 * would end badly within the prediction horizon is not used.
 */

import { clamp } from '../core/math';
import { Hazards, type Tolerance } from '../sim/hazards';
import { lambert, type LambertResult } from '../sim/lambert';
import { Predictor, Trajectory } from '../sim/predictor';
import type { Ship, ShipSpec } from '../sim/ship';
import { Ephemeris, type Body, type StarSystem } from '../sim/system';
import { ARRIVAL_APOAPSIS, ARRIVAL_PERIAPSIS, ARRIVAL_RADIUS, PREDICT_HORIZON } from './balance';
import { stranded } from './lift';
import { riskOf } from './missions';

/** A coasting path from the arrival point past the world of a port. */
export interface Lane {
  /** The body the port is on. */
  port: number;
  /** The planet the path passes: the port's own world, or the planet of its moon. */
  world: number;
  /** Game time of the pass, its distance from the centre of that planet, and the speed relative to it there. */
  time: number;
  distance: number;
  speed: number;
}

/** One way to arrive. */
interface Variant {
  /** Offset from the middle of the gate, radians. */
  offset: number;
  /** +1: counter-clockwise around the star, -1: clockwise. */
  sense: 1 | -1;
  /** Factor on the arrival radius. */
  scale: number;
  /** A nearly circular orbit at the arrival radius, instead of the long ellipse. */
  round: boolean;
}

/**
 * The ways to arrive, in order of preference: the nominal one; then the
 * other way round the star, a little along the gate, further in or out; and
 * all of those again on a nearly circular orbit, which keeps clear of what
 * the long ellipse would sweep past.
 */
const VARIANTS: Variant[] = [];
for (const round of [false, true]) {
  for (const scale of [1, 0.86, 1.08, 0.74]) {
    for (const offset of [0, 0.22, -0.22, 0.44, -0.44]) {
      VARIANTS.push({ offset, sense: 1, scale, round }, { offset, sense: -1, scale, round });
    }
  }
}

/** The arrival orbit stays this many heat radii away from a star (the hull starts to burn at one). */
const HEAT_CLEARANCE = 1.25;
/** Hull points the first revolution may cost at most. */
const SAFE_DAMAGE = 2;

/**
 * The middle of the system as an arrival orbit sees it: the mass of its
 * star or stars, and the distance from the barycentre inside which the hull
 * would take damage from heat or radiation.
 */
function centre(system: StarSystem): { gm: number; hot: number } {
  let gm = 0;
  let hot = 0;
  // A flare multiplies the heat: stay where even a flare does not burn the hull.
  const flare = system.flare ? Math.sqrt(system.flare.power) : 1;
  for (const s of system.stars) {
    const star = system.bodies[s]!;
    const wander = star.orbit ? star.orbit.a * (1 + star.orbit.e) : 0;
    gm += star.gm;
    hot = Math.max(hot, star.heatRadius * HEAT_CLEARANCE * flare + wander, (star.radBelt ? star.radBelt.outer * 1.05 : 0) + wander);
  }
  return { gm, hot };
}

/** Put `ship` on the arrival ellipse numbered `variant` (see VARIANTS). */
function place(system: StarSystem, bearing: number, ship: Ship, variant: number): void {
  const { offset, sense, scale, round } = VARIANTS[variant]!;
  const { gm, hot } = centre(system);
  const R = system.foldRadius;
  const r = ARRIVAL_RADIUS * R * scale;
  const ra = round ? Math.min(r * 1.06, ARRIVAL_APOAPSIS * R) : ARRIVAL_APOAPSIS * R;
  const rp = clamp(Math.max((round ? 0.62 : ARRIVAL_PERIAPSIS) * R * scale, hot), 0, r * 0.95);
  const a = (ra + rp) / 2;
  const e = (ra - rp) / (ra + rp);
  const speed = Math.sqrt(gm * (2 / r - 1 / a));
  const vt = (Math.sqrt(gm * a * (1 - e * e)) / r) * sense;
  const vr = -Math.sqrt(Math.max(0, speed * speed - vt * vt));
  const ux = Math.cos(bearing + offset);
  const uy = Math.sin(bearing + offset);
  ship.x = ux * r;
  ship.y = uy * r;
  ship.vx = ux * vr - uy * vt;
  ship.vy = uy * vr + ux * vt;
  ship.angle = Math.atan2(ship.vy, ship.vx);
  ship.spin = 0;
  ship.power = 0;
  ship.rcs = 0;
  ship.landed = -1;
}

/** The tools every candidate path is judged with. */
interface Judge {
  system: StarSystem;
  time: number;
  spec: ShipSpec;
  predictor: Predictor;
  hazards: Hazards;
  traj: Trajectory;
}

/**
 * Predict the path of `ship` and say how bad its end is: 0 for a path that
 * is still fine at the end of the prediction, more for one that leaves the
 * system again, far more for one that loses the ship.  The predicted path is
 * left in `judge.traj`.
 */
function trouble(judge: Judge, ship: Ship, target: number): number {
  const { traj, hazards, time } = judge;
  judge.predictor.predict(
    {
      t0: time,
      state: ship,
      dragK: judge.spec.dragK,
      target: target >= 0 ? { body: target, angle: null } : null,
      hull: ship.hull,
      damageRate: (f, t, x, y, vx, vy) => hazards.rate(f, t, x, y, vx, vy),
      maxTime: PREDICT_HORIZON,
    },
    traj,
  );
  const life = Math.max(1, traj.tEnd - time);
  return traj.end === 'impact' || traj.end === 'burnup' ? 1e6 / life : traj.end === 'jump' ? 1e4 / life : traj.end === 'deep' ? 5 : 0;
}

// ---------------------------------------------------------------------------
// Lanes

/** A lane takes at most this long to reach its port world, seconds. */
const LANE_MAX_TIME = 600;
/** ...and comes in no faster than this relative to it (before the world's own pull), m/s. */
const LANE_MAX_SPEED = 60;
/** What a second of coasting is worth against a m/s of meeting speed, when lanes are compared. */
const LANE_TIME_COST = 0.04;
/** Arrival points tried: offsets from the middle of the gate, radians. */
const LANE_OFFSETS = [0, 0.15, -0.15, 0.3, -0.3, 0.44, -0.44];
/** Flight times tried per arrival point. */
const LANE_TIMES = 36;
/** The best few two-body solutions for each port are tried against the real system... */
const LANE_TRIES = 6;
/** ...of those from the same arrival point, only ones whose flight times differ by this share of the time scale. */
const LANE_SPREAD = 0.25;
/** The aim is corrected until the pass is this close to the height aimed for (as a share of it), in at most so many rounds. */
const LANE_PASS_TOLERANCE = 0.2;
const LANE_ROUNDS = 6;
/** A lane stays this far above the air of the world it passes, metres. */
const LANE_AIR_CLEARANCE = 10;
/** Paths predicted per arrival at most: the search must not make the jump stutter. */
const LANE_BUDGET = 150;
/**
 * A world bends a slow approach so much that the path can no longer be aimed:
 * the ship comes in at least this fast, as a share of the world's escape
 * speed at the edge of its sphere.
 */
const LANE_MIN_APPROACH = 0.4;
/**
 * A lane on which a pilot who never touches the controls would leave the
 * system again is still used when that happens this long after the pass,
 * seconds: the pass is where the pilot brakes.  A path that would lose the
 * ship is never used.
 */
const LANE_GRACE = 150;

/** A lane that has not been checked yet: a two-body solution aimed at the centre of the world. */
interface Candidate {
  x: number;
  y: number;
  /** Flight time to the world, seconds. */
  dt: number;
  /** Speed relative to the world on arrival, m/s, and its direction. */
  speed: number;
  sx: number;
  sy: number;
  cost: number;
}

/**
 * The ports a lane may lead to, the easiest first: the least dangerous, and
 * among equals a port on a planet before one on a moon (a moon has to be met
 * as well), and a moon of a small planet before a moon deep in the well of a
 * giant.
 */
function lanePorts(system: StarSystem, spec: ShipSpec): Body[] {
  const worldOf = (b: Body): Body => (b.kind === 'moon' ? system.bodies[b.parent]! : b);
  const rank = (b: Body): number => riskOf(system, b.index, true).factor + (b.kind === 'moon' ? (worldOf(b).landable ? 0.15 : 0.4) : 0) + worldOf(b).gm * 1e-9;
  return system.bodies
    .filter((b) => b.station && b.station.fuel && !stranded(b, spec) && worldOf(b).kind === 'planet' && worldOf(b).orbit)
    .sort((a, b) => rank(a) - rank(b));
}

/** Scratch result of the Lambert solver. */
const SOL: LambertResult = { vx1: 0, vy1: 0, vx2: 0, vy2: 0 };

/**
 * The orbits around the star that lead from the gate to the middle of
 * `world`, the best first: for every arrival point and flight time one, kept
 * when it is closed, stays inside the fold limit and out of the star's heat,
 * and meets the world at a speed a ship can brake from.
 */
function laneCandidates(judge: Judge, bearing: number, world: Body, eph: Ephemeris): Candidate[] {
  const { system, time } = judge;
  const { gm, hot } = centre(system);
  const R = system.foldRadius;
  const r1 = ARRIVAL_RADIUS * R;
  const ccw = world.orbit!.n >= 0;
  // The half ellipse that touches both the arrival radius and the world's orbit sets the scale of the flight time.
  const half = Math.PI * Math.sqrt(Math.pow((r1 + world.orbit!.a) / 2, 3) / gm);
  const slowest = LANE_MIN_APPROACH * Math.sqrt((2 * world.gm) / world.soiIn);
  const found: Candidate[] = [];
  for (const offset of LANE_OFFSETS) {
    const x = r1 * Math.cos(bearing + offset);
    const y = r1 * Math.sin(bearing + offset);
    for (let k = 0; k < LANE_TIMES; k++) {
      const dt = half * (0.3 + (1.3 * k) / (LANE_TIMES - 1));
      if (dt > LANE_MAX_TIME) break;
      eph.setTime(time + dt);
      eph.ensure(world.index);
      const wx = eph.px[world.index]!;
      const wy = eph.py[world.index]!;
      if (!lambert(gm, x, y, wx, wy, dt, ccw, SOL)) continue;
      // A closed orbit that stays inside the fold limit.
      const energy = (SOL.vx1 * SOL.vx1 + SOL.vy1 * SOL.vy1) / 2 - gm / r1;
      if (energy >= 0) continue;
      const a = -gm / (2 * energy);
      const h = x * SOL.vy1 - y * SOL.vx1;
      const e = Math.sqrt(Math.max(0, 1 - (h * h) / (gm * a)));
      if (a * (1 + e) > ARRIVAL_APOAPSIS * R) continue;
      // Not through the heat of the star: where the low point of the orbit comes before the world, it must be clear.
      const startsInward = x * SOL.vx1 + y * SOL.vy1 < 0;
      const endsOutward = wx * SOL.vx2 + wy * SOL.vy2 > 0;
      const period = 2 * Math.PI * Math.sqrt((a * a * a) / gm);
      if (endsOutward && (startsInward || dt > period / 2) && a * (1 - e) < hot) continue;
      const ux = SOL.vx2 - eph.vx[world.index]!;
      const uy = SOL.vy2 - eph.vy[world.index]!;
      const speed = Math.hypot(ux, uy);
      if (speed > LANE_MAX_SPEED || speed < slowest) continue;
      found.push({ x, y, dt, speed, sx: ux / speed, sy: uy / speed, cost: speed + dt * LANE_TIME_COST });
    }
  }
  // The best first, but no two alike: what spoils one path spoils its neighbours too.
  found.sort((p, q) => p.cost - q.cost);
  const picked: Candidate[] = [];
  for (const c of found) {
    if (!picked.some((p) => p.x === c.x && Math.abs(p.dt - c.dt) < LANE_SPREAD * half)) picked.push(c);
  }
  return picked;
}

/**
 * Try to put `ship` on a lane to one of the system's ports.  Returns the
 * lane, or null when there is none (the ship is then wherever the last
 * attempt left it).
 *
 * A two-body solution aimed at the middle of the world would hit it, so each
 * is aimed to one side instead, by as much as should give a pass at the
 * wanted height, and flown by the predictor.  The pass that comes out is
 * compared with the pass that was wanted and the aim corrected, a few times
 * over (a secant search on the signed pass distance: positive on the side
 * that takes the ship round the world counter-clockwise).
 */
function placeLane(judge: Judge, bearing: number, ship: Ship): Lane | null {
  const { system, time } = judge;
  const { gm } = centre(system);
  const eph = new Ephemeris(system);
  let budget = LANE_BUDGET;
  let backup: Backup | null = null;

  for (const port of lanePorts(system, judge.spec)) {
    const world = port.kind === 'moon' ? system.bodies[port.parent]! : port;
    const ccw = world.orbit!.n >= 0;
    // Pass at the height of the port's moon, or low over the port's own world; failing that, further out.
    // Never through the air.
    const floor = world.radius + (world.atmosphere ? world.atmosphere.height : 0) + LANE_AIR_CLEARANCE;
    const reach = Math.max(0.8 * world.soiIn, 1.05 * floor);
    const low = Math.min(Math.max(1.8 * world.radius, 1.15 * floor), reach);
    const heights = [port.kind === 'moon' ? clamp(port.orbit!.a, low, reach) : low, Math.max(0.55 * world.soiIn, low)];
    // Go round the world the way its moons do; the other way only if that fails.
    const spin = port.kind === 'moon' && port.orbit!.n < 0 ? -1 : 1;

    let tried = 0;
    nextCandidate: for (const c of laneCandidates(judge, bearing, world, eph)) {
      if (tried++ >= LANE_TRIES) break;
      eph.setTime(time + c.dt);
      eph.ensure(world.index);
      const wx = eph.px[world.index]!;
      const wy = eph.py[world.index]!;
      // How far to one side to aim for a pass at distance `d`: gravity bends the path in.
      const aimFor = (d: number): number => d * Math.sqrt(1 + (2 * world.gm) / (d * c.speed * c.speed));
      for (const side of [spin, -spin]) {
        for (const height of heights) {
          const want = side * height;
          let aim = side * aimFor(height);
          let lastAim = NaN;
          let lastPass = NaN;
          for (let round = 0; round < LANE_ROUNDS; round++) {
            if (budget-- <= 0) return backup ? useBackup(ship, backup) : null;
            if (!lambert(gm, c.x, c.y, wx + aim * c.sy, wy - aim * c.sx, c.dt, ccw, SOL)) break;
            ship.x = c.x;
            ship.y = c.y;
            ship.vx = SOL.vx1;
            ship.vy = SOL.vy1;
            ship.angle = Math.atan2(ship.vy, ship.vx);
            const bad = trouble(judge, ship, world.index);
            const traj = judge.traj;
            const pass = traj.approach;
            // Something else is in the way, long before the world: no aim will change that.
            // Such a path is found out at once, and does not count as a try.
            if (traj.tEnd < time + 0.7 * c.dt) {
              tried--;
              continue nextCandidate;
            }
            // Only the pass the lane was laid for counts, not a meeting several orbits later.
            if (!pass || Math.abs(pass.t - (time + c.dt)) > 0.3 * c.dt + 40) break;
            const got = (traj.impact && traj.impact.body === world.index ? 0 : pass.dist) * passSide(traj, eph, world.index, pass.t);
            if (pass.dist >= floor && pass.dist <= world.soiIn && Math.abs(got - want) <= LANE_PASS_TOLERANCE * height) {
              // The pass is where it should be.  Is the whole path safe?
              if (traj.damage <= SAFE_DAMAGE) {
                const lane: Lane = { port: port.index, world: world.index, time: pass.t, distance: pass.dist, speed: pass.relSpeed };
                if (bad === 0) return lane;
                const leaves = traj.end === 'jump' || traj.end === 'deep';
                if (leaves && traj.tEnd - pass.t > LANE_GRACE && !backup) backup = { lane, x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy };
              }
              break;
            }
            // Correct the aim: by the trend of the last two passes, or at first by a guess
            // (one for one when far off, less where the world bends the path).
            let slope = Math.abs(got - want) > world.soiOut ? 1 : height / aimFor(height);
            if (!Number.isNaN(lastAim) && Math.abs(aim - lastAim) > 1) slope = clamp((got - lastPass) / (aim - lastAim), 0.1, 3);
            lastAim = aim;
            lastPass = got;
            aim += clamp((want - got) / slope, -3 * world.soiOut, 3 * world.soiOut);
          }
        }
      }
    }
  }
  return backup ? useBackup(ship, backup) : null;
}

/** Which way round the world the predicted path goes at its pass: +1 counter-clockwise, -1 clockwise. */
function passSide(traj: Trajectory, eph: Ephemeris, world: number, t: number): number {
  traj.stateAt(t, AT_PASS);
  eph.setTime(t);
  eph.ensure(world);
  const rx = AT_PASS.x - eph.px[world]!;
  const ry = AT_PASS.y - eph.py[world]!;
  return rx * (AT_PASS.vy - eph.vy[world]!) - ry * (AT_PASS.vx - eph.vx[world]!) >= 0 ? 1 : -1;
}
const AT_PASS = { t: 0, x: 0, y: 0, vx: 0, vy: 0 };

/** A lane kept in reserve, with the state of the ship that flies it. */
interface Backup {
  lane: Lane;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

function useBackup(ship: Ship, b: Backup): Lane {
  ship.x = b.x;
  ship.y = b.y;
  ship.vx = b.vx;
  ship.vy = b.vy;
  ship.angle = Math.atan2(b.vy, b.vx);
  return b.lane;
}

// ---------------------------------------------------------------------------

/**
 * Put the ship on its arrival path in `system`, coming from the direction
 * `bearing`, at game time `time`: on a lane to a port if there is one,
 * otherwise on a safe orbit around the star.  Returns the lane, or null.
 */
export function placeArrival(system: StarSystem, bearing: number, ship: Ship, time: number, spec: ShipSpec, tolerance: Tolerance): Lane | null {
  const predictor = new Predictor(system);
  predictor.field.chute = 0;
  const hazards = new Hazards(system);
  Object.assign(hazards.tolerance, tolerance);
  const judge: Judge = { system, time, spec, predictor, hazards, traj: new Trajectory() };
  ship.spin = 0;
  ship.power = 0;
  ship.rcs = 0;
  ship.landed = -1;

  const lane = placeLane(judge, bearing, ship);
  if (lane) return lane;

  let best = 0;
  let bestScore = Infinity;
  for (let k = 0; k < VARIANTS.length; k++) {
    place(system, bearing, ship, k);
    // Losing the ship is far worse than leaving the system again, and that is worse than a long way round.
    const bad = trouble(judge, ship, -1);
    if (bad === 0 && judge.traj.damage <= SAFE_DAMAGE) return null;
    // Nothing fully safe so far: remember the least bad.
    const score = bad + judge.traj.damage;
    if (score < bestScore) {
      bestScore = score;
      best = k;
    }
  }
  place(system, bearing, ship, best);
  return null;
}
