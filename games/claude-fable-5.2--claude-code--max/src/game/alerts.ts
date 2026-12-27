/**
 * The alert line: the one warning that matters most right now.
 *
 * Only what is imminent is announced here; everything further away stays on
 * the path display, where it does not shout.  The checks are in order of
 * urgency, and the first that applies wins.
 */

import { angleDiff } from '../core/math';
import { leavesSphere, type LandingInfo } from './guidance';
import type { Run } from './run';
import { SHAKEDOWN_HEIGHT } from './story';

export interface Alert {
  text: string;
  level: 'warn' | 'danger';
}

/** A path on which heat or radiation destroys the hull is announced this many seconds ahead. */
const BURNUP_WARNING = 60;
/** A path that folds out of the system without a gate as the target is announced this many seconds ahead. */
const UNPLANNED_JUMP_WARNING = 90;
/** Pointing further than this from retrograde, a braking burn does not brake (radians). */
const ASTRAY_ANGLE = 0.6;
/** The braking point is counted down from this many seconds ahead. */
const BRAKE_COUNTDOWN = 8;
/**
 * ...and a ship that is still climbing is reminded to turn tail-first only
 * this many seconds ahead: time enough to turn, without interrupting the
 * manoeuvre it is in.  A ship on its way down is reminded at once.
 */
const TURN_LEAD = 4;
/**
 * On the first flight the engine may be let go when the coasting path tops out
 * at this many times the height asked for: a little to spare and no more, since
 * every moment of thrust after that is fuel the landing will want.
 */
const LET_GO_HEIGHT = 1.1;
/** A flare is announced this many seconds ahead. */
const FLARE_WARNING = 12;

export function currentAlert(run: Run): Alert | null {
  const g = run.guidance;
  const { tele, system } = run.world;
  const ship = run.ship;
  if (ship.landed >= 0) return null;
  const now = run.clock;
  const retro = run.touch ? 'RETRO' : '↓';

  // The very first climb: the splash of fuel on board has to do for the landing
  // too, so the moment to let go is said out loud, and as early as it is true:
  // when the ship would coast up to the height asked for, with some to spare.
  if (run.stage === 0 && ship.power > 0 && tele.refVertSpeed > 0) {
    const top = g.hasPath ? g.traj.segments[0]?.apo : null;
    if (run.mainMission.step > 0 || (top && top.alt > LET_GO_HEIGHT * SHAKEDOWN_HEIGHT)) {
      return { text: `HIGH ENOUGH: LET GO OF ${run.touch ? 'ENGINE' : 'SPACE'}`, level: 'warn' };
    }
  }

  const imp = g.impact;
  // Climbing under power, the ground the ship has just left is not the business at hand.
  const climbing = ship.power > 0 && tele.refVertSpeed > 0;
  if (imp && imp.imminent && !(climbing && imp.impact.body === tele.ref)) {
    // Without fuel there is no braking burn to count down to.
    const brake = ship.fuel > 0 ? g.brake : null;
    // A braking burn only works tail-first: say so while the ship points elsewhere.
    const astray = tele.travelAngle !== null && tele.speed > 4 && Math.abs(angleDiff(ship.angle, tele.travelAngle + Math.PI)) > ASTRAY_ANGLE;
    if (brake && brake.tooLate) return { text: astray ? `HOLD ${retro} AND BRAKE: TOO FAST TO STOP` : 'TOO FAST TO STOP IN TIME: BRAKE', level: 'danger' };
    if (brake && brake.eta <= 0.3) return { text: astray ? `HOLD ${retro} AND BRAKE NOW` : 'BRAKE NOW', level: 'danger' };
    if (brake && brake.eta < BRAKE_COUNTDOWN) {
      const turn = astray && (brake.eta < TURN_LEAD || tele.refVertSpeed <= 0);
      return { text: `${turn ? `HOLD ${retro} · ` : ''}BRAKE IN ${brake.eta.toFixed(1)} s`, level: 'warn' };
    }
    return { text: `IMPACT IN ${imp.eta.toFixed(imp.eta < 10 ? 1 : 0)} s AT ${imp.impact.speed.toFixed(0)} m/s`, level: imp.cls === 'fatal' ? 'danger' : 'warn' };
  }

  if (tele.dps > 0.2) {
    const text = tele.aero > 1 ? 'HULL BURNING: TOO FAST IN THE AIR' : tele.heat > 1 ? 'HULL BURNING: TOO CLOSE TO THE STAR' : 'RADIATION: HULL DAMAGE';
    return { text, level: 'danger' };
  }
  // Leaving the world the target is on: whatever waits further down that
  // path, the way out of it is the same, and it is this.
  const leaving = ship.fuel > 0 ? leavesTarget(run) : null;
  const pathEnds = g.hasPath ? g.traj.tEnd - now : Infinity;
  const burnup = g.hasPath && g.traj.end === 'burnup' && pathEnds < BURNUP_WARNING;
  if (leaving) return { text: `THIS PATH LEAVES ${leaving.toUpperCase()}: HOLD ${retro} AND BURN TO STAY`, level: burnup ? 'danger' : 'warn' };
  // About to arrive at the world of the target, on a path that passes it by: the same burn is coming up.
  // Only inside the sphere of that world does braking make the ship stay, so until then it is a countdown.
  const arrival = g.arrival;
  if (arrival && arrival.eta > 0 && run.world.navLock === arrival.body && ship.fuel > 0) {
    const name = system.bodies[arrival.body]!.name.toUpperCase();
    return { text: `${name} IN ${arrival.eta.toFixed(0)} s: HOLD ${retro}, THEN BURN TO STAY`, level: 'warn' };
  }
  if (burnup) {
    // Around the star the cure is always the same: more speed along the path lifts its low end.
    const cure = tele.sphere < 0 && ship.fuel > 0 ? `: HOLD ${run.touch ? 'PRO' : '↑'} AND BURN` : ' ON THIS PATH';
    return { text: `HULL FAILS IN ${Math.max(0, pathEnds).toFixed(0)} s${cure}`, level: 'danger' };
  }
  if (tele.debris.rate > 0.02) return { text: 'DEBRIS: MATCH ITS SPEED OR LEAVE', level: 'warn' };
  if (tele.flareIn > 0 && tele.flareIn < FLARE_WARNING && system.flare && tele.heat * system.flare.power > 1) {
    return { text: `FLARE IN ${tele.flareIn.toFixed(0)} s: GET INTO A SHADOW`, level: 'warn' };
  }
  if (ship.fuel <= 0) {
    if (run.onShakedown) return { text: 'TANK EMPTY: THE CHUTE BRINGS HER DOWN', level: 'warn' };
    return { text: run.touch ? 'NO FUEL: CALL TULLY FROM THE PAUSE MENU' : 'NO FUEL: PRESS C TO CALL TULLY', level: 'warn' };
  }
  if (g.hasPath && g.traj.end === 'jump' && run.target.kind !== 'gate' && pathEnds < UNPLANNED_JUMP_WARNING) {
    // Fast enough to leave, and no gate chosen: the pilot may not mean to.
    return { text: `THIS PATH LEAVES THE SYSTEM: FOLD IN ${Math.max(0, pathEnds).toFixed(0)} s`, level: 'warn' };
  }
  if (tele.radius > system.foldRadius) {
    // Beyond the fold limit and not folding: say what would make it fold.
    return { text: `BEYOND THE FOLD LIMIT: HOLD ${run.touch ? 'PRO' : '↑'} AND BURN TO ESC-V 100% TO FOLD`, level: 'warn' };
  }
  return null;
}

