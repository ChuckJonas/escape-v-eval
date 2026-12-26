// One run: the ship, money, upgrades, missions, targets, hazards and events.
import { SHIP_R, WARP_NEAR, WARP_DEEP, SAFE_TILT, CRASH_RATIO, JUMP_CHARGE, JUMP_FUEL, SAVE_KEY } from '../config.js';
import { clamp, hypot, wrapAngle, fmtMoney, makeRng, hashSeed } from '../util.js';
import { generateSystem, hexDistance, NEIGHBOURS, cellId, cellXY } from '../world/generate.js';
import { Ship } from '../sim/ship.js';
import { descentLaw, orbitLaw, flyCommand } from '../sim/autopilot.js';
import { performance, UPGRADES, sellValue } from './upgrades.js';
import { nextMain, updateMission, randomMission, arrivalLines, orbitElements } from './missions.js';
import { INTRO, TUG, WHALE, WHALE_MET, DEATH, MAGS } from './story.js';

export const settings = (() => {
  const base = { sound: true, music: true, story: true, best: 0 };
  try { return { ...base, ...JSON.parse(localStorage.getItem(SAVE_KEY)) }; } catch { return base; }
})();
export function saveSettings() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(settings)); } catch { /* private mode */ }
}

export class Game {
  constructor(seed = (Math.random() * 2 ** 31) | 0) {
    this.seed = seed;
    this.systems = new Map();
    this.levels = {};
    this.perf = performance(this.levels);
    this.sys = this.system(0, 0);
    this.ship = new Ship(this.sys, 0);
    const harbor = this.sys.bodies.findIndex((b) => b.name === 'Harbor');
    this.ship.placeLanded(harbor, -Math.PI / 2);
    this.money = 150;
    this.debt = 0;
    this.score = 0;
    this.hull = this.perf.hull;
    this.fuel = this.perf.tank;
    this.mainCount = 0;
    this.echoes = 0;
    this.missions = [];
    this.jobs = new Map();
    this.visited = new Set(['0,0']);
    this.messages = [];
    this.toasts = [];
    this.sounds = [];
    this.stab = true;
    this.auto = null;        // 'land' | 'orbit'
    this.warp = 1;
    this.jumpCharge = 0;
    this.over = null;        // set when the ship is lost
    this.deadFor = 0;
    this.tookOff = false;
    this.stats = { missions: 0, jumps: 0, landings: 0, farthest: 0 };
    this.addMain();
    this.target = { type: 'mission', id: this.missions[0].id };
    this.say(...INTRO[0]);
    this.say(...INTRO[1]);
  }

  system(q, r) {
    const id = cellId(q, r);
    if (!this.systems.has(id)) this.systems.set(id, generateSystem(this.seed, q, r));
    return this.systems.get(id);
  }

  addMain() {
    const m = nextMain(this);
    this.missions.unshift(m);
    return m;
  }

  say(who, text) { if (settings.story) this.messages.push({ who, text }); }
  toast(text, tone = 'info') { this.toasts.push({ text, tone, age: 0 }); if (this.toasts.length > 4) this.toasts.shift(); }
  sfx(name) { this.sounds.push(name); }

  /** Mission pay counts towards the score; bonuses are only money. */
  earn(amount, scored = true) {
    if (scored) this.score += amount;
    const paid = Math.min(this.debt, amount);
    this.debt -= paid;
    this.money += amount - paid;
    if (paid) this.toast(`${fmtMoney(paid)} went to your tab`);
    if (this.score > settings.best) { settings.best = this.score; saveSettings(); }
  }

  // ---------------------------------------------------------------- simulation

  /** Autopilot and player input combined into a control vector. */
  controls(input) {
    const ship = this.ship;
    let { turn, hold, thrust } = input;
    if (this.auto && (turn || hold || thrust)) { this.toast('Autopilot off'); this.auto = null; }
    let aim = null, throttle = thrust ? 1 : 0;
    if (this.auto && !ship.landed) {
      const body = this.auto.body;
      const law = this.auto.mode === 'land'
        ? descentLaw(ship, body, this.perf.thrust, this.perf.safeSpeed, this.auto.site)
        : orbitLaw(ship, body);
      if (this.auto.mode === 'land') {
        const r = ship.relative(body);
        const fly = flyCommand(ship, law, this.perf.thrust, 0.6);
        if (r.alt < 6 && Math.abs(r.vt) < 4) { aim = Math.atan2(r.uy, r.ux); throttle = r.vr < -6 ? 1 : 0; }
        else ({ aim, throttle } = fly);
      } else {
        if (law.error < 1.2 && orbitElements(ship, body).stable) { this.auto = null; this.toast('Orbit established', 'good'); this.sfx('good'); }
        else ({ aim, throttle } = flyCommand(ship, law, this.perf.thrust, 0.4));
      }
    } else if (this.auto?.mode === 'land' && ship.landed) this.auto = null;
    else if (this.auto && ship.landed) throttle = 1;
    return { turn, hold, throttle, aim, stab: this.stab, fuel: this.fuel };
  }

