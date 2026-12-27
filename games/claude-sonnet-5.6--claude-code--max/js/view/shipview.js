// The rocket. Drawn in metres: x points out of the nose, y to starboard, and
// the feet are 6 m behind the centre (the ship's collision radius). Every
// thruster that fires is shown where it sits, sized to its power.

import { alpha, C, circle } from './theme.js';

/**
 * @param k      pixels per metre
 * @param look   { power, rcs, levels, booster, time }
 */
export function drawShip(ctx, x, y, angle, k, look) {
  const { power = 0, rcs = 0, levels = {}, booster = false, time = 0 } = look;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-angle);
  ctx.scale(k, k);
  const line = Math.max(0.3, 1 / k);
  if (power > 0) drawFlame(ctx, power, levels.engine ?? 0, time);
  if (Math.abs(rcs) > 0.04) drawJets(ctx, rcs, time);
  if (booster) drawBooster(ctx, power, time);

  // Landing struts.
  const spread = 4.4 + (levels.legs ?? 0) * 0.6;
  ctx.strokeStyle = '#aab6cc';
  ctx.lineWidth = Math.max(line, 0.55 + (levels.legs ?? 0) * 0.12);
  ctx.beginPath();
  for (const s of [-1, 1]) {
    ctx.moveTo(-0.5, s * 2.6);
    ctx.lineTo(-6, s * spread);
    ctx.moveTo(-6, s * (spread - 0.9));
    ctx.lineTo(-6, s * (spread + 0.9));
    if (levels.legs > 1) {
      ctx.moveTo(-3.4, s * 2.2);
      ctx.lineTo(-4.6, s * (spread - 0.9));
    }
  }
  ctx.stroke();

  // Nozzle: longer and hotter with the engine, belled with the nozzle upgrade.
  const mouth = 1.7 + (levels.nozzle ?? 0) * 0.4 + (levels.engine ?? 0) * 0.15;
  ctx.fillStyle = '#5d687e';
  ctx.beginPath();
  ctx.moveTo(-3.8, -1.2);
  ctx.lineTo(-5.3, -mouth);
  ctx.lineTo(-5.3, mouth);
  ctx.lineTo(-3.8, 1.2);
  ctx.fill();

  // Side tanks.
  if (levels.tank > 0) {
    ctx.fillStyle = '#8e99b0';
    const length = 3 + levels.tank * 0.9;
    for (const s of [-1, 1]) roundBar(ctx, -3.4, s * 3.2 - 0.9, length, 1.8);
  }

  // Hull.
  ctx.fillStyle = '#e8eef8';
  ctx.strokeStyle = (levels.hull ?? 0) > 0 ? '#6c7a96' : '#9aa7bf';
  ctx.lineWidth = Math.max(line, 0.3 + (levels.hull ?? 0) * 0.22);
  ctx.beginPath();
  ctx.moveTo(7.4, 0);
  ctx.bezierCurveTo(6.2, 1.9, 4.4, 2.7, 2, 2.8);
  ctx.lineTo(-2.8, 2.8);
  ctx.lineTo(-4, 1.9);
  ctx.lineTo(-4, -1.9);
  ctx.lineTo(-2.8, -2.8);
  ctx.lineTo(2, -2.8);
  ctx.bezierCurveTo(4.4, -2.7, 6.2, -1.9, 7.4, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Nose cap, stripe and window.
  ctx.fillStyle = C.amber;
  ctx.beginPath();
  ctx.moveTo(7.4, 0);
  ctx.bezierCurveTo(6.6, 1.25, 5.8, 1.9, 5, 2.2);
  ctx.lineTo(5, -2.2);
  ctx.bezierCurveTo(5.8, -1.9, 6.6, -1.25, 7.4, 0);
  ctx.fill();
  ctx.fillRect(-2.4, -2.75, 0.9, 5.5);
  ctx.fillStyle = '#2b4a72';
  circle(ctx, 2.2, 0, 1.25);
  ctx.fill();
  ctx.fillStyle = C.cyan;
  circle(ctx, 2.5, -0.35, 0.45);
  ctx.fill();
  if (levels.scanner > 0) {
    ctx.strokeStyle = '#c3cde0';
    ctx.lineWidth = Math.max(line, 0.35);
    ctx.beginPath();
    ctx.arc(0, -4.3, 1.4, 0.3, Math.PI - 0.3);
    ctx.moveTo(0, -2.9);
    ctx.lineTo(0, -2.8);
    ctx.stroke();
  }
  if (levels.scoop > 0) {
    ctx.fillStyle = '#76839c';
    ctx.beginPath();
    ctx.moveTo(3.6, 2.6);
    ctx.lineTo(5.6, 4.2);
    ctx.lineTo(2.2, 3.2);
    ctx.fill();
  }
  // The RCS blocks themselves.
  ctx.fillStyle = '#3f4a60';
  for (const s of [-1, 1]) {
    ctx.fillRect(3.4, s * 2.45 - 0.45, 1.2, 0.9);
    ctx.fillRect(-3.2, s * 2.95 - 0.45, 1.2, 0.9);
  }
  ctx.restore();
}

