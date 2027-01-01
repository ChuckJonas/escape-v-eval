// Game controller: run state, simulation stepping, missions, targets,
// camera framing, station transactions, dialogue and input routing.
//
// The renderer and DOM UI are deliberately dumb views over this object; the
// physics and orbital predictions live in physics.js / ship.js.
import { TAU, clamp, fmt, fmtDist, fmtTime } from './math.js';
import { getSystem, massInfo } from './universe.js';
import {
  createShip, shipStats, attachToBody, stepShip,
  upgradePrice, sellRefund, UPGRADES, UPGRADE_BY_ID, SHIP_RADIUS,
} from './ship.js';
import {
  getBodyState, localReference, nearestBody, predictCoast, orbitElements,
} from './physics.js';
import {
  getMissionPlan, instantiateMission, currentStage, missionTarget, missionObjective,
  missionRemainingReward, stageSatisfied, PROBE_REACH, PROBE_SPEED,
} from './missions.js';
import { Soundscape } from './audio.js';

const BEST_KEY = 'escape-v:best';
const SETTINGS_KEY = 'escape-v:settings';
const SIM_H = 0.05;
const HORIZON = 120;
const MARK_TIMES = [10, 20, 40, 60, 90, 120];
const FUEL_TUG_DELAY = 3.0; // real seconds after running dry
const TUG_FEE = 0.35;
const TUG_FUEL = 20;

