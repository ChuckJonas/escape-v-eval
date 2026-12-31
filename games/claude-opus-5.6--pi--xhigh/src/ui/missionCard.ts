import { formatDistance, formatTime } from '../core/format.ts';
import type { Game } from '../game/game.ts';
import { currentStep, type Mission } from '../game/missions.ts';
import type { Body } from '../sim/body.ts';
import { h } from './dom.ts';
import { stepText } from './hud.ts';

export function riskPips(risk: number): HTMLElement {
  return h('span', { class: `risk risk-${risk}`, label: `Risk ${risk} of 5`, text: '▲'.repeat(risk) });
}

/** Bodies that a mission leads to, in order. */
export function missionStops(game: Game, mission: Mission): Body[] {
  return mission.steps.map((step) => (step.kind === 'voyage'
    ? game.universe.system(step.systemId).gateway : game.universe.body(step.bodyId)));
}

/** Distance from the ship to the first stop that is still ahead. */
export function missionDistance(game: Game, mission: Mission): string {
  return formatDistance(Math.max(0, game.stateRelativeTo(game.log.bodyOfStep(mission)).altitude));
}

/** One row in a list of missions. */
export function missionRow(game: Game, mission: Mission, selected: boolean, onPick: () => void): HTMLElement {
  return h('button', { class: `row-button mission ${selected ? 'selected' : ''}`, onclick: onPick },
    h('span', { class: 'name', text: mission.title }),
    h('span', { class: 'side' }, riskPips(mission.risk), h('b', { text: `${mission.reward} cr` })),
    h('span', { class: 'sub', text: `${stepText(game, mission)}  ·  ${missionDistance(game, mission)}` }));
}

/** Everything about one mission. */
export function missionDetails(game: Game, mission: Mission): HTMLElement {
  const stops = mission.steps.map((_, i) => {
    const text = stepText(game, { ...mission, current: i });
    const state = i < mission.current ? 'done' : i === mission.current ? 'now' : '';
    return h('li', { class: state, text });
  });
  const facts: Array<[string, string]> = [['Pay', `${mission.reward} cr`], ['Distance', missionDistance(game, mission)]];
  if (mission.rush) facts.push(['Bonus', `${mission.rush.bonus} cr within ${formatTime(mission.rush.seconds)}`]);
  if (mission.cargo) facts.push(['Load', `${mission.cargo.label}, ${mission.cargo.mass} t`]);
  return h('div', { class: 'details-block' },
    h('h3', { text: mission.title }),
    h('p', { class: 'client' }, `${mission.client}  `, riskPips(mission.risk)),
    h('p', { text: mission.brief }),
    h('ol', { class: 'steps' }, ...stops),
    factList(facts),
    currentStep(mission).kind === 'assist'
      ? h('p', { class: 'note', text: 'Pass on the side the planet is leaving. The path shows the gain.' }) : null);
}

export function factList(facts: Array<[string, string]>): HTMLElement {
  return h('dl', {}, ...facts.flatMap(([name, value]) => [h('dt', { text: name }), h('dd', { text: value })]));
}
