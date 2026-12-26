/**
 * Menus and overlays: title, pause (settings and controls help), depot, map and target list,
 * and the run-over screen. Each screen is a panel that is rebuilt from the game when opened and
 * as its figures change. Actions go through the Game's methods; nothing here edits state.
 */

import { ECONOMY } from '../core/config.js';
import { FAMILIES, offerName } from '../game/upgrades.js';
import { formatKm, formatMass } from './overlay.js';

const KIND_LABEL = {
  planet: 'planet',
  gasgiant: 'gas giant',
  moon: 'moon',
  station: 'station',
  derelict: 'derelict',
};

const CONTROLS = [
  ['← →', 'Turn (hold). The ship keeps turning until the stabilizer stops it.'],
  ['↑ ↓', 'Point along the velocity (prograde) or against it (retrograde).'],
  ['Space', 'Main engine. Power builds while held and falls on release.'],
  ['S', 'Stabilizer on or off. It only opposes rotation.'],
  ['W', 'Time warp while held. Controls keep their strength per game second.'],
  ['− =  / wheel', 'Zoom out and in (hold, or scroll). On a phone, pinch the view.'],
  ['Tab', 'Next mission target.'],
  ['T', 'Map and target list.'],
  ['V (hold)', 'Whole star system.'],
  ['Enter', 'Open the depot when landed on one.'],
  ['Esc', 'Pause, settings and controls.'],
  ['Q', 'Skip dialogue.'],
];

/** What a place is worth to the player: its mass and, at a depot, its prices and upgrades. */
function placeDetail(p) {
  const mass = formatMass(p.mu);
  if (!p.depot) return `<br><span class="dim">${mass}</span>`;
  const shop = `fuel ${p.depot.fuelPrice} cr · repair ${p.depot.repairPrice} cr/hull${p.depot.shipyard ? ' · upgrades' : ''}`;
  return `<br><span class="dim">${mass} · ${shop}</span>`;
}

export class Screens {
  /**
   * @param {import('../game/game.js').Game} game
   * @param {Record<string, HTMLElement>} els  one element per screen: title, pause, help, station, map, over
   * @param {{ newRun: () => void, toggleSound: () => boolean, soundOn: () => boolean }} hooks
   */
  constructor(game, els, hooks) {
    this.game = game;
    this.els = els;
    this.hooks = hooks;
    /** Name of the screen on top, or null while flying. */
    this.open = null;
    /** Screen to return to from the controls help. */
    this.returnTo = null;
    this.lastRender = 0;
    for (const [name, el] of Object.entries(els)) {
      el.addEventListener('click', (e) => this.onClick(name, e));
    }
  }

  /** Show one screen. Any screen stops the simulation until it is closed. */
  show(name) {
    this.open = name;
    for (const [key, el] of Object.entries(this.els)) el.hidden = key !== name;
    document.body.dataset.screen = name;
    this.render(name);
    this.game.paused = true;
  }

  close() {
    this.open = null;
    for (const el of Object.values(this.els)) el.hidden = true;
    document.body.dataset.screen = 'flight';
    this.game.paused = false;
  }

  /** Called every frame: keep the open screen's live figures current. */
  tick(now) {
    if (!this.open || now - this.lastRender < 250) return;
    this.lastRender = now;
    if (this.open === 'map') this.render('map');
  }

  render(name) {
    const el = this.els[name];
    if (name === 'title') el.innerHTML = this.titleHtml();
    if (name === 'pause') el.innerHTML = this.pauseHtml();
    if (name === 'help') el.innerHTML = this.helpHtml();
    if (name === 'station') el.innerHTML = this.stationHtml();
    if (name === 'map') el.innerHTML = this.mapHtml();
    if (name === 'over') el.innerHTML = this.overHtml();
  }

