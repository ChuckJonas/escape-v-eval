// Mission generation, targets and completion rules.
import { TAU, makeRng, hashSeed, wrapAngle, hypot } from '../util.js';
import { SHIP_R, RENDEZVOUS_DIST, RENDEZVOUS_SPEED } from '../config.js';
import { CHATTER, ECHOES, AFTER_MAIN } from './story.js';
import { ringOf, hexDistance, NEIGHBOURS, cellId, systemName } from '../world/generate.js';

const BASE_REWARD = { hop: 260, deliver: 320, orbit: 320, rescue: 560, flyby: 420, salvage: 440, comet: 700, echo: 900 };
const ORBIT_HOLD = 6;
let nextId = 1;

/** Can the current ship land here and leave again? */
export const canLand = (b, perf) => b.landable && perf.thrust > b.g * 1.5;

function hazardOf(sys, i) {
  const b = sys.bodies[i], parent = b.parent >= 0 ? sys.bodies[b.parent] : null;
  if (parent?.rad && b.orbitR < parent.rad.r) return 'radiation';
  if (!b.isStar && !b.isMoon && b.orbitR < sys.heat.r * 0.9) return 'heat';
  return null;
}

function make(game, sys, kind, extra) {
  const m = { id: nextId++, kind, sysId: sys.id, stage: 0, hold: 0, main: false, ...extra };
  const risk = (m.body !== undefined && hazardOf(sys, m.body) ? 1.6 : 1)
    * (m.body !== undefined && sys.bodies[m.body].g > 20 ? 1.3 : 1)
    * (kind === 'flyby' && (sys.bodies[m.body].isStar || sys.bodies[m.body].rad) ? 1.6 : 1);
  let dist = 0;
  if (sys === game.sys && m.body !== undefined) {
    const p = sys.body(m.body, game.ship.t);
    dist = hypot(p.x - game.ship.x, p.y - game.ship.y);
  }
  const jumps = hexDistance(game.sys, sys);
  m.reward ??= Math.round((BASE_REWARD[kind] * (1 + 0.7 * sys.ring) * risk * (1 + 0.5 * jumps) + dist * 0.025) / 10) * 10;
  return m;
}

const rockyBodies = (sys, game) => sys.bodies.filter((b) => !b.isStar && canLand(b, game.perf));

function addPod(sys, rng, name, kind, parent, orbitR) {
  const mu = parent >= 0 ? sys.bodies[parent].mu : sys.muTotal;
  const o = { id: `${kind}${nextId}-${rng.int(0, 1e6)}`, kind, name, parent, orbitR, phase: rng.range(0, TAU), n: Math.sqrt(mu / orbitR ** 3) };
  sys.objects.push(o);
  return o;
}

