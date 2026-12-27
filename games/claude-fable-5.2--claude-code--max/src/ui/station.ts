/**
 * The port screen: fuel and repairs, the contract board, and the shipyard.
 * Opened with Enter (or the PORT button) while the ship stands at a port.
 */

import { BOOSTER_MAX, BOOSTER_PRICE, BOOST_THRUST, BOOST_TIME, SELL_FRACTION } from '../game/balance';
import { KIND_NAMES, currentStep, type Mission } from '../game/missions';
import { describeBody } from '../game/places';
import type { Run } from '../game/run';
import type { Target } from '../game/targets';
import { FIXED_SLOTS, ITEMS, SLOT_NAMES, bayCount, buyCheck, canSell, getItem, hasItem, sellValue, type Item } from '../game/upgrades';
import { SystemMap, drawGalaxyChart, fitCanvas } from '../render/maps';
import { fmtMoney, fmtTime } from '../render/style';
import { button, el } from './dom';
import type { Host, Screen } from './screens';

type Tab = 'services' | 'contracts' | 'yard';

export class StationScreen implements Screen {
  readonly closable = true;
  private tab: Tab = 'services';
  /** Why the last action did not work. */
  private note = '';
  private painters: Array<() => void> = [];

  render(host: Host, redraw: () => void): HTMLElement {
    const run = host.run;
    const port = run.port();
    this.painters = [];
    if (!port) {
      return el('div', { class: 'sheet narrow' }, el('p', { text: 'The ship is not at a port.' }), button('BACK', () => host.resume(), { 'data-autofocus': '1' }));
    }
    const { station, body } = port;
    const act = (fn: () => string | null | void): (() => void) => () => {
      this.note = fn() ?? '';
      redraw();
    };
    const tabButton = (id: Tab, text: string): HTMLButtonElement =>
      button(
        text,
        () => {
          this.tab = id;
          this.note = '';
          redraw();
        },
        { 'aria-selected': String(this.tab === id), 'data-key': `tab-${id}`, 'data-autofocus': id === 'services' ? '1' : undefined },
      );

    const content =
      this.tab === 'services' ? this.services(run, act) : this.tab === 'contracts' ? this.contracts(run, act) : this.yard(run, station.shipyard, station.tier, act);

    return el(
      'div',
      { class: 'sheet' },
      el(
        'div',
        { class: 'sheet-head' },
        el('div', null, el('h1', { text: station.name.toUpperCase() }), el('div', { class: 'sub', text: `${describeBody(run.system, body)} ${body.name}, ${run.system.name} system` })),
        el('div', { class: run.money < 0 ? 'purse debt' : 'purse', text: `${fmtMoney(run.money)} credits` }),
      ),
      el('p', { class: 'dim', text: `${station.keeper}: “${station.greeting}”` }),
      el(
        'div',
        { class: 'tabs', role: 'tablist' },
        tabButton('services', 'FUEL & REPAIRS'),
        tabButton('contracts', `CONTRACTS (${run.offers().length})`),
        tabButton('yard', station.shipyard ? 'SHIPYARD' : 'SELL PARTS'),
      ),
      this.note ? el('p', { class: 'note', text: this.note }) : null,
      content,
      el('div', { class: 'sheet-foot' }, button('BACK TO THE SHIP', () => host.resume(), { class: 'primary', 'data-key': 'back' }), el('span', { class: 'dim', text: host.touch ? '' : 'Esc closes' })),
    );
  }

  paint(): void {
    for (const p of this.painters) p();
  }

  // -------------------------------------------------------------------------