  /** Delegated click handling for every screen. */
  onClick(name, e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const arg = btn.dataset.arg;
    const game = this.game;
    switch (act) {
      case 'new-run':
        this.hooks.newRun();
        break;
      case 'resume':
        this.close();
        break;
      case 'controls':
        this.returnTo = this.open;
        this.show('help');
        break;
      case 'back':
        this.show(this.returnTo || 'pause');
        break;
      case 'sound':
        this.hooks.toggleSound();
        this.render(name);
        break;
      case 'skip-all': {
        game.story.skipAll = !game.story.skipAll;
        game.story.skip();
        this.render(name);
        break;
      }
      case 'title':
        game.endRun('left the run');
        this.show('title');
        break;
      case 'lift-off':
        this.close();
        break;
      case 'fuel': {
        // "Fill up" asks for more than any tank holds; buyFuel stops at the tank size.
        game.buyFuel(arg === 'fill' ? 1000 : Number(arg));
        this.render('station');
        break;
      }
      case 'repair':
        game.repairHull();
        this.render('station');
        break;
      case 'fit': {
        const offer = this.stationOffer('yard', btn.dataset.idx);
        if (offer) game.buyUpgrade(offer);
        this.render('station');
        break;
      }
      case 'sell':
        game.sellUpgrade(arg);
        this.render('station');
        break;
      case 'accept': {
        const offer = this.stationOffer('jobs', btn.dataset.idx);
        if (offer) game.acceptOffer(offer);
        this.render('station');
        break;
      }
      case 'map':
        this.show('map');
        break;
      case 'target-body':
        game.setTarget({ type: 'body', index: Number(arg) });
        this.render('map');
        break;
      case 'target-gate':
        game.setTarget({ type: 'gate', sector: game.run.sector });
        this.render('map');
        break;
      case 'target-mission':
        game.setTarget({ type: 'mission', id: arg });
        this.render('map');
        break;
      case 'target-offer': {
        const offer = game.boardOffers().find((o) => o.id === arg);
        if (offer) game.setTarget({ type: 'body', index: offer.target });
        this.render('map');
        break;
      }
      default:
        break;
    }
  }

  /** Offers shown on the depot screen, looked up by position so the handler needs no ids. */
  stationOffer(kind, idx) {
    const st = this.game.stationState();
    if (!st) return null;
    const list = kind === 'yard' ? st.yard : st.jobs;
    return list ? list[Number(idx)] : null;
  }

  titleHtml() {
    const best = this.game.best;
    return `
      <div class="panel-box wide">
        <h1>ESCAPE-V</h1>
        <p class="tagline">A courier flies the lanes between star systems. Every delivery pays. Every mistake costs the hull.</p>
        <p class="dim">Best score: <strong>${best.toLocaleString('en-US')}</strong> cr</p>
        <div class="buttons">
          <button data-act="new-run" class="primary">New run</button>
          <button data-act="controls">Controls</button>
          <button data-act="sound">Sound: ${this.hooks.soundOn() ? 'on' : 'off'}</button>
        </div>
      </div>`;
  }

  pauseHtml() {
    return `
      <div class="panel-box">
        <h2>Paused</h2>
        <div class="buttons column">
          <button data-act="resume" class="primary">Resume (Esc)</button>
          <button data-act="sound">Sound: ${this.hooks.soundOn() ? 'on' : 'off'}</button>
          <button data-act="skip-all">Dialogue: ${this.game.story.skipAll ? 'skipped' : 'shown'}</button>
          <button data-act="controls">Controls</button>
          <button data-act="title" class="danger">Leave the run</button>
        </div>
      </div>`;
  }

  helpHtml() {
    const rows = CONTROLS.map(([k, v]) => `<tr><td><kbd>${k}</kbd></td><td>${v}</td></tr>`).join('');
    return `
      <div class="panel-box wide">
        <h2>Controls</h2>
        <table class="keys">${rows}</table>
        <p class="dim">On a phone, the buttons along the bottom edge do the same jobs. The engine is the large round button.</p>
        <div class="buttons"><button data-act="back">Back</button></div>
      </div>`;
  }

