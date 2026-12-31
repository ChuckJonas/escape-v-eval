import { formatMoney } from '../core/format.ts';
import { Rng } from '../core/rng.ts';
import type { Game } from '../game/game.ts';
import { MAX_SIDE_MISSIONS } from '../game/missionLog.ts';
import type { Mission } from '../game/missions.ts';
import {
  MODULE_BAYS, netPrice, resaleValue, upgrade, UPGRADES, type Upgrade,
} from '../game/upgrades.ts';
import type { Body } from '../sim/body.ts';
import { maxAcceleration, remainingDeltaV } from '../sim/ship.ts';
import { h } from './dom.ts';
import { MapView } from './mapView.ts';
import { missionDetails, missionRow, missionStops } from './missionCard.ts';
import { dialog, listWithDetails, stepTab, tabBar, type Screen, type Tab } from './screens.ts';

type TabId = 'service' | 'contracts' | 'yard';

/** How many parts a yard has on its shelves. */
const SHELF_SIZE = 9;

/** Parts on sale at a yard. Each yard has its own choice, which stays the same during a run. */
function shelf(game: Game, body: Body): Upgrade[] {
  const tier = game.universe.systemOf(body).tier;
  const rng = new Rng(game.universe.seed, body.id, 'shelf');
  const possible = UPGRADES.filter((u) => u.price > 0 && u.tier <= tier);
  // A stronger engine and a larger tank are always worth a trip to a yard.
  const engines = rng.shuffle(possible.filter((u) => u.slot === 'engine')).slice(0, 2);
  const tanks = rng.shuffle(possible.filter((u) => u.slot === 'tank')).slice(0, 2);
  const modules = rng.shuffle(possible.filter((u) => u.slot === 'module'))
    .slice(0, SHELF_SIZE - engines.length - tanks.length);
  return [...engines, ...tanks, ...modules].sort((a, b) => a.price - b.price);
}

/** The station: fuel, repairs, contracts, and upgrades. Opens where the ship has landed. */
export class StationScreen implements Screen {
  readonly name = 'station';
  readonly closable = true;
  readonly element = h('div', { class: 'screen' });
  private readonly game: Game;
  private readonly body: Body;
  private readonly close: () => void;
  private readonly onTrade: () => void;
  private readonly map: MapView;
  private readonly tabs: Tab<TabId>[];
  private tab: TabId = 'service';
  private selected: Mission | null = null;

  constructor(game: Game, body: Body, close: () => void, onTrade: () => void) {
    this.game = game;
    this.body = body;
    this.close = close;
    this.onTrade = onTrade;
    this.map = new MapView(game);
    this.tabs = [{ id: 'service', name: 'Service' }, { id: 'contracts', name: 'Contracts' }];
    if (body.port!.yard) this.tabs.push({ id: 'yard', name: 'Upgrades' });
    this.render();
  }

  onKey(code: string): boolean {
    const tab = stepTab(this.tabs, this.tab, code);
    if (!tab) return false;
    this.show(tab);
    return true;
  }

  frame(dt: number): void {
    if (this.tab === 'contracts') this.map.frame(dt);
  }

  private show(tab: TabId): void {
    this.tab = tab;
    this.render();
    this.element.querySelector<HTMLElement>('.dialog-body .selected, .dialog-body .primary:not(:disabled)')?.focus();
  }

  /** Does something, then draws the page again with the focus where it was. */
  private act(action: () => void): void {
    const buttons = () => [...this.element.querySelectorAll<HTMLElement>('.dialog-body button')];
    const at = buttons().indexOf(document.activeElement as HTMLElement);
    action();
    this.onTrade();
    this.render();
    const list = buttons();
    const isOpen = (b: HTMLElement | undefined) => b !== undefined && !(b as HTMLButtonElement).disabled;
    const next = list[Math.min(Math.max(at, 0), list.length - 1)];
    // Never move the focus to a button that sells something.
    if (isOpen(next)) next!.focus();
    else list.find((b) => isOpen(b) && b.classList.contains('primary'))?.focus();
  }

  private render(): void {
    const { game, body } = this;
    const content = this.tab === 'service' ? this.service() : this.tab === 'contracts' ? this.contracts() : this.yard();
    const money = h('span', { class: `wallet ${game.money < 0 ? 'debt' : ''}`, text: formatMoney(game.money) });
    const bar = h('div', { class: 'bar-row' }, tabBar(this.tabs, this.tab, (id) => this.show(id)));
    this.element.replaceChildren(dialog(
      body.port!.name, body.port!.yard ? 'Fuel, repairs, contracts, and a yard' : 'Fuel, repairs, and contracts',
      'station', [bar, h('div', { class: 'dialog-body' }, content)], this.close, money,
    ));
  }

