// The main objective: a short flying school, then the Long Signal, a chain of
// chapters that leads outward ring by ring, and endless frontier work after it.
//
// The call "V V V" is the old radio test signal. Sixty years ago the survey
// ship Vesper followed it out and never came back.

import { HOME, ringRadius, slotsIn } from '../world/galaxy.js';
import { UPGRADES } from './upgrades.js';
import { Rng, hashSeed } from '../core/rng.js';

export const SPEAKERS = {
  juniper: { name: 'Juniper', role: 'Dispatch', color: '#ffb454' },
  tink: { name: 'TINK', role: 'Ship computer', color: '#62d9ff' },
  gus: { name: 'Gus', role: 'Tow drone', color: '#c9a46a' },
  ada: { name: 'Capt. Ada Vance', role: 'Vesper', color: '#c7a6ff' },
  station: { name: 'Station', role: '', color: '#7fe0a0' },
};

const say = (who, ...lines) => lines.map((text) => ({ who, text }));

/** Builds the n-th main mission. Call with the live game. */
export function mainMission(game, n) {
  if (n < TUTORIAL.length) return TUTORIAL[n](game);
  const chapter = n - TUTORIAL.length;
  if (chapter < CHAPTERS.length) return CHAPTERS[chapter](game);
  return frontier(game, chapter - CHAPTERS.length);
}

const padOf = (game, systemId, bodyId) => game.galaxy.system(systemId).body(bodyId).station?.padAngle ?? Math.PI / 2;

const TUTORIAL = [
  (game) => ({
    kind: 'hop',
    title: 'Test hop',
    giver: 'juniper',
    brief: 'Lift off, climb above 80 m, and set down on Hearth again.',
    reward: 150,
    stages: [{ goal: 'hop', system: HOME, body: 'hearth', angle: padOf(game, HOME, 'hearth'), station: true, altitude: 80, text: 'Climb above 80 m, then land' }],
    intro: say('juniper', `Morning, ${game.shipName}. New ship, new pilot. Let's not break either.`, 'Go up, then set her back down on her legs. Slowly.'),
    outro: say('juniper', 'Textbook. A short textbook.', 'Pip Relay is waiting on a parcel. The amber arrow shows where to burn.'),
  }),
  (game) => ({
    kind: 'deliver',
    title: 'Parcel for Pip',
    giver: 'juniper',
    brief: 'Take the parcel to Pip Relay, on Hearth’s moon.',
    reward: 350,
    stages: [{ goal: 'land', system: HOME, body: 'pip', angle: padOf(game, HOME, 'pip'), station: true, text: 'Land on Pip' }],
    outro: say('juniper', 'Pip says thanks, and that you fly better than the last courier.', 'Now get me a survey from orbit. Orbit is falling and missing: go sideways, fast.'),
  }),
  () => ({
    kind: 'orbit',
    title: 'Orbital survey',
    giver: 'juniper',
    brief: 'Put the ship into orbit around Hearth and let the survey run.',
    reward: 400,
    stages: [{ goal: 'orbit', system: HOME, body: 'hearth', minAlt: 50, hold: 8, text: 'Hold an orbit around Hearth' }],
    outro: say('juniper', 'See? Falling and missing.', 'Ember Yard needs relay coils. Ember keeps moving, so trust the arrow: it aims where it will be.'),
  }),
  (game) => ({
    kind: 'deliver',
    title: 'Relay coils',
    giver: 'juniper',
    brief: 'Deliver the coils to Ember Yard on the planet Ember.',
    reward: 700,
    stages: [{ goal: 'land', system: HOME, body: 'ember', angle: padOf(game, HOME, 'ember'), station: true, pad: true, text: 'Land at Ember Yard' }],
    outro: say(
      'juniper',
      'Those coils were for their big dish. They’ve picked something up.',
      'Three short and one long, over and over. V… V… V…',
      'That’s the old test call. Nobody has used it since the Vesper, sixty years ago.',
    ),
  }),
];

/**
 * A system that matches `accept`, in ring `ring` or, if that ring has none, the
 * next one out that does, so the briefing is always true. Of those, one in the
 * direction the player has already been heading.
 */
