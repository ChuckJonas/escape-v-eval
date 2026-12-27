/**
 * Guidance: the predicted path is the path the ship flies, the braking mark
 * is safe to obey, the landing verdict is what happens, and the windows are
 * the right moments to leave.
 */

import { TAU, angleDiff } from '../src/core/math';
import { SHIP_CONTACT } from '../src/sim/constants';
import { currentAlert } from '../src/game/alerts';
import { Run } from '../src/game/run';
import { LAUNCH_NOW, TRANSFER_OPEN, departureAngle, launchWindow, transferWindow } from '../src/game/windows';
import { Hazards } from '../src/sim/hazards';
import { Predictor, Trajectory, type PathPoint, type TargetSpec } from '../src/sim/predictor';
import { baseShipSpec, neutralControls, type Controls } from '../src/sim/ship';
import { Ephemeris, orbitPeriod, type Body } from '../src/sim/system';
import type { World, WorldEvent } from '../src/sim/world';
import { check, near, note, suite, test } from './harness';
import { advance, bodyNamed, fly, gravity, homeSystem, newWorld, relative, setAboveGround, setOrbit, setState, systemsOutward } from './helpers';
import { Pilot } from './pilot';

suite('Prediction');

interface Coast {
  traj: Trajectory;
  /** Largest distance between the flown and the predicted position, metres. */
  error: number;
  /** The touchdown or the loss of the ship, if the flight ended in one, and when. */
  event: WorldEvent | null;
  eventTime: number;
  /** Closest the ship came to the centre of the target, and when. */
  closest: number;
  closestTime: number;
  /** Hull lost on the way. */
  damage: number;
}

/** Predict the path of `world`'s ship, then let it coast along it and compare. */
function coast(world: World, target: Body | null, maxTime: number, fps = 60, warp = false): Coast {
  const ship = world.ship;
  const predictor = new Predictor(world.system);
  predictor.field.chute = world.field.chute;
  const hazards = new Hazards(world.system);
  const traj = new Trajectory();
  const spec: TargetSpec | null = target ? { body: target.index, angle: null } : null;
  predictor.predict(
    { t0: world.time, state: ship, dragK: world.spec.dragK, target: spec, hull: ship.hull, damageRate: (f, t, x, y, vx, vy) => hazards.rate(f, t, x, y, vx, vy), maxTime },
    traj,
  );
  const c: Controls = { ...neutralControls(), warp };
  const p: PathPoint = { x: 0, y: 0, vx: 0, vy: 0, t: 0 };
  const hull = ship.hull;
  const out: Coast = { traj, error: 0, event: null, eventTime: 0, closest: Infinity, closestTime: 0, damage: 0 };
  world.events.length = 0;
  while (world.time < traj.tEnd && !world.dead && ship.landed < 0) {
    world.step(1 / fps, c, null);
    if (world.time <= traj.tEnd && !world.dead && ship.landed < 0) {
      traj.stateAt(world.time, p);
      out.error = Math.max(out.error, Math.hypot(p.x - ship.x, p.y - ship.y));
    }
    if (target) {
      const d = relative(world, target).dist;
      if (d < out.closest) {
        out.closest = d;
        out.closestTime = world.time;
      }
    }
  }
  out.event = world.events.find((e) => e.type === 'landed' || e.type === 'destroyed') ?? null;
  out.eventTime = world.time;
  out.damage = hull - ship.hull;
  return out;
}

/** The predicted impact and the real one agree: same body, same moment, same speed. */
function checkImpact(result: Coast, body: Body, fps: number): void {
  const impact = result.traj.impact;
  check(result.traj.end === 'impact' && !!impact, `predicted end: ${result.traj.end}`);
  check(impact!.body === body.index, 'predicted impact on another body');
  const e = result.event;
  check(!!e && (e.type === 'landed' || e.type === 'destroyed') && e.body === body.index, 'the flight did not end on that body');
  // The world notices the touchdown at the end of the step it happens in.
  check(result.eventTime >= impact!.t - 1e-6 && result.eventTime <= impact!.t + 1 / fps + 1e-6, `impact predicted at t=${impact!.t.toFixed(3)}, happened at ${result.eventTime.toFixed(3)}`);
  if (e && e.type === 'landed') near(e.speed, impact!.speed, 0.05, 'touchdown speed');
}

