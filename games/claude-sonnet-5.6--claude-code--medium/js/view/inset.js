// The close view: the ship up close when the main view is too far out to show it.
import { TAU, hypot } from '../util.js';
import { COLORS } from '../config.js';
import { drawShip } from './shipart.js';
import { label } from './world.js';

export function drawInset(ctx, game, x, y, r, time) {
  const ship = game.ship, sys = game.sys, unit = r / 17;
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = 'rgba(9,15,28,0.93)'; ctx.fill();
  ctx.save();
  ctx.clip();
  // Any surface nearby, as a large disc in ship units.
  const near = sys.nearest(ship.t, ship.x, ship.y), b = sys.bodies[near.index];
  if (near.alt < 60) {
    const p = sys.body(near.index, ship.t), dx = p.x - ship.x, dy = p.y - ship.y, d = hypot(dx, dy);
    ctx.fillStyle = b.color;
    ctx.beginPath(); ctx.arc(x + dx * unit, y + dy * unit, b.R * unit, 0, TAU); ctx.fill();
    if (d - b.R < 40) { ctx.strokeStyle = COLORS.ink; ctx.lineWidth = 1.5; ctx.stroke(); }
  }
  drawShip(ctx, x, y, ship.angle, unit, ship, game.levels, time);
  const rel = ship.relative();
  if (!ship.landed && rel.speed > 2) {
    const a = ship.travelAngle(1);
    ctx.strokeStyle = COLORS.green; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55); ctx.lineTo(x + Math.cos(a) * r * 0.86, y + Math.sin(a) * r * 0.86); ctx.stroke();
    ctx.fillStyle = COLORS.green;
    ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * 0.86, y + Math.sin(a) * r * 0.86, 3, 0, TAU); ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = COLORS.faint; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
  ctx.restore();
  label(ctx, 'CLOSE VIEW', x, y - r + 11, COLORS.dim, 9);
}
