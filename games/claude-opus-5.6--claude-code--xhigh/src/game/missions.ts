/** Missions: what a contract asks for, and the desk that writes new ones. */
import { TAU, clamp } from '../core/math.ts';
import { Rng, hashSeed } from '../core/rng.ts';
import { bodyPlace, craftPlace, gatePlace, sitePlace, type Craft, type Place } from '../guidance/place.ts';
import type { Intent } from '../guidance/navigator.ts';
import { heatRadius } from '../sim/hazards.ts';
import type { Body, StarSystem } from '../universe/types.ts';
import { RINGS } from '../universe/system-gen.ts';
import { FINALE_RING, ringOf, type Universe } from '../universe/universe.ts';
import type { ModuleId } from './modules.ts';
import { CARGO, CASTAWAYS, EXPRESS_CARGO, FINALE, FRAGILE_CARGO, LOST_THINGS, REGISTERED, SITE_JOBS } from './story.ts';

export type MissionKind =
  | 'delivery' | 'express' | 'fragile' | 'survey' | 'dive' | 'sundive' | 'rescue' | 'lost' | 'site' | 'comet'
  | 'registered' | 'finale' | 'recorder';

export type Step =
  | { kind: 'land'; bodyId: string; /** Mark on the ground, when there is no station. */ longitude?: number; label: string }
  | { kind: 'orbit'; bodyId: string; low: number; high: number; label: string }
  | { kind: 'dive'; bodyId: string; low: number; high: number; seconds: number; label: string }
  | { kind: 'grab'; craft: Craft; label: string };

export interface Mission {
  id: string;
  kind: MissionKind;
  title: string;
  /** One line about the job. */
  brief: string;
  main: boolean;
  steps: Step[];
  /** Index of the current step. */
  at: number;
  /** Share of the current step that is done, for steps that take time. */
  progress: number;
  pay: number;
  ring: number;
  /** Express: extra pay that melts away after `limit` seconds from the start. */
  express?: { limit: number; bonus: number; startedAt: number | null };
  /** Fragile: touchdowns above this speed cost half the pay. */
  fragile?: { limit: number; broken: boolean };
  /** Extra pay collected by flying well: slingshots. */
  flair: number;
  /** Reward besides money. */
  gift?: { module: ModuleId; level: number };
  /** Index of the registered letter. */
  letter?: number;
}

export const currentStep = (m: Mission): Step => m.steps[Math.min(m.at, m.steps.length - 1)]!;

export const stepSystemId = (step: Step): string => (step.kind === 'grab' ? step.craft.systemId : step.bodyId.split('/')[0]!);

/** The place that the step wants the ship to go to, even in another system. */
export function stepPlace(universe: Universe, step: Step): Place {
  const system = universe.systemById(stepSystemId(step));
  if (step.kind === 'grab') return craftPlace(system, step.craft);
  const body = universe.body(step.bodyId);
  return step.kind === 'land' && step.longitude !== undefined ? sitePlace(system, body, step.longitude, body.name) : bodyPlace(system, body);
}

/** Where to fly now. Places in other systems turn into the current that leads there. */
export function wayTo(universe: Universe, here: StarSystem, place: Place): Place {
  if (place.system === here) return place;
  const next = universe.systemById(universe.nextHop(here, place.system.id));
  const lane = universe.lane(here.i, here.j, next.i, next.j);
  return gatePlace(here, lane, next.name);
}

export function stepIntent(step: Step): Intent {
  switch (step.kind) {
    case 'land': return { kind: 'land' };
    case 'orbit': return { kind: 'orbit', low: step.low, high: step.high };
    case 'dive': return { kind: 'dive', low: step.low, high: step.high };
    case 'grab': return { kind: 'grab' };
  }
}

