/**
 * Whole flights for the test pilot, built from the baseline controls: the
 * flight-school stages, a trip to a moon in a launch window, a trip to any
 * body, and a jump through a gate.  Each returns whether it worked.
 */

import { angleDiff } from '../src/core/math';
import { GATE_HALF_ANGLE } from '../src/game/balance';
import { Predictor, Trajectory } from '../src/sim/predictor';
import type { Pilot } from './pilot';

/** Index of the body called `name` in the pilot's current system. */
export function bodyIndex(p: Pilot, name: string): number {
  const i = p.run.system.bodies.findIndex((b) => b.name === name);
  if (i < 0) throw new Error(`No body named ${name}`);
  return i;
}

/**
 * Stage 0: up until the ship's computer says it is high enough (or for `burn`
 * seconds, if given), and down again on the braking mark.
 */
export function flyShakedown(p: Pilot, burn = 0): boolean {
  const run = p.run;
  const home = run.ship.landed;
  p.wait(1);
  if (burn > 0) p.burn(burn);
  else p.burnUntil(() => !!run.alert && run.alert.text.startsWith('HIGH ENOUGH'), 10);
  p.until(() => run.world.tele.vertSpeed < 0, 30);
  return p.land(home, 90) && run.stage >= 1;
}

/** Stage 1: lean towards the site, burn until the path comes down beside it, land. */
export function flyHop(p: Pilot): boolean {
  const run = p.run;
  const ship = run.ship;
  const site = run.target;
  if (site.kind !== 'site') return false;
  const home = ship.landed;
  const pad = ship.landAngle;
  const side = Math.sign(angleDiff(pad, site.angle));
  p.wait(1);
  p.burn(1.3);
  p.turnTo(pad + side * 0.5, 0.1);
  // Short bursts, as the hint says: burn, look where the amber line comes down, burn again.
  const there = (): boolean => {
    const imp = run.guidance.impact;
    return !!imp && side * angleDiff(pad, imp.impact.angle) > 0 && side * angleDiff(imp.impact.angle, site.angle) < 0.1;
  };
  for (let burst = 0; burst < 12 && !there() && ship.landed < 0; burst++) {
    p.burn(0.5 + p.reaction);
    p.wait(0.25);
  }
  return p.land(home, 120) && run.stage >= 2;
}

/**
 * From the ground of a planet to one of its moons: lift off in the launch
 * window, stop the burn when the top of the path reaches the moon's orbit,
 * then land on whatever the path ends on.  Returns true when on the moon.
 */
export function flyToMoon(p: Pilot, moon: number): boolean {
  const run = p.run;
  const bodies = run.system.bodies;
  const planet = run.ship.landed;
  if (planet < 0) return false;
  run.setTarget({ kind: 'body', body: moon }, bodies[moon]!.name);
  p.wait(0.5);
  if (!p.waitForWindow()) return false;
  const top = bodies[moon]!.orbit!.a - bodies[planet]!.radius - 2.6;
  p.burnUntil(() => run.guidance.orbit.apAlt >= top, 10);
  p.coastUntil(() => run.world.navLock === moon || run.world.tele.sphere === moon || run.world.tele.vertSpeed < -1, 90, false);
  return p.land(-1, 240) && run.ship.landed === moon;
}

/**
 * To any body of the system from wherever the ship is: lift off if landed,
 * trim the course until the path meets the body, coast with corrections,
 * then land on it.
 */