  overHtml() {
    const g = this.game;
    const r = g.run;
    const best = Math.max(g.best, r ? r.earned : 0);
    return `
      <div class="panel-box">
        <h2>Run over</h2>
        <p>${g.endReason ? g.endReason[0].toUpperCase() + g.endReason.slice(1) + '.' : ''}</p>
        <table class="stats">
          <tr><td>Score (all mission pay)</td><td>${(r ? r.earned : 0).toLocaleString('en-US')} cr</td></tr>
          <tr><td>Best</td><td>${best.toLocaleString('en-US')} cr</td></tr>
          <tr><td>Missions completed</td><td>${r ? r.stats.missions : 0}</td></tr>
          <tr><td>Sectors reached</td><td>${r ? r.sector + 1 : 1}</td></tr>
          <tr><td>Landings</td><td>${r ? r.stats.landings : 0}</td></tr>
        </table>
        <div class="buttons"><button data-act="new-run" class="primary">New run</button></div>
      </div>`;
  }

  stationHtml() {
    const g = this.game;
    const st = g.stationState();
    if (!st) return `<div class="panel-box"><p>No depot here.</p><div class="buttons"><button data-act="lift-off">Close</button></div></div>`;
    const fuelUnits = Math.max(0, Math.round(st.tank - st.fuel));
    const hullMissing = Math.max(0, Math.round(st.hullMax - st.hull));
    const affordableRepair = Math.min(hullMissing, Math.floor(st.money / st.repairPrice));
    const yard = st.yard
      ? st.yard
          .map((o, i) => {
            const cost = o.price;
            const ok = cost <= st.money;
            return `<li><span class="grow"><strong>${o.name}</strong> <span class="dim">${o.change}</span></span>
              <button data-act="fit" data-idx="${i}" ${ok ? '' : 'disabled'}>Fit ${cost} cr</button></li>`;
          })
          .join('')
      : '';
    const owned = Object.keys(FAMILIES)
      .filter((id) => (st.levels[id] || 0) > 0)
      .map((id) => {
        const lvl = st.levels[id];
        const label = FAMILIES[id].levels[lvl].label;
        const value = Math.round(FAMILIES[id].levels[lvl].price * ECONOMY.SELL_RATIO);
        return `<li><span class="grow">${offerName(id, label)}</span>
          <button data-act="sell" data-arg="${id}">Sell ${value} cr</button></li>`;
      })
      .join('');
    const jobs = st.jobs.length
      ? st.jobs
          .map((j, i) => {
            const needsGrapple = j.kind === 'retrieve' && !g.stats().grapple;
            return `<li><span class="grow"><strong>${j.title}</strong> <span class="dim">${j.origin} · ${j.text}</span></span>
              <span class="pay">${j.reward} cr</span>
              <button data-act="accept" data-idx="${i}" ${needsGrapple ? 'disabled' : ''}>${needsGrapple ? 'Needs grapple' : 'Accept'}</button></li>`;
          })
          .join('')
      : '<li class="dim">No jobs posted here right now.</li>';
    return `
      <div class="panel-box wide">
        <h2>${st.body.name} depot</h2>
        <p class="dim">Money: <strong>${st.money.toLocaleString('en-US')} cr</strong></p>
        <div class="columns">
          <section>
            <h3>Fuel ${Math.round(st.fuel)}/${st.tank} · ${st.fuelPrice} cr per unit</h3>
            <div class="buttons">
              <button data-act="fuel" data-arg="10" ${fuelUnits > 0 && st.money >= st.fuelPrice ? '' : 'disabled'}>Buy 10</button>
              <button data-act="fuel" data-arg="fill" ${fuelUnits > 0 && st.money >= st.fuelPrice ? '' : 'disabled'}>Fill up</button>
            </div>
            <h3>Hull ${Math.round(st.hull)}/${st.hullMax} · ${st.repairPrice} cr per point</h3>
            <div class="buttons">
              <button data-act="repair" ${affordableRepair > 0 ? '' : 'disabled'}>Repair ${affordableRepair} pts</button>
            </div>
            <h3>Sell upgrades</h3>
            <ul class="list">${owned || '<li class="dim">Nothing fitted.</li>'}</ul>
          </section>
          <section>
            <h3>Shipyard</h3>
            <ul class="list">${yard || '<li class="dim">No shipyard here.</li>'}</ul>
          </section>
          <section>
            <h3>Jobs</h3>
            <ul class="list">${jobs}</ul>
          </section>
        </div>
        <div class="buttons"><button data-act="lift-off" class="primary">Lift off (Esc)</button></div>
      </div>`;
  }

