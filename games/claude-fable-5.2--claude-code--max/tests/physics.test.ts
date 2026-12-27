/**
 * Physics: gravity, orbits, fly-bys, the engine, touchdowns, and that none of
 * it depends on the frame rate.
 */

import { TAU } from '../src/core/math';
import { SHIP_CONTACT } from '../src/sim/constants';
import { Predictor, Trajectory } from '../src/sim/predictor';
import { baseShipSpec, neutralControls, type Controls } from '../src/sim/ship';
import { Ephemeris, circularSpeed, type Body, type StarSystem } from '../src/sim/system';
import { WARP_MAX, type World, type WorldEvent } from '../src/sim/world';
import { check, near, note, suite, test } from './harness';
import {
  bodyNamed,
  dice,
  emptySpace,
  fly,
  freeBands,
  gravity,
  homeSystem,
  immune,
  newWorld,
  pathSpread,
  periodAt,
  relative,
  setAboveGround,
  setOrbit,
  setState,
  systemsOutward,
} from './helpers';

suite('Physics');

test('a ship at rest above a moon falls with GM/r²', () => {
  const system = homeSystem();
  const pip = bodyNamed(system, 'Pip');
  const world = newWorld(system, 3);
  // Well inside the sphere of the moon, where nothing else is felt.
  const r = pip.radius + 10;
  setState(world, pip, r, 0, 0, 0);
  fly(world, 0.5);
  const now = relative(world, pip);
  const g = pip.gm / (r * r);
  near(now.speed, g * 0.5, 0.02 * g, 'speed after half a second');
  check(now.dist < r, 'the ship moved towards the moon');
});

