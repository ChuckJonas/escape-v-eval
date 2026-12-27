import {
  DT,
  GEAR,
  UPGRADES,
  Universe,
  advance,
  clamp,
  dist,
  location,
  randomFrom,
  shipField,
  surfaceState,
  wrap,
} from './world.js';

const RCS = 7.2;
const MAX_SPIN = 3.25;
export const HORIZON = 36;
const RELAY_RANGE = 140;

export const formatDist = (d) =>
  d >= 1000 ? (d / 1000).toFixed(d >= 10000 ? 1 : 2) + ' km' : Math.round(Math.max(0, d)) + ' m';
export const bodyType = (b) =>
  ({
    ocean: 'Ocean world',
    ochre: b.parent === 0 ? 'Rocky world' : 'Rocky moon',
    ice: 'Ice world',
    ember: 'Volcanic world',
    stone: 'Airless rock',
    star: 'Main-sequence star',
  })[b.kind];
export const sectorName = (s) => String(s.tier + 1).padStart(2, '0');
export function targetPosition(target, tick) {
  return target.kind === 'sector' ? target.beacon : location(target.body, tick);
}
export function targetInfo(ship, target, tick) {
  const p = targetPosition(target, tick),
    dx = p.x - ship.x,
    dy = p.y - ship.y,
    d = Math.hypot(dx, dy);
  return {
    p,
    distance: Math.max(0, target.body ? d - target.body.radius - GEAR : d),
    closing: ((ship.vx - p.vx) * dx + (ship.vy - p.vy) * dy) / Math.max(1, d),
  };
}
export function rating(speed, angle, normal, struts, kind) {
  if (kind === 'star' || speed >= (struts ? 73 : 55)) return 'FATAL';
  if (speed <= (struts ? 28 : 19) && Math.abs(wrap(angle - normal)) <= 0.93) return 'SAFE';
  return 'RISKY';
}
function touchdown(ship, hit) {
  let result = rating(hit.speed, ship.angle, hit.angle, ship.installed.has('struts'), hit.body.kind);
  let damage = result === 'FATAL' ? ship.hull : 0;
  if (result === 'RISKY') {
    damage = Math.round(8 + hit.speed * 0.83 + 9 * Math.abs(wrap(ship.angle - hit.angle)));
    if (damage >= ship.hull) result = 'FATAL';
  }
  return { result, damage };
}
function thermalLimit(body) {
  return body.radius * (body.kind === 'star' ? 1.8 : 0.9 + Math.min(1.4, body.system.tier * 0.16));
}
function heatDamage(ship, gravity) {
  const b = gravity.nearest;
  if (b.kind !== 'star' && b.kind !== 'ember') return 0;
  const exposure = Math.max(0, 1 - gravity.altitude / thermalLimit(b));
  return (
    exposure * (b.kind === 'star' ? 19 : 7 + b.system.tier) * DT * (ship.installed.has('liner') ? 0.24 : 1)
  );
}
export function steer(ship, input, ref, tick) {
  let acceleration = 0;
  const manual = Number(!!input.right) - Number(!!input.left);
  const align = input.pro || input.retro;
  if (manual) {
    acceleration = manual * Math.min(RCS, Math.max(0, (MAX_SPIN - manual * ship.spin) / DT));
    ship.releaseDelay = 0.1;
  } else if (align) {
    const p = location(ref, tick),
      dx = ship.vx - p.vx,
      dy = ship.vy - p.vy;
    if (Math.hypot(dx, dy) > 0.12) {
      const goal = Math.atan2(dy, dx) + (input.retro ? Math.PI : 0);
      const delta = wrap(goal - ship.angle);
      const desired =
        Math.sign(delta) * Math.min(MAX_SPIN, Math.sqrt(2 * RCS * Math.abs(delta)), Math.abs(delta) * 5);
      acceleration = clamp((desired - ship.spin) / DT, -RCS, RCS);
    } else acceleration = clamp(-ship.spin / DT, -RCS, RCS);
    ship.releaseDelay = 0;
  } else {
    ship.releaseDelay = Math.max(0, ship.releaseDelay - DT);
    if (ship.stabilizer && ship.releaseDelay <= 0) acceleration = clamp(-ship.spin / DT, -RCS, RCS);
  }
  ship.rcs = acceleration / RCS;
  ship.spin += acceleration * DT;
  ship.angle = wrap(ship.angle + ship.spin * DT);
}

