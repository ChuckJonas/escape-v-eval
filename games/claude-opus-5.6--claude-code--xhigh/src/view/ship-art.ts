/** The postal rocket and everything that comes out of it. */
import { TAU, clamp } from '../core/math.ts';
import type { ModuleLevels } from '../game/modules.ts';
import { C, alpha } from './palette.ts';

export interface ShipLook {
  angle: number;
  /** Main engine power 0..1 and its strength compared with the first engine. */
  power: number;
  strength: number;
  /** RCS torque -1..1. */
  rcs: number;
  /** 0 folded, 1 out. */
  legs: number;
  modules: ModuleLevels;
  time: number;
}

const HULL = '#e9e1cf';
const HULL_SHADE = '#b9b09c';
const DARK = '#1b222c';

/** Draws the ship at a screen position. Units are metres, the nose points along +x. */
export function drawShip(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, look: ShipLook): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(look.angle);
  // From far away the ship keeps a minimum size, so it is never lost.
  const s = Math.max(scale, 0.62);
  ctx.scale(s, s);
  ctx.lineWidth = Math.max(0.22, 0.9 / s);
  ctx.lineJoin = 'round';

  drawFlame(ctx, look);
  drawJets(ctx, look);
  drawLegs(ctx, look.legs);
  const { modules } = look;
  if (modules.tank) {
    // Side tanks grow with their level.
    const l = 2.6 + modules.tank * 0.9;
    for (const side of [-1, 1]) {
      ctx.fillStyle = HULL_SHADE;
      ctx.strokeStyle = DARK;
      ctx.beginPath();
      ctx.roundRect(-4.6, side * 2.9 - 0.95, l + 1.4, 1.9, 0.95);
      ctx.fill();
      ctx.stroke();
    }
  }

  // Fins.
  ctx.fillStyle = C.mailRed;
  ctx.strokeStyle = DARK;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(-1.8, side * 2.1);
    ctx.lineTo(-6.2, side * 4.6);
    ctx.lineTo(-5.9, side * 1.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  // Engine bell. Better engines have a bigger one.
  const bell = 1.3 + (modules.engine ?? 0) * 0.28;
  ctx.fillStyle = '#5a636e';
  ctx.beginPath();
  ctx.moveTo(-5.4, -1.1);
  ctx.lineTo(-7, -bell);
  ctx.lineTo(-7, bell);
  ctx.lineTo(-5.4, 1.1);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Hull.
  ctx.beginPath();
  ctx.moveTo(7.4, 0);
  ctx.bezierCurveTo(5.4, -2, 2.6, -2.55, 0, -2.45);
  ctx.lineTo(-5.6, -1.75);
  ctx.lineTo(-5.6, 1.75);
  ctx.lineTo(0, 2.45);
  ctx.bezierCurveTo(2.6, 2.55, 5.4, 2, 7.4, 0);
  ctx.closePath();
  ctx.fillStyle = HULL;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = HULL_SHADE;
  ctx.fillRect(-6, 0.9, 14, 2);
  if (modules.heat) {
    ctx.fillStyle = '#6b4a3c';
    ctx.fillRect(5.2, -3, 3, 6);
  }
  // Airmail band.
  for (let k = 0; k < 5; k++) {
    ctx.fillStyle = k % 2 === 0 ? C.mailRed : C.mailBlue;
    ctx.beginPath();
    ctx.moveTo(-3.6, -2.6 + k * 1.1);
    ctx.lineTo(-2.1, -3.0 + k * 1.1);
    ctx.lineTo(-2.1, -2.35 + k * 1.1);
    ctx.lineTo(-3.6, -1.95 + k * 1.1);
    ctx.fill();
  }
  if (modules.plating) {
    ctx.strokeStyle = alpha('#5a636e', 0.8);
    ctx.beginPath();
    for (const px of [-0.6, 0.9, 4.4]) {
      ctx.moveTo(px, -3);
      ctx.lineTo(px, 3);
    }
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = DARK;
  ctx.stroke();
  // Window.
  ctx.fillStyle = '#9fdcf0';
  ctx.beginPath();
  ctx.arc(2.7, 0, 1.05, 0, TAU);
  ctx.fill();
  ctx.stroke();
  if (modules.antenna) {
    ctx.strokeStyle = HULL;
    ctx.beginPath();
    ctx.moveTo(0.6, -2.4);
    ctx.lineTo(1.6, -5.2);
    ctx.stroke();
    ctx.fillStyle = C.mailRed;
    ctx.beginPath();
    ctx.arc(1.6, -5.2, 0.45, 0, TAU);
    ctx.fill();
  }
  if (modules.scoop) {
    ctx.strokeStyle = C.risky;
    ctx.beginPath();
    ctx.arc(6.2, 0, 2.2, -1.25, 1.25);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFlame(ctx: CanvasRenderingContext2D, look: ShipLook): void {
  if (look.power <= 0.01) return;
  const flicker = 1 + 0.1 * Math.sin(look.time * 61) + 0.07 * Math.sin(look.time * 97);
  const length = (2.5 + 12 * look.power) * Math.sqrt(look.strength) * flicker;
  const width = (0.8 + 0.85 * look.power) * Math.sqrt(look.strength);
  const cone = (l: number, w: number, color: string): void => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-6.9, -w);
    ctx.quadraticCurveTo(-7.4 - l * 0.5, -w * 1.25, -7 - l, 0);
    ctx.quadraticCurveTo(-7.4 - l * 0.5, w * 1.25, -6.9, w);
    ctx.fill();
  };
  cone(length * 1.25, width * 1.35, alpha('#ff8a45', 0.35));
  cone(length, width, alpha('#ffb65c', 0.85));
  cone(length * 0.55, width * 0.6, '#fff4d8');
}

/**
 * Four side nozzles. To turn clockwise, the front one on the left and the rear
 * one on the right fire, and the other way round.
 */
function drawJets(ctx: CanvasRenderingContext2D, look: ShipLook): void {
  const power = Math.abs(look.rcs);
  if (power < 0.04) return;
  const side = Math.sign(look.rcs);
  const length = 1.8 + 6 * Math.sqrt(power) * (0.85 + 0.15 * Math.sin(look.time * 83));
  const puff = (x: number, y: number, dir: number): void => {
    const gas = ctx.createLinearGradient(0, y, 0, y + dir * length);
    gas.addColorStop(0, alpha('#ffffff', 0.5 + 0.5 * power));
    gas.addColorStop(0.35, alpha('#cfeaff', 0.3 + 0.3 * power));
    gas.addColorStop(1, alpha('#cfeaff', 0));
    ctx.fillStyle = gas;
    ctx.beginPath();
    ctx.moveTo(x - 0.25, y);
    ctx.quadraticCurveTo(x - 0.5, y + dir * length * 0.5, x - 1.5, y + dir * length);
    ctx.lineTo(x + 1.5, y + dir * length);
    ctx.quadraticCurveTo(x + 0.5, y + dir * length * 0.5, x + 0.25, y);
    ctx.fill();
  };
  puff(4.6, -side * 1.9, -side);
  puff(-4.8, side * 1.9, side);
}

function drawLegs(ctx: CanvasRenderingContext2D, out: number): void {
  if (out <= 0.01) return;
  const f = clamp(out, 0, 1);
  ctx.save();
  ctx.strokeStyle = '#aab4bd';
  ctx.lineWidth *= 1.5;
  for (const side of [-1, 1]) {
    const fx = -4.6 - 2.4 * f;
    const fy = side * (2 + 3.2 * f);
    ctx.beginPath();
    ctx.moveTo(-3.2, side * 1.8);
    ctx.lineTo(fx, fy);
    ctx.moveTo(-5.2, side * 1.6);
    ctx.lineTo(fx + 0.8, fy - side * 0.7);
    ctx.moveTo(fx, fy - side * 0.9);
    ctx.lineTo(fx, fy + side * 0.9);
    ctx.stroke();
  }
  ctx.restore();
}

/** A drifting pod or parcel. */
export function drawPod(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, time: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(time * 0.4);
  const s = Math.max(scale, 0.7);
  ctx.scale(s, s);
  ctx.lineWidth = Math.max(0.3, 1 / s);
  ctx.strokeStyle = C.ink;
  ctx.fillStyle = '#3a4653';
  ctx.beginPath();
  ctx.roundRect(-5, -3.4, 10, 6.8, 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-5, -2);
  ctx.lineTo(0, 1);
  ctx.lineTo(5, -2);
  ctx.stroke();
  ctx.fillStyle = (time * 1.4) % 1 < 0.5 ? C.target : alpha(C.target, 0.25);
  ctx.beginPath();
  ctx.arc(0, -3.4, 0.9, 0, TAU);
  ctx.fill();
  ctx.restore();
}

/** The tanker drone, and its hose while it pumps. */
export function drawDrone(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, shipX: number, shipY: number, pumping: boolean, time: number): void {
  const s = Math.max(scale, 0.7);
  if (pumping) {
    ctx.strokeStyle = C.risky;
    ctx.lineWidth = Math.max(1, 0.8 * s);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo((x + shipX) / 2, (y + shipY) / 2 + 9 * s * Math.sin(time * 2), shipX, shipY);
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.lineWidth = Math.max(0.3, 1 / s);
  ctx.strokeStyle = C.ink;
  ctx.fillStyle = '#40505c';
  ctx.beginPath();
  ctx.arc(0, 0, 4, 0, TAU);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-8, 0);
  ctx.lineTo(8, 0);
  ctx.stroke();
  ctx.fillStyle = (time * 2) % 1 < 0.5 ? C.safe : alpha(C.safe, 0.3);
  for (const px of [-8, 8]) {
    ctx.beginPath();
    ctx.arc(px, 0, 1.1, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

/** Space whale. Ninety metres long and in no hurry. */
export function drawWhale(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, heading: number, time: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading);
  if (Math.cos(heading) < 0) ctx.scale(1, -1);
  ctx.scale(scale * 1.5, scale * 1.5);
  ctx.strokeStyle = alpha('#bfe4ee', 0.75);
  ctx.fillStyle = alpha('#6fb0c4', 0.16);
  ctx.lineWidth = Math.max(0.5, 1.2 / (scale * 1.5));
  const wave = Math.sin(time * 1.1) * 7;
  ctx.beginPath();
  ctx.moveTo(46, 2);
  ctx.bezierCurveTo(40, -15, 8, -19, -20, -8);
  ctx.quadraticCurveTo(-36, -2, -48, wave * 0.6);
  ctx.lineTo(-62, wave - 9);
  ctx.lineTo(-56, wave);
  ctx.lineTo(-62, wave + 9);
  ctx.lineTo(-47, wave * 0.6 + 3);
  ctx.quadraticCurveTo(-20, 11, 6, 14);
  ctx.bezierCurveTo(30, 16, 45, 12, 46, 2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(16, 10);
  ctx.quadraticCurveTo(6, 26 + wave * 0.5, -6, 24 + wave * 0.6);
  ctx.quadraticCurveTo(0, 14, 2, 11);
  for (let k = 0; k < 4; k++) {
    ctx.moveTo(42 - k * 3, 7 + k * 0.8);
    ctx.quadraticCurveTo(24 - k * 3, 13 + k * 0.4, 12 - k * 4, 10 + k * 0.6);
  }
  ctx.stroke();
  ctx.fillStyle = '#eaf7fa';
  ctx.beginPath();
  ctx.arc(33, -1, 1.2, 0, TAU);
  ctx.fill();
  ctx.restore();
}
