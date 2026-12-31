import { formatDistance, formatMoney, formatSpeed, formatTime } from '../core/format.ts';
import type { Game } from '../game/game.ts';
import { secondsToFlare, type HazardKind } from '../game/hazards.ts';
import { currentStep, type Mission } from '../game/missions.ts';
import type { Impact, Outlook } from '../nav/outlook.ts';
import type { Body } from '../sim/body.ts';
import { DT } from '../sim/constants.ts';
import { remainingDeltaV } from '../sim/ship.ts';
import type { Camera, Insets } from '../render/camera.ts';
import { formatMass } from '../render/guidance.ts';
import { IMMINENT_SECONDS } from '../render/marks.ts';
import { AlmanacStrip } from './almanacStrip.ts';
import { h, setClass, setFill, setText } from './dom.ts';
import { icon } from './icons.ts';
import type { Action } from './input.ts';

const HAZARD_WORDS: Record<HazardKind, string> = {
  heat: 'STAR HEAT', friction: 'AIR FRICTION', radiation: 'RADIATION BELT',
  flare: 'STELLAR FLARE', beam: 'PULSAR BEAM', ground: 'HOT GROUND',
};

interface Gauge {
  root: HTMLElement;
  fill: HTMLElement;
  value: HTMLElement;
}

/** The name of a value, with a short form for small screens. */
function caption(name: string, short: string): HTMLElement {
  return h('span', { class: 'caption', text: name, data: { short } });
}

function gauge(name: string, className: string): Gauge {
  const fill = h('i', {});
  const value = h('b', {});
  return {
    root: h('div', { class: `gauge ${className}` }, h('span', { text: name }), h('div', { class: 'bar' }, fill), value),
    fill, value,
  };
}

/** One line that says what a mission step asks for. */
export function stepText(game: Game, mission: Mission): string {
  const step = currentStep(mission);
  const body = game.log.bodyOfStep(mission);
  const place = body.parent && body.kind === 'moon' ? `${body.name}, moon of ${body.parent.name}` : body.name;
  switch (step.kind) {
    case 'land': return `Land on ${place}`;
    case 'orbit': return `Orbit ${place} once, below ${formatDistance(step.maxAltitude)}`;
    case 'flyby': return `Pass ${place} below ${formatDistance(step.maxAltitude)}`;
    case 'assist': return `Swing past ${place} with the engine off, gain ${step.gain} m/s`;
    case 'voyage': return `Fly to the star ${game.universe.system(step.systemId).name}`;
  }
}

/** The panels around the view. They are updated in every frame, but only touch the page when a value changes. */
export class Hud {
  readonly root: HTMLElement;
  readonly insetSlot = h('div', { id: 'inset-slot' });
  readonly messages = h('div', { id: 'messages' });

  private readonly speed = h('b', {});
  private readonly speedOf = h('em', {});
  private readonly altitude = h('b', {});
  private readonly nearest = h('em', {});
  private readonly climb = h('b', {});
  private readonly drift = h('b', {});
  private readonly climbRow: HTMLElement;
  private readonly solar = h('b', {});
  private readonly escape = h('em', {});
  private readonly escapeFill = h('i', {});

  private readonly flight: HTMLElement;
  private readonly condition: HTMLElement;
  private readonly objective: HTMLElement;
  private readonly title = h('strong', {});
  private readonly task = h('span', { class: 'task' });
  private readonly details = h('span', { class: 'details' });
  private readonly progress = h('i', {});
  private readonly progressBar: HTMLElement;
  private readonly count = h('span', { class: 'count' });
  private readonly almanac = new AlmanacStrip();

  private readonly money = h('b', {});
  private readonly score = h('b', {});

  private readonly hull = gauge('HULL', 'hull');
  private readonly fuel = gauge('FUEL', 'fuel');
  private readonly range = h('small', {});
  private readonly engine = gauge('ENGINE', 'engine');
  private readonly stabilizer = h('div', { class: 'state' });
  private readonly warp = h('div', { class: 'state' });
  private readonly zoom = h('div', { class: 'state zoom' });
  private readonly station: HTMLElement;
  private readonly alert = h('div', { id: 'alert' });

