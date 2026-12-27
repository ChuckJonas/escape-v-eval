// The instruments: flight data at the top left, the objective at the top, the
// ship's condition along the bottom, alerts and short messages.

import { fmtDistance, fmtTime, fmtMoney, fmtSpeed } from '../core/format.js';
import { orbitElements } from '../sim/orbit.js';
import { SHIP_RADIUS } from '../sim/physics.js';
import { impactReport } from '../game/readouts.js';
import { hintFor } from './hints.js';
import { sells } from '../game/upgrades.js';
import { h, setText, show } from './dom.js';

const TEXT_EVERY = 0.1; // seconds between text refreshes
const AIDS = [
  ['orbit', 'orbitAssist'],
  ['land', 'autoland'],
  ['approach', 'approach'],
];

/** What to do before the mission can go on. */
function needText(need, money) {
  if (need.label === 'fuel') return `Refuel first: ${need.at}`;
  const where = need.at ?? 'a shipyard';
  if (money < need.price) return `Earn ${fmtMoney(need.price)} for ${need.label} (${where})`;
  return `First buy ${need.label} at ${where}`;
}

/** The line under the objective when the ship is not fitted for where it goes. */
function warnText(warn, game) {
  if (!warn) return '';
  const here = sells(game.currentStation()?.station, 'rad', 1);
  return `⚠ Pulsar: fit ${warn.label} first (${fmtMoney(warn.price)}, ${here ? 'sold here' : warn.at})`;
}

export class Hud {
  constructor(root) {
    const $ = (id) => root.querySelector(`#${id}`);
    this.root = root;
    this.el = {};
    this.touchControls = $('touch');
    for (const id of [
      'f-speed', 'f-ref', 'f-alt', 'f-alt-body', 'f-near', 'f-near-distance', 'f-sys', 'f-zoom', 'f-orbit', 'f-hazard',
      'o-title', 'o-count', 'o-text', 'o-warn', 'o-meta', 'o-progress', 'o-nav',
      'c-fuel', 'c-fuel-text', 'c-hull', 'c-hull-text', 'c-power', 'c-stab', 'c-warp', 'c-money', 'c-score',
      'alerts', 'toasts', 'hint', 'dialogue', 'condition', 'objective', 'flight', 'corner',
    ]) {
      this.el[id] = $(id);
    }
    this.timer = 0;
    this.slow = 0;
    this.alertKey = '';
    this.reference = null;
    this.distance = '';
    this.maxToasts = 3;
  }

  reset() {
    this.el.toasts.replaceChildren();
    this.el.alerts.replaceChildren();
    this.alertKey = '';
    this.slow = 0;
    this.reference = null;
  }

  /** What the speed is measured from, flashing when that changes. */
  showReference(name) {
    const el = this.el['f-ref'];
    setText(el, `vs ${name}`);
    if (name === this.reference) return;
    el.classList.remove('changed');
    if (this.reference !== null) {
      void el.offsetWidth; // lets the animation start over
      el.classList.add('changed');
    }
    this.reference = name;
  }

  update(dt, game, camera, { touch, warpHeld }) {
    this.warpHeld = warpHeld;
    this.bars(game);
    this.timer -= dt;
    this.slow -= dt;
    if (this.timer > 0) return;
    this.timer = TEXT_EVERY;
    this.flight(game, camera);
    this.objective(game);
    this.condition(game);
    this.alerts(game);
    this.buttons(game);
    const hint = hintFor(game, touch);
    show(this.el.hint, !!hint);
    if (hint) setText(this.el.hint, hint);
    if (this.slow <= 0) this.slow = 0.5;
  }

  bars(game) {
    const { ship, stats } = game;
    const set = (el, f) => (el.style.transform = `scaleX(${Math.max(0, Math.min(1, f)).toFixed(3)})`);
    set(this.el['c-fuel'], ship.fuel / stats.fuelMax);
    set(this.el['c-hull'], ship.hull / stats.hullMax);
    set(this.el['c-power'], ship.power);
  }

