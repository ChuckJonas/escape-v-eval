/** The instruments around the flight. Reads the game, writes the page, and holds no state of its own. */
import { clamp, damp } from '../core/math.ts';
import * as format from '../core/format.ts';
import type { Coach } from '../game/coach.ts';
import type { Game, Notice } from '../game/game.ts';
import { currentStep, type Mission } from '../game/missions.ts';
import { VOICES } from '../game/story.ts';
import { MASS_UNIT } from '../sim/tuning.ts';
import type { Body } from '../universe/types.ts';
import type { Rect, ViewMode } from '../view/camera.ts';
import type { ScreenLayout } from '../view/renderer.ts';
import type { TapAction } from '../input/controls.ts';
import type { Timetable } from '../guidance/timetable.ts';
import { DeparturesView } from './departures.ts';
import { Cell, cell, h, writeWithKeys } from './dom.ts';
import { icon, type IconName } from './icons.ts';
import { touchPads } from './touch.ts';

export interface HudState {
  mode: ViewMode;
  /** Width of the visible world in metres. */
  span: number;
  touch: boolean;
}

class Meter {
  readonly el: HTMLElement;
  private fill = cell('fill');
  private notch = cell('notch');
  private value = cell('value', 'span');
  private box: Cell;

  constructor(name: string, className: string) {
    this.el = h('div', { class: `meter ${className}` }, h('span', { class: 'label' }, name), this.value.el, h('div', { class: 'bar' }, this.fill.el, this.notch.el));
    this.box = new Cell(this.el);
  }

  set(share: number, text: string, state: 'ok' | 'low' | 'bad', notch = 0): void {
    this.fill.style('transform', `scaleX(${clamp(share, 0, 1).toFixed(3)})`);
    this.value.set(text);
    this.box.toggle('low', state === 'low');
    this.box.toggle('bad', state === 'bad');
    this.notch.style('left', `${(clamp(notch, 0, 1) * 100).toFixed(1)}%`);
    this.notch.style('opacity', notch > 0.01 ? '1' : '0');
  }
}

export class Hud {
  readonly el: HTMLElement;
  private game: Game;
  private coach: Coach;
  private onTap: (action: TapAction) => void;
  private timetable: Timetable;
  private departures = new DeparturesView();
  private departuresBox = new Cell(this.departures.el);

  private speed = cell('big', 'span');
  private frame = cell('frame', 'span');
  private altitude = cell('num', 'b');
  private vertical = cell('num', 'b');
  private near = cell('near');
  private pull = cell('near dim');
  private gauge = { fill: cell('fill'), orbit: cell('tick'), escape: cell('tick') };
  private gaugeTop = 100;

  private title = cell('title', 'span');
  private pay = cell('pay', 'span');
  private count = cell('count', 'span');
  private step = cell('step');
  private where = cell('where');
  private progress = cell('progress');
  private stake = cell('stake');

  private hull = new Meter('Hull', 'hull');
  private fuel = new Meter('Fuel', 'fuel');
  private power = new Meter('Power', 'power');
  private stabilizer = cell('chip');
  private warp = cell('chip');
  private zoom = cell('chip');
  private money = cell('chip money');
  private score = cell('chip score');

  private alerts = h('div', { class: 'alerts', role: 'alert' });
  private alertKey = '';
  private notices = h('div', { class: 'notices' });
  private noticeKey = '';
  private coachLine = cell('coach');
  private coachKey = '';
  private message: { box: Cell; sign: Cell; name: Cell; text: Cell; more: Cell };
  private actions = h('div', { class: 'actions' });
  private actionKey = '';
  private tools: { auto: Cell; next: Cell };

  private parts: Record<'flight' | 'objective' | 'tools' | 'strip' | 'pads' | 'low', HTMLElement>;
  private layout: ScreenLayout = { free: { x: 0, y: 0, w: 100, h: 100 }, insets: [{ x: 0, y: 0, w: 90, h: 90 }], panels: [] };
  private measureIn = 0;

