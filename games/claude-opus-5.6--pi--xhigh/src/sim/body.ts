import type { Orbit } from './orbit.ts';

export type BodyKind =
  | 'star' | 'blackhole' | 'pulsar'
  | 'planet' | 'giant' | 'moon'
  | 'station' | 'derelict' | 'comet';

/** Terrain decides the look of a world and what stands on its surface. */
export type Terrain =
  | 'rock' | 'terra' | 'desert' | 'ice' | 'ocean' | 'lava' | 'toxic' | 'iron' | 'crystal' | 'gas' | 'metal' | 'none';

export interface Atmosphere {
  /** Height of the top of the air above the surface. */
  height: number;
  /** Drag deceleration per (m/s)² at the surface. */
  drag: number;
  color: string;
}

export interface Belt {
  inner: number;
  outer: number;
  damagePerSecond: number;
}

/** What a body offers to a ship that lands on it. */
export interface Port {
  name: string;
  /** A yard also sells upgrades. Every port buys them. */
  yard: boolean;
  fuelPrice: number;
  repairPrice: number;
}

export interface Look {
  seed: number;
  base: string;
  dark: string;
  light: string;
  ring?: { inner: number; outer: number; color: string };
}

/** A star's own properties. Null on every other body. */
export interface StarNature {
  /** Heat damages the ship inside this distance from the centre. */
  heatRadius: number;
  heatDamage: number;
}

export interface Body {
  /** Unique in the whole universe: "cell/index". */
  id: string;
  /** Position in the system's list and in its ephemeris. */
  index: number;
  name: string;
  kind: BodyKind;
  terrain: Terrain;
  systemId: string;
  parent: Body | null;
  children: Body[];
  orbit: Orbit | null;
  radius: number;
  /** Gravitational parameter: surface gravity × radius². */
  mu: number;
  /** The body's gravity rules inside this distance. Zero for a star, whose gravity is everywhere. */
  influence: number;
  atmosphere: Atmosphere | null;
  /** Rotation in radians per second. */
  spin: number;
  spinPhase: number;
  /** False for stars, gas giants, and black holes: contact is the end. */
  landable: boolean;
  /** Hull damage per second to a landed ship without a heat shield. */
  surfaceHeat: number;
  radiation: Belt | null;
  port: Port | null;
  star: StarNature | null;
  look: Look;
}

export function surfaceGravity(body: Body): number {
  return body.mu / (body.radius * body.radius);
}

export function isStellar(body: Body): boolean {
  return body.star !== null;
}

/** Mass relative to a standard world: 150 m radius, 10 m/s² at the surface. */
export function relativeMass(body: Body): number {
  return body.mu / 225000;
}

/** Direction of a point fixed to the rotating surface. */
export function surfaceAngle(body: Body, offset: number, time: number): number {
  return offset + body.spinPhase + body.spin * time;
}

/** Damage per second from a star's heat, before any shielding. */
export function heatDamage(star: Body, distance: number): number {
  const { heatRadius, heatDamage: scale } = star.star!;
  if (distance >= heatRadius) return 0;
  const depth = (heatRadius - distance) / (heatRadius - star.radius);
  return scale * (0.12 + 1.9 * Math.pow(depth, 1.5));
}