test('a hop through the air of Tessa, chute and all, comes down where and when predicted', () => {
  const system = homeSystem();
  const tessa = bodyNamed(system, 'Tessa');
  for (const fps of [30, 60, 240]) {
    const world = newWorld(system, 5, { ...baseShipSpec(), chute: true });
    world.land(tessa.index, 1.0);
    fly(world, 1.2, { engine: true });
    fly(world, 0.3, { engine: true, turn: 1 });
    fly(world, 0.4, { engine: true });
    const result = coast(world, null, 300, fps);
    checkImpact(result, tessa, fps);
    check(result.error < 0.02, `${fps} fps: flown path ${result.error.toFixed(4)} m off the predicted one`);
    if (fps === 60) note(`${(result.traj.tEnd - result.traj.t0).toFixed(1)} s of flight, largest deviation ${result.error.toFixed(5)} m`);
  }
});

/**
 * Lift off from Meridian Port in the launch window for Pip and burn until
 * the top of the path reaches the moon's orbit.  `offset` seconds late
 * (early when negative), and `extra` seconds of burn too many.
 */
function launchToPip(world: World, offset = 0, extra = 0): Body {
  const system = world.system;
  const tessa = bodyNamed(system, 'Tessa');
  const pip = bodyNamed(system, 'Pip');
  world.land(tessa.index, tessa.station!.angle);
  const window = (): number => launchWindow(world, { kind: 'body', body: pip.index })!;
  // Wait for the window: first until it is well ahead, then until it is here.
  const lead = Math.max(0.02, -offset);
  while (window() < lead + 3) fly(world, 0.25);
  while (window() > lead) world.step(Math.min(1 / 60, window() - lead + 1e-6), neutralControls(), null);
  if (offset > 0) fly(world, offset);
  const c: Controls = { ...neutralControls(), engine: true };
  const top = pip.orbit!.a - pip.radius;
  for (let i = 0; i < 600; i++) {
    world.step(1 / 60, c, null);
    if (world.ship.landed >= 0) continue;
    const { dist, speed } = relative(world, tessa);
    const energy = (speed * speed) / 2 - tessa.gm / dist;
    // A climb straight up tops out where its energy runs out.
    if (energy >= 0 || -tessa.gm / energy >= top) break;
  }
  if (extra > 0) fly(world, extra, { engine: true });
  return pip;
}

test('a launch in the window meets the moon: the path ends on Pip, and so does the flight', () => {
  const world = newWorld(homeSystem(), 0);
  const pip = launchToPip(world);
  const result = coast(world, pip, 300);
  checkImpact(result, pip, 60);
  check(result.error < 0.02, `flown path ${result.error.toFixed(4)} m off the predicted one`);
  note(`${(result.traj.tEnd - result.traj.t0).toFixed(1)} s of coasting, largest deviation ${result.error.toFixed(5)} m, arrival at ${result.traj.impact!.speed.toFixed(1)} m/s`);
});

test('an escape from Tessa follows its predicted path around the star for ten minutes', () => {
  const system = homeSystem();
  const tessa = bodyNamed(system, 'Tessa');
  const pip = bodyNamed(system, 'Pip');
  for (const [fps, warp] of [
    [60, false],
    [30, true],
    [240, false],
  ] as const) {
    const world = newWorld(system, 40);
    const eph = world.eph.all(world.time);
    const moonAt = Math.atan2(eph.py[pip.index]! - eph.py[tessa.index]!, eph.px[pip.index]! - eph.px[tessa.index]!);
    setOrbit(world, tessa, 185, moonAt + Math.PI, 1.6);
    const result = coast(world, null, 600, fps, warp);
    check(result.traj.segments.length >= 2, 'the predicted path leaves the sphere of Tessa');
    check(result.traj.end === 'horizon' || result.traj.end === 'orbit', `the predicted path ends in ${result.traj.end}`);
    check(result.eventTime >= result.traj.tEnd - 1e-6 && !result.event, 'the flight ended early');
    check(result.error < 0.05, `${fps} fps${warp ? ' with warp' : ''}: flown path ${result.error.toFixed(4)} m off the predicted one`);
    if (fps === 60) note(`largest deviation ${result.error.toFixed(5)} m over ${(result.traj.tEnd - result.traj.t0).toFixed(0)} s`);
  }
});