  constructor(game: Game, coach: Coach, timetable: Timetable, onTap: (action: TapAction) => void) {
    this.game = game;
    this.coach = coach;
    this.timetable = timetable;
    this.onTap = onTap;

    const flight = h('section', { class: 'flight', 'aria-label': 'Flight' },
      h('div', { class: 'row' }, this.speed.el, this.frame.el),
      h('div', { class: 'gauge' }, this.gauge.fill.el, this.gauge.orbit.el, this.gauge.escape.el),
      h('div', { class: 'pair' }, h('span', { class: 'label' }, 'Altitude'), this.altitude.el),
      h('div', { class: 'pair' }, h('span', { class: 'label' }, 'Vertical'), this.vertical.el),
      this.near.el, this.pull.el);
    this.gauge.orbit.el.append(h('span', {}, 'orbit'));
    this.gauge.escape.el.append(h('span', {}, 'escape'));

    const objective = h('section', { class: 'objective', 'aria-label': 'Objective' },
      h('div', { class: 'head' }, this.title.el, this.pay.el, this.count.el),
      this.step.el, this.where.el, this.stake.el, this.progress.el);

    const next = this.button('next', 'Next target', 'Tab', 'next');
    const auto = this.button('auto', 'Autopilot', 'A', 'autopilot');
    const tools = h('nav', { class: 'tools' }, auto, next, this.button('map', 'Map', 'T', 'map'), this.button('pause', 'Pause', 'Esc', 'pause'));
    this.tools = { auto: new Cell(auto), next: new Cell(next) };

    const strip = h('section', { class: 'strip', 'aria-label': 'Ship' },
      h('div', { class: 'meters' }, this.hull.el, this.fuel.el, this.power.el),
      h('div', { class: 'chips' }, this.stabilizer.el, this.warp.el, this.zoom.el, this.money.el, this.score.el));
    this.zoom.el.addEventListener('click', () => onTap('autoview'));

    this.message = { box: cell('message'), sign: cell('sign'), name: cell('name', 'span'), text: cell('text'), more: cell('more', 'span') };
    const { box, sign, name, text, more } = this.message;
    box.el.append(sign.el, h('div', { class: 'body' }, h('div', { class: 'from' }, name.el, more.el), text.el));
    box.el.addEventListener('click', () => onTap('skip'));

    const low = h('div', { class: 'low' }, this.actions, box.el, this.coachLine.el);
    const pads = touchPads(onTap);
    this.parts = { flight, objective, tools, strip, pads, low };
    this.el = h('div', { class: 'hud' }, flight, objective, tools, this.alerts, this.notices, this.departures.el, low, strip, pads);
  }

  private button(name: IconName, label: string, key: string, action: TapAction): HTMLElement {
    const el = h('button', { type: 'button', class: 'tool', 'aria-label': label, title: `${label} (${key})`, onclick: () => this.onTap(action) }, h('kbd', {}, key));
    el.prepend(icon(name));
    el.append(h('span', { class: 'caption' }, label));
    return el;
  }

  // --- Layout ------------------------------------------------------------------------

