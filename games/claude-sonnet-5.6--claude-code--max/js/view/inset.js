// The close view: when the main view is too far out to read the ship, this
// shows it up close with its heading, direction of travel, thrusters and any
// ground nearby.

import { SHIP_RADIUS } from '../sim/physics.js';
import { fmtDistance } from '../core/format.js';
import { drawShip } from './shipview.js';
import { bodyColour } from './bodies.js';
import { C, label, circle, alpha } from './theme.js';

/** Metres from the middle of the inset to its rim. */
const REACH = 27;

export function drawInset(ctx, game, state, box, time) {
  const { x, y, r } = box;
  const ship = game.ship;
  const m = ship.motion;
  const k = r / REACH;
  ctx.save();
  circle(ctx, x, y, r);
  ctx.fillStyle = 'rgba(7, 11, 21, 0.9)';
  ctx.fill();
  ctx.clip();

  const body = game.system.bodies[m.ref];
  if (body.radius > 1 && body.kind !== 'star') {
    const distance = Math.hypot(m.x, m.y);
    const height = distance - body.radius - SHIP_RADIUS;
    const ux = m.x / distance;
    const uy = m.y / distance;
    if (height < REACH - 4) {
      ctx.fillStyle = bodyColour(body);
      circle(ctx, x - m.x * k, y + m.y * k, body.radius * k);
      ctx.fill();
    } else if (height < 2000) {
      // Too far to draw: an arc on the rim points to the ground.
      const a = Math.atan2(uy, -ux);
      ctx.strokeStyle = bodyColour(body);
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(x, y, r - 3, a - 0.6, a + 0.6);
      ctx.stroke();
      label(ctx, fmtDistance(height), x - ux * r * 0.6, y + uy * r * 0.6, C.dim, 'center', 10);
    }
  }

  // A station or derelict close by.
  const sx = state.eph.x[m.ref] + m.x;
  const sy = state.eph.y[m.ref] + m.y;
  for (const other of game.system.bodies) {
    if (other.removed || (other.kind !== 'station' && other.kind !== 'derelict')) continue;
    const dx = state.eph.x[other.index] - sx;
    const dy = state.eph.y[other.index] - sy;
    if (Math.hypot(dx, dy) > REACH + other.radius) continue;
    ctx.fillStyle = alpha(C.dim, 0.55);
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.2;
    circle(ctx, x + dx * k, y - dy * k, other.radius * k);
    ctx.fill();
    ctx.stroke();
  }

  // Direction of travel, relative to whatever the arrow keys use.
  const v = game.relativeVelocity(game.cache.at(m.t));
  const speed = Math.hypot(v.x, v.y);
  if (ship.mode === 'flying' && speed > 2) {
    const vx = v.x / speed;
    const vy = -v.y / speed;
    ctx.strokeStyle = alpha(C.green, 0.9);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x + vx * r * 0.42, y + vy * r * 0.42);
    ctx.lineTo(x + vx * r * 0.92, y + vy * r * 0.92);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = C.green;
    ctx.beginPath();
    ctx.moveTo(x + vx * r * 0.98, y + vy * r * 0.98);
    ctx.lineTo(x + vx * r * 0.82 - vy * 4, y + vy * r * 0.82 + vx * 4);
    ctx.lineTo(x + vx * r * 0.82 + vy * 4, y + vy * r * 0.82 - vx * 4);
    ctx.fill();
  }

  drawShip(ctx, x, y, state.angle, k, { power: ship.power, rcs: ship.rcs, levels: game.levels, booster: ship.booster > 0, time });
  ctx.restore();
  ctx.strokeStyle = C.faint;
  ctx.lineWidth = 1.5;
  circle(ctx, x, y, r);
  ctx.stroke();
  label(ctx, 'CLOSE VIEW', x, y + r + 10, C.dim, 'center', 9);
}
