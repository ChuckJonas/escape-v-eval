/**
 * A test pilot that flies like a careful beginner: only the baseline controls
 * (turn, prograde/retrograde hold, main engine, time warp) and only the cues
 * the game shows on screen (the braking mark, the landing verdict, the
 * apoapsis of the amber path, the launch window).  Used by the play tests to
 * prove that the game can be flown by hand, and what it costs in fuel.
 */

import { angleDiff } from '../src/core/math';
import type { Run } from '../src/game/run';
import { targetSpec } from '../src/game/targets';
import { Predictor, Trajectory } from '../src/sim/predictor';
import { neutralControls, type Controls } from '../src/sim/ship';
import type { StarSystem } from '../src/sim/system';

export interface PilotOptions {
  /** Simulated frame rate. */
  fps?: number;
  /** Seconds the pilot is late (positive) on every cue. */
  reaction?: number;
  log?: boolean;
}

export class Pilot {
  readonly c: Controls = neutralControls();
  readonly fps: number;
  readonly reaction: number;
  readonly log: boolean;
  /** Real seconds flown. */
  elapsed = 0;
  /** Hull points lost so far, by cause. */
  readonly losses: Record<string, number> = {};
  private predictor: Predictor | null = null;
  private probeSystem: StarSystem | null = null;
  private readonly traj = new Trajectory();

  constructor(
    readonly run: Run,
    options: PilotOptions = {},
  ) {
    this.fps = options.fps ?? 60;
    this.reaction = options.reaction ?? 0.15;
    this.log = options.log ?? false;
  }

  say(text: string): void {
    if (this.log) console.log(`  [${this.elapsed.toFixed(1)}s t=${this.run.clock.toFixed(1)}] ${text}`);
  }

  /** One frame with the controls as they are. */
  frame(): void {
    const run = this.run;
    const ship = run.ship;
    const hull = ship.hull;
    const wasLanded = ship.landed >= 0;
    run.update(1 / this.fps, this.c);
    run.signals.length = 0;
    this.elapsed += 1 / this.fps;
    if (ship.hull < hull - 1e-9) {
      // Keep a tally of what the hull was lost to.
      const tele = run.world.tele;
      const cause = !wasLanded && ship.landed >= 0 ? 'landing' : tele.heat > 1 ? 'heat' : tele.aero > 1 ? 'air' : tele.radiation > 0 ? 'radiation' : tele.debris.rate > 0 ? 'debris' : 'other';
      this.losses[cause] = (this.losses[cause] ?? 0) + hull - ship.hull;
    }
  }

  /** Hands off everything. */
  release(): void {
    const c = this.c;
    c.turn = 0;
    c.prograde = false;
    c.retrograde = false;
    c.engine = false;
    c.warp = false;
  }

  /** Fly on until `done` or the time is up. Returns true when `done` came true. */
  until(done: () => boolean, maxSeconds: number, each?: () => void): boolean {
    const frames = Math.ceil(maxSeconds * this.fps);
    for (let i = 0; i < frames; i++) {
      if (done() || this.run.ended) return !this.run.ended;
      if (each) each();
      this.frame();
    }
    return done();
  }

  wait(seconds: number): void {
    this.until(() => false, seconds);
  }

  /** Hold the main engine for `seconds`. */
  burn(seconds: number): void {
    this.c.engine = true;
    this.wait(seconds);
    this.c.engine = false;
  }

  /** Hold the engine until `done` (plus the pilot's reaction time). */
  burnUntil(done: () => boolean, maxSeconds: number): boolean {
    this.c.engine = true;
    const ok = this.until(done, maxSeconds);
    if (this.reaction > 0) this.wait(this.reaction);
    this.c.engine = false;
    return ok;
  }

  /** Coast, with time warp, until `done`. */
  coastUntil(done: () => boolean, maxSeconds: number, warp = true): boolean {
    this.c.warp = warp;
    const ok = this.until(done, maxSeconds);
    this.c.warp = false;
    return ok;
  }

  /**
   * A powered landing by the book: hold retrograde, start the burn when the
   * BRAKE mark reaches the ship, stop it when the ship has stopped, repeat
   * until down.  Returns true when the ship stands on `body` (or on anything
   * if `body` is -1).
   */
  land(body: number, maxSeconds = 240): boolean {
    const run = this.run;
    const ship = run.ship;
    let burning = false;
    let cue = Infinity;
    const ok = this.until(
      () => ship.landed >= 0,
      maxSeconds,
      () => {
        const g = run.guidance;
        const tele = run.world.tele;
        const c = this.c;
        // Hold retrograde while there is a direction of travel worth the name.
        c.retrograde = tele.speed > 2.5;
        c.warp = false;
        const brake = g.brake;
        if (!burning) {
          if (brake && (brake.eta <= 0 || brake.tooLate)) {
            // The cue is up: the pilot reacts a moment later.
            if (cue === Infinity) cue = this.elapsed + this.reaction;
            if (this.elapsed >= cue) burning = true;
          } else {
            cue = Infinity;
            // Far from the braking point: let time pass faster.
            c.warp = !brake || brake.eta > 6;
          }
        } else if (tele.speed < 2.5 || (tele.refVertSpeed > -1 && Math.abs(tele.horizSpeed) < 3 && tele.nearest === tele.ref)) {
          // Stopped, or no longer coming down on the body the ship is landing on.
          burning = false;
          cue = Infinity;
        }
        c.engine = burning;
      },
    );
    this.release();
    return ok && (body < 0 || ship.landed === body);
  }