/** The band in which a survey orbit counts. */
export function surveyBand(body: Body): { low: number; high: number } {
  // Above the air, the rings, and the radiation.
  const clear = Math.max(body.radius + (body.air?.height ?? 0), body.radiation?.outer ?? 0, body.hasRings ? body.radius * RINGS.outer + 10 : 0);
  const low = clear + 14;
  // Below the first moon.
  const moonRoom = Math.min(Infinity, ...body.moons.map((m) => m.orbit!.a - m.zone * 0.75));
  return { low, high: Math.max(low + 40, Math.min(low + body.radius * 0.95, body.zone * 0.62, moonRoom)) };
}

/** Lowest circular orbit for things adrift: above the air and the radiation. */
const driftHeight = (host: Body): number => (host.radiation ? host.radiation.outer * 1.06 : host.radius * 1.55 + (host.air?.height ?? 0));

/** Those of `bodies` whose zone has room for a stable orbit at `height`. All of them, if there is none. */
function withRoom(bodies: Body[], height: (body: Body) => number): Body[] {
  const roomy = bodies.filter((b) => height(b) < b.zone * 0.62);
  return roomy.length ? roomy : bodies;
}

export function diveBand(body: Body): { low: number; high: number } {
  if (body.kind === 'star') return { low: body.radius * 1.12, high: body.radius + (heatRadius(body, 0) - body.radius) * 0.55 };
  return { low: body.radius + 14, high: body.radius + body.air!.height * 0.82 };
}

const ringPay = (ring: number): number => 1 + 0.55 * ring;

/** Harder places pay more, for a reason that the player can see. */
function dangerPay(body: Body): number {
  let f = 1;
  if (body.surface === 'iron') f += 0.5;
  if (body.surface === 'lava') f += 0.5;
  if (body.surface === 'ocean' || body.surface === 'jungle') f += 0.12;
  if (body.parent?.radiation || body.parent?.hasRings) f += 0.25;
  if (body.kind === 'comet') f += 0.6;
  return f;
}

const round5 = (v: number): number => Math.round(v / 5) * 5;

/** Writes contracts. The same run always gets the same mail. */
export class MissionDesk {
  private universe: Universe;

  constructor(universe: Universe) {
    this.universe = universe;
  }

  private rng(...parts: number[]): Rng {
    return new Rng(hashSeed(this.universe.seed, 4242, ...parts));
  }

  // --- Main missions ----------------------------------------------------------

  /**
   * The main line leads outward: a registered letter to the next ring, then one
   * local job, then the next letter. After the story it goes on without end.
   */
  main(index: number, here: StarSystem, standingOn: Body | null): Mission {
    const home = this.universe.system(0, 0);
    if (index === 0) {
      const moon = home.planets.find((p) => p.station)!.moons[0] ?? home.bodies.find((b) => b.kind === 'moon')!;
      const start = home.planets[1]!;
      const target = start.moons[0] ?? moon;
      return this.delivery('m0', home, target, CARGO[0]!, 130, true);
    }
    if (index === 1) {
      const third = home.planets.find((p) => p.station?.tier === 'port' && p !== home.planets[1])!;
      return this.delivery('m1', home, third, this.rng(1).pick(CARGO.slice(1)), 190, true);
    }
    const story = Math.floor(index / 2) - 1;
    if (index % 2 === 0 && story < REGISTERED.length) return this.registered(story);
    if (index === FINALE_RING * 2 + 1) return this.finale();
    const rng = this.rng(2, index);
    if (index > FINALE_RING * 2 + 1 && index % 2 === 0) return this.farMail(index, here, rng);
    return this.local(`m${index}`, here, standingOn, rng, true);
  }

  /** Sectors on the way from home to the black hole, one per ring. */
  pathSector(ring: number): [number, number] {
    const [fi, fj] = this.universe.finale;
    const total = Math.abs(fi) + Math.abs(fj);
    const di = Math.round((Math.abs(fi) * ring) / total);
    return [Math.sign(fi) * di, Math.sign(fj) * (ring - di)];
  }