export function pickSystem(game, ring, accept = () => true, salt = 0) {
  const rng = new Rng(hashSeed(game.seed, 'story', ring, salt));
  const here = game.galaxy.cell(game.systemId);
  const heading = ringRadius(here.ring) < 1 ? rng.range(-Math.PI, Math.PI) : Math.atan2(here.y, here.x);
  const off = (id) => {
    const c = game.galaxy.cell(id);
    const d = Math.atan2(c.y, c.x) - heading;
    return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
  };
  let matches = [];
  for (let r = ring; !matches.length; r++) {
    const slots = Array.from({ length: slotsIn(r) }, (_, s) => `${r}:${s}`).sort((a, b) => off(a) - off(b));
    matches = slots.filter((id) => accept(game.galaxy.system(id)));
  }
  // Prefer somewhere the ship can reach now or with the next drive.
  const drives = UPGRADES.drive.levels;
  const range = drives[Math.min(game.levels.drive + 1, drives.length - 1)].range;
  return matches.find((id) => game.galaxy.route(game.systemId, id, range)) ?? matches[0];
}

/** A body to hang a mission object around: a planet, or the star if none. */
function hostPlanet(system, rng, pred = () => true) {
  const planets = system.bodies.filter((b) => b.kind === 'planet' && pred(b));
  return planets.length ? rng.pick(planets) : system.bodies.find((b) => b.kind === 'star');
}

const CHAPTERS = [
  (game) => {
    const id = pickSystem(game, 1, () => true, 'ch1');
    const system = game.galaxy.system(id);
    const rng = new Rng(hashSeed(game.seed, 'ch1'));
    const host = hostPlanet(system, rng, (b) => b.type !== 'heavy');
    return {
      kind: 'story',
      title: 'The Long Signal I',
      giver: 'juniper',
      brief: `The Vesper left a relay buoy circling ${host.name} in the ${system.name} system. Pull its log.`,
      reward: 1200,
      objects: [{ system: id, id: 'buoy', kind: 'derelict', style: 'buoy', name: 'Vesper buoy', parent: host.id, orbit: 2.1 }],
      stages: [{ goal: 'approach', system: id, body: 'buoy', radius: 45, speed: 12, hold: 2, text: 'Match speed with the buoy' }],
      intro: say(
        'juniper',
        `${system.name} is one jump out. Fuel up, then burn outward past the jump ring until your path escapes.`,
        'Leave through the gold arc and the jump costs half the fuel.',
      ),
      outro: say(
        'ada',
        'Vesper log, day nine. Buoy’s away. If you’re hearing this, we kept going.',
        'The call isn’t ours. It’s ahead of us.',
      ),
    };
  },
  (game) => {
    const hasSolid = (s) => s.bodies.some((b) => b.kind === 'moon');
    const id = pickSystem(game, 2, hasSolid, 'ch2');
    const system = game.galaxy.system(id);
    const rng = new Rng(hashSeed(game.seed, 'ch2'));
    const moons = system.bodies.filter((b) => b.kind === 'moon');
    const site = moons.length ? rng.pick(moons) : hostPlanet(system, rng);
    const angle = rng.range(-Math.PI, Math.PI);
    return {
      kind: 'story',
      title: 'The Long Signal II',
      giver: 'juniper',
      brief: `A crash beacon is blinking on ${site.name}, ${system.name} system. Recover the black box.`,
      reward: 2200,
      stages: [{ goal: 'wait', system: id, body: site.id, angle, beacon: true, near: 90, hold: 4, text: 'Land by the beacon and wait' }],
      intro: say('juniper', 'The buoy points further out. Better drives are sold at shipyards, if you need one.'),
      outro: say('ada', 'Day forty. Cracked the probe on a hard landing. Nobody hurt, everybody embarrassed.', 'We hear it too: V, V, V. Somebody is tuning a radio.'),
    };
  },
  (game) => {
    const id = pickSystem(game, 3, (s) => s.starType === 'binary', 'ch3');
    const system = game.galaxy.system(id);
    const planets = system.bodies.filter((b) => b.kind === 'planet');
    const r = planets.length > 1 ? (planets[0].rail.r + planets[1].rail.r) / 2 : planets[0].rail.r * 1.3;
    return {
      kind: 'story',
      title: 'The Long Signal III',
      giver: 'juniper',
      brief: `The Vesper dropped a fuel pod between the suns of ${system.name}. Catch up with it.`,
      reward: 3600,
      objects: [{ system: id, id: 'pod', kind: 'derelict', style: 'pod', name: 'Vesper pod', parent: system.bodies[0].id, radius: r }],
      stages: [{ goal: 'approach', system: id, body: 'pod', radius: 45, speed: 14, hold: 2, text: 'Match speed with the pod' }],
      outro: say('ada', 'Day seventy-seven. Two suns, so every shadow has a friend. Dropped the spare pod to climb faster.', 'The call is louder. It comes from somewhere very heavy.'),
    };
  },
  (game) => {
    const id = pickSystem(game, 4, (s) => s.starType === 'neutron', 'ch4');
    const system = game.galaxy.system(id);
    return {
      kind: 'story',
      title: 'The Long Signal IV',
      giver: 'juniper',
      brief: `The Vesper’s antenna is circling the pulsar at ${system.name}. Mind the beams.`,
      reward: 5400,
      objects: [{ system: id, id: 'antenna', kind: 'derelict', style: 'antenna', name: 'Vesper antenna', parent: system.bodies[0].id, radius: 2600 }],
      stages: [{ goal: 'approach', system: id, body: 'antenna', radius: 50, speed: 15, hold: 2, text: 'Reach the antenna' }],
      intro: say('juniper', 'A pulsar sweeps two beams like a lighthouse. Don’t go there without Lead lining.'),
      outro: say('ada', 'Day one hundred and two. We count the sweeps now. Nobody sleeps much.', 'Found the bearing. The source sits by a black hole. Going in. If anyone follows: bring coffee.'),
    };
  },
  (game) => {
    const id = pickSystem(game, 5, (s) => s.starType === 'blackhole', 'ch5');
    const system = game.galaxy.system(id);
    return {
      kind: 'story',
      title: 'The Long Signal V',
      giver: 'juniper',
      brief: `The Vesper is still there, circling the black hole at ${system.name}. Bring her crew home.`,
      reward: 12000,
      objects: [{ system: id, id: 'vesper', kind: 'derelict', style: 'vesper', name: 'Vesper', parent: system.bodies[0].id, radius: 2300 }],
      stages: [{ goal: 'approach', system: id, body: 'vesper', radius: 60, speed: 14, hold: 3, text: 'Dock with the Vesper' }],
      intro: say('juniper', 'A black hole. Keep well outside the glowing disk, and keep your speed up.'),
      outro: [
        ...say('ada', 'You’re late. By our clock it’s been forty minutes.'),
        ...say('juniper', 'Captain… it’s been sixty years.'),
        ...say('ada', 'Then you owe me sixty years of news. Start with whether anyone fixed the coffee.'),
        ...say('juniper', 'Nobody fixed the coffee.'),
        ...say('ada', 'And the call? Never ours. It was already here, and it’s still going. Shall we?'),
      ],
    };
  },
];

