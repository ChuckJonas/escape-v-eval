/**
 * The heads-up display: the DOM panels over the flight view.
 *
 * Top left: flight information.  Top: the objective and the target.  Top
 * right: money and score.  Low on the screen: notices, dialogue and the one
 * warning that matters.  Along the bottom: fuel, hull, engine power,
 * stabilizer, time warp and zoom.  On a phone the touch controls take the
 * bottom edge.
 *
 * The HUD is refreshed every frame but only touches the DOM when a value
 * actually changed.
 */

import { approach } from '../core/math';
import { landingAdvice } from '../game/alerts';
import type { Run } from '../game/run';
import { LAUNCH_NOW, TRANSFER_OPEN } from '../game/windows';
import type { Renderer } from '../render/renderer';
import { fmtDist, fmtMoney, fmtSpeed, fmtTime } from '../render/style';
import type { Rect } from '../render/view';
import { byId, el, setClass, setHidden, setText } from './dom';
import type { TapAction } from './input';

/** State of the view controls, shown in the zoom readout. */
export interface ViewState {
  /** Automatic zoom is active. */
  auto: boolean;
  /** The whole star system is shown. */
  system: boolean;
  stabilizer: boolean;
}

interface ContextButton {
  node: HTMLButtonElement;
  label: HTMLElement;
  action: TapAction;
}

/** Windows this narrow get the phone layout. The same number is used in styles.css for the menus. */
const NARROW_WIDTH = 700;
/** Touch screens this low get the sideways phone layout. */
const SHORT_HEIGHT = 520;
/** Screen space kept free above the status panel for notices and dialogue. */
const MESSAGE_ZONE_WIDE = 104;
const MESSAGE_ZONE_COMPACT = 92;

export class Hud {
  /** Called when a HUD button is pressed. */
  onAction: (action: TapAction) => void = () => {};
  /** Touch controls are shown. */
  touch = false;
  /** Small-screen layout: a phone held upright (narrow) or sideways (short). */
  compact = false;
  private narrow = false;

  private readonly root = byId('hud');
  private readonly fRef = byId('f-ref');
  private readonly fSpeed = byId('f-speed');
  private readonly fAlt = byId('f-alt');
  private readonly fNear = byId('f-near');
  private readonly fOrbit = byId('f-orbit');
  private readonly fEsc = byId('f-esc');
  private readonly rowLand = byId('row-land');
  private readonly fLand = byId('f-land');
  private readonly rowHazard = byId('row-hazard');
  private readonly fHazardKey = byId('f-hazard-k');
  private readonly fHazard = byId('f-hazard');
  private readonly objTag = byId('obj-tag');
  private readonly objTitle = byId('obj-title');
  private readonly objTimer = byId('obj-timer');
  private readonly objText = byId('obj-text');
  private readonly tgtName = byId('tgt-name');
  private readonly tgtInfo = byId('tgt-info');
  private readonly wMoney = byId('w-money');
  private readonly wScore = byId('w-score');
  private readonly messages = byId('messages');
  private readonly notices = byId('notices');
  private readonly dialogue = byId('dialogue');
  private readonly dlgWho = byId('dlg-who');
  private readonly dlgText = byId('dlg-text');
  private readonly dlgSkip = byId('dlg-skip');
  private readonly alert = byId('alert');
  private readonly context = byId('context');
  private readonly status = byId('status');
  private readonly touchRoot = byId('touch');
  private readonly tStab = byId('t-stab');
  private readonly objective = this.root.querySelector<HTMLElement>('.objective')!;
  private readonly wallet = this.root.querySelector<HTMLElement>('.wallet')!;

  private readonly mFuel = meter('m-fuel');
  private readonly mHull = meter('m-hull');
  private readonly mEngine = meter('m-engine');
  private readonly sStab = byId('s-stab').querySelector<HTMLElement>('.v')!;
  private readonly sWarp = byId('s-warp').querySelector<HTMLElement>('.v')!;
  private readonly sZoom = byId('s-zoom').querySelector<HTMLElement>('.v')!;
  private readonly sScale = byId('s-zoom').querySelector<HTMLElement>('.scale')!;
  private readonly sLen = byId('s-zoom').querySelector<HTMLElement>('.len')!;

  private readonly buttons: Record<'port' | 'tow' | 'autoland' | 'orbit' | 'booster', ContextButton>;
  private readonly noticeNodes = new Map<number, HTMLElement>();
  private lastRef = '';
  private safeTarget: Rect = { x: 0, y: 0, w: 1, h: 1 };
  private measureIn = 0;
  private scaleWidth = -1;