  private registered(k: number): Mission {
    const system = this.universe.system(...this.pathSector(k + 1));
    const port = system.bodies.find((b) => b.station?.tier === 'port')!;
    return {
      id: `reg${k}`, kind: 'registered', title: REGISTERED[k]!.title, main: true, at: 0, progress: 0, flair: 0, letter: k,
      brief: `To ${port.name} in the ${system.name} system.`, ring: system.ring,
      pay: round5((230 + 60 * k) * ringPay(system.ring) * 0.8 * dangerPay(port)),
      steps: [{ kind: 'land', bodyId: port.id, label: `Deliver to ${port.name}, ${system.name}` }],
    };
  }

  private finale(): Mission {
    const system = this.universe.system(...this.universe.finale);
    const hole = system.stars[0]!;
    const port = system.bodies.find((b) => b.station?.tier === 'port')!;
    const a = hole.radius * 8.2;
    const craft: Craft = {
      id: `${system.id}#vane`, name: 'Vane’s capsule', systemId: system.id, hostIndex: hole.index,
      orbit: { a, e: 0, peri: 0, phase: 1, rate: -Math.sqrt(hole.mu / a ** 3) },
    };
    return {
      id: 'finale', kind: 'finale', title: FINALE.title, main: true, at: 0, progress: 0, flair: 0, ring: system.ring,
      brief: 'A capsule circles the black hole. Its sender has waited ninety years, or three weeks.',
      pay: 4000,
      steps: [
        { kind: 'grab', craft, label: 'Match speed with Vane’s capsule' },
        { kind: 'land', bodyId: port.id, label: `Bring her to ${port.name}` },
      ],
    };
  }