  flight(game, camera) {
    const { ship, system } = game;
    const m = ship.motion;
    const eph = game.cache.at(m.t);
    const x = eph.x[m.ref] + m.x;
    const y = eph.y[m.ref] + m.y;
    const flying = ship.mode === 'flying';
    const v = game.relativeVelocity(eph);
    const ref = game.pointingReference(eph);
    setText(this.el['f-speed'], flying ? String(Math.round(Math.hypot(v.x, v.y))) : '0');
    this.showReference(ref.name);

    let near = null;
    let nearDistance = Infinity;
    for (const i of system.solids) {
      const b = system.bodies[i];
      if (b.removed) continue;
      const d = Math.hypot(x - eph.x[i], y - eph.y[i]) - b.radius - SHIP_RADIUS;
      if (d < nearDistance) {
        nearDistance = d;
        near = b;
      }
    }
    // Name and distance apart: a long name is cut short, never the number.
    setText(this.el['f-near'], near ? (near.kind === 'station' ? near.station.name : near.name) : '—');
    setText(this.el['f-near-distance'], near ? fmtDistance(Math.max(0, nearDistance)) : '');

    const body = game.body;
    const solid = body.radius > 1 ? body : near;
    const altitude = solid ? Math.hypot(x - eph.x[solid.index], y - eph.y[solid.index]) - solid.radius - SHIP_RADIUS : NaN;
    setText(this.el['f-alt'], Number.isFinite(altitude) ? fmtDistance(Math.max(0, altitude)) : '—');
    // Next to a station the speed is its, but the height is the planet's: say so.
    const named = solid && solid.index !== ref.index ? (solid.kind === 'station' ? solid.station.name : solid.name) : '';
    setText(this.el['f-alt-body'], named);
    setText(this.el['f-sys'], fmtSpeed(Math.hypot(eph.vx[m.ref] + m.vx, eph.vy[m.ref] + m.vy)));
    const manual = document.body.classList.contains('compact') ? 'MAN' : 'MANUAL';
    setText(this.el['f-zoom'], `${camera.userZoom === null ? 'AUTO' : manual} ${fmtDistance(camera.w / camera.zoom)}`);
    this.el['f-zoom'].classList.toggle('manual', camera.userZoom !== null);

    // What kind of path this is around the nearest world.
    let orbit = '';
    if (flying && body.mu && body.kind !== 'star') {
      const o = orbitElements(body.mu, m.x, m.y, m.vx, m.vy);
      const low = o.periapsis - body.radius - SHIP_RADIUS;
      const escaping = o.energy >= 0 || o.apoapsis > body.soi;
      const approaching = m.x * m.vx + m.y * m.vy < 0;
      if (low <= 0 && (approaching || !escaping)) orbit = 'SUBORBITAL';
      else if (!escaping) orbit = `ORBIT ${fmtDistance(low)} – ${fmtDistance(o.apoapsis - body.radius - SHIP_RADIUS)} · ${fmtTime(o.period)}`;
      else orbit = approaching ? `FLYBY ${body.name} at ${fmtDistance(low)}` : `LEAVING ${body.name}`;
    }
    show(this.el['f-orbit'], !!orbit);
    setText(this.el['f-orbit'], orbit);

    // Damage the coasting path would do.
    const d = game.trajectory.damage;
    const harm = flying
      ? [
          ['heat', d.heat + d.aero],
          ['radiation', d.radiation],
          ['debris', d.debris],
        ].filter(([, amount]) => amount > 2)
      : [];
    show(this.el['f-hazard'], harm.length > 0);
    // The figure and its unit stay together when the narrow panel wraps.
    setText(this.el['f-hazard'], harm.map(([name, amount]) => `path: ${name}\u00a0−${Math.round(amount)}\u00a0hull`).join(', '));
  }

