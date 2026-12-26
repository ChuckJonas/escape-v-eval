import type { Vec } from '../core/math.ts';

export type BodyKind = 'star' | 'planet' | 'moon' | 'comet';

export type Surface =
  | 'rock' | 'desert' | 'ice' | 'ocean' | 'jungle' | 'lava' | 'iron' | 'gas' // worlds
  | 'plasma' | 'pulsar' | 'void'; // stars, neutron stars, black holes

/** A Kepler orbit around the parent body, or around the system centre. */
export interface Orbit {
  a: number;
  e: number;
  /** Direction of the periapsis. */
  peri: number;
  /** Mean anomaly at t = 0. */
  phase: number;
  /** Mean motion in rad/s. Negative turns counter-clockwise on the screen. */
  rate: number;
}

export interface Atmosphere {
  height: number;
  density: number;
  color: string;
}

export type StationTier = 'port' | 'depot' | 'outpost';

export interface Station {
  name: string;
  keeper: string;
  tier: StationTier;
  /** Surface longitude in the body's own frame. */
  longitude: number;
  /** Decides the stock of the workshop. */
  seed: number;
}

/** A ring-shaped danger zone around a body. */
export interface RadiationBelt {
  inner: number;
  outer: number;
  /** Hull damage per second in the middle of the belt. */
  strength: number;
}

export interface Heat {
  /** Beyond this distance an unshielded hull is safe. */
  radius: number;
  strength: number;
}

export interface Palette {
  base: string;
  dark: string;
  light: string;
  accent: string;
}

export interface Body {
  /** Unique in the universe: "systemId/index". */
  id: string;
  index: number;
  name: string;
  kind: BodyKind;
  surface: Surface;
  radius: number;
  /** Gravitational parameter G*M. */
  mu: number;
  parent: Body | null;
  moons: Body[];
  orbit: Orbit | null;
  /** Radius of the zone in which this body leads the flight. */
  zone: number;
  spin: number;
  spinPhase: number;
  /** False for stars, black holes, and gas giants: contact is always fatal. */
  solid: boolean;
  /** Heights above `radius`, evenly spread over the circumference. */
  terrain: Float32Array | null;
  air: Atmosphere | null;
  heat: Heat | null;
  radiation: RadiationBelt | null;
  station: Station | null;
  /** Hull damage per second for a ship standing on hot ground. */
  groundHeat: number;
  hasRings: boolean;
  palette: Palette;
  seed: number;
}

export interface Rock {
  orbitRadius: number;
  phase: number;
  rate: number;
  size: number;
  seed: number;
}

export interface DebrisBelt {
  host: Body | null;
  hostMu: number;
  inner: number;
  outer: number;
  rocks: Rock[];
}

/** A stellar current: a river between two stars that carries ships along. */
export interface Lane {
  id: string;
  from: Vec;
  to: Vec;
  length: number;
  /** Unit vector from `from` to `to`. */
  ux: number;
  uy: number;
  radius: number;
  /** Sector ids at both ends. */
  a: string;
  b: string;
  /** A space whale lives here. */
  whale: boolean;
}

export type Archetype =
  | 'home' | 'orange' | 'yellow' | 'giant' | 'binary' | 'flare' | 'pulsar' | 'blackhole';

export interface Flare {
  period: number;
  offset: number;
  damage: number;
}

export interface PulsarBeam {
  period: number;
  halfWidth: number;
  damage: number;
}

export interface StarSystem {
  id: string;
  i: number;
  j: number;
  /** Jumps from home. Decides danger and pay. */
  ring: number;
  name: string;
  seed: number;
  /** Centre of the system in the universe. */
  x: number;
  y: number;
  archetype: Archetype;
  /** Radius of the outermost orbit. */
  radius: number;
  /** Radius at which the stellar currents begin. */
  edge: number;
  /** Total stellar gravitational parameter. */
  mu: number;
  bodies: Body[];
  stars: Body[];
  planets: Body[];
  belts: DebrisBelt[];
  lanes: Lane[];
  flare: Flare | null;
  beam: PulsarBeam | null;
}
