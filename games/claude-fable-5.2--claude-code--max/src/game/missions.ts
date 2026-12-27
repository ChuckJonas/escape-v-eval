/**
 * Missions: what they are, and how a port's contract board is filled.
 *
 * A mission is a short list of steps.  Each step names a place and what has
 * to happen there: land, land at a marked site, pass close by, or simply
 * arrive in a system.  The main objective and the side contracts share this
 * one model.
 *
 * Rewards are computed, not hand-set: a base per kind of job, plus the
 * distance, multiplied by the risks of the destination and by how far from
 * home the job is.
 */

import { TAU } from '../core/math';
import { Rng } from '../core/rng';
import type { Galaxy } from '../gen/galaxy';
import type { Body, Ephemeris, StarSystem } from '../sim/system';
import { DEPTH_REWARD } from './balance';

export type StepKind =
  | 'land' // touch down anywhere on the body
  | 'site' // touch down within `radius` metres of a marked site
  | 'flyby' // pass below `altitude` above the body
  | 'climb' // rise above `altitude` over the body
  | 'reach' // arrive in a system
  | 'port'; // land at any port

export interface Step {
  kind: StepKind;
  /** System the step happens in.  Null (reach / port only): any system `depth` jumps from home, or more. */
  system: string | null;
  body: number;
  angle: number;
  radius: number;
  altitude: number;
  depth: number;
  /** The objective as the HUD shows it. */
  text: string;
  /** Name on the target marker. */
  label: string;
  /** Must be done before this time of the run clock, or the mission fails. */
  deadline: number | null;
}

export type MissionKind = 'main' | 'delivery' | 'survey' | 'beacon' | 'retrieve' | 'rescue';

export interface Mission {
  id: number;
  kind: MissionKind;
  title: string;
  brief: string;
  giver: string;
  steps: Step[];
  /** Index of the step to do next. */
  step: number;
  reward: number;
  /** Extra pay for a site landing within a third of the allowed distance. */
  precisionBonus: number;
  precise: boolean;
  risks: string[];
  /** For the offer card: how far and where, in words. */
  distance: string;
  destination: string;
  /** Where the offer's map points: a body in this system, or another system. */
  mapSystem: string;
  mapBody: number;
  mapAngle: number | null;
}

export const KIND_NAMES: Record<MissionKind, string> = {
  main: 'Main objective',
  delivery: 'Delivery',
  survey: 'Survey',
  beacon: 'Beacon',
  retrieve: 'Recovery',
  rescue: 'Rescue',
};

export function makeStep(kind: StepKind, text: string, label: string, part: Partial<Step> = {}): Step {
  return {
    kind,
    system: null,
    body: -1,
    angle: 0,
    radius: 0,
    altitude: 0,
    depth: 0,
    deadline: null,
    ...part,
    text,
    label,
  };
}

/** The step a mission is at. */
export function currentStep(m: Mission): Step {
  return m.steps[Math.min(m.step, m.steps.length - 1)]!;
}

// ---------------------------------------------------------------------------
// Risk and reward

export interface Risk {
  tags: string[];
  /** Reward multiplier. */
  factor: number;
}