  private service(): HTMLElement {
    const { game } = this;
    const { ship } = game;
    const room = ship.stats.fuelCapacity - ship.fuel;
    const fuel = game.services.affordableFuel();
    const damage = ship.stats.maxHull - ship.hull;
    const repair = game.services.affordableRepair();
    const onCredit = game.money < fuel * game.services.fuelPrice - 1;
    const service = (
      name: string, share: number, state: string, price: string,
      action: { text: string; enabled: boolean; run: () => void },
    ) => h('div', { class: 'service' },
      h('div', { class: 'service-head' }, h('h3', { text: name }), h('span', { text: state })),
      h('div', { class: 'bar' }, h('i', { style: `transform: scaleX(${share.toFixed(3)})` })),
      h('div', { class: 'service-foot' },
        h('span', { class: 'sub', text: price }),
        h('button', { class: 'primary', text: action.text, disabled: !action.enabled, onclick: () => this.act(action.run) })));

    return h('div', { class: 'services' },
      service(
        'Fuel', ship.fuel / ship.stats.fuelCapacity,
        `${ship.fuel.toFixed(1)} of ${ship.stats.fuelCapacity} t`, `${game.services.fuelPrice} cr per tonne`,
        room < 0.05 ? { text: 'Tank is full', enabled: false, run: () => {} } : {
          text: fuel < 0.05 ? 'No money for fuel'
            : `${onCredit ? `${fuel.toFixed(1)} t on credit` : fuel < room - 0.05 ? `Buy ${fuel.toFixed(1)} t` : 'Fill up'}: `
              + `${Math.round(fuel * game.services.fuelPrice)} cr`,
          enabled: fuel >= 0.05,
          run: () => game.services.buyFuel(fuel),
        },
      ),
      service(
        'Hull', ship.hull / ship.stats.maxHull,
        `${Math.ceil(ship.hull)} of ${ship.stats.maxHull}`, `${game.services.repairPrice} cr per point`,
        damage < 0.5 ? { text: 'Hull is sound', enabled: false, run: () => {} } : {
          text: repair < 0.5 ? 'No money for repairs'
            : `${repair < damage - 0.5 ? `Patch up ${Math.round(repair)}` : 'Repair'}: `
              + `${Math.round(repair * game.services.repairPrice)} cr`,
          enabled: repair >= 0.5,
          run: () => game.services.repair(repair),
        },
      ),
      h('div', { class: 'service' },
        h('div', { class: 'service-head' }, h('h3', { text: 'Your parts' }), h('span', { text: `${game.loadout.modules.length} of ${MODULE_BAYS} bays` })),
        ...this.ownedParts()),
      game.money < 0 ? h('p', { class: 'note', text: 'You owe the Union money. The next pay settles it first.' }) : null,
    );
  }

  /** Parts can be sold at every port, not only at yards. */
  private ownedParts(): HTMLElement[] {
    const { game } = this;
    const ids = [game.loadout.engine, game.loadout.tank, ...game.loadout.modules];
    return ids.map((id) => {
      const part = upgrade(id);
      return h('div', { class: 'part owned' },
        h('span', { class: 'name', text: part.name }), h('span', { class: 'sub', text: part.effect }),
        part.price > 0
          ? h('button', { class: 'minor', text: `Sell for ${resaleValue(id)} cr`, onclick: () => this.act(() => game.services.sell(id)) })
          : h('span', { class: 'sub', text: 'standard' }));
    });
  }

  private yard(): HTMLElement {
    const { game } = this;
    const { ship } = game;
    return h('div', { class: 'yard' },
      h('p', { class: 'ship-line', text:
        `Acceleration ${maxAcceleration(ship).toFixed(0)} m/s²  ·  range ${Math.round(remainingDeltaV(ship))} m/s  ·  `
        + `${MODULE_BAYS - game.loadout.modules.length} free bays` }),
      ...shelf(game, this.body).map((part) => {
        const problem = game.services.buyProblem(part.id);
        const price = netPrice(game.loadout, part.id);
        return h('div', { class: `part ${problem === 'Installed' ? 'installed' : ''}` },
          h('span', { class: 'name', text: part.name }),
          h('span', { class: 'sub', text: part.effect }),
          h('span', { class: 'text', text: part.text }),
          h('button', {
            class: problem ? 'minor' : 'primary', disabled: problem !== null,
            text: problem === 'Installed' ? problem : `${price <= 0 ? 'Swap, get back' : 'Buy for'} ${Math.abs(price)} cr`,
            title: problem ?? '',
            onclick: () => this.act(() => game.services.buy(part.id)),
          }),
          problem && problem !== 'Installed' ? h('span', { class: 'problem', text: problem }) : null);
      }));
  }

  private contracts(): HTMLElement {
    const { game } = this;
    const offers = game.log.board(this.body);
    if (!this.selected || !offers.includes(this.selected)) this.selected = offers[0] ?? null;
    const { selected } = this;
    this.map.selection = selected ? { kind: 'body', body: game.log.bodyOfStep(selected) } : null;
    this.map.stops = selected ? missionStops(game, selected) : [];
    const full = game.log.side.length >= MAX_SIDE_MISSIONS;
    const rows: HTMLElement[] = offers.map((m) =>
      missionRow(game, m, m === selected, () => this.act(() => (this.selected = m))));
    if (offers.length === 0) rows.push(h('p', { class: 'note', text: 'Nothing on the board. Come back later.' }));
    rows.push(h('p', { class: 'note', text: `You carry ${game.log.side.length} of ${MAX_SIDE_MISSIONS} contracts.` }));
    const details = selected ? [
      missionDetails(game, selected),
      h('button', {
        class: 'primary wide', text: full ? 'No room for more contracts' : 'Accept', disabled: full,
        onclick: () => this.act(() => game.log.accept(selected)),
      }),
    ] : [];
    return listWithDetails(rows, selected ? offers.indexOf(selected) : -1, this.map.element, details);
  }
}
