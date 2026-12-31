import { TAU } from '../core/math.ts';
import { DT } from './constants.ts';
import type { RockBelt, StarSystem } from './system.ts';

/** One rock, found by its place in the belt's grid. */
export interface Rock {
  id: string;
  radius: number;
  x: number;
  y: number;
  /** Velocity of the rock as the belt turns. */
  vx: number;
  vy: number;
  shape: number;
}

const CELL = 150;
const MIN_RADIUS = 8;
const MAX_RADIUS = 26;
const CELL_MARGIN = MAX_RADIUS + 10;

function cellHash(seed: number, ring: number, slot: number): number {
  let h = seed ^ Math.imul(ring + 1, 0x9e3779b1) ^ Math.imul(slot + 1, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

export function beltRings(belt: RockBelt): number {
  return Math.max(1, Math.floor((belt.outer - belt.inner) / CELL));
}

export function beltSlots(belt: RockBelt, ring: number): number {
  return Math.floor((TAU * (belt.inner + (ring + 0.5) * CELL)) / CELL);
}

/** Returns the rock in a cell at the given time, or null for an empty cell. */
export function rockInCell(
  system: StarSystem, belt: RockBelt, ring: number, slot: number, step: number,
): Rock | null {
  const h = cellHash(belt.seed, ring, slot);
  if ((h & 0x3ff) / 1024 >= belt.density) return null;
  const size = ((h >>> 10) & 0x7f) / 127;
  const room = CELL / 2 - CELL_MARGIN;
  const across = (((h >>> 17) & 0x7f) / 127) * 2 - 1;
  const along = (((h >>> 24) & 0x7f) / 127) * 2 - 1;
  const slots = beltSlots(belt, ring);
  const r = belt.inner + (ring + 0.5) * CELL + across * room;
  const angle = ((slot + 0.5) / slots) * TAU + (along * room) / r + belt.angularSpeed * step * DT;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    id: `${belt.id}:${ring}:${slot}`,
    radius: MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * size * size,
    x: system.x + r * cos,
    y: system.y + r * sin,
    vx: -belt.angularSpeed * r * sin,
    vy: belt.angularSpeed * r * cos,
    shape: h,
  };
}

/** Finds the cell that contains a point, as [ring, slot], or null outside the belt. */
export function beltCellAt(
  system: StarSystem, belt: RockBelt, x: number, y: number, step: number,
): [number, number] | null {
  const dx = x - system.x;
  const dy = y - system.y;
  const r2 = dx * dx + dy * dy;
  if (r2 < belt.inner * belt.inner || r2 > belt.outer * belt.outer) return null;
  const ring = Math.floor((Math.sqrt(r2) - belt.inner) / CELL);
  if (ring >= beltRings(belt)) return null;
  const slots = beltSlots(belt, ring);
  let turn = (Math.atan2(dy, dx) - belt.angularSpeed * step * DT) / TAU;
  turn -= Math.floor(turn);
  return [ring, Math.min(slots - 1, Math.floor(turn * slots))];
}
