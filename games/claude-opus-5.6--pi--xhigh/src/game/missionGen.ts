import { clamp } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import { personName } from '../gen/names.ts';
import { clearAltitude } from '../nav/director.ts';
import { surfaceGravity, type Body } from '../sim/body.ts';
import type { StarSystem } from '../sim/system.ts';
import type { Universe } from '../sim/universe.ts';
import type { Mission, MissionKind, MissionStep } from './missions.ts';

/** Pay grows by half of the home rate with every danger tier. */
export function payFactor(tier: number): number {
  return 1 + 0.5 * tier;
}

interface Parcel {
  label: string;
  mass: number;
  brief: string;
  thanks: string;
}

const PARCELS: readonly Parcel[] = [
  { label: 'a birthday cake', mass: 0.4, brief: 'It says “this side up” on all six sides.', thanks: 'It leans, but so do I. Wonderful!' },
  { label: 'two crates of soup', mass: 1.6, brief: 'The canteen has been out for a week. People are being polite, and that is a bad sign.', thanks: 'Soup! The politeness is over. Bless you.' },
  { label: 'a grand piano', mass: 3, brief: 'Heavy. Please do not play it.', thanks: 'Someone played it. I can tell. It is fine.' },
  { label: 'a box of loose screws', mass: 1.2, brief: 'They belong to something. We will find out what when it falls over.', thanks: 'So that is where they went. Everybody away from the crane!' },
  { label: 'a sealed envelope', mass: 0.1, brief: 'Signature required. Curiosity not required.', thanks: 'Signed. You did not look? You looked.' },
  { label: 'greenhouse soil', mass: 2.4, brief: 'Real dirt, from a real field. Do not tell the ship it is only dirt.', thanks: 'Smell that. That is a tomato, in a few months.' },
  { label: 'spare antenna parts', mass: 1, brief: 'Their radio is down. This is the last thing they said, more or less.', thanks: 'Can you hear us now? Good. Everything is on fire. Joking.' },
  { label: 'a very old clock', mass: 0.8, brief: 'It is right twice a day. The owner says those are the best parts of the day.', thanks: 'Still ticking. Still wrong. Perfect.' },
  { label: 'medical supplies', mass: 0.6, brief: 'Nothing dramatic, says the clinic, in a dramatic voice.', thanks: 'The clinic thanks you. So does somebody’s knee.' },
  { label: 'a crate of paperbacks', mass: 1.8, brief: 'All the same detective novel. The last page is missing in every copy.', thanks: 'No last page? Now we can argue for years. Great.' },
];

const RESCUES: ReadonlyArray<{ who: string; brief: string; thanks: string }> = [
  { who: 'a stranded surveyor', brief: 'Parked on the one soft patch. The rover is now part of the geology.', thanks: 'Solid ground, with a bar on it. You are my favourite person.' },
  { who: 'a geologist with too many rocks', brief: 'Says the rocks are essential. All of them. You will have to talk about that on the way.', thanks: 'You saved me and most of the rocks!' },
  { who: 'a honeymoon couple', brief: 'They wanted a quiet place. It is very quiet. They would now like to leave.', thanks: 'We had a lovely time. We are never doing it again.' },
  { who: 'a choir of six', brief: 'Tour bus trouble. They are keeping warm by singing. Hurry, please.', thanks: 'We wrote you a song. It is long. Sit down.' },
];

/** How much trouble a body is, from 0 (harmless) to 4. */
export function bodyRisk(body: Body, system: StarSystem): number {
  let risk = 0;
  const g = surfaceGravity(body);
  if (body.landable && g > 14) risk += g > 20 ? 2 : 1;
  if (body.surfaceHeat > 0) risk += 1;
  if (body.kind === 'derelict' || body.kind === 'comet') risk += 1;
  if (body.kind === 'blackhole' || body.kind === 'pulsar') risk += 2;
  if (body.kind === 'star') risk += 1;
  if (system.flare || system.beams) risk += 1;
  if (system.belts.length > 0) risk += 0.5;
  return risk;
}

function riskPips(universe: Universe, bodies: Body[]): number {
  const system = universe.systemOf(bodies[0]!);
  const worst = Math.max(...bodies.map((b) => bodyRisk(b, universe.systemOf(b))));
  return clamp(Math.round(1 + system.tier * 0.5 + worst), 1, 5);
}

function distanceBetween(universe: Universe, a: Body, b: Body, step: number): number {
  const sa = universe.systemOf(a);
  const sb = universe.systemOf(b);
  return Math.hypot(sa.bodyX(a, step) - sb.bodyX(b, step), sa.bodyY(a, step) - sb.bodyY(b, step));
}