export function flyTo(p: Pilot, body: number, budget = 260): boolean {
  const run = p.run;
  const ship = run.ship;
  const system = run.system;
  const target = system.bodies[body]!;
  const parent = target.parent >= 0 && system.bodies[target.parent]!.kind !== 'star' ? target.parent : -1;
  run.setTarget({ kind: 'body', body }, target.name);
  if (ship.landed >= 0) {
    p.burn(1.3);
    p.wait(0.8);
  }
  const near = (): boolean => {
    const s = run.world.tele.sphere;
    return s === body || (parent >= 0 && s === parent) || run.world.navLock === body;
  };
  const fuel0 = ship.fuel;
  const left = (): number => budget - (fuel0 - ship.fuel);
  let pass = p.trim(Math.max(60, target.radius * 2), Math.min(left(), 200), 8);
  p.say(`course set: pass ${pass.toFixed(0)} m`);
  for (let leg = 0; leg < 60 && !near() && !run.ended && ship.landed < 0; leg++) {
    p.coastUntil(near, 10);
    if (!near() && leg % 2 === 1) pass = p.trim(Math.max(40, target.radius), Math.min(left(), 30), 2);
  }
  if (run.ended) return false;
  // Inside the neighbourhood.  A path that only passes through: brake, as the alert says.
  stayWhenTold(p);
  // Then make the path end on the body, and land by the book.
  pass = p.trim(0, Math.min(left(), 120), 2);
  p.say(`final approach: pass ${pass.toFixed(0)} m`);
  for (let attempt = 0; attempt < 6 && ship.landed !== body && !run.ended; attempt++) {
    if (p.land(body, 200)) break;
    if (ship.landed >= 0) return false;
    pass = p.trim(0, Math.min(left(), 60), 2);
  }
  return ship.landed === body;
}

/**
 * Leave through gate `route`: get off the ground and clear of the moon, then
 * wait, in whatever orbit that leaves the ship in, for the moment when a burn
 * along the direction of travel sends the path out through the gate arc
 * faster than escape speed.  Burn, coast out, fold.  Returns true once the
 * ship has arrived in the next system.
 */
export function flyJump(p: Pilot, route: number): boolean {
  const run = p.run;
  const ship = run.ship;
  const from = run.system.id;
  run.setTarget({ kind: 'gate', route }, 'gate');
  if (ship.landed >= 0) {
    const ground = run.system.bodies[ship.landed]!;
    p.burn(1.0);
    if (ground.kind === 'moon') p.coastUntil(() => run.world.tele.sphere !== ground.index, 60, false);
    else p.burnUntil(() => run.guidance.orbit.status === 'escape', 6);
  }

  const predictor = new Predictor(run.system);
  const traj = new Trajectory();
  const bearing = run.system.routes[route]!.bearing;
  /** Smallest burn along the direction of travel that leaves through the gate now, or 0. */
  const plan = (): number => {
    const tele = run.world.tele;
    if (tele.travelAngle === null) return 0;
    const ux = Math.cos(tele.travelAngle);
    const uy = Math.sin(tele.travelAngle);
    for (let dv = 8; dv <= 80; dv += 8) {
      predictor.predict(
        {
          t0: run.clock,
          state: { x: ship.x, y: ship.y, vx: ship.vx + ux * dv, vy: ship.vy + uy * dv },
          dragK: run.world.spec.dragK,
          target: null,
          hull: ship.hull,
          damageRate: null,
          maxTime: 1200,
        },
        traj,
      );
      if (traj.end === 'jump' && traj.exit && Math.abs(angleDiff(bearing, traj.exit.bearing)) < GATE_HALF_ANGLE * 0.5) return dv;
    }
    return 0;
  };
  const jumped = (): boolean => run.system.id !== from && !run.fold;
  const status = (): string => run.guidance.jump?.status ?? 'bound';
  const trouble = (): boolean => run.guidance.impact !== null || run.guidance.traj.end === 'burnup';

  for (let leg = 0; leg < 400 && !jumped() && !run.ended && ship.fuel > 0; leg++) {
    if (run.fold) {
      p.coastUntil(() => !run.fold, 30);
      continue;
    }
    if (status() === 'ok' || status() === 'other') {
      // On the way out through a gate: nothing to do but wait.
      p.coastUntil(() => jumped() || run.fold !== null || (status() !== 'ok' && status() !== 'other'), 20);
      continue;
    }
    if (run.world.tele.radius > run.system.foldRadius) {
      // Beyond the limit and not folding: out here any burn to escape speed folds.
      p.c.prograde = true;
      p.wait(1.5);
      p.burnUntil(() => run.fold !== null, 10);
      p.c.prograde = false;
      continue;
    }
    if (trouble()) {
      // The orbit runs into something: change it.
      p.c.prograde = true;
      p.wait(1.5);
      p.burnUntil(() => !trouble(), 2);
      p.c.prograde = false;
      continue;
    }
    const dv = plan();
    if (dv > 0) {
      p.c.prograde = true;
      p.wait(1.2);
      p.burnUntil(() => run.fold !== null || status() === 'ok' || status() === 'other' || status() === 'off', dv / 20 + 3);
      p.c.prograde = false;
      p.say(`jump burn (planned ${dv} m/s): ${status()}, ESC-V ${((run.guidance.jump?.escapeFrac ?? 0) * 100).toFixed(0)}%, fuel ${ship.fuel.toFixed(0)}`);
      if (status() === 'off') p.coastUntil(() => jumped() || run.fold !== null || status() !== 'off', 600);
      continue;
    }
    p.coastUntil(() => trouble() || run.fold !== null, 2, run.world.tele.sphere < 0);
  }
  p.coastUntil(() => !run.fold, 30);
  return jumped() && !run.ended;
}