  /** The parts of the screen that the instruments take, for the camera and the labels. */
  measure(dt: number): ScreenLayout {
    this.measureIn -= dt;
    if (this.measureIn > 0) return this.layout;
    this.measureIn = 0.25;
    const w = innerWidth;
    const screenH = innerHeight;
    const box = (el: Element): Rect => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    const { flight, objective, tools, strip, low, pads } = this.parts;
    const panels = [box(flight), box(objective), box(tools), box(low), box(this.departures.el), ...[...this.notices.children, ...this.alerts.children].map(box)];
    const narrow = w < 700;
    /** A phone on its side. */
    const short = !narrow && screenH <= 500;
    if (short) panels.push(...[...pads.children].map(box));
    const f = panels[0]!;
    const o = panels[1]!;
    const s = box(strip);
    const top = narrow ? Math.max(f.y + f.h, o.y + o.h) + 6 : o.y + o.h + (short ? 6 : 14);
    const side = narrow ? 10 : 26;
    // Room for the coach is always reserved, so the view does not move when a line appears.
    // A message takes a bit more, and the view makes room for it.
    const talk = this.message.box.el.offsetHeight;
    const bottom = s.y - (narrow ? 52 : short ? 32 : 64) - (talk ? talk + 6 : 0);
    const size = clamp(Math.min(w, screenH) * (narrow ? 0.25 : 0.15), 84, 170);
    // The corners that the close view can use.
    const corner = (right: number, low: number): Rect => ({
      x: right ? w - side - size - 4 : side + 4,
      y: low ? bottom - size + (narrow || short ? 0 : 40) : top + (narrow ? 58 : 10),
      w: size, h: size,
    });
    this.layout = {
      free: { x: side, y: top, w: w - side * 2, h: Math.max(80, bottom - top) },
      insets: narrow || short ? [corner(1, 0), corner(1, 1), corner(0, 1), corner(0, 0)] : [corner(1, 1), corner(0, 1), corner(1, 0), corner(0, 0)],
      panels: panels.filter((p) => p.w > 0),
    };
    return this.layout;
  }

  /** Forces a new measurement, after a resize. */
  invalidate(): void {
    this.measureIn = 0;
  }

  // --- Update --------------------------------------------------------------------------

  update(dt: number, state: HudState): void {
    this.updateFlight(dt);
    this.updateObjective();
    this.updateShip(state);
    this.updateDepartures();
    this.updateAlerts();
    this.updateNotices();
    this.updateMessage(state);
    this.updateActions(state);
  }

  private updateFlight(dt: number): void {
    const { nav, flight, ship } = this.game;
    const { travel, orbit } = nav;
    const landed = !!ship.landed;
    this.speed.set(String(landed ? 0 : Math.round(Math.hypot(travel.vx, travel.vy))));
    const space = nav.frame.id === 'space';
    this.frame.set(landed ? 'm/s, landed' : `m/s rel. ${space ? 'star' : nav.frame.name}`);
    this.frame.toggle('local', !space);
    this.altitude.set(format.distance(nav.altitude));
    const vertical = Math.round(nav.verticalSpeed);
    this.vertical.set(landed ? '0 m/s' : `${vertical > 0 ? '▲' : vertical < 0 ? '▼' : ''} ${Math.abs(vertical)} m/s`);

    const body = this.nearest();
    this.near.set(body.name);
    const pull = Math.max(0, body.mu / Math.max(body.radius, nav.altitude + body.radius) ** 2);
    this.pull.set(`mass ${format.mass(body.mu / MASS_UNIT)} · pull ${pull.toFixed(1)}`);

    // Speed against what this place asks for: enough to orbit, enough to leave.
    if (!orbit) return;
    const speed = landed ? 0 : orbit.speed;
    this.gaugeTop = damp(this.gaugeTop, orbit.escapeSpeed * 1.28, 3, dt);
    const at = (v: number): number => clamp(v / this.gaugeTop, 0, 1);
    this.gauge.fill.style('transform', `scaleX(${at(speed).toFixed(3)})`);
    this.gauge.orbit.style('left', `${(at(orbit.circularSpeed) * 100).toFixed(1)}%`);
    this.gauge.escape.style('left', `${(at(orbit.escapeSpeed) * 100).toFixed(1)}%`);
    this.gauge.orbit.toggle('on', speed >= orbit.circularSpeed);
    this.gauge.escape.toggle('on', speed >= orbit.escapeSpeed);
    this.gauge.fill.toggle('local', flight.leader.kind !== 'star');
  }

  private nearest(): Body {
    return this.game.flight.contact.body ?? this.game.flight.leader;
  }

