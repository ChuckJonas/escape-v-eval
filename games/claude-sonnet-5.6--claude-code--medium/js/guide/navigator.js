// The navigator: "what should I do now to get to my target?"
// Far away it searches for a burn (a velocity change) whose coasting path reaches the
// target, using the same gravity model as the flight. Close in, it switches to the
// descent, orbit or rendezvous law and shows where the engine should push.
import { TAU, hypot, clamp, wrapAngle } from '../util.js';
import { SHIP_R } from '../config.js';
import { rk4, stepSize } from '../sim/path.js';
import { descentLaw, orbitLaw, rendezvousLaw } from '../sim/autopilot.js';
import { orbitElements } from '../game/missions.js';

/** Closest approach between a predicted path and a moving target. */
export function closestApproach(path, targetAt, from, until = Infinity) {
  let best = null, prev = null;
  for (const n of path.nodes) {
    if (n.t < from) continue;
    if (n.t > until) break;
    const g = targetAt(n.t), cur = { t: n.t, x: n.x - g.x, y: n.y - g.y, vx: n.vx - g.vx, vy: n.vy - g.vy, sx: n.x, sy: n.y };
    const a = prev || cur;
    const dx = cur.x - a.x, dy = cur.y - a.y, len = dx * dx + dy * dy;
    const u = len ? clamp(-(a.x * dx + a.y * dy) / len, 0, 1) : 0;
    const dist = hypot(a.x + dx * u, a.y + dy * u);
    if (!best || dist < best.dist) {
      best = { dist, t: a.t + (cur.t - a.t) * u, speed: hypot(cur.vx, cur.vy), x: a.sx + (cur.sx - a.sx) * u, y: a.sy + (cur.sy - a.sy) * u };
    }
    prev = cur;
  }
  return best;
}

/** How close to the star a suggested route may go. */
const starLimit = (game) => game.sys.heat.r * (game.levels.heat ? 0.25 : 0.62);

/** Seconds a path spends inside radiation belts before time `until` (0 with a shield). */
function radiationTime(game, until, target) {
  const ship = game.ship, sys = game.sys;
  if (game.levels.rad) return 0;
  let total = 0, prev = ship.t;
  for (const n of ship.path.nodes) {
    if (n.t < ship.t) continue;
    if (n.t > until) break;
    for (const b of sys.bodies) {
      if (!b.rad || target.body === b.index) continue;
      const p = sys.body(b.index, n.t);
      if (hypot(n.x - p.x, n.y - p.y) < b.rad.r - 60) total += n.t - prev;
    }
    prev = n.t;
  }
  return total;
}

/** Seconds until the predicted path first strays inside the heat limit, or null. */
function heatAhead(game, within) {
  const ship = game.ship, limit = starLimit(game);
  for (const n of ship.path?.nodes || []) {
    if (n.t < ship.t) continue;
    if (n.t > ship.t + within) break;
    if (hypot(n.x, n.y) < limit) return n.t - ship.t;
  }
  return null;
}

const GRID = [];
for (const v of [18, 35, 55, 80, 110, 150, 200]) for (let i = 0; i < 16; i++) GRID.push([v, (i + (v % 2) / 2) * TAU / 16]);
GRID.sort((a, b) => a[0] - b[0]);

export class Navigator {
  constructor() { this.reset(''); }

  reset(key) {
    this.key = key;
    this.best = null;
    this.cursor = 0;
    this.burning = false;
    this.cue = null;
    this.alarm = null;
  }

  /** Distance within which a target counts as "reached" for route planning. */
  aimRadius(game, target) {
    if (target.goal === 'jump') return 400;
    if (target.goal === 'rendezvous') return 220;
    const b = game.sys.bodies[target.body];
    if (target.goal === 'flyby') return b.R + target.alt * 0.92;
    return Math.max(b.R * 2.2, b.soiIn * 0.8);
  }