  constructor(onAction: (action: Action) => void) {
    const button = (action: Action, name: string, key: string, image: Parameters<typeof icon>[0]) => h('button', {
      class: 'hud-button', html: `${icon(image)}<span>${name}</span><kbd>${key}</kbd>`, onclick: () => onAction(action), label: name,
    });
    this.fuel.root.append(this.range);
    this.climbRow = h('div', { class: 'row' },
      caption('CLIMB', 'V/S'), this.climb, h('em', { text: 'side' }), this.drift);
    this.progressBar = h('div', { class: 'bar' }, this.progress);
    this.objective = h('section', { id: 'objective' },
      h('div', { class: 'objective-head' }, this.title, this.count), this.task, this.details, this.progressBar, this.almanac.element);
    this.objective.addEventListener('click', () => onAction('targets'));
    this.station = h('button', {
      id: 'open-station', class: 'primary', html: 'Open the station <kbd>Enter</kbd>', onclick: () => onAction('station'),
    });
    this.zoom.addEventListener('click', () => onAction('autoZoom'));
    this.stabilizer.addEventListener('click', () => onAction('stabilizer'));

    this.flight = h('section', { id: 'flight' },
      h('div', { class: 'row main' }, caption('SPEED', 'SPD'), this.speed, this.speedOf),
      h('div', { class: 'row main' }, caption('ALTITUDE', 'ALT'), this.altitude, this.nearest),
      this.climbRow,
      h('div', { class: 'row solar' }, caption('SOLAR', 'SUN'), this.solar, this.escape),
      h('div', { class: 'bar escape' }, this.escapeFill));
    this.condition = h('section', { id: 'condition' },
      this.hull.root, this.fuel.root, this.engine.root,
      h('div', { class: 'states' }, this.stabilizer, this.warp, this.zoom));
    this.root = h('div', { class: 'hud-root' },
      h('div', { id: 'top' },
        this.flight,
        this.objective,
        h('section', { id: 'purse' },
          h('div', { class: 'row main' }, caption('MONEY', ''), this.money),
          h('div', { class: 'row' }, caption('SCORE', 'score'), this.score),
          h('div', { class: 'desktop-only hud-buttons' },
            button('targets', 'Map', 'T', 'map'), button('menu', 'Menu', 'Esc', 'menu')),
        ),
      ),
      this.alert,
      this.messages,
      this.station,
      this.insetSlot,
      this.condition,
    );
  }

  /** Space that the panels take at each edge, and the place of the close view. */
  measure(width: number, height: number): { insets: Insets; inset: { x: number; y: number; radius: number } } {
    const touch = document.body.classList.contains('touch');
    const sideways = width > height && touch;
    const controls = document.getElementById('touch')!.getBoundingClientRect();
    const condition = this.condition.getBoundingClientRect();
    const objective = this.objective.getBoundingClientRect();
    const slot = this.insetSlot.getBoundingClientRect();
    const top = Math.max(this.flight.getBoundingClientRect().bottom, objective.bottom);
    this.alert.style.top = `${Math.round(sideways ? objective.bottom + 6 : top + 8)}px`;
    const inset = { x: slot.left + slot.width / 2, y: slot.top + slot.height / 2, radius: slot.width / 2 };
    if (sideways) return { insets: { top: 56, right: 170, bottom: 20, left: 180 }, inset };
    if (touch) return { insets: { top: top + 4, right: 0, bottom: height - Math.min(condition.top, controls.top) + 6, left: 0 }, inset };
    // On a large screen the panels stand in the corners, and the view may pass beside them.
    return { insets: { top: 110, right: 0, bottom: height - condition.top + 6, left: 0 }, inset };
  }