  private services(run: Run, act: (fn: () => string | null | void) => () => void): HTMLElement {
    const port = run.port()!;
    const { ship, world } = run;
    const spec = world.spec;
    const prices = run.prices();
    const list = el('div', { class: 'list' });
    const cost = (units: number, price: number): string => `${fmtMoney(Math.ceil(units * price))} cr`;

    if (port.station.fuel) {
      const room = Math.floor(spec.fuelCap - ship.fuel + 1e-6);
      const some = Math.min(100, room);
      list.append(
        el(
          'div',
          { class: 'service' },
          el('div', null, el('div', { class: 'name', text: `Fuel  ${Math.round(ship.fuel)} / ${spec.fuelCap}` }), el('div', { class: 'dim', text: `${prices.fuel.toFixed(2)} credits per unit` })),
          el(
            'div',
            { class: 'buttons' },
            some < room ? button(`+${some}  ${cost(some, prices.fuel)}`, act(() => (run.refuel(some) > 0 ? null : 'Not enough money for fuel.')), { 'data-key': 'fuel-some' }) : null,
            button(room < 1 ? 'TANK FULL' : `FILL  ${cost(room, prices.fuel)}`, act(() => (run.refuel(room) > 0 ? null : 'Not enough money for fuel.')), { disabled: room < 1, class: 'primary', 'data-key': 'fuel-all' }),
          ),
          gauge(ship.fuel / spec.fuelCap),
        ),
      );
    } else {
      list.append(el('div', { class: 'service' }, el('div', { class: 'dim', text: 'This port sells no fuel.' })));
    }

    if (port.station.repair) {
      const room = Math.ceil(spec.hullMax - ship.hull - 1e-6);
      const some = Math.min(25, room);
      list.append(
        el(
          'div',
          { class: 'service' },
          el('div', null, el('div', { class: 'name', text: `Hull  ${Math.ceil(ship.hull)} / ${spec.hullMax}` }), el('div', { class: 'dim', text: `${prices.repair.toFixed(2)} credits per point` })),
          el(
            'div',
            { class: 'buttons' },
            some < room ? button(`+${some}  ${cost(some, prices.repair)}`, act(() => (run.repair(some) > 0 ? null : 'Not enough money for repairs.')), { 'data-key': 'hull-some' }) : null,
            button(room < 1 ? 'HULL SOUND' : `REPAIR  ${cost(room, prices.repair)}`, act(() => (run.repair(room) > 0 ? null : 'Not enough money for repairs.')), { disabled: room < 1, class: 'primary', 'data-key': 'hull-all' }),
          ),
          gauge(ship.hull / spec.hullMax, 'var(--safe)'),
        ),
      );
    } else {
      list.append(el('div', { class: 'service' }, el('div', { class: 'dim', text: 'This port has no repair dock.' })));
    }

    const boosterPrice = Math.round(BOOSTER_PRICE * port.station.priceMul);
    list.append(
      el(
        'div',
        { class: 'service' },
        el(
          'div',
          null,
          el('div', { class: 'name', text: `Launch boosters  ${run.boosters} / ${BOOSTER_MAX}` }),
          el('div', { class: 'dim', text: `One use: ${BOOST_THRUST} m/s² more thrust for ${BOOST_TIME} s. Gets you off a world too heavy for the engine. Key B.` }),
        ),
        el('div', { class: 'buttons' }, button(`BUY  ${boosterPrice} cr`, act(() => run.buyBooster()), { disabled: run.boosters >= BOOSTER_MAX, 'data-key': 'booster' })),
      ),
    );
    if (run.money < 0) list.append(el('p', { class: 'note', text: "Tully's tab comes first: nothing can be bought until the debt is paid from mission money." }));
    return list;
  }

  // -------------------------------------------------------------------------

  private contracts(run: Run, act: (fn: () => string | null | void) => () => void): HTMLElement {
    const wrap = el('div');
    wrap.append(el('h2', { text: `YOUR MISSIONS  (${run.contracts} of ${run.fittings.cargo} contracts carried)` }));
    const mine = el('div', { class: 'list' });
    for (const m of run.missions) {
      const step = currentStep(m);
      mine.append(
        el(
          'div',
          { class: 'card' },
          el('div', { class: 'name', text: m.title }),
          el('div', { class: 'desc', text: `${step.text}.` }),
          el('div', { class: 'tags' }, chip(KIND_NAMES[m.kind]), step.deadline !== null ? chip(`${fmtTime(Math.max(0, step.deadline - run.clock))} left`, 'risk') : null),
          el(
            'div',
            { class: 'side' },
            el('span', { class: 'price', text: `${fmtMoney(m.reward)} cr` }),
            m.kind === 'main' ? null : button('DROP', act(() => run.abandon(m.id)), { 'data-key': `drop-${m.id}` }),
          ),
        ),
      );
    }
    wrap.append(mine);

    wrap.append(el('h2', { text: 'ON THE BOARD' }));
    const offers = run.offers();
    const board = el('div', { class: 'list' });
    if (offers.length === 0) board.append(el('p', { class: 'dim', text: 'The board is empty. New contracts are posted every minute or two.' }));
    const full = run.contracts >= run.fittings.cargo;
    for (const m of offers) board.append(this.offerCard(run, m, full, act));
    wrap.append(board);
    return wrap;
  }

  private offerCard(run: Run, m: Mission, full: boolean, act: (fn: () => string | null | void) => () => void): HTMLElement {
    const canvas = el('canvas');
    this.painters.push(() => paintOfferMap(canvas, run, m));
    const first = m.steps[0]!;
    const limit = first.deadline !== null && run.board ? first.deadline - run.board.time : null;
    // A job that means landing on a world the ship could not leave again says so before it is accepted.
    const lands = first.kind === 'land' || first.kind === 'site';
    const caution = lands ? run.liftCaution(run.galaxy.system(m.mapSystem).bodies[m.mapBody]!) : '';
    return el(
      'div',
      { class: 'card offer' },
      el('div', { class: 'name', text: m.title }),
      el('div', { class: 'desc', text: m.brief }),
      el('div', { class: 'desc', text: `To: ${m.destination}` }),
      el(
        'div',
        { class: 'tags' },
        chip(KIND_NAMES[m.kind]),
        chip(`Distance ${m.distance}`),
        limit !== null ? chip(`Time limit ${fmtTime(limit)}`, 'risk') : null,
        ...m.risks.filter((r) => r !== 'time limit').map((r) => chip(r, 'risk')),
        m.steps.length > 1 ? chip('round trip') : null,
        caution ? chip(caution, caution.startsWith('too heavy') ? 'bad' : 'risk') : null,
      ),
      el(
        'div',
        { class: 'actions' },
        button('ACCEPT', act(() => run.accept(m.id)), { class: 'primary', disabled: full, 'data-key': `accept-${m.id}` }),
        el('span', { class: 'reward', text: `${fmtMoney(m.reward)} cr` }),
        m.precisionBonus > 0 ? el('span', { class: 'dim', text: `+${m.precisionBonus} for a precise landing` }) : null,
        full ? el('span', { class: 'dim', text: 'Hold is full' }) : null,
      ),
      canvas,
    );
  }