  update(game, budgetMs = 3) {
    const ship = game.ship, target = game.resolveTarget();
    const burnX = ship.burnX, burnY = ship.burnY;
    ship.burnX = ship.burnY = 0;
    if (!target || game.over) return (this.cue = null);
    const key = `${game.sys.id}|${game.target.type}|${game.target.id ?? game.target.index}|${target.goal}|${target.body ?? target.name}`;
    if (key !== this.key) this.reset(key);
    if (this.best) { this.best.dvx -= burnX; this.best.dvy -= burnY; }
    if (game.fuel <= 0) return (this.cue = { phase: 'NO FUEL', text: 'Out of fuel — call a tug from the map (T)' });

    const body = ship.dom, b = game.sys.bodies[body], rel = ship.relative();
    const atTarget = target.body !== undefined && target.body === body && target.goal !== 'flyby';
    const up = Math.atan2(rel.uy, rel.ux);

    // A warning stays up for a moment, so the marker never flickers between two ideas.
    const danger = !ship.landed && this.danger(game, target);
    if (danger) this.alarm = { cue: danger, until: ship.t + 0.8 };
    if (this.alarm && ship.t < this.alarm.until && !ship.landed) return (this.cue = this.alarm.cue);

    if (ship.landed) {
      this.best = null;
      if (atTarget && target.goal === 'land' && target.site === null) return (this.cue = null);
      return (this.cue = { phase: 'LIFT OFF', angle: up, burn: true, text: 'Hold SPACE to lift off' });
    }
    // Get well clear of the ground before turning away to somewhere else.
    const hopping = atTarget && target.site !== null && Math.abs(wrapAngle(target.site - up)) * b.R > 25;
    if ((!atTarget || hopping) && this.mustClimb(b, rel, hopping ? 30 : 90)) {
      return (this.cue = { phase: 'CLIMB', angle: up, burn: true, text: 'Climb away from the surface' });
    }
    if ((target.goal === 'land' || target.goal === 'orbit') && (atTarget || this.mustBrake(game, target))) {
      return (this.cue = this.arrive(game, target, target.body));
    }
    const now = target.at(ship.t);
    if (target.goal === 'rendezvous' && hypot(now.x - ship.x, now.y - ship.y) < 600) {
      const law = rendezvousLaw(ship, now, game.perf.thrust);
      const cue = this.fromLaw(game, law, 'MATCH SPEED', 'Stay close and slow', 6, 14);
      cue.angle = this.clearOfGround(game, cue.angle);
      return (this.cue = cue);
    }

    // Already heading there? Trust the real predicted path.
    const aim = this.aimRadius(game, target);
    if (ship.path && ship.power === 0) {
      const ca = closestApproach(ship.path, target.at, ship.t);
      const jumping = target.goal === 'jump' && ship.path.nodes.some((n) => hypot(n.x, n.y) > game.sys.edge * 1.01);
      const wreck = target.goal !== 'land' && ship.path.impact?.kind === 'body';
      const scorched = heatAhead(game, ca ? Math.max(20, ca.t - ship.t + 8) : 60) !== null;
      const fried = ca && radiationTime(game, ca.t, target) > 6;
      if (!wreck && !scorched && !fried && (jumping || (target.goal !== 'jump' && ca && ca.dist < aim))) {
        this.best = null;
        const eta = jumping ? null : ca.t - ship.t;
        return (this.cue = { phase: 'ON COURSE', coast: true, eta, text: 'On course — coast' });
      }
    }
    this.search(game, target, aim, budgetMs);
    const s = this.best;
    if (!s) return (this.cue = null);
    const dv = hypot(s.dvx, s.dvy);
    if (dv < 3 && s.reached && s.cost < 2000) return (this.cue = { phase: 'ON COURSE', coast: true, text: 'On course — coast' });
    if (dv < 3) return (this.cue = { phase: 'PLOTTING', coast: true, text: 'Plotting a route…' });
    const angle = this.clearOfGround(game, Math.atan2(s.dvy, s.dvx));
    return (this.cue = {
      phase: s.reached ? 'BURN' : 'HEAD', angle, dv, burn: true,
      text: s.reached ? `Burn ${Math.round(dv)} m/s, then coast` : 'Head this way; still plotting',
    });
  }

  /** True until the ship is on its way to at least `height` above the ground. */
  mustClimb(b, rel, height) {
    if (b.isStar || !b.landable || rel.alt > height) return (this.climbing = false);
    // Already fast enough sideways to be flying round it rather than falling on it.
    if (Math.abs(rel.vt) > Math.sqrt(b.mu / rel.d) * 0.8) return (this.climbing = false);
    const g = b.mu / (rel.d * rel.d), rise = Math.max(0, rel.vr) ** 2 / (2 * g);
    const reach = rel.alt + rise;
    this.climbing = this.climbing ? reach < height * 1.15 : reach < height * 0.7;
    return this.climbing;
  }

