/** Targets and map: the jobs, the places of this system, and the stars around it. */
import { motion } from '../core/math.ts';
import * as format from '../core/format.ts';
import type { Game, Selection } from '../game/game.ts';
import { portStock } from '../game/economy.ts';
import { currentStep, stepPlace, stepSystemId, type Mission } from '../game/missions.ts';
import { moduleDef } from '../game/modules.ts';
import { Timetable } from '../guidance/timetable.ts';
import type { Intent } from '../guidance/navigator.ts';
import { bodyPlace, type Place } from '../guidance/place.ts';
import type { TapAction } from '../input/controls.ts';
import { MASS_UNIT } from '../sim/tuning.ts';
import type { Archetype, Body } from '../universe/types.ts';
import { ringOf } from '../universe/universe.ts';
import { DeparturesView } from './departures.ts';
import { h } from './dom.ts';
import { MapCanvas } from './map-canvas.ts';
import type { Menu } from './menu.ts';
import { danger, jobDistance } from './offers.ts';

type Tab = 'jobs' | 'places' | 'stars';

/** One line of the list. */
interface Row {
  id: string;
  title: string;
  detail: string;
  far: string;
  tag?: string;
  /** Magenta mark for the current target. */
  current?: boolean;
  more: string[];
  actions: { label: string; primary?: boolean; disabled?: boolean; run: () => void; stay?: boolean }[];
  place?: Place;
  intent?: Intent;
  systemId?: string;
}

const STAR_WORDS: Record<Archetype, string> = {
  home: 'home, quiet yellow sun', yellow: 'yellow sun', orange: 'orange sun', giant: 'blue giant, hot and wide', binary: 'double star',
  flare: 'flare star, find shadow', pulsar: 'pulsar, sweeping beams', blackhole: 'black hole',
};

/** Milliseconds per frame for the timetable of the selected place. */
const PLAN_BUDGET = 6;

export class MapMenu implements Menu {
  readonly el = h('div', { class: 'menu map-menu' });
  private game: Game;
  private onClose: () => void;
  private chart: MapCanvas;
  private tab: Tab = 'jobs';
  private selected = '';
  private rows: { heading: string; rows: Row[] }[] = [];
  private list = h('div', { class: 'list' });
  private tabs = h('nav', { class: 'tabs' });
  private title = h('h1');
  private note = h('span', { class: 'dim' });
  private departures = new DeparturesView();
  private table: Timetable;

  /** `show` selects a job at once. */
  constructor(game: Game, onClose: () => void, show = '') {
    this.game = game;
    this.onClose = onClose;
    this.table = new Timetable(game.flight);
    this.chart = new MapCanvas(game);
    this.chart.onPick = (id) => this.pick(id);
    this.el.append(h('div', { class: 'map-sheet', role: 'dialog', 'aria-label': 'Targets and map' },
      h('header', {}, h('div', {}, this.title, this.note), h('button', { type: 'button', class: 'close', 'data-skip': true, onclick: onClose }, 'Close', h('kbd', {}, 'T'))),
      h('div', { class: 'chart-box' }, this.chart.el),
      this.tabs, this.list));
    const { selection } = game;
    this.selected = show || (selection.kind === 'mission' ? selection.id : '');
    this.build();
  }

  tap(action: TapAction): boolean {
    if (action === 'tabNext' || action === 'tabPrevious') {
      const tabs: Tab[] = ['jobs', 'places', 'stars'];
      this.show(tabs[(tabs.indexOf(this.tab) + (action === 'tabNext' ? 1 : 2)) % 3]!);
      return true;
    }
    if (action === 'next') {
      this.game.nextMission();
      this.tab = 'jobs';
      this.selected = this.game.selection.kind === 'mission' ? this.game.selection.id : '';
      this.build();
      return true;
    }
    return false;
  }

  frame(): void {
    const row = this.current;
    if (this.tab === 'stars') this.chart.drawStars(row?.systemId ?? null);
    else this.chart.drawSystem(row?.place ?? null);
    const usable = !!row?.place && row.place.system === this.game.system && !!this.game.ship.landed && row.place.body !== this.game.ship.landed.body;
    this.departures.el.classList.toggle('gone', !usable);
    if (!usable) return;
    this.table.advance(row.place!, row.intent ?? { kind: 'land' }, PLAN_BUDGET);
    this.departures.update(this.table, this.game.flight.t);
  }

  private get current(): Row | undefined {
    return this.rows.flatMap((g) => g.rows).find((r) => r.id === this.selected);
  }

  private show(tab: Tab): void {
    this.tab = tab;
    this.selected = '';
    this.build();
  }

  /** A click on the chart selects the matching line. */
  private pick(id: string): void {
    if (this.tab === 'jobs') {
      const job = this.rows.flatMap((g) => g.rows).find((r) => r.place?.body?.id === id);
      if (job) this.selected = job.id;
      else {
        this.tab = 'places';
        this.selected = id;
      }
    } else this.selected = id;
    this.build();
    this.list.querySelector('.row.on')?.scrollIntoView({ block: 'nearest' });
  }

