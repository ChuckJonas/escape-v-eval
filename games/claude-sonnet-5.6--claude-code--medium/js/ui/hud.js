// Flight information, objective, condition bar, warnings, messages and hints.
import { fmtDist, fmtMoney, fmtTime, hypot } from '../util.js';
import { settings } from '../game/game.js';
import { JUMP_CHARGE } from '../config.js';
import { verdict, impactSpeed } from '../view/guidance.js';
import { massPips } from '../view/world.js';
import { missionHoldFraction } from '../game/missions.js';

const $ = (id) => document.getElementById(id);
const smallScreen = () => window.innerWidth < 700 || window.innerHeight < 500;
const cache = new Map();
function set(id, text) {
  if (cache.get(id) === text) return false;
  cache.set(id, text);
  $(id).textContent = text;
  return true;
}
function show(id, on) { if ($(id).hidden === on) $(id).hidden = !on; }
function flash(id) { const el = $(id); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }

function meter(id, value, max, text, low) {
  const el = $(id);
  el.querySelector('i').style.width = `${Math.max(0, Math.min(1, value / max)) * 100}%`;
  el.querySelector('b').textContent = text;
  el.classList.toggle('low', low);
}

export class Hud {
  constructor() { this.reset(); }

  reset() {
    cache.clear();
    this.dialogue = null;
    this.age = 0;
    this.warned = 0;
    $('toasts').replaceChildren();
    $('dialogue').hidden = true;
  }

  skip() { this.dialogue = null; $('dialogue').hidden = true; }

  update(game, cam, cue, dt, touch) {
    this.flight(game);
    this.objective(game, cue);
    this.status(game, cam);
    this.warning(game, dt);
    this.messages(game, dt);
    this.hint(game, cue, touch);
    show('station-prompt', !!game.station && !game.over);
    $('t-station').disabled = !game.station;
    show('t-land', game.perf.autoland);
    show('t-orbit', game.perf.orbiter);
    $('t-land').classList.toggle('on', game.auto?.mode === 'land');
    $('t-orbit').classList.toggle('on', game.auto?.mode === 'orbit');
  }

  flight(game) {
    const ship = game.ship, sys = game.sys, r = ship.relative(), b = sys.bodies[ship.dom];
    set('speed', String(Math.round(r.speed)));
    if (set('ref', b.isStar ? `${b.name} (system)` : b.name)) flash('ref');
    set('alt', ship.landed ? 'landed' : fmtDist(Math.max(0, r.alt)));
    const near = sys.nearest(ship.t, ship.x, ship.y), n = sys.bodies[near.index];
    set('near', `${n.name} ${massPips(n)}`);
  }

  objective(game, cue) {
    const t = game.resolveTarget();
    if (!t) return;
    const p = t.at(game.ship.t), d = fmtDist(Math.max(0, hypot(p.x - game.ship.x, p.y - game.ship.y) - t.radius));
    const m = t.mission;
    if (m) {
      set('obj-title', `${m.main ? '★ ' : '◇ '}${m.title}`);
      let brief = m.kind === 'rescue' && m.stage === 1 ? `Pod aboard. Land on ${game.system(...m.sysId.split(',').map(Number)).bodies[m.drop].name}.` : m.brief;
      if (m.hold > 0) brief = `Hold it… ${Math.round(Math.min(1, missionHoldFraction(m)) * 100)}%`;
      set('obj-brief', brief);
    } else {
      set('obj-title', `◎ ${t.name}`);
      set('obj-brief', t.goal === 'land' ? 'Fly there and land.' : t.goal === 'orbit' ? 'Fly there and settle into orbit.' : t.goal === 'jump' ? 'Cross the jump line.' : 'Fly there and match speed.');
    }
    const parts = [d];
    if (m) parts.push(fmtMoney(m.reward));
    if (cue) parts.push(cue.eta ? `arrive ${fmtTime(cue.eta)}` : cue.phase.toLowerCase());
    set('obj-meta', parts.join(' · '));
  }

  status(game, cam) {
    const { ship, perf } = game;
    meter('m-hull', game.hull, perf.hull, `${Math.ceil(game.hull)}`, game.hull < perf.hull * 0.3);
    meter('m-fuel', game.fuel, perf.tank, `${Math.round(game.fuel)}`, game.fuel < perf.tank * 0.2);
    meter('m-engine', ship.power, 1, `${Math.round(ship.power * 100)}%`, false);
    set('stab', game.stab ? 'STAB ON' : 'STAB OFF');
    $('stab').className = `chip ${game.stab ? 'on' : 'off'}`;
    $('t-stab').classList.toggle('on', game.stab);
    set('warp', `WARP ${game.warp}×`);
    $('warp').className = `chip ${game.warp > 1 ? 'off' : ''}`;
    const level = cam.scale >= 1 ? cam.scale.toFixed(1) : cam.scale.toFixed(2);
    set('zoom', `ZOOM ${level} ${cam.system > 0.5 ? 'SYSTEM' : cam.manual !== null ? 'MANUAL' : 'AUTO'}`);
    set('money', `${fmtMoney(game.money)}${game.debt ? ` (owe ${fmtMoney(game.debt)})` : ''}`);
    set('score', `SCORE ${Math.round(game.score).toLocaleString('en-US')}`);
  }

