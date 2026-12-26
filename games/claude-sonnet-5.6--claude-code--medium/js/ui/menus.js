// Full-screen sheets: title, pause and help, station, map and targets, end of run.
import { fmtDist, fmtMoney, hypot } from '../util.js';
import { settings, saveSettings } from '../game/game.js';
import { UPGRADES, sellValue } from '../game/upgrades.js';
import { ringOf, cellXY, hexDistance, NEIGHBOURS } from '../world/generate.js';
import { massPips } from '../view/world.js';
import { drawSystemMap, drawGalaxyMap } from './map.js';

const modal = document.getElementById('modal');
const sheet = document.getElementById('sheet');

/** Tiny DOM builder: el('div', {class: 'x', onclick}, child, 'text'). */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v !== undefined) node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.filter((c) => c !== null && c !== false && c !== undefined));
  return node;
}
const btn = (text, onclick, props = {}) => el('button', { type: 'button', onclick, ...props }, text);

const HELP = [
  ['← →', '⟲ ⟳', 'Turn (RCS)'], ['↑ ↓', 'PRO RETRO', 'Hold to point along / against your motion'],
  ['Space', 'ENGINE', 'Main engine; also takes off'], ['S', 'STAB', 'Stabilizer (stops spin) on/off'],
  ['W', 'WARP', 'Hold to speed up time'], ['- =, wheel', 'Pinch', 'Zoom; zoom back to return to AUTO'],
  ['Tab', 'NEXT', 'Next mission target'], ['T', 'MAP', 'Targets and map'], ['V', 'SYS', 'Hold to see the whole system'],
  ['Enter', '⌂', 'Station, when landed'], ['Esc', '❚❚', 'Pause, settings, help'],
  ['L / O', 'AUTO LAND / ORBIT', 'Autopilots (once bought)'], ['X', 'tap message', 'Skip dialogue'],
];

export class Menus {
  constructor(api) {
    this.api = api; // {game(), touch(), newRun(), resume()}
    this.open = null;
    this.tab = 'services';
    // Sheets open on finger-down; swallow the click that the same finger-up produces.
    this.shownAt = 0;
    this.pressed = false;
    modal.addEventListener('pointerdown', () => { this.pressed = true; });
    modal.addEventListener('click', (e) => {
      if (e.detail > 0 && !this.pressed) e.stopPropagation();
    }, true);
  }

  get game() { return this.api.game(); }

  close() {
    this.open = null;
    modal.hidden = true;
    sheet.replaceChildren();
    this.api.resume();
  }

  show(name) {
    this.open = name;
    this.shownAt = performance.now();
    this.pressed = false;
    modal.hidden = false;
    this.render();
    if (name !== 'end') sheet.querySelector('[autofocus], button:not(:disabled)')?.focus({ preventScroll: true });
    else document.activeElement?.blur();
    sheet.scrollTop = 0;
  }

  /** Rebuild the open sheet, keeping scroll position and keyboard focus. */
  refresh() {
    const top = sheet.scrollTop;
    const focus = document.activeElement?.dataset?.key;
    this.render();
    sheet.scrollTop = top;
    const again = focus && sheet.querySelector(`[data-key="${CSS.escape(focus)}"]:not(:disabled)`);
    (again || sheet.querySelector('button:not(:disabled)'))?.focus({ preventScroll: true });
  }

  render() {
    sheet.replaceChildren(...this[this.open]().filter(Boolean));
    for (const draw of sheet.querySelectorAll('canvas')) draw.paint?.();
  }

