/**
 * Flight control: turning, the stabilizer, the prograde and retrograde
 * holds, and the main engine.
 */

import { angleDiff } from '../src/core/math';
import { ENGINE_IDLE, ENGINE_RAMP, STABILIZER_DELAY, baseShipSpec, neutralControls, type Controls } from '../src/sim/ship';
import type { World } from '../src/sim/world';
import { check, near, note, suite, test } from './harness';
import { Audit, bodyNamed, dice, emptySpace, fly, homeSystem, newWorld, setOrbit, setState } from './helpers';

suite('Flight control');

const spec = baseShipSpec();
const HANDS_OFF: Partial<Controls> = { stabilizer: false };

/** A ship drifting through empty space at 20 m/s along +x, nose up. */
function drifting(): World {
  const world = newWorld(emptySpace(), 0);
  setState(world, null, 0, 1000, 20, 0);
  world.ship.angle = Math.PI / 2;
  return world;
}

test('the stabilizer is on when a flight begins', () => {
  check(neutralControls().stabilizer, 'stabilizer off by default');
});

test('left turns counter-clockwise, right clockwise, and the ship keeps turning until stopped', () => {
  const world = drifting();
  const s = world.ship;
  fly(world, 0.3, { turn: 1, stabilizer: false });
  near(s.spin, spec.rcsAccel * 0.3, 1e-9, 'spin after 0.3 s of left');
  check(s.rcs === 1, 'the left-turn thrusters show as firing');
  const heading = s.angle;
  fly(world, 1, HANDS_OFF);
  near(s.spin, spec.rcsAccel * 0.3, 1e-9, 'spin a second after letting go');
  near(s.angle - heading, spec.rcsAccel * 0.3, 1e-9, 'angle turned in that second');
  check(s.rcs === 0, 'no thruster fires with hands off and the stabilizer off');
  fly(world, 0.6, { turn: -1, stabilizer: false });
  near(s.spin, -spec.rcsAccel * 0.3, 1e-9, 'spin after 0.6 s of right');
});

test('the thrusters stop adding spin at their rate limit', () => {
  const world = drifting();
  fly(world, 3, { turn: 1, stabilizer: false });
  near(world.ship.spin, spec.rcsMaxRate, 1e-9, 'spin');
  check(world.ship.rcs === 0, 'thrusters idle at the limit');
});

test('the stabilizer stops the rotation shortly after the keys are released, wherever the nose then points', () => {
  for (const [seconds, dir] of [
    [0.2, 1],
    [0.45, -1],
    [0.1, 1],
  ] as const) {
    const world = drifting();
    const s = world.ship;
    fly(world, seconds, { turn: dir });
    const spin = s.spin;
    const heading = s.angle;
    fly(world, STABILIZER_DELAY - 0.02);
    near(s.spin, spin, 1e-9, 'spin during the delay');
    check(s.rcs === 0, 'no thruster fires during the delay');
    fly(world, 1.5);
    near(s.spin, 0, 1e-9, 'spin after the stabilizer fired');
    check(s.rcs === 0, 'thrusters idle once the rotation has stopped');
    // It ends where the rotation runs out: the delay, then the braking arc.  No direction is chosen.
    const arc = spin * STABILIZER_DELAY + (Math.sign(spin) * spin * spin) / (2 * spec.rcsAccel);
    near(s.angle - heading, arc, 0.002, `turned after releasing a ${seconds} s turn`);
  }
});

test('with the stabilizer off nothing stops the rotation', () => {
  const world = drifting();
  fly(world, 0.3, { turn: 1, stabilizer: false });
  const spin = world.ship.spin;
  fly(world, 5, HANDS_OFF);
  near(world.ship.spin, spin, 1e-9, 'spin after five seconds');
});

/** In orbit around Tessa, moving against the planet's own motion; nose pointing away from the planet. */
function orbiting(): { world: World; planet: number } {
  const system = homeSystem();
  const tessa = bodyNamed(system, 'Tessa');
  const world = newWorld(system, 14);
  const eph = world.eph.all(world.time);
  // Where the orbital velocity (counter-clockwise) is opposite to the planet's velocity.
  const at = Math.atan2(eph.vy[tessa.index]!, eph.vx[tessa.index]!) + Math.PI / 2;
  setOrbit(world, tessa, 190, at);
  world.ship.angle = at;
  return { world, planet: tessa.index };
}

