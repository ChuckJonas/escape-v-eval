/**
 * The ship, drawn as line art, with every thruster that fires.
 *
 * Ship coordinates: +x is the nose, +y is the ship's left.  The landing feet
 * are SHIP_CONTACT metres behind the centre.  The main engine exhausts
 * backwards; the four RCS thrusters sit left and right of the nose and of the
 * tail and fire in pairs to turn the ship.
 */

import { TAU } from '../core/math';
import { C, withAlpha } from './style';

const HULL: ReadonlyArray<readonly [number, number]> = [
  [3.4, 0],
  [2.3, 0.72],
  [0.9, 1.0],
  [-1.4, 1.0],
  [-1.8, 0.7],
  [-1.8, -0.7],
  [-1.4, -1.0],
  [0.9, -1.0],
  [2.3, -0.72],
];
const FIN: ReadonlyArray<readonly [number, number]> = [
  [-0.5, 1.0],
  [-2.6, 2.15],
  [-2.6, 1.75],
  [-1.7, 0.8],
];
const BELL: ReadonlyArray<readonly [number, number]> = [
  [-1.8, 0.45],
  [-2.35, 0.72],
  [-2.35, -0.72],
  [-1.8, -0.45],
];

/** A strap-on booster, on the ship's left; mirrored for the right. */
const BOOSTER: ReadonlyArray<readonly [number, number]> = [
  [1.0, 1.32],
  [0.6, 1.62],
  [-1.7, 1.62],
  [-1.7, 1.08],
  [0.6, 1.08],
];

/** RCS thrusters: position, and the direction the exhaust leaves in (ship frame). */
const RCS_NOSE_X = 2.2;
const RCS_TAIL_X = -1.3;
const RCS_SIDE = 0.95;

export interface ShipDrawState {
  /** Heading, radians counter-clockwise from +x in world space. */
  angle: number;
  /** Main engine power 0..1. */
  power: number;
  /** RCS torque command -1..1 (positive turns counter-clockwise). */
  rcs: number;
  /** Seconds, for flicker. */
  time: number;
  /** Drogue chute open 0..1. */
  chute?: number;
  /** Direction the chute trails in (world angle), when open. */
  chuteAngle?: number;
  /** Strap-on launch boosters are burning: drawn beside the hull, firing with the main engine. */
  boost?: boolean;
}

function poly(ctx: CanvasRenderingContext2D, pts: ReadonlyArray<readonly [number, number]>, flip = 1): void {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (i === 0) ctx.moveTo(p[0], p[1] * flip);
    else ctx.lineTo(p[0], p[1] * flip);
  }
  ctx.closePath();
}

/** Deterministic flicker in 0..1. */
function flicker(time: number, k: number): number {
  return 0.5 + 0.5 * Math.sin(time * 61 + k * 12.9898) * Math.sin(time * 37 + k * 4.1414);
}

/** Half the size of the ship on screen at `scale` pixels per metre, icon included: labels keep out of it. */
export function shipScreenRadius(scale: number): number {
  return Math.min(46, Math.max(10, scale * 3.4));
}

/**
 * Draw the ship centred at (px, py) at `scale` pixels per metre.
 * The canvas y axis points down, world y points up: hence the flipped rotation.
 */
