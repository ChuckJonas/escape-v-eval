import { Rng } from '../core/rng.ts';
import { surfaceGravity, type Body } from '../sim/body.ts';
import type { StarSystem } from '../sim/system.ts';
import type { Universe } from '../sim/universe.ts';
import { flybyCeiling, orbitCeiling, payFactor } from './missionGen.ts';
import type { Mission, MissionStep } from './missions.ts';

/** Where the run stands in the main story. */
export interface CampaignState {
  /** Main missions handed out so far. */
  chapter: number;
  /** Notes by E. V. found so far, in this run and the ones before. */
  notes: number;
  /** After the address in this system is found, the next mission leads to another star. */
  addressFound: boolean;
}

export function newCampaign(notesFound: number): CampaignState {
  return { chapter: 0, notes: notesFound, addressFound: false };
}

/** For a pilot who leaves a star before the story there is over: the next chapter is a voyage. */
export function skipAhead(state: CampaignState): void {
  state.chapter = Math.max(state.chapter, 2);
  state.addressFound = true;
}

/** Danger money for a star, by what waits there. */
const ARCHETYPE_PAY: Partial<Record<StarSystem['archetype'], number>> = {
  binary: 1.1, flare: 1.15, redgiant: 1.15, ironworks: 1.1, pulsar: 1.3, blackhole: 1.45,
};

/** Pay for carrying the letter to a star. */
export function voyagePay(system: StarSystem): number {
  const pay = 520 * payFactor(system.tier) * (ARCHETYPE_PAY[system.archetype] ?? 1);
  return Math.round(pay / 10) * 10;
}

/** Neighbouring stars that lead outward, the most promising first. */
export function outwardStars(universe: Universe, from: StarSystem, visited: ReadonlySet<string>): StarSystem[] {
  const fresh = universe.neighbours(from).filter((s) => !visited.has(s.id));
  const distance = (s: StarSystem) => Math.hypot(s.x - from.x, s.y - from.y);
  // One tier up is the natural way on. Among those, take the closest.
  const rank = (s: StarSystem) => Math.abs(s.tier - from.tier - 1) * 30000 + distance(s);
  return fresh.sort((a, b) => rank(a) - rank(b));
}

/** The next main mission. There is always one. */
export function nextMainMission(
  universe: Universe, system: StarSystem, state: CampaignState, visited: ReadonlySet<string>,
): Mission {
  const chapter = state.chapter++;
  const make = (part: Partial<Mission> & Pick<Mission, 'title' | 'brief' | 'thanks' | 'steps' | 'reward'>): Mission => ({
    id: `main:${chapter}`, kind: 'main', client: 'Postal Union', current: 0, rush: null, cargo: null,
    risk: Math.min(5, 1 + Math.floor(system.tier * 0.7)), acceptedAt: 0, progress: 0, ...part,
  });

  if (chapter === 0) {
    const moon = system.gateway.children.find((b) => b.kind === 'moon') ?? system.bodies.find((b) => b.landable)!;
    return make({
      title: 'First delivery',
      brief: `A birthday cake for the lighthouse keeper on ${moon.name}. It is right up there. You can see it move.`,
      thanks: 'Nobody has ever brought me a cake. It is only a little bit on the ceiling.',
      steps: [{ kind: 'land', bodyId: moon.id }],
      reward: 200,
      cargo: { mass: 0.4, fromStep: 0, label: 'a birthday cake' },
    });
  }
  if (chapter === 1) {
    const yard = system.bodies.find((b) => b.kind === 'planet' && b.port?.yard)
      ?? system.bodies.find((b) => b.port && b !== system.gateway) ?? system.gateway;
    return make({
      title: 'Dead letter',
      brief: `The office on ${yard.name} has a letter nobody could deliver. Four hundred years of trying. Your turn.`,
      thanks: 'Here. “E. V., last known address.” It is lighter than it looks. They all say that.',
      steps: [{ kind: 'land', bodyId: yard.id }],
      reward: 350,
    });
  }
  if (!state.addressFound) {
    state.addressFound = true;
    return make({ ...addressHunt(universe, system), client: 'The letter' });
  }

  state.addressFound = false;
  const mission = make({
    title: 'Forwarding address',
    brief: 'The next address is another star. Any star you have not seen will do. She was never picky. Choose on the map.',
    thanks: 'New star, same stamp. The office here has already put the kettle on.',
    steps: [], reward: 0, client: 'The letter',
  });
  setDestination(mission, nextStar(universe, system, visited));
  return mission;
}