/** The strap-on pair Gus lends to a ship stuck on a heavy world. */
function drawBooster(ctx, power, time) {
  for (const s of [-1, 1]) {
    ctx.save();
    ctx.translate(0, s * 5);
    if (power > 0) drawFlame(ctx, power, 0, time + s);
    ctx.fillStyle = '#c9a46a';
    roundBar(ctx, -4.6, -1, 7, 2);
    ctx.fillStyle = '#5d687e';
    ctx.beginPath();
    ctx.moveTo(-4.4, -0.7);
    ctx.lineTo(-5.3, -1.1);
    ctx.lineTo(-5.3, 1.1);
    ctx.lineTo(-4.4, 0.7);
    ctx.fill();
    ctx.restore();
  }
}

function roundBar(ctx, x, y, w, h) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h / 2);
  ctx.fill();
}

function drawFlame(ctx, power, level, time) {
  const flicker = 1 + 0.12 * Math.sin(time * 61) + 0.08 * Math.sin(time * 97);
  const length = (3 + 14 * power) * (1 + 0.2 * level) * flicker;
  const width = 1.2 + 1.3 * power + 0.15 * level;
  const tail = -5.2 - length;
  const outer = ctx.createLinearGradient(-5.2, 0, tail, 0);
  outer.addColorStop(0, 'rgba(255, 214, 130, 0.95)');
  outer.addColorStop(0.45, 'rgba(255, 130, 60, 0.7)');
  outer.addColorStop(1, 'rgba(255, 80, 60, 0)');
  ctx.fillStyle = outer;
  ctx.beginPath();
  ctx.moveTo(-5.2, -width);
  ctx.quadraticCurveTo(-5.2 - length * 0.45, -width * 1.1, tail, 0);
  ctx.quadraticCurveTo(-5.2 - length * 0.45, width * 1.1, -5.2, width);
  ctx.fill();
  ctx.fillStyle = 'rgba(245, 250, 255, 0.9)';
  ctx.beginPath();
  ctx.moveTo(-5.2, -width * 0.5);
  ctx.lineTo(-5.2 - length * 0.4, 0);
  ctx.lineTo(-5.2, width * 0.5);
  ctx.fill();
}

/** rcs > 0 turns counter-clockwise: nose pushed to port, tail to starboard. */
function drawJets(ctx, rcs, time) {
  const s = Math.sign(rcs);
  const strength = Math.min(1, Math.abs(rcs));
  const length = (2 + 4.5 * strength) * (1 + 0.15 * Math.sin(time * 83));
  const jet = (x, y, dir) => {
    const g = ctx.createLinearGradient(x, y, x, y + dir * length);
    g.addColorStop(0, alpha('#e8fbff', 0.95));
    g.addColorStop(1, alpha('#62d9ff', 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x - 0.45, y);
    ctx.lineTo(x - 1.1, y + dir * length);
    ctx.lineTo(x + 1.1, y + dir * length);
    ctx.lineTo(x + 0.45, y);
    ctx.fill();
  };
  jet(4, s * 2.8, s);
  jet(-2.6, -s * 3.3, -s);
}