test('a fly-by of the gas giant and its moons follows the predicted path', () => {
  const system = homeSystem();
  const giant = bodyNamed(system, 'Goliath');
  const world = newWorld(system, 0);
  const eph = world.eph.all(0);
  const i = giant.index;
  const speed = Math.hypot(eph.vx[i]!, eph.vy[i]!);
  const ux = eph.vx[i]! / speed;
  const uy = eph.vy[i]! / speed;
  const dist = Math.hypot(eph.px[i]!, eph.py[i]!);
  // A pass that the moons Wick and Halcyon bend on the way (found by trying).
  setState(world, giant, ux * 4200 + (eph.px[i]! / dist) * 1500, uy * 4200 + (eph.py[i]! / dist) * 1500, -ux * 30, -uy * 30);
  const result = coast(world, null, 600, 60, true);
  const moons = result.traj.segments.filter((seg) => seg.ref >= 0 && system.bodies[seg.ref]!.kind === 'moon').length;
  check(moons >= 2, `the path meets ${moons} moons`);
  check(result.error < 0.2, `flown path ${result.error.toFixed(4)} m off the predicted one`);
  note(`${result.traj.segments.length} stretches through ${moons} moon spheres, largest deviation ${result.error.toFixed(4)} m`);
});

test('an aerobraking pass through the air of Brask follows the predicted path', () => {
  const system = homeSystem();
  const brask = bodyNamed(system, 'Brask');
  const world = newWorld(system, 3);
  const rp = brask.radius + 48;
  const ra = 300;
  const a = (ra + rp) / 2;
  const va = Math.sqrt(brask.gm * (2 / ra - 1 / a));
  setState(world, brask, ra, 0, 0, va);
  const before = relative(world, brask).speed;
  const result = coast(world, null, 120, 60);
  check(result.error < 0.05, `flown path ${result.error.toFixed(4)} m off the predicted one`);
  check(!!result.traj.atmo && result.traj.atmo.body === brask.index, 'the predicted path enters the air');
  const after = relative(world, brask);
  note(`largest deviation ${result.error.toFixed(5)} m; speed at the top fell from ${before.toFixed(1)} to about ${after.speed.toFixed(1)} m/s`);
});

test('a near miss of the target passes at the predicted distance and time', () => {
  const world = newWorld(homeSystem(), 0);
  // Too late for the window by a few seconds: the moon has gone by when the ship gets there.
  const pip = launchToPip(world, 6);
  const result = coast(world, pip, 200);
  const approach = result.traj.approach;
  check(!!approach && result.traj.impact?.body !== pip.index, 'expected a pass, not an impact');
  near(result.closest, approach!.dist, 0.05, 'closest distance to the moon');
  near(result.closestTime, approach!.t, 0.05, 'time of the closest pass');
  note(`passed ${approach!.alt.toFixed(1)} m above Pip, ${(approach!.t - result.traj.t0).toFixed(1)} s ahead`);
});

test('predicted hull damage on a hot path is the damage the flight takes', () => {
  const system = homeSystem();
  const world = newWorld(system, 0);
  // An orbit that dips inside the distance from the star where the hull starts to burn.
  const star = bodyNamed(system, 'Hearth');
  const ra = 2600;
  const rp = star.heatRadius * 0.92;
  const va = Math.sqrt(star.gm * (2 / ra - 2 / (ra + rp)));
  setState(world, null, ra, 0, 0, va);
  const result = coast(world, null, 120);
  check(result.traj.damage > 5 && result.traj.damage < 60, `the path costs ${result.traj.damage.toFixed(1)} hull`);
  near(result.damage, result.traj.damage, 0.5, 'hull lost');
  note(`predicted ${result.traj.damage.toFixed(1)}, flown ${result.damage.toFixed(1)} hull points`);
});

test('a launch at any moment while the window reads NOW meets the moon, heavy thumb or not', () => {
  const system = homeSystem();
  let flights = 0;
  let fastest = 0;
  for (const start of [0, 31, 77]) {
    // The prompt is up from 2.5 s before the window until it closes.
    for (const offset of [-LAUNCH_NOW, -1.5, -0.5, 0]) {
      for (const extra of [0, 0.15]) {
        const world = newWorld(system, start);
        const pip = launchToPip(world, offset, extra);
        const result = coast(world, pip, 300);
        flights++;
        const impact = result.traj.impact;
        check(!!impact && impact.body === pip.index, `start ${start}, launch ${offset} s off, ${extra} s too long: the path does not end on Pip`);
        fastest = Math.max(fastest, impact!.speed);
      }
    }
  }
  note(`${flights} launches, all on Pip; fastest arrival ${fastest.toFixed(1)} m/s`);
  check(fastest < 45, `arrival at ${fastest.toFixed(1)} m/s`);
});

