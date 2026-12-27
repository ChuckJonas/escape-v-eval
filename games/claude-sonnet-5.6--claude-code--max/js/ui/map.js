// The targets menu and map: every mission and place in this system, and the
// stars around it. Picking anything makes it the target.

import { h } from './dom.js';
import { fmtDistance, fmtLightYears, fmtMoney } from '../core/format.js';
import { bodyColour, massPips, massText, STAR_COLOURS } from '../view/bodies.js';
import { STAR_TYPES } from '../world/generator.js';
import { C, font } from '../view/theme.js';

const OFFER_NAMES = { fuel: 'FUEL', repair: 'REPAIR', shipyard: 'SHIPYARD', jobs: 'JOBS' };

export class MapScreen {
  /**
   * @param focus  optional {system, body, angle} to show (from the job board)
   */
  constructor({ game, onClose, onTarget, onDrop, focus = null, closeLabel = 'Close' }) {
    this.game = game;
    this.onTarget = onTarget;
    this.onDrop = onDrop;
    this.focus = focus;
    this.tab = focus && focus.system !== game.systemId ? 'galaxy' : 'system';
    this.selected = focus ? this.keyOf(focus) : null;
    this.canvas = h('canvas', { class: 'chart', 'aria-label': 'Map' });
    this.list = h('div', { class: 'list' });
    this.tabs = ['system', 'galaxy'].map((tab) =>
      h('button', { class: 'btn tab', onclick: () => this.show(tab) }, tab === 'system' ? 'This system' : 'Stars'),
    );
    this.element = h(
      'div',
      { class: 'overlay' },
      h(
        'div',
        { class: 'card full map' },
        h('header', {}, h('h2', {}, 'Targets'), h('div', { class: 'row' }, this.tabs), h('button', { class: 'btn primary', onclick: onClose }, closeLabel)),
        h('div', { class: 'map-body' }, this.canvas, this.list),
      ),
    );
    this.points = []; // clickable spots on the chart
    this.canvas.addEventListener('click', (e) => this.pick(e));
  }

  /** Call once the element is on the page. */
  mount() {
    this.show(this.tab);
  }

  keyOf(spec) {
    return spec.body ? `${spec.system}/${spec.body}` : spec.system;
  }

  show(tab) {
    this.tab = tab;
    this.tabs.forEach((b, i) => b.classList.toggle('on', (i === 0) === (tab === 'system')));
    this.rows = new Map();
    this.list.replaceChildren(...this.missionRows(), ...(tab === 'system' ? this.systemRows() : this.galaxyRows()));
    this.draw();
    this.highlight(this.selected);
  }

  highlight(key) {
    this.selected = key;
    for (const [k, row] of this.rows) row.classList.toggle('selected', k === key);
    const row = this.rows.get(key);
    if (row) row.scrollIntoView({ block: 'nearest' });
  }

  row(key, { dot, title, sub, extra, warning, buttons }) {
    const el = h(
      'div',
      { class: 'item', onclick: () => (this.highlight(key), this.draw()) },
      h('i', { class: 'dot', style: `background:${dot}` }),
      h('div', { class: 'grow' }, h('b', {}, title), h('small', {}, sub), extra ? h('small', { class: 'tags' }, extra) : null, warning ? h('small', { class: 'warning' }, warning) : null),
      h('div', { class: 'row' }, buttons),
    );
    if (key) this.rows.set(key, el);
    return el;
  }

  goButton(target) {
    return h('button', { class: 'btn small primary', onclick: (e) => (e.stopPropagation(), this.onTarget(target)) }, 'Target');
  }

  missionRows() {
    const game = this.game;
    const rows = [h('h3', {}, 'Missions')];
    for (const mission of game.missions.active) {
      const current = game.target?.type === 'mission' && game.target.id === mission.id;
      rows.push(
        this.row(`mission/${mission.id}`, {
          dot: C.amber,
          title: `${current ? '◆ ' : ''}${mission.title}`,
          sub: `${mission.brief}`,
          extra: `${game.missions.distanceLabel(mission)} · pays ${fmtMoney(mission.reward)}`,
          buttons: [
            mission.main ? null : h('button', { class: 'btn small', onclick: (e) => (e.stopPropagation(), this.onDrop(mission.id), this.show(this.tab)) }, 'Drop'),
            this.goButton({ type: 'mission', id: mission.id }),
          ],
        }),
      );
    }
    return rows;
  }

