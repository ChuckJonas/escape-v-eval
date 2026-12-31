import { formatDistance, formatTime } from '../core/format.ts';
import type { Game } from '../game/game.ts';
import { MAX_SIDE_MISSIONS } from '../game/missionLog.ts';
import type { Mission } from '../game/missions.ts';
import { estimateTrip } from '../nav/estimate.ts';
import type { Body } from '../sim/body.ts';
import type { StarSystem } from '../sim/system.ts';
import { h } from './dom.ts';
import { MapView, type MapSelection } from './mapView.ts';
import { factList, missionDetails, missionRow, missionStops } from './missionCard.ts';
import { bodyFacts, bodyTags, describeBody, describeSystem, systemFacts } from './places.ts';
import { dialog, listWithDetails, stepTab, tabBar, type Screen, type Tab } from './screens.ts';

type TabId = 'missions' | 'places' | 'stars';

type Entry =
  | { kind: 'mission'; mission: Mission; offered: boolean }
  | { kind: 'body'; body: Body }
  | { kind: 'star'; system: StarSystem };

const TABS: ReadonlyArray<Tab<TabId>> = [
  { id: 'missions', name: 'Missions' }, { id: 'places', name: 'This system' }, { id: 'stars', name: 'Stars' },
];

/** The map, with a list of missions, places, and stars to go to. */
export class TargetsScreen implements Screen {
  readonly name = 'targets';
  readonly closable = true;
  readonly element = h('div', { class: 'screen' });
  private readonly game: Game;
  private readonly close: () => void;
  private readonly map: MapView;
  private tab: TabId;
  private selected: Entry | null = null;

  constructor(game: Game, close: () => void) {
    this.game = game;
    this.close = close;
    this.map = new MapView(game);
    this.map.onPick = (pick) => this.pickOnMap(pick);
    const { target } = game.log;
    this.tab = target?.kind === 'place' ? 'places' : 'missions';
    if (target?.kind === 'place') this.selected = { kind: 'body', body: game.log.targetBody };
    else if (game.log.targetMission) this.selected = { kind: 'mission', mission: game.log.targetMission, offered: false };
    this.render();
  }

  onKey(code: string): boolean {
    if (code === 'KeyT') {
      this.close();
      return true;
    }
    if (code === 'Tab') {
      this.game.log.targetNext();
      this.tab = 'missions';
      this.selected = { kind: 'mission', mission: this.game.log.targetMission!, offered: false };
      this.render(true);
      return true;
    }
    const tab = stepTab(TABS, this.tab, code);
    if (!tab) return false;
    this.show(tab);
    return true;
  }

  frame(dt: number): void {
    this.map.frame(dt);
  }

  private show(tab: TabId): void {
    this.tab = tab;
    this.selected = null;
    this.render(true);
  }

  private entries(): Entry[] {
    const { game } = this;
    switch (this.tab) {
      case 'missions':
        return [
          ...[game.log.main, ...game.log.side].map((mission): Entry => ({ kind: 'mission', mission, offered: false })),
          ...game.log.radioOffers.map((mission): Entry => ({ kind: 'mission', mission, offered: true })),
        ];
      case 'places': {
        // Each planet is followed by its moons.
        const list: Body[] = [...game.system.stars.slice(0, 1)];
        for (const planet of game.system.planets) list.push(planet, ...planet.children);
        return list.map((body): Entry => ({ kind: 'body', body }));
      }
      case 'stars':
        return game.universe.neighbours(game.system)
          .sort((a, b) => a.tier - b.tier || this.distanceTo(a) - this.distanceTo(b))
          .map((system): Entry => ({ kind: 'star', system }));
    }
  }

  private distanceTo(system: StarSystem): number {
    return Math.hypot(system.x - this.game.ship.x, system.y - this.game.ship.y);
  }

  private isSelected(entry: Entry): boolean {
    const s = this.selected;
    if (!s || s.kind !== entry.kind) return false;
    if (s.kind === 'mission' && entry.kind === 'mission') return s.mission === entry.mission;
    if (s.kind === 'body' && entry.kind === 'body') return s.body === entry.body;
    return s.kind === 'star' && entry.kind === 'star' && s.system === entry.system;
  }

  private select(entry: Entry): void {
    // A second press on the same row takes it.
    if (this.isSelected(entry) && document.activeElement?.classList.contains('selected')) {
      this.take(entry);
      return;
    }
    this.selected = entry;
    this.render(true);
  }

  private pickOnMap(pick: NonNullable<MapSelection>): void {
    if (pick.kind === 'star' && pick.system !== this.game.system) {
      this.tab = 'stars';
      this.selected = { kind: 'star', system: pick.system };
    } else {
      this.tab = 'places';
      this.selected = { kind: 'body', body: pick.kind === 'body' ? pick.body : pick.system.stars[0]! };
    }
    this.render(true);
  }

  private take(entry: Entry): void {
    const { game } = this;
    if (entry.kind === 'mission') {
      if (entry.offered) {
        if (!game.log.accept(entry.mission)) return;
      } else game.log.setTarget({ kind: 'mission', missionId: entry.mission.id });
    } else if (entry.kind === 'body') game.log.setTarget({ kind: 'place', bodyId: entry.body.id });
    else game.log.chooseStar(entry.system);
    this.close();
  }

