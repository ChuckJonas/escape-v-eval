/**
 * Whole flights, flown by the test pilot with the baseline controls and the
 * cues the game shows: the proof that the game can be played from the first
 * lift-off to a port under another star, and what that costs in fuel.  Then
 * the autopilots, audited frame by frame: they fly with the same thrusters
 * and the same engine the pilot has.
 *
 * These take a while: `--quick` skips them.
 */

import { Run } from '../src/game/run';
import { FIRST_JUMP_STAGE, SCHOOL_STAGES } from '../src/game/story';
import { neutralControls } from '../src/sim/ship';
import type { Body } from '../src/sim/system';
import { check, note, suite, test } from './harness';
import { Audit, advance, bodyNamed, immune, relative, setOrbit, setState } from './helpers';
import { bodyIndex, easiestPort, flyHop, flyJump, flyLane, flyShakedown, flyTo, flyToMoon } from './flights';
import { Pilot } from './pilot';

const SLOW = { slow: true };

suite('Whole flights');

test(
  'flight school can be flown by the cues, also by a pilot who is late on every one',
  () => {
    const lines: string[] = [];
    for (const reaction of [0.1, 0.4]) {
      for (const seed of [21, 4]) {
        const run = new Run(seed, false, true);
        const p = new Pilot(run, { reaction });
        const what = `seed ${seed}, ${reaction} s late`;
        check(flyShakedown(p), `${what}: shakedown failed${run.ended ? ': ' + run.ended.text : ''}`);
        // The splash of fuel aboard is enough for the climb and for a landing the gear takes.
        // (The hull is mended when the flight is done, so the notice is the witness.)
        const rough = run.messages.notices.find((n) => n.text.startsWith('Rough landing'));
        check(!rough, `${what}: ${rough?.text}`);
        check(flyHop(p), `${what}: first hop failed${run.ended ? ': ' + run.ended.text : ''}`);
        check(run.stage === SCHOOL_STAGES && run.score === 160, `${what}: stage ${run.stage}, score ${run.score}`);
        check(run.ship.hull >= 90, `${what}: hull ${run.ship.hull.toFixed(0)}`);
        lines.push(`${(run.world.spec.fuelCap - run.ship.fuel).toFixed(0)} fuel, hull ${run.ship.hull.toFixed(0)}`);
      }
    }
    note(`both school flights: ${lines.join('; ')}`);
  },
  SLOW,
);

test(
  'Moonshot: lift off in the launch window, coast to Pip, land at the depot',
  () => {
    const lines: string[] = [];
    for (const seed of [21, 4, 9]) {
      const run = new Run(seed, false, false);
      const p = new Pilot(run);
      check(run.stage === SCHOOL_STAGES, 'set-up: a run after flight school');
      const ok = flyToMoon(p, bodyIndex(p, 'Pip'));
      check(ok && !run.ended, `seed ${seed}: ${run.ended ? run.ended.text : 'did not reach Pip'}`);
      check(run.stage === SCHOOL_STAGES + 1 && run.score === 200, `seed ${seed}: stage ${run.stage}, score ${run.score}`);
      check(run.ship.hull === 100, `seed ${seed}: hull ${run.ship.hull.toFixed(0)}`);
      const used = run.world.spec.fuelCap - run.ship.fuel;
      check(used < 200, `seed ${seed}: ${used.toFixed(0)} fuel used`);
      lines.push(`${used.toFixed(0)} fuel in ${p.elapsed.toFixed(0)} s`);
    }
    note(lines.join('; '));
  },
  SLOW,
);

