// Flight computers bought as upgrades. They only choose where the nose should
// point and how hard to run the engine; the ship then does it with its own
// RCS and engine, so physics applies exactly as for a human pilot.
//
// Each controller takes the ship's state relative to its reference body and
// returns { aim, throttle, done, status }.

import { clamp, wrapAngle } from '../core/math.js';
import { SHIP_RADIUS } from './physics.js';

const ALIGNED = 0.3; // radians of pointing error tolerated while burning

function burn(state, ax, ay, extra = {}) {
  const need = Math.hypot(ax, ay);
  const aim = need > 0.05 ? Math.atan2(ay, ax) : state.angle;
  const err = Math.abs(wrapAngle(aim - state.angle));
  const throttle = err < ALIGNED ? clamp(need / state.accel, 0, 1) : 0;
  return { aim, throttle: throttle > 0.02 ? throttle : 0, done: false, ...extra };
}

/** Climb if needed, then turn the velocity into a round orbit. */
export function circularise(state, memory) {
  const { x, y, vx, vy, mu, radius, atmoTop, soi } = state;
  const r = Math.hypot(x, y);
  const ux = x / r;
  const uy = y / r;
  memory.dir ??= x * vy - y * vx < -1 ? -1 : 1;
  const tx = -uy * memory.dir;
  const ty = ux * memory.dir;
  const floor = Math.max(atmoTop + 40, radius + clamp(radius * 0.35, 60, 220));
  memory.target ??= clamp(r, floor, soi ? soi * 0.6 : floor * 2);
  const target = memory.target;
  const circ = Math.sqrt(mu / r);
  const vr = vx * ux + vy * uy;
  const vt = vx * tx + vy * ty;
  const climb = clamp((target - r) * 0.35, -25, 45);
  // Sideways speed builds up as the ship nears the target height.
  const near = clamp(1 - (target - r) / Math.max(target - radius, 1), 0.25, 1);
  const wantVr = climb;
  const wantVt = circ * near;
  const g = mu / (r * r);
  const gravityHold = g - (vt * vt) / r;
  const ax = ux * ((wantVr - vr) * 0.9 + gravityHold) + tx * (wantVt - vt) * 0.7;
  const ay = uy * ((wantVr - vr) * 0.9 + gravityHold) + ty * (wantVt - vt) * 0.7;
  const settled = Math.abs(r - target) < 25 && Math.abs(vr) < 1.5 && Math.abs(vt - circ) < 1.2;
  if (settled) return { aim: state.angle, throttle: 0, done: true, status: 'ORBIT SET' };
  // Small corrections only burn when they are worth it.
  const out = burn(state, ax, ay, { status: r < target - 40 ? 'CLIMBING' : 'ROUNDING' });
  if (Math.hypot(ax, ay) < 0.6 && r > floor - 20) out.throttle = 0;
  return out;
}

/**
 * Brake and set down on one body. It asks for one acceleration that
 * sheds the sideways speed and keeps the descent on a curve that can still be
 * braked, points the nose along it, and burns as much as the nose can use.
 */
export function autoland(state, memory) {
  const { x, y, vx, vy, mu, radius, accel, angle } = state;
  const r = Math.hypot(x, y);
  const ux = x / r;
  const uy = y / r;
  const h = r - radius - SHIP_RADIUS;
  const vr = vx * ux + vy * uy;
  const vt = vy * ux - vx * uy; // counter-clockwise is positive
  const g = mu / (r * r);
  const upright = Math.atan2(uy, ux);
  const sliding = Math.abs(vt);

  // The fastest sink that leaves plenty of thrust in hand to stop it, and a
  // gentle one over small worlds, where stopping takes longer than falling.
  const brake = Math.max(accel * 0.8 - g, 4) * 0.5;
  let wantVr = -Math.min(Math.sqrt(2 * brake * Math.max(h - 10, 0)) + 4, 10 + g * 2.5, 60);
  // Do not come down while still sliding fast.
  if (sliding > 10) wantVr = h > 25 ? Math.max(wantVr, -clamp(h * 0.1, 2, 12)) : 2;

  // Radial and sideways parts of the wanted thrust. Falling is free, so the
  // engine only pushes downwards when gravity would take too long to turn a
  // climb around.
  // Once it starts turning a climb around it finishes the job, so the nose
  // does not swing to and fro about the threshold.
  if (vr > 1.5 && vr > Math.min(g * 2.5, 12)) memory.climbing = true;
  if (vr < -2 || h <= 30) memory.climbing = false;
  const climbing = memory.climbing;
  let up = g - (vt * vt) / r + ((climbing ? -4 : wantVr) - vr) * 2;
  up = clamp(up, climbing ? -accel * 0.6 : 0, accel);
  const room = Math.sqrt(accel * accel - up * up);
  const side = sliding > 0.8 ? clamp(-vt * 1.5, -room, room) : 0;

  // Point along the wanted thrust, staying near upright close to the ground
  // and whenever the correction is too small to be worth a big swing.
  const lean = sliding > 10 || h > 60 ? Math.PI : h > 20 ? 1 : h > 8 ? 0.35 : 0.1;
  const noseUp = climbing || Math.abs(side) > 2 ? up : Math.max(up, accel * 0.3);
  const tilt = clamp(Math.atan2(side, noseUp), -lean, lean);
  const aim = upright + tilt;
  const nose = wrapAngle(angle - upright);
  const useful = up * Math.cos(nose) + side * Math.sin(nose);
  const onAim = Math.abs(wrapAngle(aim - angle)) < 0.8;
  const throttle = onAim && useful > 0.8 ? clamp(useful / accel, 0, 1) : 0;
  return { aim, throttle, done: false, status: h < 8 ? 'TOUCHDOWN' : h < 60 ? 'FINAL' : 'DESCENT' };
}