  toggleAuto(mode) {
    if (this.auto?.mode === mode) { this.auto = null; return this.toast('Autopilot off'); }
    const need = mode === 'land' ? this.perf.autoland : this.perf.orbiter;
    if (!need) return this.toast(`${mode === 'land' ? 'Landing computer' : 'Orbit autopilot'} not installed (buy at a station)`);
    const target = this.resolveTarget();
    let body = this.ship.dom;
    if (this.sys.bodies[body].isStar && mode === 'land') return this.toast('Get closer to a planet or moon first', 'warn');
    const site = mode === 'land' && target?.body === body ? target.site ?? null : null;
    if (mode === 'land' && !this.sys.bodies[body].landable) return this.toast('No surface to land on there', 'warn');
    if (this.ship.landed) return this.toast('Lift off first');
    this.auto = { mode, body, site };
    this.toast(mode === 'land' ? `Landing on ${this.sys.bodies[body].name}` : `Circularising around ${this.sys.bodies[body].name}`, 'good');
  }

  warpFor(input) {
    if (!input.warp) return 1;
    const ship = this.ship, b = this.sys.bodies[ship.dom];
    const thrusting = input.thrust || ship.power > 0 || this.auto;
    if (thrusting && (ship.landed || (!b.isStar && ship.relative().alt < b.R))) return 1;
    let level = b.isStar ? WARP_DEEP : WARP_NEAR;
    const impact = ship.path?.impact;
    if (impact && impact.t - ship.t < 8) level = Math.min(level, 2);
    return level;
  }

  /** dt is one fixed tick of real time. */
  tick(dt, input) {
    if (this.over) { this.deadFor += dt; return; }
    const ship = this.ship;
    if (!ship.landed) ship.wasThere = false;
    this.warp = this.warpFor(input);
    const simDt = dt * this.warp;
    const ctrl = this.controls(input);
    const event = ship.tick(dt, this.warp, ctrl, this.perf);
    if (ship.power > 0) this.burn(ship.power * this.perf.thrust * dt * this.perf.burn);
    if (event?.type === 'takeoff') { this.sfx('lift'); this.tookOff = true; }
    if (event?.type === 'hit') this.contact(event.hit);
    if (this.over) return;
    this.hazards(dt, simDt);
    this.checkMissions(simDt);
    this.checkTarget();
    this.checkJump(dt);
    this.checkWhale(simDt);
  }

  burn(amount) {
    if (this.fuel <= 0) return;
    this.fuel = Math.max(0, this.fuel - amount);
    if (this.fuel === 0) {
      this.toast('Out of fuel! Open the map (T) to call a tug', 'bad');
      this.sfx('alarm');
      this.auto = null;
    }
  }

  damage(amount, cause) {
    if (this.over || amount <= 0) return;
    this.hull -= amount;
    if (this.hull <= 0) {
      this.hull = 0;
      this.over = { cause, score: this.score, best: settings.best, lines: DEATH, stats: this.stats };
      this.ship.power = 0;
      this.auto = null;
      this.sfx('explode');
    }
  }