test(
  'from Pip to Sable Yard, through a gate, and to a port under another star, on the stock ship',
  () => {
    for (const seed of [21, 4]) {
      const run = new Run(seed, false, false);
      const p = new Pilot(run);
      const what = `seed ${seed}`;
      const lines: string[] = [];
      const leg = (name: string, ok: boolean): void => {
        check(ok && !run.ended, `${what}: ${name} failed${run.ended ? ': ' + run.ended.text : ''}`);
        lines.push(`${name} ${(run.world.spec.fuelCap - run.ship.fuel).toFixed(0)} fuel`);
        run.refuel(1000);
        run.repair(1000);
      };
      leg('Pip', flyToMoon(p, bodyIndex(p, 'Pip')));
      leg('Sable', flyTo(p, bodyIndex(p, 'Sable'), 380));
      check(run.stage === FIRST_JUMP_STAGE, `${what}: stage ${run.stage} at Sable Yard`);

      // Out through the gate that asks least of the ship: the first outward one.
      const route = run.system.routes.findIndex((r) => !r.back);
      const home = run.system.id;
      const jumped = flyJump(p, route);
      check(jumped && run.system.id !== home && run.system.depth === 1, `${what}: the jump failed${run.ended ? ': ' + run.ended.text : ''}`);
      lines.push(`jump ${(run.world.spec.fuelCap - run.ship.fuel).toFixed(0)} fuel`);
      // The lane leads to a port, and the pilot is told when to brake; where there is no lane, the easiest port has to be found.
      const port = run.lane ? run.lane.port : easiestPort(p);
      check(port >= 0, `${what}: no port for the stock ship in ${run.system.name}`);
      const landed = run.lane ? flyLane(p) : flyTo(p, port, run.ship.fuel - 20);
      check(landed && !run.ended, `${what}: no landing at ${run.system.bodies[port]!.name}${run.ended ? ': ' + run.ended.text : ''}`);
      check(run.stage === FIRST_JUMP_STAGE + 1, `${what}: stage ${run.stage} after the first port`);
      check(run.score === 200 + 400 + 900, `${what}: score ${run.score}`);
      lines.push(`port ${(run.world.spec.fuelCap - run.ship.fuel).toFixed(0)} fuel, hull ${run.ship.hull.toFixed(0)}, ${p.elapsed.toFixed(0)} s in all`);
      note(`${what}: ${lines.join(', ')}`);
    }
  },
  SLOW,
);

// ---------------------------------------------------------------------------

suite('Autopilots');

/** A run with `items` bought at Sable Yard, and a full tank. */
function equipped(items: string[]): Run {
  const run = new Run(6, false, false);
  run.money = 20000;
  const yard = bodyNamed(run.system, 'Sable');
  run.world.land(yard.index, yard.station!.angle);
  advance(run, 0.05);
  for (const id of items) {
    const refusal = run.buyItem(id);
    if (refusal !== null) throw new Error(`could not fit ${id}: ${refusal}`);
  }
  run.refuel(2000);
  return run;
}

/** Fly hands-off at 120 frames a second until `done`, auditing every frame. */
function flyAudited(run: Run, seconds: number, done: () => boolean): Audit {
  const audit = new Audit(() => run.world);
  const c = neutralControls();
  for (let i = 0; i < seconds * 120 && !done() && !run.ended; i++) {
    audit.before();
    run.update(1 / 120, c);
    run.signals.length = 0;
    audit.after();
  }
  audit.verify();
  return audit;
}