export class Game {
  constructor(seed, best = 0) {
    this.world = new Universe(seed);
    this.rng = randomFrom(seed ^ 0xe55ca9);
    this.system = this.world.system(0, 0);
    const base = this.system.bodies[1],
      moon = this.system.bodies[2];
    const normal = moon.phase;
    this.ship = {
      ...surfaceState(base, normal, 0),
      angle: normal,
      spin: 0,
      releaseDelay: 0,
      rcs: 0,
      power: 0,
      stabilizer: true,
      fuel: 100,
      hull: 100,
      landed: base,
      normal,
      installed: new Set(),
    };
    this.startPad = { body: base, normal };
    this.tick = 0;
    this.credits = 120;
    this.earned = 0;
    this.best = best;
    this.total = 0;
    this.sectors = new Set([this.system.key]);
    this.missionId = 0;
    this.fuelDebt = 0;
    this.log = [];
    this.signals = [];
    this.ended = '';
    this.lifted = false;
    this.ref = base;
    this.nearest = base;
    this.altitude = 0;
    this.lastRef = null;
    this.refChangedAt = -1000;
    this.lastContact = null;
    this.missions = [
      this.makeMission(moon, 'survey', 180),
      this.makeMission(this.system.bodies[4], 'land'),
      this.makeMission(this.system.bodies[3], 'survey'),
    ];
    this.target = this.missions[0];
  }
  get capacity() {
    return this.ship.installed.has('cell') ? 155 : 100;
  }
  get thrust() {
    return this.ship.installed.has('nozzle') ? 39 : 30;
  }
  get scanRange() {
    return this.ship.installed.has('array') ? 205 : 105;
  }
  get elapsed() {
    return this.tick * DT;
  }
  get dangerHeat() {
    const body = this.nearest;
    return (
      !this.ship.landed &&
      (body.kind === 'star' || body.kind === 'ember') &&
      this.altitude < thermalLimit(body)
    );
  }
  announce(head, detail, tone = 'mint', sound = '') {
    const message = { head, detail, tone, sound, tick: this.tick };
    this.signals.push(message);
    this.log.unshift(message);
    if (this.log.length > 12) this.log.pop();
  }
  makeMission(body, kind, fixedReward) {
    const id = ++this.missionId,
      tier = body.system.tier;
    const heat = body.kind === 'ember' || body.kind === 'star';
    const distance = Math.max(0, dist(this.ship, location(body, this.tick)) - body.radius - GEAR);
    const base = { survey: 130, land: 175, arc: 305 }[kind];
    const reward =
      fixedReward || 10 * Math.round(((base + distance * 0.035 + (heat ? 85 : 0)) * (1 + tier * 0.32)) / 10);
    const mission = {
      id,
      kind,
      body,
      name: body.name,
      reward,
      title: { land: 'Land on ', arc: 'Map ', survey: 'Survey ' }[kind] + body.name,
    };
    if (kind === 'arc')
      Object.assign(mission, { sweep: 0, angle: null, high: Math.round(body.radius * 1.1 + 20) });
    return mission;
  }
  makeTransit(system) {
    return {
      ...this.destination(system),
      id: ++this.missionId,
      title: 'Chart ' + system.name,
      reward: Math.round(350 + system.tier * 110 + dist(this.ship, system) * 0.025),
    };
  }
  place(body) {
    return { kind: 'place', body, name: body.name, title: 'Navigate to ' + body.name };
  }
  destination(system) {
    const origin = this.system;
    const beacon = {
      x: origin.x + 0.61 * (system.x - origin.x),
      y: origin.y + 0.61 * (system.y - origin.y),
      vx: 0,
      vy: 0,
    };
    return { kind: 'sector', system, beacon, name: system.name + ' relay', title: 'Reach ' + system.name };
  }
  instruction(target = this.target) {
    if (target.kind === 'sector') return 'Pass within ' + RELAY_RANGE + ' m of the arrival relay.';
    if (target.kind === 'survey') return 'Pass within ' + this.scanRange + ' m of the surface.';
    if (target.kind === 'arc') return 'Trace a 90° arc below ' + target.high + ' m.';
    if (target.kind === 'land') return 'Touch down to deliver the payload.';
    if (target.body.kind === 'star')
      return 'Pass within ' + Math.round(target.body.radius * 2.5) + ' m of the star.';
    return 'Touch down to reach this port.';
  }
  nextMission() {
    const i = this.missions.indexOf(this.target);
    this.select(this.missions[(i + 1) % this.missions.length]);
  }
  select(target) {
    if (this.target.kind === 'arc') this.target.angle = null;
    if (target.kind === 'place' && this.ship.landed === target.body) {
      this.target = this.missions[0];
      this.announce('Already at ' + target.name, 'Navigation restored to the active contract.');
      return;
    }
    this.target = target;
  }
  replaceMission(completed) {
    const idx = this.missions.indexOf(completed);
    const taken = this.missions.filter((m) => m !== completed);
    let replacement;
    if (this.total === 1 && completed.kind === 'survey' && completed.body.index === 2) {
      replacement = this.makeMission(this.system.bodies[1], 'land', 250);
    } else if (this.total % 4 === 3 && !taken.some((m) => m.kind === 'sector')) {
      const next = this.world.neighbours(this.system).filter((s) => s.tier >= this.system.tier);
      replacement = this.makeTransit(next[Math.floor(this.rng() * next.length)]);
    } else {
      let candidates = this.system.bodies.filter(
        (b) => b.index && b !== this.ship.landed && b !== completed.body && !taken.some((m) => m.body === b),
      );
      if (!candidates.length)
        candidates = this.system.bodies.filter(
          (b) => b.index && b !== this.ship.landed && b !== completed.body,
        );
      const body = candidates[Math.floor(this.rng() * candidates.length)];
      const type = this.rng();
      replacement = this.makeMission(
        body,
        this.total % 4 === 2 ? 'arc' : type < 0.48 ? 'land' : type < 0.84 ? 'survey' : 'arc',
      );
    }
    this.missions[idx] = replacement;
    return replacement;
  }
  complete(mission) {
    if (!mission.id) {
      this.target = this.missions[0];
      this.announce('Destination reached', 'Tracking ' + this.target.name + '.', 'mint', 'complete');
      return;
    }
    const repayment = Math.min(this.fuelDebt, mission.reward);
    this.total++;
    this.credits += mission.reward - repayment;
    this.earned += mission.reward;
    this.fuelDebt -= repayment;
    this.best = Math.max(this.best, this.earned);
    const next = this.replaceMission(mission);
    this.target = next;
    this.announce(
      'Contract complete  ·  +₡' + mission.reward,
      (repayment ? 'Fuel advance repaid. ' : '') + 'Next up · ' + next.title + '.',
      'mint',
      'complete',
    );
  }
  checkMission(touchedDown) {
    const m = this.target;
    if (m.kind === 'sector') {
      if (targetInfo(this.ship, m, this.tick).distance <= RELAY_RANGE) this.complete(m);
      return;
    }
    if (m.kind === 'arc') {
      const { p, distance } = targetInfo(this.ship, m, this.tick);
      if (this.ship.landed || distance > m.high) {
        m.angle = null;
        return;
      }
      const angle = Math.atan2(this.ship.y - p.y, this.ship.x - p.x);
      if (m.angle !== null) m.sweep += wrap(angle - m.angle);
      m.angle = angle;
      if (Math.abs(m.sweep) >= Math.PI / 2) this.complete(m);
    } else if (
      (m.kind === 'land' || m.kind === 'place') &&
      (touchedDown || this.ship.landed)?.id === m.body.id
    )
      this.complete(m);
    else if (m.kind === 'survey' && targetInfo(this.ship, m, this.tick).distance <= this.scanRange)
      this.complete(m);
    else if (
      m.kind === 'place' &&
      m.body.kind === 'star' &&
      targetInfo(this.ship, m, this.tick).distance < m.body.radius * 2.5
    )
      this.complete(m);
  }
  finish(reason) {
    if (this.ended) return;
    this.ended = reason;
    this.ship.power = 0;
    this.ship.rcs = 0;
    this.announce('Signal lost', reason, 'danger', 'loss');
  }
  updateEngine(held) {
    const s = this.ship;
    s.power = held && s.fuel > 0 ? Math.min(1, s.power + DT / 0.46) : 0;
    if (!s.power) return;
    const cost = (s.installed.has('nozzle') ? 1.65 : 1.5) * s.power * DT;
    if (cost > s.fuel) s.power *= s.fuel / cost;
    s.fuel = Math.max(0, s.fuel - cost);
    if (!s.fuel)
      this.announce('Main tank empty', 'RCS available. Coast to a port for fuel.', 'amber', 'notice');
  }
  stepPad(acceleration, gravity) {
    const s = this.ship,
      tick = this.tick;
    // The cradle can pivot 55 degrees either side of the surface normal.
    const pivot = wrap(s.angle - s.normal);
    if (Math.abs(pivot) > 0.96) {
      s.angle = wrap(s.normal + Math.sign(pivot) * 0.96);
      s.spin = 0;
    }
    const p0 = location(s.landed, tick),
      p1 = location(s.landed, tick + 1);
    const loadX = (p1.vx - p0.vx) / DT - gravity.ax,
      loadY = (p1.vy - p0.vy) / DT - gravity.ay;
    const support = loadX * Math.cos(s.normal) + loadY * Math.sin(s.normal);
    if (acceleration * Math.cos(s.angle - s.normal) <= Math.max(0.2, support + 0.35)) {
      Object.assign(s, surfaceState(s.landed, s.normal, tick + 1));
      return;
    }
    s.landed = null;
    if (!this.lifted) {
      this.announce('Liftoff confirmed', 'Release thrust to coast. Follow the amber target.', 'mint', 'lift');
      this.lifted = true;
    }
  }
  contact(hit) {
    const s = this.ship,
      { result, damage } = touchdown(s, hit);
    this.lastContact = { ...hit, result, at: this.tick + hit.u };
    if (result === 'FATAL') {
      s.hull = 0;
      this.finish('Impact on ' + hit.body.name + ' at ' + hit.speed.toFixed(1) + ' m/s.');
      return null;
    }
    s.hull -= damage;
    s.landed = hit.body;
    s.normal = hit.angle;
    s.angle = hit.angle;
    s.spin = 0;
    s.power = 0;
    s.rcs = 0;
    Object.assign(s, surfaceState(hit.body, hit.angle, this.tick + 1));
    const safe = result === 'SAFE';
    this.announce(
      (safe ? 'Touchdown on ' : 'Hard landing on ') + hit.body.name,
      safe
        ? hit.speed.toFixed(1) + ' m/s touchdown. Station services available.'
        : 'Hull at ' + Math.ceil(s.hull) + '%. Repairs available.',
      safe ? 'mint' : 'amber',
      'land',
    );
    return hit.body;
  }
  stepEnvironment(gravity) {
    const s = this.ship,
      b = gravity.nearest,
      damage = heatDamage(s, gravity);
    if (damage > 0) {
      s.hull = Math.max(0, s.hull - damage);
      if (!s.hull) this.finish('Thermal overload near ' + b.name + '.');
    } else if (
      !s.power &&
      s.installed.has('scoop') &&
      ['ocean', 'ice'].includes(b.kind) &&
      gravity.altitude < b.radius * 0.9
    ) {
      s.fuel = Math.min(this.capacity, s.fuel + 2.4 * DT);
    }
  }
  updateSector() {
    const s = this.ship,
      system = this.world.nearestSystem(s.x, s.y);
    if (system === this.system || dist(s, system) + 35 >= dist(s, this.system)) return;
    this.system = system;
    this.sectors.add(system.key);
    this.announce(
      'Entered ' + system.name,
      'Sector ' + sectorName(system) + ' · Stellar reference acquired.',
      'cyan',
      'notice',
    );
    this.missions = [
      this.makeMission(system.bodies[1], 'land'),
      this.makeMission(system.bodies[2], 'survey'),
      this.target.id ? this.target : this.makeMission(system.bodies[3], 'arc'),
    ];
  }
  tickFlight(input = {}) {
    if (this.ended) return;
    const s = this.ship,
      g = shipField(this.world, s, this.tick);
    steer(s, input, g.ref, this.tick);
    this.updateEngine(input.thrust);
    const acceleration = s.power * this.thrust;
    let landedNow = null;
    if (s.landed) this.stepPad(acceleration, g);
    if (!s.landed) {
      const hit = advance(
        this.world,
        s,
        this.tick,
        acceleration * Math.cos(s.angle),
        acceleration * Math.sin(s.angle),
        g,
      );
      if (hit) landedNow = this.contact(hit);
      else this.stepEnvironment(g);
    }
    this.tick++;
    const now = shipField(this.world, s, this.tick);
    if (this.ref !== now.ref) {
      this.lastRef = this.ref;
      this.refChangedAt = this.tick;
      this.ref = now.ref;
    }
    this.nearest = now.nearest;
    this.altitude = now.altitude;
    if (this.tick % 12 === 0) this.updateSector();
    if (!this.ended) this.checkMission(landedNow);
    if (this.tick % 180 === 0) {
      const retained = [
        this.startPad.body.system,
        ...[this.target, ...this.missions].map((t) => t.system || t.body.system),
      ];
      this.world.prune(this.tick, this.system, retained);
    }
  }
  get canAdvanceFuel() {
    return !this.fuelDebt && this.ship.fuel < 3 && this.credits < 12;
  }
  transact(action, id) {
    const s = this.ship;
    if (!s.landed || this.ended) return false;
    if (action === 'advance' && this.canAdvanceFuel) {
      s.fuel += 12;
      this.fuelDebt = 24;
      this.announce('Reserve fuel transferred', '₡24 due from your next contract.', 'amber', 'purchase');
    } else if (action === 'fuel' || action === 'repair') {
      const fuel = action === 'fuel',
        prop = fuel ? 'fuel' : 'hull',
        cap = fuel ? this.capacity : 100;
      const price = fuel ? 1 : 2,
        quantity = Math.min(cap - s[prop], Math.floor(this.credits / price));
      if (quantity <= 0.001) return false;
      this.credits -= Math.ceil(quantity * price - 0.00001);
      s[prop] = Math.min(cap, s[prop] + quantity);
      this.announce(
        fuel ? 'Propellant transferred' : 'Hull repaired',
        Math.round(s[prop]) + ' / ' + cap + (fuel ? ' fuel units.' : ' hull integrity.'),
        'mint',
        'purchase',
      );
    } else {
      const kit = UPGRADES[id];
      if (!kit) return false;
      if (
        action === 'buy' &&
        s.landed.shop.includes(id) &&
        !s.installed.has(id) &&
        this.credits >= kit.cost
      ) {
        s.installed.add(id);
        this.credits -= kit.cost;
      } else if (action === 'sell' && s.installed.has(id)) {
        s.installed.delete(id);
        this.credits += Math.floor(kit.cost * 0.65);
        s.fuel = Math.min(s.fuel, this.capacity);
      } else return false;
      this.announce(
        kit.name + (action === 'buy' ? ' installed' : ' sold'),
        'Balance ₡' + this.credits + '.',
        'mint',
        'purchase',
      );
    }
    return true;
  }
}