  warning(game, dt) {
    const ship = game.ship;
    let text = null, amber = false;
    const impact = !ship.landed && ship.path?.impact;
    if (impact && impact.t - ship.t < 6) {
      const speed = impact.kind === 'body' ? impactSpeed(impact) : impact.speed;
      const solid = impact.kind !== 'body' || game.sys.bodies[impact.index].landable;
      const v = impact.kind === 'rock' ? verdict(speed, 14) : verdict(speed, game.perf.safeSpeed, solid);
      if (v.level > 0) { text = `⚠ IMPACT ${fmtTime(impact.t - ship.t)} · ${Math.round(speed)} m/s · ${v.word}`; amber = v.level === 1; }
    }
    if (!text && game.hazard) text = `⚠ ${game.hazard.type} · hull -${game.hazard.dps.toFixed(1)}/s`;
    if (game.jumpCharge) { text = `JUMP IN ${Math.max(0, JUMP_CHARGE - game.jumpCharge).toFixed(1)}s`; amber = true; }
    else if (!text && game.jumpBlocked) { text = game.jumpBlocked; amber = true; }
    else if (!text && game.scooping) { text = 'SCOOPING FUEL'; amber = true; }
    this.warned -= dt;
    if (text && !amber && this.warned <= 0) { game.sfx('warn'); this.warned = 0.9; }
    show('warning', !!text && !game.over);
    if (text) set('warning', text);
    $('warning').classList.toggle('amber', amber);
  }

  messages(game, dt) {
    for (const t of game.toasts) {
      if (t.el) continue;
      t.el = document.createElement('div');
      t.el.className = `toast ${t.tone}`;
      t.el.textContent = t.text;
      $('toasts').append(t.el);
    }
    for (const t of game.toasts) t.age += dt;
    game.toasts = game.toasts.filter((t) => t.age < 4.5).slice(smallScreen() ? -2 : -4);
    const live = new Set(game.toasts.map((t) => t.el));
    for (const el of [...$('toasts').children]) if (!live.has(el)) el.remove();

    if (!settings.story) { game.messages.length = 0; this.skip(); return; }
    this.age += dt;
    if (this.dialogue && this.age > 4 + this.dialogue.text.length * 0.05) this.skip();
    if (!this.dialogue && game.messages.length) {
      this.dialogue = game.messages.shift();
      this.age = 0;
      $('who').textContent = this.dialogue.who;
      $('line').textContent = this.dialogue.text;
      $('dialogue').hidden = false;
      game.sfx('radio');
    }
  }

  /** One short line of help, mostly during the first flights. */
  hint(game, cue, touch) {
    const ship = game.ship, rookie = game.mainCount < 3;
    const k = (key, button) => (touch ? button : key);
    const engine = k('SPACE', 'ENGINE');
    let text = null;
    if (game.over) text = null;
    else if (game.canCallTug) text = `Nearly dry. Open the ${k('map (T)', 'MAP')} to call a tug.`;
    else if (game.fuel < game.perf.tank * 0.2 && !ship.landed) text = 'Fuel low. Land at a station (⌂ on the map).';
    else if (rookie && cue) {
      if (cue.phase === 'LIFT OFF') text = `Hold ${engine} to lift off.`;
      else if (cue.phase === 'CLIMB') text = `Keep climbing. Turn with ${k('← →', '⟲ ⟳')}.`;
      else if ((cue.phase === 'BURN' || cue.phase === 'HEAD') && cue.angle !== undefined) text = `Turn (${k('← →', '⟲ ⟳')}) until the marker turns green, then hold ${engine}.`;
      else if (cue.phase === 'LAND' || (cue.phase === 'APPROACH' && ship.relative().alt < 250)) {
        text = ship.relative().alt > 40
          ? `Coming in: hold ${k('↓', 'RETRO')} to face backwards, tap ${engine} to slow.`
          : `Stand upright (${k('← →', '⟲ ⟳')}), tap ${engine}. Touch down under ${game.perf.safeSpeed} m/s.`;
      }
      else if (cue.phase === 'APPROACH') text = `Point at the marker and burn until it says coast.`;
      else if (cue.coast && !ship.landed) text = `Coasting. Hold ${k('W', 'WARP')} to pass the time.`;
    }
    if (this.dialogue && smallScreen()) text = null; // one thing at a time on a phone
    show('hint', !!text);
    if (text) set('hint', text);
  }
}
