// Missions: the main objective, side contracts from station job boards and the
// occasional distress call. A mission is a list of stages; each stage has a
// goal checked every frame against the ship.

import { Rng, hashSeed } from '../core/rng.js';
import { clamp, wrapAngle, TAU } from '../core/math.js';
import { fmtDistance, fmtLightYears } from '../core/format.js';
import { makeBody } from '../world/generator.js';
import { orbitElements } from '../sim/orbit.js';
import { mainMission } from './story.js';

export const MAX_SIDE = 3;

export class MissionLog {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.boards = new Map();
    this.mainIndex = 0;
    this.nextId = 1;
    this.wreckTaken = false;
  }

  begin() {
    this.addMain();
    this.populate(this.game.system);
  }

  get main() {
    return this.list.find((m) => m.main);
  }

  /** Main objective first, then side missions in the order accepted. */
  get active() {
    return this.list;
  }

  get sideCount() {
    return this.list.filter((m) => !m.main).length;
  }

  get(id) {
    return this.list.find((m) => m.id === id);
  }

  make(spec, main = false) {
    return { stage: 0, data: {}, progress: 0, main, id: `m${this.nextId++}`, ...spec };
  }

  addMain() {
    const mission = this.make(mainMission(this.game, this.mainIndex), true);
    this.list.unshift(mission);
    this.populate(this.game.system);
    this.game.events.emit('missionNew', { mission });
    if (mission.intro) this.game.events.emit('dialogue', { lines: mission.intro });
    return mission;
  }

  /** Where the current stage of a mission is, as a target specification. */
  stageTarget(mission) {
    const s = mission.stages[mission.stage];
    return { system: s.system, body: s.body, angle: s.angle, station: s.station, tail: s.goal === 'tail' };
  }

  /** "1.2 km" or "2 jumps · 24.1 ly". */
  distanceLabel(mission) {
    const game = this.game;
    const s = mission.stages[mission.stage];
    if (s.system !== game.systemId) {
      const ly = game.galaxy.distance(game.systemId, s.system);
      const route = game.galaxy.route(game.systemId, s.system, game.stats.range);
      const jumps = route ? `${route.length} jump${route.length > 1 ? 's' : ''} · ` : 'out of range · ';
      return jumps + fmtLightYears(ly);
    }
    const target = game.resolveSpec(this.stageTarget(mission));
    if (!target) return '';
    const m = game.ship.motion;
    const eph = game.cache.at(m.t);
    const p = game.targetState(target, m.t);
    return fmtDistance(Math.hypot(p.x - eph.x[m.ref] - m.x, p.y - eph.y[m.ref] - m.y));
  }

  /** Adds the derelicts, buoys and creatures the missions need. */
  populate(system) {
    const game = this.game;
    for (const mission of this.list) {
      for (const obj of mission.objects ?? []) {
        if (obj.system === system.id) this.spawn(system, obj);
      }
    }
    if (system.leviathan && !system.byId.has('leviathan')) {
      const host = system.body(system.leviathan);
      const rng = new Rng(hashSeed(game.seed, system.id, 'leviathan'));
      const body = makeBody({ id: 'leviathan', kind: 'leviathan', type: 'leviathan', name: 'Leviathan', parent: host.id, radius: 40, solid: false, landable: false });
      const r = host.radius * 1.55;
      // A true orbit, so that a ship which matches it stays beside it.
      body.rail = { r, phase: rng.range(0, TAU), n: Math.sqrt(host.mu / (r * r * r)) };
      system.addBody(body);
    }
  }

  spawn(system, obj) {
    if (system.byId.has(obj.id)) {
      system.body(obj.id).removed = false;
      return;
    }
    const parent = system.body(obj.parent);
    const rng = new Rng(hashSeed(this.game.seed, obj.id));
    const mu = parent.mu || system.bodies.filter((b) => b.kind === 'star').reduce((s, b) => s + b.mu, 0);
    let r = obj.radius ?? parent.radius * (obj.orbit ?? 2);
    if (parent.soi) r = Math.min(r, parent.soi * 0.55);
    const body = makeBody({ id: obj.id, kind: 'derelict', type: obj.style, name: obj.name, parent: parent.id, radius: 12, solid: false, landable: false });
    body.rail = { r, phase: rng.range(0, TAU), n: Math.sqrt(mu / (r * r * r)) };
    system.addBody(body);
  }

  // ------------------------------------------------------------- progress

  update(dt) {
    for (const mission of [...this.list]) this.check(mission, dt);
  }

  check(mission, dt) {
    const game = this.game;
    const s = mission.stages[mission.stage];
    if (s.system !== game.systemId) return;
    if (s.goal === 'arrive') {
      this.advance(mission);
      return;
    }
    const body = game.system.body(s.body);
    if (!body) return;
    const ship = game.ship;
    const m = ship.motion;
    const landed = game.landedBody;
    const data = mission.data;
    const eph = game.cache.at(m.t);
    const dx = eph.x[m.ref] + m.x - eph.x[body.index];
    const dy = eph.y[m.ref] + m.y - eph.y[body.index];
    const distance = Math.hypot(dx, dy);
    const offset = () => Math.abs(wrapAngle(ship.landed.angle - s.angle)) * body.radius;

    switch (s.goal) {
      case 'hop': {
        const flying = ship.mode === 'flying' && m.ref === body.index;
        if (flying && distance - body.radius > s.altitude) data.high = true;
        if (flying && !data.high) mission.progress = clamp((distance - body.radius) / s.altitude, 0, 1) * 0.5;
        if (data.high) mission.progress = 0.6;
        if (data.high && landed === body) this.advance(mission);
        break;
      }
      case 'land': {
        if (landed !== body) break;
        if (s.near && offset() > s.near) {
          data.off = offset();
          break;
        }
        if (s.pad && offset() < 90) data.pad = true;
        this.advance(mission);
        break;
      }
      case 'wait': {
        if (landed !== body) {
          data.wait = 0;
          mission.progress = 0;
          break;
        }
        if (s.near && offset() > s.near) {
          data.off = offset();
          break;
        }
        data.off = 0;
        data.wait = (data.wait ?? 0) + dt;
        mission.progress = clamp(data.wait / s.hold, 0, 1);
        if (data.wait >= s.hold) this.advance(mission);
        break;
      }
      case 'orbit': {
        let good = false;
        if (ship.mode === 'flying' && m.ref === body.index && !ship.thrusting) {
          const o = orbitElements(body.mu, m.x, m.y, m.vx, m.vy);
          const floor = Math.max(body.atmo?.top ?? body.radius, body.radius + (s.minAlt ?? 0));
          good = o.periapsis > floor && o.apoapsis < body.soi * 0.8 && o.e < 0.35;
          if (s.maxAlt) good = good && o.apoapsis < body.radius + s.maxAlt;
        }
        data.wait = good ? (data.wait ?? 0) + dt : Math.max(0, (data.wait ?? 0) - 2 * dt);
        mission.progress = clamp(data.wait / s.hold, 0, 1);
        data.inOrbit = good;
        if (data.wait >= s.hold) this.advance(mission);
        break;
      }
      case 'approach': {
        const vx = eph.vx[m.ref] + m.vx - eph.vx[body.index];
        const vy = eph.vy[m.ref] + m.vy - eph.vy[body.index];
        const rel = Math.hypot(vx, vy);
        const good = ship.mode === 'flying' && distance < s.radius && rel < s.speed;
        data.wait = good ? (data.wait ?? 0) + dt : 0;
        mission.progress = clamp(data.wait / s.hold, 0, 1);
        if (data.wait >= s.hold) this.advance(mission);
        break;
      }
      case 'flyby': {
        if (ship.mode === 'flying' && distance < s.radius) this.advance(mission);
        break;
      }
      case 'tail': {
        data.wait = inCometTail(game.system, body, eph, eph.x[m.ref] + m.x, eph.y[m.ref] + m.y) ? (data.wait ?? 0) + dt : data.wait ?? 0;
        mission.progress = clamp(data.wait / s.hold, 0, 1);
        if (data.wait >= s.hold) this.advance(mission);
        break;
      }
      default:
        break;
    }
  }

  advance(mission) {
    mission.stage++;
    const pad = mission.data.pad;
    mission.data = pad ? { pad } : {};
    mission.progress = 0;
    if (mission.stage >= mission.stages.length) {
      this.complete(mission);
    } else {
      this.populate(this.game.system);
      this.game.events.emit('missionStage', { mission });
      const lines = mission.stageLines?.[mission.stage];
      if (lines) this.game.events.emit('dialogue', { lines });
    }
  }

  complete(mission) {
    const game = this.game;
    const bonuses = [];
    if (mission.data.pad) bonuses.push({ label: 'Pad landing', amount: round10(mission.reward * 0.1) });
    if (game.assistBonus > 0) {
      bonuses.push({ label: 'Slingshot', amount: game.assistBonus });
      game.assistBonus = 0;
    }
    const total = mission.reward + bonuses.reduce((s, b) => s + b.amount, 0);
    game.earn(total);
    game.flightStats.missions++;
    const wasTarget = game.target?.type === 'mission' && game.target.id === mission.id;
    const index = this.list.indexOf(mission);
    this.list.splice(index, 1);
    // Mission objects disappear once their job is done.
    for (const obj of mission.objects ?? []) {
      const body = obj.system === game.systemId ? game.system.body(obj.id) : null;
      if (body && obj.temporary !== false) body.removed = true;
    }
    game.events.emit('missionComplete', { mission, total, bonuses });
    if (mission.outro) game.events.emit('dialogue', { lines: mission.outro });
    if (mission.main) {
      this.mainIndex++;
      const next = this.addMain();
      if (wasTarget) game.setTarget({ type: 'mission', id: next.id });
    } else if (wasTarget) {
      game.setTarget({ type: 'mission', id: (this.list[index] ?? this.main).id });
    }
  }

  abandon(id) {
    const mission = this.get(id);
    if (!mission || mission.main) return;
    this.list.splice(this.list.indexOf(mission), 1);
    for (const obj of mission.objects ?? []) {
      const body = obj.system === this.game.systemId ? this.game.system.body(obj.id) : null;
      if (body) body.removed = true;
    }
    if (this.game.target?.id === id) this.game.setTarget({ type: 'mission', id: this.main.id });
    this.game.events.emit('missionDropped', { mission });
  }

  onArrive(system) {
    const rng = new Rng(hashSeed(this.game.seed, 'distress', system.id, this.game.flightStats.jumps));
    if (system.tier >= 1 && rng.chance(0.3) && this.sideCount < MAX_SIDE) this.distressCall(rng);
  }

  distressCall(rng) {
    const offer = this.rescueOffer(rng, null);
    if (!offer) return;
    offer.title = `Mayday: ${offer.title}`;
    offer.reward = round10(offer.reward * 1.25);
    const mission = this.make(offer);
    this.list.push(mission);
    this.populate(this.game.system);
    this.game.events.emit('missionNew', { mission, distress: true });
    this.game.events.emit('dialogue', { lines: [{ who: 'juniper', text: `Distress call: ${offer.brief} It’s on your mission list if you want it.` }] });
  }

  // ----------------------------------------------------------- job boards

  /** Offers at the station on `body`. New ones are posted after each job done. */
  board(body) {
    const game = this.game;
    const key = `${game.systemId}:${body.id}:${game.flightStats.missions}`;
    if (!this.boards.has(key)) {
      const rng = new Rng(hashSeed(game.seed, 'board', key));
      const count = 3 + (game.system.tier >= 2 ? 1 : 0);
      const offers = [];
      const kinds = rng.shuffle(['courier', 'courier', 'sample', 'orbit', 'flyby', 'salvage', 'rescue', 'comet', 'song', 'interstellar']);
      const wreck = this.wreckOffer(rng);
      if (wreck) offers.push(wreck);
      for (const kind of kinds) {
        if (offers.length >= count) break;
        const offer = this[`${kind}Offer`](rng, body);
        if (offer && !offers.some((o) => o.title === offer.title) && !this.list.some((m) => m.title === offer.title)) offers.push(offer);
      }
      this.boards.set(key, offers);
    }
    return this.boards.get(key);
  }

  accept(body, index) {
    const offers = this.board(body);
    const offer = offers[index];
    if (!offer || this.sideCount >= MAX_SIDE) return null;
    offers.splice(index, 1);
    if (offer.kind === 'wreck') this.wreckTaken = true;
    const mission = this.make(offer);
    this.list.push(mission);
    this.populate(this.game.system);
    this.game.events.emit('missionNew', { mission });
    this.game.setTarget({ type: 'mission', id: mission.id });
    return mission;
  }

  /** Pay scales with distance, sector and the dangers at the far end. */
  price(base, systemId, bodyId, origin) {
    const game = this.game;
    const system = game.galaxy.system(systemId);
    let pay = base;
    if (systemId !== game.systemId) pay += game.galaxy.distance(game.systemId, systemId) * 70;
    else if (bodyId && origin) {
      const t = game.ship.motion.t;
      const eph = game.queryCache.at(t);
      const b = system.body(bodyId);
      if (b) pay += Math.hypot(eph.x[b.index] - eph.x[origin.index], eph.y[b.index] - eph.y[origin.index]) * 0.025;
    }
    pay *= 1 + 0.6 * system.tier;
    pay *= riskFactor(system, system.body(bodyId));
    return round10(pay);
  }

  courierOffer(rng, origin) {
    const system = this.game.system;
    const stations = system.bodies.filter((b) => b.station?.offers.length && b !== origin);
    if (!stations.length) return null;
    const dest = rng.pick(stations);
    const cargo = rng.pick(['a crate of seedlings', 'spare valves', 'two bags of mail', 'a sleeping cat in a box', 'fuel cell parts', 'a small piano', 'vaccines', 'a very long baguette']);
    return {
      kind: 'courier',
      title: `Parcel to ${dest.station.name}`,
      giver: 'station',
      brief: `Deliver ${cargo} to ${dest.station.name} on ${dest.kind === 'station' ? 'orbit' : dest.name}.`,
      reward: this.price(280, system.id, dest.id, origin),
      stages: [{ goal: 'land', system: system.id, body: dest.id, angle: dest.kind === 'station' ? undefined : dest.station.padAngle, station: true, pad: true, text: `Land at ${dest.station.name}` }],
    };
  }

  interstellarOffer(rng) {
    const game = this.game;
    const near = game.galaxy.neighbours(game.systemId, game.stats.range + 4);
    if (!near.length || (game.systemId === '0:0' && game.missions.mainIndex < 4)) return null;
    const hop = rng.pick(near.slice(0, 6));
    const system = game.galaxy.system(hop.id);
    const stations = system.bodies.filter((b) => b.station);
    if (!stations.length) return null;
    const dest = rng.pick(stations);
    return {
      kind: 'courier',
      title: `Long haul to ${system.name}`,
      giver: 'station',
      brief: `Carry sealed freight to ${dest.station.name} in the ${system.name} system.`,
      reward: this.price(600, system.id, dest.id, null),
      stages: [{ goal: 'land', system: system.id, body: dest.id, angle: dest.kind === 'station' ? undefined : dest.station.padAngle, station: true, pad: true, text: `Land at ${dest.station.name}` }],
    };
  }

  sampleOffer(rng, origin) {
    const system = this.game.system;
    const worlds = system.bodies.filter((b) => b.landable && ['planet', 'moon', 'asteroid'].includes(b.kind) && b !== origin);
    if (!worlds.length) return null;
    const dest = rng.pick(worlds);
    const what = dest.kind === 'asteroid' ? 'drill an ore core from' : 'collect soil from';
    return {
      kind: 'sample',
      title: `Samples from ${dest.name}`,
      giver: 'station',
      brief: `Land anywhere on ${dest.name} and ${what} it.`,
      reward: this.price(dest.kind === 'asteroid' ? 520 : 300, system.id, dest.id, origin),
      stages: [{ goal: 'wait', system: system.id, body: dest.id, hold: 3, text: `Land on ${dest.name} and wait` }],
    };
  }

  orbitOffer(rng, origin) {
    const system = this.game.system;
    const worlds = system.bodies.filter((b) => ['planet', 'moon'].includes(b.kind) && b !== origin);
    if (!worlds.length) return null;
    const dest = rng.pick(worlds);
    return {
      kind: 'orbit',
      title: `Map ${dest.name}`,
      giver: 'station',
      brief: `Hold a stable orbit around ${dest.name} while the mapper runs.`,
      reward: this.price(340, system.id, dest.id, origin),
      stages: [{ goal: 'orbit', system: system.id, body: dest.id, minAlt: 30, hold: 10, text: `Hold an orbit around ${dest.name}` }],
    };
  }

  flybyOffer(rng, origin) {
    const system = this.game.system;
    const sights = system.bodies.filter((b) => (b.type === 'gas' && b.kind === 'planet') || b.kind === 'comet' || (b.kind === 'star' && b.type !== 'blackhole'));
    if (!sights.length) return null;
    const dest = rng.pick(sights);
    const radius = dest.kind === 'star' ? (dest.heat?.radius ?? dest.radius * 2) * 0.92 : dest.kind === 'comet' ? 200 : dest.radius * 1.45;
    const verb = dest.kind === 'star' ? 'Measure the corona of' : dest.kind === 'comet' ? 'Photograph' : 'Photograph the storms of';
    return {
      kind: 'flyby',
      title: `${dest.kind === 'star' ? 'Sun' : 'Sky'} photo: ${dest.name}`,
      giver: 'station',
      brief: `${verb} ${dest.name}: pass within ${fmtDistance(radius - dest.radius)} of it.`,
      reward: this.price(dest.kind === 'star' ? 560 : 320, system.id, dest.id, origin),
      stages: [{ goal: 'flyby', system: system.id, body: dest.id, radius, text: `Pass close to ${dest.name}` }],
    };
  }

  salvageOffer(rng, origin) {
    const system = this.game.system;
    const planets = system.bodies.filter((b) => b.kind === 'planet' && b.type !== 'heavy');
    if (!planets.length) return null;
    const host = rng.pick(planets);
    const id = `wreck-${this.nextId}-${rng.int(100, 999)}`;
    const thing = rng.pick(['a lost cargo pod', 'a dead satellite', 'a weather probe', 'a lifeboat (empty, probably)']);
    return {
      kind: 'salvage',
      title: `Salvage near ${host.name}`,
      giver: 'station',
      brief: `Recover ${thing} circling ${host.name}. Match its speed gently.`,
      reward: this.price(460, system.id, host.id, origin),
      objects: [{ system: system.id, id, kind: 'derelict', style: 'pod', name: 'Salvage', parent: host.id, orbit: rng.range(1.7, 2.4) }],
      stages: [{ goal: 'approach', system: system.id, body: id, radius: 40, speed: 12, hold: 2, text: 'Match speed with the salvage' }],
    };
  }

  rescueOffer(rng, origin) {
    const system = this.game.system;
    const moons = system.bodies.filter((b) => b.landable && ['moon', 'asteroid'].includes(b.kind) && b !== origin);
    const stations = system.bodies.filter((b) => b.station?.offers.includes('jobs'));
    const home = origin ?? rng.pick(stations.length ? stations : system.bodies.filter((b) => b.station));
    if (!moons.length || !home) return null;
    const site = rng.pick(moons);
    const angle = rng.range(-Math.PI, Math.PI);
    const who = rng.pick(['a tinkerer', 'a geologist', 'a poet', 'a lost tourist', 'a goat farmer', 'a mapmaker']);
    return {
      kind: 'rescue',
      title: `Stranded on ${site.name}`,
      giver: 'station',
      brief: `${who[0].toUpperCase()}${who.slice(1)} is stranded on ${site.name}. Bring them to ${home.station.name}.`,
      reward: this.price(560, system.id, site.id, home),
      stages: [
        { goal: 'land', system: system.id, body: site.id, angle, beacon: true, near: 110, text: `Land at the beacon on ${site.name}` },
        { goal: 'land', system: system.id, body: home.id, angle: home.kind === 'station' ? undefined : home.station.padAngle, station: true, pad: true, text: `Return to ${home.station.name}` },
      ],
      stageLines: { 1: [{ who: 'station', text: 'Oh thank the stars. I packed one sandwich. One.' }] },
    };
  }

  cometOffer(rng) {
    const system = this.game.system;
    const comet = system.bodies.find((b) => b.kind === 'comet');
    if (!comet) return null;
    return {
      kind: 'comet',
      title: `Ice from ${comet.name}`,
      giver: 'station',
      brief: `Fly through the tail of ${comet.name} and scoop up its ice.`,
      reward: this.price(520, system.id, comet.id, null),
      stages: [{ goal: 'tail', system: system.id, body: comet.id, hold: 5, text: 'Fly through the comet tail' }],
    };
  }

  songOffer() {
    const system = this.game.system;
    if (!system.leviathan) return null;
    this.populate(system);
    const host = system.body(system.leviathan);
    return {
      kind: 'song',
      title: 'Record the Leviathan',
      giver: 'station',
      brief: `Something sings above ${host.name}. Drift alongside it, gently, and record.`,
      reward: this.price(1100, system.id, host.id, null),
      stages: [{ goal: 'approach', system: system.id, body: 'leviathan', radius: 140, speed: 22, hold: 6, text: 'Drift beside the Leviathan' }],
      outro: [{ who: 'juniper', text: 'I played it on the dock speakers. Three short, one long. Even the whale knows.' }],
    };
  }

  /** The ship lost in the previous run drifts somewhere in this one. */
  wreckOffer(rng) {
    const game = this.game;
    const wreck = game.save.wreck;
    if (!wreck || this.wreckTaken || game.systemId !== '0:0') return null;
    const system = game.system;
    const host = system.body(rng.pick(['ember', 'bellwether']));
    const id = 'oldship';
    return {
      kind: 'wreck',
      title: `The wreck of the ${wreck.name}`,
      giver: 'juniper',
      brief: `A ship called ${wreck.name} drifts above ${host.name}. Last log: “${wreck.cause}”. Recover its box.`,
      reward: this.price(600, system.id, host.id, system.body('hearth')),
      objects: [{ system: system.id, id, kind: 'derelict', style: 'wreck', name: `Wreck of ${wreck.name}`, parent: host.id, orbit: 1.9 }],
      stages: [{ goal: 'approach', system: system.id, body: id, radius: 40, speed: 12, hold: 2, text: 'Recover the black box' }],
      outro: [{ who: 'tink', text: 'Black box recovered. The last entry reads: “Tell the next one to slow down.”' }],
    };
  }
}