test(
  'autoland brings the ship down safely, with nothing but the engine and the thrusters',
  () => {
    // Body, altitude, sink rate and sideways speed at the start: on the way down, in a low orbit, or falling from far up.
    const cases: Array<[string, number, number, number | 'orbit']> = [
      ['Tessa', 150, 5, 20],
      ['Pip', 12, 0, 8],
      ['Sable', 60, 6, 10],
      ['Halcyon', 120, 10, 15],
      ['Wick', 80, 4, 12],
      ['Tessa', 70, 0, 'orbit'],
      ['Pip', 10, 0, 'orbit'],
      ['Sable', 25, 0, 'orbit'],
      ['Halcyon', 40, 0, 'orbit'],
      ['Thimble', 8, 0, 'orbit'],
      ['Ember', 25, 0, 'orbit'],
      ['Cinder', 30, 0, 'orbit'],
      ['Tessa', 380, 12, 0],
      ['Halcyon', 150, -8, 3],
    ];
    const lines: string[] = [];
    for (const [name, altitude, sink, across] of cases) {
      const run = equipped(['autoland']);
      // The landing is the subject here, not the heat and radiation some of these worlds lie in.
      immune(run.world);
      const body = bodyNamed(run.system, name);
      const r = body.radius + altitude;
      const sideways = across === 'orbit' ? Math.sqrt(body.gm / r) : across;
      setState(run.world, body, 0, r, sideways, -sink);
      run.ship.angle = 0.4;
      advance(run, 0.05);
      const fuel = run.ship.fuel;
      run.toggleAutopilot('land');
      check(run.autopilot.mode === 'land', `${name}: autoland refused`);
      const audit = flyAudited(run, 240, () => run.ship.landed >= 0);
      advance(run, 0.1);
      check(run.ship.landed === body.index && !run.ended, `${name}: ${run.ended ? run.ended.text : 'not down'}`);
      check(run.ship.hull === run.world.spec.hullMax, `${name}: hull ${run.ship.hull.toFixed(0)}`);
      check(run.autopilot.mode === 'off', `${name}: autoland still on after touchdown`);
      check(audit.burning > 0 && audit.turning > 0, `${name}: the autopilot used no engine or no thrusters`);
      lines.push(`${name}${across === 'orbit' ? ' from orbit' : ''} ${(fuel - run.ship.fuel).toFixed(0)}`);
    }
    note(`fuel used: ${lines.join(', ')}`);
  },
  SLOW,
);

test('autoland refuses a world too heavy for a powered landing, and any flight control takes over from it', () => {
  const run = equipped(['autoland']);
  const brask = bodyNamed(run.system, 'Brask');
  setOrbit(run.world, brask, brask.radius + 120, 1);
  advance(run, 0.05);
  run.toggleAutopilot('land');
  check(run.autopilot.mode === 'off', 'autoland took on Brask with the stock engine');

  const pip = bodyNamed(run.system, 'Pip');
  setOrbit(run.world, pip, pip.radius + 12, 1);
  advance(run, 0.05);
  run.toggleAutopilot('land');
  check(run.autopilot.mode === 'land', 'autoland refused Pip');
  advance(run, 1);
  advance(run, 0.1, { turn: 1 });
  check(run.autopilot.mode === 'off', 'a turn key did not take over from the autopilot');
});

test(
  'the orbit computer makes the orbit round, with nothing but the engine and the thrusters',
  () => {
    const lines: string[] = [];
    // Body, and the altitude and speed (as a share of circular speed) the ship starts with.
    const cases: Array<[string, number, number]> = [
      ['Tessa', 90, 0.75],
      ['Pip', 10, 1.2],
      ['Halcyon', 50, 0.8],
      ['Goliath', 900, 1.15],
    ];
    for (const [name, altitude, share] of cases) {
      const run = equipped(['orbiter']);
      immune(run.world);
      const body = bodyNamed(run.system, name);
      setOrbit(run.world, body, body.radius + altitude, 2, share);
      advance(run, 0.05);
      const fuel = run.ship.fuel;
      run.toggleAutopilot('orbit');
      check(run.autopilot.mode === 'orbit', `${name}: the orbit computer refused`);
      const audit = flyAudited(run, 300, () => run.autopilot.mode === 'off');
      check(!run.ended && run.ship.landed < 0, `${name}: ${run.ended ? run.ended.text : 'landed'}`);
      check(run.autopilot.mode === 'off', `${name}: the orbit computer never finished`);
      advance(run, 0.1);
      const o = run.guidance.orbit;
      check(o.status === 'orbit', `${name}: ended ${o.status}`);
      // Round: the high and the low point differ by less than a thirtieth of the orbit's radius.
      const mean = body.radius + (o.apAlt + o.peAlt) / 2;
      check(o.apAlt - o.peAlt < mean / 30, `${name}: orbit ${o.peAlt.toFixed(1)} by ${o.apAlt.toFixed(1)} m`);
      check(audit.burning > 0 && audit.turning > 0, `${name}: the autopilot used no engine or no thrusters`);
      // It stays up: a full revolution later the ship is still there.
      const rel = relative(run.world, body);
      advance(run, (2 * Math.PI * rel.dist) / rel.speed / 6, { warp: true });
      check(!run.ended && run.ship.landed < 0, `${name}: the orbit did not hold`);
      lines.push(`${name} ${o.peAlt.toFixed(0)} by ${o.apAlt.toFixed(0)} m for ${(fuel - run.ship.fuel).toFixed(0)} fuel`);
    }
    note(lines.join('; '));
  },
  SLOW,
);

