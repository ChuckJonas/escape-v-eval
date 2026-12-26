// The rocket, drawn in ship units: +x is the nose, the legs reach x = -4.
import { TAU } from '../util.js';
import { COLORS } from '../config.js';

export function drawShip(ctx, x, y, angle, unit, ship, levels, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(unit, unit);
  ctx.lineJoin = 'round';
  const engine = levels.engine || 0, tank = levels.tank || 0, legs = levels.legs || 0;
  const flicker = 0.85 + 0.15 * Math.sin(time * 60) * Math.sin(time * 37);

  // Main engine flame: length and width follow the power and the engine size.
  if (ship.power > 0.01) {
    const len = ship.power * (8 + engine * 3) * flicker, wide = 1.1 + engine * 0.25;
    for (const [color, k] of [['#ff7a3d', 1], ['#ffd27a', 0.65], ['#fff6d8', 0.32]]) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(-3.2, -wide * k);
      ctx.quadraticCurveTo(-4 - len * k * 0.5, -wide * k, -3.4 - len * k, 0);
      ctx.quadraticCurveTo(-4 - len * k * 0.5, wide * k, -3.2, wide * k);
      ctx.fill();
    }
  }
  // RCS: a nose jet and a tail jet on opposite sides make the torque.
  if (ship.rcs) {
    ctx.fillStyle = '#dff6ff';
    const s = ship.rcs; // +1 turns clockwise on screen
    for (const [px, side] of [[3.6, -s], [-2.6, s]]) {
      ctx.globalAlpha = 0.75 * flicker;
      ctx.beginPath();
      ctx.moveTo(px - 0.3, side * 1.7);
      ctx.lineTo(px - 1.1, side * (4.6 + flicker));
      ctx.lineTo(px + 1.1, side * (4.6 + flicker));
      ctx.lineTo(px + 0.3, side * 1.7);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  const stroke = (w) => { ctx.lineWidth = w; ctx.stroke(); };
  // Landing struts.
  ctx.strokeStyle = COLORS.dim;
  ctx.beginPath();
  const spread = 3.2 + legs * 0.5;
  ctx.moveTo(-1, -1.6); ctx.lineTo(-4, -spread); ctx.lineTo(-4, -spread - 0.7);
  ctx.moveTo(-1, 1.6); ctx.lineTo(-4, spread); ctx.lineTo(-4, spread + 0.7);
  stroke(0.55 + legs * 0.12);
  // Nozzle.
  ctx.fillStyle = '#596277';
  ctx.beginPath();
  ctx.moveTo(-2, -0.8); ctx.lineTo(-3.4, -1.2 - engine * 0.2); ctx.lineTo(-3.4, 1.2 + engine * 0.2); ctx.lineTo(-2, 0.8);
  ctx.fill();
  // Extra tanks.
  if (tank) {
    ctx.fillStyle = '#8b93a5';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(-0.6, side * 2.2, 1.6 + tank * 0.35, 0.55 + tank * 0.1, 0, 0, TAU);
      ctx.fill();
    }
  }
  // Fins.
  ctx.fillStyle = COLORS.amber;
  ctx.beginPath();
  ctx.moveTo(0, -1.7); ctx.lineTo(-2.6, -3); ctx.lineTo(-2.4, -1.5);
  ctx.moveTo(0, 1.7); ctx.lineTo(-2.6, 3); ctx.lineTo(-2.4, 1.5);
  ctx.fill();
  // Hull.
  ctx.fillStyle = COLORS.ink;
  ctx.beginPath();
  ctx.moveTo(6, 0);
  ctx.quadraticCurveTo(4, -2.1, 0, -1.9);
  ctx.lineTo(-2.4, -1.4);
  ctx.lineTo(-2.4, 1.4);
  ctx.lineTo(0, 1.9);
  ctx.quadraticCurveTo(4, 2.1, 6, 0);
  ctx.fill();
  ctx.strokeStyle = levels.hull ? '#9fb4c8' : '#8a8371';
  stroke(0.25 + (levels.hull || 0) * 0.15);
  if (levels.heat) {
    ctx.fillStyle = '#d99a3d';
    ctx.beginPath(); ctx.moveTo(6, 0); ctx.quadraticCurveTo(5, -1.3, 3.8, -1.55); ctx.lineTo(3.8, 1.55); ctx.quadraticCurveTo(5, 1.3, 6, 0); ctx.fill();
  }
  ctx.fillStyle = '#173247';
  ctx.beginPath(); ctx.arc(2, 0, 0.95, 0, TAU); ctx.fill();
  ctx.strokeStyle = COLORS.teal; stroke(0.3);
  ctx.restore();
}