  /** Never suggest burning into the ground just below. */
  clearOfGround(game, angle) {
    const ship = game.ship, b = game.sys.bodies[ship.dom];
    if (b.isStar || !b.landable) return angle;
    const r = ship.relative(), height = 80 + Math.max(0, -r.vr) * 2;
    if (r.alt > height) return angle;
    const up = Math.atan2(r.uy, r.ux), limit = 0.4 + (r.alt / height) * 1.8;
    return up + clamp(wrapAngle(angle - up), -limit, limit);
  }

  /** About to hit something that cannot be landed on: push sideways and away. */
  danger(game, target) {
    const ship = game.ship, hit = ship.path?.impact;
    if (!ship.landed && !(target.body === 0 && target.goal === 'orbit') && heatAhead(game, 35) !== null) {
      const d = hypot(ship.x, ship.y), ux = ship.x / d, uy = ship.y / d;
      const side = ship.vx * -uy + ship.vy * ux >= 0 ? 1 : -1;
      return { phase: 'TOO HOT', angle: Math.atan2(uy - ux * -side, ux - uy * side), burn: true, text: 'Falling towards the star! Burn away' };
    }
    if (!hit || hit.t - ship.t > 9) return null;
    if (hit.kind === 'body') {
      const b = game.sys.bodies[hit.index];
      const landing = b.landable && ((hit.index === target.body && target.goal === 'land') || hit.speed < game.perf.safeSpeed * 1.5);
      if (landing) return null;
      const r = ship.relative(hit.index), side = r.vt >= 0 ? 1 : -1;
      const x = r.ux - r.uy * side, y = r.uy + r.ux * side;
      return { phase: 'PULL UP', angle: Math.atan2(y, x), burn: true, text: `Collision course with ${b.name}!` };
    }
    // A rock: push away from the contact point.
    return { phase: 'DODGE', angle: Math.atan2(hit.ny, hit.nx), burn: true, text: 'Asteroid ahead! Nudge aside' };
  }

  /** Approaching fast: start braking before the target's gravity takes over as reference. */
  mustBrake(game, target) {
    const b = game.sys.bodies[target.body];
    if (b.isStar) return false;
    const ship = game.ship, r = ship.relative(target.body);
    // Coming in very fast (from across the system): start well ahead of arrival.
    const ca = ship.path && closestApproach(ship.path, target.at, ship.t);
    if (ca && ca.dist < this.aimRadius(game, target) * 1.3) {
      const excess = ca.speed - 30;
      if (excess > 0 && ca.t - ship.t < excess / (game.perf.thrust * 0.55) + 4.5) return true;
    }
    if (r.d > Math.max(b.soi * 2.5, b.R * 8) || r.vr > -5) return false;
    const miss = Math.abs(r.vt) * (r.d / Math.max(1, -r.vr));
    if (miss > b.soi * 1.3) return false;
    const brake = game.perf.thrust * 0.45;
    return (r.speed * r.speed) / (2 * brake) + r.speed * 1.8 > r.alt * 0.85;
  }

  arrive(game, target, body) {
    const ship = game.ship;
    if (target.goal === 'orbit') {
      const el = orbitElements(ship, body);
      if (el.stable) return { phase: 'IN ORBIT', coast: true, text: 'Stable orbit — hands off' };
      return this.fromLaw(game, orbitLaw(ship, body), 'CIRCULARISE', 'Burn towards the marker until the path closes', 3, 8);
    }
    const law = descentLaw(ship, body, game.perf.thrust, game.perf.safeSpeed, target.site);
    const r = ship.relative(body);
    const arc = target.site === null ? 0 : wrapAngle(target.site - Math.atan2(r.uy, r.ux)) * game.sys.bodies[body].R;
    if (r.alt < 50 && Math.abs(r.vt) < 8 && Math.abs(arc) < 14) {
      // Final metres: point straight up and pulse the engine.
      const g = game.sys.bodies[body].mu / (r.d * r.d);
      const limit = -(3 + Math.sqrt(2 * (game.perf.thrust - g) * 0.18 * Math.max(0, r.alt - 6)));
      this.burning = r.vr < limit || (this.burning && r.vr < limit + 3);
      return { phase: 'LAND', angle: Math.atan2(r.uy, r.ux), burn: this.burning, coast: !this.burning, text: this.burning ? 'Burn!' : 'Stay upright, let it sink' };
    }
    // Burn while the law wants a good share of the engine; coast while it does not.
    const share = law.push / game.perf.thrust;
    this.burning = share > 0.52 || (this.burning && share > 0.3);
    const phase = r.alt < 160 ? 'LAND' : 'APPROACH';
    return {
      phase, angle: Math.atan2(law.y, law.x), dv: law.error, burn: this.burning, coast: false,
      text: this.burning ? 'Burn towards the marker' : 'Ease off, keep pointing at the marker',
    };
  }

