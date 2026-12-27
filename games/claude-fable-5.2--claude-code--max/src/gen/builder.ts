/**
 * Helper for assembling a star system body by body.
 *
 * It fills in everything that follows from the physics: mean motion from the
 * parent's mass (so rails agree with the gravity the ship feels), spheres of
 * influence from the Hill radius, and the index lists the simulation uses.
 */

import { TAU } from '../core/math';
import {
  SOI_IN_FACTOR,
  SOI_OUT_FACTOR,
  hillRadius,
  meanMotion,
  type Atmosphere,
  type Body,
  type BodyClass,
  type BodyLook,
  type DebrisZone,
  type FlareSchedule,
  type RadiationBelt,
  type Route,
  type StarSystem,
  type Station,
} from '../sim/system';
import { HOLE_PW_FRACTION } from '../sim/field';

export interface StarSpec {
  name: string;
  cls: BodyClass;
  gm: number;
  radius: number;
  heatRadius: number;
  look?: Partial<BodyLook>;
}

export interface WorldSpec {
  name: string;
  cls: BodyClass;
  radius: number;
  /** Surface gravity in m/s²; the mass follows from it. */
  gravity: number;
  /** Semi-major axis of the orbit around the parent. */
  a: number;
  e?: number;
  argPeri?: number;
  /** Position along the orbit at t = 0, as a fraction of a revolution. */
  phase?: number;
  /** -1 for a clockwise orbit. */
  dir?: number;
  atmosphere?: Atmosphere;
  ring?: DebrisZone;
  radBelt?: RadiationBelt;
  station?: Station;
  landable?: boolean;
  look?: Partial<BodyLook>;
  seed?: number;
}

const DEFAULT_LOOKS: Record<BodyClass, BodyLook> = {
  yellow: { fill: '#ffd98a', shade: '#f2b44e', detail: '#fff3c8', glow: '#ffcf70', marks: 0 },
  red: { fill: '#ff8a5c', shade: '#d9532f', detail: '#ffc19e', glow: '#ff6a3c', marks: 0 },
  blue: { fill: '#bcd8ff', shade: '#7fb0ff', detail: '#ffffff', glow: '#8fbaff', marks: 0 },
  white: { fill: '#f4f7ff', shade: '#c9d6f2', detail: '#ffffff', glow: '#dfe8ff', marks: 0 },
  neutron: { fill: '#d6c8ff', shade: '#9f86f0', detail: '#ffffff', glow: '#b49cff', marks: 0 },
  hole: { fill: '#000000', shade: '#000000', detail: '#ffb060', glow: '#ff9040', marks: 0 },
  rock: { fill: '#8d939c', shade: '#4d535d', detail: '#6b717b', glow: '#aab2bd', marks: 7 },
  desert: { fill: '#c9a26b', shade: '#7a5a37', detail: '#a9824f', glow: '#e0bd8a', marks: 5 },
  ocean: { fill: '#4f8fc0', shade: '#274c6e', detail: '#7fc7a0', glow: '#8cc8f0', marks: 5 },
  ice: { fill: '#bfe0ea', shade: '#6f97a6', detail: '#e8f7fb', glow: '#d2f0f8', marks: 6 },
  lava: { fill: '#6b3b33', shade: '#2e1714', detail: '#ff7a3c', glow: '#ff8a50', marks: 6 },
  gas: { fill: '#c8a57c', shade: '#6f573d', detail: '#e6cfa8', glow: '#e3c79d', marks: 6 },
  comet: { fill: '#aebfc7', shade: '#5c6b73', detail: '#e6f4fa', glow: '#c9f0ff', marks: 3 },
};

export class SystemBuilder {
  readonly bodies: Body[] = [];
  readonly belts: DebrisZone[] = [];
  readonly routes: Route[] = [];
  readonly traits: string[] = [];
  flare: FlareSchedule | null = null;
  /** Override for the fold limit; by default it is derived from the outermost orbit. */
  foldRadius = 0;

  constructor(
    readonly id: string,
    readonly name: string,
    readonly seed: number,
    readonly depth: number,
  ) {}

  private push(body: Omit<Body, 'index' | 'children' | 'soiIn' | 'soiOut'>): Body {
    const full: Body = { ...body, index: this.bodies.length, children: [], soiIn: 0, soiOut: 0 };
    this.bodies.push(full);
    if (full.parent >= 0) this.bodies[full.parent]!.children.push(full.index);
    return full;
  }

  private starBody(spec: StarSpec): Omit<Body, 'index' | 'children' | 'soiIn' | 'soiOut'> {
    return {
      name: spec.name,
      kind: 'star',
      cls: spec.cls,
      parent: -1,
      gm: spec.gm,
      radius: spec.radius,
      orbit: null,
      landable: false,
      atmosphere: null,
      ring: null,
      radBelt: null,
      heatRadius: spec.heatRadius,
      station: null,
      look: { ...DEFAULT_LOOKS[spec.cls], ...spec.look },
      seed: this.seed ^ (this.bodies.length * 7919),
    };
  }

