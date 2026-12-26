/** Heat, radiation, pulsar beams, and stellar flares. */
import { TAU, clamp, wrapAngle, type Motion } from '../core/math.ts';
import type { Body, Flare, PulsarBeam, StarSystem } from '../universe/types.ts';
import type { Ephemeris } from './ephemeris.ts';
import { airDensity } from './flow.ts';
import type { ShipStats } from './ship.ts';
import { AERO_HEAT_LIMIT } from './tuning.ts';

export const FLARE_SPEED = 1500;
/** Seconds of warning before the star erupts. */
export const FLARE_WARNING = 14;

export type Hazard = 'heat' | 'radiation' | 'friction' | 'beam' | 'flare' | 'ground';

/** Hull damage per second from each source, after shields. */
export interface Exposure {
  heat: number;
  radiation: number;
  friction: number;
  beam: number;
  ground: number;
}

/** Shields also move the line at which heat begins to hurt. */
export const heatRadius = (star: Body, shield: number): number =>
  star.heat ? star.radius + (star.heat.radius - star.radius) * (1 - 0.62 * shield) : 0;

export function starHeat(star: Body, distance: number, shield: number): number {
  if (!star.heat) return 0;
  const edge = heatRadius(star, shield);
  return distance >= edge ? 0 : star.heat.strength * ((edge / Math.max(distance, 1)) ** 2 - 1) * 1.6 + 1;
}

export const beamAngle = (beam: PulsarBeam, t: number): number => (t / beam.period) * TAU;

export interface FlareState {
  /** Seconds until the next eruption. */
  next: number;
  /** Radius of the wave that is on its way, or -1. */
  wave: number;
}

export function flareState(flare: Flare, t: number, edge: number): FlareState {
  const since = (t - flare.offset) % flare.period;
  const wave = t >= flare.offset ? since * FLARE_SPEED : -1;
  return { next: t < flare.offset ? flare.offset - t : flare.period - since, wave: wave >= 0 && wave < edge * 1.4 ? wave : -1 };
}

/** True when a body stands between the ship and the centre of the system. */
export function inShadow(system: StarSystem, eph: Ephemeris, x: number, y: number): Body | null {
  const dx = x - system.x;
  const dy = y - system.y;
  const d = Math.hypot(dx, dy);
  if (d < 1) return null;
  for (const body of system.bodies) {
    if (body.kind === 'star') continue;
    const bx = eph.x[body.index]! - system.x;
    const by = eph.y[body.index]! - system.y;
    const along = (bx * dx + by * dy) / d;
    if (along <= 0 || along >= d) continue;
    if (Math.abs(bx * dy - by * dx) / d < body.radius) return body;
  }
  return null;
}

export function exposureAt(system: StarSystem, eph: Ephemeris, s: Motion, t: number, stats: ShipStats, out: Exposure): Exposure {
  out.heat = out.radiation = out.friction = out.beam = out.ground = 0;
  for (const star of system.stars) {
    out.heat += starHeat(star, Math.hypot(s.x - eph.x[star.index]!, s.y - eph.y[star.index]!), stats.heatShield);
  }
  for (const planet of system.planets) {
    const k = planet.index;
    const dx = s.x - eph.x[k]!;
    const dy = s.y - eph.y[k]!;
    const d = Math.hypot(dx, dy);
    const belt = planet.radiation;
    if (belt && d > belt.inner && d < belt.outer) {
      const mid = 1 - Math.abs(d - (belt.inner + belt.outer) / 2) / ((belt.outer - belt.inner) / 2);
      out.radiation += belt.strength * clamp(mid * 2, 0.25, 1) * (1 - stats.radShield);
    }
    const density = airDensity(planet, d - planet.radius);
    if (density > 0) {
      const v = Math.hypot(s.vx - eph.vx[k]! + planet.spin * dy, s.vy - eph.vy[k]! - planet.spin * dx);
      const limit = AERO_HEAT_LIMIT * (1 + stats.heatShield * 2.2);
      out.friction += Math.max(0, (density * v * v) / limit - 1) * 9;
    }
  }
  if (system.beam && beamHits(system.beam, system, s, t) && !inShadow(system, eph, s.x, s.y)) {
    out.beam = beamStrength(system.beam, system, Math.hypot(s.x - system.x, s.y - system.y)) * (1 - stats.radShield);
  }
  return out;
}

/** The beam spreads out, so it burns less far from the pulsar. */
const beamStrength = (beam: PulsarBeam, system: StarSystem, distance: number): number =>
  beam.damage * (1 - 0.75 * clamp(distance / system.edge, 0, 1));

export function beamHits(beam: PulsarBeam, system: StarSystem, s: { x: number; y: number }, t: number): boolean {
  if (Math.hypot(s.x - system.x, s.y - system.y) > system.edge) return false;
  const off = wrapAngle(Math.atan2(s.y - system.y, s.x - system.x) - beamAngle(beam, t));
  return Math.abs(off) < beam.halfWidth || Math.abs(Math.abs(off) - Math.PI) < beam.halfWidth;
}