  private updateObjective(): void {
    const { game } = this;
    const { nav, run, target, destination } = game;
    const mission = game.activeMission;
    this.title.set(mission ? mission.title : 'Free flight');
    this.pay.set(mission ? format.money(mission.pay + mission.flair) : '');
    const many = run.missions.length > 1;
    this.count.set(many && mission ? `${run.missions.indexOf(mission) + 1} of ${run.missions.length}` : '');
    this.tools.next.toggle('gone', !many && !!mission);
    this.step.set(mission ? currentStep(mission).label : `Fly to ${destination?.name ?? 'the next place'}`);

    const parts: string[] = [];
    if (target) {
      if (destination && target.id !== destination.id) parts.push(`via ${target.name}`);
      const standing = game.ship.landed?.body && game.ship.landed.body === target.body;
      if (!standing) {
        parts.push(format.distance(nav.targetDistance));
        const arrival = this.arrival();
        if (arrival !== null) parts.push(`${format.duration(arrival)} to go`);
      }
    }
    this.where.set(parts.join(' · '));
    this.stake.set(mission ? this.stakeOf(mission) : '');
    this.stake.toggle('gone', !this.stake.el.textContent);
    const share = mission?.progress ?? 0;
    this.progress.style('--share', share.toFixed(3));
    this.progress.toggle('gone', share <= 0);
  }

  private arrival(): number | null {
    const { nav, flight } = this.game;
    if (flight.ship.landed) return null;
    const e = nav.encounter;
    if (e && (e.hit || e.distance < 500)) return e.t - flight.t;
    return nav.course && nav.phase !== 'climb' ? nav.course.t - flight.t : null;
  }

  /** What the player can still win or lose on this job. */
  private stakeOf(mission: Mission): string {
    if (mission.express?.startedAt != null) {
      const { limit, bonus, startedAt } = mission.express;
      const used = this.game.flight.t - startedAt;
      const share = clamp(1 - (used - limit * 0.5) / (limit * 0.5), 0, 1);
      return share > 0 ? `Express bonus ${format.money(bonus * share)} · ${format.duration(limit - used)} left` : 'Express bonus is gone';
    }
    if (mission.fragile) return mission.fragile.broken ? 'It rattles. Half pay.' : `Fragile: touch down under ${mission.fragile.limit} m/s`;
    return '';
  }

  private updateShip(state: HudState): void {
    const { ship, loadout, nav, warp, run, records } = this.game;
    const hull = ship.hull / loadout.hull;
    this.hull.set(hull, String(Math.ceil(ship.hull)), hull < 0.3 ? 'bad' : hull < 0.55 ? 'low' : 'ok');
    const fuel = ship.fuel / loadout.tank;
    const need = nav.fuelNeeded / loadout.tank;
    const short = need > 0 && need > fuel;
    this.fuel.set(fuel, String(Math.ceil(ship.fuel)), fuel < 0.15 ? 'bad' : short || fuel < 0.3 ? 'low' : 'ok', need);
    this.power.set(ship.power, `${Math.round(ship.power * 100)}%`, 'ok');
    this.stabilizer.set(ship.stabilizer ? 'STAB on' : 'STAB off');
    this.stabilizer.toggle('off', !ship.stabilizer);
    this.warp.set(`WARP ×${warp < 1.05 ? '1' : warp.toFixed(warp > 5.95 ? 0 : 1)}`);
    this.warp.toggle('lit', warp > 1.05);
    const mode = { auto: 'AUTO', close: 'AUTO', manual: 'ZOOM', system: 'SYSTEM' }[state.mode];
    this.zoom.set(`${mode} ${format.distance(state.span)}`);
    this.zoom.toggle('lit', state.mode === 'manual');
    this.money.set(format.money(run.money));
    this.money.toggle('debt', run.money < 0);
    this.score.set(`SCORE ${run.score}${records.bestScore > 0 ? ` / ${Math.max(records.bestScore, run.score)}` : ''}`);
    this.tools.auto.toggle('gone', !this.game.canAutopilot);
    this.tools.auto.toggle('lit', this.game.autopilotOn);
  }