  private farMail(index: number, here: StarSystem, rng: Rng): Mission {
    const outward = ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)
      .map(([di, dj]) => [here.i + di, here.j + dj] as const)
      .filter(([i, j]) => ringOf(i, j) > here.ring);
    const system = this.universe.system(...rng.pick(outward));
    const port = system.bodies.find((b) => b.station?.tier === 'port')!;
    return {
      ...this.delivery(`m${index}`, system, port, rng.pick(CARGO), 330, true),
      brief: `Mail that waited at Poste Restante, for the ${system.name} system.`,
    };
  }

  // --- Side missions ----------------------------------------------------------

  /** Offers that hang on the board of a system. `round` grows as jobs are taken. */
  offers(system: StarSystem, round: number, standingOn: Body | null): Mission[] {
    const list: Mission[] = [];
    for (let k = 0; k < 4; k++) {
      list.push(this.local(`${system.id}:${round}:${k}`, system, standingOn, this.rng(3, system.seed, round, k), false));
    }
    // Two identical errands look careless.
    return list.filter((m, k) => list.findIndex((o) => o.kind === m.kind && o.brief === m.brief) === k);
  }

  /** A job inside one system. */
  private local(id: string, system: StarSystem, standingOn: Body | null, rng: Rng, main: boolean): Mission {
    const { ring } = system;
    const giant = system.planets.find((p) => p.surface === 'gas');
    const comet = system.planets.find((p) => p.kind === 'comet');
    const bare = system.bodies.filter((b) => b.solid && !b.station && b.kind !== 'comet');
    const kind = rng.weighted<MissionKind>([
      ['delivery', main ? 1 : 2.4],
      ['express', main ? 0.6 : 1.6],
      ['fragile', 1.1],
      ['survey', 1.7],
      ['rescue', 1.6],
      ['lost', main ? 0 : 1.2],
      ['site', bare.length ? 1.5 : 0],
      ['dive', giant ? 0.8 + ring * 0.25 : 0],
      ['sundive', ring >= 1 && system.archetype !== 'blackhole' ? 0.6 + ring * 0.15 : 0],
      ['comet', comet ? 1.1 : 0],
    ]);
    const stations = system.bodies.filter((b) => b.station && b !== standingOn);
    const to = rng.pick(stations);
    switch (kind) {
      case 'express': return this.express(id, system, to, standingOn, rng, main);
      case 'fragile': return this.fragile(id, system, to, rng, main);
      case 'survey': return this.survey(id, system, rng, main);
      case 'rescue': return this.rescue(id, system, rng, main);
      case 'lost': return this.lost(id, system, rng);
      case 'site': return this.site(id, system, rng.pick(bare), rng, main);
      case 'dive': return this.dive(id, system, giant!, main);
      case 'sundive': return this.sundive(id, system, main);
      case 'comet': return this.site(id, system, comet!, rng, main);
      default: return this.delivery(id, system, to, rng.pick(CARGO), 105 + this.spread(system, to, standingOn), main);
    }
  }

  /** Farther targets pay more. Uses orbit sizes, so the price does not change with the hour. */
  private spread(system: StarSystem, to: Body, from: Body | null): number {
    const radius = (b: Body): number => (b.parent ?? b).orbit?.a ?? 0;
    const start = from ? radius(from) : system.radius * 0.5;
    return Math.abs(radius(to) - start) * 0.014;
  }

  private base(id: string, kind: MissionKind, system: StarSystem, main: boolean, title: string, brief: string, pay: number, steps: Step[]): Mission {
    return { id, kind, title, brief, main, steps, at: 0, progress: 0, flair: 0, ring: system.ring, pay: round5(pay * ringPay(system.ring) * (main ? 1.2 : 1)) };
  }

  private delivery(id: string, system: StarSystem, to: Body, cargo: string, pay: number, main: boolean): Mission {
    return {
      ...this.base(id, 'delivery', system, false, 'Delivery', `${capital(cargo)}, for ${to.station?.name ?? to.name}.`, pay * dangerPay(to), [
        { kind: 'land', bodyId: to.id, label: `Land on ${to.name}` },
      ]),
      main,
    };
  }

  private express(id: string, system: StarSystem, to: Body, from: Body | null, rng: Rng, main: boolean): Mission {
    const pay = (95 + this.spread(system, to, from)) * dangerPay(to);
    const mission = this.base(id, 'express', system, main, 'Express', `${capital(rng.pick(EXPRESS_CARGO))}, for ${to.name}. The bonus melts.`, pay, [
      { kind: 'land', bodyId: to.id, label: `Land on ${to.name}, quickly` },
    ]);
    const reach = Math.abs(((to.parent ?? to).orbit?.a ?? 0) - ((from?.parent ?? from)?.orbit?.a ?? system.radius * 0.5));
    mission.express = { limit: Math.round(75 + reach / 60), bonus: round5(mission.pay * 0.9), startedAt: null };
    return mission;
  }

  private fragile(id: string, system: StarSystem, to: Body, rng: Rng, main: boolean): Mission {
    const mission = this.base(id, 'fragile', system, main, 'Fragile', `${capital(rng.pick(FRAGILE_CARGO))}, for ${to.name}. Touch down under 6 m/s.`, 150 * dangerPay(to), [
      { kind: 'land', bodyId: to.id, label: `Land on ${to.name}, softly` },
    ]);
    mission.fragile = { limit: 6, broken: false };
    return mission;
  }

  private survey(id: string, system: StarSystem, rng: Rng, main: boolean): Mission {
    const candidates = system.bodies.filter((b) => b.kind === 'planet' || (b.kind === 'moon' && b.radius > 36));
    const body = rng.pick(withRoom(candidates, (b) => surveyBand(b).low));
    return this.base(id, 'survey', system, main, 'Survey', `Fly once around ${body.name} in a low orbit, and take pictures.`,
      125 * (body.kind === 'moon' ? 1.1 : 1), [
        { kind: 'orbit', bodyId: body.id, ...surveyBand(body), label: `Orbit ${body.name} inside the band` },
      ]);
  }

  private dive(id: string, system: StarSystem, giant: Body, main: boolean): Mission {
    return this.base(id, 'dive', system, main, 'Cloud sample', `Skim the upper air of ${giant.name} for six seconds. Do not go under the clouds.`,
      210 * (giant.radiation ? 1.3 : 1), [
        { kind: 'dive', bodyId: giant.id, ...diveBand(giant), seconds: 6, label: `Skim the clouds of ${giant.name}` },
      ]);
  }

  private sundive(id: string, system: StarSystem, main: boolean): Mission {
    const star = system.stars[0]!;
    return this.base(id, 'sundive', system, main, 'Sun portrait', `Pass close to ${star.name} for a photograph. A heat shield helps a lot.`, 260, [
      { kind: 'dive', bodyId: star.id, ...diveBand(star), seconds: 3, label: `Fly close to ${star.name}` },
    ]);
  }

  private site(id: string, system: StarSystem, body: Body, rng: Rng, main: boolean): Mission {
    const comet = body.kind === 'comet';
    const job = comet ? 'plant a flag' : rng.pick(SITE_JOBS);
    return this.base(id, comet ? 'comet' : 'site', system, main, comet ? 'Comet landing' : 'Field work',
      `Land on ${body.name}, which has no station, and ${job}. Close to the mark pays more.`, 150 * dangerPay(body), [
        { kind: 'land', bodyId: body.id, longitude: rng.range(0, TAU), label: `Land near the mark on ${body.name}` },
      ]);
  }

  private rescue(id: string, system: StarSystem, rng: Rng, main: boolean): Mission {
    const who = rng.pick(CASTAWAYS);
    const craft = this.drifter(id, system, rng, who);
    const host = system.bodies[craft.hostIndex]!;
    const home = rng.pick(system.bodies.filter((b) => b.station));
    return this.base(id, 'rescue', system, main, 'Rescue', `${who} drifts near ${host.name}. Bring them to ${home.name}.`, 215 * dangerPay(home), [
      { kind: 'grab', craft, label: `Catch the pod near ${host.name}` },
      { kind: 'land', bodyId: home.id, label: `Bring them to ${home.name}` },
    ]);
  }

  private lost(id: string, system: StarSystem, rng: Rng): Mission {
    const what = rng.pick(LOST_THINGS);
    const craft = this.drifter(id, system, rng, what);
    const host = system.bodies[craft.hostIndex]!;
    return this.base(id, 'lost', system, false, 'Lost property', `${what}, adrift near ${host.name}. Paid on pickup.`, 120, [
      { kind: 'grab', craft, label: `Catch it near ${host.name}` },
    ]);
  }

  /** The flight recorder of the previous courier. */
  recorder(system: StarSystem, courier: number, gift: { module: ModuleId; level: number } | null): Mission {
    const id = `recorder:${courier}`;
    const craft = this.drifter(id, system, this.rng(8, courier), `Recorder of No. ${courier}`);
    const mission = this.base(id, 'recorder', system, false, `Courier No. ${courier}`, `The wreck of No. ${courier} is still out there, near ${system.bodies[craft.hostIndex]!.name}. Something on it still works.`, 110, [
      { kind: 'grab', craft, label: `Recover the recorder of No. ${courier}` },
    ]);
    if (gift) mission.gift = gift;
    return mission;
  }

  /** Something adrift on a circular orbit around a planet. */
  private drifter(id: string, system: StarSystem, rng: Rng, name: string): Craft {
    const host = rng.pick(withRoom(system.planets.filter((p) => p.kind === 'planet' && !p.hasRings), driftHeight));
    const inner = driftHeight(host);
    const moonRoom = host.moons[0] ? host.moons[0].orbit!.a - host.moons[0].zone : host.zone * 0.55;
    const a = clamp(rng.range(inner, inner * 1.3), inner, Math.max(inner, Math.min(moonRoom, host.zone * 0.55)));
    return {
      id: `${system.id}#${id}`, name, systemId: system.id, hostIndex: host.index,
      orbit: { a, e: 0, peri: 0, phase: rng.range(0, TAU), rate: -Math.sqrt(host.mu / a ** 3) },
    };
  }
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** How to visit a body that was picked by hand. */
export function visitIntent(body: Body): Intent {
  if (body.solid) return { kind: 'land' };
  if (body.kind === 'star') return { kind: 'orbit', low: body.heat!.radius * 1.15, high: body.heat!.radius * 1.7 };
  const top = body.radius + (body.air?.height ?? 0);
  return { kind: 'orbit', low: top + 10, high: top + body.radius * 0.8 };
}