/** What makes body `b` of `system` a dangerous place to go to (`landing`: the job needs a touchdown). */
export function riskOf(system: StarSystem, b: number, landing: boolean): Risk {
  const body = system.bodies[b]!;
  const tags: string[] = [];
  let factor = 1;
  const g = body.gm / (body.radius * body.radius);
  if (landing) {
    if (g > 20) {
      tags.push('heavy gravity');
      factor *= 1 + (g - 13) / 45;
    }
    if (body.atmosphere) {
      tags.push('atmosphere');
      factor *= 1.08;
    }
  }
  // Distance from the star at the closest point of the body's (or its planet's) orbit.
  const top = body.kind === 'moon' ? system.bodies[body.parent]! : body;
  if (top.orbit) {
    const peri = top.orbit.a * (1 - top.orbit.e);
    for (const s of system.stars) {
      const star = system.bodies[s]!;
      if (star.heatRadius > 0 && peri < star.heatRadius * 1.15) {
        tags.push('heat');
        factor *= 1.5;
        break;
      }
    }
  }
  if (body.kind === 'moon') {
    const planet = system.bodies[body.parent]!;
    const a = body.orbit!.a;
    if (planet.radBelt && a > planet.radBelt.inner * 0.9 && a < planet.radBelt.outer * 1.1) {
      tags.push('radiation');
      factor *= 1.4;
    } else if (planet.radBelt && a < planet.radBelt.inner) {
      tags.push('radiation belt on the way');
      factor *= 1.2;
    }
    if (planet.ring && a < planet.ring.outer * 1.15) {
      tags.push('debris ring');
      factor *= 1.2;
    }
  }
  if (system.flare) {
    tags.push('flare star');
    factor *= 1.2;
  }
  if (!landing) {
    if (body.cls === 'hole') {
      tags.push('black hole');
      factor *= 1.8;
    } else if (body.kind === 'star') {
      tags.push('heat');
      factor *= 1.7;
    } else if (body.cls === 'gas') {
      if (body.radBelt) {
        tags.push('radiation');
        factor *= 1.35;
      }
      if (body.ring) {
        tags.push('debris ring');
        factor *= 1.2;
      }
    } else if (body.kind === 'minor') {
      tags.push('fast target');
      factor *= 1.5;
    }
  }
  return { tags, factor };
}

function round5(v: number): number {
  return Math.max(5, Math.round(v / 5) * 5);
}

/** Reward for a job: `base` plus distance, times risk, times depth. */
export function rewardFor(base: number, distKm: number, jumps: number, risk: number, depth: number): number {
  return round5((base + distKm * 22 + jumps * 330) * risk * (1 + DEPTH_REWARD * depth));
}

// ---------------------------------------------------------------------------
// The contract board

export interface BoardContext {
  galaxy: Galaxy;
  system: StarSystem;
  /** Body of the port the board hangs in. */
  origin: number;
  /** Body positions now. */
  eph: Ephemeris;
  clock: number;
  rng: Rng;
  nextId: () => number;
}

const CARGO = [
  'Crates of seed stock',
  'Reactor spares',
  'Medical supplies',
  'A sealed pouch nobody will explain',
  'Forty kilos of real coffee',
  'Replacement relay dishes',
  'A crate of machine parts, signed for twice',
  'Frozen cultures that must stay frozen',
];

const SURVEY_WHY = [
  'The cartographers want fresh readings.',
  'An insurer wants proof it is still there.',
  'A student needs data for a thesis that is already late.',
  'The Line wants its charts corrected.',
];

function distanceKm(eph: Ephemeris, a: number, b: number): number {
  return Math.hypot(eph.px[a]! - eph.px[b]!, eph.py[a]! - eph.py[b]!) / 1000;
}

