/**
 * The universe generator: the same seed gives the same galaxy, every system
 * obeys the rules the physics relies on, and it gets harsher further out.
 */

import { angleDiff } from '../src/core/math';
import { placeArrival } from '../src/game/arrival';
import { PREDICT_HORIZON } from '../src/game/balance';
import { stranded } from '../src/game/lift';
import { fit, stockLoadout } from '../src/game/upgrades';
import { Galaxy, HOME_ID } from '../src/gen/galaxy';
import { Hazards } from '../src/sim/hazards';
import { Predictor, Trajectory } from '../src/sim/predictor';
import type { Body, StarSystem } from '../src/sim/system';
import { check, note, suite, test } from './harness';
import { gravity, newShip, systemsOutward } from './helpers';

suite('Universe');

/** Many systems: along a path outward and its side branches, for several run seeds. */
function manySystems(seeds: number, depth: number): StarSystem[] {
  const out: StarSystem[] = [];
  for (let seed = 1; seed <= seeds; seed++) out.push(...systemsOutward(seed, depth).slice(1));
  return out;
}

test('the same seed always builds the same galaxy, another seed another', () => {
  const ids = ['0', '0.1', '0.1.0', '0.2.1.0.1', '0.0.1.1.0.0.1.0'];
  for (const id of ids) {
    const a = JSON.stringify(new Galaxy(42).system(id));
    const b = JSON.stringify(new Galaxy(42).system(id));
    check(a === b, `system ${id} differs between two galaxies of the same seed`);
    if (id !== HOME_ID) check(a !== JSON.stringify(new Galaxy(43).system(id)), `system ${id} is the same for another seed`);
  }
  // A system is the same when the player comes back to it.
  const galaxy = new Galaxy(7);
  check(galaxy.system('0.1.1') === galaxy.system('0.1.1'), 'a second visit builds a new system');
});

test('the home system has the same worlds in every run', () => {
  const shape = (seed: number): string =>
    JSON.stringify(
      new Galaxy(seed).system(HOME_ID).bodies.map((b) => [b.name, b.kind, b.cls, b.gm, b.radius, b.orbit?.a, b.orbit?.e, b.landable, b.atmosphere, b.station?.name, b.station?.shipyard]),
    );
  check(shape(1) === shape(99), 'the home system differs between seeds');
  const home = new Galaxy(5).system(HOME_ID);
  const port = home.bodies.find((b) => b.station?.name === 'Meridian Port');
  check(!!port && port.name === 'Tessa' && port.station!.shipyard && port.station!.fuel && port.station!.repair, 'Meridian Port on Tessa with fuel, repairs and a shipyard');
  check(home.routes.length === 3 && home.routes.every((r) => !r.back), 'three gates lead out of the home system');
});

/** Everything wrong with the layout of a system. */
function layoutErrors(sys: StarSystem): string[] {
  const errs: string[] = [];
  const B = sys.bodies;
  const planets = sys.planets.map((i) => B[i]!).sort((a, b) => a.orbit!.a - b.orbit!.a);
  for (let i = 0; i + 1 < planets.length; i++) {
    const p = planets[i]!;
    const q = planets[i + 1]!;
    if (p.parent >= 0 || q.parent >= 0) continue;
    if (p.orbit!.a * (1 + p.orbit!.e) + p.soiOut > q.orbit!.a * (1 - q.orbit!.e) - q.soiOut) errs.push(`spheres of ${p.name} and ${q.name} overlap`);
  }
  for (const p of planets) {
    const moons = p.children.map((i) => B[i]!).sort((a, b) => a.orbit!.a - b.orbit!.a);
    let floor = p.radius + (p.atmosphere?.height ?? 0);
    if (p.ring) floor = Math.max(floor, p.ring.outer);
    for (const m of moons) {
      if (m.orbit!.a - m.soiOut < floor) errs.push(`sphere of ${m.name} reaches down to ${p.name}, its air or ring, or the moon below`);
      if (m.orbit!.a + m.soiOut > p.soiIn) errs.push(`sphere of ${m.name} reaches out of the tide-free sphere of ${p.name}`);
      if (m.soiIn < m.radius + 5) errs.push(`no room to orbit ${m.name}`);
      floor = m.orbit!.a + m.soiOut;
    }
    if (p.soiIn < p.radius * 1.02) errs.push(`sphere of ${p.name} is inside its surface`);
  }
  const inner = planets[0];
  if (inner) {
    for (const s of sys.stars) {
      const star = B[s]!;
      const reach = (star.orbit ? star.orbit.a * (1 + star.orbit.e) : 0) + star.radius;
      if (inner.orbit!.a * (1 - inner.orbit!.e) - inner.soiOut < reach * 1.3) errs.push(`${inner.name} is too close to ${star.name}`);
    }
  }
  const far = Math.max(...planets.map((p) => p.orbit!.a * (1 + p.orbit!.e)));
  if (sys.foldRadius < far * 1.1) errs.push('the fold limit is inside the planets');
  if (!B.some((b) => b.station && b.station.fuel)) errs.push('no port with fuel');
  for (const b of B) {
    if (b.station && (!b.landable || b.kind === 'minor' || b.kind === 'star')) errs.push(`port on ${b.name}, where nothing can land`);
    if (b.kind === 'star' && b.landable) errs.push(`${b.name} is a star with a surface`);
  }
  if (new Set(B.map((b) => b.name)).size !== B.length) errs.push('two bodies share a name');
  const back = sys.routes.filter((r) => r.back).length;
  const out = sys.routes.length - back;
  if (back !== (sys.depth === 0 ? 0 : 1) || out < 2 || out > 3) errs.push(`${back} routes back, ${out} outward`);
  if (planets.length < 2) errs.push(`only ${planets.length} planets`);
  return errs;
}