  private render(focus = false): void {
    const { game } = this;
    const entries = this.entries();
    if (!this.selected || !entries.some((e) => this.isSelected(e))) this.selected = entries[0] ?? null;
    const { selected } = this;
    this.map.stops = [];
    if (selected?.kind === 'mission') {
      this.map.selection = { kind: 'body', body: game.log.bodyOfStep(selected.mission) };
      this.map.stops = missionStops(game, selected.mission);
    } else this.map.selection = selected;

    const content = listWithDetails(
      entries.map((entry) => this.row(entry)), entries.findIndex((e) => this.isSelected(e)),
      this.map.element, selected ? [this.details(selected)] : [],
    );
    this.element.replaceChildren(dialog('Where to?', `You are at ${game.system.name}. The game is paused.`, 'targets', [
      h('div', { class: 'bar-row' }, tabBar(TABS, this.tab, (id) => this.show(id))),
      h('div', { class: 'dialog-body' }, content),
    ], this.close));
    const row = this.element.querySelector<HTMLElement>('.row-button.selected');
    row?.scrollIntoView({ block: 'nearest' });
    if (focus) row?.focus();
  }

  private row(entry: Entry): HTMLElement {
    const { game } = this;
    const selected = this.isSelected(entry);
    const onPick = () => this.select(entry);
    if (entry.kind === 'mission') {
      const row = missionRow(game, entry.mission, selected, onPick);
      if (entry.offered) row.append(h('span', { class: 'tag plain', text: 'radio offer' }));
      else if (entry.mission === game.log.targetMission) row.append(h('span', { class: 'tag good', text: 'current target' }));
      return row;
    }
    if (entry.kind === 'body') {
      const { body } = entry;
      const distance = formatDistance(Math.max(0, game.stateRelativeTo(body).altitude));
      return h('button', { class: `row-button ${body.parent ? 'moon' : ''} ${selected ? 'selected' : ''}`, onclick: onPick },
        h('span', { class: 'name' }, h('i', { class: 'dot', style: `background:${body.look.base}` }), body.name),
        h('span', { class: 'side', text: distance }),
        h('span', { class: 'sub', text: describeBody(body) }),
        h('span', { class: 'tags' }, ...bodyTags(game, body).map((t) => h('span', { class: `tag ${t.tone}`, text: t.text }))));
    }
    const { system } = entry;
    return h('button', { class: `row-button ${selected ? 'selected' : ''}`, onclick: onPick },
      h('span', { class: 'name' }, h('i', { class: 'dot', style: `background:${system.stars[0]!.look.light}` }), system.name),
      h('span', { class: 'side', text: formatDistance(this.distanceTo(system)) }),
      h('span', { class: 'sub', text: describeSystem(system) }),
      h('span', { class: 'tags' }, game.visited.has(system.id) ? h('span', { class: 'tag plain', text: 'visited' }) : null));
  }

  private details(entry: Entry): HTMLElement {
    const { game } = this;
    if (entry.kind === 'mission') {
      const { mission, offered } = entry;
      const full = offered && game.log.side.length >= MAX_SIDE_MISSIONS;
      const main = mission.kind === 'main';
      return h('div', {}, missionDetails(game, mission), this.trip(game.log.bodyOfStep(mission), mission),
        h('div', { class: 'actions' },
          h('button', {
            class: 'primary', disabled: full, onclick: () => this.take(entry),
            text: full ? 'No room for more contracts' : offered ? 'Accept' : 'Set as target',
          }),
          !offered && !main ? h('button', {
            class: 'minor', text: 'Drop it',
            onclick: () => {
              game.log.drop(mission);
              this.selected = null;
              this.render(true);
            },
          }) : null));
    }
    if (entry.kind === 'body') {
      const { body } = entry;
      return h('div', {},
        h('div', { class: 'details-block' }, h('h3', { text: body.name }), h('p', { text: describeBody(body) }), factList(bodyFacts(game, body))),
        this.trip(body, null),
        h('div', { class: 'actions' }, h('button', { class: 'primary', text: 'Set as target', onclick: () => this.take(entry) })));
    }
    const { system } = entry;
    return h('div', {},
      h('div', { class: 'details-block' }, h('h3', { text: system.name }), h('p', { text: describeSystem(system) }), factList(systemFacts(game, system))),
      this.trip(system.gateway, null),
      h('div', { class: 'actions' }, h('button', { class: 'primary', text: 'Set as target', onclick: () => this.take(entry) })));
  }

  /** What the trip would cost. Worked out a moment later, so that the list stays quick. */
  private trip(body: Body, mission: Mission | null): HTMLElement {
    const line = h('p', { class: 'trip', text: 'Working out a course…' });
    setTimeout(() => {
      if (!line.isConnected) return;
      const plan = estimateTrip(this.game, body, mission);
      if (!plan) {
        line.textContent = this.game.ship.landed?.bodyId === body.id ? 'You are here.' : 'No course from here at this moment.';
        return;
      }
      line.textContent = `Trip: ${formatTime(plan.seconds)}, ${Math.round(plan.deltaV)} m/s, `
        + (plan.fuelShare > 1 ? 'more than the fuel on board' : `${Math.max(1, Math.round(plan.fuelShare * 100))} % of your range`);
      line.classList.toggle('bad', plan.fuelShare > 0.9);
    }, 40);
    return line;
  }
}
