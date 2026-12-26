/** The counter of a station: fuel, repairs, workshop, and the job board. */
import * as format from '../core/format.ts';
import { MAX_SLOTS, fuelPrice, modulePrice, nextLevel, repairPrice, sellPrice, slotPrice } from '../game/economy.ts';
import type { Game } from '../game/game.ts';
import { moduleDef, type ModuleId } from '../game/modules.ts';
import { greeting } from '../game/story.ts';
import type { TapAction } from '../input/controls.ts';
import { h } from './dom.ts';
import { keepFocus, type Menu } from './menu.ts';
import { offerCard } from './offers.ts';

const TIER_NAMES = { port: 'Port', depot: 'Depot', outpost: 'Outpost' } as const;
const LEVELS = ['', 'I', 'II', 'III'];
type Tab = 'service' | 'workshop' | 'work';

export class StationMenu implements Menu {
  readonly el = h('div', { class: 'menu paper-menu' });
  private game: Game;
  private onClose: () => void;
  private onMap: (jobId: string) => void;
  private tab: Tab = 'service';

  constructor(game: Game, onClose: () => void, onMap: (jobId: string) => void) {
    this.game = game;
    this.onMap = onMap;
    this.onClose = onClose;
    this.build();
    queueMicrotask(() => this.el.querySelector<HTMLElement>('[data-key="fill"], [data-key="leave"]')?.focus());
  }

  tap(action: TapAction): boolean {
    if (action !== 'tabNext' && action !== 'tabPrevious') return false;
    const tabs: Tab[] = ['service', 'workshop', 'work'];
    this.show(tabs[(tabs.indexOf(this.tab) + (action === 'tabNext' ? 1 : 2)) % 3]!);
    return true;
  }

  private show(tab: Tab): void {
    this.tab = tab;
    keepFocus(this.el, () => this.build());
  }

  /** Runs a purchase and shows the result. */
  private do(action: () => void): () => void {
    return () => {
      action();
      keepFocus(this.el, () => this.build());
    };
  }

  private build(): void {
    const { game } = this;
    const { station, run } = game;
    if (!station) return;
    const body = game.ship.landed!.body;
    const scroll = this.el.querySelector('.sheet-body')?.scrollTop ?? 0;
    const tabButton = (id: Tab, label: string): HTMLElement =>
      h('button', { type: 'button', class: `tab ${this.tab === id ? 'on' : ''}`, 'data-key': `tab-${id}`, onclick: () => this.show(id) }, label);
    this.el.replaceChildren(h('div', { class: `sheet station tab-${this.tab}`, role: 'dialog', 'aria-label': station.name },
      h('header', {},
        h('div', {},
          h('h1', {}, station.name),
          h('p', { class: 'dim' }, `${TIER_NAMES[station.tier]} on ${body.name}, ${game.system.name} system`)),
        h('div', { class: 'purse' }, h('b', { class: run.money < 0 ? 'debt' : '' }, format.money(run.money)), h('span', { class: 'dim' }, `score ${run.score}`))),
      h('p', { class: 'greeting' }, `${station.keeper}: “${greeting(station.seed, run.visits[body.id] ?? 0)}”`),
      h('nav', { class: 'tabs' }, tabButton('service', 'Service'), tabButton('workshop', 'Workshop'), tabButton('work', 'Work')),
      h('div', { class: 'sheet-body' }, this.service(), this.workshop(), this.work()),
      h('footer', {}, h('button', { type: 'button', class: 'primary', 'data-key': 'leave', onclick: this.onClose }, 'Back to the ship', h('kbd', {}, 'Space')))));
    this.el.querySelector('.sheet-body')!.scrollTop = scroll;
  }

  // --- Fuel and repairs ---------------------------------------------------------------

