/**
 * The heads-up display: flight information (top left), the objective (top centre), dialogue
 * and imminent warnings (low), and the ship condition and run figures along the bottom edge.
 * The middle of the screen is never covered.
 */

import { SHIP } from '../core/config.js';
import { massOf } from '../sim/ship.js';
import { formatKm, formatMass, OUTCOME_COLOR, OUTCOME_WORD } from './overlay.js';

/** A warning is shown only this close to an impact (seconds). */
const WARN_WITHIN_S = 30;

const FLIGHT_ROWS = [
  ['ref', 'REF'],
  ['speed', 'SPEED'],
  ['alt', 'ALT'],
  ['nearest', 'NEAREST'],
  ['orbit', 'ORBIT'],
  ['closing', 'TARGET'],
  ['mass', 'SHIP'],
  ['pull', 'PULL'],
];

export class HUD {
  /** @param {Record<string, HTMLElement>} els  ids: flight, objective, messages, status */
  constructor(els) {
    this.els = els;
    this.flight = els.flight;
    this.objective = els.objective;
    this.messages = els.messages;
    this.status = els.status;
    this.flightCells = {};
    this.buildFlight();
    this.buildStatus();
    this.buildMessages();
    this.cache = new Map();
  }

  buildFlight() {
    this.flight.innerHTML = FLIGHT_ROWS.map(
      ([key, label]) =>
        `<div class="row"><span class="k">${label}</span><span class="v" data-f="${key}"></span></div>`,
    ).join('');
    for (const [key] of FLIGHT_ROWS) {
      this.flightCells[key] = this.flight.querySelector(`[data-f="${key}"]`);
    }
  }

  buildStatus() {
    this.status.innerHTML = `
      <div class="meter-cell" data-cell="fuel"><span class="k">FUEL</span><span class="meter"><i data-bar="fuel"></i></span><span class="v" data-val="fuel"></span></div>
      <div class="meter-cell" data-cell="hull"><span class="k">HULL</span><span class="meter"><i data-bar="hull"></i></span><span class="v" data-val="hull"></span></div>
      <div class="meter-cell" data-cell="shield" hidden><span class="k">SHIELD</span><span class="meter"><i data-bar="shield"></i></span><span class="v" data-val="shield"></span></div>
      <div class="meter-cell"><span class="k">ENGINE</span><span class="meter"><i data-bar="power"></i></span></div>
      <div class="chip" data-val="stab"></div>
      <div class="chip" data-val="warp"></div>
      <div class="chip" data-val="zoom"></div>
      <div class="money"><span class="k">CR</span> <span class="v" data-val="money"></span></div>
      <div class="money"><span class="k">SCORE</span> <span class="v" data-val="score"></span></div>
      <div class="money"><span class="k">BEST</span> <span class="v" data-val="best"></span></div>`;
    this.statusCells = {};
    for (const el of this.status.querySelectorAll('[data-bar],[data-val]')) {
      const key = el.dataset.bar ? `bar:${el.dataset.bar}` : `val:${el.dataset.val}`;
      this.statusCells[key] = el;
    }
    this.shieldCell = this.status.querySelector('[data-cell="shield"]');
  }

  buildMessages() {
    this.messages.innerHTML = `
      <div class="warn" data-msg="warn" hidden></div>
      <div class="line"><span class="who" data-msg="who"></span><span class="text" data-msg="text"></span></div>
      <div class="hint" data-msg="hint"></div>`;
    this.msgCells = {
      warn: this.messages.querySelector('[data-msg="warn"]'),
      who: this.messages.querySelector('[data-msg="who"]'),
      text: this.messages.querySelector('[data-msg="text"]'),
      hint: this.messages.querySelector('[data-msg="hint"]'),
    };
  }

