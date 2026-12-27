import { DT, GEAR, UPGRADES, clamp, dist, location } from './world.js';
import { bodyType, formatDist, sectorName, targetInfo } from './flight.js';
import { addIcons, icon } from './icons.js';
import { disk, rocket } from './art.js';
import { setupCanvas, systemChart } from './view.js';

const $ = (id) => document.getElementById(id);
const val = (id, value) => {
  const el = $(id);
  if (el.textContent !== String(value)) el.textContent = value;
};
const signed = (v) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1);
const timeText = (sec) =>
  String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
const credit = (amount) => '₡' + amount.toLocaleString('en-US');
const button = (action, title, primary = false, disabled = false) =>
  '<button class="button' +
  (primary ? ' primary' : '') +
  '" data-ui="' +
  action +
  '"' +
  (disabled ? ' disabled' : '') +
  '>' +
  title +
  '</button>';
const head = (kicker, title, graphic, close = true) =>
  '<div class="dialog-head"><div><div class="dialog-kicker">' +
  icon(graphic) +
  kicker +
  '</div><h2 id="dialog-title">' +
  title +
  '</h2></div>' +
  (close
    ? '<button class="icon-button" data-ui="close" aria-label="Close menu">' + icon('close') + '</button>'
    : '') +
  '</div>';
const footer = (left, right) => '<div class="dialog-foot">' + left + right + '</div>';
const availableKits = (body) => body.shop.map((key) => UPGRADES[key].name).join(', ');

