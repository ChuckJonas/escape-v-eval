/**
 * Targets: the place the player is heading for.
 *
 * A target is a body (planet, moon, star - a station is targeted through the
 * body it stands on), a site on a body's surface, or a jump gate towards
 * another star system.  `resolveTarget` turns it into a position and velocity
 * for the camera, the marker and the guidance.
 */

import { angleDiff } from '../core/math';
import { SHIP_CONTACT } from '../sim/constants';
import type { TargetSpec } from '../sim/predictor';
import type { Ephemeris, StarSystem } from '../sim/system';
import { GATE_HALF_ANGLE } from './balance';

export type Target =
  | { kind: 'body'; body: number }
  | { kind: 'site'; body: number; angle: number; label: string }
  | { kind: 'gate'; route: number };

export interface TargetState {
  /** Position and velocity now, barycentric. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Radius of the thing itself: body radius, 0 for sites and gates. */
  radius: number;
  /** Distance from the ship: to the surface for bodies, to the point otherwise. */
  dist: number;
  /** Speed at which the ship approaches it (positive = getting closer). */
  closing: number;
}

/**
 * The gate a ship takes that crosses the fold limit at `bearing`: the one
 * whose arc it crosses.  Outside every arc the fold still finds a gate, at a
 * price: the gate the pilot has targeted (`wanted`, a route index or -1), or
 * else the nearest.  `off` is the angle by which the ship misses the arc of
 * that gate; the hull pays for it.
 */
export function gateAt(system: StarSystem, bearing: number, wanted: number): { route: number; off: number } {
  let nearest = 0;
  let least = Infinity;
  system.routes.forEach((r, k) => {
    const off = Math.abs(angleDiff(r.bearing, bearing));
    if (off < least) {
      least = off;
      nearest = k;
    }
  });
  const route = least <= GATE_HALF_ANGLE || !system.routes[wanted] ? nearest : wanted;
  const off = Math.abs(angleDiff(system.routes[route]!.bearing, bearing));
  return { route, off: Math.max(0, off - GATE_HALF_ANGLE) };
}

export function sameTarget(a: Target | null, b: Target | null): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'body' && b.kind === 'body') return a.body === b.body;
  if (a.kind === 'site' && b.kind === 'site') return a.body === b.body && Math.abs(a.angle - b.angle) < 1e-6;
  if (a.kind === 'gate' && b.kind === 'gate') return a.route === b.route;
  return false;
}

/** Where the target is right now, and how the ship moves relative to it. */
export function resolveTarget(
  target: Target,
  system: StarSystem,
  eph: Ephemeris,
  ship: { x: number; y: number; vx: number; vy: number },
  out: TargetState,
): TargetState {
  if (target.kind === 'gate') {
    const route = system.routes[target.route]!;
    out.x = system.foldRadius * Math.cos(route.bearing);
    out.y = system.foldRadius * Math.sin(route.bearing);
    out.vx = 0;
    out.vy = 0;
    out.radius = 0;
  } else {
    const b = target.body;
    const body = system.bodies[b]!;
    out.x = eph.px[b]!;
    out.y = eph.py[b]!;
    out.vx = eph.vx[b]!;
    out.vy = eph.vy[b]!;
    out.radius = body.radius;
    if (target.kind === 'site') {
      out.x += body.radius * Math.cos(target.angle);
      out.y += body.radius * Math.sin(target.angle);
      out.radius = 0;
    }
  }
  const dx = out.x - ship.x;
  const dy = out.y - ship.y;
  const d = Math.hypot(dx, dy);
  const contact = target.kind === 'gate' ? 0 : SHIP_CONTACT;
  out.dist = Math.max(0, d - out.radius - contact);
  out.closing = d > 1e-6 ? ((ship.vx - out.vx) * dx + (ship.vy - out.vy) * dy) / d : 0;
  return out;
}

/** The predictor's view of a target (gates have none: the fold exit is used instead). */
export function targetSpec(target: Target): TargetSpec | null {
  if (target.kind === 'body') return { body: target.body, angle: null };
  if (target.kind === 'site') return { body: target.body, angle: target.angle };
  return null;
}

/** The body a target belongs to, or -1 for a gate. */
export function targetBody(target: Target): number {
  return target.kind === 'gate' ? -1 : target.body;
}
