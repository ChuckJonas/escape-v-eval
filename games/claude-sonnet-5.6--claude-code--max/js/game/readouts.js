// What the instruments say about hitting things: the impact at the end of the
// predicted path, and the live touchdown readout near the ground. Both use the
// same grading as the landing itself.

import { wrapAngle } from '../core/math.js';
import { landingLimits, dockingLimits, gradeTouchdown } from '../sim/landing.js';
import { SHIP_RADIUS } from '../sim/physics.js';

/** An unsafe impact this close (seconds) sounds the alarm. */
export const IMMINENT = 7;

/** The impact the coasting path ends in, or null. */
export function impactReport(game) {
  const hit = game.trajectory.impact;
  const ship = game.ship;
  if (!hit || ship.mode !== 'flying') return null;
  const body = game.system.bodies[hit.body];
  const m = ship.motion;
  let grade = 'fatal';
  if (body.landable) {
    const limits = body.kind === 'station' ? dockingLimits(game.stats.legs) : landingLimits(game.stats.legs);
    grade = gradeTouchdown(hit.vn, hit.vt, 0, limits).grade;
  }
  const time = hit.t - m.t;
  // Climbing under power is leaving, not crashing.
  const climbing = ship.thrusting && m.x * m.vx + m.y * m.vy > 0;
  return { hit, body, time, speed: hit.speed, grade, imminent: time < IMMINENT && grade !== 'safe' && !climbing };
}

/**
 * The fastest speed from which the ship can still slow to a safe touchdown,
 * allowing for the time to turn towards `retro` and spool up the engine.
 */
export function brakingProfile(game, body, altitude, retro, speed) {
  const g = body.mu / (body.radius * body.radius);
  const safe = landingLimits(game.stats.legs).safeVn * 0.65;
  const turn = Math.abs(wrapAngle(retro - game.ship.angle));
  const turnTime = 2 * Math.sqrt(turn / game.stats.turnAccel);
  const usable = Math.max(altitude - speed * (turnTime + 0.4), 0);
  const limit = Math.sqrt(safe * safe + 2 * Math.max(game.stats.accel * 0.5 - g, 3) * usable);
  return { turnTime, limit };
}

const VERDICTS = {
  speed: 'TOO FAST',
  slide: 'SLIDING SIDEWAYS',
  tilt: 'NOT UPRIGHT',
};

/**
 * "If you touched down now": shown near the ground or a station, with what
 * coasting on from here would end in (`coast`, a grade, when it ends there).
 * Returns { altitude, sink, drift, tilt, limits, grade, damage, verdict, coast } or null.
 */
export function touchdownReadout(game) {
  const ship = game.ship;
  if (ship.mode !== 'flying') return null;
  const dock = dockingReadout(game);
  if (dock) return dock;
  const m = ship.motion;
  const body = game.body;
  if (!body.mu || body.radius <= 1 || body.kind === 'star' || !body.landable) return null;
  const r = Math.hypot(m.x, m.y);
  const altitude = r - body.radius - SHIP_RADIUS;
  const sink = -(m.x * m.vx + m.y * m.vy) / r;
  // Nothing to judge high up, hovering well clear, or on the way up.
  if (altitude > 240 || (sink < 1.5 && altitude > 45) || sink < -2) return null;
  const drift = Math.abs(m.x * m.vy - m.y * m.vx) / r;
  // In a low orbit, not landing.
  if (altitude > 40 && drift > 90) return null;
  const tilt = wrapAngle(ship.angle - Math.atan2(m.y, m.x));
  const limits = landingLimits(game.stats.legs);
  const result = gradeTouchdown(Math.max(sink, 0), drift, tilt, limits);
  const ahead = impactReport(game);
  const coast = ahead?.body === body ? ahead.grade : null;
  const readout = { altitude, sink, drift, tilt, limits, grade: result.grade, damage: result.damage, verdict: verdictText(result), coast };
  // Fine at this instant, but no longer able to stay so without the engine.
  if (coast && coast !== 'safe' && !ship.thrusting) {
    const retro = Math.atan2(-m.vy, -m.vx);
    if (sink > brakingProfile(game, body, altitude, retro, Math.hypot(m.vx, m.vy)).limit) {
      readout.grade = ahead.grade;
      readout.verdict = 'BRAKE NOW';
    }
  }
  return readout;
}

/** Closing on an orbital station: only the relative speed matters. */
function dockingReadout(game) {
  const ref = game.pointingReference();
  const body = game.system.bodies[ref.index];
  if (body.kind !== 'station') return null;
  const m = game.ship.motion;
  const eph = game.cache.at(m.t);
  const dx = eph.x[m.ref] + m.x - eph.x[body.index];
  const dy = eph.y[m.ref] + m.y - eph.y[body.index];
  const d = Math.hypot(dx, dy);
  const altitude = d - body.radius - SHIP_RADIUS;
  const vx = eph.vx[m.ref] + m.vx - eph.vx[body.index];
  const vy = eph.vy[m.ref] + m.vy - eph.vy[body.index];
  // Too far to judge, or on the way out.
  if (altitude > 240 || (dx * vx + dy * vy) / d > 2) return null;
  const speed = Math.hypot(vx, vy);
  const limits = dockingLimits(game.stats.legs);
  const result = gradeTouchdown(speed, 0, 0, limits);
  const ahead = impactReport(game);
  const coast = ahead?.body === body ? ahead.grade : null;
  return { altitude, sink: speed, drift: null, tilt: null, limits, grade: result.grade, damage: result.damage, verdict: verdictText(result), coast, docking: true };
}

function verdictText(result) {
  if (result.grade === 'safe') return 'SAFE';
  if (result.grade === 'rough') return `ROUGH · ${VERDICTS[result.cause]}`;
  return `FATAL · ${VERDICTS[result.cause]}`;
}