/** A random contract in `sys`. `avoid` is a body index not to pick (where the player stands). */
export function randomMission(game, sys, rng, avoid = -1, kinds = null) {
  // Irradiated moons are only offered to ships that can survive there.
  const lands = rockyBodies(sys, game).filter((b) => b.index !== avoid && (hazardOf(sys, b.index) !== 'radiation' || game.perf.radFactor < 1));
  const stations = lands.filter((b) => b.station);
  const safe = lands.filter((b) => !hazardOf(sys, b.index));
  const pickBody = (list) => (safe.length && rng.chance(0.75) ? rng.pick(safe.filter((b) => list.includes(b))) : null) || rng.pick(list);
  const orbitable = sys.bodies.filter((b) => !b.isStar && b.index !== avoid);
  const comet = sys.objects.find((o) => o.kind === 'comet');
  const options = [];
  if (lands.length) options.push('hop', 'hop', 'rescue');
  if (stations.length) options.push('deliver', 'deliver', 'deliver');
  if (orbitable.length) options.push('orbit', 'orbit');
  options.push('flyby');
  if (sys.belts.some((b) => b.parent < 0)) options.push('salvage');
  if (comet) options.push('comet');
  const kind = rng.pick(kinds ? options.filter((k) => kinds.includes(k)) : options) || 'flyby';

  const extra = {};
  if (kind === 'hop') {
    const b = pickBody(lands);
    extra.body = b.index; extra.site = rng.range(-Math.PI, Math.PI);
    extra.title = `Survey ${b.name}`; extra.brief = `Land at the beacon on ${b.name}.`;
  } else if (kind === 'deliver') {
    const b = pickBody(stations);
    extra.body = b.index;
    extra.title = `Delivery to ${b.name}`; extra.brief = `Land on ${b.name}.`;
  } else if (kind === 'orbit') {
    const b = rng.pick(orbitable);
    extra.body = b.index;
    extra.title = `Orbit ${b.name}`; extra.brief = `Hold a stable orbit around ${b.name}.`;
  } else if (kind === 'flyby') {
    const giants = orbitable.filter((b) => b.type === 'gas');
    const b = giants.length && rng.chance(0.75) ? rng.pick(giants) : sys.bodies[0];
    extra.body = b.index;
    extra.alt = Math.round(b.isStar ? sys.heat.r * 0.76 - b.R : b.R * 0.45 + b.atmo);
    extra.title = `Scan ${b.name}`; extra.brief = `Pass within ${extra.alt} m of ${b.name}${b.isStar ? ' (hot!)' : ''}.`;
  } else if (kind === 'rescue') {
    const hosts = sys.bodies.filter((b) => !b.isStar && (game.perf.radFactor < 1 || (!b.rad && hazardOf(sys, b.index) !== 'radiation')));
    const host = rng.pick(hosts.length ? hosts : sys.bodies.filter((b) => !b.isStar));
    const o = addPod(sys, rng, 'Escape pod', 'pod', host.index, Math.max(host.R * 1.55, host.R + host.atmo + 70));
    const drops = stations.length ? stations : lands.length ? lands : rockyBodies(sys, game);
    if (!drops.length) return randomMission(game, sys, rng, avoid, ['flyby']);
    extra.object = o.id; extra.drop = rng.pick(drops).index;
    extra.title = `Rescue near ${host.name}`; extra.brief = `Match speed with the pod, then land it on ${sys.bodies[extra.drop].name}.`;
  } else if (kind === 'salvage') {
    const belt = sys.belts.find((b) => b.parent < 0);
    const o = addPod(sys, rng, 'Lost cargo', 'cargo', -1, belt.r + rng.range(-60, 60));
    extra.object = o.id;
    extra.title = 'Belt salvage'; extra.brief = 'Match speed with the cargo in the asteroid belt.';
  } else {
    extra.object = comet.id;
    extra.title = `Sample ${comet.name}`; extra.brief = 'Match speed with the comet.';
  }
  extra.line = rng.pick(CHATTER[kind]);
  return make(game, sys, kind, extra);
}

/** The system holding echo number n (ring n; ring 0 is home). Fixed per run. */
export function echoCell(seed, n) {
  if (n === 0) return { q: 0, r: 0 };
  const rng = makeRng(hashSeed(seed, 'echo'));
  let q = 0, r = 0;
  for (let i = 0; i < n; i++) {
    const out = NEIGHBOURS.filter(([dq, dr]) => ringOf(q + dq, r + dr) === i + 1);
    const [dq, dr] = rng.pick(out);
    q += dq; r += dr;
  }
  return { q, r };
}

function echoMission(game, n) {
  const c = echoCell(game.seed, n), sys = game.system(c.q, c.r);
  const rng = makeRng(hashSeed(game.seed, 'echo-pod', n));
  const hosts = sys.bodies.filter((b) => !b.isStar);
  const host = n === 0 ? sys.bodies.find((b) => b.name === 'Bellows') : n === 3
    ? sys.bodies[0] : rng.pick(hosts);
  const orbitR = n === 0 ? 1460 : n === 3 ? Math.max(sys.heat.r * 0.85, 1100) : Math.max(host.R * 2, host.R + host.atmo + 90);
  const name = n === 3 ? 'Vera-V' : 'Echo recorder';
  const o = addPod(sys, rng, name, n === 3 ? 'probe' : 'echo', host.isStar ? -1 : host.index, orbitR);
  return make(game, sys, 'echo', {
    object: o.id, echo: n, title: n === 3 ? 'Catch Vera-V' : `Echo ${n + 1} of 4`,
    brief: `Match speed with the ${name.toLowerCase()} in ${sys.name}.`,
    reward: [800, 1800, 3000, 8000][n],
    line: n === 0 ? 'Old signal near Bellows. Go and have a listen.' : `The trail leads to ${sys.name}. Set a course.`,
  });
}