  objective(game) {
    const el = this.el;
    const target = game.resolveTarget();
    const list = game.missions.active;
    const mission = game.target?.type === 'mission' ? game.missions.get(game.target.id) : null;
    if (mission) {
      const stage = mission.stages[mission.stage];
      setText(el['o-title'], mission.title);
      setText(el['o-count'], list.length > 1 ? `${list.indexOf(mission) + 1}/${list.length}` : '');
      let text = stage.text;
      if (mission.data.off > 0 && stage.near && game.ship.mode === 'landed') text = `${Math.round(mission.data.off)} m from the beacon. Hop closer`;
      else if (mission.data.wait > 0 && mission.progress > 0 && mission.progress < 1) text = `${stage.text}… ${Math.round(mission.progress * 100)}%`;
      if (target?.need) text = needText(target.need, game.money);
      else if (target?.unreachable) text = 'Out of jump range: find a shipyard with a better drive';
      setText(el['o-text'], text);
      if (this.slow <= 0 || this.missionShown !== mission.id) {
        this.missionShown = mission.id;
        this.distance = game.missions.distanceLabel(mission);
      }
      setText(el['o-meta'], `${this.distance} · ${fmtMoney(mission.reward)}`);
    } else {
      this.missionShown = null;
      setText(el['o-title'], target?.name ?? 'No target');
      setText(el['o-count'], '');
      setText(el['o-text'], target?.need ? needText(target.need, game.money) : 'Your chosen destination. NEXT returns to missions');
      setText(el['o-meta'], '');
    }
    el['o-progress'].style.transform = `scaleX(${mission?.progress ?? 0})`;
    setText(el['o-warn'], warnText(target?.warn, game));
    const cue = game.save.settings.navArrow ? game.navigator.cue : null;
    const amount = cue && cue.amount !== null && cue.amount > 3 && cue.mode !== 'brake' ? ` · ${Math.round(cue.amount)} m/s` : '';
    setText(el['o-nav'], cue ? `▸ ${cue.text}${amount}` : '');
  }

  condition(game) {
    const { ship, stats } = game;
    setText(this.el['c-fuel-text'], String(Math.round(ship.fuel)));
    setText(this.el['c-hull-text'], String(Math.max(0, Math.round(ship.hull))));
    this.el['c-fuel'].parentElement.classList.toggle('low', ship.fuel < stats.fuelMax * 0.15);
    this.el['c-hull'].parentElement.classList.toggle('low', ship.hull < stats.hullMax * 0.3);
    setText(this.el['c-stab'], ship.stabilizer ? 'ON' : 'OFF');
    this.el['c-stab'].classList.toggle('off', !ship.stabilizer);
    const why = { impact: 'impact near', surface: 'near ground', autopilot: 'autopilot' }[game.warpReason];
    const limited = why && game.warpLimit < 5.5 && this.warpHeld;
    setText(this.el['c-warp'], `×${game.warp < 1.05 ? '1' : game.warp.toFixed(1)}${limited ? ` ${why}` : ''}`);
    this.el['c-warp'].classList.toggle('active', game.warp > 1.05);
    setText(this.el['c-money'], fmtMoney(game.money));
    this.el['c-money'].classList.toggle('debt', game.money < 0);
    setText(this.el['c-score'], Math.round(game.score).toLocaleString('en-US'));
  }

