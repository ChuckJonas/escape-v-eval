// Things that happen to the ship: running dry, or sitting on a world too heavy
// to leave, brings Gus and his tow drone (at a price), and active stars throw
// flares you can hide from in a world's shadow.

import { clamp } from '../core/math.js';

export const FLARE_SPEED = 2600;
const FLARE_DAMAGE = 32;
const TOW_FUEL = 650;
const TOW_DELAY = 4;
const TOW_FLIGHT = 5;
/** A booster gives this much more thrust than the pull it has to beat. */
const BOOSTER_MARGIN = 1.35;

export class Encounters {
  constructor(game) {
    this.game = game;
    this.tow = null;
    this.dry = 0;
    this.rescues = 0;
    this.flareWarned = -1;
    this.flareDone = -1;
    this.flareSystem = null;
    this.flare = null; // { eta } while warning, { radius } while the wave runs
  }

  update(realDt, simDt) {
    this.updateTow(realDt);
    this.updateFlares(simDt);
  }

  /** Surface gravity the engine cannot beat where the ship sits, or 0. */
  pinned() {
    const game = this.game;
    const body = game.landedBody;
    if (!body) return 0;
    const g = body.mu / (body.radius * body.radius);
    return Math.max(game.stats.accel, game.ship.booster) <= g + 0.4 ? g : 0;
  }

  /** True when there is no way to carry on without help. */
  stranded() {
    const game = this.game;
    if (game.ship.mode === 'dead') return false;
    if (this.pinned()) return true;
    if (game.ship.fuel >= 1) return false;
    const here = game.currentStation();
    if (!here?.station.offers.includes('fuel')) return true;
    if (game.money >= 25) return false;
    return !Object.keys(game.levels).some((k) => !game.sellProblem(k));
  }

  updateTow(dt) {
    const game = this.game;
    if (!this.tow) {
      this.dry = this.stranded() ? this.dry + dt : 0;
      // Falling dry: the drone has to get there while there is time to brake.
      const hit = game.trajectory.impact;
      const falling = this.dry > 0 && hit ? hit.t - game.ship.motion.t : Infinity;
      if (this.dry > TOW_DELAY || falling < 12) {
        this.dry = 0;
        const duration = clamp(falling - 3, 1, TOW_FLIGHT);
        this.tow = { t: 0, duration, angle: game.rng.range(-Math.PI, Math.PI) };
        const calm = this.rescues ? 'Out of fuel. Again. Do you ever read the gauge?' : 'Gus here. Saw you drifting. Fuel’s coming, fee’s not optional.';
        const hurry = 'Gus here. You’re falling! Fuel’s coming in hot: brake the moment you have it.';
        const heavy = 'Gus here. Too heavy for your little engine? I’m bringing a booster. It drops off when you next touch down.';
        game.events.emit('dialogue', { lines: [{ who: 'gus', text: this.pinned() ? heavy : falling < 12 ? hurry : calm }] });
      }
      return;
    }
    this.tow.t += dt;
    if (this.tow.t >= this.tow.duration) {
      const fee = 140 + 60 * game.system.tier + 60 * this.rescues;
      game.money -= fee;
      game.ship.fuel = Math.min(game.stats.fuelMax, game.ship.fuel + TOW_FUEL);
      // It stays on until the next touchdown.
      const g = this.pinned();
      if (g) game.ship.booster = g * BOOSTER_MARGIN;
      this.rescues++;
      this.tow = null;
      game.events.emit('towed', { fee, fuel: TOW_FUEL, booster: !!g });
    }
  }

  /** Offset of the tow drone from the ship, metres. */
  towOffset() {
    if (!this.tow) return null;
    const f = clamp(this.tow.t / this.tow.duration, 0, 1);
    const distance = 30 + (1 - f) * (1 - f) * 900;
    return { x: Math.cos(this.tow.angle) * distance, y: Math.sin(this.tow.angle) * distance, f };
  }

  updateFlares() {
    const game = this.game;
    const flares = game.system.flares;
    if (!flares) {
      this.flare = null;
      return;
    }
    const t = game.ship.motion.t;
    const k = Math.floor((t + flares.offset) / flares.period);
    if (this.flareSystem !== game.systemId) {
      // Arriving mid-cycle: don't apply a wave that already passed.
      this.flareSystem = game.systemId;
      this.flareDone = k;
      this.flareWarned = k;
      this.flare = null;
      return;
    }
    const last = k * flares.period - flares.offset;
    const next = last + flares.period;
    this.flare = null;
    if (next - t < game.stats.flareWarning) {
      this.flare = { eta: next - t };
      if (this.flareWarned !== k + 1) {
        this.flareWarned = k + 1;
        game.events.emit('flareWarning', { eta: next - t });
      }
    }
    const radius = (t - last) * FLARE_SPEED;
    if (radius < game.system.jumpRadius * 1.3 && k > this.flareDone - 1) {
      this.flare = { ...(this.flare ?? {}), radius };
      const m = game.ship.motion;
      const eph = game.cache.at(t);
      const x = eph.x[m.ref] + m.x;
      const y = eph.y[m.ref] + m.y;
      if (this.flareDone !== k && radius >= Math.hypot(x, y)) {
        this.flareDone = k;
        const shadow = shadowedBy(game.system, eph, x, y);
        if (shadow) game.events.emit('flare', { safe: true, body: shadow });
        else {
          game.events.emit('flare', { safe: false });
          game.damage(FLARE_DAMAGE * (1 - game.stats.radShield), 'Cooked by a solar flare');
        }
      }
    }
  }
}

/** The world (if any) that blocks the star's light at (x, y). */
export function shadowedBy(system, eph, x, y) {
  const d = Math.hypot(x, y);
  const ux = x / d;
  const uy = y / d;
  for (const b of system.bodies) {
    if (!['planet', 'moon', 'asteroid'].includes(b.kind)) continue;
    const bx = eph.x[b.index];
    const by = eph.y[b.index];
    const along = bx * ux + by * uy;
    if (along <= 0 || along >= d) continue;
    if (Math.abs(bx * -uy + by * ux) < b.radius * 1.1) return b;
  }
  return null;
}