  contact(hit) {
    const ship = this.ship, sys = this.sys;
    if (hit.kind === 'rock') {
      const rock = sys.rockAt(hit.belt, hit.rock, ship.t);
      const rvx = ship.vx - rock.vx, rvy = ship.vy - rock.vy;
      const along = rvx * hit.nx + rvy * hit.ny;
      // Bounce off the rock, losing most of the closing speed.
      ship.placeFlying(ship.x + hit.nx, ship.y + hit.ny,
        rock.vx + (rvx - 1.4 * along * hit.nx) * 0.85, rock.vy + (rvy - 1.4 * along * hit.ny) * 0.85);
      ship.omega += (Math.random() - 0.5) * 3;
      this.sfx('thud');
      this.damage(clamp((hit.speed - 8) * 0.35, 2, 30), 'Smashed into an asteroid');
      if (!this.over) this.toast('Asteroid strike!', 'bad');
      return;
    }
    const b = sys.bodies[hit.index];
    if (!b.landable) {
      const cause = b.type === 'gas' ? `Crushed in the depths of ${b.name}` : b.type === 'blackhole' ? `Fell into ${b.name}` : `Burned up in ${b.name}`;
      this.damage(1e9, cause);
      return;
    }
    const angle = Math.atan2(hit.ny, hit.nx);
    const safe = this.perf.safeSpeed;
    const speed = hypot(hit.vn, hit.vt * 0.8);
    const tilt = Math.abs(wrapAngle(ship.angle - angle));
    let damage = 0;
    if (speed > safe * CRASH_RATIO) damage = 1e9;
    else {
      if (speed > safe) damage += 4 + (60 * (speed - safe)) / (safe * (CRASH_RATIO - 1));
      if (tilt > SAFE_TILT) damage += 10 + clamp((tilt - SAFE_TILT) * 22, 0, 35);
    }
    ship.placeLanded(hit.index, angle);
    this.damage(damage, `Crashed into ${b.name} at ${Math.round(speed)} m/s`);
    if (this.over) return;
    this.sfx('thud');
    // A hop of a moment (settling back after lighting the engine) is not worth a report.
    if (!this.tookOff || (!damage && ship.t - ship.tookOffAt < 1.5)) return;
    this.stats.landings++;
    this.toast(damage ? `Rough landing on ${b.name}: -${Math.round(damage)} hull` : `Touchdown on ${b.name}, ${speed.toFixed(1)} m/s`, damage ? 'bad' : 'good');
    if (!damage) this.sfx('good');
    this.auto = null;
    if (b.station) this.toast('Station here — press Enter to trade');
  }

  /** Heat, radiation and atmosphere. Rates are per game second. */
  hazards(dt, simDt) {
    const ship = this.ship, sys = this.sys, ringScale = 1 + 0.25 * sys.ring;
    this.hazard = null;
    for (const b of sys.bodies) {
      const p = sys.body(b.index, ship.t), d = hypot(p.x - ship.x, p.y - ship.y);
      if (b.isStar && d < sys.heat.r && !(sys.starType === 'binary' && b.index > 0)) {
        const k = clamp((sys.heat.r - d) / (sys.heat.r - b.R), 0, 1) ** 2;
        const dps = sys.heat.dps * k * this.perf.heatFactor * ringScale;
        if (dps > 0.05) { this.hazard = { type: 'HEAT', dps }; this.damage(dps * simDt, `Cooked by ${b.name}`); }
      }
      if (b.rad && d < b.rad.r) {
        const dps = b.rad.dps * this.perf.radFactor * clamp((b.rad.r - d) / 250, 0.2, 1) * ringScale;
        this.hazard = { type: 'RADIATION', dps };
        this.damage(dps * simDt, `Irradiated near ${b.name}`);
      }
      if (b.atmo && d < b.R + b.atmo && !ship.landed) {
        const air = sys.airDensity(b, d), speed = hypot(ship.vx - p.vx, ship.vy - p.vy);
        const dps = Math.max(0, speed - 70) * air * 0.12 * this.perf.heatFactor;
        if (dps > 0.1) { this.hazard = { type: 'FRICTION HEAT', dps }; this.damage(dps * simDt, `Burned up in the air of ${b.name}`); }
        if (this.perf.scoop && this.fuel < this.perf.tank && air > 0.01) {
          this.fuel = Math.min(this.perf.tank, this.fuel + simDt * (20 + air * speed * 1.5));
          this.scooping = 0.3;
        }
      }
    }
    this.scooping = Math.max(0, (this.scooping || 0) - dt);
  }

  checkMissions(simDt) {
    for (const m of [...this.missions]) {
      const result = updateMission(this, m, simDt);
      if (result === 'stage') { this.toast('Pod secured. Now get it down safely.', 'good'); this.sfx('good'); }
      if (result === 'done') this.complete(m);
    }
  }