/** After the story: Ada's expeditions, further out every time. */
function frontier(game, n) {
  const ring = 6 + Math.floor(n / 2);
  const rng = new Rng(hashSeed(game.seed, 'frontier', n));
  const id = pickSystem(game, ring, () => true, `f${n}`);
  const system = game.galaxy.system(id);
  const host = hostPlanet(system, rng, (b) => b.type !== 'heavy');
  const heavy = system.bodies.filter((b) => b.kind === 'planet' && b.type === 'heavy');
  const reward = 4000 + ring * 900;
  if (n % 2 === 0 || !heavy.length) {
    return {
      kind: 'frontier',
      title: `Follow the call ${n + 1}`,
      giver: 'ada',
      brief: `Plant a listening post by ${host.name} in ${system.name} and tune it to the call.`,
      reward,
      objects: [{ system: id, id: `post${n}`, kind: 'derelict', style: 'buoy', name: 'Listening post', parent: host.id, orbit: 2.3 }],
      stages: [{ goal: 'approach', system: id, body: `post${n}`, radius: 45, speed: 14, hold: 2, text: 'Tune the listening post' }],
      outro: say('ada', 'Louder here. It’s not a message, I think. More like someone humming.'),
    };
  }
  const target = rng.pick(heavy);
  return {
    kind: 'frontier',
    title: `Follow the call ${n + 1}`,
    giver: 'ada',
    brief: `The call echoes off ${target.name}, a heavy world in ${system.name}. Set down a microphone.`,
    reward: Math.round(reward * 1.4),
    stages: [{ goal: 'wait', system: id, body: target.id, angle: rng.range(-Math.PI, Math.PI), beacon: true, near: 140, hold: 4, text: 'Land the microphone and wait' }],
    outro: say('ada', 'Good ears. Whoever is calling is patient. So are we.'),
  };
}