  constructor(private readonly renderer: Renderer) {
    this.buttons = {
      port: this.contextButton('port', 'Enter'),
      tow: this.contextButton('tow', 'C'),
      autoland: this.contextButton('autoland', 'L'),
      orbit: this.contextButton('orbit', 'O'),
      booster: this.contextButton('booster', 'B'),
    };
    byId('btn-map').addEventListener('click', () => this.onAction('map'));
    byId('btn-menu').addEventListener('click', () => this.onAction('pause'));
    this.dialogue.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      this.onAction('skip');
    });
  }

  private contextButton(action: TapAction, key: string): ContextButton {
    const label = el('span');
    const node = el('button', { type: 'button', tabindex: '-1', hidden: true }, label, el('kbd', { text: key }));
    node.addEventListener('click', () => this.onAction(action));
    this.context.append(node);
    return { node, label, action };
  }

  /** Show or hide the whole HUD. */
  show(on: boolean): void {
    setHidden(this.root, !on);
  }

  /** Choose the layout for the window: call at start and whenever the window changes. */
  layout(): void {
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    this.narrow = window.innerWidth <= NARROW_WIDTH;
    const short = !this.narrow && window.innerHeight <= SHORT_HEIGHT && coarse;
    this.compact = this.narrow || short;
    this.touch = this.narrow || coarse;
    setHidden(this.touchRoot, !this.touch);
    setClass(this.root, 'touching', this.touch);
    setClass(this.root, 'narrow', this.narrow);
    setClass(this.root, 'short', short);
    this.renderer.compact = this.compact;
    this.measure();
    this.renderer.view.safe = { ...this.safeTarget };
  }

  /** Work out the part of the screen the panels leave free. */
  private measure(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const view = this.renderer.view;
    if (this.root.hidden) {
      this.safeTarget = { x: 0, y: 0, w, h };
      view.covered = [];
      return;
    }
    // What the panels cover, so that labels on the canvas keep out from under them.
    view.covered = [];
    for (const node of this.root.querySelectorAll<HTMLElement>('.panel, .touch, .messages > *, .context > *')) {
      const r = node.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) view.covered.push({ x: r.left, y: r.top, w: r.width, h: r.height });
    }
    const objective = this.objective.getBoundingClientRect();
    let top = objective.bottom;
    if (this.narrow) top = Math.max(top, this.wallet.getBoundingClientRect().bottom);
    const status = this.status.getBoundingClientRect();
    let bottom = status.top - (this.compact ? MESSAGE_ZONE_COMPACT : MESSAGE_ZONE_WIDE);
    // Messages stack upwards: what the view keeps clear grows with them.
    const messages = this.messages.getBoundingClientRect();
    if (messages.height > 0) bottom = Math.min(bottom, messages.top - 6);
    const y = top + 6;
    this.safeTarget = { x: 0, y, w, h: Math.max(120, bottom - y) };
  }

  /** Refresh every readout. `dt` is real seconds since the last call. */
  update(run: Run, viewState: ViewState, dt: number): void {
    const { world, guidance: g, ship } = run;
    const { tele, system, spec } = world;
    const bodies = system.bodies;
    const flying = ship.landed < 0;

    // --- flight information
    const refName = tele.ref >= 0 ? bodies[tele.ref]!.name : `${system.name} system`;
    setText(this.fRef, refName);
    if (refName !== this.lastRef) {
      // A change of reference is made visible: the readout flashes.
      if (this.lastRef !== '') {
        this.fRef.classList.remove('flash');
        void this.fRef.offsetWidth;
        this.fRef.classList.add('flash');
      }
      this.lastRef = refName;
    }
    setText(this.fSpeed, fmtSpeed(tele.speed));
    // Altitude and climb rate are over the reference body; another body that is nearer is named with its distance.
    const climb = tele.refVertSpeed;
    const vert = flying && Math.abs(climb) >= 0.05 ? ` ${climb > 0 ? '↑' : '↓'}${Math.abs(climb).toFixed(Math.abs(climb) < 100 ? 1 : 0)}` : '';
    setText(this.fAlt, `${fmtDist(Math.max(0, tele.refAltitude))}${vert}`);
    const nearOther = tele.ref >= 0 && tele.nearest !== tele.ref;
    const nearDist = this.compact ? shortDist(tele.altitude) : fmtDist(tele.altitude);
    setText(this.fNear, nearOther ? `${bodies[tele.nearest]!.name} ${nearDist}` : bodies[tele.nearest]!.name);
    const o = g.orbit;
    // A path that ends on the reference body is no orbit: say when it comes down.
    const down = flying && g.impact && g.impact.impact.body === tele.ref ? g.impact : null;
    setText(this.fOrbit, down ? `GROUND IN ${fmtTime(down.eta)}` : orbitText(o.status, o.peAlt, o.apAlt, this.compact));
    setClass(this.fOrbit, 'safe', down ? down.cls === 'safe' : o.status === 'orbit' || o.status === 'high');
    setClass(this.fOrbit, 'risky', down ? down.cls === 'risky' : o.status === 'aerobrake');
    setClass(this.fOrbit, 'fatal', down !== null && down.cls === 'fatal');
    const escFrac = o.escape > 0 ? o.speed / o.escape : 0;
    setText(this.fEsc, flying ? `${Math.round(escFrac * 100)}%` : '0%');
    setClass(this.fEsc, 'safe', flying && escFrac >= 1);

    const landing = g.landing;
    setHidden(this.rowLand, !landing);
    if (landing) {
      const tilt = Math.round((landing.tilt * 180) / Math.PI);
      const word = landing.verdict === 'safe' ? 'SAFE' : landing.verdict === 'risky' ? 'ROUGH' : 'CRASH';
      const sink = landing.vertSpeed;
      const drift = landing.horizSpeed;
      // Tenths matter near the safe speed; faster than that they only take room from the verdict.
      const rate = (v: number): string => Math.abs(v).toFixed(Math.abs(v) < 9.95 ? 1 : 0);
      setText(this.fLand, `${sink > 0.05 ? '↑' : '↓'}${rate(sink)} ${drift > 0 ? '←' : '→'}${rate(drift)} ${tilt}° ${word}`);
      this.fLand.className = `v ${landing.verdict}`;
    }

    const hazard = hazardText(run);
    setHidden(this.rowHazard, !hazard);
    if (hazard) {
      setText(this.fHazardKey, hazard.key);
      setText(this.fHazard, hazard.text);
      this.fHazard.className = `v ${hazard.cls}`;
    }

    // --- objective and target
    const obj = run.objective();
    setText(this.objTag, obj.tag);
    setClass(this.objTag, 'side', obj.tag !== 'MAIN');
    setText(this.objTitle, obj.title);
    setText(this.objText, `${obj.text}.`);
    setHidden(this.objTimer, obj.timeLeft === null);
    if (obj.timeLeft !== null) setText(this.objTimer, `${fmtTime(Math.max(0, obj.timeLeft))} left`);
    setText(this.tgtName, run.targetName);
    const ts = g.targetState;
    const arrived = !flying && run.target.kind !== 'gate' && run.target.body === ship.landed && ts.dist < 60;
    const closing = Math.abs(ts.closing) < 0.05 ? '' : ` · ${ts.closing > 0 ? 'closing' : 'opening'} ${fmtSpeed(Math.abs(ts.closing))}`;
    // A window to leave in takes the place of the closing speed (which the target marker shows as well).
    const launch = run.launchWindow();
    const transfer = launch === null && (!flying || o.status !== 'escape') ? run.transferWindow() : null;
    let window = '';
    let now = false;
    if (launch !== null) {
      now = launch < LAUNCH_NOW;
      window = now ? ' · LAUNCH NOW' : ` · launch window in ${Math.ceil(launch)} s`;
    } else if (transfer !== null) {
      now = transfer <= TRANSFER_OPEN;
      window = now ? ' · TRANSFER WINDOW OPEN' : ` · transfer window in ${fmtTime(transfer)}`;
    }
    setText(this.tgtInfo, arrived ? 'you are here' : `${fmtDist(ts.dist)}${window || closing}`);
    setClass(this.tgtInfo, 'now', now);

    // --- money and score
    setText(this.wMoney, fmtMoney(run.money));
    setClass(this.wMoney, 'fatal', run.money < 0);
    setText(this.wScore, fmtMoney(run.score));

    // --- ship condition
    const fuelFrac = ship.fuel / spec.fuelCap;
    setMeter(this.mFuel, fuelFrac, `${Math.round(ship.fuel)}/${Math.round(spec.fuelCap)}`, fuelFrac < 0.1 ? 'critical' : fuelFrac < 0.25 ? 'low' : '');
    const hullFrac = ship.hull / spec.hullMax;
    setMeter(this.mHull, hullFrac, `${Math.max(0, Math.ceil(ship.hull))}/${Math.round(spec.hullMax)}`, hullFrac < 0.25 ? 'critical' : hullFrac < 0.5 ? 'low' : '');
    setMeter(this.mEngine, ship.power, run.boostLeft > 0 ? `${Math.round(ship.power * 100)}% +B` : `${Math.round(ship.power * 100)}%`, '');

    const stabOn = viewState.stabilizer;
    setText(this.sStab, stabOn ? 'ON' : 'OFF');
    this.sStab.className = `v ${stabOn ? 'on' : 'off'}`;
    setClass(this.tStab, 'on', stabOn);
    setText(this.sWarp, `×${world.warp.toFixed(1)}`);
    this.sWarp.className = `v ${world.warp > 1.05 ? 'hot' : ''}`;
    const zoomMode = viewState.system ? 'SYSTEM' : viewState.auto ? 'AUTO' : 'MANUAL';
    setText(this.sZoom, this.compact ? zoomMode.slice(0, zoomMode === 'AUTO' ? 4 : 3) : zoomMode);
    const bar = this.renderer.scaleBar(this.compact ? 44 : 72);
    const width = Math.round(bar.pixels);
    if (width !== this.scaleWidth) {
      this.scaleWidth = width;
      this.sScale.style.width = `${width}px`;
    }
    // The bar is always a round length: no decimals needed.
    setText(this.sLen, bar.metres >= 1000 ? `${bar.metres / 1000} km` : `${bar.metres} m`);

    this.updateMessages(run);
    this.updateContext(run);

    // --- the free part of the screen, eased so the view never jumps
    this.measureIn -= dt;
    if (this.measureIn <= 0) {
      this.measureIn = 0.3;
      this.measure();
    }
    const safe = this.renderer.view.safe;
    const t = this.safeTarget;
    safe.x = t.x;
    safe.w = t.w;
    safe.y = approach(safe.y, t.y, 6, dt);
    safe.h = approach(safe.h, t.h, 6, dt);
  }

  private updateMessages(run: Run): void {
    const msgs = run.messages;

    // Notices: one DOM node per notice, removed when the notice is gone.
    const alive = new Set<number>();
    for (const n of msgs.notices) {
      alive.add(n.id);
      let node = this.noticeNodes.get(n.id);
      if (!node) {
        node = el('div', { class: `notice ${n.kind}`, text: n.text });
        this.noticeNodes.set(n.id, node);
        this.notices.append(node);
      }
      setClass(node, 'old', n.duration - n.age < 0.6);
    }
    for (const [id, node] of this.noticeNodes) {
      if (alive.has(id)) continue;
      node.remove();
      this.noticeNodes.delete(id);
    }

    const line = msgs.current;
    setHidden(this.dialogue, !line);
    if (line) {
      setText(this.dlgWho, line.who);
      setText(this.dlgText, line.text);
      const more = msgs.waiting > 0 ? ` +${msgs.waiting}` : '';
      setText(this.dlgSkip, this.touch ? `tap to skip${more}` : `X skips${more}`);
      setClass(this.dialogue, 'talk', line.kind === 'talk');
    }

    // The warning slot: an imminent danger, or else the verdict on the landing
    // ahead, or else a prompt for the one thing to do right now.
    const alert = run.alert;
    const landing = run.guidance.landing;
    const cue = run.cue;
    if (alert) {
      setHidden(this.alert, false);
      setText(this.alert, alert.text);
      this.alert.className = `alert ${alert.level === 'danger' ? 'danger' : ''}`;
    } else if (landing && !run.ended) {
      setHidden(this.alert, false);
      setText(this.alert, landingAdvice(landing, run.world.spec.gearSafe));
      this.alert.className = landing.verdict === 'safe' ? 'alert safe' : landing.verdict === 'risky' ? 'alert' : 'alert danger';
    } else if (cue) {
      setHidden(this.alert, false);
      setText(this.alert, cue);
      this.alert.className = 'alert cue';
    } else {
      setHidden(this.alert, true);
    }
  }

  /** Buttons for what is possible right now: open the port, call the tanker, the fitted aids. */
  private updateContext(run: Run): void {
    const b = this.buttons;
    const flying = run.ship.landed < 0;
    const over = run.ended !== null || run.fold !== null;

    const port = run.port();
    setHidden(b.port.node, !port || over);
    if (port) setText(b.port.label, this.compact ? 'PORT' : `OPEN ${port.station.name.toUpperCase()}`);

    const tow = run.tow;
    const canCall = run.towBlock() === null;
    setHidden(b.tow.node, over || (!canCall && tow.phase === 'none'));
    b.tow.node.disabled = !canCall;
    setText(
      b.tow.label,
      tow.phase === 'inbound' ? `TULLY IN ${Math.ceil(tow.timer)} s` : tow.phase === 'pumping' ? 'FUELLING' : `CALL TULLY ${run.towFee()} cr`,
    );

    const ap = run.autopilot;
    setHidden(b.autoland.node, over || !run.fittings.autoland || !flying);
    setText(b.autoland.label, ap.mode === 'land' && ap.status ? ap.status.toUpperCase() : 'AUTOLAND');
    setClass(b.autoland.node, 'on', ap.mode === 'land');
    setHidden(b.orbit.node, over || !run.fittings.orbiter || !flying);
    setText(b.orbit.label, ap.mode === 'orbit' && ap.status ? ap.status.toUpperCase() : 'ORBIT COMPUTER');
    setClass(b.orbit.node, 'on', ap.mode === 'orbit');

    setHidden(b.booster.node, over || (run.boosters === 0 && run.boostLeft <= 0));
    setText(b.booster.label, run.boostLeft > 0 ? `BOOST ${run.boostLeft.toFixed(1)} s` : `BOOSTER ×${run.boosters}`);
    setClass(b.booster.node, 'on', run.boostLeft > 0);
  }
}

