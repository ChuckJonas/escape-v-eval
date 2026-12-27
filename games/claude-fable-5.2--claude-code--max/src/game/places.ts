/**
 * The list of places for the targets menu: every place the pilot can make
 * the target, with its distance and what it offers.
 */

import type { Body, StarSystem } from '../sim/system';
import { KIND_NAMES, currentStep } from './missions';
import type { Run } from './run';
import { sameTarget, type Target } from './targets';

/** A row of the targets menu. */
export interface PlaceEntry {
  group: 'mission' | 'port' | 'body' | 'gate';
  name: string;
  detail: string;
  /** A caution, shown in colour (cannot lift off, no surface...). */
  caution: string;
  /** Metres from the ship. */
  distance: number;
  target: Target;
  /** Mission this row follows, or -1. */
  mission: number;
  current: boolean;
}

/** Traits of a system that are not worth a warning on a gate. */
const HARMLESS_TRAITS = ['home', 'comet', 'gas giant', 'asteroid belt', 'no shipyard'];

const BODY_CLASSES: Record<string, string> = {
  yellow: 'Yellow star',
  red: 'Red dwarf',
  blue: 'Blue giant',
  white: 'White dwarf',
  neutron: 'Pulsar',
  hole: 'Black hole',
  rock: 'Rocky',
  desert: 'Desert',
  ocean: 'Ocean',
  ice: 'Ice',
  lava: 'Lava',
  gas: 'Gas giant',
  comet: 'Comet',
};

/** What a body is, in a few words. */
export function describeBody(system: StarSystem, b: Body): string {
  const cls = BODY_CLASSES[b.cls] ?? b.cls;
  if (b.kind === 'star' || b.kind === 'minor' || b.cls === 'gas') return cls;
  if (b.kind === 'moon') return `${cls} moon of ${system.bodies[b.parent]!.name}`;
  return `${cls} planet`;
}

/** Missions first, then ports, bodies and gates. */
export function listPlaces(run: Run): PlaceEntry[] {
  const { system, eph, ship } = run.world;
  const out: PlaceEntry[] = [];
  const byHand = run.targetMission < 0;
  const distanceTo = (t: Target): number => {
    if (t.kind === 'gate') {
      const r = system.routes[t.route]!;
      return Math.hypot(system.foldRadius * Math.cos(r.bearing) - ship.x, system.foldRadius * Math.sin(r.bearing) - ship.y);
    }
    return Math.max(0, Math.hypot(eph.px[t.body]! - ship.x, eph.py[t.body]! - ship.y) - system.bodies[t.body]!.radius);
  };

  for (const m of run.missions) {
    const step = currentStep(m);
    const t = run.stepTarget(step);
    out.push({
      group: 'mission',
      name: t.name,
      detail: `${KIND_NAMES[m.kind]}: ${step.text}`,
      caution: step.deadline !== null ? `${Math.max(0, Math.round(step.deadline - run.clock))} s left` : '',
      distance: distanceTo(t.target),
      target: t.target,
      mission: m.id,
      current: run.targetMission === m.id,
    });
  }
  for (const b of system.bodies) {
    if (!b.station) continue;
    const st = b.station;
    const offers = [st.fuel ? 'fuel' : '', st.repair ? 'repairs' : '', st.shipyard ? 'shipyard' : '', 'contracts'].filter(Boolean).join(', ');
    const t: Target = { kind: 'body', body: b.index };
    out.push({
      group: 'port',
      name: st.name,
      detail: `Port on ${b.name}: ${offers}`,
      caution: run.liftCaution(b),
      distance: distanceTo(t),
      target: t,
      mission: -1,
      current: byHand && sameTarget(t, run.target),
    });
  }
  for (const b of system.bodies) {
    const t: Target = { kind: 'body', body: b.index };
    const g = b.gm / (b.radius * b.radius);
    out.push({
      group: 'body',
      name: b.name,
      detail: `${describeBody(system, b)} · gravity ${g.toFixed(1)} m/s²`,
      caution: b.landable ? run.liftCaution(b) : b.kind === 'star' ? 'no surface: burns' : 'no surface',
      distance: distanceTo(t),
      target: t,
      mission: -1,
      current: byHand && sameTarget(t, run.target) && !b.station,
    });
  }
  system.routes.forEach((r, k) => {
    const sum = run.galaxy.summary(r.to);
    const t: Target = { kind: 'gate', route: k };
    const seen = run.visited.has(r.to) ? 'visited' : 'unvisited';
    out.push({
      group: 'gate',
      name: run.gateName(k),
      detail: `${r.back ? 'Towards home' : 'Outward'} · ${sum.depth} ${sum.depth === 1 ? 'jump' : 'jumps'} from home · ${seen} · ports ${sum.ports}${sum.shipyard ? ', shipyard' : ''}`,
      caution: sum.traits.filter((x) => !HARMLESS_TRAITS.includes(x)).join(', '),
      distance: distanceTo(t),
      target: t,
      mission: -1,
      current: byHand && sameTarget(t, run.target),
    });
  });
  return out;
}