  private build(): void {
    const { game } = this;
    this.rows = this.tab === 'jobs' ? this.jobRows() : this.tab === 'places' ? this.placeRows() : this.starRows();
    this.selected = this.current ? this.selected : this.rows.flatMap((g) => g.rows).find((r) => r.current)?.id ?? this.rows[0]?.rows[0]?.id ?? '';
    this.title.textContent = this.tab === 'stars' ? 'Stars nearby' : game.system.name;
    this.note.textContent = this.tab === 'stars' ? 'Currents link neighbouring stars' : STAR_WORDS[game.system.archetype];
    this.tabs.replaceChildren(...([['jobs', 'Jobs'], ['places', 'Places'], ['stars', 'Stars']] as const).map(([id, label]) =>
      h('button', { type: 'button', class: `tab ${this.tab === id ? 'on' : ''}`, 'data-skip': true, onclick: () => this.show(id) }, label)));
    this.list.replaceChildren(...this.rows.flatMap(({ heading, rows }) => [heading ? h('h2', {}, heading) : null, ...rows.map((r) => this.row(r))]).filter((n) => n !== null));
    const on = this.list.querySelector<HTMLElement>('.row.on > button');
    on?.focus({ preventScroll: true });
  }

  private row(row: Row): HTMLElement {
    const on = row.id === this.selected;
    const primary = row.actions.find((a) => a.primary && !a.disabled);
    const run = (a: Row['actions'][number]) => (): void => {
      a.run();
      if (a.stay) this.build();
      else this.onClose();
    };
    const head = h('button', {
      type: 'button', class: 'row-head',
      onclick: () => {
        if (on && primary) return run(primary)();
        this.selected = row.id;
        this.build();
      },
    },
      h('span', { class: 'name' }, row.current ? h('i', { class: 'mark' }, '◆ ') : null, row.title), h('span', { class: 'far' }, row.far),
      h('span', { class: 'detail' }, row.detail), row.tag ? h('span', { class: 'tag' }, row.tag) : null);
    const el = h('div', { class: `row ${on ? 'on' : ''}` }, head);
    if (on) {
      el.append(...row.more.map((m) => h('p', {}, m)), this.departures.el,
        h('div', { class: 'buttons' }, ...row.actions.map((a) => h('button', { type: 'button', class: a.primary ? 'primary' : 'plain', disabled: a.disabled ?? false, onclick: run(a) }, a.label))));
    }
    return el;
  }

  // --- Jobs --------------------------------------------------------------------------------------

  private jobRow(mission: Mission, accepted: boolean): Row {
    const { game } = this;
    const step = currentStep(mission);
    const place = stepPlace(game.universe, step);
    const { express, fragile } = mission;
    const more = [mission.brief];
    if (mission.steps.length > 1) more.push(`Step ${mission.at + 1} of ${mission.steps.length}: ${step.label}.`);
    if (express) more.push(accepted ? 'The express bonus is melting.' : `Bonus up to ${format.money(express.bonus)}. The clock starts when you accept.`);
    if (fragile?.broken) more.push('It rattles. Half pay.');
    if (place.system !== game.system) more.push(`In the ${place.system.name} system: ${STAR_WORDS[place.system.archetype]}.`);
    const current = game.selection.kind === 'mission' && game.selection.id === mission.id;
    const select = (): void => game.selectMission(mission.id);
    return {
      id: mission.id, title: mission.title, detail: step.label, far: jobDistance(game, mission),
      tag: `${format.money(mission.pay)} · risk ${'●'.repeat(danger(mission))}`, current, more, place, systemId: stepSystemId(step),
      actions: accepted
        ? [{ label: current ? 'Stay on it' : 'Fly this one', primary: true, run: select },
            ...(mission.main ? [] : [{ label: 'Drop the job', run: () => game.drop(mission.id), stay: true }])]
        : [{ label: 'Accept', primary: true, disabled: game.freeContracts <= 0, stay: true, run: () => { game.accept(mission.id); } },
            { label: 'Accept and fly', disabled: game.freeContracts <= 0, run: () => { if (game.accept(mission.id)) select(); } }],
    };
  }

  private jobRows(): { heading: string; rows: Row[] }[] {
    const { game } = this;
    return [
      { heading: 'In your hold', rows: game.run.missions.map((m) => this.jobRow(m, true)) },
      { heading: game.freeContracts > 0 ? `On offer, room for ${game.freeContracts}` : 'On offer, but the hold is full', rows: game.offers.map((m) => this.jobRow(m, false)) },
    ];
  }

  // --- Places ---------------------------------------------------------------------------------------

