import { clamp, TAU } from '../core/math.ts';
import type { Ship } from '../sim/ship.ts';
import type { Loadout } from '../game/upgrades.ts';
import { alpha, COLORS } from './palette.ts';

/** The ship is drawn in metres. Its feet are 6 m below its centre. */
export const SHIP_LENGTH = 12.6;

export interface ShipPose {
  x: number;
  y: number;
  angle: number;
  /** Pixels per metre for the ship itself. It never shrinks below a readable size. */
  scale: number;
  /** 0 with folded legs, 1 with legs on the ground. */
  legs: number;
  time: number;
  /** 0 to 1, glow of a hot hull. */
  heat: number;
}

export function drawShip(ctx: CanvasRenderingContext2D, ship: Ship, loadout: Loadout, pose: ShipPose): void {
  ctx.save();
  ctx.translate(pose.x, pose.y);
  // The drawing points up. World angle 0 points right.
  ctx.rotate(pose.angle + Math.PI / 2);
  ctx.scale(pose.scale, pose.scale);

  const big = loadout.tank === 'tank-double' || loadout.tank === 'tank-leviathan';
  const long = loadout.tank !== 'tank-standard';
  const half = big ? 2.5 : 2.1;

  const has = (part: string) => loadout.modules.includes(part);
  drawMainFlame(ctx, ship, pose.time, loadout);
  drawThrusters(ctx, ship, pose.time, half);
  drawLegs(ctx, pose.legs, half, has('legs'));

  // Engine bell.
  const strong = loadout.engine !== 'engine-sparrow';
  ctx.fillStyle = COLORS.shipDark;
  ctx.beginPath();
  ctx.moveTo(-0.7, 3.4);
  ctx.lineTo(0.7, 3.4);
  ctx.lineTo(strong ? 1.5 : 1.15, 5.1);
  ctx.lineTo(strong ? -1.5 : -1.15, 5.1);
  ctx.closePath();
  ctx.fill();

  // Fins.
  ctx.fillStyle = COLORS.shipAccent;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * half * 0.86, 0.6);
    ctx.lineTo(side * (half + 1.7), 4.3);
    ctx.lineTo(side * (half + 1.5), 4.9);
    ctx.lineTo(side * half * 0.7, 3.7);
    ctx.closePath();
    ctx.fill();
  }

  // Side tanks of the larger models.
  if (big) {
    for (const side of [-1, 1]) {
      ctx.fillStyle = COLORS.shipShade;
      ctx.beginPath();
      ctx.ellipse(side * (half + 0.3), 0.9, 1, 2.9, 0, 0, TAU);
      ctx.fill();
    }
  }

  // Hull.
  const body = new Path2D(`M0 -6.6 C ${half * 0.75} -5 ${half} -2.6 ${half} -0.4 L ${half * 0.8} 3.6 L ${-half * 0.8} 3.6 L ${-half} -0.4 C ${-half} -2.6 ${-half * 0.75} -5 0 -6.6 Z`);
  ctx.fillStyle = COLORS.ship;
  ctx.fill(body);
  ctx.save();
  ctx.clip(body);
  ctx.fillStyle = COLORS.shipShade;
  ctx.fillRect(half * 0.25, -7, half, 11);
  ctx.fillStyle = COLORS.shipAccent;
  ctx.fillRect(-half, -6.8, half * 2, 2.5);
  if (long) ctx.fillRect(-half, 1.5, half * 2, 0.7);
  if (has('hull')) {
    ctx.fillStyle = alpha(COLORS.shipDark, 0.35);
    for (const y of [-0.9, 0.3, 2.9]) ctx.fillRect(-half, y, half * 2, 0.3);
  }
  if (has('heatshield')) {
    ctx.fillStyle = '#3b3f48';
    ctx.fillRect(-half, -6.8, half * 2, 1.7);
  }
  if (has('leadcoat')) {
    ctx.fillStyle = alpha('#7f8a92', 0.75);
    ctx.fillRect(-half, 2.4, half * 2, 1.4);
  }
  ctx.restore();

  // Window.
  ctx.beginPath();
  ctx.arc(0, -2.2, 0.95, 0, TAU);
  ctx.fillStyle = COLORS.shipDark;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -2.2, 0.66, 0, TAU);
  ctx.fillStyle = '#8fd8e6';
  ctx.fill();

  if (has('gyros')) {
    // Larger thruster blocks at the nose and the tail.
    ctx.fillStyle = COLORS.shipDark;
    for (const side of [-1, 1]) {
      ctx.fillRect(side * half * 0.62 - 0.4, -4.75, 0.8, 0.9);
      ctx.fillRect(side * half * 0.95 - 0.4, 2.45, 0.8, 0.9);
    }
  }
  if (has('computer')) {
    ctx.fillStyle = COLORS.primary;
    for (const x of [-0.8, -0.2, 0.4]) ctx.fillRect(x, -0.6, 0.4, 0.4);
  }
  if (has('mender')) {
    ctx.fillStyle = COLORS.safe;
    ctx.fillRect(-0.75, 0.55, 1.5, 0.45);
    ctx.fillRect(-0.225, 0.02, 0.45, 1.5);
  }
  if (has('melter')) {
    ctx.fillStyle = '#7fb8c9';
    ctx.beginPath();
    ctx.moveTo(half * 0.5, 3.4);
    ctx.lineTo(half * 0.5 + 0.9, 3.4);
    ctx.lineTo(half * 0.5 + 0.45, 5.2);
    ctx.closePath();
    ctx.fill();
  }
  if (has('deflector')) {
    ctx.strokeStyle = '#9fb8ff';
    ctx.lineWidth = 0.35;
    ctx.beginPath();
    ctx.ellipse(0, -5.2, 2, 0.6, 0, 0, TAU);
    ctx.stroke();
  }
  if (has('scoop')) {
    ctx.strokeStyle = COLORS.shipDark;
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    ctx.arc(0, -4.2, 2.3, -Math.PI * 0.86, -Math.PI * 0.14);
    ctx.stroke();
  }
  if (has('autopilot')) {
    ctx.strokeStyle = COLORS.shipDark;
    ctx.lineWidth = 0.28;
    ctx.beginPath();
    ctx.moveTo(half * 0.6, -3.6);
    ctx.lineTo(half * 0.6 + 1.1, -5.4);
    ctx.stroke();
    ctx.fillStyle = COLORS.shipAccent;
    ctx.beginPath();
    ctx.arc(half * 0.6 + 1.1, -5.4, 0.34, 0, TAU);
    ctx.fill();
  }

  if (pose.heat > 0.02) {
    ctx.strokeStyle = alpha(COLORS.heat, pose.heat);
    ctx.lineWidth = 0.8;
    ctx.stroke(body);
  }
  ctx.restore();
}