for (const [name, key, offset] of [
  ['prograde', 'prograde', 0],
  ['retrograde', 'retrograde', Math.PI],
] as const) {
  test(`holding ${name} turns the ship ${offset === 0 ? 'along' : 'against'} its direction of travel and keeps it there`, () => {
    const { world, planet } = orbiting();
    const s = world.ship;
    const off = (): number => Math.abs(angleDiff(s.angle, world.tele.travelAngle! + offset));
    check(world.tele.ref === planet, 'the reference is the planet');
    // Travel is measured against the reference body, not the star: here the two point opposite ways.
    const starFrame = Math.atan2(s.vy, s.vx);
    check(Math.abs(angleDiff(starFrame, world.tele.travelAngle!)) > 2.5, 'set-up: travel relative to the planet differs from travel around the star');

    fly(world, 3, { [key]: true });
    check(off() < 0.02, `${(off() * 57.3).toFixed(1)}° off after three seconds`);
    let worst = 0;
    for (let i = 0; i < 20; i++) {
      fly(world, 0.5, { [key]: true });
      worst = Math.max(worst, off());
    }
    check(worst < 0.02, `drifted ${(worst * 57.3).toFixed(1)}° off while held`);
    note(`held within ${(worst * 57.3).toFixed(2)}° while the direction of travel turned`);

    // Released: the stabilizer takes over.  The ship stops turning and keeps the heading it has.
    fly(world, 1);
    near(s.spin, 0, 1e-9, 'spin after release');
    const heading = s.angle;
    fly(world, 5);
    near(s.angle, heading, 1e-9, 'heading five seconds after release');
    check(off() > 0.3, 'the direction of travel has moved on without the ship');
  });
}

test('a turn key overrides a hold', () => {
  const { world } = orbiting();
  fly(world, 3, { prograde: true });
  const spin = world.ship.spin;
  fly(world, 0.3, { prograde: true, turn: 1 });
  near(world.ship.spin - spin, spec.rcsAccel * 0.3, 1e-9, 'spin gained');
});

test('engine power builds up while held, and stops on release', () => {
  const world = drifting();
  const s = world.ship;
  const c: Controls = { ...neutralControls(), engine: true };
  world.step(1 / 60, c, null);
  near(s.power, ENGINE_IDLE + 1 / 60 / ENGINE_RAMP, 1e-9, 'power after the first frame');
  fly(world, 0.4 - 1 / 60, { engine: true });
  near(s.power, ENGINE_IDLE + 0.4 / ENGINE_RAMP, 1e-9, 'power after 0.4 s');
  // The push so far: the power ramp integrated, along the nose (up).
  near(s.vy, spec.thrust * (ENGINE_IDLE * 0.4 + (0.4 * 0.4) / (2 * ENGINE_RAMP)), 1e-6, 'speed gained in 0.4 s');
  near(s.vx, 20, 1e-9, 'speed across the nose');
  fly(world, 0.6, { engine: true });
  near(s.power, 1, 1e-12, 'power after a second');
  world.step(1 / 60, neutralControls(), null);
  check(s.power === 0, 'power after release');
  const speed = s.vy;
  fly(world, 1);
  near(s.vy, speed, 1e-9, 'speed while coasting');
});

test('whatever the pilot does, the ship moves only by gravity, engine and thrusters', () => {
  // On an orbit around the star, on the far side from the giant: gravity, but nothing to hit.
  const system = homeSystem();
  const giant = bodyNamed(system, 'Goliath');
  const world = newWorld(system, 7);
  const eph = world.eph.all(world.time);
  const at = Math.atan2(eph.py[giant.index]!, eph.px[giant.index]!) + Math.PI;
  const r = 10500;
  const v = Math.sqrt(world.starGm() / r);
  setState(world, null, r * Math.cos(at), r * Math.sin(at), -v * Math.sin(at), v * Math.cos(at));
  const audit = new Audit(() => world);
  const roll = dice(3);
  const c = neutralControls();
  for (let frame = 0; frame < 120 * 40 && !world.dead && world.ship.landed < 0; frame++) {
    if (frame % 30 === 0) {
      // A new, arbitrary combination of keys every quarter of a second.
      c.turn = roll() < 0.3 ? 1 : roll() < 0.4 ? -1 : 0;
      c.engine = roll() < 0.25;
      c.prograde = roll() < 0.2;
      c.retrograde = !c.prograde && roll() < 0.2;
      c.stabilizer = roll() < 0.8;
    }
    audit.before();
    world.step(1 / 120, c, null);
    audit.after();
  }
  audit.verify();
  check(audit.burning > 300 && audit.turning > 300, `too little happened: ${audit.burning} frames of engine, ${audit.turning} of thrusters`);
  note(`${audit.frames} frames, ${audit.burning} with the engine, ${audit.turning} with thrusters`);
});