  /** A cue from a flight law: burn when the error is large, coast when it is small. */
  fromLaw(game, law, phase, text, off, on) {
    this.burning = law.error > on || (this.burning && law.error > off);
    const angle = Math.atan2(law.y, law.x);
    return { phase, angle, dv: law.error, burn: this.burning, coast: !this.burning, text: this.burning ? text : 'Coast' };
  }

  // ------------------------------------------------------------- route search

  evaluate(game, target, aim, dvx, dvy) {
    const sys = game.sys, ship = game.ship;
    const s = { t: ship.t, x: ship.x, y: ship.y, vx: ship.vx + dvx, vy: ship.vy + dvy };
    const horizon = ship.t + Math.min(420, game.perf.horizon * (game.levels.nav >= 2 ? 1 : 1.6));
    const dv = hypot(dvx, dvy), starSafe = starLimit(game);
    let g = target.at(s.t), dmin = Infinity, penalty = 0;
    let px = s.x - g.x, py = s.y - g.y;
    for (let steps = 0; s.t < horizon && steps < 700; steps++) {
      rk4(sys, s, stepSize(sys, s, 0.07, 1.6));
      g = target.at(s.t);
      const x = s.x - g.x, y = s.y - g.y;
      let d;
      if (target.goal === 'jump') d = Math.max(0, sys.edge * 1.06 - hypot(s.x, s.y));
      else {
        const dx = x - px, dy = y - py, len = dx * dx + dy * dy;
        const u = len ? clamp(-(px * dx + py * dy) / len, 0, 1) : 0;
        d = hypot(px + dx * u, py + dy * u);
      }
      px = x; py = y;
      if (d < dmin) dmin = d;
      // A flyby must also come out the other side, so follow it through the close pass.
      const flyby = target.goal === 'flyby';
      if (flyby ? dmin <= aim && d > dmin : d <= (target.goal === 'jump' ? 0 : aim)) {
        const speed = target.goal === 'jump' || flyby ? 0 : hypot(s.vx - g.vx, s.vy - g.vy);
        return { reached: true, cost: dv * 1.4 + (s.t - ship.t) * 0.5 + speed * 2 + penalty };
      }
      const v = sys.stateAt(s.t);
      let crashed = false;
      for (let i = 0; i < sys.bodies.length; i++) {
        const b = sys.bodies[i], r = hypot(v[i * 6] - s.x, v[i * 6 + 1] - s.y);
        // Leave a margin: a real burn takes a few seconds, not an instant.
        const margin = b.atmo ? b.atmo * 0.5 : s.t - ship.t > 3 ? 22 : 3;
        if (r < b.R + SHIP_R + margin && (i !== target.body || target.goal !== 'land')) crashed = true;
        if (b.isStar && r < starSafe && (i !== target.body || target.goal === 'flyby')) penalty = 2500;
        if (b.rad && r < b.rad.r && !game.levels.rad && i !== target.body) penalty += 2;
      }
      if (crashed) { penalty += 1500; break; }
    }
    return { reached: false, cost: 3000 + dmin + dv * 0.5 + penalty };
  }

  search(game, target, aim, budgetMs) {
    const start = performance.now();
    const attempt = (dvx, dvy, margin) => {
      const r = this.evaluate(game, target, aim, dvx, dvy);
      // Until some route arrives, take any improvement; after that only worthwhile ones.
      const need = this.best?.reached ? margin : 0.005;
      if (!this.best || r.cost < this.best.cost * (1 - need)) this.best = { dvx, dvy, ...r };
    };
    if (this.best) Object.assign(this.best, this.evaluate(game, target, aim, this.best.dvx, this.best.dvy));
    else attempt(0, 0, 0);
    let flip = false;
    do {
      flip = !flip;
      if (flip && (this.cursor < GRID.length * 4 || !this.best.reached)) {
        const [v, a] = GRID[this.cursor++ % GRID.length];
        attempt(Math.cos(a) * v, Math.sin(a) * v, 0.15); // a clearly better route only
      } else {
        const radius = [40, 16, 6, 2][Math.floor(Math.random() * 4)];
        const a = Math.random() * TAU, r = radius * Math.random();
        attempt(this.best.dvx + Math.cos(a) * r, this.best.dvy + Math.sin(a) * r, 0.005);
      }
    } while (performance.now() - start < budgetMs);
  }
}