function drawMainFlame(ctx: CanvasRenderingContext2D, ship: Ship, time: number, loadout: Loadout): void {
  if (ship.power <= 0) return;
  const strength = Math.pow(ship.stats.thrust / 528, 0.45);
  const flicker = 1 + 0.09 * Math.sin(time * 91) + 0.06 * Math.sin(time * 57 + 1);
  const length = (1.4 + ship.power * 9.5) * strength * flicker;
  const width = (0.75 + ship.power * 0.55) * (loadout.engine === 'engine-sparrow' ? 1 : 1.25);
  const thrifty = loadout.engine === 'engine-albatross' || loadout.engine === 'engine-shearwater';
  const layers: ReadonlyArray<readonly [number, number, string]> = thrifty
    ? [[1, 1.25, 'rgba(92, 160, 255, 0.4)'], [0.68, 0.9, 'rgba(140, 205, 255, 0.8)'], [0.36, 0.55, '#f2fbff']]
    : [[1, 1.25, 'rgba(255, 112, 56, 0.45)'], [0.68, 0.9, 'rgba(255, 184, 82, 0.85)'], [0.36, 0.55, '#fff6d8']];
  for (const [l, w, color] of layers) {
    ctx.beginPath();
    ctx.moveTo(-width * w, 5);
    ctx.quadraticCurveTo(-width * w * 0.9, 5 + length * l * 0.5, 0, 5 + length * l);
    ctx.quadraticCurveTo(width * w * 0.9, 5 + length * l * 0.5, width * w, 5);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/**
 * Reaction control jets. A turn to the right pushes the nose from the left and
 * the tail from the right, so two jets fire on opposite sides.
 */
function drawThrusters(ctx: CanvasRenderingContext2D, ship: Ship, time: number, half: number): void {
  const power = Math.abs(ship.torque);
  if (power < 0.03) return;
  const side = ship.torque > 0 ? -1 : 1;
  const length = (0.8 + 2.9 * clamp(power, 0, 1)) * (0.88 + 0.12 * Math.sin(time * 130))
    * Math.pow(ship.stats.turnRate / 5, 0.4);
  const jet = (x: number, y: number, dir: number) => {
    ctx.beginPath();
    ctx.moveTo(x, y - 0.22);
    ctx.lineTo(x + dir * length, y - 0.85);
    ctx.lineTo(x + dir * length, y + 0.85);
    ctx.lineTo(x, y + 0.22);
    ctx.closePath();
    ctx.fillStyle = `rgba(214, 240, 255, ${0.35 + 0.5 * power})`;
    ctx.fill();
  };
  jet(side * half * 0.62, -4.3, side);
  jet(-side * half * 0.95, 2.9, -side);
}

function drawLegs(ctx: CanvasRenderingContext2D, extension: number, half: number, strong: boolean): void {
  const reach = 0.35 + 0.65 * extension;
  ctx.strokeStyle = strong ? COLORS.needle : COLORS.shipShade;
  ctx.lineWidth = strong ? 0.62 : 0.42;
  ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    const footX = side * (half + 1.6 * reach);
    const footY = 4.2 + 1.7 * reach;
    ctx.beginPath();
    ctx.moveTo(side * half * 0.6, 3);
    ctx.lineTo(footX, footY);
    if (extension > 0.3) {
      ctx.moveTo(footX - 0.7, footY);
      ctx.lineTo(footX + 0.7, footY);
    }
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
}

/** TOBY: a small round drone with a lamp and a very polite antenna. */
export function drawTanker(
  ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, time: number,
  /** Direction and power of its thruster. */
  thrust: { angle: number; power: number },
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  if (thrust.power > 0) {
    const length = 3 + 7 * thrust.power * (0.9 + 0.1 * Math.sin(time * 80));
    ctx.save();
    ctx.rotate(thrust.angle);
    ctx.beginPath();
    ctx.moveTo(-3.6, -1);
    ctx.lineTo(-3.6 - length, 0);
    ctx.lineTo(-3.6, 1);
    ctx.closePath();
    ctx.fillStyle = 'rgba(150, 215, 255, 0.85)';
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = '#e9c15c';
  ctx.beginPath();
  ctx.ellipse(0, 0, 4.2, 3.3, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = COLORS.shipDark;
  ctx.fillRect(-4.1, -0.5, 8.2, 1);
  ctx.beginPath();
  ctx.arc(0, -1.3, 0.9, 0, TAU);
  ctx.fillStyle = Math.sin(time * 6) > 0 ? '#aef2ff' : '#4f8f9b';
  ctx.fill();
  ctx.strokeStyle = COLORS.shipDark;
  ctx.lineWidth = 0.4;
  ctx.beginPath();
  ctx.moveTo(0, -3.2);
  ctx.lineTo(1, -5.4);
  ctx.stroke();
  ctx.restore();
}