  /** A single star at the barycentre. */
  star(spec: StarSpec): Body {
    return this.push(this.starBody(spec));
  }

  /** Two stars orbiting their common barycentre. */
  binary(a: StarSpec, b: StarSpec, separation: number, e = 0, phase = 0): [Body, Body] {
    const total = a.gm + b.gm;
    const n = meanMotion(total, separation);
    const m0 = phase * TAU;
    const bodyA = this.push({
      ...this.starBody(a),
      orbit: { a: (separation * b.gm) / total, e, argPeri: Math.PI, m0, n },
    });
    const bodyB = this.push({
      ...this.starBody(b),
      orbit: { a: (separation * a.gm) / total, e, argPeri: 0, m0, n },
    });
    return [bodyA, bodyB];
  }

  /** Total mass a body orbiting the barycentre (or `parent`) revolves around. */
  private centralGm(parent: number): number {
    if (parent >= 0) return this.bodies[parent]!.gm;
    let total = 0;
    for (const b of this.bodies) if (b.kind === 'star') total += b.gm;
    return total;
  }

  private world(kind: 'planet' | 'moon' | 'minor', parent: number, spec: WorldSpec): Body {
    const gmCentre = this.centralGm(parent);
    const e = spec.e ?? 0;
    let n = meanMotion(gmCentre, spec.a);
    // Around a black hole the pull is stronger than Newton's; keep circular
    // rails consistent with the pseudo-Newtonian field the ship feels.
    const hole = this.bodies.find((b) => b.cls === 'hole');
    if (hole && e === 0 && (parent === hole.index || (parent < 0 && this.starCount() === 1))) {
      const rs = hole.radius * HOLE_PW_FRACTION;
      n = Math.sqrt(hole.gm / (spec.a * (spec.a - rs) * (spec.a - rs)));
    }
    const gm = spec.gravity * spec.radius * spec.radius;
    const body = this.push({
      name: spec.name,
      kind,
      cls: spec.cls,
      parent,
      gm,
      radius: spec.radius,
      orbit: {
        a: spec.a,
        e,
        argPeri: spec.argPeri ?? 0,
        m0: (spec.phase ?? 0) * TAU,
        n: n * (spec.dir ?? 1),
      },
      landable: spec.landable ?? (spec.cls !== 'gas'),
      atmosphere: spec.atmosphere ?? null,
      ring: spec.ring ?? null,
      radBelt: spec.radBelt ?? null,
      heatRadius: 0,
      station: spec.station ?? null,
      look: { ...DEFAULT_LOOKS[spec.cls], ...spec.look },
      seed: spec.seed ?? this.seed ^ (this.bodies.length * 7919),
    });
    const hill = hillRadius(gm, gmCentre, spec.a * (1 - e));
    body.soiIn = hill * SOI_IN_FACTOR;
    body.soiOut = hill * SOI_OUT_FACTOR;
    return body;
  }

  private starCount(): number {
    return this.bodies.reduce((count, b) => count + (b.kind === 'star' ? 1 : 0), 0);
  }

  /** A planet orbiting the barycentre, or one star when `aroundStar` is given. */
  planet(spec: WorldSpec, aroundStar = -1): Body {
    return this.world('planet', aroundStar, spec);
  }

  /** A comet: a small body on its own (usually long and narrow) orbit around the barycentre. */
  comet(spec: WorldSpec): Body {
    return this.world('minor', -1, { ...spec, cls: 'comet' });
  }

  moon(parent: Body, spec: WorldSpec): Body {
    return this.world('moon', parent.index, spec);
  }

  /** Largest distance from the barycentre that any planet-level body reaches, including its sphere. */
  extent(): number {
    let r = 0;
    for (const b of this.bodies) {
      if (b.kind === 'star') {
        r = Math.max(r, (b.orbit ? b.orbit.a * (1 + b.orbit.e) : 0) + b.radius);
      } else if (b.kind === 'planet' && b.orbit) {
        let reach = b.orbit.a * (1 + b.orbit.e) + b.soiOut;
        if (b.parent >= 0) {
          const star = this.bodies[b.parent]!;
          reach += star.orbit ? star.orbit.a * (1 + star.orbit.e) : 0;
        }
        r = Math.max(r, reach);
      }
    }
    return r;
  }

  finish(): StarSystem {
    return {
      id: this.id,
      name: this.name,
      seed: this.seed,
      depth: this.depth,
      bodies: this.bodies,
      stars: this.bodies.filter((b) => b.kind === 'star').map((b) => b.index),
      planets: this.bodies.filter((b) => b.kind === 'planet').map((b) => b.index),
      minors: this.bodies.filter((b) => b.kind === 'minor').map((b) => b.index),
      belts: this.belts,
      foldRadius: this.foldRadius || Math.round(this.extent() * 1.12),
      routes: this.routes,
      flare: this.flare,
      traits: this.traits,
    };
  }
}