/**
 * Close on a target and match its velocity. state has dx, dy (to the target),
 * dvx, dvy (ship velocity relative to it), gx, gy (how much harder gravity
 * pulls the ship than the target) and the worlds around, each with its position
 * from the ship, the ship's velocity and excess gravity relative to it, and
 * the clearance r to keep from its centre. With hold set the computer stays
 * on until the pilot takes over, because the ship would fall if it stopped.
 */
export function rendezvous(state, memory) {
  const { dx, dy, dvx, dvy, gx, gy, standoff, hold, obstacles } = state;
  const d = Math.hypot(dx, dy) || 1;
  const gap = Math.max(d - standoff, 0);
  // A target circling a world is chased round it; anything behind one is too.
  const circled = obstacles.find((o) => o.circled && Math.abs(angleBetween(o, dx, dy)) > 0.35);
  const inTheWay = circled ?? blocking(dx / d, dy / d, d, obstacles);
  if (inTheWay) return goAround(state, inTheWay, memory);
  memory.way = 0;

  // Slower close to a world, where there is little room to correct.
  const room = Math.min(...obstacles.map((o) => Math.hypot(o.x, o.y) - o.r));
  // Fast enough to get there, slow enough to turn round and stop in time.
  const brake = state.accel * 0.25;
  const stoppable = brake * (Math.sqrt(1 + (2 * gap) / brake) - 1);
  const speed = Math.min(stoppable, 90, 30 + Math.max(room, 0) * 0.5);
  const gain = gap < 60 ? 1.8 : 0.8;
  const ax = ((dx / d) * speed - dvx) * gain - gx;
  const ay = ((dy / d) * speed - dvy) * gain - gy;
  const arrived = d < standoff + 8 && Math.hypot(dvx, dvy) < 2;
  if (arrived && !hold) return { aim: state.angle, throttle: 0, done: true, status: 'HOLDING STATION' };
  const out = burn(state, ax, ay, { status: arrived ? 'HOVERING' : gap > 40 ? 'CLOSING' : 'MATCHING' });
  if (Math.hypot(ax, ay) < 0.5) out.throttle = 0;
  return out;
}

/** The first world the straight line to the target would run into. */
function blocking(ux, uy, distance, obstacles) {
  let first = null;
  let nearest = distance;
  for (const o of obstacles) {
    const along = o.x * ux + o.y * uy;
    const inside = o.x * o.x + o.y * o.y < o.r * o.r;
    if (along <= 0 || along >= nearest || (!inside && Math.abs(o.x * uy - o.y * ux) >= o.r)) continue;
    first = o;
    nearest = along;
  }
  return first;
}

/** The angle at a world's centre from the ship round to the target. */
function angleBetween(world, dx, dy) {
  return wrapAngle(Math.atan2(dy - world.y, dx - world.x) - Math.atan2(-world.y, -world.x));
}

/** Sweeps around a world at a safe height until the target comes into reach. */
function goAround(state, world, memory) {
  const { dx, dy, dvx, dvy, accel } = state;
  const r = Math.hypot(world.x, world.y) || 1;
  const ux = -world.x / r;
  const uy = -world.y / r;
  const vr = world.dvx * ux + world.dvy * uy;
  const vt = world.dvy * ux - world.dvx * uy;
  const turn = angleBetween(world, dx, dy);
  // Keep going one way round; prefer the way the ship is already travelling.
  memory.way ||= Math.abs(turn) > 2 && Math.abs(vt) > 10 ? Math.sign(vt) : Math.sign(turn) || 1;
  // Keep pace with a moving target while catching it up.
  const reach = Math.hypot(dx - world.x, dy - world.y) || 1;
  const pace = ((world.dvy - dvy) * (dx - world.x) - (world.dvx - dvx) * (dy - world.y)) / reach;
  const height = Math.max(world.r * 1.15, world.circled ? reach : 0);
  const climb = clamp((height - r) * 0.8, -20, 35);
  const catchUp = memory.way * Math.min(55, Math.sqrt(accel * 0.5 * height), Math.abs(turn) * r * 0.5 + 20);
  const sweep = r < world.r ? 0 : pace + catchUp;
  const lift = (climb - vr) * 1.1 - (vt * vt) / r;
  const push = (sweep - vt) * 0.8;
  const ax = ux * lift - uy * push - world.gx;
  const ay = uy * lift + ux * push - world.gy;
  return burn(state, ax, ay, { status: 'GOING ROUND' });
}