  /**
   * Turn to a heading the way a beginner does: a short hold when far off,
   * taps when close, waiting for the stabilizer to stop the spin in between.
   */
  turnTo(heading: number, tolerance = 0.12, maxSeconds = 8): void {
    const ship = this.run.ship;
    const end = this.elapsed + maxSeconds;
    while (this.elapsed < end && !this.run.ended) {
      const err = angleDiff(ship.angle, heading);
      if (Math.abs(err) <= tolerance) break;
      this.c.turn = Math.sign(err);
      this.wait(Math.abs(err) > 0.7 ? 0.25 : 0.08);
      this.c.turn = 0;
      this.until(() => Math.abs(ship.spin) < 0.02, 1.5);
    }
  }

  /**
   * How close the path would pass the target if the ship's velocity changed
   * by (dvx, dvy) right now: what a player reads off the pass marker after a
   * trial burn.  Zero when the path comes down on the target body.
   */
  probe(dvx: number, dvy: number): number {
    const run = this.run;
    const world = run.world;
    if (this.probeSystem !== world.system) {
      this.probeSystem = world.system;
      this.predictor = new Predictor(world.system);
    }
    const predictor = this.predictor!;
    predictor.field.chute = world.field.chute;
    const ship = run.ship;
    const hazards = world.hazards;
    const spec = targetSpec(run.target);
    predictor.predict(
      {
        t0: world.time,
        state: { x: ship.x, y: ship.y, vx: ship.vx + dvx, vy: ship.vy + dvy },
        dragK: world.spec.dragK,
        target: spec,
        hull: ship.hull,
        damageRate: (f, t, x, y, vx, vy) => hazards.rate(f, t, x, y, vx, vy),
        maxTime: 1200,
      },
      this.traj,
    );
    const traj = this.traj;
    if (spec && traj.impact && traj.impact.body === spec.body) return 0;
    const pass = traj.approach ? traj.approach.alt : 1e5;
    // The pilot reads the warnings too: a path that burns the hull, leaves the
    // system or ends on the wrong world is worse than any miss.
    if (traj.end === 'burnup' || traj.damage > ship.hull * 0.25) return 3e6 + pass;
    if (traj.end === 'jump' || traj.end === 'deep') return 2e6 + pass;
    if (traj.impact) return 1e6 + pass;
    return pass;
  }

  /**
   * Trim the course towards the target the way a player does by eye: find the
   * direction in which a small burn brings the pass closer, turn there, burn
   * a short burst, look again.  Stops when the pass is within `goal` metres,
   * when nothing helps any more, or when `budget` m/s of fuel is spent.
   */
  trim(goal: number, budget: number, step = 3): number {
    const run = this.run;
    const ship = run.ship;
    const fuel0 = ship.fuel;
    const eff = run.world.spec.efficiency;
    // A probe result is a class of trouble (millions) plus the pass distance.
    const trouble = (d: number): number => Math.floor(d / 1e6);
    const miss = (d: number): number => d - trouble(d) * 1e6;
    const better = (a: number, b: number, margin: number): boolean =>
      trouble(a) < trouble(b) || (trouble(a) === trouble(b) && miss(a) < miss(b) * (1 - margin) - (margin > 0 ? 0.5 : 0));
    let dist = this.probe(0, 0);
    for (let round = 0; round < 60 && !run.ended; round++) {
      if (dist <= goal || (fuel0 - ship.fuel) * eff >= budget) break;
      let best = dist;
      let bestAngle = 0;
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const d = this.probe(step * Math.cos(a), step * Math.sin(a));
        if (better(d, best, 0)) {
          best = d;
          bestAngle = a;
        }
      }
      if (!better(best, dist, 0.03)) {
        // Nothing helps at this size of burn: look closer, or further when in trouble.
        if (trouble(dist) > 0 && step < 30) step *= 2;
        else if (step > 0.4 && trouble(dist) === 0) step /= 2;
        else break;
        continue;
      }
      this.turnTo(bestAngle, 0.1);
      // Burn while it keeps helping.
      this.c.engine = true;
      let last = dist;
      for (let i = 0; i < 40; i++) {
        this.wait(0.1);
        const now = this.probe(0, 0);
        if (!better(now, last, 0) || now <= goal) break;
        last = now;
      }
      this.c.engine = false;
      this.wait(0.2);
      dist = this.probe(0, 0);
      this.say(`trim round ${round}: pass ${dist.toFixed(0)} m, fuel ${ship.fuel.toFixed(0)}`);
    }
    return dist;
  }

  /** Wait on the ground for the launch window the HUD counts down. */
  waitForWindow(maxSeconds = 200): boolean {
    const run = this.run;
    return this.coastUntil(() => {
      const w = run.launchWindow();
      return w !== null && (w < 0.2 || w > 1e4);
    }, maxSeconds);
  }
}
