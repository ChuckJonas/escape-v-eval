/** The whales of the stellar currents. They swim up and down their river, and they weigh nothing. */
import { TAU } from '../core/math.ts';
import { Rng, hashSeed } from '../core/rng.ts';
import type { Lane } from './types.ts';

const CRUISE = 42;

export function whaleAt(lane: Lane, t: number): { x: number; y: number; heading: number } {
  const rng = new Rng(hashSeed(Math.round(lane.from.x * 3 + lane.from.y * 7), 5));
  const span = lane.length * 0.8;
  const phase = (rng.next() * 2 * span + t * CRUISE) % (2 * span);
  const outward = phase < span;
  const along = lane.length * 0.1 + (outward ? phase : 2 * span - phase);
  const sway = t * 0.09 + rng.next() * TAU;
  const off = Math.sin(sway) * lane.radius * 0.55;
  return {
    x: lane.from.x + lane.ux * along - lane.uy * off,
    y: lane.from.y + lane.uy * along + lane.ux * off,
    heading: Math.atan2(lane.uy, lane.ux) + (outward ? 0 : Math.PI) + 0.12 * Math.cos(sway) * (outward ? 1 : -1),
  };
}