// ---------------------------------------------------------------------------

suite('Landing guidance');

/** A run whose ship has been put above `name`: `altitude` up, sinking at `sink`, drifting sideways at `sideways`. */
function above(name: string, altitude: number, sink: number, sideways: number, chute = true, engine = ''): { run: Run; body: Body } {
  const run = new Run(5, false, false);
  if (!chute) run.sellItem('chute');
  if (engine) {
    const yard = bodyNamed(run.system, 'Sable');
    run.money = 5000;
    run.world.land(yard.index, yard.station!.angle);
    advance(run, 0.05);
    if (run.buyItem(engine) !== null) throw new Error(`could not fit ${engine}`);
    run.refuel(1000);
  }
  const body = bodyNamed(run.system, name);
  const at = 0.8;
  const r = body.radius + SHIP_CONTACT + altitude;
  const ux = Math.cos(at);
  const uy = Math.sin(at);
  setState(run.world, body, r * ux, r * uy, -sink * ux - sideways * uy, -sink * uy + sideways * ux);
  run.ship.angle = at;
  advance(run, 0.05);
  return { run, body };
}

test('a pilot who starts the burn when the BRAKE mark says so lands safely, even a quarter of a second late', () => {
  // Body, altitude, sink rate, sideways speed, whether the drogue chute is fitted, and the engine.
  const cases: Array<[string, number, number, number, boolean, string]> = [
    ['Tessa', 150, 0, 0, true, ''],
    ['Tessa', 60, 20, 12, true, ''],
    ['Tessa', 150, 0, 0, false, ''],
    ['Pip', 12, 6, 3, true, ''],
    ['Sable', 40, 5, 3, true, ''],
    ['Halcyon', 100, 8, 6, true, ''],
    // The heavy world, without a chute: it takes the stronger engine to stop above it.
    ['Brask', 200, 30, 0, false, 'mule'],
    ['Thimble', 20, 8, 2, true, ''],
    ['Wick', 60, 6, 5, true, ''],
  ];
  const lines: string[] = [];
  for (const [name, altitude, sink, sideways, chute, engine] of cases) {
    for (const reaction of [0, 0.25]) {
      const { run, body } = above(name, altitude, sink, sideways, chute, engine);
      const pilot = new Pilot(run, { reaction });
      const fuel = run.ship.fuel;
      const what = `${name} from ${altitude} m, ${reaction} s late`;
      const mark = run.guidance.brake;
      check(!mark || mark.eta > 0.5, `${what}: set-up starts past the braking mark`);
      const ok = pilot.land(body.index, 200);
      check(ok && !run.ended, `${what}: ${run.ended ? run.ended.text : 'did not land'}`);
      check(run.ship.hull === run.world.spec.hullMax, `${what}: hull ${run.ship.hull.toFixed(0)}`);
      check(run.ship.fuel < fuel, `${what}: set-up needs no braking`);
      if (reaction > 0) lines.push(`${name} ${(fuel - run.ship.fuel).toFixed(0)}`);
    }
  }
  note(`fuel used: ${lines.join(', ')}`);
});

test('the BRAKE mark comes before the last moment, and says when it is too late', () => {
  const { run } = above('Tessa', 150, 0, 0);
  let lead = Infinity;
  // Coast down: the mark appears with time to spare, then counts down to zero.
  advance(run, 60, {}, () => {
    const b = run.guidance.brake;
    if (b && lead === Infinity) lead = b.eta;
    return !!b && b.eta <= 0;
  });
  check(lead > 2 && lead < 60, `the mark appeared ${lead.toFixed(1)} s ahead`);
  check(!run.guidance.brake!.tooLate, 'too late already when the mark is reached');
  // Past the mark by a second and more: now it is too late, and the game says so.
  advance(run, 5, {}, () => !!run.guidance.brake && run.guidance.brake.tooLate);
  check(!!run.guidance.brake && run.guidance.brake.tooLate, 'never reported as too late');
  check(!!run.alert && run.alert.level === 'danger', 'no danger alert when it is too late to stop');
});