test('every generated system keeps the rules of placement', () => {
  const systems = manySystems(60, 10);
  const bad: string[] = [];
  for (const sys of systems) {
    const errs = layoutErrors(sys);
    if (errs.length > 0) bad.push(`${sys.name} (${sys.id}): ${errs.join('; ')}`);
  }
  note(`${systems.length} systems`);
  check(bad.length === 0, `${bad.length} systems break a rule, e.g. ${bad.slice(0, 3).join(' | ')}`);
});

test('gates lead to systems that lead back, in the opposite direction', () => {
  const galaxy = new Galaxy(11);
  let id = HOME_ID;
  for (let d = 0; d < 8; d++) {
    const here = galaxy.system(id);
    for (const route of here.routes) {
      const there = galaxy.system(route.to);
      const back = there.routes.find((r) => r.to === id);
      check(!!back, `${there.name} has no route back to ${here.name}`);
      check(Math.abs(angleDiff(route.bearing + Math.PI, back!.bearing)) < 1e-9, `the way back from ${there.name} does not face ${here.name}`);
    }
    id = galaxy.node(id).children[d % 2]!;
  }
  const path = galaxy.path('0.1.0', '0.2');
  check(path.join(' ') === '0.1 0 0.2', `path from 0.1.0 to 0.2: ${path.join(' ')}`);
});

test('where a system has ground the stock ship can leave, a port stands on such ground', () => {
  const stock = fit(stockLoadout()).spec;
  const systems = manySystems(60, 10);
  let friendly = 0;
  let hard = 0;
  for (const sys of systems) {
    const grounds = sys.bodies.filter((b) => b.landable && b.kind !== 'minor');
    const light = (b: Body): boolean => gravity(b) <= 17;
    if (grounds.some(light)) {
      check(sys.bodies.some((b) => b.station && light(b)), `${sys.name}: light ground, but every port is on heavy ground`);
    }
    if (sys.bodies.some((b) => b.station && b.station.fuel && !stranded(b, stock))) friendly++;
    else hard++;
  }
  note(`${friendly} of ${systems.length} systems have a fuel port the stock ship can leave again; ${hard} do not`);
  check(friendly >= 0.97 * systems.length, `${hard} systems strand a stock ship`);
});

test('systems get harsher with distance from home', () => {
  const near: StarSystem[] = [];
  const far: StarSystem[] = [];
  for (const sys of manySystems(60, 10)) {
    if (sys.depth <= 2) near.push(sys);
    else if (sys.depth >= 8) far.push(sys);
  }
  const mean = (list: StarSystem[], f: (s: StarSystem) => number): number => list.reduce((sum, s) => sum + f(s), 0) / list.length;
  const worlds = (s: StarSystem): Body[] => s.bodies.filter((b) => b.kind === 'planet' && b.landable);
  const stats: Array<[string, (s: StarSystem) => number, 'more' | 'less']> = [
    ['gravity of the planets', (s) => worlds(s).reduce((sum, b) => sum + gravity(b), 0) / Math.max(1, worlds(s).length), 'more'],
    ['strange stars', (s) => (s.traits.some((t) => ['binary star', 'blue giant', 'pulsar', 'black hole', 'white dwarf'].includes(t)) ? 1 : 0), 'more'],
    ['ports', (s) => s.bodies.filter((b) => b.station).length, 'less'],
    ['shipyards', (s) => (s.bodies.some((b) => b.station?.shipyard) ? 1 : 0), 'less'],
    ['prices', (s) => Math.min(...s.bodies.filter((b) => b.station).map((b) => b.station!.priceMul)), 'more'],
    ['size', (s) => s.foldRadius, 'more'],
  ];
  const lines: string[] = [];
  for (const [name, f, way] of stats) {
    const a = mean(near, f);
    const b = mean(far, f);
    lines.push(`${name} ${a.toFixed(2)} -> ${b.toFixed(2)}`);
    check(way === 'more' ? b > a * 1.1 : b < a * 0.9, `${name}: ${a.toFixed(2)} near home, ${b.toFixed(2)} far out`);
  }
  note(`${near.length} systems within 2 jumps, ${far.length} from 8 jumps on: ${lines.join(', ')}`);
});