function riskFactor(system, body) {
  let f = 1;
  if (system.starType === 'blackhole' || system.starType === 'neutron') f *= 1.45;
  if (!body) return f;
  if (body.type === 'heavy') f *= 1.35;
  if (body.type === 'lava' || body.kind === 'star') f *= 1.25;
  const parent = body.parent ? system.body(body.parent) : null;
  if (body.radBelt || parent?.radBelt) f *= 1.3;
  if (body.rings || parent?.rings) f *= 1.15;
  return f;
}

const round10 = (v) => Math.round(v / 10) * 10;

/** How far down the tail that is. */
const TAIL_AIM = 400;

/**
 * Where to head to be well inside a comet's tail: a point some way down-sun of
 * it, with the velocity of something that stays there as the tail swings round.
 */
export function cometTailPoint(comet, eph, out = {}) {
  const i = comet.index;
  const d = Math.hypot(eph.x[i], eph.y[i]) || 1;
  const ux = eph.x[i] / d;
  const uy = eph.y[i] / d;
  const radial = eph.vx[i] * ux + eph.vy[i] * uy;
  const swing = TAIL_AIM / d;
  out.x = eph.x[i] + ux * TAIL_AIM;
  out.y = eph.y[i] + uy * TAIL_AIM;
  out.vx = eph.vx[i] + (eph.vx[i] - radial * ux) * swing;
  out.vy = eph.vy[i] + (eph.vy[i] - radial * uy) * swing;
  return out;
}

/** A comet's tail streams away from the star. */
export function inCometTail(system, comet, eph, x, y) {
  const cx = eph.x[comet.index];
  const cy = eph.y[comet.index];
  const d = Math.hypot(cx, cy) || 1;
  const ux = cx / d;
  const uy = cy / d;
  const along = (x - cx) * ux + (y - cy) * uy;
  const across = Math.abs((x - cx) * -uy + (y - cy) * ux);
  const length = comet.tail ?? 1500;
  return along > 0 && along < length && across < 50 + along * 0.12;
}