  /**
   * A schematic of the sector as it is now, in a fixed 360-unit box so the labels stay
   * readable on a phone: orbit rings, bodies, gates, open jobs, the target and the ship.
   * Gates lie beyond the outer orbits, so they are drawn on the rim, in their direction.
   */
  chartHtml() {
    const g = this.game;
    const sys = g.system;
    const now = g.flight.now;
    const ship = g.ship;
    const target = g.resolveTarget();
    const targetIndex = target && target.type === 'body' ? target.index : -1;
    const jobs = new Set(g.boardOffers().map((o) => o.target));
    // Scale: the outermost planet orbit with room to spare, or the ship if it is farther out.
    let outer = 0;
    for (const b of sys.bodies) if (b.parent === 0 && b.orbit) outer = Math.max(outer, b.orbit.a);
    const reach = Math.max(outer * 1.2, Math.hypot(ship.x, ship.y) * 1.05, 1);
    const k = 150 / reach;
    const RIM = 166;
    const place = (x, y) => {
      const px = x * k;
      const py = -y * k;
      const d = Math.hypot(px, py);
      return d > RIM ? [(px * RIM) / d, (py * RIM) / d] : [px, py];
    };
    const marks = [];
    const labels = [];
    const label = (p, r, text, cls, prio) => labels.push({ x: p[0], y: p[1], r, text, cls, prio });
    for (let i = 1; i < sys.count; i++) {
      const b = sys.bodies[i];
      if (b.parent === 0 && b.orbit) marks.push(`<circle class="orbit" cx="0" cy="0" r="${(b.orbit.a * k).toFixed(1)}"/>`);
    }
    for (const gate of sys.gates) {
      const p = place(gate.radius * Math.cos(gate.angle), gate.radius * Math.sin(gate.angle));
      const cls = target && target.gate === gate ? 'gate target' : 'gate';
      marks.push(`<circle class="${cls}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4"/>`);
      label(p, 4, `Gate to sector ${gate.toIndex}`, '', 4);
    }
    for (let i = 0; i < sys.count; i++) {
      const b = sys.bodies[i];
      const p = place(now[4 * i], now[4 * i + 1]);
      const r = Math.max(b.radius * k, 1.5);
      marks.push(`<circle class="body" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${r.toFixed(1)}" fill="${b.color}"/>`);
      const isTarget = i === targetIndex;
      const isJob = jobs.has(i);
      if (isTarget || isJob) {
        marks.push(`<circle class="${isTarget ? 'target' : 'job'}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${(r + 4).toFixed(1)}"/>`);
      }
      if (i === 0) label(p, r, b.name, '', 3);
      else if (isTarget) label(p, r + 4, b.name, '', 1);
      else if (isJob) label(p, r + 4, b.name, '', 2);
      else if (b.parent === 0) label(p, r, b.name, '', 5);
    }
    const sp = place(ship.x, ship.y);
    marks.push(`<circle class="ship" cx="${sp[0].toFixed(1)}" cy="${sp[1].toFixed(1)}" r="2.6"/>`);
    label(sp, 2.6, 'You', 'you', 0);
    // Labels are placed in priority order, beside their mark. One that would overlap a label
    // already placed (or fall outside the box) is tried in another spot, or dropped.
    const taken = [];
    const texts = [];
    const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
    for (const L of labels.sort((a, b) => a.prio - b.prio)) {
      const w = L.text.length * 6.2;
      const candidates = [];
      for (const dy of [0, 11, -11]) {
        candidates.push([L.x + L.r + 4, L.y + 3.5 + dy]);
        candidates.push([L.x - L.r - 4 - w, L.y + 3.5 + dy]);
      }
      for (const [x0, base] of candidates) {
        const box = { x0, x1: x0 + w, y0: base - 8, y1: base + 3 };
        const inside = box.x0 >= -176 && box.x1 <= 176 && box.y0 >= -176 && box.y1 <= 176;
        if (!inside || taken.some((t) => overlaps(t, box))) continue;
        taken.push(box);
        texts.push(`<text class="${L.cls}" x="${x0.toFixed(1)}" y="${base.toFixed(1)}">${L.text}</text>`);
        break;
      }
    }
    return `<svg class="chart" viewBox="-180 -180 360 360" role="img" aria-label="Chart of this sector">${marks.join('')}${texts.join('')}</svg>
        <p class="dim chart-key">Rings are orbits. Gold ring: open job. White ring: target. Blue dot: you. Gates sit on the rim, in their direction.</p>`;
  }