/**
 * When the alert says the path leaves the world of the target, do as it says:
 * hold retrograde and burn until it says so no longer.
 */
function stayWhenTold(p: Pilot): void {
  const run = p.run;
  const told = (): boolean => !!run.alert && run.alert.text.startsWith('THIS PATH LEAVES');
  if (!told()) return;
  p.say(`told: ${run.alert!.text}`);
  p.wait(p.reaction);
  p.c.retrograde = true;
  p.wait(1.2);
  p.burnUntil(() => !told(), 10);
  p.c.retrograde = false;
  p.say(`staying: fuel ${run.ship.fuel.toFixed(0)}`);
}

/**
 * Ride the lane the ship arrived on, the way the ship's computer says: coast,
 * with time warp, until the alert says the path passes the port's world by;
 * hold retrograde and burn until it says so no longer; then fly to the port.
 */
export function flyLane(p: Pilot): boolean {
  const run = p.run;
  const lane = run.lane;
  if (!lane) return false;
  const alert = (): string => run.alert?.text ?? '';
  // First the countdown ("... IN 12 s: HOLD RETRO, THEN BURN TO STAY"), then the cue itself.
  const warned = (): boolean => alert().includes('THEN BURN TO STAY');
  const told = (): boolean => alert().startsWith('THIS PATH LEAVES');
  run.setTarget({ kind: 'body', body: lane.port }, run.system.bodies[lane.port]!.name);
  p.coastUntil(() => warned() || told() || run.clock > lane.time, lane.time - run.clock + 30);
  if (!warned() && !told()) return false;
  p.say(`warned: ${alert()}, ${(lane.time - run.clock).toFixed(1)} s before the pass`);
  p.wait(p.reaction);
  p.c.retrograde = true;
  p.coastUntil(() => told() || run.clock > lane.time, 60, false);
  if (!told()) return false;
  // The nose is round already: burn until the alert goes.
  p.wait(p.reaction);
  p.burnUntil(() => !told(), 10);
  p.c.retrograde = false;
  p.say(`staying: fuel ${run.ship.fuel.toFixed(0)}, ${(lane.time - run.clock).toFixed(1)} s before the pass`);
  return flyTo(p, lane.port, run.ship.fuel - 20);
}

/** The nearest port the stock ship can use: the body index, or -1. */
export function easiestPort(p: Pilot): number {
  const run = p.run;
  const thrust = run.world.spec.thrust;
  let best = -1;
  let bestG = Infinity;
  for (const b of run.system.bodies) {
    if (!b.station) continue;
    const g = b.gm / (b.radius * b.radius);
    if (g < bestG && g < thrust / 1.4) {
      bestG = g;
      best = b.index;
    }
  }
  return best;
}