  private placeRows(): { heading: string; rows: Row[] }[] {
    const { game } = this;
    const { system, ship, flight } = game;
    const row = (body: Body): Row => {
      const place = bodyPlace(system, body);
      const p = place.motion(flight.t, motion());
      const distance = Math.max(0, Math.hypot(p.x - ship.x, p.y - ship.y) - body.radius);
      const here = ship.landed?.body === body;
      const selection: Selection = { kind: 'body', bodyId: body.id };
      return {
        id: body.id, title: body.name, detail: kindOf(body), far: here ? 'you are here' : format.distance(distance), tag: serviceOf(body),
        current: game.selection.kind === 'body' && game.selection.bodyId === body.id, place, systemId: system.id,
        ...(body.solid ? {} : { intent: { kind: 'pass' as const } }),
        more: [
          `Mass ${format.mass(body.mu / MASS_UNIT)}, pull at the ground ${(body.mu / body.radius ** 2).toFixed(1)} m/s².`,
          ...(body.station ? [`${body.station.name}. ${body.station.tier === 'port' ? `Sells ${portStock(system, body.station).map((id) => moduleDef(id).name).join(', ')}.` : ''}`] : []),
          ...warningsOf(body),
        ],
        actions: [{ label: here ? 'You are here' : body.solid ? 'Fly here' : 'Fly to an orbit', primary: true, disabled: here, run: () => game.select(selection) }],
      };
    };
    const at = (b: Body): number => {
      const p = bodyPlace(system, b).motion(flight.t, motion());
      return Math.hypot(p.x - ship.x, p.y - ship.y);
    };
    const sorted = [...system.bodies].sort((a, b) => at(a) - at(b));
    return [
      { heading: 'Stations', rows: sorted.filter((b) => b.station).map(row) },
      { heading: 'Everything else', rows: sorted.filter((b) => !b.station).map(row) },
    ];
  }

  // --- Stars -------------------------------------------------------------------------------------------

  private starRows(): { heading: string; rows: Row[] }[] {
    const { game } = this;
    const { universe, system, run } = game;
    const ids = new Set<string>(['0,0']);
    for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) if (Math.abs(di) + Math.abs(dj) <= 2) ids.add(`${system.i + di},${system.j + dj}`);
    for (const m of run.missions) ids.add(stepSystemId(currentStep(m)));
    // A click on the chart can add any star.
    if (this.tab === 'stars' && /^-?\d+,-?\d+$/.test(this.selected)) ids.add(this.selected);
    ids.delete(system.id);
    const rows = [...ids].map((id): Row & { jumps: number } => {
      const [i, j] = id.split(',').map(Number) as [number, number];
      const s = universe.sketch(i, j);
      const jumps = Math.abs(i - system.i) + Math.abs(j - system.j);
      const job = run.missions.find((m) => stepSystemId(currentStep(m)) === id);
      const visited = run.visitedSystems.includes(id);
      return {
        jumps, id, systemId: id, title: s.name, detail: STAR_WORDS[s.archetype], far: `${jumps} jump${jumps > 1 ? 's' : ''}`,
        tag: `risk ${'●'.repeat(Math.min(5, 1 + ringOf(i, j)))}${job ? ` · ${job.title}` : ''}`,
        current: game.selection.kind === 'system' && game.selection.systemId === id,
        more: [
          visited ? 'You have been there.' : 'You have not been there yet.',
          `${ringOf(i, j)} jump${ringOf(i, j) === 1 ? '' : 's'} from home. Pay and prices rise with every jump out.`,
        ],
        actions: [{ label: 'Fly there', primary: true, run: () => game.select({ kind: 'system', systemId: id }) }],
      };
    });
    rows.sort((a, b) => a.jumps - b.jumps);
    return [{ heading: '', rows }];
  }
}

function kindOf(body: Body): string {
  const surface: Record<string, string> = { gas: 'gas giant', iron: 'iron world, very heavy', plasma: 'star', void: 'black hole', pulsar: 'neutron star' };
  const word = surface[body.surface] ?? `${body.surface} world`;
  if (body.kind === 'moon') return `moon of ${body.parent!.name}`;
  return body.kind === 'comet' ? 'comet, no station' : word;
}

function serviceOf(body: Body): string {
  switch (body.station?.tier) {
    case 'port': return 'fuel · repairs · workshop';
    case 'depot': return 'fuel · repairs';
    case 'outpost': return 'fuel';
    default: return body.solid ? 'no station' : 'no landing';
  }
}

function warningsOf(body: Body): string[] {
  const list: string[] = [];
  if (body.surface === 'gas') list.push('No ground under the clouds. A ram scoop collects fuel from the upper air.');
  if (body.kind === 'star') list.push('Hot. The dashed red line marks where the hull starts to suffer.');
  if (body.groundHeat > 0) list.push('The ground burns the hull while you stand on it.');
  if (body.radiation ?? body.parent?.radiation) list.push('Radiation belt nearby.');
  if (body.hasRings || body.parent?.hasRings) list.push('Rocks in the ring.');
  if (body.air && body.solid) list.push('Air slows you down, and heats you up if you come in too fast.');
  return list;
}