/** The natural next star. Ringed in by visited stars, the way leads through one of them. */
export function nextStar(universe: Universe, from: StarSystem, visited: ReadonlySet<string>): StarSystem {
  return outwardStars(universe, from, visited)[0]
    ?? universe.neighbours(from).sort((a, b) => b.tier - a.tier)[0]!;
}

/** Points a voyage at a star. Pay and risk follow from the star. */
export function setDestination(mission: Mission, star: StarSystem): void {
  mission.steps = [{ kind: 'voyage', systemId: star.id }, { kind: 'land', bodyId: star.gateway.id }];
  mission.reward = voyagePay(star);
  mission.risk = Math.min(5, 2 + Math.floor(star.tier * 0.6));
}

/** E. V.'s last address in a system. What the place is like depends on the star. */
function addressHunt(
  universe: Universe, system: StarSystem,
): Pick<Mission, 'title' | 'brief' | 'thanks' | 'steps' | 'reward'> {
  const rng = new Rng(universe.seed, system.id, 'address');
  const gateway = system.gateway;
  const quiet = system.bodies.filter((b) =>
    b.landable && !b.port && b.kind !== 'derelict' && b.kind !== 'comet' && surfaceGravity(b) < 15);
  const reward = Math.round((system.tier === 0 ? 450 : 480) * payFactor(system.tier) / 10) * 10;
  const thanks = 'Nobody home. There is a note on the door.';
  const land = (body: Body): MissionStep => ({ kind: 'land', bodyId: body.id });
  const find = (...kinds: string[]) => system.bodies.find((b) => kinds.includes(b.terrain) || kinds.includes(b.kind));

  if (system.archetype === 'home') {
    const giant = find('giant');
    const moon = giant?.children.find((b) => b.kind === 'moon') ?? rng.pick(quiet);
    return {
      title: 'Last known address', thanks, reward,
      brief: `“E. V., the blue door, ${moon.name}.” That is a moon of ${giant?.name ?? 'somewhere'}. Mind the neighbour, it is large.`,
      steps: [land(moon)],
    };
  }
  if (system.archetype === 'blackhole' || system.archetype === 'pulsar') {
    const star = system.stars[0]!;
    const next = rng.pick(quiet.length > 0 ? quiet : [gateway]);
    return {
      title: `The view of ${star.name}`, thanks, reward: Math.round(reward * 1.4),
      brief: `She left a camera in a high pass over ${star.name}, and a door key on ${next.name}. In that order.`,
      steps: [{ kind: 'flyby', bodyId: star.id, maxAltitude: flybyCeiling(star) + 500 }, land(next)],
    };
  }
  if (system.archetype === 'nomads') {
    const comet = find('comet');
    if (comet) {
      return {
        title: `The house on ${comet.name}`, thanks, reward: Math.round(reward * 1.25),
        brief: 'She rented a room on a comet. The view changes. The rent goes up near the sun.',
        steps: [land(comet)],
      };
    }
  }
  if (system.archetype === 'archipelago' && quiet.length >= 2) {
    const [first, second] = rng.shuffle(quiet.filter((b) => b.kind === 'moon'));
    if (first && second) {
      return {
        title: 'Two blue doors', thanks, reward: Math.round(reward * 1.3),
        brief: `Two addresses, ${first.name} and ${second.name}. She owned one house and could not decide where.`,
        steps: [land(first), land(second)],
      };
    }
  }
  if (system.archetype === 'ironworks') {
    const iron = find('iron')!;
    const next = rng.pick(quiet.length > 0 ? quiet : [gateway]);
    return {
      title: 'The anvil', thanks, reward: Math.round(reward * 1.2),
      brief: `She painted an arrow on ${iron.name}, big enough to read from orbit. It should point at ${next.name}. No need to land there, and good reasons not to.`,
      steps: [{ kind: 'orbit', bodyId: iron.id, maxAltitude: orbitCeiling(iron) }, land(next)],
    };
  }
  const place = rng.pick(quiet.length > 0 ? quiet : [gateway]);
  return {
    title: `The blue door on ${place.name}`, thanks, reward,
    brief: `The office has an old change-of-address card. “${place.name}, look for the blue door.” So look.`,
    steps: [land(place)],
  };
}
