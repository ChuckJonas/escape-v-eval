/**
 * Missions: what the player is paid to do, where, and how completion is judged.
 *
 * Kinds
 *   deliver    land on a body (planet, moon or station)
 *   survey     pass close to a body (1.2 to 3.2 of its radii) without landing
 *   orbit      settle into a bound orbit 0.2 to 0.9 radii above a body for 20 s
 *   slingshot  pass through another body's sphere of influence, then land on the target
 *   retrieve   capture a derelict: match its velocity within 25 km for 1.5 s (needs a grapple)
 *   gate       take the outbound gate (used for main objectives)
 *
 * Missions never time out and never fail, so the player is never punished by the clock.
 */

import { ECONOMY } from '../core/config.js';
import { RNG, hashSeed } from '../core/rng.js';
import { KIND } from '../sim/system.js';

export const KIND_INFO = {
  deliver: { title: 'Deliver', kindMult: 1.0 },
  survey: { title: 'Survey', kindMult: 0.9 },
  orbit: { title: 'Orbit', kindMult: 1.3 },
  slingshot: { title: 'Slingshot', kindMult: 1.6 },
  retrieve: { title: 'Retrieve', kindMult: 1.4 },
  gate: { title: 'Gate', kindMult: 1.0 },
};

const ORBIT_HOLD_S = 20;
const RETRIEVE_RANGE_KM = 25;
const RETRIEVE_SPEED = 6;
const RETRIEVE_HOLD_S = 1.5;

/** Money for a mission. Grows with the sector and with distance, and carries a risk premium. */
export function rewardFor(kind, sector, distanceKm, danger) {
  const distanceScale = Math.min(2.2, Math.max(0.6, 0.6 + distanceKm / 40000));
  const sectorScale = 1 + ECONOMY.SECTOR_GROWTH * sector;
  const risk = 1 + 0.5 * danger;
  const raw = ECONOMY.MISSION_BASE * sectorScale * distanceScale * risk * KIND_INFO[kind].kindMult;
  return Math.round(raw / 10) * 10;
}

/**
 * Create the missions a station offers. Deterministic per run, sector and station.
 * @param {number} runSeed
 * @param {import('../sim/system.js').StarSystem} system
 * @param {number} stationIndex  body index of the station (or landable body) offering them
 * @param {boolean} grapple      whether the ship can do retrieval
 * @param {Float64Array} bodyState  body states at the offer time (for distances)
 */
export function offersAt(runSeed, system, stationIndex, grapple, bodyState) {
  const rng = new RNG(hashSeed(runSeed, 'offers', system.index, stationIndex));
  const bodies = system.bodies;
  const targets = bodies
    .map((b, i) => ({ b, i }))
    .filter(({ b, i }) => i !== stationIndex && (b.landable || b.kind === KIND.DERELICT || b.kind === KIND.PLANET || b.kind === KIND.GASGIANT));
  const landable = targets.filter(({ b }) => b.landable);
  const planets = targets.filter(({ b }) => b.kind === KIND.PLANET || b.kind === KIND.GASGIANT);
  const derelicts = targets.filter(({ b }) => b.kind === KIND.DERELICT);
  const offers = [];
  const count = system.index === 0 ? 2 : rng.int(3, 4);
  const kinds = [];
  for (let k = 0; k < count; k++) {
    const options = [['deliver', 4], ['survey', 3], ['orbit', 2]];
    if (system.index >= 1 && planets.length >= 2) options.push(['slingshot', 2]);
    if (grapple && derelicts.length) options.push(['retrieve', 2]);
    if (system.index === 0) options.splice(1, 1); // sector 0: no surveys before the tutorial
    kinds.push(rng.weighted(options));
  }
  for (const kind of kinds) {
    let pool = kind === 'retrieve' ? derelicts : kind === 'survey' || kind === 'orbit' ? planets : landable;
    if (!pool.length) pool = landable;
    if (!pool.length) continue;
    const pick = rng.pick(pool);
    const target = pick.i;
    const body = bodies[target];
    const station = bodies[stationIndex];
    const distance = distanceBetween(bodyState, stationIndex, target);
    let assist = null;
    if (kind === 'slingshot') {
      const others = planets.filter(({ i }) => i !== target);
      if (!others.length) continue;
      assist = rng.pick(others).i;
    }
    const reward = rewardFor(kind, system.index, distance, system.danger);
    offers.push({
      id: `o${system.index}-${stationIndex}-${offers.length}`,
      kind,
      sector: system.index,
      target,
      assist,
      reward,
      main: false,
      title: missionTitle(kind, body, assist !== null ? bodies[assist] : null),
      text: missionText(kind, body, station, assist !== null ? bodies[assist] : null),
      origin: station.name,
    });
  }
  return offers;
}