  // -------------------------------------------------------------------------

  private yard(run: Run, shipyard: boolean, tier: number, act: (fn: () => string | null | void) => () => void): HTMLElement {
    const wrap = el('div');
    const spec = run.world.spec;
    const loadout = run.loadout;
    wrap.append(
      el(
        'div',
        { class: 'tags specs' },
        chip(`Thrust ${spec.thrust} m/s²`),
        chip(`Range ${Math.round(spec.fuelCap * spec.efficiency)} m/s on a full tank`),
        chip(`Hull ${spec.hullMax}`),
        chip(`Safe touchdown ${spec.gearSafe} m/s`),
        chip(`Module bays ${loadout.modules.length} of ${bayCount(loadout)} used`),
      ),
    );
    if (!shipyard) {
      wrap.append(el('p', { class: 'dim', text: `No shipyard at this port: nothing to buy. In a pinch the port buys fitted parts at ${Math.round(SELL_FRACTION * 100)}% of their price.` }));
    }

    const card = (it: Item): HTMLElement => {
      const fitted = hasItem(loadout, it.id);
      const check = buyCheck(loadout, it.id, run.money);
      const side = el('div', { class: 'side' });
      if (fitted) {
        side.append(chip('FITTED', 'good'));
        if (canSell(loadout, it.id)) side.append(button(`SELL  +${sellValue(it.id)} cr`, act(() => run.sellItem(it.id)), { 'data-key': `sell-${it.id}` }));
        else if (it.price > 0) side.append(el('span', { class: 'dim', text: 'Empty a bay to sell' }));
      } else {
        const traded = check.cost !== it.price;
        side.append(el('span', { class: 'price', text: `${fmtMoney(check.cost)} cr${traded ? ' with trade-in' : ''}` }));
        side.append(button('FIT', act(() => run.buyItem(it.id)), { disabled: !check.ok, 'data-key': `buy-${it.id}` }));
        if (!check.ok) side.append(el('span', { class: 'dim', text: check.reason }));
      }
      return el('div', { class: fitted ? 'card fitted' : 'card' }, el('div', { class: 'name', text: it.name }), el('div', { class: 'desc', text: it.blurb }), side);
    };

    for (const slot of [...FIXED_SLOTS, 'module'] as const) {
      const items = ITEMS.filter((it) => {
        if (it.kind !== slot) return false;
        const fitted = hasItem(loadout, it.id);
        if (!shipyard) return fitted && it.price > 0;
        // The stock part is only listed while it is fitted: selling an upgrade brings it back.
        return fitted || (it.tier <= tier && it.price > 0);
      });
      if (items.length === 0) continue;
      const fittedName = slot === 'module' ? '' : `: ${getItem(loadout[slot]).name}`;
      wrap.append(el('h2', { text: `${SLOT_NAMES[slot].toUpperCase()}${fittedName.toUpperCase()}` }));
      const list = el('div', { class: 'list' });
      for (const it of items) list.append(card(it));
      wrap.append(list);
    }
    if (!shipyard && loadout.modules.length === 0 && FIXED_SLOTS.every((s) => getItem(loadout[s]).price === 0)) {
      wrap.append(el('p', { class: 'dim', text: 'The ship carries only stock parts: there is nothing to sell.' }));
    }
    return wrap;
  }
}

function chip(text: string, kind = ''): HTMLElement {
  return el('span', { class: kind ? `chip ${kind}` : 'chip', text });
}

function gauge(fraction: number, color = ''): HTMLElement {
  const fill = el('i');
  fill.style.transform = `scaleX(${Math.max(0, Math.min(1, fraction))})`;
  if (color) fill.style.background = color;
  return el('div', { class: 'gauge' }, fill);
}

/** The small map on a contract: where the job is, before it is accepted. */
function paintOfferMap(canvas: HTMLCanvasElement, run: Run, m: Mission): void {
  const { ctx, w, h } = fitCanvas(canvas);
  const system = run.system;
  if (m.mapSystem === system.id) {
    const mark: Target = m.mapAngle === null ? { kind: 'body', body: m.mapBody } : { kind: 'site', body: m.mapBody, angle: m.mapAngle, label: '' };
    new SystemMap().draw(ctx, w, h, {
      system,
      eph: run.world.eph,
      routeNames: run.routeNames(),
      ship: run.ship,
      mark,
      sites: m.mapAngle === null ? [] : [{ body: m.mapBody, angle: m.mapAngle }],
      small: true,
    });
  } else {
    drawGalaxyChart(ctx, w, h, { galaxy: run.galaxy, current: system.id, visited: run.visited, marks: [m.mapSystem], small: true });
  }
}