  /** Arrow keys move between buttons; Enter and Space press the focused one. */
  key(e) {
    const close = { map: 'KeyT', station: 'Enter', pause: 'Escape' }[this.open];
    if (this.open === 'end') { e.preventDefault(); return; } // a new run starts from the button only
    if (e.code === 'Escape') { e.preventDefault(); if (this.open !== 'title') this.close(); return; }
    if (e.code === close && this.open === 'map') { e.preventDefault(); this.close(); return; }
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, Tab: e.shiftKey ? -1 : 1 }[e.code];
    if (!step) return;
    e.preventDefault();
    const all = [...sheet.querySelectorAll('button:not(:disabled)')];
    const i = all.indexOf(document.activeElement);
    const next = all[(i + step + all.length) % all.length];
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  }

  help() {
    const touch = this.api.touch();
    return el('table', { class: 'keys' }, ...HELP.map((r) => el('tr', {}, el('td', {}, el('kbd', {}, r[touch ? 1 : 0])), el('td', {}, r[2]))));
  }

  title() {
    return [
      el('h1', {}, 'ESCAPE-V'),
      el('p', { class: 'center dim' }, 'A courier, a small rocket, and more universe than you have fuel for.'),
      el('p', { class: 'center' }, 'Fly contracts, land softly, upgrade, and push farther out. Follow the amber marker when in doubt.'),
      btn('Launch ▲', () => this.close(), { class: 'primary', autofocus: true }),
      settings.best ? el('p', { class: 'center dim' }, `Best score ${fmtMoney(settings.best)}`) : null,
      el('h3', {}, 'Controls'),
      this.help(),
    ];
  }

  pause() {
    const toggle = (label, key) => btn(`${label}: ${settings[key] ? 'ON' : 'OFF'}`, () => { settings[key] = !settings[key]; saveSettings(); this.refresh(); }, { 'data-key': key });
    return [
      el('h2', {}, 'Paused'),
      btn('Resume', () => this.close(), { class: 'primary', 'data-key': 'resume' }),
      el('div', { class: 'actions' }, toggle('Sound', 'sound'), toggle('Music', 'music'), toggle('Story & radio', 'story'),
        btn(this.confirmAbandon ? 'Sure? End this run' : 'Abandon run', () => {
          if (!this.confirmAbandon) { this.confirmAbandon = true; return this.refresh(); }
          this.confirmAbandon = false; this.close(); this.game.damage(1e9, 'Run abandoned');
        }, { 'data-key': 'abandon' })),
      el('h3', {}, 'Controls'),
      this.help(),
      el('h3', {}, 'Flying'),
      el('p', {}, 'The cream line is your path if you do nothing. The teal line is the same path seen from the planet or moon you are near. The amber arrow shows where to burn.'),
      el('p', {}, `Land slower than ${this.game.perf.safeSpeed} m/s and within 30° of upright. ●●● shows mass: heavier bodies pull harder.`),
      el('p', {}, 'For other stars: buy a jump drive, pick a star on the map, and fly out across the violet jump line.'),
    ];
  }

  // ---------------------------------------------------------------- station

  station() {
    const game = this.game, st = game.station, body = game.sys.bodies[game.ship.landed.body];
    const tabs = [['services', 'Refuel & repair'], ['upgrades', 'Upgrades'], ['jobs', 'Jobs']];
    const content = this[`station_${this.tab}`](game, st);
    return [
      el('div', { class: 'head' }, el('h2', {}, `⌂ ${body.name} station`), el('div', {}, `${fmtMoney(game.money)} · hull ${Math.ceil(game.hull)}/${game.perf.hull} · fuel ${Math.round(game.fuel)}/${game.perf.tank}`)),
      el('div', { class: 'tabs' }, ...tabs.map(([id, name]) => btn(name, () => { this.tab = id; this.refresh(); }, { class: this.tab === id ? 'sel' : '', 'data-key': `tab-${id}` })),
        btn('Take off ✕', () => this.close(), { 'data-key': 'close' })),
      ...content,
    ];
  }

  station_services(game, st) {
    const needFuel = game.perf.tank - game.fuel, needHull = game.perf.hull - game.hull;
    const row = (title, sub, ...buttons) => el('div', { class: 'item' }, el('div', { class: 'what' }, el('b', {}, title), el('small', {}, sub)), el('div', { class: 'buy' }, ...buttons));
    const sellable = Object.keys(game.levels).filter((id) => game.levels[id] > 0);
    return [
      row('Fuel', `${st.fuelPrice.toFixed(2)} $/unit · full tank ${fmtMoney(needFuel * st.fuelPrice)}`,
        btn('Fill up', () => { game.buyFuel(1); this.refresh(); }, { 'data-key': 'fill', disabled: needFuel < 1 || game.money < 1 }),
        btn('+25%', () => { game.buyFuel(0.25); this.refresh(); }, { 'data-key': 'quarter', disabled: needFuel < 1 || game.money < 1 })),
      row('Hull repair', `${st.repairPrice.toFixed(1)} $/point · full repair ${fmtMoney(needHull * st.repairPrice)}`,
        btn('Repair', () => { game.repair(); this.refresh(); }, { 'data-key': 'repair', disabled: needHull < 0.5 || game.money < 1 })),
      sellable.length ? el('h3', {}, 'Short of cash? Sell an upgrade (60%)') : null,
      ...sellable.map((id) => row(`${UPGRADES[id].name} ${'I'.repeat(game.levels[id])}`, 'Removes one level',
        btn(`Sell ${fmtMoney(sellValue(id, game.levels[id]))}`, () => { game.sellUpgrade(id); this.refresh(); }, { 'data-key': `sell-${id}` }))),
    ];
  }

  station_upgrades(game, st) {
    if (!st.sells.length) return [el('p', { class: 'dim' }, 'No workshop here. Fuel and repairs only.')];
    return st.sells.map((id) => {
      const u = UPGRADES[id], level = game.levels[id] || 0, price = u.prices[level];
      return el('div', { class: 'item' },
        el('div', { class: 'what' }, el('b', {}, `${u.name}  ${'◆'.repeat(level)}${'◇'.repeat(u.prices.length - level)}`), el('small', {}, u.info[level] || 'Fully upgraded.')),
        el('div', { class: 'buy' }, price === undefined ? el('small', {}, 'MAX')
          : btn(`Buy ${fmtMoney(price)}`, () => { game.buyUpgrade(id); this.refresh(); }, { 'data-key': `buy-${id}`, disabled: game.money < price })));
    });
  }

  station_jobs(game) {
    const jobs = game.stationJobs(), taken = game.missions.filter((m) => !m.main);
    const card = (m, action) => {
      const sys = game.system(...m.sysId.split(',').map(Number));
      const canvas = el('canvas', { width: 168, height: 168 });
      const t = game.resolveTarget({ type: 'mission', mission: m });
      canvas.paint = () => (sys === game.sys ? drawSystemMap(canvas, game, { highlight: t, mini: true }) : drawGalaxyMap(canvas, game, { highlight: sys, mini: true }));
      const p = sys === game.sys ? t.mark?.(game.ship.t) ?? t.at(game.ship.t) : null;
      const where = p ? fmtDist(hypot(p.x - game.ship.x, p.y - game.ship.y)) : `${hexDistance(game.sys, sys)} jump(s)`;
      return el('div', { class: 'item' }, canvas,
        el('div', { class: 'what' }, el('b', {}, `${m.title} · ${fmtMoney(m.reward)}`), el('small', {}, `${m.brief} Distance: ${where}.`)),
        el('div', { class: 'buy' }, action));
    };
    return [
      el('h3', {}, 'On offer'),
      ...(jobs.length ? jobs.map((m, i) => card(m, btn('Accept', () => { game.acceptJob(m); this.refresh(); }, { 'data-key': `job-${i}`, disabled: taken.length >= 3 })))
        : [el('p', { class: 'dim' }, 'Nothing more today. New jobs arrive after your next main objective.')]),
      el('h3', {}, 'Your objectives'),
      ...game.missions.map((m) => card(m, m.main ? el('small', {}, '★ main') : btn('Drop', () => { game.abandonJob(m); this.refresh(); }, { 'data-key': `drop-${m.id}` }))),
    ];
  }

  // ---------------------------------------------------------------- map

  map() {
    const game = this.game, sys = game.sys, ship = game.ship, t = ship.t;
    const current = game.resolveTarget();
    const pick = (ref) => { game.setTarget(ref); this.close(); };
    const dist = (p, R = 0) => fmtDist(Math.max(0, hypot(p.x - ship.x, p.y - ship.y) - R));
    const same = (ref) => JSON.stringify(ref) === JSON.stringify(game.target);
    const item = (ref, title, sub) => btn(el('div', { class: 'what' }, el('b', {}, title), el('small', {}, sub)), () => pick(ref), { class: `item${same(ref) ? ' sel' : ''}`, 'data-key': JSON.stringify(ref) });

    const spots = [];
    const canvas = el('canvas', { id: 'mapcanvas' });
    canvas.paint = () => drawSystemMap(canvas, game, { highlight: current, spots });
    canvas.addEventListener('click', (e) => {
      const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const hit = spots.map((s) => ({ ...s, d: Math.hypot(s.x - x, s.y - y) })).sort((a, b) => a.d - b.d)[0];
      if (hit && hit.d < 28) pick(hit.ref);
    });

    const missions = game.missions.map((m) => {
      const where = m.sysId === sys.id ? (() => { const r = game.resolveTarget({ type: 'mission', id: m.id }); return dist(r.at(t), r.radius); })() : `in ${game.system(...m.sysId.split(',').map(Number)).name}`;
      return item({ type: 'mission', id: m.id }, `${m.main ? '★' : '◇'} ${m.title} · ${fmtMoney(m.reward)}`, `${where} · ${m.brief}`);
    });

    const places = sys.bodies.map((b) => {
      const offers = [`mass ${massPips(b)}`, b.isStar ? 'star: heat, fatal surface' : `g ${b.g.toFixed(0)}`];
      if (b.station) offers.push(`⌂ fuel, repair${b.station.sells.length ? `, ${b.station.sells.map((s) => UPGRADES[s].name.toLowerCase()).join(', ')}` : ''}`);
      else if (b.type === 'gas') offers.push('no surface; fuel scooping');
      if (b.rad) offers.push('radiation belt');
      const jobs = game.missions.filter((m) => m.sysId === sys.id && m.body === b.index).length;
      if (jobs) offers.push(`${jobs} objective(s)`);
      return item({ type: 'body', sysId: sys.id, index: b.index }, `${b.isMoon ? '  ◦ ' : ''}${b.name}`, `${dist(sys.body(b.index, t), b.R)} · ${offers.join(' · ')}`);
    });
    const objects = sys.objects.filter((o) => !o.hidden).map((o) => item({ type: 'object', sysId: sys.id, id: o.id }, o.name, `${dist(sys.objectAt(o, t))} · ${o.kind === 'comet' ? 'comet on a long orbit' : o.kind === 'whale' ? (o.met ? 'an old friend' : 'something alive?') : 'drifting object'}`));

    const around = new Map();
    for (const [q, r] of NEIGHBOURS) around.set(`${sys.q + q},${sys.r + r}`, game.system(sys.q + q, sys.r + r));
    for (const m of game.missions) if (m.sysId !== sys.id) around.set(m.sysId, game.system(...m.sysId.split(',').map(Number)));
    if (sys.ring > 0) around.set('0,0', game.system(0, 0));
    const stars = [...around.values()].map((s) => {
      const jumps = hexDistance(sys, s);
      const ok = s.ring <= game.perf.jumpRing;
      const known = game.visited.has(s.id) ? ' · surveyed' : '';
      return item({ type: 'system', id: s.id }, `✦ ${s.name} · ring ${ringOf(s.q, s.r)}`, `${jumps} jump(s) · ${s.starType} star, ${s.bodies.filter((b) => !b.isStar && !b.isMoon).length} planets${known} · ${ok ? 'in range' : `needs jump drive ${'I'.repeat(Math.min(3, s.ring))}`}`);
    });
    const galaxy = el('canvas', { width: 640, height: 240, style: 'width:100%;height:150px' });
    galaxy.paint = () => drawGalaxyMap(galaxy, game, { highlight: current?.dest });

    return [
      el('div', { class: 'head' }, el('h2', {}, `Targets · ${sys.name}`), btn('Close ✕', () => this.close(), { 'data-key': 'close' })),
      game.canCallTug ? btn(`🛟 Call rescue tug (${fmtMoney(game.tugCost)})`, () => { game.callTug(); this.close(); }, { class: 'primary', 'data-key': 'tug' }) : null,
      canvas,
      el('h3', {}, 'Objectives'), ...missions,
      el('h3', {}, 'This system'), ...places, ...objects,
      el('h3', {}, 'Other stars'), galaxy, ...stars,
    ];
  }

  // ---------------------------------------------------------------- end

  end() {
    const o = this.game.over;
    const record = o.score > 0 && o.score >= settings.best;
    return [
      el('h2', { class: 'center' }, o.lines[0]),
      el('p', { class: 'center' }, o.cause),
      el('p', { class: 'center dim' }, o.lines[1]),
      el('h1', {}, fmtMoney(o.score)),
      el('p', { class: 'center' }, record ? 'New best score!' : `Best score ${fmtMoney(settings.best)}`),
      el('p', { class: 'center dim' }, `${o.stats.missions} missions · ${o.stats.landings} landings · ${o.stats.jumps} jumps · farthest ring ${o.stats.farthest}`),
      // Pointer only (tabindex -1): no key may start a new run.
      btn('New run', () => { if (performance.now() - this.shownAt > 500) this.api.newRun(); }, { class: 'primary', tabindex: '-1' }),
    ];
  }
}