test('the landing verdict shown before touchdown is what happens', () => {
  const pipG = gravity(bodyNamed(homeSystem(), 'Pip'));
  let count = 0;
  for (const speed of [4.5, 6, 10, 15, 18.5, 23, 30]) {
    for (const tilt of [0, 0.3, 0.9, 1.4]) {
      const run = new Run(3, false, false);
      const pip = bodyNamed(run.system, 'Pip');
      // Two metres up, sinking so that the ground is met at `speed`.
      const height = 2;
      const r = pip.radius + SHIP_CONTACT + height;
      const sink = Math.sqrt(speed * speed - 2 * pipG * ((pip.radius * pip.radius) / (r * r)) * height);
      setAboveGround(run.world, pip, 2.5, sink, height, tilt);
      advance(run, 1 / 60);
      const first = run.guidance.landing;
      check(!!first, `${speed} m/s: no verdict shown before touchdown`);
      let verdict = first!.verdict;
      advance(run, 5, { stabilizer: false }, () => {
        if (run.guidance.landing) verdict = run.guidance.landing.verdict;
        return run.ship.landed >= 0 || !!run.ended;
      });
      const outcome = run.ended ? 'fatal' : run.ship.hull < run.world.spec.hullMax ? 'risky' : 'safe';
      check(verdict === outcome, `${speed} m/s leaning ${(tilt * 57.3).toFixed(0)}°: verdict ${verdict}, outcome ${outcome}`);
      count++;
    }
  }
  note(`${count} touchdowns`);
});

test('an impact far ahead is on the path but not shouted; close ahead it is an alert', () => {
  const { run } = above('Tessa', 280, 0, 0);
  const imp = run.guidance.impact;
  check(!!imp && imp.eta > 12, 'set-up: an impact well ahead');
  check(imp!.cls !== 'safe', `the impact ahead is classed ${imp!.cls}`);
  check(!imp!.imminent && run.alert === null, `alert ${imp!.eta.toFixed(0)} s before the impact: ${run.alert?.text}`);
  check(run.guidance.warpLimit > 1, 'time warp is still allowed');
  advance(run, 60, {}, () => !!run.guidance.impact && run.guidance.impact.eta < 6);
  check(run.guidance.impact!.imminent, 'not imminent six seconds before the impact');
  check(!!currentAlert(run), 'no alert six seconds before the impact');
  check(run.guidance.warpLimit === 1, 'time warp is cut before the impact');
});

test('the first flight is forgiving: a ship that just falls back from a short hop survives', () => {
  for (const burn of [1.2, 1.6, 2.2]) {
    const run = new Run(11, false, true);
    advance(run, 1);
    advance(run, burn, { engine: true });
    let top = 0;
    advance(run, 60, {}, () => {
      top = Math.max(top, run.world.tele.altitude);
      return run.ship.landed >= 0 || !!run.ended;
    });
    check(!run.ended, `after a ${burn} s burn (top ${top.toFixed(0)} m): ${run.ended?.text}`);
    check(run.ship.hull >= 40, `after a ${burn} s burn (top ${top.toFixed(0)} m): hull ${run.ship.hull.toFixed(0)}`);
    if (burn === 1.6) note(`a 1.6 s burn tops out at ${top.toFixed(0)} m; falling back without braking leaves ${run.ship.hull.toFixed(0)} hull`);
  }
});

// ---------------------------------------------------------------------------

suite('References and windows');

test('a change of reference body is announced', () => {
  const run = new Run(5, false, false);
  const tessa = bodyNamed(run.system, 'Tessa');
  const pip = bodyNamed(run.system, 'Pip');
  const eph = run.world.eph.all(run.clock);
  const moonAt = Math.atan2(eph.py[pip.index]! - eph.py[tessa.index]!, eph.px[pip.index]! - eph.px[tessa.index]!);
  setOrbit(run.world, tessa, 185, moonAt + Math.PI, 1.6);
  let announced = false;
  let signalled = false;
  const c = neutralControls();
  for (let i = 0; i < 60 * 60 && run.world.tele.ref !== -1; i++) {
    run.update(1 / 60, c);
    if (run.signals.includes('ref')) signalled = true;
    run.signals.length = 0;
    if (run.messages.notices.some((n) => n.text.startsWith('Reference body: Hearth system'))) announced = true;
  }
  check(run.world.tele.ref === -1, 'the ship never left the sphere of Tessa');
  check(signalled, 'no signal (sound) for the change of reference');
  check(announced || run.messages.notices.some((n) => n.text.startsWith('Reference body: Hearth system')), 'no notice of the change of reference');
});