  alerts(game) {
    const { ship, stats, hazard } = game;
    const list = [];
    const impact = impactReport(game);
    if (impact?.imminent) list.push(['red', `${impact.grade === 'fatal' ? 'FATAL' : 'RISKY'} IMPACT IN ${Math.max(0, impact.time).toFixed(0)} s`]);
    const flare = game.encounters.flare;
    if (flare?.eta !== undefined) list.push(['amber', `SOLAR FLARE IN ${Math.ceil(flare.eta)} s`]);
    if (hazard.tidal > 0.3) list.push(['red', 'TIDAL STRESS']);
    if (hazard.radiation > 0.3) list.push(['violet', 'RADIATION']);
    if (hazard.heat > 0.3) list.push(['amber', 'HEAT']);
    if (hazard.aero > 0.3) list.push(['amber', 'AIR FRICTION']);
    if (ship.hull > 0 && ship.hull < stats.hullMax * 0.3) list.push(['red', 'HULL CRITICAL']);
    if (ship.fuel < 1) list.push(['red', 'OUT OF FUEL']);
    else if (ship.fuel < stats.fuelMax * 0.15) list.push(['amber', 'LOW FUEL']);
    if (game.jumpCharge > 0) list.push(['gold', `JUMP DRIVE ${'▮'.repeat(Math.ceil(game.jumpCharge * 6))}${'▯'.repeat(6 - Math.ceil(game.jumpCharge * 6))}`]);
    else if (game.jumpHint) list.push(['amber', game.jumpHint]);
    const key = JSON.stringify(list);
    if (key === this.alertKey) return;
    this.alertKey = key;
    this.el.alerts.replaceChildren(...list.slice(0, 3).map(([tone, text]) => h('div', { class: `alert ${tone}` }, text)));
  }

  buttons(game) {
    const station = !!game.currentStation();
    for (const el of this.root.querySelectorAll('[data-needs="station"]')) show(el, station);
    for (const [kind, stat] of AIDS) {
      for (const el of this.root.querySelectorAll(`[data-needs="${kind}"]`)) {
        show(el, game.stats[stat]);
        el.classList.toggle('on', game.autopilot?.kind === kind);
      }
    }
  }

  toast(text, tone = '') {
    const list = this.el.toasts;
    const item = h('div', { class: `toast ${tone}` }, text);
    list.append(item);
    while (list.children.length > this.maxToasts) list.firstChild.remove();
    setTimeout(() => item.classList.add('fade'), 3600);
    setTimeout(() => item.remove(), 4300);
  }

  /** How far down and up the panels reach, so the view can keep clear. */
  insets(width, height, compact) {
    const sideways = compact && width > height;
    this.maxToasts = sideways ? 1 : compact ? 2 : 3;
    const rect = (id) => this.el[id].getBoundingClientRect();
    const condition = rect('condition');
    const objective = rect('objective');
    const flight = rect('flight');
    // Upright on a phone the flight panel hangs well below the objective.
    const top = compact && !sideways ? Math.max(objective.bottom, flight.bottom * 0.75) : objective.bottom;
    // Alerts sit just under the objective; upright on a phone, beside the flight panel.
    this.el.alerts.style.top = `${Math.round(objective.bottom + 8)}px`;
    this.el.alerts.style.left = compact && !sideways ? `${Math.round(flight.right)}px` : '0';
    let bottom = height - (condition.top || height) + (compact ? 30 : 50);
    // The radio and the hints take more room while they are up.
    for (const id of ['hint', 'dialogue']) {
      const box = rect(id);
      if (box.height > 0) bottom = Math.max(bottom, height - box.top + 6);
    }
    const side = compact ? 14 : 48;
    const toasts = rect('toasts');
    const corner = rect('corner');
    const alerts = rect('alerts');
    // Everything lying over the view: text drawn under it could not be read.
    const panels = ['objective', 'flight', 'corner', 'condition', 'hint', 'dialogue'].map(rect);
    const notes = [...this.el.toasts.children, ...this.el.alerts.children].map((el) => el.getBoundingClientRect());
    const touch = this.touchControls.getBoundingClientRect();
    const shown = (boxes) => boxes.filter((box) => box.width > 0 && box.height > 0);
    return {
      blocks: shown([...panels, ...notes, touch]),
      // The ones that stay put: what lies under them is out of sight.
      fixed: shown([...['objective', 'flight', 'corner', 'condition'].map(rect), touch]),
      top: Math.round(top + 8),
      bottom: Math.round(Math.min(bottom, height * 0.48)),
      left: side,
      right: side,
      flight: flight.bottom,
      panel: flight,
      toasts: toasts.height > 0 ? toasts : null,
      corner: corner.height > 0 ? corner : null,
      alerts: alerts.height > 0 ? alerts.bottom : 0,
    };
  }
}