  // ---------------------------------------------------------------- system

  /** Bodies with their moons and stations listed under them. */
  places() {
    const { system } = this.game;
    const live = system.bodies.filter((b) => !b.removed && b.kind !== 'barycenter');
    const byOrbit = (a, b) => (a.rail?.r ?? a.rail?.a ?? 0) - (b.rail?.r ?? b.rail?.a ?? 0);
    const out = [];
    const add = (body, depth) => {
      out.push({ body, depth });
      live.filter((b) => b.parentIndex === body.index && b.kind !== 'star').sort(byOrbit).forEach((b) => add(b, depth + 1));
    };
    for (const star of live.filter((b) => b.kind === 'star')) out.push({ body: star, depth: 0 });
    for (const body of live.filter((b) => b.kind !== 'star' && (b.parentIndex === system.root || b.parent === null)).sort(byOrbit)) add(body, 0);
    for (const star of live.filter((b) => b.kind === 'star' && b.parentIndex >= 0)) {
      live.filter((b) => b.parentIndex === star.index).sort(byOrbit).forEach((b) => add(b, 0));
    }
    return out;
  }

  specFor(body) {
    const spec = { system: this.game.systemId, body: body.id };
    if (body.station && body.kind !== 'station') Object.assign(spec, { angle: body.station.padAngle, station: true });
    return spec;
  }

  distanceTo(body) {
    const game = this.game;
    const m = game.ship.motion;
    const eph = game.cache.at(m.t);
    return Math.hypot(eph.x[body.index] - eph.x[m.ref] - m.x, eph.y[body.index] - eph.y[m.ref] - m.y);
  }

  systemRows() {
    const game = this.game;
    const rows = [h('h3', {}, `${game.system.name} system`)];
    for (const { body, depth } of this.places()) {
      const kind = body.kind === 'station' ? 'orbital station' : body.kind === 'planet' ? (body.type === 'gas' ? 'gas giant' : `${body.type} planet`) : body.kind;
      const name = body.kind === 'station' ? body.station.name : body.name;
      const spec = this.specFor(body);
      const el = this.row(this.keyOf(spec), {
        dot: bodyColour(body),
        title: name,
        sub: `${kind}${body.mu ? ` · ${'●'.repeat(massPips(body))}${'○'.repeat(6 - massPips(body))} ${massText(body)}` : ''} · ${fmtDistance(this.distanceTo(body))}`,
        extra: body.station ? [body.kind === 'station' ? null : body.station.name, body.station.offers.map((o) => OFFER_NAMES[o]).join(' ')].filter(Boolean).join(' · ') : null,
        buttons: [this.goButton({ type: 'place', spec })],
      });
      el.style.marginLeft = `${depth * 14}px`;
      rows.push(el);
    }
    return rows;
  }

  // ---------------------------------------------------------------- galaxy

  starsAround() {
    const game = this.game;
    const reach = Math.max(game.stats.range * 2.1, 34);
    const list = [{ id: game.systemId, distance: 0 }, ...game.galaxy.neighbours(game.systemId, reach).slice(0, 40)];
    // Mission stars further out still belong on the chart.
    for (const spec of [...game.missions.active.map((m) => game.missions.stageTarget(m)), this.focus]) {
      if (spec && !list.some((s) => s.id === spec.system)) list.push({ id: spec.system, distance: game.galaxy.distance(game.systemId, spec.system) });
    }
    return list;
  }

  describe(id) {
    const system = this.game.galaxy.system(id);
    const type = STAR_TYPES[system.starType]?.label ?? 'Binary stars';
    const sector = system.tier === 0 ? 'home' : `sector ${system.tier}`;
    const offers = new Set(system.bodies.flatMap((b) => b.station?.offers ?? []));
    const services = Object.keys(OFFER_NAMES).filter((o) => offers.has(o)).map((o) => OFFER_NAMES[o]);
    return { system, text: `${type} · ${sector}`, services: services.join(' '), hazards: system.hazards.join(', ') };
  }