  complete(m) {
    const wasTarget = this.target.type === 'mission' && this.target.id === m.id;
    this.missions.splice(this.missions.indexOf(m), 1);
    this.earn(m.reward);
    this.stats.missions++;
    this.toast(`${m.title} complete  +${fmtMoney(m.reward)}`, 'good');
    this.sfx('cash');
    if (m.kind === 'echo') this.echoes++;
    if (m.main) {
      this.mainCount++;
      for (const line of arrivalLines(this, m)) this.say(...line);
      const next = this.addMain();
      this.say(MAGS, next.line);
      if (this.echoes === 1 && this.mainCount === 4 && !this.levels.jump) this.say(MAGS, 'Jump drives are sold on Harbor. Save up, and the other stars are yours.');
      if (wasTarget || this.target.type === 'mission') this.target = { type: 'mission', id: next.id };
    } else if (wasTarget) this.target = { type: 'mission', id: this.missions[0].id };
  }

  /** A target that is not a mission counts as reached when you get there. */
  checkTarget() {
    const t = this.target, ship = this.ship;
    let reached = false;
    if (t.type === 'body' && t.sysId === this.sys.id) {
      const b = this.sys.bodies[t.index];
      reached = b.landable ? ship.landed?.body === t.index && !ship.wasThere
        : ship.dom === t.index && orbitElements(ship, t.index).stable;
    } else if (t.type === 'object' && t.sysId === this.sys.id) {
      const o = this.sys.objects.find((x) => x.id === t.id);
      if (!o) reached = true;
      else {
        const s = this.sys.objectAt(o, ship.t);
        reached = hypot(s.x - ship.x, s.y - ship.y) < 90 && hypot(s.vx - ship.vx, s.vy - ship.vy) < 20;
      }
    } else if (t.type === 'system') reached = t.id === this.sys.id;
    else if (t.type === 'mission') reached = !this.missions.some((m) => m.id === t.id);
    if (reached) {
      if (t.type !== 'mission') { this.toast('Destination reached', 'good'); this.sfx('good'); }
      this.target = { type: 'mission', id: this.missions[0].id };
    }
  }

  checkWhale(simDt) {
    const o = this.sys.objects.find((x) => x.kind === 'whale');
    if (!o || o.met) return;
    const s = this.sys.objectAt(o, this.ship.t), d = hypot(s.x - this.ship.x, s.y - this.ship.y);
    if (d < 700 && o.hidden && this.stats.landings >= 1) { o.hidden = false; this.say(...WHALE[0]); this.sfx('whale'); this.toast('Unknown contact near Bellows — see the map', 'good'); }
    const slow = hypot(s.vx - this.ship.vx, s.vy - this.ship.vy) < 22;
    o.hold = d < 100 && slow ? (o.hold || 0) + simDt : 0;
    if (o.hold > 2) {
      o.met = true; o.hidden = false;
      this.earn(900, false);
      this.say(...WHALE_MET[0]);
      this.toast('Discovery: Lantern Whale  +$900', 'good');
      this.sfx('whale');
    }
  }

  // ---------------------------------------------------------------- jumping

  get jumpCost() { return JUMP_FUEL; }

  /** The neighbouring system to jump to next on the way to `destination`. */
  nextHop(destination) {
    const dest = this.system(...destination.split(',').map(Number));
    if (hexDistance(this.sys, dest) <= 1) return dest;
    const c = NEIGHBOURS.map(([q, r]) => ({ q: this.sys.q + q, r: this.sys.r + r }))
      .sort((a, b) => hexDistance(a, dest) - hexDistance(b, dest)
        || Math.max(Math.abs(a.q), Math.abs(a.r)) - Math.max(Math.abs(b.q), Math.abs(b.r)))[0];
    return this.system(c.q, c.r);
  }

  canReach(sys) { return sys.ring <= this.perf.jumpRing; }

  checkJump(dt) {
    const target = this.resolveTarget(), ship = this.ship;
    let ready = false;
    this.jumpBlocked = null;
    if (target?.goal === 'jump' && !ship.landed && hypot(ship.x, ship.y) > this.sys.edge) {
      if (!this.canReach(target.next)) this.jumpBlocked = this.perf.jumpRing ? 'Jump drive too weak for that star' : 'No jump drive installed';
      else if (this.fuel < this.jumpCost) this.jumpBlocked = 'Not enough fuel to jump';
      else ready = true;
    }
    const before = this.jumpCharge;
    this.jumpCharge = ready ? this.jumpCharge + dt : 0;
    if (!before && this.jumpCharge) this.sfx('charge');
    if (this.jumpCharge >= JUMP_CHARGE) this.jump(target.next);
  }