export class Interface {
  constructor(app) {
    this.app = app;
    this.mode = '';
    this.tab = 'contracts';
    this.preview = null;
    this.items = [];
    this.notice = null;
    this.noticeUntil = 0;
    this.dismissed = '';
    this.gaugeValues = {};
    addIcons();
    this.overlay = $('overlay');
    this.dialog = $('dialog');
    this.overlay.addEventListener('click', (e) => {
      if (e.target === this.overlay) {
        if (this.mode !== 'end') this.close();
        return;
      }
      const control = e.target.closest('[data-ui]');
      if (control && !control.disabled) this.action(control.dataset.ui);
    });
    $('dismiss-comms').addEventListener('click', () => {
      this.dismissed = this.messageKey;
      $('comms').hidden = true;
    });
    this.drawPortrait();
  }
  get game() {
    return this.app.game;
  }
  drawPortrait() {
    const el = $('ship-portrait'),
      r = el.getBoundingClientRect(),
      ctx = setupCanvas(el, r.width, r.height);
    ctx.clearRect(0, 0, r.width, r.height);
    rocket(ctx, r.width * 0.5, r.height * 0.52, -0.9, Math.min(r.width, r.height) / 31, 0, 0);
  }
  reset() {
    this.mode = '';
    this.notice = null;
    this.dismissed = '';
    this.gaugeValues = {};
    this.overlay.hidden = true;
    $('console').inert = false;
    this.dialog.innerHTML = '';
  }
  show(mode) {
    if (this.game.ended && mode !== 'end') return;
    if (mode === 'station' && !this.game.ship.landed) return;
    this.app.releaseInputs();
    this.app.audio.update(0, 0);
    this.mode = mode;
    this.overlay.hidden = false;
    $('console').inert = true;
    this.dialog.className = mode === 'map' ? '' : mode === 'station' ? 'station' : 'narrow';
    if (mode === 'map') {
      this.preview = this.game.target;
      this.tab = this.preview.id ? 'contracts' : this.preview.kind === 'sector' ? 'systems' : 'places';
    }
    this.renderDialog();
    const focus =
      mode === 'end'
        ? this.dialog
        : this.dialog.querySelector(
            mode === 'map'
              ? '.target-row.selected'
              : mode === 'pause'
                ? '[data-ui="resume"]'
                : '[data-ui="close"]',
          );
    if (focus) focus.focus({ preventScroll: true });
  }
  close() {
    if (this.mode === 'end') return;
    if (this.mode === 'help' || this.mode === 'log' || this.mode === 'abandon') {
      this.show('pause');
      return;
    }
    this.mode = '';
    this.overlay.hidden = true;
    $('console').inert = false;
    this.dialog.innerHTML = '';
    this.app.releaseInputs();
    this.app.refreshForecast();
    this.update();
  }
  renderDialog() {
    if (this.mode === 'map') this.renderMap();
    else if (this.mode === 'station') this.renderStation();
    else if (this.mode === 'pause') this.renderPause();
    else if (this.mode === 'help') this.renderHelp();
    else if (this.mode === 'log') this.renderLog();
    else if (this.mode === 'abandon') this.renderAbandon();
    else if (this.mode === 'end') this.renderEnd();
  }
  action(action) {
    const g = this.game;
    this.app.audio.unlock();
    if (action === 'close' || action === 'resume') {
      this.close();
      return;
    }
    if (['help', 'log', 'pause', 'abandon'].includes(action)) {
      this.show(action);
      return;
    }
    if (action === 'confirm-abandon') {
      g.ship.hull = 0;
      g.finish('You transmitted the scuttle command.');
      this.app.saveBest();
      this.show('end');
      return;
    }
    if (action === 'new') {
      if (this.mode === 'end') this.app.newRun();
      return;
    }
    if (action === 'sound') {
      this.app.audio.toggle();
      this.app.store('sound', this.app.audio.enabled ? 'on' : 'off');
      this.renderPause();
      this.dialog.querySelector('[data-ui="sound"]').focus();
      return;
    }
    if (action === 'auto-camera') {
      this.app.view.manual = null;
      this.renderPause();
      this.dialog.querySelector('[data-ui="resume"]').focus();
      return;
    }
    if (action.startsWith('tab-')) {
      this.tab = action.slice(4);
      this.preview = null;
      this.renderMap();
      return;
    }
    if (action.startsWith('pick-')) {
      this.preview = this.items[Number(action.slice(5))];
      this.refreshMapSelection();
      return;
    }
    if (action === 'track') {
      g.select(this.preview);
      this.notice = null;
      this.close();
      return;
    }
    if (
      ['fuel', 'repair', 'advance'].includes(action) ||
      action.startsWith('buy-') ||
      action.startsWith('sell-')
    ) {
      const [type, id] = action.split('-');
      if (g.transact(type, id)) {
        this.renderStation();
        this.update();
      }
      return;
    }
  }
  mapItems() {
    const g = this.game;
    if (this.tab === 'contracts') return g.missions;
    if (this.tab === 'places') {
      const places = g.system.bodies.map((b) => g.place(b));
      if (g.target.kind === 'place' && g.target.body.system !== g.system) places.unshift(g.target);
      return places;
    }
    const systems = g.world.neighbours(g.system).map((s) => g.destination(s));
    if (g.target.kind === 'sector' && !systems.some((p) => p.system === g.target.system))
      systems.unshift(g.target);
    return systems;
  }
  sameTarget(a, b) {
    return (
      !!a &&
      !!b &&
      (a.id ? a.id === b.id : a.kind === b.kind && (a.body ? a.body === b.body : a.system === b.system))
    );
  }
  describe(target) {
    if (target.kind === 'sector')
      return target.system.profile + ' · ' + (target.system.bodies.length - 1) + ' worlds';
    if (target.kind === 'land') return 'Surface delivery · ' + credit(target.reward);
    if (target.kind === 'survey') return 'Close survey · ' + credit(target.reward);
    if (target.kind === 'arc') return 'Orbital mapping · ' + credit(target.reward);
    const b = target.body;
    return (
      bodyType(b) +
      ' · ' +
      (b.kind === 'star' ? 'Thermal hazard' : b.shop.length ? 'Port + outfitter' : 'Service port')
    );
  }
  renderMap() {
    const g = this.game;
    this.items = this.mapItems();
    if (!this.items.some((p) => this.sameTarget(p, this.preview))) this.preview = this.items[0];
    const tabs = [
      ['contracts', 'Contracts'],
      ['places', 'Places'],
      ['systems', 'Systems'],
    ]
      .map(
        ([k, title]) =>
          '<button data-ui="tab-' +
          k +
          '" class="' +
          (this.tab === k ? 'active' : '') +
          '">' +
          title +
          '</button>',
      )
      .join('');
    const rows = this.items
      .map(
        (p, i) =>
          '<button class="target-row' +
          (this.sameTarget(p, this.preview) ? ' selected' : '') +
          '" data-ui="pick-' +
          i +
          '"><span class="row-icon">' +
          icon(
            p.kind === 'land'
              ? 'landing'
              : p.kind === 'sector' || p.kind === 'arc'
                ? 'orbit'
                : p.kind === 'survey'
                  ? 'radar'
                  : 'location',
          ) +
          '</span><span><strong>' +
          (p.id ? p.title : p.name) +
          '</strong><small>' +
          this.describe(p) +
          '</small></span><span class="distance">' +
          formatDist(targetInfo(g.ship, p, g.tick).distance) +
          '</span></button>',
      )
      .join('');
    this.dialog.innerHTML =
      head('Sector ' + sectorName(g.system) + ' / ' + g.system.name, 'Navigation map', 'map') +
      '<div class="map-layout"><div class="chart-wrap"><canvas id="chart" aria-label="Selectable star chart"></canvas><span class="chart-caption">' +
      g.system.name +
      ' system</span><span class="chart-scale">◇ Target &nbsp; ⌖ Ship</span></div><div class="map-side"><div class="map-tabs">' +
      tabs +
      '</div><div class="target-list">' +
      rows +
      '</div></div></div><div class="map-detail" id="map-detail"></div>' +
      footer(
        '<span class="mono-note">Flight paused<span class="map-keys"> · ↑↓ select · ←→ lists</span></span>',
        button('track', 'Track destination ' + icon('arrow'), true),
      );
    this.refreshMapSelection();
    $('chart').addEventListener('click', (e) => {
      const bounds = e.target.getBoundingClientRect(),
        p = { x: e.clientX - bounds.left, y: e.clientY - bounds.top };
      const hit = this.chartHits.slice().sort((a, b) => dist(a, p) - dist(b, p))[0];
      if (!hit || dist(hit, p) > 23) return;
      this.tab = hit.body ? 'places' : 'systems';
      this.preview = hit.body ? g.place(hit.body) : g.destination(hit.system);
      this.renderMap();
    });
  }
  refreshMapSelection() {
    const g = this.game,
      p = this.preview;
    this.dialog.querySelectorAll('.target-row').forEach((b, i) => {
      b.classList.toggle('selected', this.sameTarget(this.items[i], p));
      b.setAttribute('aria-pressed', this.sameTarget(this.items[i], p));
    });
    let data = g.instruction(p);
    if (p.body) {
      const b = p.body;
      data += ' Mass ' + b.mass.toFixed(1) + ' M.';
      if (b.kind === 'star' || b.kind === 'ember') data += ' Thermal exposure near the surface.';
      if (!p.id && b.kind !== 'star')
        data += ' Fuel and repairs.' + (b.shop.length ? ' Outfitter: ' + availableKits(b) + '.' : '');
    } else data += ' Sector ' + sectorName(p.system) + ' · ' + p.system.profile + '.';
    $('map-detail').innerHTML =
      '<canvas id="map-portrait"></canvas><div><strong>' +
      p.title +
      '</strong><p>' +
      data +
      '</p></div>' +
      (p.reward ? '<span class="dialog-balance">' + icon('credit') + p.reward + '</span>' : '');
    const portrait = $('map-portrait'),
      box = portrait.getBoundingClientRect();
    disk(
      setupCanvas(portrait, box.width, box.height),
      p.body || p.system.star,
      box.width / 2,
      box.height / 2,
      box.height * 0.41,
      true,
    );
    this.chartHits = systemChart($('chart'), g, p);
  }
  renderStation() {
    const g = this.game,
      s = g.ship,
      b = s.landed;
    if (!b) return;
    const qtyF = Math.min(g.capacity - s.fuel, Math.floor(g.credits)),
      qtyH = Math.min(100 - s.hull, Math.floor(g.credits / 2));
    const service = (action, name, desc, qty, cost, maxed) =>
      '<div><strong>' +
      icon(action === 'fuel' ? 'fuel' : 'repair') +
      name +
      '</strong><small>' +
      desc +
      '</small>' +
      button(
        action,
        maxed
          ? action === 'fuel'
            ? 'Tank full'
            : 'Hull intact'
          : qty <= 0
            ? 'Insufficient credit'
            : (action === 'fuel' ? 'Refuel ' : 'Repair ') + '· ' + credit(Math.ceil(cost - 0.00001)),
        false,
        qty < 0.001,
      ) +
      '</div>';
    const inv = [...new Set([...b.shop, ...s.installed])];
    const shop = inv.length
      ? inv
          .map((id) => {
            const k = UPGRADES[id],
              installed = s.installed.has(id);
            return (
              '<div class="store-item">' +
              icon(k.icon) +
              '<div><strong>' +
              k.name +
              '</strong><small>' +
              k.detail +
              '</small></div>' +
              button(
                (installed ? 'sell-' : 'buy-') + id,
                installed ? 'Sell ' + credit(Math.floor(k.cost * 0.65)) : 'Buy ' + credit(k.cost),
                false,
                !installed && g.credits < k.cost,
              ) +
              '</div>'
            );
          })
          .join('')
      : '<p class="soft-text">This port supplies fuel and repairs.</p>';
    this.dialog.innerHTML =
      head('Surface port / ' + g.system.name, b.name + ' station', 'station') +
      '<div class="dialog-content">' +
      '<div class="station-intro"><canvas id="port-body"></canvas><div><strong>Kestrel is docked</strong><p>' +
      bodyType(b) +
      ' · Mass ' +
      b.mass.toFixed(1) +
      ' M</p></div></div>' +
      '<div class="service-grid">' +
      service(
        'fuel',
        'Propellant',
        Number(s.fuel.toFixed(1)) + ' / ' + g.capacity + ' units · ₡1 per unit',
        qtyF,
        qtyF,
        s.fuel >= g.capacity - 0.001,
      ) +
      service(
        'repair',
        'Hull integrity',
        Number(s.hull.toFixed(1)) + '% · ₡2 per point',
        qtyH,
        qtyH * 2,
        s.hull >= 99.999,
      ) +
      '</div>' +
      (g.canAdvanceFuel
        ? '<div class="store-item">' +
          icon('fuel') +
          '<div><strong>Emergency fuel advance</strong><small>12 units now. Repay ₡24 from your next contract.</small></div>' +
          button('advance', 'Take fuel') +
          '</div>'
        : '') +
      (g.fuelDebt ? '<p class="soft-text">Fuel advance outstanding · ' + credit(g.fuelDebt) + '</p>' : '') +
      '<h3 class="subheading">Outfitter</h3>' +
      shop +
      '</div>' +
      footer(
        '<span class="dialog-balance">' + icon('credit') + g.credits + '</span>',
        button('close', 'Return to flight ' + icon('arrow'), true),
      );
    const ctx = setupCanvas($('port-body'), 62, 62);
    disk(ctx, b, 31, 31, 25, true);
  }
  renderPause() {
    const g = this.game;
    const row = (act, graphic, name, subtitle, right) =>
      '<button class="menu-row" data-ui="' +
      act +
      '">' +
      icon(graphic) +
      '<div><strong>' +
      name +
      '</strong><small>' +
      subtitle +
      '</small></div>' +
      right +
      '</button>';
    this.dialog.innerHTML =
      head(g.system.name + ' system / Sector ' + sectorName(g.system), 'Flight paused', 'pause') +
      '<div class="dialog-content">' +
      row(
        'sound',
        'volume',
        'Flight audio',
        'Engine, thrusters, and cockpit signals',
        '<span class="toggle">' + (this.app.audio.enabled ? 'ON' : 'OFF') + '</span>',
      ) +
      (this.app.view.manual === null
        ? ''
        : row(
            'auto-camera',
            'focus',
            'Restore automatic view',
            'Frame the ship, destination, and landing surface',
            icon('next'),
          )) +
      row('help', 'keyboard', 'Flight controls', 'Keyboard, touch, and navigation guidance', icon('next')) +
      row(
        'log',
        'log',
        'Flight recorder',
        g.total + ' contracts completed · Best score ' + g.best,
        icon('next'),
      ) +
      '</div>' +
      footer(
        '<button class="soft-button" data-ui="abandon">End run</button>',
        button('resume', icon('play') + 'Resume flight', true),
      );
  }
  renderHelp() {
    const rows = [
      ['Rotate left / right', '←|→'],
      ['Align with / against local velocity', '↑|↓'],
      ['Main engine', 'SPACE'],
      ['Toggle stabilizer', 'S'],
      ['Hold for 3× time warp', 'W'],
      ['Zoom out / in · wheel or pinch', '−|='],
      ['Cycle mission target', 'TAB'],
      ['Destinations and map', 'T'],
      ['Hold for system view', 'V'],
      ['Open station while landed', 'ENTER'],
      ['Pause / back', 'ESC'],
    ]
      .map(
        ([text, keys]) =>
          '<div class="controls-row"><span>' +
          text +
          '</span><div>' +
          keys
            .split('|')
            .map((k) => '<kbd>' + k + '</kbd>')
            .join('') +
          '</div></div>',
      )
      .join('');
    this.dialog.innerHTML =
      head('Flight manual', 'Controls & guidance', 'keyboard') +
      '<div class="dialog-content">' +
      rows +
      '<h3 class="subheading">Flying the Kestrel</h3><p class="soft-text">Hold the engine to lift off. Release to coast. Rotate, then burn to change velocity. Touch pilots can hold the turning and thrust buttons together.</p>' +
      '<h3 class="subheading">Read the plot</h3><p class="soft-text">Mint traces your engine-off course in the system-centred frame. The amber bearing points to the target. Its dotted survey boundary shows sensor reach. A diamond at the target’s future position marks closest pass. Blue dots trace the same flight about the current gravity reference. The small blue circle is local prograde.</p>' +
      '<h3 class="subheading">Establish an orbit</h3><p class="soft-text">Watch the radial and tangential speeds near a world. Aim along its horizon and burn until sideways speed is near the displayed circular speed and radial speed is close to zero. For a mapping contract, trace a quarter turn inside the survey boundary.</p>' +
      '<h3 class="subheading">Touchdown</h3><p class="soft-text">Turn against local velocity and burn to slow down. Face away from the surface before contact. The impact mark shows time, relative speed, and landing grade. Fuel and repairs are available anywhere you can land.</p></div>' +
      footer('<span class="mono-note">Flight paused</span>', button('pause', 'Back'));
  }
  renderLog() {
    const g = this.game,
      events = [
        ...g.log,
        { head: 'Launch clearance granted', detail: 'Survey assignment received at Pelagos.', tick: 0 },
      ];
    this.dialog.innerHTML =
      head('Kestrel / Mission history', 'Flight recorder', 'log') +
      '<div class="dialog-content">' +
      '<p class="soft-text">Score ' +
      g.earned +
      ' · Best ' +
      g.best +
      ' · ' +
      g.sectors.size +
      ' systems visited</p>' +
      events
        .map(
          (e) =>
            '<div class="log-row"><div>' +
            e.head +
            '<small>' +
            e.detail +
            '</small></div><time>T+ ' +
            timeText(e.tick * DT) +
            '</time></div>',
        )
        .join('') +
      '</div>' +
      footer('<span class="mono-note">Flight paused</span>', button('pause', 'Back'));
  }
  renderAbandon() {
    this.dialog.innerHTML =
      head('Flight termination', 'End this run?', 'alert') +
      '<div class="dialog-content"><p class="soft-text">Scuttling the Kestrel ends this flight. Your best score is saved.</p></div>' +
      footer(button('pause', 'Keep flying'), button('confirm-abandon', 'Scuttle ship'));
  }
  renderEnd() {
    const g = this.game;
    const stat = (label, v) => '<div><span class="eyebrow">' + label + '</span><b>' + v + '</b></div>';
    this.dialog.innerHTML =
      head('Flight recorder / Signal lost', 'Run ended', 'radio', false) +
      '<div class="dialog-content"><div class="end-summary"><strong>Kestrel lost</strong><p class="soft-text">' +
      g.ended +
      '</p></div><div class="end-stats">' +
      stat('Final score', g.earned) +
      stat('Best score', g.best) +
      stat('Contracts', g.total) +
      stat('Flight time', timeText(g.elapsed)) +
      '</div></div>' +
      footer(
        '<span class="mono-note">' +
          g.sectors.size +
          (g.sectors.size === 1 ? ' system visited' : ' systems visited') +
          '</span>',
        button('new', 'Start a new run ' + icon('arrow'), true),
      );
  }
  menuKey(e) {
    if (e.key === 'Escape' && this.mode !== 'end') {
      e.preventDefault();
      this.close();
      return true;
    }
    if (e.code === 'KeyT' && this.mode === 'map') {
      e.preventDefault();
      this.close();
      return true;
    }
    if (this.mode === 'map') {
      if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const index = Math.max(
          0,
          this.items.findIndex((p) => this.sameTarget(p, this.preview)),
        );
        const next = (index + (e.key === 'ArrowDown' ? 1 : -1) + this.items.length) % this.items.length;
        this.preview = this.items[next];
        this.refreshMapSelection();
        this.dialog.querySelector('[data-ui="pick-' + next + '"]').scrollIntoView({ block: 'nearest' });
        return true;
      }
      if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        const tabs = ['contracts', 'places', 'systems'];
        this.action('tab-' + tabs[(tabs.indexOf(this.tab) + (e.key === 'ArrowRight' ? 1 : 2)) % 3]);
        return true;
      }
      if (
        e.key === 'Enter' &&
        !e.repeat &&
        (!e.target.closest('button') || e.target.closest('.target-row'))
      ) {
        e.preventDefault();
        this.action('track');
        return true;
      }
    }
    if (e.key === 'Tab') {
      const focusables = [...this.dialog.querySelectorAll('button:not(:disabled)')];
      if (
        focusables.length &&
        ((!e.shiftKey && document.activeElement === focusables.at(-1)) ||
          (e.shiftKey && document.activeElement === focusables[0]))
      ) {
        e.preventDefault();
        focusables[e.shiftKey ? focusables.length - 1 : 0].focus();
      }
    }
    return false;
  }
  gauge(key, value) {
    const pct = Math.round(clamp(value, 0, 100));
    if (this.gaugeValues[key] === pct) return;
    this.gaugeValues[key] = pct;
    $(key + '-bar').style.width = pct + '%';
    $(key + '-text').innerHTML = pct + '<small>%</small>';
  }
  update() {
    const app = this.app,
      game = this.game,
      s = game.ship,
      tick = game.tick,
      view = app.view,
      p = app.forecast;
    while (game.signals.length) {
      this.notice = game.signals.shift();
      this.noticeUntil = tick + 6 / DT;
      app.audio.effect(this.notice.sound);
      if (this.notice.sound === 'complete') app.saveBest();
    }
    val('system-name', game.system.name + ' system');
    val('sector-num', 'SECTOR ' + sectorName(game.system));
    val('clock', 'T+ ' + timeText(game.elapsed));
    val('live-state', this.mode ? 'PAUSED' : 'LIVE');
    const refPos = location(game.ref, tick),
      dx = s.x - refPos.x,
      dy = s.y - refPos.y,
      r = Math.max(1, Math.hypot(dx, dy));
    const vx = s.vx - refPos.vx,
      vy = s.vy - refPos.vy,
      speed = Math.hypot(vx, vy);
    const radial = (vx * dx + vy * dy) / r,
      tangent = (vy * dx - vx * dy) / r;
    val('speed', speed < 1000 ? speed.toFixed(1) : Math.round(speed));
    val('nearest', game.nearest.name);
    val('altitude', game.altitude < 1000 ? Math.round(game.altitude) : (game.altitude / 1000).toFixed(1));
    val('alt-unit', game.altitude < 1000 ? 'm' : 'km');
    val('grav-ref', game.ref.name);
    $('grav-ref').parentElement.classList.toggle('flash', tick - game.refChangedAt < 100);
    $('field').classList.toggle('airborne', !s.landed);
    const impact = !s.landed && p?.impact,
      eta = impact ? Math.max(0, (impact.at - tick) * DT) : Infinity;
    const detail = $('reference-detail');
    detail.hidden = !!s.landed;
    if (!s.landed) {
      let context =
        tick - game.refChangedAt < 120 && game.lastRef
          ? 'REF ' + game.lastRef.name + ' → ' + game.ref.name + '<br>'
          : '';
      context += 'Radial ' + signed(radial) + ' m/s<br>Tangent ' + signed(tangent) + ' m/s';
      if (r < game.ref.radius * 3.5)
        context += '<br>Circular ' + Math.sqrt(game.ref.mu / r).toFixed(1) + ' m/s';
      if (impact)
        context +=
          '<br>' +
          impact.result +
          ' · ' +
          impact.body.name +
          ' · ' +
          eta.toFixed(1) +
          's · ' +
          impact.speed.toFixed(0) +
          ' m/s';
      const surface = impact?.body || game.nearest,
        centre = location(surface, tick);
      const sx = s.x - centre.x,
        sy = s.y - centre.y,
        distance = Math.max(1, Math.hypot(sx, sy));
      const descent = -((s.vx - centre.vx) * sx + (s.vy - centre.vy) * sy) / distance;
      if (descent > 1 && distance - surface.radius - GEAR < 300) {
        const lift = game.thrust - surface.mu / distance ** 2;
        const cue =
          lift > 0
            ? 'Brake altitude ≈ ' + formatDist((descent * descent) / (2 * lift) + descent * 0.23)
            : 'Thrust below local gravity';
        context += '<br>' + cue + (surface !== game.ref ? ' · ' + surface.name : '');
      }
      if (detail.innerHTML !== context) detail.innerHTML = context;
    }
    const m = game.target,
      info = targetInfo(s, m, tick);
    val('objective-kicker', m.id ? 'Active contract' : 'Navigation target');
    val('contract-id', m.id ? 'Nº ' + String(m.id).padStart(2, '0') : 'NAV');
    val('objective-title', m.title);
    val('objective-note', game.instruction());
    $('prize').parentElement.hidden = !m.reward;
    $('arc-progress').hidden = m.kind !== 'arc';
    if (m.kind === 'arc') {
      const degrees = Math.min(90, Math.floor((Math.abs(m.sweep) * 180) / Math.PI));
      $('arc-fill').style.width = degrees / 0.9 + '%';
      val('arc-reading', degrees + '° / 90°');
    }
    val('prize', m.reward || 0);
    val('objective-distance', formatDist(info.distance));
    const ss = game.ended ? 'Signal lost' : s.landed ? 'Landed' : s.power > 0.01 ? 'Burning' : 'Coasting';
    if ($('ship-state').textContent !== ss) $('ship-state').innerHTML = '<b></b>' + ss;
    this.gauge('fuel', (100 * s.fuel) / game.capacity);
    this.gauge('hull', s.hull);
    this.gauge('engine', s.power * 100);
    val('credits', game.credits.toLocaleString('en-US'));
    val('score', String(game.earned).padStart(6, '0'));
    document.querySelectorAll('.stab-status').forEach((el) => {
      const text = s.stabilizer ? 'ON' : 'OFF';
      if (el.textContent !== text) el.textContent = text;
    });
    document.querySelectorAll('.warp-status').forEach((el) => {
      const text = app.input.warp && !this.mode ? '3×' : '1×';
      if (el.textContent !== text) el.textContent = text;
    });
    const z = view.cam.scale / view.landingScale;
    val('zoom-readout', z.toFixed(z < 0.1 ? 2 : 1) + '×');
    $('auto-button').classList.toggle('manual', view.manual !== null);
    $('auto-button').setAttribute('aria-pressed', view.manual === null);
    $('scope-card').classList.toggle('close-scope', view.inset);
    val('scope-title', view.inset ? 'Ship scope' : view.mobile ? 'System' : 'System scope');
    $('station-button').hidden = !s.landed;
    $('path-key').style.top =
      $('telemetry').offsetTop + $('telemetry').offsetHeight + (view.mobile ? 8 : 11) + 'px';
    this.messages(info, impact, eta);
    view.measurePanels();
  }
  messages(info, impact, eta) {
    const app = this.app,
      g = this.game,
      s = g.ship,
      warning = $('warning'),
      mobile = app.view.mobile || matchMedia('(pointer:coarse)').matches;
    let alert = '',
      fatal = false;
    if (g.dangerHeat) {
      alert = 'THERMAL LOAD · ' + g.nearest.name;
      fatal = true;
    }
    if (impact && eta < 6 && impact.result !== 'SAFE') {
      alert = impact.result + ' IMPACT · ' + eta.toFixed(1) + 's · ' + impact.speed.toFixed(0) + ' m/s';
      fatal = impact.result === 'FATAL';
    }
    warning.hidden = !alert;
    if (alert) {
      warning.textContent = alert;
      warning.classList.toggle('danger', fatal);
    }
    let title,
      message,
      tag = 'Flight comms',
      html = false;
    if (this.notice && g.tick < this.noticeUntil) {
      title = this.notice.head;
      message = this.notice.detail;
    } else if (s.landed) {
      title = !g.lifted ? 'Cleared for launch.' : 'Docked at ' + s.landed.name + '.';
      message = mobile
        ? 'Hold THRUST to lift off.'
        : 'Hold <kbd>SPACE</kbd> to lift off. Use <kbd>←</kbd> <kbd>→</kbd> to turn.';
      html = !mobile;
    } else {
      const pass = app.forecast?.closest;
      tag = 'Flight guidance';
      if (impact) {
        title = impact.result === 'SAFE' ? 'Touchdown aligned.' : 'Surface intercept.';
        message =
          impact.body.name +
          ' · ' +
          eta.toFixed(1) +
          ' s · ' +
          impact.speed.toFixed(1) +
          ' m/s · ' +
          impact.result.toLowerCase();
      } else if (app.forecast?.thermalLoss) {
        title = 'Thermal limit on course.';
        message =
          'Hull endurance · ' + Math.max(0, (app.forecast.thermalLoss.tick - g.tick) * DT).toFixed(1) + ' s.';
      } else if (app.forecast?.beyondHorizon) {
        title = 'Coast solution · ' + g.target.name;
        message = formatDist(pass.distance) + ' from target at the 36 s horizon.';
      } else if (pass && pass.tick > g.tick + 24) {
        title = 'Closest pass · ' + g.target.name;
        message =
          formatDist(pass.distance) +
          ' in ' +
          ((pass.tick - g.tick) * DT).toFixed(1) +
          ' s on current course.';
      } else {
        title = 'Tracking ' + g.target.name + '.';
        message =
          (info.closing >= 0 ? 'Closing at ' : 'Receding at ') + Math.abs(info.closing).toFixed(1) + ' m/s.';
      }
    }
    this.messageKey =
      (s.landed?.id || 'flight') + (this.notice && g.tick < this.noticeUntil ? this.notice.tick : tag);
    $('comms').hidden = this.dismissed === this.messageKey;
    val('comms-tag', tag);
    val('message-head', title);
    if (html) {
      if ($('message-detail').innerHTML !== message) $('message-detail').innerHTML = message;
    } else val('message-detail', message);
  }
}