  galaxyRows() {
    const game = this.game;
    const rows = [h('h3', {}, `Stars · drive reaches ${game.stats.range} ly`)];
    const missionStars = new Set(game.missions.active.map((m) => game.missions.stageTarget(m).system));
    for (const { id, distance } of this.starsAround()) {
      const { system, text, services, hazards } = this.describe(id);
      const here = id === game.systemId;
      let travel = 'you are here';
      if (!here) {
        const route = game.galaxy.route(game.systemId, id, game.stats.range);
        const fuel = route ? game.jumpCost(distance, false) : 0;
        travel = route ? `${fmtLightYears(distance)} · ${route.length} jump${route.length > 1 ? 's' : ''} · ≈${fuel} fuel` : `${fmtLightYears(distance)} · out of range`;
      }
      rows.push(
        this.row(id, {
          dot: STAR_COLOURS[system.starType] ?? '#ffd27a',
          title: `${missionStars.has(id) ? '◆ ' : ''}${system.name}${game.visited.has(id) ? ' ✓' : ''}`,
          sub: `${text} · ${travel}`,
          extra: services || null,
          warning: hazards ? `hazards: ${hazards}` : null,
          buttons: here ? [] : [this.goButton({ type: 'place', spec: { system: id } })],
        }),
      );
    }
    return rows;
  }

  // ---------------------------------------------------------------- chart

  draw() {
    const canvas = this.canvas;
    const size = canvas.clientWidth;
    if (!size) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvas.height = Math.round(size * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#080d18';
    ctx.fillRect(0, 0, size, size);
    this.points = [];
    if (this.tab === 'system') this.drawSystem(ctx, size);
    else this.drawGalaxy(ctx, size);
  }

  dot(ctx, x, y, r, colour, key) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    if (key === this.selected) {
      ctx.strokeStyle = C.white;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, r + 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (key) this.points.push({ x, y, key });
  }

  diamond(ctx, x, y) {
    ctx.strokeStyle = C.amber;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y - 8);
    ctx.lineTo(x + 8, y);
    ctx.lineTo(x, y + 8);
    ctx.lineTo(x - 8, y);
    ctx.closePath();
    ctx.stroke();
  }

  text(ctx, text, x, y, colour = C.ink) {
    ctx.font = font(10);
    ctx.textAlign = 'center';
    ctx.fillStyle = colour;
    ctx.fillText(text, x, y);
  }