  /** Arrive on a circular orbit outside the outermost planet. */
  jump(dest) {
    const from = this.sys;
    this.fuel -= this.jumpCost;
    const a = cellXY(from.q, from.r), b = cellXY(dest.q, dest.r);
    const dir = Math.atan2(a.y - b.y, a.x - b.x); // appear on the side we came from
    const r = dest.edge * 0.93, v = Math.sqrt(dest.muTotal / r);
    this.sys = dest;
    const t = this.ship.t, ship = new Ship(dest, t);
    ship.angle = dir + Math.PI / 2;
    ship.placeFlying(r * Math.cos(dir), r * Math.sin(dir), -v * Math.sin(dir), v * Math.cos(dir));
    this.ship = ship;
    this.jumpCharge = 0;
    this.auto = null;
    this.jumped = true;
    this.stats.jumps++;
    this.stats.farthest = Math.max(this.stats.farthest, dest.ring);
    const first = !this.visited.has(dest.id);
    this.visited.add(dest.id);
    this.sfx('jump');
    this.toast(`Arrived at ${dest.name}${dest.starType === 'blackhole' ? ' (black hole)' : ''}`, 'good');
    if (first && dest.ring > 0) {
      const bonus = 200 * dest.ring;
      this.earn(bonus, false);
      this.toast(`First survey of ${dest.name}: +${fmtMoney(bonus)}`, 'good');
    }
    this.checkTarget();
  }

  // ---------------------------------------------------------------- targets

  missionById(id) { return this.missions.find((m) => m.id === id); }

  /** Where a target is, what arriving means, and how it will move. */
  resolveTarget(ref = this.target) {
    const sys = this.sys;
    let mission = null, r = ref;
    if (ref.type === 'mission') {
      mission = ref.mission || this.missionById(ref.id);
      if (!mission) return null;
      if (mission.sysId !== sys.id) r = { type: 'system', id: mission.sysId };
      else if (mission.object && !(mission.kind === 'rescue' && mission.stage === 1)) r = { type: 'object', sysId: sys.id, id: mission.object };
      else r = { type: 'body', sysId: sys.id, index: mission.kind === 'rescue' ? mission.drop : mission.body };
    }
    if (r.type === 'system' || r.sysId !== sys.id) {
      const id = r.type === 'system' ? r.id : r.sysId;
      if (id === sys.id) return null;
      const dest = this.system(...id.split(',').map(Number));
      const next = this.nextHop(id);
      const a = cellXY(sys.q, sys.r), b = cellXY(next.q, next.r);
      const dir = Math.atan2(b.y - a.y, b.x - a.x), R = sys.edge * 1.08;
      const p = { x: R * Math.cos(dir), y: R * Math.sin(dir), vx: 0, vy: 0 };
      return { name: next === dest ? `Jump to ${dest.name}` : `${dest.name} via ${next.name}`, goal: 'jump', next, dest, radius: 0, at: () => p, mission };
    }
    if (r.type === 'object') {
      const o = sys.objects.find((x) => x.id === r.id);
      if (!o) return null;
      return { name: o.name, goal: 'rendezvous', object: o, radius: 0, at: (t) => sys.objectAt(o, t), mission };
    }
    const b = sys.bodies[r.index];
    let goal = b.landable ? 'land' : 'orbit', site = null, alt = null;
    if (mission?.kind === 'orbit') goal = 'orbit';
    if (mission?.kind === 'flyby') { goal = 'flyby'; alt = mission.alt; }
    if (mission?.kind === 'hop') site = mission.site;
    if (b.isStar && goal === 'land') goal = 'orbit';
    const at = (t) => sys.body(r.index, t);
    const target = { name: b.name, goal, body: r.index, site, alt, radius: b.R, at, mark: at, markRadius: b.R, mission };
    if (site !== null) {
      // Flying uses the body's centre; the screen marks the beacon itself.
      target.name = `Beacon on ${b.name}`;
      target.markRadius = 0;
      target.mark = (t) => { const p = at(t); return { x: p.x + b.R * Math.cos(site), y: p.y + b.R * Math.sin(site), vx: p.vx, vy: p.vy }; };
    }
    return target;
  }

  setTarget(ref) {
    this.target = ref;
    this.ship.wasThere = ref.type === 'body' && this.ship.landed?.body === ref.index;
    const t = this.resolveTarget();
    if (t) this.toast(`Target: ${t.name}`);
    this.sfx('click');
  }

