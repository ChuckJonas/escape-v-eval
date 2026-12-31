import { clamp, wrapAngle } from '../core/math.ts';
import { heatDamage, type Body } from '../sim/body.ts';
import { DT } from '../sim/constants.ts';
import { airDensity } from '../sim/motion.ts';
import type { ShipStats } from '../sim/ship.ts';
import type { StarSystem } from '../sim/system.ts';

export type HazardKind = 'heat' | 'friction' | 'radiation' | 'flare' | 'beam' | 'ground';

/** What hurts the ship at one moment, in hull points per second after shielding. */
export interface Exposure {
  total: number;
  worst: HazardKind | null;
  /** 0 to 1, how close the skin is to glowing. Shown before any damage starts. */
  glow: number;
}

/** Air friction starts to hurt at this load. */
const FRICTION_LIMIT = 0.8;

/** Heat damage per second from the stars of a system, before shielding. */
export function starHeat(system: StarSystem, x: number, y: number, step: number): number {
  let sum = 0;
  for (const star of system.stars) {
    sum += heatDamage(star, Math.hypot(x - system.bodyX(star, step), y - system.bodyY(star, step)));
  }
  return sum;
}

/** Load from rushing through air. Grows with the cube of the speed. */
export function frictionLoad(body: Body, distance: number, airspeed: number): number {
  if (!body.atmosphere) return 0;
  const thickness = Math.sqrt(body.atmosphere.drag / 0.003);
  return airDensity(body, distance) * thickness * Math.pow(airspeed / 105, 3);
}

/** True when a planet or a moon stands between a star and the ship. */
export function inShadow(system: StarSystem, star: Body, x: number, y: number, step: number): boolean {
  const sx = system.bodyX(star, step);
  const sy = system.bodyY(star, step);
  const dx = x - sx;
  const dy = y - sy;
  const d2 = dx * dx + dy * dy;
  for (const body of system.bodies) {
    if (body.star) continue;
    const bx = system.bodyX(body, step) - sx;
    const by = system.bodyY(body, step) - sy;
    const t = (bx * dx + by * dy) / d2;
    if (t <= 0 || t >= 1) continue;
    const ox = bx - dx * t;
    const oy = by - dy * t;
    if (ox * ox + oy * oy < body.radius * body.radius) return true;
  }
  return false;
}

/** Radius of the flare front around the star, or -1 when no flare is on its way. */
export function flareFront(system: StarSystem, step: number): number {
  const flare = system.flare;
  if (!flare) return -1;
  const age = (step * DT + flare.phase) % flare.period;
  const radius = age * flare.speed;
  return radius - flare.thickness > system.radius * 1.1 ? -1 : radius;
}

/** Seconds until the next flare front reaches a distance from the star. */
export function secondsToFlare(system: StarSystem, distance: number, step: number): number {
  const flare = system.flare;
  if (!flare) return Infinity;
  const age = (step * DT + flare.phase) % flare.period;
  const arrival = distance / flare.speed;
  return arrival >= age ? arrival - age : arrival - age + flare.period;
}

/** Direction of one of a pulsar's two beams. */
export function beamAngle(system: StarSystem, step: number): number {
  return system.beams!.phase + system.beams!.angularSpeed * step * DT;
}

export function measureExposure(
  system: StarSystem, region: Body | null, stats: ShipStats,
  x: number, y: number, vx: number, vy: number, step: number, landedOn: Body | null,
): Exposure {
  let total = 0;
  let worst: HazardKind | null = null;
  let worstAmount = 0;
  let glow = 0;
  const add = (kind: HazardKind, amount: number) => {
    if (amount <= 0) return;
    total += amount;
    if (amount > worstAmount) {
      worst = kind;
      worstAmount = amount;
    }
  };

  const heat = starHeat(system, x, y, step) * stats.heatFactor;
  add('heat', heat);
  glow = clamp(heat / 14, 0, 1);

  if (landedOn) {
    if (stats.heatFactor === 1) add('ground', landedOn.surfaceHeat);
  } else if (region?.atmosphere) {
    const d = Math.hypot(x - system.bodyX(region, step), y - system.bodyY(region, step));
    if (d < region.radius + region.atmosphere.height) {
      const v = { x: 0, y: 0 };
      system.bodyVelocity(region, step, v);
      const load = frictionLoad(region, d, Math.hypot(vx - v.x, vy - v.y));
      glow = Math.max(glow, clamp(load / FRICTION_LIMIT, 0, 1));
      add('friction', Math.min(60, (load - FRICTION_LIMIT) * 16) * stats.frictionFactor);
    }
  }

  for (const planet of system.planets) {
    const belt = planet.radiation;
    if (!belt) continue;
    const d = Math.hypot(x - system.bodyX(planet, step), y - system.bodyY(planet, step));
    if (d > belt.inner && d < belt.outer) add('radiation', belt.damagePerSecond * stats.radiationFactor);
  }

  const front = flareFront(system, step);
  if (front > 0) {
    const d = Math.hypot(x - system.x, y - system.y);
    if (d < front && d > front - system.flare!.thickness && !inShadow(system, system.stars[0]!, x, y, step)) {
      add('flare', system.flare!.damagePerSecond * stats.radiationFactor);
    }
  }

  if (system.beams) {
    const angle = Math.atan2(y - system.y, x - system.x);
    const off = wrapAngle((angle - beamAngle(system, step)) * 2) / 2;
    if (Math.abs(off) < system.beams.halfWidth && !inShadow(system, system.stars[0]!, x, y, step)) {
      // The beams spread out, so they are weaker near the edge of the system.
      const strength = 1 - 0.7 * Math.min(1, Math.hypot(x - system.x, y - system.y) / system.radius);
      add('beam', system.beams.damagePerSecond * strength * stats.radiationFactor);
    }
  }
  return { total, worst, glow };
}

/** Damage from hitting a loose rock. */
export function rockDamage(stats: ShipStats, speed: number, radius: number): number {
  return Math.max(0, speed - 14) * 0.75 * (radius / 16) * stats.rockFactor;
}
