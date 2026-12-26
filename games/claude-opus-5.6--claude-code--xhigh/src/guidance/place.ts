/** Places the ship can fly to. Every target in the game is one of these. */
import type { Motion } from '../core/math.ts';
import { bodyMotion, spinAngle } from '../sim/ephemeris.ts';
import type { Frame } from '../sim/flight.ts';
import type { Body, Lane, Orbit, StarSystem } from '../universe/types.ts';

export type PlaceKind = 'body' | 'site' | 'craft' | 'gate';

export interface Place extends Frame {
  kind: PlaceKind;
  system: StarSystem;
  /** Size of the thing itself. 0 for points in space. */
  radius: number;
  /** Set for gates: the system at the other end of the current. */
  leadsTo?: string;
  /** Set for sites: position on the ground of `body`. */
  longitude?: number;
}

/** A small craft that drifts on a fixed orbit, such as an escape pod. */
export interface Craft {
  id: string;
  name: string;
  systemId: string;
  hostIndex: number;
  orbit: Orbit;
}

export function bodyPlace(system: StarSystem, body: Body): Place {
  return {
    id: body.id, name: body.name, kind: 'body', system, body, radius: body.radius,
    motion: (t, out) => bodyMotion(system, body, t, out),
  };
}

export function sitePlace(system: StarSystem, body: Body, longitude: number, name: string): Place {
  return {
    id: `${body.id}@${longitude.toFixed(3)}`, name, kind: 'site', system, body, radius: body.radius, longitude,
    motion: (t, out) => bodyMotion(system, body, t, out),
  };
}

export function craftPlace(system: StarSystem, craft: Craft): Place {
  // The craft borrows the orbit code of a body without mass.
  const host = system.bodies[craft.hostIndex]!;
  const ghost = { orbit: craft.orbit, parent: host } as Body;
  return {
    id: craft.id, name: craft.name, kind: 'craft', system, body: null, radius: 6,
    motion: (t, out) => bodyMotion(system, ghost, t, out),
  };
}

/** How deep inside the current the aiming point lies. */
const GATE_DEPTH = 420;

export function gatePlace(system: StarSystem, lane: Lane, toName: string): Place {
  const outbound = lane.a === system.id;
  const mouth = outbound ? lane.from : lane.to;
  const side = outbound ? 1 : -1;
  const x = mouth.x + lane.ux * GATE_DEPTH * side;
  const y = mouth.y + lane.uy * GATE_DEPTH * side;
  return {
    id: `gate:${lane.id}:${system.id}`, name: `Current to ${toName}`, kind: 'gate', system, body: null, radius: 0,
    leadsTo: outbound ? lane.b : lane.a,
    motion: (_t, out) => {
      out.x = x;
      out.y = y;
      out.vx = out.vy = 0;
      return out;
    },
  };
}

/** World position of a point on the ground. */
export function groundPoint(system: StarSystem, body: Body, longitude: number, t: number, out: Motion): Motion {
  bodyMotion(system, body, t, out);
  const angle = longitude + spinAngle(body, t);
  out.x += Math.cos(angle) * body.radius;
  out.y += Math.sin(angle) * body.radius;
  return out;
}