  cycleMission() {
    const i = this.target.type === 'mission' ? this.missions.findIndex((m) => m.id === this.target.id) : -1;
    this.setTarget({ type: 'mission', id: this.missions[(i + 1) % this.missions.length].id });
  }

  // ---------------------------------------------------------------- station

  get station() {
    const l = this.ship.landed;
    return l ? this.sys.bodies[l.body].station : null;
  }

  stationJobs() {
    const key = `${this.sys.id}:${this.ship.landed.body}`;
    let entry = this.jobs.get(key);
    if (!entry || entry.stamp !== this.mainCount) {
      const rng = makeRng(hashSeed(this.seed, key, this.mainCount));
      const list = [];
      for (let i = 0; i < 3; i++) list.push(randomMission(this, this.sys, rng, this.ship.landed.body));
      entry = { stamp: this.mainCount, list };
      this.jobs.set(key, entry);
    }
    return entry.list;
  }

  acceptJob(job) {
    if (this.missions.filter((m) => !m.main).length >= 3) return this.toast('You can carry three side jobs at most', 'warn');
    const list = this.stationJobs();
    list.splice(list.indexOf(job), 1);
    this.missions.push(job);
    this.toast(`Accepted: ${job.title}`, 'good');
    this.sfx('click');
  }

  abandonJob(m) {
    this.missions.splice(this.missions.indexOf(m), 1);
    if (this.target.type === 'mission' && this.target.id === m.id) this.target = { type: 'mission', id: this.missions[0].id };
  }

  buyFuel(fraction = 1) {
    const price = this.station.fuelPrice;
    const want = Math.min(this.perf.tank - this.fuel, this.perf.tank * fraction);
    const amount = Math.min(want, this.money / price);
    if (amount < 0.5) return this.toast(want < 0.5 ? 'Tank is full' : 'No money — sell an upgrade or take a job', 'warn');
    this.fuel += amount;
    this.money = Math.max(0, this.money - amount * price);
    this.sfx('cash');
  }

  repair() {
    const price = this.station.repairPrice;
    const amount = Math.min(this.perf.hull - this.hull, this.money / price);
    if (amount < 0.5) return this.toast(this.hull >= this.perf.hull - 0.5 ? 'Hull is sound' : 'No money for repairs', 'warn');
    this.hull += amount;
    this.money = Math.max(0, this.money - amount * price);
    this.sfx('cash');
  }

  refit() {
    const before = this.perf;
    this.perf = performance(this.levels);
    if (this.perf.hull > before.hull) this.hull += this.perf.hull - before.hull;
    this.hull = Math.min(this.hull, this.perf.hull);
    this.fuel = Math.min(this.fuel, this.perf.tank);
  }

  buyUpgrade(id) {
    const level = this.levels[id] || 0, price = UPGRADES[id].prices[level];
    if (price === undefined || this.money < price) return this.toast('Not enough money', 'warn');
    this.money -= price;
    this.levels[id] = level + 1;
    this.refit();
    this.toast(`${UPGRADES[id].name} installed`, 'good');
    this.sfx('cash');
  }

  sellUpgrade(id) {
    const level = this.levels[id];
    if (!level) return;
    this.money += sellValue(id, level);
    this.levels[id] = level - 1;
    this.refit();
    this.toast(`Sold ${UPGRADES[id].name}`);
    this.sfx('cash');
  }

  /** Stranded: a tug takes you to a station, on credit if need be. */
  get tugCost() { return 150 + 60 * this.sys.ring; }

  get canCallTug() { return !this.over && this.fuel < this.perf.tank * 0.08; }

  callTug() {
    if (!this.canCallTug) return;
    const cost = this.tugCost, paid = Math.min(cost, this.money);
    this.money -= paid;
    this.debt += cost - paid;
    const stations = this.sys.bodies.filter((b) => b.station);
    const b = stations.find((s) => s.name === 'Harbor') || stations[0];
    this.ship.placeLanded(b.index, -Math.PI / 2);
    this.ship.wasThere = true;
    this.fuel = Math.max(this.fuel, this.perf.tank * 0.3);
    this.auto = null;
    this.jumped = true;
    this.say(...TUG[0]);
    this.toast(`Towed to ${b.name}. Fee ${fmtMoney(cost)}${cost > paid ? ` (${fmtMoney(this.debt)} owed)` : ''}`, 'warn');
  }
}