function fmtKm(km: number): string {
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

function bodyDesc(system: StarSystem, b: number): string {
  const body = system.bodies[b]!;
  const what: Record<string, string> = {
    rock: 'rock',
    desert: 'desert world',
    ocean: 'ocean world',
    ice: 'ice world',
    lava: 'lava world',
    gas: 'gas giant',
    comet: 'comet',
    hole: 'black hole',
    neutron: 'pulsar',
  };
  const type = body.kind === 'star' ? (what[body.cls] ?? 'star') : (what[body.cls] ?? 'world');
  if (body.kind === 'moon') return `${body.name}, ${type === 'rock' ? 'moon' : `${type.replace(' world', '')} moon`} of ${system.bodies[body.parent]!.name}`;
  return `${body.name}, ${type}`;
}

function mission(
  ctx: BoardContext,
  kind: MissionKind,
  title: string,
  brief: string,
  steps: Step[],
  reward: number,
  risks: string[],
  distance: string,
  destination: string,
  mapSystem: string,
  mapBody: number,
  mapAngle: number | null,
): Mission {
  const station = ctx.system.bodies[ctx.origin]!.station;
  return {
    id: ctx.nextId(),
    kind,
    title,
    brief,
    giver: station ? station.name : ctx.system.name,
    steps,
    step: 0,
    reward,
    precisionBonus: 0,
    precise: false,
    risks,
    distance,
    destination,
    mapSystem,
    mapBody,
    mapAngle,
  };
}

/** Fill the contract board of the port on body `origin`. */
export function generateOffers(ctx: BoardContext): Mission[] {
  const { system, origin, rng, eph, galaxy } = ctx;
  const bodies = system.bodies;
  const depth = system.depth;
  const here = bodies[origin]!;
  const hereName = here.station ? here.station.name : here.name;
  const ports = bodies.filter((b) => b.station && b.index !== origin);
  const landable = bodies.filter((b) => b.landable && b.index !== origin);
  const wild = landable.filter((b) => !b.station);
  const surveyable = bodies.filter(
    (b) => b.index !== origin && (b.kind === 'star' || b.cls === 'gas' || b.kind === 'minor' || (!b.station && b.kind !== 'moon')),
  );
  const neighbours = system.routes.map((r) => r.to);

  type Maker = () => Mission | null;
  const makers: Array<{ weight: number; make: Maker; key: string }> = [];

  if (ports.length > 0) {
    makers.push({
      weight: 3,
      key: 'delivery',
      make: () => {
        const dest = rng.pick(ports);
        const risk = riskOf(system, dest.index, true);
        const km = distanceKm(eph, origin, dest.index);
        return mission(
          ctx,
          'delivery',
          `Freight for ${dest.station!.name}`,
          `${rng.pick(CARGO)}, wanted at ${dest.station!.name}.`,
          [makeStep('land', `Deliver to ${dest.station!.name} on ${dest.name}`, dest.station!.name, { system: system.id, body: dest.index })],
          rewardFor(70, km, 0, risk.factor, depth),
          risk.tags,
          fmtKm(km),
          bodyDesc(system, dest.index),
          system.id,
          dest.index,
          null,
        );
      },
    });
  }

  makers.push({
    weight: 2,
    key: 'haul',
    make: () => {
      const to = rng.pick(neighbours);
      const far = galaxy.system(to);
      const farPorts = far.bodies.filter((b) => b.station);
      if (farPorts.length === 0) return null;
      const dest = rng.pick(farPorts);
      const risk = riskOf(far, dest.index, true);
      const ly = galaxy.distance(system.id, to);
      return mission(
        ctx,
        'delivery',
        `Long haul to ${far.name}`,
        `${rng.pick(CARGO)}, for ${dest.station!.name} in the ${far.name} system.`,
        [makeStep('land', `Deliver to ${dest.station!.name} on ${dest.name}, ${far.name} system`, dest.station!.name, { system: to, body: dest.index })],
        rewardFor(90, 4, 1, risk.factor, far.depth),
        ['jump', ...risk.tags],
        `1 jump (${ly.toFixed(1)} ly)`,
        `${far.name} system: ${bodyDesc(far, dest.index)}`,
        to,
        dest.index,
        null,
      );
    },
  });

  if (surveyable.length > 0) {
    makers.push({
      weight: 2,
      key: 'survey',
      make: () => {
        const dest = rng.pick(surveyable);
        const risk = riskOf(system, dest.index, false);
        const km = distanceKm(eph, origin, dest.index);
        const altitude = surveyAltitude(dest);
        return mission(
          ctx,
          'survey',
          `Close survey of ${dest.name}`,
          `Pass within ${Math.round(altitude)} m of ${dest.name}. ${rng.pick(SURVEY_WHY)}`,
          [makeStep('flyby', `Pass within ${Math.round(altitude)} m of ${dest.name}`, dest.name, { system: system.id, body: dest.index, altitude })],
          rewardFor(110, km, 0, risk.factor, depth),
          risk.tags,
          fmtKm(km),
          bodyDesc(system, dest.index),
          system.id,
          dest.index,
          null,
        );
      },
    });
  }

  if (wild.length > 0) {
    makers.push({
      weight: 2,
      key: 'beacon',
      make: () => {
        const dest = rng.pick(wild);
        const risk = riskOf(system, dest.index, true);
        const km = distanceKm(eph, origin, dest.index);
        const angle = rng.range(0, TAU);
        const radius = Math.min(30, dest.radius * 0.6);
        const m = mission(
          ctx,
          'beacon',
          `Plant a beacon on ${dest.name}`,
          `Set a navigation beacon at the marked site on ${dest.name}. No port there: bring fuel for the way back.`,
          [makeStep('site', `Land within ${Math.round(radius)} m of the site on ${dest.name}`, 'Beacon site', { system: system.id, body: dest.index, angle, radius })],
          rewardFor(120, km, 0, risk.factor * 1.15, depth),
          ['no port', ...risk.tags],
          fmtKm(km),
          bodyDesc(system, dest.index),
          system.id,
          dest.index,
          angle,
        );
        m.precisionBonus = round5(m.reward * 0.4);
        return m;
      },
    });
    makers.push({
      weight: 1,
      key: 'rescue',
      make: () => {
        const dest = rng.pick(wild);
        const risk = riskOf(system, dest.index, true);
        const km = distanceKm(eph, origin, dest.index);
        const angle = rng.range(0, TAU);
        const radius = Math.min(40, dest.radius * 0.7);
        const limit = 240 + km * 45;
        return mission(
          ctx,
          'rescue',
          `Stranded crew on ${dest.name}`,
          `A survey crew is down on ${dest.name} and their air is running out. Pick them up within ${Math.round(limit / 10) * 10} s and bring them here.`,
          [
            makeStep('site', `Reach the crew on ${dest.name} in time`, 'Stranded crew', {
              system: system.id,
              body: dest.index,
              angle,
              radius,
              deadline: ctx.clock + limit,
            }),
            makeStep('land', `Bring the crew to ${hereName}`, hereName, { system: system.id, body: origin }),
          ],
          rewardFor(230, km * 2, 0, risk.factor * 1.2, depth),
          ['time limit', 'no port', ...risk.tags],
          `${fmtKm(km)} each way`,
          bodyDesc(system, dest.index),
          system.id,
          dest.index,
          angle,
        );
      },
    });
  }

  if (landable.length > 0) {
    makers.push({
      weight: 2,
      key: 'retrieve',
      make: () => {
        const dest = rng.pick(landable);
        const risk = riskOf(system, dest.index, true);
        const km = distanceKm(eph, origin, dest.index);
        const angle = rng.range(0, TAU);
        const radius = Math.min(35, dest.radius * 0.65);
        return mission(
          ctx,
          'retrieve',
          `Recover a probe from ${dest.name}`,
          `A probe came down on ${dest.name}. Land beside it, load it, and bring it back to ${hereName}.`,
          [
            makeStep('site', `Land within ${Math.round(radius)} m of the probe on ${dest.name}`, 'Probe', { system: system.id, body: dest.index, angle, radius }),
            makeStep('land', `Return the probe to ${hereName}`, hereName, { system: system.id, body: origin }),
          ],
          rewardFor(150, km * 2, 0, risk.factor, depth),
          risk.tags,
          `${fmtKm(km)} each way`,
          bodyDesc(system, dest.index),
          system.id,
          dest.index,
          angle,
        );
      },
    });
  }

  const count = 3 + (rng.chance(0.5) ? 1 : 0) + (here.station?.shipyard ? 1 : 0);
  const offers: Mission[] = [];
  const used = new Set<string>();
  for (let tries = 0; tries < 24 && offers.length < count; tries++) {
    const pick = rng.weighted(makers, (m) => m.weight);
    const offer = pick.make();
    if (!offer) continue;
    const key = `${pick.key}:${offer.mapSystem}:${offer.mapBody}`;
    if (used.has(key)) continue;
    used.add(key);
    offers.push(offer);
  }
  return offers.sort((a, b) => a.reward - b.reward);
}

/** How close a survey has to pass: low enough to be a risk, high enough to be possible. */
export function surveyAltitude(body: Body): number {
  if (body.cls === 'hole') return body.radius * 4;
  if (body.kind === 'star') return Math.max(body.radius * 0.6, body.heatRadius * 0.72 - body.radius);
  if (body.cls === 'gas') return Math.max(body.radius * 0.4, (body.atmosphere ? body.atmosphere.height : 0) * 1.6);
  if (body.kind === 'minor') return 40;
  return Math.max(30, body.radius * 0.5 + (body.atmosphere ? body.atmosphere.height : 0));
}