interface Meter {
  root: HTMLElement;
  fill: HTMLElement;
  value: HTMLElement;
  shown: number;
}

function meter(id: string): Meter {
  const root = byId(id);
  return { root, fill: root.querySelector<HTMLElement>('.bar i')!, value: root.querySelector<HTMLElement>('.v')!, shown: -1 };
}

function setMeter(m: Meter, fraction: number, text: string, level: '' | 'low' | 'critical'): void {
  const f = Math.round(Math.max(0, Math.min(1, fraction)) * 500) / 500;
  if (f !== m.shown) {
    m.shown = f;
    m.fill.style.transform = `scaleX(${f})`;
  }
  setText(m.value, text);
  setClass(m.root, 'low', level === 'low');
  setClass(m.root, 'critical', level === 'critical');
}

/** Lowest and highest point of the orbit, in one unit. */
/**
 * The orbit in a few words: its low and high point, or what it is instead.
 * `compact`: the narrow panel of a phone holds sixteen characters.
 */
function orbitText(status: string, pe: number, ap: number, compact: boolean): string {
  if (status === 'landed') return 'LANDED';
  const span = (a: number, b: number, by: string): string => {
    const km = Math.max(Math.abs(a), Math.abs(b)) >= 1000;
    const f = (v: number): string => (km ? (v / 1000).toFixed(Math.abs(v) < 99500 ? 1 : 0) : `${Math.round(v)}`);
    return `${f(a)}${by}${f(b)} ${km ? 'km' : 'm'}`;
  };
  if (status === 'suborbital') return `ARC, TOP ${fmtDist(Math.max(0, ap))}`;
  if (status === 'escape') return pe > 0 ? `${compact ? 'ESC' : 'ESCAPE'}, LOW ${fmtDist(pe)}` : 'ESCAPE';
  if (status === 'aerobrake') return `${span(pe, ap, compact ? '×' : ' × ')} AIR`;
  return span(pe, ap, ' × ');
}

