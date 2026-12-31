import type { Game } from '../game/game.ts';
import { voyagePay } from '../game/campaign.ts';
import { formatMass } from '../render/guidance.ts';
import { surfaceGravity, type Body, type Terrain } from '../sim/body.ts';
import type { Archetype, StarSystem } from '../sim/system.ts';

/** Words about places, for the map and the lists. */

const TERRAIN_WORDS: Record<Terrain, string> = {
  rock: 'Bare rock', terra: 'Green world', desert: 'Desert world', ice: 'Ice world', ocean: 'Ocean world',
  lava: 'Lava world', toxic: 'Fog world', iron: 'Ironworld', crystal: 'Crystal world', gas: 'Gas giant',
  metal: 'Space station', none: 'Star',
};

const SYSTEM_WORDS: Record<Archetype, string> = {
  home: 'Quiet and familiar. The kettle is on.',
  calm: 'Quiet. A good place to catch your breath.',
  belt: 'A belt of loose rocks lies between the planets.',
  archipelago: 'One giant with a crowd of moons.',
  nomads: 'Comets cross the orbits here. Some take guests.',
  binary: 'Two suns circle each other. Stay out of the middle.',
  flare: 'The sun flares every minute or so. Hide behind planets.',
  redgiant: 'A swollen red sun, hot far beyond its edge.',
  ironworks: 'Ironworlds: small, dense, and hard to leave.',
  pulsar: 'A pulsar sweeps two beams of radiation around.',
  blackhole: 'A black hole. Fast orbits, strong slingshots, no second chances.',
};

export function describeBody(body: Body): string {
  if (body.star) return body.kind === 'blackhole' ? 'Black hole' : body.kind === 'pulsar' ? 'Pulsar' : 'Star';
  if (body.kind === 'comet') return 'Comet';
  if (body.kind === 'derelict') return 'Wreck';
  if (body.kind === 'moon') return `${TERRAIN_WORDS[body.terrain].replace(' world', '')} moon of ${body.parent!.name}`;
  return TERRAIN_WORDS[body.terrain];
}

export function describeSystem(system: StarSystem): string {
  return SYSTEM_WORDS[system.archetype];
}

/** Short tags for what a place offers and threatens. */
export function bodyTags(game: Game, body: Body): Array<{ text: string; tone: 'good' | 'bad' | 'plain' }> {
  const tags: Array<{ text: string; tone: 'good' | 'bad' | 'plain' }> = [];
  if (body.port) tags.push({ text: 'fuel · repair', tone: 'good' });
  if (body.port?.yard) tags.push({ text: 'upgrades', tone: 'good' });
  const jobs = game.log.board(body).length;
  if (jobs > 0) tags.push({ text: `${jobs} contracts`, tone: 'good' });
  if (body.terrain === 'ice' && game.has('melter')) tags.push({ text: 'ice to melt', tone: 'good' });
  if (body.kind === 'giant' && game.has('scoop')) tags.push({ text: 'fuel to scoop', tone: 'good' });
  if (body.landable) {
    const lift = game.liftRatio(body);
    if (lift < 1.5) tags.push({ text: lift < 1.04 ? 'too heavy, will vent fuel' : 'hard to leave', tone: 'bad' });
  } else tags.push({ text: 'no landing', tone: 'bad' });
  if (body.surfaceHeat > 0) tags.push({ text: 'hot ground', tone: 'bad' });
  if (body.radiation) tags.push({ text: 'radiation belt', tone: 'bad' });
  if (!game.addressBook.has(body.id) && body.landable) tags.push({ text: 'new address', tone: 'plain' });
  return tags;
}

/** The facts a pilot checks before going there. */
export function bodyFacts(game: Game, body: Body): Array<[string, string]> {
  const facts: Array<[string, string]> = [
    ['Mass', formatMass(body)],
    ['Gravity', `${surfaceGravity(body).toFixed(1)} m/s²`],
  ];
  if (body.landable) facts.push(['Lift', `${game.liftRatio(body).toFixed(1)} × its weight`]);
  if (body.atmosphere) facts.push(['Air', `up to ${Math.round(body.atmosphere.height)} m`]);
  return facts;
}

export function systemFacts(game: Game, system: StarSystem): Array<[string, string]> {
  const danger = Math.min(5, Math.max(1, Math.round(1 + system.tier * 0.8)));
  const facts: Array<[string, string]> = [
    ['Danger', '●'.repeat(danger) + '○'.repeat(5 - danger)],
    ['Ports', String(system.bodies.filter((b) => b.port).length)],
  ];
  if (!game.visited.has(system.id)) facts.push(['Letter pays', `${voyagePay(system)} cr`]);
  if (system.slings.some((s) => s.toSystemId === game.system.id)) facts.push(['Lane', 'sling from here']);
  return facts;
}
