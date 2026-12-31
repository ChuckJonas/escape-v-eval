import type { Body } from './body.ts';
import { INFLUENCE_CORE, STAR_FADE_START } from './constants.ts';
import type { StarSystem } from './system.ts';

/** Anything that can say which star systems matter at a place. */
export interface SystemLocator {
  systemsNear(x: number, y: number): readonly StarSystem[];
}

/** 1 deep inside the influence radius, 0 at its edge. */
function hold(distance: number, influence: number): number {
  const core = influence * INFLUENCE_CORE;
  if (distance <= core) return 1;
  const t = (influence - distance) / (influence - core);
  return t * t * (3 - 2 * t);
}

/** Point-mass gravity outside a body, and a uniform ball inside it. */
function pull(mu: number, distance: number, radius: number): number {
  const d = distance > radius ? distance : radius;
  return mu / (d * d * d);
}

/**
 * The gravity field of the whole universe.
 *
 * Far from every planet a ship feels the stars. Inside a planet's influence it
 * falls together with the planet and feels only the planet's own pull, so an
 * orbit there is a clean, stable ellipse. The same rule applies to moons
 * inside a planet's influence. The hand-over is a smooth blend, so nothing
 * snaps, and energy gained in a flyby is real: the planet's motion does the work.
 */
export class GravityField {
  /** Result of the last evaluate(). */
  ax = 0;
  ay = 0;
  /** System whose gravity acts here, if any. */
  system: StarSystem | null = null;
  /** Planet and moon whose influence contains the point. */
  planet: Body | null = null;
  moon: Body | null = null;

  private readonly locator: SystemLocator;

  constructor(locator: SystemLocator) {
    this.locator = locator;
  }

  /**
   * @param massless a body whose own pull is left out. The course solver uses
   *   this to aim at a body's centre.
   */
  evaluate(x: number, y: number, step: number, massless: Body | null = null): void {
    this.ax = 0;
    this.ay = 0;
    this.system = null;
    this.planet = null;
    this.moon = null;
    for (const system of this.locator.systemsNear(x, y)) {
      const rx = x - system.x;
      const ry = y - system.y;
      const r2 = rx * rx + ry * ry;
      if (r2 >= system.gravityRange * system.gravityRange) continue;
      // The reach of two stars can overlap. The one whose planet is near has the say.
      if (!this.planet) this.system = system;
      this.addSystem(system, x, y, Math.sqrt(r2), step, massless);
    }
  }

  private addSystem(
    system: StarSystem, x: number, y: number, r: number, step: number, massless: Body | null,
  ): void {
    system.ephemeris.seek(step);
    const { data, base } = system.ephemeris;
    let ax = 0;
    let ay = 0;
    for (const star of system.stars) {
      const dx = x - data[base + star.index * 2]!;
      const dy = y - data[base + star.index * 2 + 1]!;
      const g = pull(star.mu, Math.sqrt(dx * dx + dy * dy), star.radius);
      ax -= dx * g;
      ay -= dy * g;
    }
    const fadeStart = system.gravityRange * STAR_FADE_START;
    if (r > fadeStart) {
      const t = (system.gravityRange - r) / (system.gravityRange - fadeStart);
      const fade = t * t * (3 - 2 * t);
      ax *= fade;
      ay *= fade;
    }

    for (const planet of system.planets) {
      const reach = planet.influence;
      const px = data[base + planet.index * 2]!;
      const py = data[base + planet.index * 2 + 1]!;
      const dx = x - px;
      const dy = y - py;
      const d2 = dx * dx + dy * dy;
      if (d2 >= reach * reach) continue;
      this.planet = planet;

      // The planet itself falls around the star with this acceleration.
      const ox = px - system.x;
      const oy = py - system.y;
      const o = Math.sqrt(ox * ox + oy * oy);
      const fall = planet.orbit!.mu / (o * o * o);
      const fallX = -ox * fall;
      const fallY = -oy * fall;

      const d = Math.sqrt(d2);
      const g = planet === massless ? 0 : pull(planet.mu, d, planet.radius);
      const w = hold(d, reach);
      ax += (fallX - dx * g - ax) * w;
      ay += (fallY - dy * g - ay) * w;

      for (const moon of planet.children) {
        const mreach = moon.influence;
        const mx = data[base + moon.index * 2]!;
        const my = data[base + moon.index * 2 + 1]!;
        const mdx = x - mx;
        const mdy = y - my;
        const md2 = mdx * mdx + mdy * mdy;
        if (md2 >= mreach * mreach) continue;
        this.moon = moon;
        // The moon falls around the planet, and with it around the star.
        const mox = mx - px;
        const moy = my - py;
        const mo = Math.sqrt(mox * mox + moy * moy);
        const mfall = moon.orbit!.mu / (mo * mo * mo);
        const md = Math.sqrt(md2);
        const mg = moon === massless ? 0 : pull(moon.mu, md, moon.radius);
        const mw = hold(md, mreach);
        ax += (fallX - mox * mfall - mdx * mg - ax) * mw;
        ay += (fallY - moy * mfall - mdy * mg - ay) * mw;
        break;
      }
      break;
    }
    this.ax += ax;
    this.ay += ay;
  }
}