/** The next main objective: a short scripted opening, then contracts and the Vera story. */
export function nextMain(game) {
  const n = game.mainCount, sys = game.sys;
  const rng = makeRng(hashSeed(game.seed, 'main', n));
  let m;
  const harbor = () => sys.bodies.findIndex((b) => b.name === 'Harbor');
  if (n === 0) {
    m = make(game, sys, 'hop', { body: harbor(), site: -Math.PI / 2 + 0.5, title: 'Shakedown hop', brief: 'Lift off, fly to the beacon, land gently.', reward: 250, line: 'Just round the curve. Gently.' });
  } else if (n === 1 && sys.id === '0,0') {
    m = make(game, sys, 'deliver', { body: sys.bodies.findIndex((b) => b.name === 'Pip'), title: 'Parcel for Pip', brief: 'Fly to Harbor\'s moon Pip and land.', reward: 400, line: 'Follow the amber marker.' });
  } else if (n === 2 && sys.id === '0,0') {
    m = make(game, sys, 'orbit', { body: harbor(), title: 'First orbit', brief: 'Hold a stable orbit around Harbor.', reward: 450, line: 'Sideways is the trick.' });
  } else {
    const next = game.echoes;
    const reachable = next === 0 || game.perf.jumpRing >= next;
    if (next < 4 && reachable && n >= 3 + next * 2) m = echoMission(game, next);
    else {
      let where = sys;
      if (game.perf.jumpRing > 0 && rng.chance(0.4)) {
        const near = NEIGHBOURS.map(([dq, dr]) => ({ q: sys.q + dq, r: sys.r + dr }))
          .filter((c) => ringOf(c.q, c.r) <= game.perf.jumpRing);
        if (near.length) { const c = rng.pick(near); where = game.system(c.q, c.r); }
      }
      const standing = where === sys && game.ship.landed ? game.ship.landed.body : -1;
      m = randomMission(game, where, rng, standing);
      if (where !== sys) m.title = `${m.title} · ${systemName(game.seed, where.q, where.r)}`;
    }
  }
  m.main = true;
  return m;
}

export function arrivalLines(game, m) {
  if (m.kind === 'echo') return ECHOES[m.echo];
  if (m.main && game.mainCount <= 3) return AFTER_MAIN[game.mainCount - 1] || [];
  return [];
}

/** Two-body orbit elements of the ship around a body. */
export function orbitElements(ship, index) {
  const b = ship.sys.bodies[index], r = ship.relative(index);
  const energy = (r.speed * r.speed) / 2 - b.mu / r.d;
  const h = r.d * r.vt;
  const e = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (b.mu * b.mu)));
  const p = (h * h) / b.mu;
  const periapsis = p / (1 + e);
  const apoapsis = energy < 0 ? p / Math.max(1e-6, 1 - e) : Infinity;
  const stable = energy < 0 && periapsis > b.R + b.atmo + SHIP_R + 4 && apoapsis < b.soiIn * 1.15;
  return { energy, e, periapsis, apoapsis, stable, escape: energy >= 0 };
}

/**
 * Advance one mission. Returns 'done', 'stage' or null.
 * dtSim is game seconds.
 */
export function updateMission(game, m, dtSim) {
  if (m.sysId !== game.sys.id) return null;
  const ship = game.ship, sys = game.sys;
  const landedOn = ship.landed?.body;
  if (m.kind === 'deliver') return landedOn === m.body ? 'done' : null;
  if (m.kind === 'hop') {
    if (landedOn !== m.body) return null;
    const miss = Math.abs(wrapAngle(ship.landed.angle - m.site)) * sys.bodies[m.body].R;
    return miss < 45 ? 'done' : null;
  }
  if (m.kind === 'orbit') {
    const ok = !ship.landed && ship.dom === m.body && orbitElements(ship, m.body).stable && ship.power === 0;
    m.hold = ok ? m.hold + dtSim : 0;
    return m.hold >= ORBIT_HOLD ? 'done' : null;
  }
  if (m.kind === 'flyby') {
    const b = sys.body(m.body, ship.t);
    return hypot(ship.x - b.x, ship.y - b.y) < sys.bodies[m.body].R + m.alt ? 'done' : null;
  }
  if (m.kind === 'rescue' && m.stage === 1) return landedOn === m.drop ? 'done' : null;
  const o = sys.objects.find((x) => x.id === m.object);
  if (!o || ship.landed) return null;
  const s = sys.objectAt(o, ship.t);
  const close = hypot(s.x - ship.x, s.y - ship.y) < RENDEZVOUS_DIST && hypot(s.vx - ship.vx, s.vy - ship.vy) < RENDEZVOUS_SPEED;
  m.hold = close ? m.hold + dtSim : 0;
  if (m.hold < 1.5) return null;
  if (m.kind === 'rescue') { m.stage = 1; m.hold = 0; sys.objects.splice(sys.objects.indexOf(o), 1); return 'stage'; }
  if (o.kind !== 'comet') sys.objects.splice(sys.objects.indexOf(o), 1);
  return 'done';
}

export function missionHoldFraction(m) {
  return m.hold / (m.kind === 'orbit' ? ORBIT_HOLD : 1.5);
}

export { cellId };