  drawSystem(ctx, size) {
    const game = this.game;
    const { system } = game;
    const m = game.ship.motion;
    const eph = game.cache.at(m.t);
    let reach = system.jumpRadius;
    // Room for each outer world and its moons, not just the line of its orbit.
    for (const b of system.bodies) if (b.parentIndex === system.root && b.rail?.r) reach = Math.max(reach, b.rail.r + (b.soi || b.radius) * 0.75);
    const k = size / 2 / (reach * 1.08);
    const X = (x) => size / 2 + x * k;
    const Y = (y) => size / 2 - y * k;
    ctx.strokeStyle = 'rgba(150, 175, 220, 0.2)';
    ctx.lineWidth = 1;
    for (const b of system.bodies) {
      if (!b.rail?.r || b.parentIndex < 0 || b.rail.r * k < 7) continue;
      ctx.beginPath();
      ctx.arc(X(eph.x[b.parentIndex]), Y(eph.y[b.parentIndex]), b.rail.r * k, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = 'rgba(255, 180, 84, 0.4)';
    ctx.beginPath();
    ctx.arc(X(0), Y(0), system.jumpRadius * k, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    this.text(ctx, 'jump ring', X(0), Y(system.jumpRadius) + 12, C.dim);
    const names = [];

    const missions = new Set(game.missions.active.map((mission) => this.keyOf(game.missions.stageTarget(mission))));
    for (const { body, depth } of this.places()) {
      const x = X(eph.x[body.index]);
      const y = Y(eph.y[body.index]);
      const separation = body.parentIndex >= 0 && body.rail?.r ? body.rail.r * k : Infinity;
      const key = this.keyOf(this.specFor(body));
      if (depth > 0 && separation < 9) continue; // too close to its planet to show
      const r = body.kind === 'star' ? Math.max(body.radius * k, 6) : body.kind === 'planet' ? Math.max(body.radius * k, 3.5) : 2.5;
      this.dot(ctx, x, y, r, bodyColour(body), key);
      if (missions.has(key)) this.diamond(ctx, x, y);
      if (depth === 0 || separation > 26) names.push({ text: body.kind === 'station' ? body.station.name : body.name, x, y, r, depth });
    }
    const x = X(eph.x[m.ref] + m.x);
    const y = Y(eph.y[m.ref] + m.y);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-game.ship.angle);
    ctx.fillStyle = C.green;
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-5, -5);
    ctx.lineTo(-5, 5);
    ctx.fill();
    ctx.restore();
    this.text(ctx, 'you', x, y - 9, C.green);
    this.nameBodies(ctx, names);
  }

  /** Names under, over or beside each body, never on top of each other. */
  nameBodies(ctx, names) {
    ctx.font = font(10);
    const taken = [];
    // Worlds first: a moon's name is the one to leave out.
    for (const { text, x, y, r, depth } of names.sort((a, b) => a.depth - b.depth)) {
      const width = ctx.measureText(text).width;
      const spots = [
        [x, y + r + 11],
        [x, y - r - 5],
        [x + r + width / 2 + 4, y + 4],
        [x - r - width / 2 - 4, y + 4],
      ];
      const free = ([cx, cy]) => !taken.some(([l, t, right, bottom]) => cx - width / 2 < right && cx + width / 2 > l && cy - 10 < bottom && cy + 3 > t);
      const spot = spots.find(free) ?? (depth === 0 ? spots[0] : null);
      if (!spot) continue;
      taken.push([spot[0] - width / 2, spot[1] - 10, spot[0] + width / 2, spot[1] + 3]);
      this.text(ctx, text, spot[0], spot[1]);
    }
  }

  drawGalaxy(ctx, size) {
    const game = this.game;
    const here = game.galaxy.cell(game.systemId);
    const range = game.stats.range;
    const k = size / 2 / Math.max(range * 2.2, 36);
    const X = (x) => size / 2 + (x - here.x) * k;
    const Y = (y) => size / 2 - (y - here.y) * k;
    ctx.strokeStyle = 'rgba(98, 217, 255, 0.45)';
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, range * k, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    this.text(ctx, 'jump range', size / 2, size / 2 - range * k - 6, C.cyan);

    const missionStars = new Set(game.missions.active.map((m) => game.missions.stageTarget(m).system));
    const chosen = this.selected && !this.selected.includes('/') ? this.selected : null;
    if (chosen && chosen !== game.systemId) {
      const route = game.galaxy.route(game.systemId, chosen, range);
      if (route) {
        ctx.strokeStyle = C.amber;
        ctx.beginPath();
        ctx.moveTo(size / 2, size / 2);
        for (const id of route) ctx.lineTo(X(game.galaxy.cell(id).x), Y(game.galaxy.cell(id).y));
        ctx.stroke();
      }
    }
    for (const { id, distance } of this.starsAround()) {
      const cell = game.galaxy.cell(id);
      const x = X(cell.x);
      const y = Y(cell.y);
      if (x < 4 || y < 4 || x > size - 4 || y > size - 4) continue;
      const system = game.galaxy.system(id);
      this.dot(ctx, x, y, id === game.systemId ? 6 : 4, STAR_COLOURS[system.starType] ?? '#ffd27a', id);
      if (missionStars.has(id)) this.diamond(ctx, x, y);
      if (distance <= range * 1.25 || missionStars.has(id) || id === chosen) this.text(ctx, system.name, x, y + 15, game.visited.has(id) ? C.ink : C.dim);
    }
  }

  pick(e) {
    const box = this.canvas.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    let best = null;
    let near = 24;
    for (const p of this.points) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < near) {
        near = d;
        best = p;
      }
    }
    if (!best) return;
    this.highlight(best.key);
    this.draw();
  }
}