test('the landing lock makes the ground ahead the reference before the ship is in its sphere', () => {
  const run = new Run(5, false, false);
  const pip = launchToPip(run.world);
  let lockedAt = Infinity;
  advance(run, 30, {}, () => {
    if (run.world.navLock === pip.index && lockedAt === Infinity) lockedAt = relative(run.world, pip).dist;
    return lockedAt < Infinity && run.world.tele.ref === pip.index;
  });
  check(run.world.tele.ref === pip.index, 'Pip did not become the reference');
  check(lockedAt > pip.soiOut, `locked only ${lockedAt.toFixed(0)} m from Pip, inside its sphere`);
  check(run.messages.notices.some((n) => n.text.startsWith('Reference body: Pip')), 'the lock was not announced');
});

test('the transfer window is the moment a half-ellipse around the star ends at the other planet', () => {
  let pairs = 0;
  let worst = 0;
  for (const system of [homeSystem(), ...systemsOutward(2, 4).slice(1)]) {
    const world = newWorld(system, 17);
    const gm = world.starGm();
    const eph = new Ephemeris(system);
    for (const p of system.planets) {
      for (const q of system.planets) {
        const from = system.bodies[p]!;
        const to = system.bodies[q]!;
        if (p === q || !from.landable || from.parent >= 0 || to.parent >= 0) continue;
        if (from.orbit!.e > 0.25 || to.orbit!.e > 0.25) continue;
        world.land(p, 0);
        const wait = transferWindow(world, { kind: 'body', body: q });
        check(wait !== null, `${from.name} to ${to.name}: no window`);
        const synodic = TAU / Math.abs(to.orbit!.n - from.orbit!.n);
        check(wait! >= -TRANSFER_OPEN && wait! < 1.3 * synodic, `${from.name} to ${to.name}: window in ${wait!.toFixed(0)} s, with the planets lining up every ${synodic.toFixed(0)} s`);
        // Leave 20 s after the window opens (the time it takes to get away from the planet).
        const leave = world.time + wait! + 20;
        eph.all(leave);
        const r1 = Math.hypot(eph.px[p]!, eph.py[p]!);
        const start = Math.atan2(eph.py[p]!, eph.px[p]!);
        // Half an ellipse from there to the far side of the star, out (or in) to where the target then is.
        let r2 = to.orbit!.a;
        for (let k = 0; k < 6; k++) {
          const semi = (r1 + r2) / 2;
          eph.all(leave + Math.PI * Math.sqrt((semi * semi * semi) / gm));
          r2 = Math.hypot(eph.px[q]!, eph.py[q]!);
        }
        const miss = Math.abs(angleDiff(start + Math.PI, Math.atan2(eph.py[q]!, eph.px[q]!)));
        worst = Math.max(worst, miss);
        check(miss < 0.01, `${from.name} to ${to.name}: the planet is ${(miss * 57.3).toFixed(1)}° from where the ellipse ends`);
        pairs++;
      }
    }
  }
  check(pairs >= 20, `only ${pairs} pairs of planets`);
  note(`${pairs} pairs of planets, largest miss ${(worst * 57.3).toFixed(2)}°`);
});

test('the departure mark points along the planet\'s motion to go outward, against it to go inward', () => {
  const system = homeSystem();
  const tessa = bodyNamed(system, 'Tessa');
  const world = newWorld(system, 50);
  world.land(tessa.index, 1);
  const eph = world.eph.all(world.time);
  const along = Math.atan2(eph.vy[tessa.index]!, eph.vx[tessa.index]!);
  const out = departureAngle(world, { kind: 'body', body: bodyNamed(system, 'Sable').index });
  const inward = departureAngle(world, { kind: 'body', body: bodyNamed(system, 'Cinder').index });
  const gate = departureAngle(world, { kind: 'gate', route: 0 });
  check(out !== null && Math.abs(angleDiff(out, along)) < 1e-9, 'outward: not along the motion of Tessa');
  check(inward !== null && Math.abs(angleDiff(inward, along + Math.PI)) < 1e-9, 'inward: not against the motion of Tessa');
  check(gate !== null && Math.abs(angleDiff(gate, along)) < 1e-9, 'to a gate: not along the motion of Tessa');
  check(departureAngle(world, { kind: 'body', body: bodyNamed(system, 'Pip').index }) === null, 'a mark for a target at this planet');
  const period = orbitPeriod(tessa.orbit!);
  check(period > 100, 'set-up');
});
