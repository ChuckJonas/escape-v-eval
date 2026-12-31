import { segmentClosestToOrigin } from '../core/math.ts';
import type { Body } from './body.ts';
import { DT, SHIP_FOOT } from './constants.ts';
import { GravityField, type SystemLocator } from './gravity.ts';
import { beltCellAt, rockInCell, type Rock } from './rocks.ts';
import type { Sling, StarSystem } from './system.ts';

export interface Motion {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/** What the ship touched during a step. */
export interface Contact {
  body: Body | null;
  rock: Rock | null;
  /** Velocity of the ship relative to the surface at the moment of contact. */
  relVx: number;
  relVy: number;
  /** Direction from the centre of the body to the ship, in world angle. */
  angle: number;
}

export interface World extends SystemLocator {
  /** Rocks that were shattered during this run. */
  readonly shatteredRocks: ReadonlySet<string>;
}

export const SLING_LENGTH = 900;
export const SLING_HALF_WIDTH = 150;
export const SLING_EXIT_SPEED = 650;
const SLING_CATCH_SPEED = 130;
const SLING_FORCE = 260;
/** The lane between two slings holds ships that are fast enough. */
const LANE_HALF_WIDTH = 260;
const LANE_MIN_SPEED = 400;

/**
 * Advances a ship by one fixed step under gravity, air drag, slings, and an
 * optional thrust (leapfrog integration). The flight and every prediction run
 * through this one function, so they agree to the last bit.
 */
export class Stepper {
  readonly field: GravityField;
  contact: Contact | null = null;

  private readonly world: World;
  private lastX = NaN;
  private lastY = NaN;
  private lastStep = -1;

  constructor(world: World) {
    this.world = world;
    this.field = new GravityField(world);
  }

  /**
   * Moves `m` from `step` to `step + 1`. Returns true and fills `contact` when
   * the ship touched something on the way.
   */
  step(m: Motion, step: number, thrustX = 0, thrustY = 0): boolean {
    const field = this.field;
    if (this.lastStep !== step || this.lastX !== m.x || this.lastY !== m.y) {
      field.evaluate(m.x, m.y, step);
    }
    const x0 = m.x;
    const y0 = m.y;
    m.vx += (field.ax + thrustX) * 0.5 * DT;
    m.vy += (field.ay + thrustY) * 0.5 * DT;
    m.x += m.vx * DT;
    m.y += m.vy * DT;
    field.evaluate(m.x, m.y, step + 1);
    this.lastX = m.x;
    this.lastY = m.y;
    this.lastStep = step + 1;
    m.vx += (field.ax + thrustX) * 0.5 * DT;
    m.vy += (field.ay + thrustY) * 0.5 * DT;

    for (const near of this.world.systemsNear(m.x, m.y)) {
      for (const sling of near.slings) applySling(m, sling);
    }

    this.contact = null;
    const system = field.system;
    if (!system) return false;
    if (field.moon) {
      this.applyAir(m, field.moon, system, step);
      if (this.touchesBody(x0, y0, m, field.moon, system, step)) return true;
    }
    if (field.planet) {
      this.applyAir(m, field.planet, system, step);
      if (this.touchesBody(x0, y0, m, field.planet, system, step)) return true;
    } else {
      for (const star of system.stars) {
        if (this.touchesBody(x0, y0, m, star, system, step)) return true;
      }
    }
    return system.belts.length > 0 && this.touchesRock(x0, y0, m, system, step);
  }

  private applyAir(m: Motion, body: Body, system: StarSystem, step: number): void {
    const air = body.atmosphere;
    if (!air) return;
    const eph = system.ephemeris;
    const at = body.index * 2;
    eph.seek(step + 1);
    const bx = eph.data[eph.base + at]!;
    const by = eph.data[eph.base + at + 1]!;
    const dx = m.x - bx;
    const dy = m.y - by;
    const top = body.radius + air.height;
    const d2 = dx * dx + dy * dy;
    if (d2 >= top * top) return;
    const density = airDensity(body, Math.sqrt(d2));
    eph.seek(step);
    // The air turns with the surface.
    const airVx = (bx - eph.data[eph.base + at]!) / DT - body.spin * dy;
    const airVy = (by - eph.data[eph.base + at + 1]!) / DT + body.spin * dx;
    const rx = m.vx - airVx;
    const ry = m.vy - airVy;
    const f = air.drag * density * Math.hypot(rx, ry) * DT;
    const loss = f / (1 + f);
    m.vx -= rx * loss;
    m.vy -= ry * loss;
  }