  private service(): HTMLElement {
    const { game } = this;
    const { ship, loadout, run, system } = game;
    const fuelRoom = loadout.tank - ship.fuel;
    const hullRoom = loadout.hull - ship.hull;
    const row = (name: string, value: number, top: number, unit: number, step: number, buy: (n: number) => void, key: string, all: string, open: boolean): HTMLElement => {
      const room = top - value;
      const affordable = Math.min(room, Math.max(0, run.money) / unit);
      const button = (label: string, amount: number, id: string): HTMLElement =>
        h('button', { type: 'button', class: 'buy', 'data-key': id, disabled: amount < 0.5 || !open, onclick: this.do(() => buy(amount)) },
          h('span', {}, label), h('b', {}, format.money(Math.ceil(amount * unit))));
      return h('div', { class: 'supply' },
        h('div', { class: 'supply-head' }, h('b', {}, name), h('span', {}, `${Math.floor(value)} of ${top}`)),
        h('div', { class: 'stock' }, h('i', { style: `width:${(value / top) * 100}%` }), h('u', { style: `left:${(value / top) * 100}%;width:${(affordable / top) * 100}%` })),
        open
          ? h('div', { class: 'buttons' },
              button(affordable < room - 0.5 ? `Buy ${Math.floor(affordable)}` : all, affordable, key),
              button(`+${step}`, Math.min(step, affordable), `${key}-step`))
          : h('p', { class: 'dim' }, 'No repairs at an outpost. Depots and ports have a crane.'));
    };
    return h('section', { class: 'service', 'data-tab': 'service' },
      h('h2', {}, 'Service'),
      row('Fuel', ship.fuel, loadout.tank, fuelPrice(system.ring), 10, (n) => game.buyFuel(n), 'fill', fuelRoom < 0.5 ? 'Full' : 'Fill up', true),
      row('Hull', ship.hull, loadout.hull, repairPrice(system.ring), 10, (n) => game.repair(n), 'repair', hullRoom < 0.5 ? 'Whole' : 'Repair all', game.canRepair),
      h('p', { class: 'dim small' }, 'Short of money? Modules can be sold in the workshop, at any station.'));
  }

  // --- Modules --------------------------------------------------------------------------------

  private workshop(): HTMLElement {
    const { game } = this;
    const { run, station } = game;
    const owned = Object.entries(run.modules).filter(([, level]) => level) as [ModuleId, number][];
    const free = run.slots - owned.length;
    const slots = h('div', { class: 'slots' },
      ...owned.map(([id, level]) => h('div', { class: 'slot full' },
        h('span', {}, `${moduleDef(id).name} ${moduleDef(id).prices.length > 1 ? LEVELS[level] : ''}`),
        h('button', { type: 'button', class: 'sell', 'data-key': `sell-${id}`, onclick: this.do(() => game.sellModule(id)) }, `Sell ${format.money(sellPrice(id, level))}`))),
      ...Array.from({ length: Math.max(0, free) }, () => h('div', { class: 'slot' }, 'empty slot')));
    const canExpand = station!.tier === 'port' && run.slots < MAX_SLOTS;
    const price = slotPrice(run.slots);
    return h('section', { class: 'workshop', 'data-tab': 'workshop' },
      h('h2', {}, 'Your ship'),
      slots,
      canExpand ? h('button', { type: 'button', class: 'buy', 'data-key': 'slot', disabled: run.money < price, onclick: this.do(() => game.buySlot()) }, h('span', {}, 'Add a slot'), h('b', {}, format.money(price))) : null,
      h('h2', {}, 'Workshop'),
      station!.tier === 'port'
        ? h('div', { class: 'modules' }, ...game.stationStock.map((id) => this.module(id, free)))
        : h('p', { class: 'dim' }, 'No workshop here. Ports build modules. The map shows which.'));
  }

  private module(id: ModuleId, free: number): HTMLElement {
    const { game } = this;
    const def = moduleDef(id);
    const have = game.run.modules[id] ?? 0;
    const level = nextLevel(id, game.run.modules, game.system.ring);
    const best = have >= def.prices.length;
    const price = level ? modulePrice(id, level) : 0;
    const noSlot = !have && free <= 0;
    const label = best ? 'Best there is' : !level ? `Level ${LEVELS[have + 1]} is sold farther out` : noSlot ? 'No empty slot' : have ? `Upgrade to ${LEVELS[level]}` : 'Install';
    return h('div', { class: `module ${have ? 'owned' : ''}` },
      h('div', { class: 'module-head' }, h('b', {}, `${def.name}${have && def.prices.length > 1 ? ` ${LEVELS[have]}` : ''}`)),
      h('p', {}, def.purpose),
      h('p', { class: 'effect' }, level ? def.effects[level - 1]! : def.effects[have - 1]!),
      h('button', { type: 'button', class: 'buy', 'data-key': `buy-${id}`, disabled: !level || noSlot || game.run.money < price, onclick: this.do(() => game.buyModule(id)) },
        h('span', {}, label), level ? h('b', {}, format.money(price)) : null));
  }

  // --- Jobs ---------------------------------------------------------------------------------------

  private work(): HTMLElement {
    const { game } = this;
    const { freeContracts } = game;
    return h('section', { class: 'work', 'data-tab': 'work' },
      h('h2', {}, 'Work'),
      h('p', { class: 'dim' }, freeContracts > 0 ? `Room for ${freeContracts} more. The main job always has its place.` : 'The hold is full. Deliver something first, or drop a job on the map.'),
      h('div', { class: 'offers' }, ...game.offers.map((offer) => offerCard(game, offer, {
        disabled: freeContracts <= 0, label: 'Accept', onAccept: this.do(() => game.accept(offer.id)), onMap: () => this.onMap(offer.id),
      }))));
  }
}
