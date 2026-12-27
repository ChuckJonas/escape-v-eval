// The station screen: fuel and repairs, the shipyard and the job board.

import { h } from './dom.js';
import { fmtMoney, fmtDistance, fmtSpeed } from '../core/format.js';
import { UPGRADES, UPGRADE_KEYS, sellValue } from '../game/upgrades.js';
import { MAX_SIDE } from '../game/missions.js';

export class StationScreen {
  constructor({ game, onClose, onShowOnMap, tab = 'services' }) {
    this.game = game;
    this.onClose = onClose;
    this.onShowOnMap = onShowOnMap;
    this.tab = tab;
    this.body = h('div', { class: 'scroll' });
    this.money = h('span', { class: 'money' });
    const { station, body } = game.currentStation();
    this.station = station;
    this.place = body;
    const tabs = [['services', 'Services'], ['shipyard', 'Shipyard'], ['jobs', 'Jobs']].filter(
      ([id]) => id === 'services' || station.offers.includes(id),
    );
    if (!tabs.some(([id]) => id === this.tab)) this.tab = 'services';
    this.tabs = tabs.map(([id, name]) => [id, h('button', { class: 'btn tab', onclick: () => this.show(id) }, name)]);
    this.element = h(
      'div',
      { class: 'overlay' },
      h(
        'div',
        { class: 'card full station' },
        h(
          'header',
          {},
          h('div', {}, h('h2', {}, station.name), h('small', {}, body.kind === 'station' ? 'docked in orbit' : `on ${body.name}`)),
          this.money,
          h('button', { class: 'btn primary', onclick: onClose }, 'Undock'),
        ),
        h('div', { class: 'row' }, this.tabs.map(([, button]) => button)),
        this.body,
      ),
    );
    this.show(this.tab);
  }

  show(tab) {
    this.tab = tab;
    for (const [id, button] of this.tabs) button.classList.toggle('on', id === tab);
    this.refresh();
  }

  refresh() {
    this.money.textContent = fmtMoney(this.game.money);
    const scroll = this.body.scrollTop;
    this.body.replaceChildren(...this[this.tab]());
    this.body.scrollTop = scroll;
  }

  /** Runs a purchase and repaints. */
  act(fn) {
    return () => {
      fn();
      this.refresh();
    };
  }

  meter(name, value, max, quote, buy, verb) {
    const full = value >= max - 0.5;
    const offered = quote !== null;
    let label = `${verb} · ${offered ? fmtMoney(quote.full) : ''}`;
    if (offered && quote.cost < quote.full && quote.cost > 0) label = `${verb} what you can · ${fmtMoney(quote.cost)}`;
    return h(
      'div',
      { class: 'service' },
      h('div', { class: 'grow' }, h('b', {}, name), h('small', {}, `${Math.round(value).toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`), h('div', { class: 'bar' }, h('i', { style: `transform: scaleX(${value / max})` }))),
      !offered
        ? h('small', {}, 'not sold here')
        : full
          ? h('small', { class: 'ok' }, 'full')
          : h('button', { class: 'btn primary', onclick: buy, disabled: quote.cost <= 0 }, label),
    );
  }