/** A distance in as few characters as it takes, for the narrow panel of a phone. */
function shortDist(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return m < 9950 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`;
}

/** The environment row of the flight panel: the worst hazard, or what the ship gains. */
function hazardText(run: Run): { key: string; text: string; cls: string } | null {
  const tele = run.world.tele;
  const level = (v: number): string => (v >= 1 ? 'fatal' : v >= 0.7 ? 'risky' : '');
  const worst = Math.max(tele.heat, tele.aero, tele.radiation);
  if (worst > 0.35) {
    const pct = `${Math.round(worst * 100)}%`;
    if (worst === tele.aero) return { key: 'AIR HEAT', text: pct, cls: level(worst) };
    if (worst === tele.heat) return { key: 'HEAT', text: tele.shadow > 0.5 ? `${pct} SHADE` : pct, cls: level(worst) };
    return { key: 'RADIATION', text: pct, cls: level(worst) };
  }
  if (tele.debris.rate > 0.005) return { key: 'DEBRIS', text: `${fmtSpeed(tele.debris.relSpeed)} REL`, cls: tele.debris.rate > 0.02 ? 'risky' : '' };
  if (tele.scooping > 0) return { key: 'SCOOP', text: `+${tele.scooping.toFixed(1)} FUEL/s`, cls: 'safe' };
  if (tele.rho > 0 && tele.atmoBody >= 0 && run.ship.landed < 0) return { key: 'AIR', text: 'IN ATMOSPHERE', cls: '' };
  return null;
}