/** Fly a circular orbit of radius `r` around `body`; returns how much the distance varied (max - min). */
function flownSpread(system: StarSystem, body: Body, r: number, revolutions: number, warp: boolean): number {
  // Some of these orbits are hot or radioactive: that is not what is tested here.
  const world = immune(newWorld(system, 11));
  setOrbit(world, body, r, 0.4);
  const c: Controls = { ...neutralControls(), warp };
  const end = world.time + revolutions * periodAt(body, r);
  let lo = Infinity;
  let hi = -Infinity;
  while (world.time < end && !world.dead && world.ship.landed < 0) {
    world.step(1 / 60, c, null);
    const d = relative(world, body).dist;
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  check(!world.dead && world.ship.landed < 0, `${body.name}: the ship is still flying`);
  return hi - lo;
}

test('circular orbits around the planets and moons of the home system stay closed', () => {
  const system = homeSystem();
  let worst = 0;
  let count = 0;
  for (const body of system.bodies) {
    if (body.kind === 'star') continue;
    const band = freeBands(system, body)[0];
    if (!band) continue;
    const r = (band.lo + band.hi) / 2;
    const spread = flownSpread(system, body, r, 2, false);
    worst = Math.max(worst, spread / r);
    count++;
    check(spread < 0.002 * r, `${body.name}: orbit at ${r.toFixed(0)} m drifted by ${spread.toFixed(3)} m in two revolutions`);
  }
  check(count >= 9, `only ${count} bodies of the home system have room for an orbit`);
  note(`${count} bodies, largest drift ${(worst * 100).toFixed(4)}% of the radius`);
});

test('an orbit does not decay over fifty revolutions, flown under time warp', () => {
  const system = homeSystem();
  const tessa = bodyNamed(system, 'Tessa');
  const spread = flownSpread(system, tessa, 190, 50, true);
  check(spread < 0.2, `distance varied by ${spread.toFixed(3)} m`);
  note(`distance varied by ${spread.toFixed(4)} m`);
});

test('stable orbits exist around most planets and moons of generated systems', () => {
  let bodies = 0;
  let stable = 0;
  const unstable: string[] = [];
  for (const seed of [1, 2, 3, 4, 5]) {
    for (const system of systemsOutward(seed, 6)) {
      const predictor = new Predictor(system);
      const traj = new Trajectory();
      const eph = new Ephemeris(system).all(0);
      for (const body of system.bodies) {
        if (body.kind !== 'planet' && body.kind !== 'moon') continue;
        bodies++;
        // Any band will do: far out around an outer giant, for one, an orbit crosses the fold limit.
        const closed = freeBands(system, body).some((band) => {
          const r = (band.lo + band.hi) / 2;
          const v = circularSpeed(body, r);
          const i = body.index;
          const state = { x: eph.px[i]! + r, y: eph.py[i]!, vx: eph.vx[i]!, vy: eph.vy[i]! + v };
          predictor.predict({ t0: 0, state, dragK: 1, target: null, hull: 100, damageRate: null, maxTime: 1200 }, traj);
          return traj.end === 'orbit' && pathSpread(system, traj, body) < 0.01 * r;
        });
        if (closed) stable++;
        else unstable.push(`${system.name}/${body.name}`);
      }
    }
  }
  note(`${stable} of ${bodies} planets and moons${unstable.length > 0 ? `; not: ${unstable.slice(0, 6).join(', ')}` : ''}`);
  check(stable >= 0.9 * bodies, `only ${stable} of ${bodies} have a stable orbit`);
});

test('below escape speed the ship stays with a moon, above it the ship leaves', () => {
  const system = homeSystem();
  const halcyon = bodyNamed(system, 'Halcyon');
  const r = 80;

  const bound = newWorld(system, 5);
  setOrbit(bound, halcyon, r, 1, 1.15);
  let far = 0;
  const end = bound.time + 3 * periodAt(halcyon, r * 1.5);
  while (bound.time < end) {
    fly(bound, 0.5);
    far = Math.max(far, relative(bound, halcyon).dist);
    check(bound.tele.sphere === halcyon.index, 'the ship left the moon below escape speed');
  }
  // Apoapsis of an orbit with 1.15 times the circular speed at periapsis.
  const e = 1.15 * 1.15 - 1;
  near(far, (r * (1 + e)) / (1 - e), 1, 'apoapsis distance');

  const free = newWorld(system, 5);
  setOrbit(free, halcyon, r, 1, 1.5);
  for (let i = 0; i < 400 && free.tele.sphere === halcyon.index; i++) fly(free, 0.5);
  check(free.tele.sphere === halcyon.parent, 'above escape speed the ship ends up around the planet');
});

test('an escape burn from a planet ends in an orbit around the star', () => {
  const system = homeSystem();
  const tessa = bodyNamed(system, 'Tessa');
  const pip = bodyNamed(system, 'Pip');
  const world = newWorld(system, 40);
  // Start on the side away from the moon, so that it is not in the way.
  const eph = world.eph.all(world.time);
  const moonAt = Math.atan2(eph.py[pip.index]! - eph.py[tessa.index]!, eph.px[pip.index]! - eph.px[tessa.index]!);
  setOrbit(world, tessa, 185, moonAt + Math.PI, 1.6);
  const refs: WorldEvent[] = [];
  for (let i = 0; i < 600 && world.tele.sphere !== -1; i++) {
    fly(world, 0.5);
    refs.push(...world.events.filter((e) => e.type === 'ref'));
    world.events.length = 0;
  }
  check(world.tele.sphere === -1, 'the ship left the sphere of Tessa');
  check(refs.some((e) => e.type === 'ref' && e.to === -1), 'the change of reference was reported');
  const s = world.ship;
  const energy = (s.vx * s.vx + s.vy * s.vy) / 2 - world.starGm() / Math.hypot(s.x, s.y);
  check(energy < 0, 'still bound to the star');
  const a = -world.starGm() / (2 * energy);
  check(Math.abs(a - tessa.orbit!.a) > 200, `the new orbit differs from that of Tessa (semi-major axis ${a.toFixed(0)} m)`);
});

/**
 * Coast past Goliath, starting ahead of it and `offset` metres outward (or
 * inward when negative).  Returns the speed the fly-by is worth: as the
 * guidance predicts it and as flown.
 */
function flyBy(offset: number): { predicted: number; flown: number } {
  const system = homeSystem();
  const giant = bodyNamed(system, 'Goliath');
  const t0 = 120;
  const world = newWorld(system, t0);
  const eph = world.eph.all(t0);
  const i = giant.index;
  const speed = Math.hypot(eph.vx[i]!, eph.vy[i]!);
  const ux = eph.vx[i]! / speed;
  const uy = eph.vy[i]! / speed;
  const dist = Math.hypot(eph.px[i]!, eph.py[i]!);
  const nx = eph.px[i]! / dist;
  const ny = eph.py[i]! / dist;
  // Ahead of the planet on its orbit, drifting back towards it at 30 m/s.
  setState(world, giant, ux * 4200 + nx * offset, uy * 4200 + ny * offset, -ux * 30, -uy * 30);

  const traj = new Trajectory();
  new Predictor(system).predict({ t0, state: world.ship, dragK: 1, target: null, hull: 100, damageRate: null, maxTime: 600 }, traj);
  const pass = traj.segments.find((seg) => seg.ref === i);
  check(!!pass && pass.exits, 'the predicted path passes through the sphere of Goliath');
  check(traj.segments.length === 3, 'the predicted path meets nothing else');

  const gm = world.starGm();
  const s = world.ship;
  const energy = (): number => (s.vx * s.vx + s.vy * s.vy) / 2 - gm / Math.hypot(s.x, s.y);
  const c: Controls = { ...neutralControls(), warp: true };
  let before = NaN;
  let inside = false;
  for (let k = 0; k < 20000; k++) {
    const e = energy();
    world.step(1 / 60, c, null);
    if (!inside && world.tele.sphere === i) {
      inside = true;
      before = e;
    } else if (inside && world.tele.sphere === -1) {
      break;
    }
  }
  check(inside && world.tele.sphere === -1, 'the ship flew through the sphere and out again');
  return { predicted: pass!.assist, flown: (energy() - before) / Math.hypot(s.vx, s.vy) };
}

test('passing behind a planet gains speed, passing in front of it loses speed, as predicted', () => {
  const behind = flyBy(2000);
  const front = flyBy(-2000);
  note(`behind: ${behind.flown.toFixed(1)} m/s (predicted ${behind.predicted.toFixed(1)}); in front: ${front.flown.toFixed(1)} m/s (predicted ${front.predicted.toFixed(1)})`);
  check(behind.flown > 8, `passing behind gained only ${behind.flown.toFixed(1)} m/s`);
  check(front.flown < -8, `passing in front lost only ${(-front.flown).toFixed(1)} m/s`);
  // The guidance quotes the gain between two samples of its path, the flight is measured frame by frame.
  near(behind.flown, behind.predicted, 1.5, 'gain behind the planet');
  near(front.flown, front.predicted, 1.5, 'loss in front of the planet');
});

test('beyond the fold limit the drive folds at escape speed, and only then', () => {
  const system = homeSystem();
  const at = 0.7;
  const r = system.foldRadius - 30;
  const outward = (factor: number): World => {
    const world = newWorld(system, 9);
    const v = world.systemEscapeSpeed(r) * factor;
    setState(world, null, r * Math.cos(at), r * Math.sin(at), v * Math.cos(at), v * Math.sin(at));
    for (let i = 0; i < 600 && !world.events.some((e) => e.type === 'fold' || e.type === 'limit'); i++) world.step(1 / 60, neutralControls(), null);
    return world;
  };
  const fast = outward(1.05);
  const fold = fast.events.find((e) => e.type === 'fold');
  check(!!fold, 'no fold above escape speed');
  if (fold && fold.type === 'fold') near(fold.bearing, at, 0.01, 'bearing of the fold');

  const slow = outward(0.9);
  check(!slow.events.some((e) => e.type === 'fold'), 'folded below escape speed');
  check(slow.events.some((e) => e.type === 'limit'), 'crossing the limit too slowly is reported');
});

// ---------------------------------------------------------------------------

suite('Engine and fuel');

/** Burn the whole tank in empty space; returns the speed gained and the seconds it took. */
function burnTank(fps: number, warp: boolean): { dv: number; seconds: number } {
  const world = newWorld(emptySpace(), 0);
  setState(world, null, 0, 1000, 0, 0);
  const c: Controls = { ...neutralControls(), engine: true, warp };
  let frames = 0;
  while (world.ship.fuel > 0 && frames < 100000) {
    world.step(1 / fps, c, null);
    frames++;
  }
  check(world.ship.power === 0, 'the engine stops when the tank is empty');
  check(world.events.some((e) => e.type === 'fuelOut'), 'the empty tank is reported');
  check(!world.dead, 'running out of fuel does not destroy the ship');
  return { dv: Math.hypot(world.ship.vx, world.ship.vy), seconds: frames / fps };
}

test('a full tank is worth 400 m/s, at any frame rate', () => {
  const spec = baseShipSpec();
  for (const fps of [30, 60, 144, 240]) {
    const { dv } = burnTank(fps, false);
    near(dv, spec.fuelCap * spec.efficiency, 0.01, `speed gained at ${fps} fps`);
  }
});

test('time warp does not make the engine or the thrusters stronger', () => {
  const plain = burnTank(60, false);
  const warped = burnTank(60, true);
  near(warped.dv, plain.dv, 0.01, 'speed gained with warp held');
  near(warped.seconds, plain.seconds, 0.05, 'seconds the tank lasts with warp held');

  const turn = (warp: boolean): World => {
    const world = newWorld(emptySpace(), 0);
    setState(world, null, 0, 1000, 20, 0);
    fly(world, 2, { warp });
    fly(world, 0.4, { warp, turn: 1, stabilizer: false });
    return world;
  };
  const a = turn(false);
  const b = turn(true);
  check(b.warp > WARP_MAX - 0.5, 'the warp was on');
  check(b.time > 3 * a.time, 'more game time passed under warp');
  near(b.ship.spin, a.ship.spin, 1e-9, 'spin after the same turn');
  near(b.ship.angle, a.ship.angle, 1e-9, 'heading after the same turn');
});

test('time warp eases off while the engine fires, and returns afterwards', () => {
  const world = newWorld(emptySpace(), 0);
  setState(world, null, 0, 1000, 20, 0);
  fly(world, 3, { warp: true });
  near(world.warp, WARP_MAX, 0.01, 'warp while coasting');
  fly(world, 1, { warp: true, engine: true });
  near(world.warp, 1, 0.01, 'warp during the burn');
  fly(world, 3, { warp: true });
  near(world.warp, WARP_MAX, 0.01, 'warp after the burn');
  fly(world, 0.5);
  near(world.warp, 1, 0.01, 'warp after the key is released');
});

/** Phases of a scripted flight: seconds (multiples of 1/6 s, whole frames at every tested rate) and what is held. */
const SCRIPT: Array<[number, Partial<Controls>]> = [
  [1.5, { engine: true }],
  [0.5, { engine: true, turn: 1 }],
  [0.5, { engine: true }],
  [0.5, { turn: -1 }],
  [1.0, { retrograde: true }],
  [2.0, {}],
];

/** Fly SCRIPT from Meridian Port with frame times from `frameTime`; returns the state relative to Tessa. */
function scripted(frameTime: () => number): { x: number; y: number; vx: number; vy: number; angle: number; fuel: number } {
  const system = homeSystem();
  const tessa = bodyNamed(system, 'Tessa');
  const world = newWorld(system, 20);
  world.land(tessa.index, tessa.station!.angle);
  for (const [seconds, held] of SCRIPT) {
    const c = { ...neutralControls(), ...held };
    let left = seconds;
    while (left > 1e-9) {
      const dt = Math.min(frameTime(), left);
      world.step(dt, c, null);
      left -= dt;
    }
  }
  check(!world.dead && world.ship.landed < 0, 'the scripted flight is still in the air');
  const eph = world.eph.all(world.time);
  const s = world.ship;
  const i = tessa.index;
  return { x: s.x - eph.px[i]!, y: s.y - eph.py[i]!, vx: s.vx - eph.vx[i]!, vy: s.vy - eph.vy[i]!, angle: s.angle, fuel: s.fuel };
}

test('the same inputs fly the same flight from 30 to 240 frames per second', () => {
  const ref = scripted(() => 1 / 120);
  let worstPos = 0;
  let worstVel = 0;
  const compare = (label: string, got: ReturnType<typeof scripted>): void => {
    const pos = Math.hypot(got.x - ref.x, got.y - ref.y);
    const vel = Math.hypot(got.vx - ref.vx, got.vy - ref.vy);
    worstPos = Math.max(worstPos, pos);
    worstVel = Math.max(worstVel, vel);
    check(pos < 0.25, `${label}: position differs by ${pos.toFixed(3)} m`);
    check(vel < 0.1, `${label}: velocity differs by ${vel.toFixed(3)} m/s`);
    near(got.angle, ref.angle, 0.01, `${label}: heading`);
    near(got.fuel, ref.fuel, 0.05, `${label}: fuel`);
  };
  for (const fps of [30, 60, 144, 240]) compare(`${fps} fps`, scripted(() => 1 / fps));
  const roll = dice(7);
  compare('uneven frames', scripted(() => 1 / 240 + roll() * (1 / 30 - 1 / 240)));
  const up = Math.hypot(ref.x, ref.y) - bodyNamed(homeSystem(), 'Tessa').radius;
  note(`after 6 s (${up.toFixed(0)} m up): position within ${worstPos.toFixed(3)} m, velocity within ${worstVel.toFixed(3)} m/s`);
});

// ---------------------------------------------------------------------------

suite('Take-off and touchdown');

/**
 * Hold the engine for 2.5 s on `body` at `angle`, starting at time `t0`.
 * Returns what went wrong, or '' when the ship rose cleanly (or, on a world
 * too heavy for the engine, stayed put).
 */
function takeOff(system: StarSystem, body: Body, angle: number, t0: number, thrust: number): string {
  const world = newWorld(system, t0);
  world.land(body.index, angle);
  const c: Controls = { ...neutralControls(), engine: true };
  let lifted = false;
  let lowest = Infinity;
  for (let f = 0; f < 150 && !world.dead; f++) {
    world.step(1 / 60, c, null);
    if (world.ship.landed < 0) {
      lifted = true;
      lowest = Math.min(lowest, relative(world, body).altitude);
    } else if (lifted) {
      return 'came down again';
    }
  }
  if (world.dead) return 'destroyed';
  // Gravity where the ship stands: its centre is a little above the ground.
  const r = body.radius + SHIP_CONTACT;
  if (body.gm / (r * r) >= thrust) return lifted ? 'lifted off a world heavier than the engine' : '';
  if (!lifted) return 'did not lift off';
  if (lowest < -1e-6) return `sank ${(-lowest).toFixed(3)} m into the ground`;
  if (relative(world, body).climb <= 0) return 'not climbing';
  return '';
}

/** Take off from 16 sides of every landable body of `system` at three moments; returns the failures. */
function takeOffEverywhere(system: StarSystem): { cases: number; failures: string[] } {
  const thrust = baseShipSpec().thrust;
  const failures: string[] = [];
  let cases = 0;
  for (const body of system.bodies) {
    if (!body.landable) continue;
    for (const t0 of [0, 37.3, 191.7]) {
      for (let k = 0; k < 16; k++) {
        cases++;
        const problem = takeOff(system, body, (k / 16) * TAU, t0, thrust);
        if (problem) failures.push(`${system.name}/${body.name} side ${k} at t=${t0}: ${problem}`);
      }
    }
  }
  return { cases, failures };
}

test('take-off from every side of every moving body of the home system', () => {
  const { cases, failures } = takeOffEverywhere(homeSystem());
  note(`${cases} take-offs`);
  check(failures.length === 0, `${failures.length} failed: ${failures.slice(0, 4).join('; ')}`);
});

test(
  'take-off from every side of every landable body of thirty generated systems',
  () => {
    let cases = 0;
    const failures: string[] = [];
    for (const seed of [1, 2, 3]) {
      for (const system of systemsOutward(seed, 5).slice(1)) {
        const result = takeOffEverywhere(system);
        cases += result.cases;
        failures.push(...result.failures);
      }
    }
    note(`${cases} take-offs`);
    check(failures.length === 0, `${failures.length} failed: ${failures.slice(0, 4).join('; ')}`);
  },
  { slow: true },
);

test('short taps of the engine on the ground never hurt the ship', () => {
  const system = homeSystem();
  for (const body of system.bodies) {
    if (!body.landable) continue;
    for (let k = 0; k < 8; k++) {
      const world = immune(newWorld(system, 12.5));
      world.land(body.index, k * 0.785);
      const c = neutralControls();
      for (let f = 0; f < 600 && !world.dead; f++) {
        c.engine = f % 40 < 14;
        world.step(1 / 60, c, null);
      }
      check(!world.dead && world.ship.hull === 100, `${body.name} side ${k}: hull ${world.ship.hull.toFixed(0)}${world.dead ? ', destroyed' : ''}`);
    }
  }
});

/** Touch down on Pip at `speed` with the ship leaning `tilt` radians; returns what happened. */
function touchDown(speed: number, tilt: number): { quality: string; hull: number } {
  const system = homeSystem();
  const pip = bodyNamed(system, 'Pip');
  const world = newWorld(system, 30);
  // The last 0.4 m of fall add a little speed: start slower by that much.
  const g = gravity(pip);
  const v0 = Math.sqrt(Math.max(0, speed * speed - 2 * g * 0.4));
  setAboveGround(world, pip, 1.1, v0, 0.4, tilt);
  for (let f = 0; f < 240 && world.ship.landed < 0 && !world.dead; f++) world.step(1 / 60, { ...neutralControls(), stabilizer: false }, null);
  const landed = world.events.find((e) => e.type === 'landed');
  const quality = world.dead ? 'destroyed' : landed && landed.type === 'landed' ? landed.quality : 'none';
  return { quality, hull: world.ship.hull };
}

test('a slow upright touchdown is safe, a rough one costs hull, a hard one destroys the ship', () => {
  const spec = baseShipSpec();
  const soft = touchDown(spec.gearSafe - 1, 0);
  check(soft.quality === 'safe' && soft.hull === 100, `at ${spec.gearSafe - 1} m/s: ${soft.quality}, hull ${soft.hull}`);
  const rough = touchDown((spec.gearSafe + spec.gearCrash) / 2, 0);
  check(rough.quality === 'rough' && rough.hull < 100 && rough.hull > 0, `at ${(spec.gearSafe + spec.gearCrash) / 2} m/s: ${rough.quality}, hull ${rough.hull}`);
  const harder = touchDown(spec.gearCrash - 2, 0);
  check(harder.hull < rough.hull, 'a harder landing costs more hull');
  const hard = touchDown(spec.gearCrash + 2, 0);
  check(hard.quality === 'destroyed', `at ${spec.gearCrash + 2} m/s: ${hard.quality}`);
});

test('a touchdown lying on its side is rough even when slow', () => {
  const upright = touchDown(3, 0.3);
  check(upright.quality === 'safe', `leaning 17°: ${upright.quality}`);
  const sideways = touchDown(3, 1.5);
  check(sideways.quality !== 'safe', `lying on its side: ${sideways.quality}`);
});

test('a landed ship rides along with its world', () => {
  const system = homeSystem();
  const pip = bodyNamed(system, 'Pip');
  const world = newWorld(system, 0);
  world.land(pip.index, 2);
  fly(world, 20, { warp: true });
  check(world.ship.landed === pip.index, 'still landed');
  const now = relative(world, pip);
  near(now.altitude, 0, 1e-6, 'altitude');
  near(now.speed, 0, 1e-9, 'speed relative to the ground');
});