  services() {
    const game = this.game;
    const { ship, stats } = game;
    const offers = this.station.offers;
    const out = [
      this.meter('Fuel (m/s of Δv)', ship.fuel, stats.fuelMax, offers.includes('fuel') ? game.refuelQuote(this.station) : null, this.act(() => game.refuel()), 'Fill up'),
      this.meter('Hull', ship.hull, stats.hullMax, offers.includes('repair') ? game.repairQuote(this.station) : null, this.act(() => game.repair()), 'Repair'),
    ];
    if (game.money < 40) {
      out.push(h('p', { class: 'note' }, 'Short of cash? Any station buys upgrades back at 60%. Run dry with nothing to sell and Gus will tow fuel to you, on credit.'));
    }
    out.push(
      h('h3', {}, 'Your ship'),
      h(
        'dl',
        { class: 'stats' },
        [
          ['Thrust', `${Math.round(stats.accel)} m/s²`],
          ['Fuel tank', `${stats.fuelMax.toLocaleString('en-US')} m/s`],
          ['Fuel use', `${Math.round(stats.fuelRate * 100)}%`],
          ['Hull', String(stats.hullMax)],
          ['Turning', stats.spinMax > 3 ? 'quad thrusters' : 'standard'],
          ['Safe touchdown', fmtSpeed([16, 22, 29][stats.legs])],
          ['Jump range', `${stats.range} ly`],
        ].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]),
      ),
    );
    // Without a shipyard tab, parts are sold back here.
    if (!offers.includes('shipyard')) out.push(...this.sellRows());
    return out;
  }

  shipyard() {
    const game = this.game;
    const out = [h('h3', {}, 'For sale')];
    const list = game.shopList();
    for (const item of list) {
      const level = item.level;
      out.push(
        h(
          'div',
          { class: 'service' },
          h(
            'div',
            { class: 'grow' },
            h('b', {}, level ? level.label : item.name),
            h('small', {}, level ? level.blurb : item.owned >= item.max ? 'Fitted. This yard sells nothing better.' : 'Fitted.'),
          ),
          level
            ? h('button', { class: 'btn primary', disabled: game.money < level.price, onclick: this.act(() => game.buyUpgrade(item.key)) }, `Buy · ${fmtMoney(level.price)}`)
            : h('small', { class: 'ok' }, '✓'),
        ),
      );
    }
    out.push(...this.sellRows());
    return out;
  }

  /** What is fitted and can be sold back. */
  sellRows() {
    const game = this.game;
    const owned = UPGRADE_KEYS.filter((k) => game.levels[k] > 0);
    if (!owned.length) return [];
    const rows = owned.map((key) => {
      const level = UPGRADES[key].levels[game.levels[key]];
      const problem = game.sellProblem(key);
      return h(
        'div',
        { class: 'service' },
        h('div', { class: 'grow' }, h('b', {}, level.label), h('small', {}, problem ?? UPGRADES[key].name)),
        h('button', { class: 'btn', disabled: !!problem, onclick: this.act(() => game.sellUpgrade(key)) }, `Sell · ${fmtMoney(sellValue(key, game.levels[key]))}`),
      );
    });
    return [h('h3', {}, 'Sell from your ship'), ...rows];
  }

  jobs() {
    const game = this.game;
    const offers = game.missions.board(this.place);
    const busy = game.missions.sideCount >= MAX_SIDE;
    const out = [h('h3', {}, busy ? `Job board · your list is full (${MAX_SIDE})` : 'Job board')];
    if (!offers.length) out.push(h('p', { class: 'note' }, 'Nothing posted. Check back after your next job.'));
    offers.forEach((offer, index) => {
      const first = offer.stages[0];
      // Objects appear only once a job is taken: show the world they circle.
      const spot = first.system === game.systemId && !game.system.body(first.body) ? { ...first, body: offer.objects?.[0].parent } : first;
      out.push(
        h(
          'div',
          { class: 'job' },
          h('b', {}, offer.title),
          h('p', {}, offer.brief),
          h('small', {}, `${this.howFar(spot)} · pays ${fmtMoney(offer.reward)}`),
          h(
            'div',
            { class: 'row end' },
            h('button', { class: 'btn small', onclick: () => this.onShowOnMap(spot) }, 'Show on map'),
            h(
              'button',
              {
                class: 'btn small primary',
                disabled: busy,
                onclick: () => {
                  game.missions.accept(this.place, index);
                  this.refresh();
                },
              },
              'Accept',
            ),
          ),
        ),
      );
    });
    return out;
  }

  howFar(spec) {
    const game = this.game;
    if (spec.system !== game.systemId) {
      const ly = game.galaxy.distance(game.systemId, spec.system);
      return `${game.galaxy.system(spec.system).name} system, ${ly.toFixed(1)} ly`;
    }
    const body = game.system.body(spec.body);
    if (!body) return 'in this system';
    if (body === this.place) return 'right here';
    const m = game.ship.motion;
    const eph = game.cache.at(m.t);
    const d = Math.hypot(eph.x[body.index] - eph.x[m.ref] - m.x, eph.y[body.index] - eph.y[m.ref] - m.y);
    return `${fmtDistance(d)} away`;
  }
}