// ---------------------------------------------------------------------------

suite('Fuel from a giant');

/** An orbit around `body` between two distances from its centre, with the ship at the far end. */
function setEllipse(run: Run, body: Body, far: number, close: number): void {
  const a = (far + close) / 2;
  const v = Math.sqrt(body.gm * (2 / far - 1 / a));
  setState(run.world, body, far, 0, 0, v);
}

test('a scoop pass through the upper air of Goliath brings fuel; the path display tells a skim from a dive', () => {
  /** Fall from 1600 m out towards a lowest point `low` metres above the cloud tops; fly on until out of the air again. */
  const pass = (items: string[], low: number): { run: Run; gained: number; lost: number } => {
    const run = equipped(items);
    const goliath = bodyNamed(run.system, 'Goliath');
    run.ship.fuel = 60;
    setEllipse(run, goliath, 1600, goliath.radius + low);
    advance(run, 0.2);
    check(run.guidance.orbit.status === 'aerobrake', `set-up: ${run.guidance.orbit.status}`);
    return { run, gained: 0, lost: 0 };
  };
  const fly = (p: { run: Run; gained: number; lost: number }): void => {
    const run = p.run;
    advance(run, 120, { warp: true }, () => run.world.tele.rho > 0);
    advance(run, 60, {}, () => run.world.tele.rho === 0);
    p.gained = run.ship.fuel - 60;
    p.lost = run.world.spec.hullMax - run.ship.hull;
  };

  // A skim: the predicted path comes out of the air again, and so does the ship.
  const skim = pass(['scoop'], 45);
  const path = skim.run.guidance.traj;
  check(path.end !== 'impact' && path.end !== 'burnup', `the path of a skim ends in ${path.end}`);
  const ahead = path.damage;
  fly(skim);
  check(!skim.run.ended, `the skim ended the run: ${skim.run.ended?.text}`);
  check(skim.gained > 120, `the scoop took in ${skim.gained.toFixed(0)}`);
  check(skim.run.guidance.orbit.apAlt > 80, 'the ship did not come out of the air');
  // It crosses the radiation belt on the way: the path said so, and a vault takes most of it.
  check(ahead > 5 && skim.lost > 5, `damage ahead ${ahead.toFixed(1)}, taken ${skim.lost.toFixed(1)}`);
  const vault = pass(['bay3', 'scoop', 'rad'], 45);
  fly(vault);
  check(vault.lost < skim.lost * 0.5, 'the radiation vault did not help');
  const bare = pass([], 45);
  fly(bare);
  check(bare.gained === 0, 'fuel from the air without a scoop');

  // A dive: the path ends in the giant, and the game says so before the ship is in the air.
  const dive = pass(['scoop'], 35);
  const doomed = dive.run.guidance.traj;
  check(doomed.end === 'impact' && doomed.impact !== null, `the path of a dive ends in ${doomed.end}`);
  check(dive.run.guidance.impact !== null && dive.run.guidance.impact.cls === 'fatal', 'the dive is not marked as fatal');
  fly(dive);
  check(!!dive.run.ended, 'the dive did not end the run');
  note(`skim at 45 m: +${skim.gained.toFixed(0)} fuel for ${skim.lost.toFixed(0)} hull (${vault.lost.toFixed(0)} with a radiation vault); a dive to 35 m is fatal, and shown as such`);
});