  /** Set text only when it changes, so the browser does not repaint needlessly. */
  set(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  setWidth(el, fraction, warnBelow = 0) {
    const f = Math.max(0, Math.min(1, fraction));
    const w = `${(f * 100).toFixed(1)}%`;
    if (this.cache.get(el) !== w) {
      this.cache.set(el, w);
      el.style.width = w;
    }
    el.classList.toggle('low', f < warnBelow);
  }

  /**
   * @param {import('../game/game.js').Game} game
   * @param {import('./input.js').Input} input
   * @param {import('./camera.js').Camera} cam
   */
  update(game, input, cam) {
    if (!game.run || !game.ship) return;
    this.updateFlight(game);
    this.updateObjective(game);
    this.updateMessages(game);
    this.updateStatus(game, input, cam);
  }

  /** The body whose surface is closest to the ship, and how far off it is. */
  updateNearest(game, cells) {
    const ship = game.ship;
    const sys = game.system;
    const state = game.flight.now;
    let best = -1;
    let gap = Infinity;
    for (let i = 0; i < sys.count; i++) {
      const d = Math.hypot(state[4 * i] - ship.x, state[4 * i + 1] - ship.y) - sys.radius[i];
      if (d < gap) {
        gap = d;
        best = i;
      }
    }
    if (best < 0) return this.set(cells.nearest, '—');
    const where = ship.landed && ship.landed.body === best ? 'landed' : `${formatKm(Math.max(0, gap))} off`;
    this.set(cells.nearest, `${sys.bodies[best].name} · ${where}`);
  }

  updateFlight(game) {
    const ship = game.ship;
    const sys = game.system;
    const state = game.flight.now;
    const guide = game.guide;
    const cells = this.flightCells;
    const refIdx = ship.ref;
    const refName = refIdx >= 0 ? sys.bodies[refIdx].name : `${sys.star.name} (open space)`;
    this.set(cells.ref, refIdx >= 0 ? `${refName} · ${formatMass(sys.mu[refIdx])}` : refName);
    this.updateNearest(game, cells);

    const o = refIdx >= 0 ? 4 * refIdx : -1;
    const rvx = ship.vx - (o >= 0 ? state[o + 2] : 0);
    const rvy = ship.vy - (o >= 0 ? state[o + 3] : 0);
    this.set(cells.speed, `${Math.hypot(rvx, rvy).toFixed(1)} km/s`);

    if (ship.landed) {
      const g = sys.mu[refIdx] / (sys.radius[refIdx] * sys.radius[refIdx]);
      this.set(cells.alt, '0 km (landed)');
      this.set(cells.orbit, 'on the ground');
      this.set(cells.pull, `${g.toFixed(2)} km/s²`);
    } else {
      const r = o >= 0 ? Math.hypot(ship.x - state[o], ship.y - state[o + 1]) : Math.hypot(ship.x, ship.y);
      const alt = o >= 0 ? r - sys.radius[refIdx] : r;
      this.set(cells.alt, o >= 0 ? formatKm(alt) : `${formatKm(alt)} from the star`);
      const orbit = guide.orbit;
      if (orbit) {
        const pe = `${Math.round(orbit.pe).toLocaleString('en-US')}`;
        const ap = orbit.ap === null ? '' : `ap ${Math.round(orbit.ap).toLocaleString('en-US')} km · `;
        const per = orbit.period === null ? 'escape' : `${Math.round(orbit.period)} s`;
        this.set(cells.orbit, orbit.bound ? `pe ${pe} km · ${ap}${per}` : `escape · pe ${pe} km`);
      } else {
        this.set(cells.orbit, '—');
      }
      const mu = o >= 0 ? sys.mu[refIdx] : sys.mu[0];
      const dist = Math.max(r, 1);
      this.set(cells.pull, `${(mu / (dist * dist)).toFixed(2)} km/s²`);
    }

    const t = guide.target;
    if (t) {
      const verb = t.closing >= 0 ? 'closing' : 'opening';
      this.set(cells.closing, `${verb} ${Math.abs(t.closing).toFixed(1)} km/s · ${t.label}`);
    } else {
      this.set(cells.closing, '—');
    }

    const stats = game.stats();
    const mass = massOf(ship, stats);
    this.set(cells.mass, `${mass.toFixed(2)} · fuel ${ship.fuel.toFixed(1)} of ${stats.tank}`);
  }

  updateObjective(game) {
    const t = game.guide.target;
    const el = this.objective;
    const m = t && t.mission;
    const title = m ? m.title : t ? `Go to ${t.label}` : 'No target: press Tab to pick one';
    const more = game.run.active.length > 1 ? `  (+${game.run.active.length - 1} more)` : '';
    const rate = t ? `${t.closing >= 0 ? 'closing' : 'opening'} ${Math.abs(t.closing).toFixed(1)} km/s` : '';
    const line2 = t ? `${t.label} · ${formatKm(t.dist)} · ${rate}` : '';
    const a = game.guide.approach;
    const above = t && t.index >= 0 ? ' above surface' : '';
    const line3 = a && t ? `closest ${formatKm(a.surface)}${above} at +${a.t.toFixed(0)} s` : '';
    el.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'title';
    head.textContent = `${m && m.main ? 'OBJECTIVE' : 'TARGET'}  ${title}${more}`;
    el.appendChild(head);
    if (line2) {
      const d = document.createElement('div');
      d.className = 'sub';
      d.textContent = line2;
      el.appendChild(d);
    }
    if (line3) {
      const d = document.createElement('div');
      d.className = 'sub dim';
      d.textContent = line3;
      el.appendChild(d);
    }
  }

  updateMessages(game) {
    const c = this.msgCells;
    const line = game.story.current;
    const impact = game.guide.impact;
    // Warnings show only when an impact is imminent, and only for rough or fatal outcomes.
    const warn =
      impact && !game.ship.landed && impact.eta < WARN_WITHIN_S && impact.outcome !== 'safe'
        ? `${OUTCOME_WORD[impact.outcome]} IMPACT on ${impact.body.name} in ${impact.eta.toFixed(0)} s at ${impact.speed.toFixed(1)} km/s`
        : '';
    if (warn) {
      c.warn.hidden = false;
      this.set(c.warn, warn);
      c.warn.style.color = OUTCOME_COLOR[impact.outcome];
    } else {
      c.warn.hidden = true;
    }
    if (line) {
      this.set(c.who, line.who ? `${line.who}:` : '');
      this.set(c.text, line.text);
      this.set(c.hint, 'Q or tap the line to skip dialogue');
    } else {
      this.set(c.who, '');
      this.set(c.text, '');
      this.set(c.hint, '');
    }
  }

  updateStatus(game, input, cam) {
    const ship = game.ship;
    const stats = game.stats();
    const cells = this.statusCells;
    this.setWidth(cells['bar:fuel'], ship.fuel / stats.tank, 0.15);
    this.set(cells['val:fuel'], `${ship.fuel.toFixed(0)}/${stats.tank}`);
    this.setWidth(cells['bar:hull'], ship.hull / stats.hullMax, SHIP.HULL_WARN);
    this.set(cells['val:hull'], `${Math.ceil(ship.hull)}/${stats.hullMax}`);
    const hasShield = stats.shieldPool > 0;
    this.shieldCell.hidden = !hasShield;
    if (hasShield) {
      this.setWidth(cells['bar:shield'], ship.shield / stats.shieldPool);
      this.set(cells['val:shield'], `${Math.ceil(ship.shield)}`);
    }
    this.setWidth(cells['bar:power'], ship.power);
    this.set(cells['val:stab'], input.stabOn ? 'STAB ON' : 'STAB OFF');
    const warping = game.warp > 1.05 || input.has('warp');
    this.set(cells['val:warp'], warping ? `WARP ×${Math.max(1, game.warp).toFixed(1)}` : 'W: warp');
    const zoomText = cam.mode === 'system' ? 'SYSTEM' : `ZOOM ×${cam.zoom.toFixed(2)}`;
    this.set(cells['val:zoom'], zoomText);
    this.set(cells['val:money'], `${game.run.money.toLocaleString('en-US')}`);
    this.set(cells['val:score'], `${game.run.earned.toLocaleString('en-US')}`);
    this.set(cells['val:best'], `${Math.max(game.best, game.run.earned).toLocaleString('en-US')}`);
  }
}
