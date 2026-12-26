/** Helpers shared by the simulation tests. */
import { motion } from '../src/core/math.ts';
import { bodyMotion } from '../src/sim/ephemeris.ts';
import { Flight } from '../src/sim/flight.ts';
import { BASE_STATS, createShip, type Command } from '../src/sim/ship.ts';
import type { Body, StarSystem } from '../src/universe/types.ts';
import { Universe } from '../src/universe/universe.ts';

export const IDLE: Command = { turn: 0, aim: null, throttle: 0 };

/** One system of most kinds, near and far from home. */
export function sampleSystems(seed: number): StarSystem[] {
  const u = new Universe(seed);
  return [[0, 0], [1, 0], [0, -1], [2, 1], [-3, 1], [2, -3], [6, 1]].map(([i, j]) => u.system(i!, j!));
}

/** A ship on a circular orbit. */
export function inOrbit(system: StarSystem, body: Body, radius: number, angle: number, direction: number, seed: number, t0 = 50): Flight {
  const flight = new Flight(new Universe(seed), createShip(BASE_STATS), BASE_STATS, t0);
  const m = bodyMotion(system, body, t0, motion());
  const v = Math.sqrt(body.mu / radius) * direction;
  const { ship } = flight;
  ship.x = m.x + radius * Math.cos(angle);
  ship.y = m.y + radius * Math.sin(angle);
  ship.vx = m.vx - v * Math.sin(angle);
  ship.vy = m.vy + v * Math.cos(angle);
  return flight;
}
