/**
 * Environmental hazards: stellar heat, atmospheric heating, radiation belts
 * and debris.
 *
 * Heat and radiation are deterministic functions of where the ship is, so the
 * trajectory predictor can add them up along a path and warn the player
 * before the hull pays for it.  Debris hits are random and are rolled by the
 * simulation only.
 *
 * Shadows are real: a body between the ship and a star blocks its heat, with
 * the true umbra / penumbra cone of a star larger than the planet.
 */

import { smooth01, smoothstep } from '../core/math';
import type { Field } from './field';
import type { Ephemeris, StarSystem } from './system';

/** Hull points per second for every unit of heat flux above the hull's tolerance. */
export const HEAT_DPS = 7;
/** Aerodynamic heating: rho * v³ at which an unshielded hull starts to burn. */
export const AERO_HEAT_ONSET = 9000;
/** Hull points per second when aerodynamic heating is at twice the onset. */
export const AERO_DPS = 9;
/** Debris slower than this relative to the ship does no harm. */
export const DEBRIS_SAFE_SPEED = 14;

/** What the ship's hull can take. Upgrades change these. */
export interface Tolerance {
  /** Multiplier on the heat flux the hull tolerates (1 = bare hull). */
  heat: number;
  /** Multiplier on radiation damage (1 = bare hull, 0.3 = shielded). */
  radiation: number;
  /** Multiplier on debris damage. */
  debris: number;
}

export interface DebrisState {
  /** Expected hits per second right now. */
  rate: number;
  /** Speed of the ship relative to the local debris flow. */
  relSpeed: number;
}

export class Hazards {
  readonly tolerance: Tolerance = { heat: 1, radiation: 1, debris: 1 };

  /** Heat flux and its sources from the last `rate` call, for the HUD. */
  flux = 0;
  aero = 0;
  radiation = 0;
  /** 0 = full sunlight, 1 = in the umbra of some body. */
  shadow = 0;

  constructor(readonly system: StarSystem) {}

  /** Stellar flare multiplier on heat at time `t` (1 when quiet). */
  flareLevel(t: number): number {
    const f = this.system.flare;
    if (!f) return 1;
    const phase = (((t - f.phase) % f.period) + f.period) % f.period;
    if (phase > f.duration) return 1;
    const x = phase / f.duration;
    // Fast rise, slow decay.
    const shape = x < 0.2 ? smooth01(x / 0.2) : 1 - smooth01((x - 0.2) / 0.8);
    return 1 + (f.power - 1) * shape;
  }

  /** Seconds until the next flare starts (0 while one is active), or Infinity. */
  timeToFlare(t: number): number {
    const f = this.system.flare;
    if (!f) return Infinity;
    const phase = (((t - f.phase) % f.period) + f.period) % f.period;
    return phase <= f.duration ? 0 : f.period - phase;
  }

  /**
   * How much of star `s` is hidden at (x, y) by body `b`: 0 = none, 1 = umbra.
   * The ephemeris must already hold both bodies for the right time.
   */
  private occlusion(eph: Ephemeris, s: number, b: number, x: number, y: number): number {
    const bodies = this.system.bodies;
    const sx = eph.px[s]!;
    const sy = eph.py[s]!;
    const bx = eph.px[b]!;
    const by = eph.py[b]!;
    let ux = bx - sx;
    let uy = by - sy;
    const dsb = Math.hypot(ux, uy);
    ux /= dsb;
    uy /= dsb;
    const rx = x - bx;
    const ry = y - by;
    const along = rx * ux + ry * uy;
    if (along <= 0) return 0;
    const perp = Math.abs(rx * uy - ry * ux);
    const Rb = bodies[b]!.radius;
    const Rs = bodies[s]!.radius;
    const umbra = Rb - (along * (Rs - Rb)) / dsb;
    const penumbra = Rb + (along * (Rs + Rb)) / dsb;
    if (perp >= penumbra) return 0;
    if (umbra > 0 && perp <= umbra) return 1;
    return 1 - smoothstep(Math.max(umbra, 0), penumbra, perp);
  }