  /** On the ground: when would be a good moment to leave? */
  private updateDepartures(): void {
    const { ship, target, flight, run } = this.game;
    // The first hop needs no plan.
    const useful = !!ship.landed && !!target && target.body !== ship.landed.body && run.tally.landings > 0;
    this.departuresBox.toggle('gone', !useful);
    if (useful) this.departures.update(this.timetable, flight.t);
  }

  private updateAlerts(): void {
    const { alerts } = this.game;
    const key = alerts.map((a) => a.id + a.level + a.text).join('|');
    if (key === this.alertKey) return;
    this.alertKey = key;
    // Rows are reused, so a countdown does not restart the entrance.
    while (this.alerts.children.length > alerts.length) this.alerts.lastElementChild!.remove();
    alerts.forEach((alert, k) => {
      const row = this.alerts.children[k] ?? this.alerts.appendChild(h('div'));
      row.className = `alert ${alert.level}`;
      row.textContent = alert.text;
    });
  }

  private updateNotices(): void {
    const { notices } = this.game;
    const key = notices.map((n) => n.id).join();
    if (key === this.noticeKey) return;
    this.noticeKey = key;
    const keep = new Set(notices.map((n) => String(n.id)));
    for (const el of [...this.notices.children] as HTMLElement[]) if (!keep.has(el.dataset['id']!)) el.remove();
    for (const notice of notices) {
      if (!this.notices.querySelector(`[data-id="${notice.id}"]`)) this.notices.append(this.noticeCard(notice));
    }
  }

  private noticeCard(notice: Notice): HTMLElement {
    return h('div', { class: `notice ${notice.tone}`, 'data-id': notice.id },
      h('div', { class: 'title' }, notice.title),
      ...notice.lines.map((l) => h('div', { class: 'line' }, h('span', {}, l.label), l.value ? h('b', {}, l.value) : null)),
      notice.total ? h('div', { class: 'total' }, notice.total) : null);
  }

  private updateMessage(state: HudState): void {
    const { messages } = this.game;
    const { box, sign, name, text, more } = this.message;
    const line = messages.current;
    box.toggle('gone', !line);
    if (line) {
      const voice = VOICES[line.voice];
      box.toggle('paper', line.voice === 'letter');
      sign.set(voice.sign);
      name.set(line.as ?? voice.name);
      text.set(messages.visible);
      more.set(state.touch ? 'tap to skip' : 'X skips');
    }
    const { hint } = this.coach;
    const key = hint ? hint.text + state.touch : '';
    if (key !== this.coachKey) {
      this.coachKey = key;
      if (hint) writeWithKeys(this.coachLine.el, hint.text, state.touch);
      this.coachLine.toggle('gone', !hint);
    }
  }

  /** Things the player can do right here. */
  private updateActions(state: HudState): void {
    const { game } = this;
    const list: { label: string; key: string; action: TapAction; icon: IconName }[] = [];
    if (game.station) list.push({ label: game.station.name, key: 'Enter', action: 'station', icon: 'station' });
    if (game.droneAvailable) list.push({ label: `Call tanker ${format.money(game.dronePrice)}`, key: 'F', action: 'drone', icon: 'drone' });
    const key = list.map((a) => a.label).join('|') + state.touch;
    if (key === this.actionKey) return;
    this.actionKey = key;
    this.actions.replaceChildren(...list.map((a) => {
      const el = h('button', { type: 'button', class: 'action', onclick: () => this.onTap(a.action) }, h('span', {}, a.label), state.touch ? null : h('kbd', {}, a.key));
      el.prepend(icon(a.icon));
      return el;
    }));
  }

  hide(hidden: boolean): void {
    this.el.classList.toggle('hidden', hidden);
  }
}