/** Pay for flying a route: a base fee, the distance, and danger money. */
function payFor(universe: Universe, stops: Body[], step: number, risk: number, factor: number): number {
  let distance = 0;
  for (let i = 1; i < stops.length; i++) distance += distanceBetween(universe, stops[i - 1]!, stops[i]!, step);
  const tier = universe.systemOf(stops[stops.length - 1]!).tier;
  const pay = (110 + distance * 0.055 + 55 * (risk - 1)) * factor * payFactor(tier);
  return Math.round(pay / 10) * 10;
}

/** Altitude band for orbits: generous over small bodies, and always above the air. */
export function orbitCeiling(body: Body): number {
  const free = body.influence * 0.7 - body.radius;
  // Stay clear of whatever circles the body, too.
  const lowestMoon = Math.min(Infinity, ...body.children.map((m) => m.orbit!.a - m.influence - body.radius));
  const belt = body.radiation ? body.radiation.inner - body.radius - 8 : Infinity;
  return Math.round(Math.min(clearAltitude(body) + 40 + body.radius * 0.55, free, lowestMoon, belt) / 5) * 5;
}

/** Altitude limit for a daring but survivable pass. */
export function flybyCeiling(body: Body): number {
  if (body.star) return Math.round((body.star.heatRadius * 1.12 - body.radius) / 10) * 10;
  const belt = body.radiation ? body.radiation.inner - body.radius - 8 : Infinity;
  return Math.round(Math.min(clearAltitude(body) + body.radius * 0.35, belt) / 5) * 5;
}

/**
 * Makes one contract at a port, or by radio when `origin` is null.
 * Returns null when the system has nothing suitable for this roll.
 */