export function predict(game) {
  const ship = { ...game.ship },
    start = game.tick,
    end = start + HORIZON / DT;
  const world = game.world,
    ref = game.ref,
    target = game.target,
    points = [],
    marks = [];
  const radius = target.body ? target.body.radius + GEAR : 0;
  let impact = null,
    thermalLoss = null,
    closest = null;
  let previous = { x: ship.x, y: ship.y, target: targetPosition(target, start), at: start };
  function record(at, mark = false) {
    const r = location(ref, at);
    const p = {
      x: ship.x,
      y: ship.y,
      rx: ship.x - r.x,
      ry: ship.y - r.y,
      tick: at,
      seconds: (at - start) * DT,
    };
    points.push(p);
    if (mark) marks.push(p);
  }
  function trackPass(at, tp) {
    const dx = ship.x - previous.x,
      dy = ship.y - previous.y;
    const rx = previous.x - previous.target.x,
      ry = previous.y - previous.target.y;
    const drx = ship.x - tp.x - rx,
      dry = ship.y - tp.y - ry;
    const speed2 = drx * drx + dry * dry;
    const u = speed2 > 0 ? clamp(-(rx * drx + ry * dry) / speed2, 0, 1) : 0;
    const distance = Math.max(0, Math.hypot(rx + u * drx, ry + u * dry) - radius);
    if (!closest || distance < closest.distance) {
      closest = {
        x: previous.x + u * dx,
        y: previous.y + u * dy,
        distance,
        target: {
          x: previous.target.x + u * (tp.x - previous.target.x),
          y: previous.target.y + u * (tp.y - previous.target.y),
        },
        tick: previous.at + u * (at - previous.at),
      };
    }
    previous.x = ship.x;
    previous.y = ship.y;
    previous.at = at;
    previous.target = tp;
  }
  record(start);
  for (let tick = start + 1; tick <= end; tick++) {
    let at = tick;
    if (ship.landed) {
      if (tick % 6 !== 0 && tick !== end) continue;
      Object.assign(ship, surfaceState(ship.landed, ship.normal, tick));
    } else {
      steer(ship, {}, ref, tick - 1);
      const gravity = shipField(world, ship, tick - 1);
      const hit = advance(world, ship, tick - 1, 0, 0, gravity);
      if (hit) {
        at = tick - 1 + hit.u;
        impact = { ...hit, at, ...touchdown(ship, hit) };
      } else {
        ship.hull -= heatDamage(ship, gravity);
        if (ship.hull <= 0) thermalLoss = { x: ship.x, y: ship.y, tick, body: gravity.nearest };
      }
    }
    trackPass(at, targetPosition(target, at));
    const mark = tick % 360 === 0 || (tick % 120 === 0 && tick < start + 540);
    if (impact || thermalLoss || tick % 6 === 0 || tick === end) record(at, !impact && !thermalLoss && mark);
    if (impact || thermalLoss) break;
  }
  const beyondHorizon = closest && closest.tick >= end - 0.1;
  return { points, marks, impact, thermalLoss, closest, beyondHorizon, start, ref, target };
}