/**
 * The name of the planet the ship is about to leave although its target is
 * there (on the planet or on one of its moons), or null.  That is a burn
 * held too long, or an arrival from between the planets that has not braked
 * yet; a retrograde burn makes the ship stay.
 */
function leavesTarget(run: Run): string | null {
  const { tele, system } = run.world;
  if (run.target.kind === 'gate' || tele.sphere < 0) return null;
  const around = system.bodies[tele.sphere]!;
  if (around.kind !== 'planet') return null;
  const target = system.bodies[run.target.body]!;
  if (target !== around && target.parent !== around.index) return null;
  // The predicted path knows best: it includes the pull of the star at the edge of the sphere.
  const g = run.guidance;
  const leaves = g.hasPath ? leavesSphere(g.traj, system, around.index) : g.orbit.status === 'escape';
  return leaves ? around.name : null;
}

/** The verdict on the landing ahead, and what would make it better: less speed, or the nose up. */
export function landingAdvice(landing: LandingInfo, safeSpeed: number): string {
  if (landing.verdict === 'safe') return 'LANDING: SAFE';
  const word = landing.verdict === 'risky' ? 'ROUGH' : 'CRASH';
  // Slow enough already: it is the tilt alone that spoils it.
  if (landing.upright === 'safe') return `LANDING: ${word}. TURN NOSE UP`;
  const tilted = landing.upright !== landing.verdict;
  if (landing.verdict === 'risky') return `LANDING: ROUGH. SLOW BELOW ${safeSpeed} m/s, NOSE UP`;
  return tilted ? 'LANDING: CRASH. BRAKE, NOSE UP' : 'LANDING: CRASH. BRAKE';
}