  /**
   * Stellar heat flux at a point: 1 is where a bare hull starts to burn.
   * `planet` / `moon` are the spheres the point is in (from the field).
   */
  heatFlux(eph: Ephemeris, t: number, x: number, y: number, planet: number, moon: number): number {
    const bodies = this.system.bodies;
    eph.setTime(t);
    let flux = 0;
    let shadow = 0;
    for (const s of this.system.stars) {
      const star = bodies[s]!;
      if (star.heatRadius <= 0) continue;
      eph.ensure(s);
      const dx = x - eph.px[s]!;
      const dy = y - eph.py[s]!;
      let f = (star.heatRadius * star.heatRadius) / (dx * dx + dy * dy);
      if (f < 0.02) continue;
      if (planet >= 0) {
        eph.ensure(planet);
        let occ = this.occlusion(eph, s, planet, x, y);
        if (moon >= 0) {
          eph.ensure(moon);
          occ = Math.max(occ, this.occlusion(eph, s, moon, x, y));
        }
        shadow = Math.max(shadow, occ);
        f *= 1 - occ;
      }
      flux += f;
    }
    this.shadow = shadow;
    return flux * this.flareLevel(t);
  }

  /** Radiation dose rate (hull points per second, before shielding). */
  private radiationAt(eph: Ephemeris, x: number, y: number, planet: number): number {
    const bodies = this.system.bodies;
    let dose = 0;
    const add = (b: number): void => {
      const belt = bodies[b]!.radBelt;
      if (!belt) return;
      eph.ensure(b);
      const d = Math.hypot(x - eph.px[b]!, y - eph.py[b]!);
      if (d <= belt.inner || d >= belt.outer) return;
      const u = (d - belt.inner) / (belt.outer - belt.inner);
      // Smooth bump, strongest in the middle of the belt.
      dose += belt.strength * smooth01(Math.min(u, 1 - u) * 4);
    };
    for (const s of this.system.stars) add(s);
    if (planet >= 0) add(planet);
    return dose;
  }

  /**
   * Deterministic hull damage per second at a state.  The field must just
   * have been evaluated at that state (its sphere and air density are used).
   */
  rate(field: Field, t: number, x: number, y: number, vx: number, vy: number): number {
    const eph = field.eph;
    const tol = this.tolerance;
    const flux = this.heatFlux(eph, t, x, y, field.planet, field.moon);
    this.flux = flux;
    let dps = flux > tol.heat ? HEAT_DPS * (flux / tol.heat - 1) : 0;

    this.aero = 0;
    if (field.rho > 0) {
      const b = field.atmoBody;
      eph.ensure(b);
      const rvx = vx - eph.vx[b]!;
      const rvy = vy - eph.vy[b]!;
      const v2 = rvx * rvx + rvy * rvy;
      const q = (field.rho * v2 * Math.sqrt(v2)) / AERO_HEAT_ONSET;
      this.aero = q;
      if (q > tol.heat) dps += AERO_DPS * (q / tol.heat - 1);
    }

    const dose = this.radiationAt(eph, x, y, field.planet);
    this.radiation = dose;
    dps += dose * tol.radiation;
    return dps;
  }

  /** Debris exposure at a state: expected hits per second and relative speed. */
  debris(eph: Ephemeris, t: number, x: number, y: number, vx: number, vy: number, planet: number, out: DebrisState): void {
    const bodies = this.system.bodies;
    eph.setTime(t);
    out.rate = 0;
    out.relSpeed = 0;
    const consider = (zone: { inner: number; outer: number; density: number; dir: number }, cx: number, cy: number, cvx: number, cvy: number, gm: number): void => {
      const rx = x - cx;
      const ry = y - cy;
      const d = Math.hypot(rx, ry);
      if (d <= zone.inner || d >= zone.outer) return;
      const vc = Math.sqrt(gm / d) * zone.dir;
      const fvx = cvx - (ry / d) * vc;
      const fvy = cvy + (rx / d) * vc;
      const rel = Math.hypot(vx - fvx, vy - fvy);
      const u = (d - zone.inner) / (zone.outer - zone.inner);
      const profile = smooth01(Math.min(u, 1 - u) * 5);
      const rate = rel > DEBRIS_SAFE_SPEED ? zone.density * profile * (rel / 100) : 0;
      if (rate > out.rate || out.rate === 0) {
        out.rate = Math.max(out.rate, rate);
        out.relSpeed = rel;
      }
    };
    let starGm = 0;
    for (const s of this.system.stars) starGm += bodies[s]!.gm;
    for (const belt of this.system.belts) consider(belt, 0, 0, 0, 0, starGm);
    if (planet >= 0 && bodies[planet]!.ring) {
      eph.ensure(planet);
      consider(bodies[planet]!.ring!, eph.px[planet]!, eph.py[planet]!, eph.vx[planet]!, eph.vy[planet]!, bodies[planet]!.gm);
    }
  }
}