export function makeContract(
  universe: Universe, system: StarSystem, origin: Body | null, step: number, seed: string,
): Mission | null {
  const rng = new Rng(universe.seed, system.id, origin?.index ?? 'radio', seed);
  const others = system.bodies.filter((b) => b !== origin && !b.star);
  const landable = others.filter((b) => b.landable && b.kind !== 'derelict' && surfaceGravity(b) < 20);
  const wild = landable.filter((b) => !b.port);
  const heavy = others.filter((b) => b.terrain === 'iron');
  const round = others.filter((b) => (b.kind === 'planet' || b.kind === 'giant' || b.kind === 'moon'));
  const derelicts = others.filter((b) => b.kind === 'derelict');
  const ports = system.bodies.filter((b) => b.port);
  const start = origin ?? system.gateway;
  const home = origin ?? rng.pick(ports);

  const kind = rng.weighted<MissionKind>([
    ['parcel', origin ? 5 : 0],
    ['express', origin ? 3 : 0],
    ['longhaul', origin && system.tier > 0 ? 1.2 : 0],
    ['rescue', wild.length > 0 ? 3 : 0],
    ['survey', 2.5],
    ['flyby', 1.6],
    ['salvage', derelicts.length > 0 ? 2.5 : 0],
    ['assist', 1.5],
    ['tour', 1.4],
  ]);
  const base = {
    id: `${system.id}:${origin?.index ?? 'r'}:${seed}`,
    kind,
    client: personName(rng),
    current: 0, rush: null, cargo: null, acceptedAt: 0, progress: 0,
  } satisfies Partial<Mission>;

  const finish = (
    stops: Body[], steps: MissionStep[], factor: number,
    words: { title: string; brief: string; thanks: string }, extra: Partial<Mission> = {},
  ): Mission => {
    const risk = riskPips(universe, stops);
    return {
      ...base, ...words, steps, risk,
      reward: payFor(universe, [start, ...stops], step, risk, factor),
      ...extra,
    };
  };

  switch (kind) {
    case 'parcel':
    case 'express': {
      if (landable.length === 0) return null;
      const useHeavy = heavy.length > 0 && rng.chance(0.3);
      const to = rng.pick(useHeavy ? heavy : landable);
      const parcel = rng.pick(PARCELS);
      const cargo = { mass: parcel.mass, fromStep: 0, label: parcel.label };
      const mission = finish(
        [to], [{ kind: 'land', bodyId: to.id }], kind === 'express' ? 1.1 : 1,
        { title: `Bring ${parcel.label} to ${to.name}`, brief: parcel.brief, thanks: parcel.thanks }, { cargo },
      );
      if (kind === 'express') {
        const distance = distanceBetween(universe, start, to, step);
        mission.title = `Express: ${parcel.label} to ${to.name}`;
        mission.rush = {
          seconds: Math.round((45 + 9 * Math.sqrt(distance / 10)) / 5) * 5,
          bonus: Math.round((mission.reward * 0.7) / 10) * 10,
        };
      }
      return mission;
    }
    case 'longhaul': {
      const neighbours = universe.neighbours(system);
      const to = rng.pick(neighbours).gateway;
      const toSystem = universe.systemOf(to);
      return finish(
        [to], [{ kind: 'land', bodyId: to.id }], 0.75,
        {
          title: `Long haul to ${to.name}, ${toSystem.name}`,
          brief: 'A registered crate for another star. The stamp alone cost more than your boots.',
          thanks: 'All this way for us? It is only socks. Good socks, though.',
        },
        { cargo: { mass: 1.5, fromStep: 0, label: 'a registered crate' } },
      );
    }
    case 'rescue': {
      const from = rng.pick(wild);
      const who = rng.pick(RESCUES);
      return finish(
        [from, home], [{ kind: 'land', bodyId: from.id }, { kind: 'land', bodyId: home.id }], 0.95,
        { title: `Pick up ${who.who} on ${from.name}`, brief: who.brief, thanks: who.thanks },
        { cargo: { mass: 0.5, fromStep: 1, label: who.who } },
      );
    }
    case 'survey': {
      const body = rng.pick(round);
      return finish(
        [body], [{ kind: 'orbit', bodyId: body.id, maxAltitude: orbitCeiling(body) }], 1.05,
        {
          title: `Map ${body.name} from orbit`,
          brief: `Once around, low and steady. The atlas shows ${body.name} as a potato. We have doubts.`,
          thanks: 'Beautiful data. It is a potato after all.',
        },
      );
    }
    case 'flyby': {
      const star = system.stars[0]!;
      const giants = round.filter((b) => b.kind === 'giant');
      const body = rng.pick([star, ...giants, rng.pick(round)]);
      return finish(
        [body], [{ kind: 'flyby', bodyId: body.id, maxAltitude: flybyCeiling(body) }], body.star ? 1.3 : 0.95,
        {
          title: `Photograph ${body.name} up close`,
          brief: 'For the cover of a magazine. They want it to fill the frame. Try not to be in the next issue.',
          thanks: 'You can see the pores! Do planets have pores? Never mind. Printed.',
        },
      );
    }
    case 'salvage': {
      const wreck = rng.pick(derelicts);
      return finish(
        [wreck, home], [{ kind: 'land', bodyId: wreck.id }, { kind: 'land', bodyId: home.id }], 1.15,
        {
          title: `Recover the log of the ${wreck.name}`,
          brief: 'It has drifted there for years. Touch down gently. It is mostly rust and habit by now.',
          thanks: 'The last entry says “be right back”. Well. Thank you.',
        },
        { cargo: { mass: 1.2, fromStep: 1, label: 'a flight recorder' } },
      );
    }
    case 'assist': {
      const heavyweights = round.filter((b) => b.kind !== 'moon').sort((a, b) => b.mu - a.mu).slice(0, 2);
      const body = rng.pick(heavyweights);
      // A pass turns the ship around the planet, so the planet's own speed is what there is to win.
      const pace = Math.sqrt(system.mu / body.orbit!.a);
      const gain = Math.max(15, Math.round((pace * (body.kind === 'giant' ? 0.45 : 0.25)) / 5) * 5);
      return finish(
        [body], [{ kind: 'assist', bodyId: body.id, gain }], 1.2,
        {
          title: `Slingshot past ${body.name}: +${gain} m/s`,
          brief: 'The Kepler Society pays for speed you did not burn for. Pass behind the planet, engine off.',
          thanks: 'The Society rose from its chairs. Some of us are ninety. It was a moment.',
        },
        { client: 'The Kepler Society' },
      );
    }
    case 'tour': {
      const sight = rng.pick(round);
      const stop = rng.pick(landable);
      if (!stop || stop === sight) return null;
      return finish(
        [sight, stop],
        [
          { kind: 'flyby', bodyId: sight.id, maxAltitude: flybyCeiling(sight) },
          { kind: 'land', bodyId: stop.id },
        ],
        1.05,
        {
          title: `Show a guest ${sight.name}, then ${stop.name}`,
          brief: 'Window seat, please. They have brought a hat and a small dog. The dog has also brought a hat.',
          thanks: 'Five stars. I counted them. The dog was sick once, with great dignity.',
        },
        { cargo: { mass: 0.3, fromStep: 0, label: 'a guest and a dog' } },
      );
    }
    case 'main':
      return null;
  }
}