  /** Messages, alerts, and buttons that lie over the view right now. */
  covered(): DOMRect[] {
    return [...this.messages.children, this.alert, this.station]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0);
  }

  update(game: Game, outlook: Outlook, camera: Camera): void {
    this.updateFlight(game);
    this.updateObjective(game, outlook);
    this.almanac.update(game);
    this.updateCondition(game, camera);
    this.updateAlert(game, outlook);
    setText(this.money, formatMoney(game.money));
    setClass(this.money, 'debt', game.money < 0);
    setText(this.score, formatMoney(game.score));
    setClass(this.station, 'hidden', game.port === null || game.over !== null);
  }

  private updateFlight(game: Game): void {
    const { ship, reference } = game;
    const near = reference ?? nearestBody(game);
    const state = game.stateRelativeTo(near);
    const solarSpeed = Math.hypot(ship.vx, ship.vy);
    const speed = !reference ? solarSpeed : state.altitude < 120 ? state.surfaceSpeed : state.speed;
    setText(this.speed, `${formatSpeed(ship.landed ? 0 : speed)} m/s`);
    this.showReference(`rel. to ${(reference ?? game.system).name}`);
    setClass(this.speedOf, 'near', reference !== null);
    setText(this.altitude, formatDistance(Math.max(0, state.altitude)));
    setText(this.nearest, `${near.name}, mass ${formatMass(near)}`);
    setText(this.climb, formatSigned(ship.landed ? 0 : state.climb));
    setText(this.drift, formatSpeed(ship.landed ? 0 : Math.abs(state.drift)));
    setClass(this.climbRow, 'faint', reference === null);

    const distance = Math.hypot(ship.x - game.system.x, ship.y - game.system.y);
    const escape = Math.sqrt((2 * game.system.mu) / distance);
    setText(this.solar, `${formatSpeed(solarSpeed)} m/s`);
    setText(this.escape, solarSpeed > escape ? 'above escape speed' : `escape ${Math.round(escape)}`);
    setClass(this.escape, 'free', solarSpeed > escape);
    setFill(this.escapeFill, solarSpeed / escape);
  }

  /** The name flashes when the reference changes, so that a jump in the numbers has a visible cause. */
  private showReference(text: string): void {
    const before = this.speedOf.textContent;
    if (before === text) return;
    this.speedOf.textContent = text;
    if (!before) return;
    this.speedOf.classList.remove('changed');
    void this.speedOf.offsetWidth;
    this.speedOf.classList.add('changed');
  }

  private updateObjective(game: Game, outlook: Outlook): void {
    const mission = game.log.targetMission;
    const distance = formatDistance(outlook.distance);
    if (mission) {
      setText(this.title, mission.title);
      setText(this.task, stepText(game, mission));
      const parts = [distance, `${mission.reward} cr`];
      if (mission.rush) {
        const left = mission.rush.seconds - (game.step - mission.acceptedAt) * DT;
        parts.push(left > 0 ? `+${mission.rush.bonus} cr within ${formatTime(left)}` : 'bonus missed');
      }
      setText(this.details, parts.join('  ·  '));
      const list = [game.log.main, ...game.log.side];
      setText(this.count, list.length > 1 ? `${list.indexOf(mission) + 1}/${list.length}` : '');
    } else {
      setText(this.title, outlook.target.name);
      setText(this.task, outlook.target.landable ? 'Your own course' : 'Your own course. No landing there.');
      setText(this.details, distance);
      setText(this.count, '');
    }
    const progress = mission ? Math.abs(mission.progress) : 0;
    setClass(this.progressBar, 'hidden', progress < 0.01);
    setFill(this.progress, progress);
    setClass(this.objective, 'main-mission', mission?.kind === 'main');
  }

  private updateCondition(game: Game, camera: Camera): void {
    const { ship } = game;
    const { stats } = ship;
    const hullShare = ship.hull / stats.maxHull;
    setFill(this.hull.fill, hullShare);
    setText(this.hull.value, `${Math.max(0, Math.ceil(ship.hull))}`);
    setClass(this.hull.root, 'low', hullShare < 0.35);
    const fuelShare = ship.fuel / stats.fuelCapacity;
    setFill(this.fuel.fill, fuelShare);
    setText(this.fuel.value, `${ship.fuel.toFixed(1)} t`);
    setText(this.range, `${Math.round(remainingDeltaV(ship))} m/s`);
    setClass(this.fuel.root, 'low', fuelShare < 0.2);
    setClass(this.fuel.root, 'rising', game.refuelling);
    setFill(this.engine.fill, ship.power);
    setText(this.engine.value, `${Math.round(ship.power * 100)} %`);
    setText(this.stabilizer, ship.stabilizer ? 'STAB on' : 'STAB off');
    setClass(this.stabilizer, 'off', !ship.stabilizer);
    setText(this.warp, `WARP ×${game.warp < 1.05 ? '1' : game.warp.toFixed(1)}`);
    setClass(this.warp, 'on', game.warp > 1.05);
    setText(this.zoom, `ZOOM ${camera.manual ? 'hand' : 'auto'} ${formatDistance(camera.freeWidth / camera.zoom)}`);
    setClass(this.zoom, 'on', camera.manual);
  }

  private updateAlert(game: Game, outlook: Outlook): void {
    const { impact } = outlook;
    const { exposure, ship } = game;
    let text = '';
    let level = '';
    const fromStar = Math.hypot(ship.x - game.system.x, ship.y - game.system.y);
    const flareIn = fromStar < game.system.radius ? secondsToFlare(game.system, fromStar, game.step) : Infinity;
    if (game.over) text = '';
    else if (exposure.total > 0.05) {
      text = `${HAZARD_WORDS[exposure.worst!]}  −${exposure.total.toFixed(1)} hull/s`;
      level = exposure.total > 4 ? 'fatal' : 'risky';
    } else if (impact && impact.rating !== 'safe' && isWarning(game, impact)) {
      const word = impact.rating === 'fatal' ? 'FATAL' : 'RISKY';
      text = `${impact.name.toUpperCase()} in ${impact.seconds.toFixed(1)} s at ${formatSpeed(impact.speed)} m/s: ${word}`;
      level = impact.rating;
    } else if (game.tanker) {
      const eta = game.tanker.secondsToArrival;
      text = eta > 0 ? `TOBY arrives in ${Math.ceil(eta)} s` : game.tanker.phase === 'pumping' ? 'TOBY is pumping fuel' : '';
      level = 'news';
    } else if (flareIn < 12 && !ship.landed) {
      text = `FLARE in ${Math.ceil(flareIn)} s. Get behind a planet.`;
      level = 'risky';
    } else if (flareIn < 12) {
      text = `FLARE in ${Math.ceil(flareIn)} s`;
      level = 'news';
    } else if (ship.fuel / ship.stats.fuelCapacity < 0.12 && !ship.landed) {
      text = ship.fuel > 0 ? 'LOW FUEL' : 'OUT OF FUEL';
      level = 'risky';
    }
    setText(this.alert, text);
    if (this.alert.className !== level) this.alert.className = level;
  }
}

/** An impact is news until it is close, nobody is about to brake, and the ship is not just lifting off. */
export function isWarning(game: Game, impact: Impact): boolean {
  if (impact.seconds >= IMMINENT_SECONDS) return false;
  if (impact.body && game.stateRelativeTo(impact.body).climb > 0) return false;
  const { cue } = game.director;
  return !(cue.phase === 'coast' && cue.awaiting === 'braking' && cue.countdown > 0.3);
}

function formatSigned(speed: number): string {
  const text = formatSpeed(Math.abs(speed));
  if (Math.abs(speed) < 0.05) return text;
  return `${speed > 0 ? '+' : '−'}${text}`;
}

/** The closest body by distance to its surface. */
function nearestBody(game: Game): Body {
  const { system, ship, step } = game;
  let best = system.stars[0]!;
  let bestDistance = Infinity;
  for (const body of system.bodies) {
    const d = Math.hypot(ship.x - system.bodyX(body, step), ship.y - system.bodyY(body, step)) - body.radius;
    if (d < bestDistance) {
      best = body;
      bestDistance = d;
    }
  }
  return best;
}