export function drawShip(ctx: CanvasRenderingContext2D, px: number, py: number, scale: number, s: ShipDrawState): void {
  ctx.save();
  ctx.translate(px, py);
  // Chute: trails behind the direction of travel, in world orientation.
  if (s.chute && s.chute > 0.02 && s.chuteAngle !== undefined) {
    const len = 9 * s.chute * scale;
    const a = -s.chuteAngle;
    const cx = Math.cos(a) * len;
    const cy = Math.sin(a) * len;
    ctx.strokeStyle = withAlpha(C.ship, 0.7);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(cx - Math.sin(a) * 2.6 * scale * s.chute, cy + Math.cos(a) * 2.6 * scale * s.chute);
    ctx.moveTo(0, 0);
    ctx.lineTo(cx + Math.sin(a) * 2.6 * scale * s.chute, cy - Math.cos(a) * 2.6 * scale * s.chute);
    ctx.stroke();
    ctx.fillStyle = withAlpha(C.risky, 0.8);
    ctx.beginPath();
    ctx.arc(cx, cy, 2.7 * scale * s.chute, a - Math.PI / 2, a + Math.PI / 2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.rotate(-s.angle);
  ctx.scale(scale, -scale);
  const lw = 1.4 / scale;

  // Main engine flame: length in proportion to power.
  if (s.power > 0.01) {
    const len = s.power * (4.6 + 1.6 * flicker(s.time, 1));
    ctx.fillStyle = withAlpha(C.flame, 0.85);
    ctx.beginPath();
    ctx.moveTo(-2.35, 0.62);
    ctx.quadraticCurveTo(-2.35 - len * 0.55, 0.5, -2.35 - len, 0);
    ctx.quadraticCurveTo(-2.35 - len * 0.55, -0.5, -2.35, -0.62);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = C.flameCore;
    ctx.beginPath();
    ctx.moveTo(-2.35, 0.34);
    ctx.quadraticCurveTo(-2.35 - len * 0.3, 0.25, -2.35 - len * 0.55, 0);
    ctx.quadraticCurveTo(-2.35 - len * 0.3, -0.25, -2.35, -0.34);
    ctx.closePath();
    ctx.fill();
  }

  // Booster flames: one behind each strap-on, in proportion to power as well.
  if (s.boost && s.power > 0.01) {
    for (const side of [-1, 1]) {
      const len = s.power * (3.4 + 1.4 * flicker(s.time, 4 + side));
      const y = side * 1.35;
      ctx.fillStyle = withAlpha(C.flameCore, 0.9);
      ctx.beginPath();
      ctx.moveTo(-1.7, y + 0.24);
      ctx.quadraticCurveTo(-1.7 - len * 0.5, y + 0.2, -1.7 - len, y);
      ctx.quadraticCurveTo(-1.7 - len * 0.5, y - 0.2, -1.7, y - 0.24);
      ctx.closePath();
      ctx.fill();
    }
  }

  // RCS: a pair of small jets.  Turning counter-clockwise pushes the nose to
  // the left (+y) and the tail to the right, so the nose jet exhausts to the
  // right and the tail jet to the left.
  if (Math.abs(s.rcs) > 0.02) {
    const dir = s.rcs > 0 ? 1 : -1;
    const len = Math.abs(s.rcs) * (1.5 + 0.7 * flicker(s.time, 2));
    ctx.fillStyle = withAlpha(C.rcs, 0.9);
    const jet = (x: number, side: number): void => {
      const y0 = side * RCS_SIDE;
      ctx.beginPath();
      ctx.moveTo(x - 0.22, y0);
      ctx.lineTo(x, y0 + side * len);
      ctx.lineTo(x + 0.22, y0);
      ctx.closePath();
      ctx.fill();
    };
    jet(RCS_NOSE_X, -dir);
    jet(RCS_TAIL_X, dir);
  }

  ctx.lineJoin = 'round';
  ctx.lineWidth = lw;
  ctx.strokeStyle = C.ship;
  ctx.fillStyle = C.shipFill;
  poly(ctx, FIN, 1);
  ctx.fill();
  ctx.stroke();
  poly(ctx, FIN, -1);
  ctx.fill();
  ctx.stroke();
  poly(ctx, BELL);
  ctx.fill();
  ctx.stroke();
  poly(ctx, HULL);
  ctx.fill();
  ctx.stroke();
  if (s.boost) {
    poly(ctx, BOOSTER, 1);
    ctx.fill();
    ctx.stroke();
    poly(ctx, BOOSTER, -1);
    ctx.fill();
    ctx.stroke();
  }
  // Window and trim.
  ctx.strokeStyle = C.primary;
  ctx.beginPath();
  ctx.arc(1.35, 0, 0.36, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = withAlpha(C.ship, 0.6);
  ctx.beginPath();
  ctx.moveTo(0.1, 1.0);
  ctx.lineTo(0.1, -1.0);
  ctx.stroke();
  // RCS blocks.
  ctx.fillStyle = C.ship;
  for (const x of [RCS_NOSE_X, RCS_TAIL_X]) {
    for (const side of [-1, 1]) ctx.fillRect(x - 0.16, side * RCS_SIDE - 0.12, 0.32, 0.24);
  }
  ctx.restore();
}

/**
 * The ship as a fixed-size marker, for when the view is too far out to draw
 * it to scale.  Still shows the heading and whether the engine is firing.
 */
export function drawShipIcon(ctx: CanvasRenderingContext2D, px: number, py: number, s: ShipDrawState): void {
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(-s.angle);
  if (s.power > 0.01) {
    ctx.strokeStyle = C.flame;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-6, 0);
    ctx.lineTo(-6 - (s.boost ? 14 : 9) * s.power * (0.8 + 0.4 * flicker(s.time, 3)), 0);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }
  if (Math.abs(s.rcs) > 0.02) {
    const dir = s.rcs > 0 ? 1 : -1;
    ctx.strokeStyle = C.rcs;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    // Canvas y is down: the ship's left is -y here.
    ctx.moveTo(5, dir * 2);
    ctx.lineTo(5, dir * (2 + 5 * Math.abs(s.rcs)));
    ctx.moveTo(-4, -dir * 3);
    ctx.lineTo(-4, -dir * (3 + 5 * Math.abs(s.rcs)));
    ctx.stroke();
  }
  ctx.fillStyle = C.shipFill;
  ctx.strokeStyle = C.ship;
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(8, 0);
  ctx.lineTo(-6, 5);
  ctx.lineTo(-3.5, 0);
  ctx.lineTo(-6, -5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