/** Distance between two bodies in a body-state buffer (km), used for pricing. */
function distanceBetween(bodyState, a, b) {
  return Math.hypot(bodyState[4 * a] - bodyState[4 * b], bodyState[4 * a + 1] - bodyState[4 * b + 1]);
}

function missionTitle(kind, body, assist) {
  switch (kind) {
    case 'deliver':
      return `Deliver a crate to ${body.name}`;
    case 'survey':
      return `Survey ${body.name}`;
    case 'orbit':
      return `Hold orbit around ${body.name}`;
    case 'slingshot':
      return `Slingshot ${assist.name} to ${body.name}`;
    case 'retrieve':
      return `Retrieve ${body.name}`;
    default:
      return 'Reach the gate';
  }
}

function missionText(kind, body, station, assist) {
  switch (kind) {
    case 'deliver':
      return `Land on ${body.name} and drop the crate. Shipped from ${station.name}.`;
    case 'survey':
      return `Fly past ${body.name} at a safe distance and log its surface.`;
    case 'orbit':
      return `Settle into a stable orbit 0.2 to 0.9 radii above ${body.name} and hold it for ${ORBIT_HOLD_S} seconds.`;
    case 'slingshot':
      return `Use ${assist.name}'s gravity to bend your course, then land on ${body.name}.`;
    case 'retrieve':
      return `Match speed with ${body.name} and hold it with the grapple for ${RETRIEVE_HOLD_S} s.`;
    default:
      return 'Fly through the outbound gate.';
  }
}

/**
 * Advance a mission's progress for one physics step.
 * Returns true when the mission is complete.
 * @param {object} m        mission (progress is stored on m.progress)
 * @param {object} ctx      { system, flight, ship, bodies, h, events }
 */
export function advanceMission(m, ctx) {
  const { system, ship, bodies, h } = ctx;
  const p = m.progress;
  if (m.kind === 'gate') return false; // completed by gate events in the game loop

  if (m.kind === 'deliver') {
    return ctx.events.some((e) => e.type === 'land' && e.body === m.target);
  }

  if (m.kind === 'slingshot') {
    if (!p.assist && m.assist !== null) {
      const o = 4 * m.assist;
      const d = Math.hypot(ship.x - bodies[o], ship.y - bodies[o + 1]);
      if (d < system.bodies[m.assist].soi) p.assist = true;
    }
    return p.assist && ctx.events.some((e) => e.type === 'land' && e.body === m.target);
  }

  const body = system.bodies[m.target];
  const o = 4 * m.target;
  if (m.kind === 'survey') {
    if (ship.landed || ship.dead) return false;
    const d = Math.hypot(ship.x - bodies[o], ship.y - bodies[o + 1]);
    return d > 1.2 * body.radius && d < 3.2 * body.radius;
  }

  if (m.kind === 'orbit') {
    if (ship.landed || ship.dead || ship.ref !== m.target) {
      p.timer = 0;
      return false;
    }
    const dx = ship.x - bodies[o];
    const dy = ship.y - bodies[o + 1];
    const r = Math.hypot(dx, dy);
    const vx = ship.vx - bodies[o + 2];
    const vy = ship.vy - bodies[o + 3];
    const energy = 0.5 * (vx * vx + vy * vy) - body.mu / r;
    const altitude = r - body.radius;
    const bound = energy < 0;
    // The band stays inside the planet's sphere of influence (2.1 radii from its centre).
    const band = altitude > 0.2 * body.radius && altitude < 0.9 * body.radius;
    p.timer = bound && band ? p.timer + h : 0;
    return p.timer >= ORBIT_HOLD_S;
  }

  if (m.kind === 'retrieve') {
    const dx = ship.x - bodies[o];
    const dy = ship.y - bodies[o + 1];
    const dist = Math.hypot(dx, dy);
    const rvx = ship.vx - bodies[o + 2];
    const rvy = ship.vy - bodies[o + 3];
    const close = dist < RETRIEVE_RANGE_KM && Math.hypot(rvx, rvy) < RETRIEVE_SPEED;
    p.timer = close ? p.timer + h : 0;
    return p.timer >= RETRIEVE_HOLD_S;
  }
  return false;
}

export { ORBIT_HOLD_S };