function storageGet(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function storageSet(key, value) {
  try { window.localStorage.setItem(key, String(value)); } catch { /* private mode / file:// */ }
}
function loadSettings() {
  const base = { sound: true, dialogue: true };
  try {
    const raw = storageGet(SETTINGS_KEY);
    if (!raw) return base;
    const p = JSON.parse(raw);
    if (p && typeof p === 'object') {
      base.sound = p.sound !== false;
      base.dialogue = p.dialogue !== false;
    }
  } catch { /* ignore corrupt settings */ }
  return base;
}
function loadBest() {
  const n = Number(storageGet(BEST_KEY));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
function randomSeed() {
  const a = (Math.random() * 0xffffffff) >>> 0;
  const b = (Date.now() ^ (performance.now() * 1000)) >>> 0;
  return (a ^ (b << 1)) >>> 0 || 1;
}
function emptyStats() {
  return { jumps: 0, missions: 0, landings: 0, docks: 0, tugs: 0, time: 0 };
}

export class Game {
  constructor({ renderer, ui, isTouch = false }) {
    this.renderer = renderer;
    this.ui = ui;
    this.isTouch = !!isTouch;
    this.settings = loadSettings();
    this.best = loadBest();
    this.sound = new Soundscape(this.settings);
    this.input = null;

    // View / camera state consumed by the renderer.
    this.view = {
      w: 1, h: 1, dpr: 1, px: { x: 0.5, y: 0.5 },
      safe: { x0: 0, y0: 0, x1: 1, y1: 1, w: 1, h: 1 },
    };
    this.touchH = 0;
    this.cam = { x: 0, y: 0, scale: 1 };
    this.camSnap = true;
    this.zoomOffset = 0;
    this.inset = { visible: false, rect: { x: 0, y: 0, w: 120, h: 120 } };
    this.showSystem = false;
    this.warping = false;

    // Run fields (initialised properly by initTitle).
    this.now = 0;
    this.t = 0;
    this.runSeed = 1;
    this.sysIndex = 0;
    this.sys = null;
    this.plan = null;
    this.curMain = null;
    this.mainIndex = 0;
    this.activeSide = null;
    this.finishedSideIds = new Set();
    this.ship = null;
    this.sim = { ship: null };
    this.stats = null;
    this.credits = 0;
    this.score = 0;
    this.runStats = emptyStats();
    this.mainTargetId = null;
    this.sideTargetId = null;
    this.targetId = null;
    this.targetSource = 'main';
    this.targetInfo = null;
    this.mainInfo = null;
    this.targetPulse = 0;
    this.refPulse = { t: 99 };
    this.ref = null;
    this.nearestState = null;
    this.refAlt = 0;
    this.refSpeed = 0;
    this.refVs = 0;
    this.orbitInfo = null;
    this.lastRefId = null;
    this.refTweenInit = false;
    this.pred = null;

    this.mode = 'title';
    this.screen = 'title';
    this.stationPlaceId = null;
    this.mapSel = null;
    this.jumpPreview = null;
    this.endInfo = null;
    this.hint = '';
    this.tugAvailable = false;
    this.fuelZeroAt = null;
    this.tugLineShown = false;
    this.hazardToastAt = -99;

    this.dialogue = { queue: [], cur: null, remain: 0 };
    this.predDirty = true;
    this.predForce = true;
    this.lastPredAt = -99;
    this.simAcc = 0;

    this.initTitle();
  }

  attachInput(input) {
    this.input = input;
  }

  // =========================================================================
  // Boot / run lifecycle
  // =========================================================================
  initTitle() {
    this.runSeed = randomSeed();
    this.t = 0;
    this.simAcc = 0;
    this.credits = 0;
    this.score = 0;
    this.runStats = emptyStats();
    this.setupUniverse(0);
    this.ship = createShip();
    this.sim = { ship: this.ship };
    const body = this.startBody();
    const bs = getBodyState(this.sys, body, 0, new Map());
    attachToBody(this.ship, this.sys, body, 0, Math.atan2(bs.pos.y, bs.pos.x), false);
    this.stats = shipStats(this.ship);
    this.curMain = instantiateMission(this.plan.main[0]);
    this.mainIndex = 0;
    this.activeSide = null;
    this.finishedSideIds = new Set();
    this.targetSource = 'main';
    this.targetId = missionTarget(this.curMain);

    this.zoomOffset = 0;
    this.showSystem = false;
    this.warping = false;
    this.stationPlaceId = null;
    this.endInfo = null;
    this.dialogue = { queue: [], cur: null, remain: 0 };
    this.tugAvailable = false;
    this.fuelZeroAt = null;
    this.tugLineShown = false;
    this.targetPulse = 0;
    this.refPulse = { t: 99 };
    this.pred = null;
    this.predForce = true;
    this.predDirty = true;
    this.lastPredAt = -99;
    this.refTweenInit = false;
    this.lastRefId = null;
    this.camSnap = true;

    this.mode = 'title';
    this.screen = 'title';
    this.sound.setScene('title');
    this.refreshTargetIds();
    this.refreshDerived(0, false, true);
    this.updateCamera(0);
    this.inset.visible = false;
    this.ui.fillHelp();
    this.ui.syncOverlay(this);
    this.ui.updateMessages(this);
  }

  setupUniverse(index) {
    this.sysIndex = index;
    this.sys = getSystem(this.runSeed, index);
    this.plan = getMissionPlan(this.runSeed, index);
    this.mainIndex = 0;
    this.activeSide = null;
    this.finishedSideIds = new Set();
    this.mapSel = null;
    this.stationPlaceId = null;
    const next = getSystem(this.runSeed, index + 1);
    this.jumpPreview = { index: index + 1, name: next.name, starType: next.starType };
    if (this.renderer) this.renderer.setSystem(this.sys);
  }

  startBody() {
    const sys = this.sys;
    return sys.bodyById.get(sys.startBodyId)
      || sys.bodyById.get(sys.arrivalGateId)
      || (sys.startPlace && sys.startPlace.body)
      || sys.planets[0]
      || sys.stars[0];
  }

  arrivalGateBody() {
    const sys = this.sys;
    return sys.bodyById.get(sys.arrivalGateId)
      || (sys.gateId && sys.bodyById.get(sys.gateId))
      || sys.planets[0]
      || sys.stars[0];
  }

  startNewRun(seed) {
    if (this.input) this.input.clearAll();
    this.runSeed = (seed != null ? (Number(seed) >>> 0) : randomSeed()) || 1;
    this.t = 0;
    this.simAcc = 0;
    this.credits = 0;
    this.score = 0;
    this.runStats = emptyStats();
    this.setupUniverse(0);
    this.ship = createShip();
    this.sim = { ship: this.ship };
    const body = this.startBody();
    const bs = getBodyState(this.sys, body, 0, new Map());
    // Put the Kestrel on the outbound side of its home pad.
    const ang = (bs.pos.x === 0 && bs.pos.y === 0) ? 0 : Math.atan2(bs.pos.y, bs.pos.x);
    attachToBody(this.ship, this.sys, body, 0, ang, false);
    this.stats = shipStats(this.ship);
    this.curMain = instantiateMission(this.plan.main[0]);
    this.mainIndex = 0;
    this.activeSide = null;
    this.finishedSideIds = new Set();

    this.targetSource = 'main';
    this.targetId = missionTarget(this.curMain);
    this.mainTargetId = this.targetId;
    this.sideTargetId = null;
    this.zoomOffset = 0;
    this.showSystem = false;
    this.warping = false;
    this.stationPlaceId = null;
    this.mapSel = null;
    this.endInfo = null;
    this.dialogue = { queue: [], cur: null, remain: 0 };
    this.tugAvailable = false;
    this.fuelZeroAt = null;
    this.tugLineShown = false;
    this.hazardToastAt = -99;
    this.targetPulse = 0.8;
    this.refPulse = { t: 99 };
    this.refTweenInit = false;
    this.lastRefId = null;
    this.hint = '';
    this.pred = null;
    this.predDirty = true;
    this.predForce = true;
    this.lastPredAt = -99;
    this.camSnap = true;
    this.screen = 'play';

    this.refreshTargetIds();
    this.refreshDerived(0, false, true);
    this.computePrediction();
    this.updateCamera(0);
    this.setMode('flight', { force: true });
    this.queueDialogue(this.curMain ? this.curMain.intro : '');
    this.ui.updateMessages(this);
    return true;
  }

  // =========================================================================
  // Mode switching
  // =========================================================================
  setMode(mode, opts = {}) {
    const prev = this.mode;
    this.mode = mode;
    this.screen = mode === 'title' ? 'title' : mode === 'end' ? 'end' : 'play';
    if (this.input) this.input.clearAll();
    if (mode !== 'station' && prev === 'station') this.stationPlaceId = null;

    if (mode === 'end' && this.endInfo) this.ui.fillEnd(this);
    if (mode === 'map') this.ui.renderMap(this);
    if (mode === 'station') this.ui.renderStation(this);
    this.sound.setScene(mode === 'title' ? 'title' : mode === 'end' ? 'end' : 'flight');
    this.ui.syncOverlay(this);
    this.ui.updateMessages(this);
    if (mode === 'flight' || mode === 'title') {
      this.ui.updateHud(this);
    }
    void opts;
    void prev;
  }

  closeOverlay() {
    if (this.mode === 'map' || this.mode === 'station' || this.mode === 'pause') {
      this.sound.play('click');
      this.setMode('flight');
      this.ui.updateHud(this);
    }
  }

  openPause() {
    if (this.mode !== 'flight') return;
    this.sound.play('click');
    this.setMode('pause');
  }

  openMap() {
    if (this.mode !== 'flight') return;
    this.mapSel = this.targetId || this.mainTargetId || (this.sys.places[0] && this.sys.places[0].id);
    this.sound.play('click');
    this.setMode('map');
    this.ui.renderMap(this);
  }

  openStation() {
    if (this.mode !== 'flight') return;
    const ship = this.ship;
    if (!ship.alive || !ship.landed || !ship.landedOn) return;
    if (!this.sys.placeById.has(ship.landedOn)) return;
    this.stationPlaceId = ship.landedOn;
    this.sound.play('click');
    this.setMode('station');
    this.ui.renderStation(this);
  }

  toggleHelp() {
    const el = this.ui.el;
    if (el.helpTable) el.helpTable.classList.toggle('hidden');
  }

  toggleSound() {
    this.settings.sound = !this.settings.sound;
    this.sound.setEnabled(this.settings.sound);
    storageSet(SETTINGS_KEY, JSON.stringify(this.settings));
    this.ui.syncSettings(this);
    if (this.settings.sound) this.sound.play('click');
  }

  toggleDialogue() {
    this.settings.dialogue = !this.settings.dialogue;
    storageSet(SETTINGS_KEY, JSON.stringify(this.settings));
    if (!this.settings.dialogue) {
      this.dialogue.queue = [];
      this.dialogue.cur = null;
      this.dialogue.remain = 0;
    }
    this.ui.syncSettings(this);
    this.ui.updateMessages(this);
    this.sound.play('click');
  }

  // =========================================================================
  // Targeting & dialogue
  // =========================================================================
  refreshTargetIds() {
    this.mainTargetId = this.curMain && !this.curMain.finished ? missionTarget(this.curMain) : null;
    this.sideTargetId = this.activeSide && !this.activeSide.finished ? missionTarget(this.activeSide) : null;
  }

  targetPlace() {
    return this.targetId ? this.sys.placeById.get(this.targetId) : null;
  }

  setTarget(id, source, opts = {}) {
    if (!id || !this.sys.placeById.has(id)) return;
    this.targetId = id;
    this.targetSource = source;
    this.targetPulse = 0.8;
    this.predDirty = true;
    this.predForce = true;
    if (!opts.silent) {
      const pl = this.sys.placeById.get(id);
      this.ui.toast(`TARGET → ${pl ? pl.name : id}`, source === 'side' ? 'good' : 'warn', 2400);
      if (!opts.noSound) this.sound.play('click');
    }
  }

  cycleTargets() {
    this.refreshTargetIds();
    const list = [];
    if (this.mainTargetId) list.push({ id: this.mainTargetId, source: 'main' });
    if (this.sideTargetId) list.push({ id: this.sideTargetId, source: 'side' });
    if (!list.length) return;
    let next = list[0];
    if (list.length > 1) {
      const idx = list.findIndex((x) => x.source === this.targetSource);
      next = idx >= 0 ? list[(idx + 1) % list.length] : list[0];
    }
    this.setTarget(next.id, next.source);
  }

  queueDialogue(text) {
    if (!text || !this.settings.dialogue) return;
    const q = this.dialogue.queue;
    if (this.dialogue.cur === text) return;
    if (q.length && q[q.length - 1] === text) return;
    q.push(text);
    if (q.length > 5) q.shift();
    if (!this.dialogue.cur) this.nextDialogue();
  }

  nextDialogue() {
    const q = this.dialogue.queue;
    if (!q.length || !this.settings.dialogue) {
      this.dialogue.cur = null;
      this.dialogue.remain = 0;
      return;
    }
    const text = q.shift();
    this.dialogue.cur = text;
    // Longer lines stay up a little longer, short quips move along.
    this.dialogue.remain = clamp(4.5 + text.length * 0.032, 5.2, 9.5);
  }

  skipDialogue() {
    if (!this.dialogue.cur && !this.dialogue.queue.length) return;
    this.sound.play('click');
    this.dialogue.cur = null;
    this.dialogue.remain = 0;
    if (this.dialogue.queue.length) this.nextDialogue();
  }

  updateDialogue(dt) {
    if (!this.settings.dialogue) {
      if (this.dialogue.cur || this.dialogue.queue.length) {
        this.dialogue.cur = null;
        this.dialogue.queue = [];
      }
      return;
    }
    if (!this.dialogue.cur) {
      if (this.dialogue.queue.length) this.nextDialogue();
      return;
    }
    this.dialogue.remain -= dt;
    if (this.dialogue.remain <= 0) {
      this.dialogue.cur = null;
      if (this.dialogue.queue.length) this.nextDialogue();
    }
  }

  // =========================================================================
  // Input actions (keyboard taps, touch taps, utility buttons)
  // =========================================================================
  onAction(action) {
    if (!this.sys) return;
    switch (action) {
      case 'nextTarget':
        if (this.mode === 'flight') this.cycleTargets();
        break;
      case 'map':
        if (this.mode === 'flight') this.openMap();
        else if (this.mode === 'map') this.closeOverlay();
        break;
      case 'station':
        if (this.mode === 'flight') {
          if (this.ship.landed) this.openStation();
        } else if (this.mode === 'station') {
          this.closeOverlay();
        } else if (this.mode === 'title') {
          this.sound.unlock();
          this.sound.play('click');
          this.startNewRun();
        }
        break;
      case 'pause':
        if (this.mode === 'flight') this.openPause();
        else if (this.mode === 'pause' || this.mode === 'map' || this.mode === 'station') this.closeOverlay();
        break;
      case 'stab':
        if (this.mode === 'flight' || this.mode === 'station' || this.mode === 'map') {
          this.ship.stabilizer = !this.ship.stabilizer;
          this.sound.play('click');
          this.ui.toast(`STABILIZER ${this.ship.stabilizer ? 'ON' : 'OFF'}`, '', 1500);
        }
        break;
      case 'skip':
        this.skipDialogue();
        break;
      case 'fit':
        if (this.mode !== 'title' && this.mode !== 'end') {
          this.zoomOffset = 0;
          this.sound.play('click');
        }
        break;
      case 'gyro':
        if ((this.mode === 'flight' || this.mode === 'map') && this.stats.gyro) {
          this.ship.gyroActive = !this.ship.gyroActive;
          this.sound.play('click');
          this.ui.toast(`STEADY GYRO ${this.ship.gyroActive ? 'ON' : 'OFF'}`, '', 1700);
        } else if (this.mode !== 'title' && this.mode !== 'end') {
          this.sound.play('deny');
        }
        break;
      case 'tug':
        if (this.mode === 'flight') this.callTug();
        break;
      default:
        break;
    }
  }

  onZoom(delta) {
    if (!delta || this.mode === 'title' || this.mode === 'end') return;
    this.zoomOffset = clamp(this.zoomOffset + delta, -14, 14);
  }

  onPinch(delta) {
    if (!delta || this.mode !== 'flight') return;
    this.zoomOffset = clamp(this.zoomOffset + delta, -14, 14);
  }

  handleHelpToggle() {
    this.toggleHelp();
  }

  // Clicks on DOM buttons rendered by the template and the UI module.
  onClick(target) {
    if (!target || !target.closest) return;
    const begin = target.closest('#btnBegin');
    if (begin) {
      this.sound.unlock();
      this.sound.play('click');
      this.startNewRun();
      return;
    }
    const newRun = target.closest('#btnNewRun');
    if (newRun) {
      this.sound.unlock();
      this.sound.play('click');
      this.startNewRun();
      return;
    }
    const actEl = target.closest('[data-act]');
    if (actEl && actEl.closest('#app')) {
      if (actEl.disabled) return;
      this.sound.unlock();
      this.handleClickAction(actEl.dataset.act, actEl);
      return;
    }
    const placeEl = target.closest('[data-place]');
    if (placeEl && placeEl.closest('#mapList') && this.mode === 'map') {
      this.mapSel = placeEl.dataset.place;
      this.sound.play('click');
      this.ui.renderMap(this);
      return;
    }
    const stEl = target.closest('[data-st]');
    if (stEl && stEl.closest('#stContent') && this.mode === 'station') {
      if (stEl.disabled) return;
      this.handleStationAction(stEl.dataset.st);
    }
  }

  handleClickAction(act, el) {
    switch (act) {
      case 'pause':
        if (this.mode === 'pause') {
          this.sound.play('click');
          this.setMode('flight');
        } else if (this.mode === 'flight') {
          this.openPause();
        } else if (this.mode === 'station' || this.mode === 'map') {
          this.closeOverlay();
        }
        break;
      case 'restart':
        this.sound.play('click');
        this.startNewRun();
        break;
      case 'toggleSound':
        this.toggleSound();
        break;
      case 'toggleDialogue':
        this.toggleDialogue();
        break;
      case 'toggleHelp':
        this.sound.play('click');
        this.toggleHelp();
        break;
      case 'closeOverlay':
        this.closeOverlay();
        break;
      case 'map':
        if (this.mode === 'flight') this.openMap();
        else if (this.mode === 'map') this.closeOverlay();
        break;
      case 'target':
        if (this.mode === 'flight') this.cycleTargets();
        break;
      case 'station':
        if (this.mode === 'flight' && this.ship.landed) this.openStation();
        else if (this.mode === 'station') this.closeOverlay();
        break;
      case 'skip':
        this.skipDialogue();
        break;
      case 'tug':
        if (this.mode === 'flight') this.callTug();
        break;
      case 'fit':
        if (this.mode !== 'title' && this.mode !== 'end') {
          this.zoomOffset = 0;
          this.sound.play('click');
        }
        break;
      case 'gyro':
        this.onAction('gyro');
        break;
      case 'setTarget':
        if (this.mapSel && this.sys.placeById.has(this.mapSel)) {
          this.setTarget(this.mapSel, 'place', { noSound: true });
          this.sound.play('click');
        }
        this.setMode('flight');
        this.ui.updateHud(this);
        break;
      case 'followMain':
        if (this.mainTargetId) {
          this.refreshTargetIds();
          this.setTarget(this.mainTargetId, 'main', { noSound: true });
          this.sound.play('click');
        }
        this.setMode('flight');
        this.ui.updateHud(this);
        break;
      default:
        void el;
        break;
    }
  }

  // =========================================================================
  // Mission progression
  // =========================================================================
  stageRewardToast(mission, reward, finished, opts) {
    if (opts.silent) return;
    if (finished) {
      this.ui.toast(`${mission.title} · +${reward} cr`, 'good', 3600);
    } else {
      this.ui.toast(`Stage cleared · +${reward} cr`, 'good', 2800);
    }
    this.sound.play('chime');
  }

  /** Award and advance one stage of a mission. Returns the credits paid. */
  completeCurrentStage(mission, opts = {}) {
    if (!mission || mission.finished) return 0;
    const st = currentStage(mission);
    const reward = st.reward || 0;
    const wasFinished = false;
    this.credits += reward;
    this.score += reward;
    mission.stage += 1;
    let finished = false;
    let doneLine = null;
    let nextIntro = null;
    if (mission.stage >= mission.stages.length) {
      mission.finished = true;
      finished = true;
      this.runStats.missions += 1;
      doneLine = mission.done || null;
    }
    void wasFinished;

    if (finished) {
      if (mission === this.curMain) {
        if (this.mainIndex + 1 < this.plan.main.length) {
          this.mainIndex += 1;
          this.curMain = instantiateMission(this.plan.main[this.mainIndex]);
          nextIntro = this.curMain.intro || null;
          this.refreshTargetIds();
          if (!opts.fromJump && (this.targetSource === 'main' || !this.targetId)) {
            this.setTarget(this.mainTargetId, 'main', { silent: !!opts.silent, noSound: true });
          }
        } else {
          this.curMain = null;
          this.refreshTargetIds();
        }
      } else if (mission === this.activeSide) {
        this.finishedSideIds.add(mission.id);
        this.activeSide = null;
        this.refreshTargetIds();
        if (!opts.fromJump && this.targetSource === 'side' && this.mainTargetId) {
          this.setTarget(this.mainTargetId, 'main', { silent: !!opts.silent, noSound: true });
        }
      }
    } else {
      this.refreshTargetIds();
      if (!opts.fromJump) {
        if (mission === this.curMain && this.targetSource === 'main' && this.mainTargetId) {
          this.setTarget(this.mainTargetId, 'main', { silent: true, noSound: true });
        }
        if (mission === this.activeSide && this.targetSource === 'side' && this.sideTargetId) {
          this.setTarget(this.sideTargetId, 'side', { silent: true, noSound: true });
        }
      }
    }
    this.refreshTargetIds();
    this.predDirty = true;
    this.predForce = true;

    if (!opts.fromJump) {
      this.stageRewardToast(mission, reward, finished, opts);
      if (doneLine) this.queueDialogue(doneLine);
      if (nextIntro) this.queueDialogue(nextIntro);
    }
    return reward;
  }

  checkStageProgress() {
    if (!this.ship.alive) return;
    let guard = 0;
    while (guard++ < 4) {
      let any = false;
      if (this.curMain && !this.curMain.finished) {
        const st = currentStage(this.curMain);
        if (!st.jump && stageSatisfied(this.sys, this.ship, this.t, st)) {
          this.completeCurrentStage(this.curMain);
          any = true;
          if (!this.ship.alive) break;
        }
      }
      if (this.activeSide && !this.activeSide.finished) {
        const st = currentStage(this.activeSide);
        if (!st.jump && stageSatisfied(this.sys, this.ship, this.t, st)) {
          this.completeCurrentStage(this.activeSide);
          any = true;
          if (!this.ship.alive) break;
        }
      }
      if (!any) break;
    }
    this.refreshTargetIds();
  }

  placeReached(place) {
    if (!place) return false;
    const ship = this.ship;
    if (ship.landed) return ship.landedOn === place.id;
    const b = place.body;
    const st = getBodyState(this.sys, b, this.t, new Map());
    const dx = ship.x - st.pos.x, dy = ship.y - st.pos.y;
    const centerD = Math.hypot(dx, dy);
    const alt = centerD - b.radius;
    if (b.probe) {
      const rvx = ship.vx - st.vel.x, rvy = ship.vy - st.vel.y;
      return alt <= PROBE_REACH && Math.hypot(rvx, rvy) <= PROBE_SPEED;
    }
    if (b.landable || b.dockable) return false;
    // Stars, gas giants and black holes count as visited on a close pass.
    return alt <= Math.max(8, b.radius * 0.12);
  }

  checkTargetReached() {
    if (this.targetSource !== 'place') return;
    const place = this.sys.placeById.get(this.targetId);
    if (!place) return;
    if (!this.placeReached(place)) return;
    const nm = place.name;
    // A reached waypoint hands targeting back to the current main job.
    if (this.mainTargetId) {
      this.ui.toast(`REACHED ${nm} · TARGET → MAIN`, 'good', 2800);
      this.setTarget(this.mainTargetId, 'main', { silent: true, noSound: true });
      this.sound.play('chime');
    }
  }

  performJump() {
    const ship = this.ship;
    if (!ship.alive) return false;
    const gate = ship.landed ? this.sys.placeById.get(ship.landedOn) : null;
    if (!gate || !gate.body.gate) {
      this.sound.play('deny');
      return false;
    }
    let paid = 0;
    let arrivalLine = null;
    let completedJumpJob = false;
    if (this.curMain && !this.curMain.finished) {
      const st = currentStage(this.curMain);
      if (st.jump && st.placeId === gate.id) {
        arrivalLine = this.curMain.done || null;
        paid = this.completeCurrentStage(this.curMain, { fromJump: true, silent: true });
        completedJumpJob = true;
      }
    }
    // Leaving abandons any unfinished local or side work in this system.
    this.sound.play('jump');
    this.ui.showJumpFlash();
    this.sysIndex += 1;
    this.t = 0;
    this.simAcc = 0;
    this.setupUniverse(this.sysIndex);
    this.mainIndex = 0;
    this.curMain = instantiateMission(this.plan.main[0]);
    this.activeSide = null;
    this.finishedSideIds = new Set();
    const gateBody = this.arrivalGateBody();
    const gs = getBodyState(this.sys, gateBody, 0, new Map());
    const ang = (gs.pos.x === 0 && gs.pos.y === 0) ? 0 : Math.atan2(gs.pos.y, gs.pos.x);
    attachToBody(ship, this.sys, gateBody, 0, ang, true);
    ship.power = 0;
    ship.engineFiring = false;
    ship.angVel = 0;
    ship.angVel = 0;
    ship.rcsCmd = 0;
    ship.rcsL = 0;
    ship.rcsR = 0;
    ship.rcsFiring = 0;
    ship.fuelFlowNow = 0;
    ship.hazardAcc = 0;
    ship.heatExposure = 0;
    ship.radExposure = 0;
    ship.hazardLabel = '';
    ship.departedFrom = null;
    ship.liftoff = false;
    this.stats = shipStats(ship);
    this.runStats.jumps += 1;

    this.targetSource = 'main';
    this.targetId = missionTarget(this.curMain);
    this.mainTargetId = this.targetId;
    this.sideTargetId = null;
    this.zoomOffset = 0;
    this.showSystem = false;
    this.warping = false;
    this.mapSel = null;
    this.stationPlaceId = null;
    this.tugAvailable = false;
    this.fuelZeroAt = null;
    this.tugLineShown = false;
    this.targetPulse = 0.8;
    this.refPulse = { t: 99 };
    this.refTweenInit = false;
    this.lastRefId = null;
    this.dialogue.queue = [];
    this.dialogue.cur = null;
    this.dialogue.remain = 0;
    this.pred = null;
    this.predDirty = true;
    this.predForce = true;
    this.lastPredAt = -99;
    this.camSnap = true;
    this.screen = 'play';

    this.refreshTargetIds();
    this.refreshDerived(0, false, true);
    this.computePrediction();
    this.updateCamera(0);
    this.setMode('flight', { force: true });

    if (paid > 0) {
      this.ui.toast(`JUMP COMPLETE · +${paid} cr`, 'good', 3600);
    } else if (!completedJumpJob) {
      this.ui.toast('JUMP COMPLETE · local jobs left behind', 'warn', 3200);
    } else {
      this.ui.toast('JUMP COMPLETE', 'good', 2800);
    }
    const nextName = this.sys.name;
    this.queueDialogue(`Welcome to ${nextName}. ${this.curMain ? this.curMain.intro : ''}`.trim());
    if (arrivalLine && arrivalLine !== this.curMain?.intro) this.queueDialogue(arrivalLine);
    this.ui.updateHud(this);
    this.ui.updateMessages(this);
    return true;
  }

  // =========================================================================
  // Station transactions
  // =========================================================================
  handleStationAction(str) {
    if (this.mode !== 'station' || !this.stationPlaceId) return;
    const place = this.sys.placeById.get(this.stationPlaceId);
    if (!place) return;
    const ship = this.ship;
    const stats = this.stats;
    const parts = String(str || '').split(':');
    const kind = parts[0];
    const arg = parts.slice(1).join(':');
    let ok = false;

    if (kind === 'fuel') {
      const need = Math.max(0, stats.fuelMax - ship.fuel);
      if (need > 0.04 && this.credits >= 1) {
        let add = arg === 'full' ? need : Math.min(Number(arg) || 10, need);
        add = Math.min(add, need);
        let cost = Math.ceil(add - 1e-6);
        if (cost > this.credits + 1e-6) {
          add = Math.max(0, Math.min(add, Math.floor(this.credits)));
          cost = add;
        }
        if (add > 0.001 && cost <= this.credits + 1e-6) {
          ship.fuel = Math.min(stats.fuelMax, ship.fuel + add);
          this.credits = Math.max(0, this.credits - cost);
          ok = true;
        }
      }
      if (ok) this.sound.play('buy'); else this.sound.play('deny');
    } else if (kind === 'repair') {
      const need = Math.max(0, stats.hullMax - ship.hull);
      if (need > 0.04 && this.credits >= 1.5) {
        let hp = arg === 'full' ? need : Math.min(25, need);
        hp = Math.min(hp, need);
        let cost = Math.ceil(hp * 1.5 - 1e-6);
        if (cost > this.credits + 1e-6) {
          hp = Math.min(hp, this.credits / 1.5);
          hp = Math.floor(hp * 10) / 10; // tenths of a hull point
          cost = Math.ceil(hp * 1.5 - 1e-6);
          while (cost > this.credits + 1e-6 && hp > 0) {
            hp = Math.max(0, hp - 0.1);
            cost = Math.ceil(hp * 1.5 - 1e-6);
          }
        }
        if (hp > 0.04) {
          ship.hull = Math.min(stats.hullMax, ship.hull + hp);
          this.credits = Math.max(0, this.credits - cost);
          ok = true;
        }
      }
      if (ok) this.sound.play('buy'); else this.sound.play('deny');
    } else if (kind === 'upgBuy') {
      if (!UPGRADE_BY_ID[arg] || !place.yard) {
        this.sound.play('deny');
      } else {
        const lv = ship.upgrades[arg] || 0;
        const price = upgradePrice(arg, lv);
        if (price != null && this.credits >= price) {
          this.credits -= price;
          ship.upgrades[arg] = lv + 1;
          if (arg === 'hull') {
            this.stats = shipStats(ship);
            ship.hull = Math.min(this.stats.hullMax, ship.hull + 35);
          }
          this.stats = shipStats(ship);
          ship.fuel = Math.min(ship.fuel, this.stats.fuelMax);
          ship.hull = Math.min(ship.hull, this.stats.hullMax);
          if (arg === 'gyro' && ship.upgrades.gyro <= 0) ship.gyroActive = false;
          ok = true;
          this.sound.play('buy');
        } else {
          this.sound.play('deny');
        }
      }
    } else if (kind === 'upgSell') {
      if (!UPGRADE_BY_ID[arg] || !place.yard) {
        this.sound.play('deny');
      } else {
        const lv = ship.upgrades[arg] || 0;
        if (lv > 0) {
          const refund = sellRefund(arg, lv);
          ship.upgrades[arg] = lv - 1;
          this.credits += refund;
          this.stats = shipStats(ship);
          ship.fuel = Math.min(ship.fuel, this.stats.fuelMax);
          ship.hull = Math.min(ship.hull, this.stats.hullMax);
          if (arg === 'gyro' && ship.upgrades.gyro <= 0) ship.gyroActive = false;
          ok = true;
          this.sound.play('sell');
        } else {
          this.sound.play('deny');
        }
      }
    } else if (kind === 'acceptSide') {
      const def = this.plan && this.plan.contracts ? this.plan.contracts.find((c) => c.id === arg) : null;
      if (def && !this.activeSide && !this.finishedSideIds.has(arg)) {
        const m = instantiateMission(def);
        m.accepted = true;
        this.activeSide = m;
        this.refreshTargetIds();
        this.setTarget(missionTarget(m), 'side', { silent: true, noSound: true });
        this.queueDialogue(m.intro || '');
        ok = true;
        this.sound.play('click');
      } else {
        this.sound.play('deny');
      }
    } else if (kind === 'jump') {
      ok = this.performJump();
      if (!ok) return;
    }

    if (this.mode === 'station') {
      this.stats = shipStats(ship);
      this.ui.renderStation(this);
    }
    void ok;
  }

  // =========================================================================
  // Tug rescue (out of fuel is a setback, never a run end)
  // =========================================================================
  updateTug(dt) {
    const ship = this.ship;
    if (!ship.alive) {
      this.tugAvailable = false;
      return;
    }
    if (ship.fuel <= 0.001) {
      if (this.fuelZeroAt == null) {
        this.fuelZeroAt = this.now;
        this.tugLineShown = false;
      }
      if (!this.tugAvailable && this.now - this.fuelZeroAt >= FUEL_TUG_DELAY) {
        this.tugAvailable = true;
        if (!this.tugLineShown) {
          this.tugLineShown = true;
          this.sound.play('alarm');
          this.queueDialogue('Tank is dry. RCS still answers, so we are not dead yet. Call a tug when you are ready — it takes a third of our credits and drops us at the nearest pad with twenty units.');
        }
      }
    } else {
      this.fuelZeroAt = null;
      this.tugLineShown = false;
      this.tugAvailable = false;
    }
    void dt;
  }

  callTug() {
    if (this.mode !== 'flight' || !this.tugAvailable || !this.ship.alive) {
      this.sound.play('deny');
      return false;
    }
    const ship = this.ship;
    const sys = this.sys;
    const fee = Math.floor(Math.max(0, this.credits) * TUG_FEE + 1e-6);
    this.credits = Math.max(0, this.credits - fee);
    let place = null;

    if (ship.landed) {
      place = sys.placeById.get(ship.landedOn) || null;
      this.stats = shipStats(ship);
      ship.fuel = Math.min(this.stats.fuelMax, Math.max(ship.fuel, TUG_FUEL));
    } else {
      // Nearest place that can sell fuel or repair.
      let bestD = Infinity;
      const cache = new Map();
      for (const pl of sys.places) {
        const b = pl.body;
        if (!(b.landable || b.dockable)) continue;
        const bs = getBodyState(sys, b, this.t, cache);
        const d = Math.hypot(ship.x - bs.pos.x, ship.y - bs.pos.y) - b.radius;
        if (d < bestD) { bestD = d; place = pl; }
      }
      if (!place) return false;
      const b = place.body;
      const bs = getBodyState(sys, b, this.t, new Map());
      const ang = Math.atan2(ship.y - bs.pos.y, ship.x - bs.pos.x);
      attachToBody(ship, sys, b, this.t, ang, !b.landable);
      ship.power = 0;
      ship.engineFiring = false;
      ship.angVel = 0;
      ship.rcsCmd = 0;
      ship.rcsL = 0;
      ship.rcsR = 0;
      ship.rcsFiring = 0;
      ship.fuelFlowNow = 0;
      ship.departedFrom = null;
      ship.liftoff = false;
      this.stats = shipStats(ship);
      ship.fuel = Math.min(this.stats.fuelMax, TUG_FUEL);
    }

    this.runStats.tugs += 1;
    this.tugAvailable = false;
    this.fuelZeroAt = null;
    this.tugLineShown = false;
    this.predDirty = true;
    this.predForce = true;
    this.lastRefId = null;
    this.refTweenInit = false;
    this.camSnap = true;
    this.sound.play('tug');
    const nm = place ? place.name : 'the nearest pad';
    this.ui.toast(`TUG RESCUE → ${nm} · −${fee} cr · +${TUG_FUEL} fuel`, 'warn', 4200);
    this.queueDialogue(`Distress call answered. The tug dropped us at ${nm} with twenty units in the tank and a lighter wallet. No lecture.`);
    this.refreshDerived(0, false, true);
    this.computePrediction();
    this.updateCamera(0);
    this.ui.updateHud(this);
    this.ui.updateMessages(this);
    return true;
  }

  // =========================================================================
  // Simulation
  // =========================================================================
  currentInputFlags() {
    const input = this.input;
    return {
      turnLeft: !!(input && input.isDown('turnLeft')),
      turnRight: !!(input && input.isDown('turnRight')),
      prograde: !!(input && input.isDown('prograde')),
      retrograde: !!(input && input.isDown('retrograde')),
      engine: !!(input && input.isDown('engine')),
      gyroActive: !!this.ship.gyroActive,
    };
  }

  stepFlight(dt) {
    const ship = this.ship;
    const input = this.input;
    if (!ship || !ship.alive) return;

    // Time warp only runs while W is held and the ship is flying; it scales
    // simulation time, never thrust, gravity, fuel flow or RCS authority.
    const wantWarp = !!(input && input.isDown('warp')) && !ship.landed;
    if (wantWarp && !this.warping) this.sound.play('warp');
    this.warping = wantWarp;
    const mult = this.warping ? this.stats.warp : 1;

    this.simAcc = Math.min(this.simAcc + dt * mult, SIM_H * 48);
    const flags = this.currentInputFlags();
    let guard = 0;
    const events = [];
    // Bound the number of steps per rendered frame so a slow frame cannot
    // spiral; 0.1 s × 6 / 0.05 = 12 steps, so 24 leaves generous headroom.
    while (this.simAcc >= SIM_H - 1e-9 && guard++ < 24) {
      this.simAcc -= SIM_H;
      events.length = 0;
      stepShip(ship, this.sys, this.t, SIM_H, flags, events);
      this.t += SIM_H;
      if (events.length) {
        this.handleShipEvents(events);
        if (!ship.alive) {
          this.simAcc = 0;
          return;
        }
      }
    }
    if (guard >= 24) this.simAcc = 0;

    this.checkStageProgress();
  }

  handleShipEvents(events) {
    const ship = this.ship;
    for (const ev of events) {
      switch (ev.type) {
        case 'liftoff':
          this.sound.play('liftoff');
          this.predDirty = true;
          this.predForce = true;
          break;
        case 'settled':
          this.sound.play('dock');
          this.ui.toast('Settled back on the pad', '', 2200);
          this.predDirty = true;
          this.predForce = true;
          break;
        case 'landed':
        case 'docked': {
          const place = this.sys.placeById.get(ev.bodyId);
          const nm = place ? place.name : 'the surface';
          const docked = ev.type === 'docked';
          this.runStats[docked ? 'docks' : 'landings'] += 1;
          if (ev.verdict === 'safe') {
            this.sound.play('dock');
            this.ui.toast(`${docked ? 'DOCKED' : 'TOUCHDOWN'} · ${nm}`, 'good', 2800);
          } else {
            this.sound.play('rough');
            this.ui.toast(`${docked ? 'HARD DOCKING' : 'ROUGH LANDING'} · ${nm} · −${ev.damage} hull`, 'warn', 3800);
          }
          this.predDirty = true;
          this.predForce = true;
          break;
        }
        case 'damage': {
          const b = ev.bodyId ? this.sys.bodyById.get(ev.bodyId) : null;
          const nm = b ? b.name : 'debris';
          this.sound.play('rough');
          this.ui.toast(`${ev.label || 'IMPACT'} · ${nm} · −${ev.amount} hull`, 'warn', 3200);
          this.predDirty = true;
          this.predForce = true;
          break;
        }
        case 'hazard': {
          this.sound.play('alarm');
          if (this.now - this.hazardToastAt > 2.6) {
            this.hazardToastAt = this.now;
            this.ui.toast(`${ev.label} · hull −${ev.amount} · get clear`, 'warn', 2400);
          }
          break;
        }
        case 'destroyed':
          this.handleRunEnd(ev);
          return;
        default:
          break;
      }
    }
  }

  handleRunEnd(ev = {}) {
    const ship = this.ship;
    const sys = this.sys;
    const b = ev.bodyId ? sys.bodyById.get(ev.bodyId) : null;
    const reason = ev.reason || '';
    let cause = '';
    if (reason === 'star') {
      cause = `Consumed by ${b ? b.name : 'a star'} — hull lost to heat and gravity`;
    } else if (reason === 'debris' || (b && b.debris)) {
      cause = `Struck debris in ${sys.name} at ${fmt(ev.speed || 0, 2)} km/s`;
    } else if (reason === 'impact') {
      cause = `Impacted ${b ? b.name : 'a body'} at ${fmt(ev.speed || 0, 2)} km/s — ${ev.label || 'FATAL IMPACT'}`;
    } else if (reason.includes('heat') && reason.includes('rad')) {
      cause = 'Hull breached by heat and radiation';
    } else if (reason.includes('heat')) {
      cause = 'Hull breached inside a stellar heat zone';
    } else if (reason.includes('rad')) {
      cause = 'Hull breached inside a radiation belt';
    } else {
      cause = ev.label ? `${ev.label} · hull lost` : 'Hull lost';
    }
    const newBest = this.score > this.best + 1e-6;
    if (newBest) this.best = Math.round(this.score);
    if (newBest) storageSet(BEST_KEY, this.best);

    this.warping = false;
    this.tugAvailable = false;
    this.showSystem = false;
    this.dialogue.queue = [];
    this.dialogue.cur = null;
    this.dialogue.remain = 0;
    this.endInfo = {
      title: 'Kestrel Lost',
      cause,
      score: Math.round(this.score),
      best: Math.round(this.best),
      newBest,
      stats: [
        { value: String(this.sysIndex + 1), label: 'Systems' },
        { value: String(this.runStats.jumps), label: 'Jumps' },
        { value: String(this.runStats.missions), label: 'Jobs done' },
        { value: String(this.runStats.landings + this.runStats.docks), label: 'Touchdowns' },
        { value: String(Math.floor(this.credits)), label: 'Credits held' },
        { value: fmtTime(this.runStats.time), label: 'Flight time' },
      ],
    };
    this.sound.play('bad');
    this.setMode('end');
  }

  // =========================================================================
  // Derived frame state: reference frame, HUD telemetry, target info
  // =========================================================================
  refreshDerived(dt, allowRefEvents = false, snap = false) {
    if (!this.sys || !this.ship) return;
    const ship = this.ship;
    const sys = this.sys;
    const t = this.t;
    this.stats = shipStats(ship);
    this.refreshTargetIds();
    if (!this.targetId || !sys.placeById.has(this.targetId)) {
      if (this.mainTargetId) {
        this.targetId = this.mainTargetId; this.targetSource = 'main';
      } else if (this.sideTargetId) {
        this.targetId = this.sideTargetId; this.targetSource = 'side';
      } else {
        const fallback = sys.startPlace || sys.places[0];
        if (fallback) { this.targetId = fallback.id; this.targetSource = 'place'; }
      }
    }

    const cache = new Map();
    const ref = localReference(sys, ship.x, ship.y, t, cache);
    this.ref = ref;
    const near = nearestBody(sys, ship.x, ship.y, t, cache);
    this.nearestState = near;

    // ---- Secondary guidance readouts: strongest gravity nearby ----
    const rb = ref.body;
    const rx = ship.x - ref.state.pos.x;
    const ry = ship.y - ref.state.pos.y;
    const rvx = ship.vx - ref.state.vel.x;
    const rvy = ship.vy - ref.state.vel.y;
    const rr = Math.hypot(rx, ry);
    const refAltTarget = ship.landed ? 0 : Math.max(0, rr - (rb.radius || 0));
    const refSpeedTarget = Math.hypot(rvx, rvy);
    const refVsTarget = rr > 1e-9 ? (rvx * rx + rvy * ry) / rr : 0;

    if (snap || !this.refTweenInit) {
      this.refAlt = refAltTarget;
      this.refSpeed = refSpeedTarget;
      this.refVs = refVsTarget;
      this.refTweenInit = true;
    } else {
      const k = 1 - Math.exp(-Math.max(0, dt) * 9);
      this.refAlt += (refAltTarget - this.refAlt) * k;
      this.refSpeed += (refSpeedTarget - this.refSpeed) * k;
      this.refVs += (refVsTarget - this.refVs) * k;
    }

    // Osculating orbit around the reference body.
    if (ship.landed || !rb || !(rb.mu > 0)) {
      this.orbitInfo = null;
    } else {
      this.orbitInfo = orbitElements(rx, ry, rvx, rvy, rb.mu);
    }

    // Reference change feedback (toast + ring pulse + readout tween).
    const newRefId = rb ? rb.id : null;
    if (allowRefEvents && this.lastRefId !== null && newRefId !== this.lastRefId) {
      this.refPulse = { t: 0 };
      this.ui.pulseRefTag();
      this.ui.toast(`LOCAL FRAME → ${rb.name}`, 'warn', 2500);
      // Readouts tween from the old reference's numbers to the new ones.
    }
    this.lastRefId = newRefId;
    if (this.refPulse.t < 5) this.refPulse.t += dt;

    // ---- Target & main-job info for markers / edge arrows ----
    const targetPlace = sys.placeById.get(this.targetId);
    this.targetInfo = targetPlace
      ? this.makePlaceInfo(targetPlace, getBodyState(sys, targetPlace.body, t, cache), ship)
      : null;
    const mainPlace = this.mainTargetId ? sys.placeById.get(this.mainTargetId) : null;
    this.mainInfo = mainPlace
      ? this.makePlaceInfo(mainPlace, getBodyState(sys, mainPlace.body, t, cache), ship)
      : null;

    // ---- Contextual hint above the condition bar ----
    this.hint = this.computeHint();
  }

  makePlaceInfo(place, bs, ship) {
    const b = place.body;
    const dx = bs.pos.x - ship.x;
    const dy = bs.pos.y - ship.y;
    const centerD = Math.hypot(dx, dy);
    const landedHere = ship.landed && ship.landedOn === place.id;
    const dist = landedHere ? 0 : Math.max(0, centerD - b.radius);
    const rvx = ship.vx - bs.vel.x;
    const rvy = ship.vy - bs.vel.y;
    let approach = 0;
    if (centerD > 1e-6) approach = (rvx * dx + rvy * dy) / centerD;
    let approachText;
    if (landedHere) approachText = 'LANDED';
    else if (Math.abs(approach) < 0.005) approachText = 'MATCHED';
    else if (approach > 0) approachText = `CLOSE ${approach.toFixed(2)} km/s`;
    else approachText = `OPEN ${Math.abs(approach).toFixed(2)} km/s`;
    const mi = massInfo(b);
    const massText = mi.mu > 0 ? `MASS μ ${Math.round(mi.mu)} · ${mi.pips}/5` : 'MASS —';
    return {
      id: place.id,
      x: bs.pos.x, y: bs.pos.y,
      radius: b.radius,
      dist,
      approach,
      approachText,
      massText,
      name: place.name,
    };
  }

  computeHint() {
    const ship = this.ship;
    const sys = this.sys;
    if (!ship || !ship.alive) return '';
    if (this.mode !== 'flight') return '';
    const near = this.nearestState;
    const targetPlace = sys.placeById.get(this.targetId);
    if (ship.landed) {
      if (ship.fuel <= 0.001) return this.isTouch ? 'NO FUEL · STATION (buy or call tug)' : 'NO FUEL · ENTER opens the station · R calls a tug';
      return '';
    }
    if (ship.fuel <= 0.001) {
      return this.tugAvailable
        ? (this.isTouch ? 'TUG READY · tap the rescue button' : 'TUG READY · press R or tap the rescue button')
        : 'FUEL EMPTY · RCS still answers · standby for tug';
    }
    if (ship.heatExposure > 0.15 || ship.radExposure > 0.15) {
      if (ship.hazardLabel) return `${ship.hazardLabel} ZONE · climb out before the hull gives`;
    }
    if (ship.fuel / this.stats.fuelMax < 0.18) {
      const pct = Math.round((ship.fuel / this.stats.fuelMax) * 100);
      return `FUEL LOW ${pct}% · find a pad or dock`;
    }
    // Rendezvous coaching when the target job asks for a velocity match.
    if (targetPlace && targetPlace.body.probe && this.targetInfo) {
      const st = this.targetId === this.mainTargetId && this.curMain ? currentStage(this.curMain)
        : this.targetId === this.sideTargetId && this.activeSide ? currentStage(this.activeSide) : null;
      if (st && st.mode === 'rendezvous' && this.targetInfo.dist < 80) {
        return `MATCH VELOCITY under ${PROBE_SPEED.toFixed(1)} km/s within ${PROBE_REACH} km`;
      }
    }
    if (this.runStats.time < 11 && this.sysIndex === 0) {
      return this.isTouch
        ? 'Hold ENGINE to lift off · PRO / RETRO to steer burns · WARP (hold)'
        : 'Hold SPACE to lift off · ↑ prograde · W warp (hold)';
    }
    void near;
    return '';
  }

  // =========================================================================
  // Prediction
  // =========================================================================
  computePrediction() {
    if (!this.sys || !this.ship) return;
    const tp = this.sys.placeById.get(this.targetId);
    const pred = predictCoast(this.sys, this.ship, {
      now: this.t,
      horizon: HORIZON,
      step: SIM_H,
      stats: this.stats,
      shipRadius: SHIP_RADIUS,
      targetBody: tp ? tp.body : null,
      markTimes: MARK_TIMES,
    });
    pred.startT = this.t;
    this.pred = pred;
    this.lastPredAt = this.now;
    this.predDirty = false;
    this.predForce = false;
  }

  syncPrediction(dt) {
    const input = this.input;
    const ship = this.ship;
    const controlsActive = !!(input && (
      input.isDown('engine') || input.isDown('turnLeft') || input.isDown('turnRight')
      || input.isDown('prograde') || input.isDown('retrograde')
    )) || ship.engineFiring || Math.abs(ship.angVel) > 0.01;
    if (controlsActive) this.predDirty = true;
    // Recompute on any state/target change; otherwise refresh regularly so the
    // amber coast path stays glued to the ship even while coasting or warping.
    const interval = controlsActive ? 0.03 : (this.sys.bodies.length <= 16 ? 0 : 0.06);
    const due = this.now - this.lastPredAt >= interval - 1e-6;
    if (this.predForce || (this.predDirty && (controlsActive || this.now - this.lastPredAt >= 0.01)) || due) {
      this.computePrediction();
    }
    void dt;
  }

  // =========================================================================
  // Viewport, camera & inset
  // =========================================================================
  setViewport(w, h, dpr) {
    this.view.w = Math.max(1, w);
    this.view.h = Math.max(1, h);
    this.view.dpr = dpr || 1;
    this.touchH = this.isTouch ? ((w > h && h <= 500) ? 112 : 168) : 0;
    let x0, y0, x1, y1;
    if (this.isTouch) {
      if (w > h && h <= 500) {
        x0 = 10; x1 = w - 10; y0 = 44; y1 = h - this.touchH - 44;
      } else {
        x0 = 8; x1 = w - 8; y0 = 80; y1 = h - this.touchH - 58;
      }
    } else {
      x0 = 64; x1 = w - 64; y0 = 88; y1 = h - 102;
    }
    if (x1 < x0 + 90) x1 = x0 + 90;
    if (y1 < y0 + 90) y1 = y0 + 90;
    const safe = { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
    this.view.safe = safe;
    this.view.px.x = (x0 + x1) / 2;
    this.view.px.y = (y0 + y1) / 2;
    this.camSnap = true;
  }

  desiredCamera() {
    const sys = this.sys;
    const ship = this.ship;
    const safe = this.view.safe;
    const minSide = Math.min(safe.w, safe.h);
    const t = this.t;

    // Whole-system chart (title backdrop, or V held).
    if (!sys) return { x: 0, y: 0, scale: 1 };
    if (this.screen === 'title' || this.mode === 'end' || this.showSystem) {
      const extent = Math.max(60, sys.extent || 200);
      const span = extent * 2 * 1.07;
      return { x: 0, y: 0, scale: Math.max(1e-6, minSide / span) };
    }
    if (!ship) return { x: 0, y: 0, scale: 1 };

    const cache = new Map();

    // Close view when sitting on a world or dock.
    if (ship.landed) {
      const body = sys.bodyById.get(ship.landedOn) || (this.nearestState && this.nearestState.body);
      if (body) {
        const bs = getBodyState(sys, body, t, cache);
        const R = body.radius || 4;
        const span = Math.max(46, 2.2 * R);
        const dx = bs.pos.x - ship.x, dy = bs.pos.y - ship.y;
        const d = Math.hypot(dx, dy) || 1;
        const shift = R * 0.2;
        return {
          x: ship.x + (dx / d) * shift,
          y: ship.y + (dy / d) * shift,
          scale: Math.min(safe.w, minSide) / span,
        };
      }
    }

    // Close view while landing or heading for an impact.
    const pred = this.pred;
    const near = this.nearestState;
    let closeBody = null;
    if (pred && pred.impact && pred.impact.t <= 8 && !ship.landed) {
      const ib = pred.impact.body;
      if (ib && (ib.landable || ib.dockable || ib.kind === 'asteroid' || pred.impact.t <= 3)) closeBody = ib;
    }
    if (!closeBody && near && near.body && (near.body.landable || near.body.dockable)) {
      const alt = near.altitude;
      const closeAlt = Math.max(16, near.body.radius * 0.42);
      // Descending or hovering just above a pad — not climbing away from it.
      if (alt < closeAlt && this.refVs < 0.3) closeBody = near.body;
    }
    if (closeBody) {
      const bs = (near && near.body === closeBody) ? near.state : getBodyState(sys, closeBody, t, cache);
      const R = closeBody.radius || 4;
      const dx = bs.pos.x - ship.x, dy = bs.pos.y - ship.y;
      const d = Math.hypot(dx, dy);
      const span = Math.max(46, 2.2 * R, 2.2 * d);
      return {
        x: ship.x + dx * 0.38,
        y: ship.y + dy * 0.38,
        scale: Math.min(safe.w, minSide) / span,
      };
    }

    // Auto frame ship + current target.
    const tp = sys.placeById.get(this.targetId);
    if (tp) {
      const bs = getBodyState(sys, tp.body, t, cache);
      const R = tp.body.radius || 1;
      const extra = this.isTouch ? 16 : 28;
      const wx = Math.abs(bs.pos.x - ship.x) + R * 2 + extra;
      const wy = Math.abs(bs.pos.y - ship.y) + R * 2 + extra;
      const scale = Math.min(safe.w / Math.max(wx, 1e-3), safe.h / Math.max(wy, 1e-3));
      return {
        x: (ship.x + bs.pos.x) * 0.5,
        y: (ship.y + bs.pos.y) * 0.5,
        scale: Math.max(1e-6, scale),
      };
    }
    // Fallback: keep the ship centred.
    return { x: ship.x, y: ship.y, scale: Math.max(1e-6, minSide / 80) };
  }

  updateCamera(dt) {
    if (!this.sys) return;
    if (this.screen === 'end') {
      // Freeze the shot behind the end panel.
      return;
    }
    const des = this.desiredCamera();
    let scale = des.scale;
    if (this.mode !== 'title' && !this.showSystem) scale *= Math.pow(2, this.zoomOffset);
    scale = Math.max(1e-6, scale);

    if (this.camSnap || !Number.isFinite(this.cam.scale) || this.cam.scale <= 0) {
      this.cam.x = des.x; this.cam.y = des.y; this.cam.scale = scale;
      this.camSnap = false;
    } else {
      const kPos = 1 - Math.exp(-Math.max(0, dt) / 0.24);
      const kSc = 1 - Math.exp(-Math.max(0, dt) / 0.30);
      this.cam.x += (des.x - this.cam.x) * kPos;
      this.cam.y += (des.y - this.cam.y) * kPos;
      const ls = Math.log(this.cam.scale) + (Math.log(scale) - Math.log(this.cam.scale)) * kSc;
      this.cam.scale = Math.exp(ls);
    }

    // The Kestrel never leaves the visible play area.
    if (this.screen === 'play' && this.ship && !this.showSystem) {
      const ship = this.ship;
      const safe = this.view.safe;
      const sc = this.cam.scale;
      const m = this.isTouch ? 14 : 26;
      const sx = this.view.px.x + (ship.x - this.cam.x) * sc;
      const sy = this.view.px.y - (ship.y - this.cam.y) * sc;
      const minX = safe.x0 + m, maxX = safe.x1 - m;
      const minY = safe.y0 + m, maxY = safe.y1 - m;
      if (sx < minX) this.cam.x -= (minX - sx) / sc;
      else if (sx > maxX) this.cam.x += (sx - maxX) / sc;
      if (sy < minY) this.cam.y += (minY - sy) / sc;
      else if (sy > maxY) this.cam.y -= (sy - maxY) / sc;
    }
    this.updateInsetRect();
  }

  updateInsetRect() {
    const w = this.view.w, h = this.view.h;
    const apparent = 2.65 * this.cam.scale;
    const visible = this.screen === 'play' && Number.isFinite(apparent) && apparent < 30;
    this.inset.visible = visible;
    if (!visible) return;
    let size, x, y;
    if (this.isTouch) {
      size = Math.round(clamp(Math.min(w, h) * 0.24, 84, 108));
      if (w > h && h <= 500) { x = w - size - 8; y = 46; }
      else { x = w - size - 8; y = 148; }
    } else {
      size = Math.round(clamp(Math.min(w, h) * 0.16, 110, 172));
      x = w - size - 22;
      y = h - size - 22;
    }
    this.inset.rect = { x, y, w: size, h: size };
  }

  // =========================================================================
  // Per-frame update
  // =========================================================================
  update(dt) {
    if (!(dt > 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    this.now += dt;

    // Keyboard zoom keys are hold controls.
    if (this.input && this.mode === 'flight') {
      let z = 0;
      if (this.input.isDown('zoomIn')) z += 1;
      if (this.input.isDown('zoomOut')) z -= 1;
      if (z !== 0) this.zoomOffset = clamp(this.zoomOffset + z * 1.35 * dt, -14, 14);
    }

    const ship = this.ship;
    this.warping = false;

    if (this.mode === 'title') {
      // Slow ambient motion in the title's background sky.
      this.t += dt;
      this.showSystem = false;
      this.refreshDerived(dt, false, false);
      this.updateCamera(dt);
      this.sound.update(dt, { ship: null, warping: false });
      if (this.ui) this.ui.updateMessages(this);
      return;
    }

    if (this.mode === 'end') {
      this.sound.update(dt, { ship: null, warping: false });
      return;
    }

    if (this.mode === 'flight') {
      this.runStats.time += dt;
      this.showSystem = !!(this.input && this.input.isDown('showSystem'));
      this.stepFlight(dt);
      if (!ship.alive) {
        this.sound.update(dt, { ship, warping: false });
        return;
      }
      this.updateTug(dt);
      this.updateDialogue(dt);
      if (this.targetPulse > 0) this.targetPulse = Math.max(0, this.targetPulse - dt);
      this.checkTargetReached();
      this.refreshDerived(dt, true, false);
      this.syncPrediction(dt);
      this.updateCamera(dt);
      if (this.refTarget !== undefined) { /* no-op, keeps shape stable */ }

      if (ship.rcsCmd && Math.abs(ship.rcsCmd) > 0.05) this.sound.rcs(ship.rcsCmd);
      // Imminent danger cues only (alarms stay quiet for distant contacts).
      if (this.pred && this.pred.impact && this.pred.impact.t <= 3 && this.pred.impact.verdict === 'fatal') {
        this.sound.play('alarm');
      }
      this.sound.update(dt, { ship, warping: this.warping });
      this.ui.updateHud(this);
      this.ui.updateMessages(this);
      return;
    }

    // Map / station / pause: simulation and dialogue are frozen. The world is
    // still drawn underneath the overlay.
    this.showSystem = false;
    this.sound.update(dt, { ship, warping: false });
    this.ui.updateMessages(this);
  }

  render() {
    if (this.renderer) this.renderer.render(this);
    if (this.mode === 'map' && this.renderer) this.renderer.drawMap(this, this.mapSel);
  }

  // =========================================================================
  // Test / diagnostics hook helpers (also handy from the console)
  // =========================================================================
  debugLandAt(placeId, docked) {
    const place = this.sys.placeById.get(placeId);
    if (!place) return false;
    const b = place.body;
    const bs = getBodyState(this.sys, b, this.t, new Map());
    const ang = (bs.pos.x === 0 && bs.pos.y === 0) ? 0 : Math.atan2(bs.pos.y, bs.pos.x);
    attachToBody(this.ship, this.sys, b, this.t, ang, docked != null ? !!docked : !b.landable);
    this.ship.alive = true;
    this.predDirty = true; this.predForce = true;
    this.lastRefId = null; this.refTweenInit = false;
    this.camSnap = true;
    this.refreshDerived(0, false, true);
    if (this.mode === 'flight') {
      this.checkStageProgress();
      this.refreshTargetIds();
      this.refreshDerived(0, false, true);
      this.computePrediction();
      this.updateCamera(0);
      this.ui.updateHud(this);
    }
    return true;
  }
}