  private touchesBody(
    x0: number, y0: number, m: Motion, body: Body, system: StarSystem, step: number,
  ): boolean {
    const eph = system.ephemeris;
    const at = body.index * 2;
    const reach = body.radius + SHIP_FOOT;
    eph.seek(step + 1);
    const bx1 = eph.data[eph.base + at]!;
    const by1 = eph.data[eph.base + at + 1]!;
    const dx1 = m.x - bx1;
    const dy1 = m.y - by1;
    const slack = reach + 40;
    if (dx1 * dx1 + dy1 * dy1 > slack * slack) return false;
    eph.seek(step);
    const bx0 = eph.data[eph.base + at]!;
    const by0 = eph.data[eph.base + at + 1]!;
    const dx0 = x0 - bx0;
    const dy0 = y0 - by0;
    const before = Math.hypot(dx0, dy0);
    const swept = segmentClosestToOrigin(dx0, dy0, dx1, dy1);
    // Only motion toward the surface is a contact, so a ship can always leave.
    if (swept.distance >= reach || swept.distance >= before - 1e-9) return false;

    const hitX = dx0 + (dx1 - dx0) * swept.t;
    const hitY = dy0 + (dy1 - dy0) * swept.t;
    const angle = Math.atan2(hitY, hitX);
    const bodyVx = (bx1 - bx0) / DT - body.spin * Math.sin(angle) * reach;
    const bodyVy = (by1 - by0) / DT + body.spin * Math.cos(angle) * reach;
    this.contact = {
      body, rock: null, angle,
      relVx: m.vx - bodyVx,
      relVy: m.vy - bodyVy,
    };
    return true;
  }

  private touchesRock(x0: number, y0: number, m: Motion, system: StarSystem, step: number): boolean {
    for (const belt of system.belts) {
      const cell = beltCellAt(system, belt, m.x, m.y, step + 1);
      if (!cell) continue;
      const rock = rockInCell(system, belt, cell[0], cell[1], step + 1);
      if (!rock || this.world.shatteredRocks.has(rock.id)) continue;
      const dx1 = m.x - rock.x;
      const dy1 = m.y - rock.y;
      const dx0 = x0 - (rock.x - rock.vx * DT);
      const dy0 = y0 - (rock.y - rock.vy * DT);
      const before = Math.hypot(dx0, dy0);
      const swept = segmentClosestToOrigin(dx0, dy0, dx1, dy1);
      if (swept.distance >= rock.radius + SHIP_FOOT || swept.distance >= before - 1e-9) continue;
      this.contact = {
        body: null, rock,
        angle: Math.atan2(dy0, dx0),
        relVx: m.vx - rock.vx,
        relVy: m.vy - rock.vy,
      };
      return true;
    }
    return false;
  }
}

/** Air density relative to the surface: 1 on the ground, 0 at the top. */
export function airDensity(body: Body, distance: number): number {
  const air = body.atmosphere;
  if (!air) return 0;
  const t = 1 - (distance - body.radius) / air.height;
  if (t <= 0) return 0;
  return t >= 1 ? 1 : t * t;
}

/** Position of a point in the frame of a sling: along the lane, and across it. */
export function slingCoordinates(sling: Sling, x: number, y: number): { along: number; across: number } {
  const dx = x - sling.x;
  const dy = y - sling.y;
  return { along: dx * sling.ux + dy * sling.uy, across: -dx * sling.uy + dy * sling.ux };
}

export function insideSling(sling: Sling, x: number, y: number): boolean {
  const { along, across } = slingCoordinates(sling, x, y);
  return Math.abs(along) < SLING_LENGTH / 2 && Math.abs(across) < SLING_HALF_WIDTH;
}

function applySling(m: Motion, sling: Sling): void {
  const { along, across } = slingCoordinates(sling, m.x, m.y);
  if (Math.abs(across) >= LANE_HALF_WIDTH || along <= -SLING_LENGTH / 2 || along >= sling.laneLength) return;
  const { ux, uy } = sling;
  let vAlong = m.vx * ux + m.vy * uy;
  let vAcross = -m.vx * uy + m.vy * ux;
  if (along < SLING_LENGTH / 2) {
    if (Math.abs(across) >= SLING_HALF_WIDTH) return;
    if (vAlong > 0) vAlong = Math.max(vAlong, Math.min(SLING_EXIT_SPEED, vAlong + SLING_FORCE * DT));
    else if (vAlong < -SLING_CATCH_SPEED) vAlong = Math.min(-SLING_CATCH_SPEED, vAlong + SLING_FORCE * DT);
    // The field also squeezes ships toward the axis.
    vAcross += (-across * 3 - vAcross * 4) * DT;
  } else {
    // Beyond the rings, a weak field keeps fast ships on the lane, whatever the stars pull at.
    if (Math.abs(vAlong) < LANE_MIN_SPEED) return;
    vAcross += (-across * 0.6 - vAcross * 1.6) * DT;
  }
  m.vx = vAlong * ux - vAcross * uy;
  m.vy = vAlong * uy + vAcross * ux;
}