  mapHtml() {
    const g = this.game;
    const r = g.run;
    const sys = g.system;
    const places = g.places();
    const missions = g.missionList();
    const target = r.target;
    const isTarget = (p) => {
      if (!target) return false;
      if (p.type === 'body') return target.type === 'body' && target.index === p.index;
      return target.type === 'gate';
    };
    const offers = g.boardOffers().sort((a, b) => g.distanceTo(a.target) - g.distanceTo(b.target));
    const offerRows = offers.length
      ? offers
          .map(
            (o) => `<li><span class="grow">${o.title} <span class="dim">from ${o.origin}</span>
              <br><span class="dim">${o.reward} cr · ${formatKm(g.distanceTo(o.target))} to ${sys.bodies[o.target].name}</span></span>
              <button data-act="target-offer" data-arg="${o.id}">Target</button></li>`,
          )
          .join('')
      : '<li class="dim">No open jobs in this sector.</li>';
    const placeRows = [...places]
      .sort((a, b) => a.distance - b.distance)
      .map((p) => {
        const label = p.name;
        const kind = p.type === 'gate' ? '' : KIND_LABEL[p.kind] || p.kind;
        const action = p.type === 'gate' ? 'target-gate' : 'target-body';
        const arg = p.type === 'gate' ? '' : p.index;
        const mark = isTarget(p) ? ' class="current"' : '';
        const outbound = p.type === 'gate' && p.gate && p.gate.kind === 'out';
        const detail = p.type === 'gate' ? '' : placeDetail(p);
        return `<li${mark}><span class="grow">${label} <span class="dim">${kind}</span>${detail}</span>
          <span class="dim">${formatKm(p.distance)}</span>
          ${p.type === 'gate' && !outbound ? '' : `<button data-act="${action}" data-arg="${arg}">Target</button>`}</li>`;
      })
      .join('');
    const missionRows = missions.length
      ? missions
          .map((m) => {
            const mark = target && target.type === 'mission' && target.id === m.id ? ' class="current"' : '';
            return `<li${mark}><span class="grow">${m.main ? '<span class="tag">MAIN</span> ' : ''}${m.title}
              <span class="dim">${m.sector === sys.index ? '' : `sector ${m.sector}`}</span></span>
              <button data-act="target-mission" data-arg="${m.id}">Target</button></li>`;
          })
          .join('')
      : '<li class="dim">No missions accepted.</li>';
    return `
      <div class="panel-box wide">
        <h2>Sector ${r.sector} · ${sys.name}</h2>
        ${this.chartHtml()}
        <div class="columns">
          <section>
            <h3>Missions</h3>
            <ul class="list">${missionRows}</ul>
            <h3>Open jobs</h3>
            <ul class="list">${offerRows}</ul>
          </section>
          <section>
            <h3>Places in this sector</h3>
            <ul class="list places">${placeRows}</ul>
          </section>
        </div>
        <div class="buttons"><button data-act="resume" class="primary">Close (T)</button></div>
      </div>`;
  }
}