/** Arrivals through every gate of `systems`, each checked with the predictor the guidance uses. */
function arrivalSweep(systems: StarSystem[], times: number[]): { arrivals: number; lanes: number; unsafe: string[]; passes: number[] } {
  const fittings = fit(stockLoadout());
  const result = { arrivals: 0, lanes: 0, unsafe: [] as string[], passes: [] as number[] };
  for (const sys of systems) {
    const predictor = new Predictor(sys);
    const hazards = new Hazards(sys);
    const traj = new Trajectory();
    for (const route of sys.routes) {
      for (const time of times) {
        const ship = newShip(fittings.spec);
        const lane = placeArrival(sys, route.bearing, ship, time, fittings.spec, fittings.tolerance);
        predictor.predict(
          {
            t0: time,
            state: ship,
            dragK: fittings.spec.dragK,
            target: lane ? { body: lane.world, angle: null } : null,
            hull: ship.hull,
            damageRate: (f, t, x, y, vx, vy) => hazards.rate(f, t, x, y, vx, vy),
            maxTime: PREDICT_HORIZON,
          },
          traj,
        );
        result.arrivals++;
        const bad = (why: string): void => void result.unsafe.push(`${sys.name} (${sys.id}): ${why}`);
        const leaves = traj.end === 'jump' || traj.end === 'deep';
        if (Math.hypot(ship.x, ship.y) >= sys.foldRadius) bad('arrives outside the fold limit');
        else if (Math.abs(angleDiff(Math.atan2(ship.y, ship.x), route.bearing)) > 0.5) bad('arrives far from the gate it came through');
        else if (traj.end === 'impact' || traj.end === 'burnup') bad(`the path ends in ${traj.end}`);
        else if (traj.damage > 2) bad(`the path costs ${traj.damage.toFixed(0)} hull`);
        else if (!lane && leaves) bad(`the first orbit ends in ${traj.end}`);
        if (!lane) continue;

        // A lane: the coasting ship passes the world of a port the stock ship can use, where and when the lane says.
        result.lanes++;
        const port = sys.bodies[lane.port]!;
        const world = sys.bodies[lane.world]!;
        const pass = traj.approach;
        result.passes.push(lane.time - time);
        if (!port.station || !port.station.fuel || stranded(port, fittings.spec)) bad(`the lane leads to ${port.name}, which is no port the ship can use`);
        else if (lane.world !== (port.kind === 'moon' ? port.parent : port.index)) bad('the lane passes another world than that of its port');
        else if (!pass || !pass.inSphere || Math.abs(pass.t - lane.time) > 0.5 || Math.abs(pass.dist - lane.distance) > 0.5) bad('the ship does not pass where the lane says');
        else if (lane.distance < world.radius + (world.atmosphere?.height ?? 0) + 10 || lane.distance > world.soiIn) bad(`the lane passes ${world.name} at ${lane.distance.toFixed(0)} m`);
        else if (leaves && traj.tEnd - lane.time < 150) bad(`the lane leaves the system ${(traj.tEnd - lane.time).toFixed(0)} s after the pass`);
      }
    }
  }
  return result;
}

function reportArrivals(r: ReturnType<typeof arrivalSweep>, lanesAtLeast: number): void {
  const passes = r.passes.sort((a, b) => a - b);
  note(`${r.arrivals} arrivals, ${r.unsafe.length} unsafe; ${r.lanes} on a lane to a port, passing it after ${passes[passes.length >> 1]!.toFixed(0)} s (median)`);
  check(r.unsafe.length <= 0.002 * r.arrivals, `${r.unsafe.length} of ${r.arrivals} unsafe, e.g. ${r.unsafe.slice(0, 3).join(' | ')}`);
  check(r.lanes >= lanesAtLeast * r.arrivals, `only ${r.lanes} of ${r.arrivals} arrivals are on a lane`);
}

test('a ship arriving through a gate coasts safely, and near home on a lane that passes a port', () => {
  const near = arrivalSweep(manySystems(5, 3), [40]);
  reportArrivals(near, 0.8);
});

test(
  'arrivals stay safe far from home, where lanes get rarer',
  () => {
    const all = arrivalSweep(manySystems(12, 10), [40, 333]);
    reportArrivals(all, 0.6);
  },
  { slow: true },
);
