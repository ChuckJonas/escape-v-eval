/**
 * Escape-V main game state coordinator, fixed-timestep loop,
 * automatic camera/zoom framing, interstellar transitions, and persistence.
 */

import {
  BODY_KIND,
  FIXED_DT,
  MAX_ACCUM_REAL_DT,
  SHIP_BASE,
  STORAGE_KEYS,
  TIME_WARP_FACTOR,
  VIEW_CONFIG,
} from './constants.js';
import { clamp, damp, hypot, lerp, wrapAngle } from './math.js';
import { evaluateSystemBodies, generateStarSystem, getSectorMeta } from './universe.js';
import { createInitialShip, predictTrajectory, stepPhysicsTick } from './physics.js';
import {
  STORY_LINES,
  createStarterMission,
  evaluateMissionProgress,
  generateMissionForSystem,
  generateSideContracts,
  resetMissionSeq,
} from './missions.js';
import {
  MAX_UPGRADE_SLOTS,
  computeShipSpecs,
  getInstalledSlotCount,
  getUpgradeNextCost,
  getUpgradeSellRefund,
} from './upgrades.js';
import { SoundEngine } from './audio.js';
import { InputManager } from './input.js';
import { Renderer, resolveTargetWorldState } from './renderer.js';
import { UIManager } from './ui.js';

export class EscapeVGame {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new Renderer(canvas);
    this.settings = this._loadSettings();
    this.bestScore = this._loadBestScore();
    this.sound = new SoundEngine(this.settings.soundEnabled);

    this.activeModal = null; // null | 'map' | 'station' | 'pause' | 'runEnd'
    this.paused = false;

    this.dialogueQueue = [];
    this.dialogueTimer = 0;

    this.ui = new UIManager({
      onNextTarget: () => this.cycleNextTarget(),
      onToggleTargetsMenu: () => this.toggleMapModal(),
      onTogglePause: () => this.togglePauseModal(),
      onEscape: () => this.handleEscape(),
      onOpenStation: () => this.openStationModal(),
      onToggleStabilizer: () => this.toggleStabilizer(),
      onToggleAutopilot: () => this.toggleAutopilot(),
      onResetAutoZoom: () => this.resetAutoZoom(),
      onTriggerBeacon: () => this.triggerEmergencyBeacon(),
      onSkipDialogue: () => this.skipDialogue(),
      onCloseModals: () => this.closeModals(),
      onRefreshMap: () => this.ui.renderMapModal(this._getUiState()),
      onSelectTarget: (tgt) => {
        this.target = tgt;
        this.sound.playClick();
        this.closeModals();
      },
      onAcceptMission: (mission) => {
        this.acceptContract(mission);
        this.sound.playClick();
        this.closeModals();
      },
      onBuyFuel: (amt) => this.buyFuel(amt),
      onBuyRepair: (amt) => this.buyRepair(amt),
      onBuyUpgrade: (id) => this.buyUpgrade(id),
      onSellUpgrade: (id) => this.sellUpgrade(id),
      onToggleSound: () => this.toggleSound(),
      onToggleAutoSkipStory: () => this.toggleAutoSkipStory(),
      onCycleTouchMode: () => this.cycleTouchMode(),
      onStartNewRun: () => this.startNewRun(),
    });

    this.input = new InputManager(canvas, {
      onUserInteract: () => this.sound.unlock(),
      onEscape: () => this.handleEscape(),
      onNextTarget: () => this.cycleNextTarget(),
      onToggleTargetsMenu: () => this.toggleMapModal(),
      onToggleStabilizer: () => this.toggleStabilizer(),
      onOpenStation: () => this.openStationModal(),
      onToggleAutopilot: () => this.toggleAutopilot(),
      onResetAutoZoom: () => this.resetAutoZoom(),
      onTogglePause: () => this.togglePauseModal(),
      onWheelZoom: (factor) => this.applyManualZoomFactor(factor),
      isGameOver: () => !this.ship?.alive,
    });

    this._bindTouchControls();
    this._syncTouchLayout();
    window.addEventListener('resize', () => this._syncTouchLayout());

    this.startNewRun();

    this.lastFrameTime = performance.now();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _bindTouchControls() {
    this.input.bindHoldButton(document.getElementById('tc-left'), 'turnLeft');
    this.input.bindHoldButton(document.getElementById('tc-right'), 'turnRight');
    this.input.bindHoldButton(document.getElementById('tc-prograde'), 'prograde');
    this.input.bindHoldButton(document.getElementById('tc-retrograde'), 'retrograde');
    this.input.bindHoldButton(document.getElementById('tc-engine'), 'thrust');
    this.input.bindHoldButton(document.getElementById('tc-warp'), 'warp');
    this.input.bindHoldButton(document.getElementById('tc-sysview'), 'systemView');
  }

  _syncTouchLayout() {
    const mode = this.settings.touchMode;
    const show =
      mode === 'on'
        ? true
        : mode === 'off'
          ? false
          : this.input.isTouchDevice || window.innerWidth <= 820;
    this.ui.updateTouchVisibility(show);
  }

  _loadSettings() {
    try {
      const soundRaw = localStorage.getItem(STORAGE_KEYS.soundEnabled);
      const storyRaw = localStorage.getItem(STORAGE_KEYS.autoSkipStory);
      const touchRaw = localStorage.getItem(STORAGE_KEYS.touchMode);
      return {
        soundEnabled: soundRaw === null ? true : soundRaw === 'true',
        autoSkipStory: storyRaw === 'true',
        touchMode: touchRaw || 'auto',
      };
    } catch {
      return { soundEnabled: true, autoSkipStory: false, touchMode: 'auto' };
    }
  }

  _saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEYS.soundEnabled, String(this.settings.soundEnabled));
      localStorage.setItem(STORAGE_KEYS.autoSkipStory, String(this.settings.autoSkipStory));
      localStorage.setItem(STORAGE_KEYS.touchMode, this.settings.touchMode);
    } catch {
      // ignore storage failure
    }
  }

  _loadBestScore() {
    try {
      return Number(localStorage.getItem(STORAGE_KEYS.bestScore)) || 0;
    } catch {
      return 0;
    }
  }

  _saveBestScore(val) {
    try {
      localStorage.setItem(STORAGE_KEYS.bestScore, String(Math.floor(val)));
    } catch {
      // ignore
    }
  }

  startNewRun() {
    this.runSeed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
    resetMissionSeq();

    this.systemsCache = new Map();
    this.visitedSectors = new Set([0]);
    this.system = this._getSystem(0);

    this.simTime = 0;
    this.accumulator = 0;
    this.warpFactor = 1;

    this.installedUpgrades = {};
    this.specs = computeShipSpecs(this.installedUpgrades);
    this.ship = createInitialShip(this.system, this.simTime, this.specs);

    this.money = 120;
    this.score = 0;
    this.missionsCompleted = 0;
    this.missionsInSector = new Map();
    this.hasShownOrbitHint = false;
    this.hasShownLowFuelHint = false;

    this.activeMission = createStarterMission(this.system, this.simTime);
    this.sideContracts = generateSideContracts(
      this.system,
      this.ship,
      this.simTime,
      this.activeMission,
      this.runSeed,
      2
    );
    this.target = this._targetFromMission(this.activeMission);

    this.zoomMode = 'auto';
    this.manualZoom = VIEW_CONFIG.landedZoom;
    this.camera = {
      x: this.ship.x,
      y: this.ship.y,
      zoom: VIEW_CONFIG.landedZoom,
    };

    this.renderer.clearParticles();
    this.input.clearHeldInputs();
    this.closeModals();

    this.prediction = predictTrajectory(this.system, this.ship, this.simTime, this.target, this.specs);

    this.dialogueQueue = [];
    this.dialogueTimer = 0;
    if (!this.settings.autoSkipStory) {
      this.queueDialogue(STORY_LINES.intro);
    }
  }

  _getSystem(sectorId) {
    if (!this.systemsCache.has(sectorId)) {
      this.systemsCache.set(sectorId, generateStarSystem(sectorId, this.runSeed));
    }
    return this.systemsCache.get(sectorId);
  }

  _targetFromMission(mission) {
    if (!mission) return null;
    if (mission.targetKind === 'body') {
      return { kind: 'body', bodyId: mission.targetBodyId, label: mission.targetBodyName };
    }
    if (mission.targetKind === 'salvage') {
      return { kind: 'salvage', salvageId: mission.targetSalvageId, label: mission.targetBodyName };
    }
    if (mission.targetKind === 'sector') {
      const curMeta = this.system.meta;
      const nextMeta = getSectorMeta(mission.targetSectorId, this.runSeed);
      return {
        kind: 'sector',
        sectorId: mission.targetSectorId,
        directionAngle: Math.atan2(nextMeta.gy - curMeta.gy, nextMeta.gx - curMeta.gx),
        label: `Jump: ${nextMeta.name}`,
      };
    }
    return null;
  }

  queueDialogue(lines) {
    if (this.settings.autoSkipStory) return;
    const arr = Array.isArray(lines) ? lines : [lines];
    for (const l of arr) {
      if (l) this.dialogueQueue.push(l);
    }
    if (this.dialogueTimer <= 0 && this.dialogueQueue.length > 0) {
      this.dialogueTimer = 5.5;
    }
  }

  skipDialogue() {
    if (this.dialogueQueue.length > 0) {
      this.dialogueQueue.shift();
      this.dialogueTimer = this.dialogueQueue.length > 0 ? 5.5 : 0;
    }
  }

  toggleStabilizer() {
    if (!this.ship.alive) return;
    this.ship.stabilizerOn = !this.ship.stabilizerOn;
    this.sound.playClick();
  }

  toggleAutopilot() {
    if (!this.ship.alive || !this.specs.hasAutopilot) return;
    this.ship.autopilotOn = !this.ship.autopilotOn;
    this.sound.playClick();
  }

  resetAutoZoom() {
    this.zoomMode = 'auto';
    this.sound.playClick();
  }

  applyManualZoomFactor(factor) {
    if (this.zoomMode === 'auto') {
      this.manualZoom = this.camera.zoom;
      this.zoomMode = 'manual';
    }
    this.manualZoom = clamp(this.manualZoom * factor, VIEW_CONFIG.minZoom, VIEW_CONFIG.maxZoom);
  }

  cycleNextTarget() {
    if (!this.ship.alive || this.activeModal) return;
    const candidates = [this.activeMission, ...this.sideContracts].filter(Boolean);
    if (candidates.length === 0) return;

    const curIdx = candidates.findIndex((m) => {
      if (this.target?.kind === 'body' && m.targetKind === 'body') {
        return this.target.bodyId === m.targetBodyId;
      }
      if (this.target?.kind === 'salvage' && m.targetKind === 'salvage') {
        return this.target.salvageId === m.targetSalvageId;
      }
      if (this.target?.kind === 'sector' && m.targetKind === 'sector') {
        return this.target.sectorId === m.targetSectorId;
      }
      return false;
    });

    const next = candidates[(curIdx + 1) % candidates.length];
    this.target = this._targetFromMission(next);
    this.sound.playClick();
  }

  acceptContract(mission) {
    if (!mission) return;
    if (this.activeMission && this.activeMission.id !== mission.id) {
      // Swap into active slot, keeping previous active as side contract
      const old = this.activeMission;
      this.sideContracts = this.sideContracts.filter((m) => m.id !== mission.id);
      this.sideContracts.unshift(old);
      this.activeMission = mission;
    }
    this.target = this._targetFromMission(this.activeMission);
  }

  toggleMapModal() {
    if (!this.ship.alive) return;
    if (this.activeModal === 'map') {
      this.closeModals();
    } else {
      this.activeModal = 'map';
      this.paused = true;
      this.input.clearHeldInputs();
      this.ui.showModal('map');
      this.ui.renderMapModal(this._getUiState());
      this.sound.playClick();
    }
  }

  openStationModal() {
    if (!this.ship.alive || !this.ship.landedBodyId) return;
    if (this.activeModal === 'station') {
      this.closeModals();
      return;
    }
    const body = this.system.bodies.find((b) => b.id === this.ship.landedBodyId);
    if (!body || !body.station) return;
    this.activeModal = 'station';
    this.paused = true;
    this.input.clearHeldInputs();
    this.ui.showModal('station');
    this.ui.renderStationModal(this._getUiState());
    this.sound.playClick();
  }

  togglePauseModal() {
    if (this.activeModal === 'pause') {
      this.closeModals();
    } else if (this.activeModal === 'runEnd') {
      // Keep runEnd visible unless user explicitly cancels; pause still accessible via settings button if desired
    } else {
      this.activeModal = 'pause';
      this.paused = true;
      this.input.clearHeldInputs();
      this.ui.showModal('pause');
      this.ui.renderPauseModal(this.settings);
      this.sound.playClick();
    }
  }

  handleEscape() {
    if (this.activeModal && this.activeModal !== 'runEnd') {
      this.closeModals();
    } else if (this.ship.alive) {
      this.togglePauseModal();
    }
  }

  closeModals() {
    this.activeModal = null;
    this.paused = false;
    this.ui.showModal(null);
  }

  buyFuel(amount) {
    const body = this.system.bodies.find((b) => b.id === this.ship.landedBodyId);
    const st = body?.station;
    if (!st || !st.hasFuel) return;
    const discount = this.ship.landedOnPad ? 0.9 : 1.0;
    const unitCost = Math.max(0.5, st.fuelPrice * discount);
    const needed = Math.max(0, this.specs.maxFuel - this.ship.fuel);
    const maxAffordable = Math.floor(this.money / unitCost);
    const qty = Math.min(amount, needed, maxAffordable);
    if (qty <= 0.1) return;
    const cost = Math.ceil(qty * unitCost);
    if (cost > this.money) return;
    this.money -= cost;
    this.ship.fuel = Math.min(this.specs.maxFuel, this.ship.fuel + qty);
    this.sound.playClick();
    this.ui.renderStationModal(this._getUiState());
  }

  buyRepair(amount) {
    const body = this.system.bodies.find((b) => b.id === this.ship.landedBodyId);
    const st = body?.station;
    if (!st || !st.hasRepair) return;
    const discount = this.ship.landedOnPad ? 0.9 : 1.0;
    const unitCost = Math.max(0.6, st.repairPrice * discount);
    const needed = Math.max(0, this.specs.maxHull - this.ship.hull);
    const maxAffordable = Math.floor(this.money / unitCost);
    const qty = Math.min(amount, needed, maxAffordable);
    if (qty <= 0.1) return;
    const cost = Math.ceil(qty * unitCost);
    if (cost > this.money) return;
    this.money -= cost;
    this.ship.hull = Math.min(this.specs.maxHull, this.ship.hull + qty);
    this.sound.playClick();
    this.ui.renderStationModal(this._getUiState());
  }

  buyUpgrade(id) {
    const cur = this.installedUpgrades[id] || 0;
    const cost = getUpgradeNextCost(id, this.installedUpgrades);
    if (cost === null || this.money < cost) return;
    if (cur === 0 && getInstalledSlotCount(this.installedUpgrades) >= MAX_UPGRADE_SLOTS) return;

    this.money -= cost;
    this.installedUpgrades[id] = cur + 1;
    const oldSpecs = this.specs;
    this.specs = computeShipSpecs(this.installedUpgrades);
    // Grant proportional top-up of newly expanded fuel/hull tanks
    if (this.specs.maxFuel > oldSpecs.maxFuel) {
      this.ship.fuel += this.specs.maxFuel - oldSpecs.maxFuel;
    }
    if (this.specs.maxHull > oldSpecs.maxHull) {
      this.ship.hull += this.specs.maxHull - oldSpecs.maxHull;
    }
    if (id === 'flight_autopilot') {
      this.queueDialogue(STORY_LINES.autopilotHint);
    }
    this.sound.playUpgrade();
    this.ui.renderStationModal(this._getUiState());
  }

  sellUpgrade(id) {
    const cur = this.installedUpgrades[id] || 0;
    if (cur <= 0) return;
    const refund = getUpgradeSellRefund(id, this.installedUpgrades);
    this.money += refund;
    if (cur === 1) {
      delete this.installedUpgrades[id];
      if (id === 'flight_autopilot') this.ship.autopilotOn = false;
    } else {
      this.installedUpgrades[id] = cur - 1;
    }
    this.specs = computeShipSpecs(this.installedUpgrades);
    this.ship.fuel = Math.min(this.ship.fuel, this.specs.maxFuel);
    this.ship.hull = Math.min(this.ship.hull, this.specs.maxHull);
    this.sound.playClick();
    this.ui.renderStationModal(this._getUiState());
  }

  triggerEmergencyBeacon() {
    if (!this.ship.alive || this.ship.fuel > 0.5) return;
    const fee = Math.min(Math.floor(this.money), SHIP_BASE.emergencyRescueCost);
    this.money -= fee;
    this.ship.fuel = Math.min(this.specs.maxFuel, SHIP_BASE.emergencyFuelGrant);
    this.sound.playUpgrade();
    this.queueDialogue(
      fee > 0
        ? `Guild Rescue Drone: Refueled +${SHIP_BASE.emergencyFuelGrant}. Emergency fee ¤${fee} deducted.`
        : 'Guild Rescue Drone: Emergency credit ration delivered. Do not make this a habit, rookie.'
    );
  }

  toggleSound() {
    this.settings.soundEnabled = !this.settings.soundEnabled;
    this.sound.setEnabled(this.settings.soundEnabled);
    this._saveSettings();
    this.ui.renderPauseModal(this.settings);
  }

  toggleAutoSkipStory() {
    this.settings.autoSkipStory = !this.settings.autoSkipStory;
    if (this.settings.autoSkipStory) {
      this.dialogueQueue = [];
      this.dialogueTimer = 0;
    }
    this._saveSettings();
    this.ui.renderPauseModal(this.settings);
  }

  cycleTouchMode() {
    const order = ['auto', 'on', 'off'];
    const next = order[(order.indexOf(this.settings.touchMode) + 1) % order.length];
    this.settings.touchMode = next;
    this._saveSettings();
    this._syncTouchLayout();
    this.ui.renderPauseModal(this.settings);
  }

  _loop(now) {
    const rawDt = Math.min((now - this.lastFrameTime) / 1000, MAX_ACCUM_REAL_DT);
    this.lastFrameTime = now;

    if (!this.paused && this.ship.alive) {
      this._update(rawDt);
    } else {
      this.sound.updateContinuous(0, 0, true);
    }

    const alpha = clamp(this.accumulator / FIXED_DT, 0, 1);
    const renderShip = {
      x: lerp(this.ship.prevX, this.ship.x, alpha),
      y: lerp(this.ship.prevY, this.ship.y, alpha),
      angle: this.ship.prevAngle + wrapAngle(this.ship.angle - this.ship.prevAngle) * alpha,
    };
    const renderTime = this.simTime - FIXED_DT * (1 - alpha);

    this.renderer.render({
      system: this.system,
      ship: this.ship,
      renderShip,
      renderTime,
      camera: this.camera,
      prediction: this.prediction,
      target: this.target,
      activeMission: this.activeMission,
      specs: this.specs,
      uiInsets: this.ui.getCanvasInsets(),
      realDt: rawDt,
    });

    this.ui.updateHud(this._getUiState(renderTime));

    requestAnimationFrame(this._loop);
  }

  _update(realDt) {
    const input = this.input.getFlightInput();

    // Handle continuous manual zoom (- / = or pinch)
    if (input.zoomIn || input.zoomOut) {
      const dir = (input.zoomIn ? 1 : 0) - (input.zoomOut ? 1 : 0);
      if (dir !== 0) {
        this.applyManualZoomFactor(Math.exp(dir * VIEW_CONFIG.manualZoomSpeed * realDt));
      }
    }
    const pinchScale = this.input.consumePinchScale();
    if (Math.abs(pinchScale - 1) > 1e-4) {
      this.applyManualZoomFactor(pinchScale);
    }

    // Time warp runs faster ONLY while held, instant normal on release
    this.warpFactor = input.warp ? TIME_WARP_FACTOR : 1;
    const simDt = realDt * this.warpFactor;
    this.accumulator += simDt;

    let steppedPhysics = false;
    while (this.accumulator >= FIXED_DT) {
      steppedPhysics = true;
      const events = stepPhysicsTick(this.system, this.ship, input, this.simTime, this.specs, FIXED_DT);
      this.simTime += FIXED_DT;
      this.accumulator -= FIXED_DT;
      this._handlePhysicsEvents(events);

      if (!this.ship.alive) break;

      // Update active mission progress
      const mRes = evaluateMissionProgress(this.activeMission, this.system, this.ship, this.simTime, FIXED_DT);
      if (mRes) {
        this._completeMission(mRes);
      }

      // Check passive salvage pickup when flying right near wreck
      this._checkPassiveSalvage();

      // Check interstellar escape transition
      if (this._checkSystemEscape()) break;
    }

    // Update audio & particles
    this.sound.updateContinuous(this.ship.enginePower, this.ship.rcsTorqueRatio, !this.ship.alive);
    this.renderer.spawnExhaustParticles(this.ship, this.ship, simDt, this.specs);

    // Update trajectory predictor when physics state advanced (saves redundant work at 120/240fps)
    if (steppedPhysics || !this.prediction) {
      this.prediction = predictTrajectory(this.system, this.ship, this.simTime, this.target, this.specs);
    }

    // Imminent impact warning audio pulse
    if (
      this.prediction?.impact &&
      this.prediction.impact.timeToImpact <= SHIP_BASE.imminentImpactTime &&
      this.prediction.impact.classification.status !== 'SAFE'
    ) {
      this.sound.playWarningPulse();
    }

    // Dialogue timer
    if (this.dialogueQueue.length > 0) {
      this.dialogueTimer -= realDt;
      if (this.dialogueTimer <= 0) {
        this.dialogueQueue.shift();
        this.dialogueTimer = this.dialogueQueue.length > 0 ? 5.5 : 0;
      }
    }

    // Update smooth automatic camera & zoom
    this._updateCamera(realDt, input);
  }

  _handlePhysicsEvents(events) {
    for (const ev of events) {
      if (ev.type === 'liftoff') {
        if (!this.hasShownOrbitHint) {
          this.hasShownOrbitHint = true;
          this.queueDialogue(STORY_LINES.firstOrbit);
        }
      } else if (ev.type === 'landed') {
        this.sound.playLand(ev.severity);
      } else if (ev.type === 'hard_landing' || ev.type === 'debris_hit') {
        this.sound.playLand('risky');
      } else if (ev.type === 'fuel_empty' && !this.hasShownLowFuelHint) {
        this.hasShownLowFuelHint = true;
        this.queueDialogue(STORY_LINES.lowFuel);
      } else if (ev.type === 'destroyed') {
        this._handleShipDestroyed();
      }
    }
  }

  _completeMission(mRes) {
    const m = mRes.completedMission;
    const totalEarned = m.reward + (mRes.bonusCredits || 0);
    this.money += totalEarned;
    this.score += totalEarned;
    if (mRes.fuelGranted) {
      this.ship.fuel = Math.min(this.specs.maxFuel, this.ship.fuel + mRes.fuelGranted);
    }
    this.missionsCompleted++;
    const curCount = (this.missionsInSector.get(this.system.sectorId) || 0) + 1;
    this.missionsInSector.set(this.system.sectorId, curCount);

    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      this._saveBestScore(this.bestScore);
    }

    this.sound.playMissionComplete();
    this.queueDialogue(`V.E.R.A.: ${mRes.message} (+¤${totalEarned})`);

    // Immediately assign next main mission
    this.activeMission = generateMissionForSystem(this.system, this.ship, this.simTime, {
      isMain: true,
      excludeBodyIds: m.targetBodyId ? [m.targetBodyId] : [],
      missionsCompletedInSystem: curCount,
      runSeed: this.runSeed,
      completedCount: this.missionsCompleted,
    });
    this.sideContracts = generateSideContracts(
      this.system,
      this.ship,
      this.simTime,
      this.activeMission,
      this.runSeed + this.missionsCompleted * 17,
      2
    );
    this.target = this._targetFromMission(this.activeMission);
  }

  _checkPassiveSalvage() {
    for (const sal of this.system.salvageNodes) {
      if (sal.collected) continue;
      if (this.activeMission?.targetSalvageId === sal.id) continue; // handled by mission progress
      const ang = sal.phase0 + sal.omega * this.simTime;
      const sx = Math.cos(ang) * sal.orbitRadius;
      const sy = Math.sin(ang) * sal.orbitRadius;
      if (hypot(this.ship.x - sx, this.ship.y - sy) <= 55) {
        sal.collected = true;
        const payout = Math.round(sal.creditValue * this.specs.salvageBonus);
        this.money += payout;
        this.ship.fuel = Math.min(this.specs.maxFuel, this.ship.fuel + sal.fuelAmount);
        this.sound.playMissionComplete();
        this.queueDialogue(`Salvaged ${sal.name}: +${sal.fuelAmount} Fuel, +¤${payout}.`);
      }
    }
  }

  _checkSystemEscape() {
    const r = hypot(this.ship.x, this.ship.y);
    if (r < this.system.escapeRadius) return false;
    // Must be heading outward
    if (this.ship.x * this.ship.vx + this.ship.y * this.ship.vy <= 0) return false;

    // Choose destination system: targeted neighbor, or best aligned outward neighbor
    let destSectorId = null;
    if (this.target?.kind === 'sector') {
      destSectorId = this.target.sectorId;
    } else {
      const shipAng = Math.atan2(this.ship.y, this.ship.x);
      const curMeta = this.system.meta;
      let bestScore = -Infinity;
      for (const nId of this.system.neighbors) {
        const nm = getSectorMeta(nId, this.runSeed);
        const dir = Math.atan2(nm.gy - curMeta.gy, nm.gx - curMeta.gx);
        const align = Math.cos(wrapAngle(dir - shipAng)) + (nm.tier > curMeta.tier ? 0.35 : 0);
        if (align > bestScore) {
          bestScore = align;
          destSectorId = nId;
        }
      }
    }

    if (destSectorId === null) return false;

    // If a sector_jump mission matches this transition, award it!
    if (this.activeMission?.type === 'sector_jump' && this.activeMission.targetSectorId === destSectorId) {
      const reward = this.activeMission.reward;
      this.money += reward;
      this.score += reward;
      this.missionsCompleted++;
      if (this.score > this.bestScore) {
        this.bestScore = this.score;
        this._saveBestScore(this.bestScore);
      }
      this.sound.playMissionComplete();
    }

    // Enter destination star system cleanly on an inward-capturing approach trajectory
    const entryAng = Math.atan2(this.ship.y, this.ship.x) + Math.PI;
    this.system = this._getSystem(destSectorId);
    const firstVisit = !this.visitedSectors.has(destSectorId);
    this.visitedSectors.add(destSectorId);

    const enterR = this.system.escapeRadius * 0.84;
    this.ship.x = Math.cos(entryAng) * enterR;
    this.ship.y = Math.sin(entryAng) * enterR;
    this.ship.prevX = this.ship.x;
    this.ship.prevY = this.ship.y;

    // Give a clean orbital capture velocity angled smoothly inward through the planetary zone
    const vOrb = Math.sqrt(this.system.centralMu / enterR);
    const inwardAng = entryAng + Math.PI + 0.96;
    this.ship.vx = Math.cos(inwardAng) * vOrb * 0.92;
    this.ship.vy = Math.sin(inwardAng) * vOrb * 0.92;
    this.ship.angle = inwardAng;
    this.ship.prevAngle = inwardAng;
    this.renderer.clearParticles();

    // Assign mission inside new system
    const curCount = this.missionsInSector.get(destSectorId) || 0;
    this.activeMission = generateMissionForSystem(this.system, this.ship, this.simTime, {
      isMain: true,
      missionsCompletedInSystem: curCount,
      runSeed: this.runSeed,
      completedCount: this.missionsCompleted,
    });
    this.sideContracts = generateSideContracts(
      this.system,
      this.ship,
      this.simTime,
      this.activeMission,
      this.runSeed + this.missionsCompleted * 19,
      2
    );
    this.target = this._targetFromMission(this.activeMission);

    if (firstVisit) {
      this.queueDialogue(`Entered ${this.system.meta.name} (${this.system.meta.dangerLabel}).`);
      if (this.visitedSectors.size === 2) {
        this.queueDialogue(STORY_LINES.firstJump);
      }
    }
    return true;
  }

  _handleShipDestroyed() {
    this.sound.updateContinuous(0, 0, true);
    this.sound.playExplosion();
    this.input.clearHeldInputs();

    const prevBest = this._loadBestScore();
    const isNewRecord = this.score > prevBest && this.score > 0;
    if (this.score > prevBest) {
      this.bestScore = this.score;
      this._saveBestScore(this.bestScore);
    }

    this.activeModal = 'runEnd';
    this.paused = true;
    this.ui.showRunEndScreen({
      reason: this.ship.deathReason,
      score: this.score,
      bestScore: Math.max(this.bestScore, prevBest),
      isNewRecord,
      systemsVisited: this.visitedSectors.size,
      missionsCompleted: this.missionsCompleted,
    });
  }

  _updateCamera(realDt, input) {
    const w = this.renderer.width;
    const h = this.renderer.height;
    const minDim = Math.min(w, h);
    const bodyStates = evaluateSystemBodies(this.system, this.simTime);

    let desiredZoom = this.manualZoom;
    let desiredX = this.ship.x;
    let desiredY = this.ship.y;

    if (input.systemView) {
      // Holding V shows the entire star system smoothly
      desiredZoom = clamp((minDim * VIEW_CONFIG.systemMarginFactor) / this.system.escapeRadius, VIEW_CONFIG.minZoom, 0.5);
      desiredX = 0;
      desiredY = 0;
    } else if (this.zoomMode === 'auto') {
      const dom = this.prediction?.domNow;
      const imp = this.prediction?.impact;
      const isCloseGround =
        this.ship.landedBodyId ||
        (dom && dom.nearestAlt < 130) ||
        (imp && imp.timeToImpact < 7.0);

      if (isCloseGround && dom) {
        // Move in close on the ship and nearby surface/landing spot
        const bodyPos = dom.nearestState;
        const alt = Math.max(0, dom.nearestAlt);
        desiredZoom = clamp(1.15 - alt * 0.0032, 0.62, 1.28);
        const pull = this.ship.landedBodyId ? 0.12 : 0.24;
        desiredX = lerp(this.ship.x, bodyPos.x, pull * 0.35);
        desiredY = lerp(this.ship.y, bodyPos.y, pull * 0.35);
      } else {
        // Frame ship and target smoothly while keeping ship comfortably inside view
        const tState = resolveTargetWorldState(this.system, bodyStates, this.simTime, this.target, this.ship);
        if (tState) {
          const dx = tState.x - this.ship.x;
          const dy = tState.y - this.ship.y;
          const dist = hypot(dx, dy);
          const spanZoom = (minDim * 0.38) / Math.max(dist, 280);
          desiredZoom = clamp(spanZoom, VIEW_CONFIG.minZoom, 0.92);
          // Offset camera subtly toward target without ever pushing ship near screen edge
          const maxShift = (minDim * 0.22) / Math.max(desiredZoom, 0.02);
          const shiftFrac = dist > 1 ? Math.min(0.32, maxShift / dist) : 0;
          desiredX = this.ship.x + dx * shiftFrac;
          desiredY = this.ship.y + dy * shiftFrac;
        } else {
          desiredZoom = 0.45;
        }
      }
    }

    this.camera.zoom = damp(this.camera.zoom, desiredZoom, VIEW_CONFIG.zoomSmoothRate, realDt);
    this.camera.x = damp(this.camera.x, desiredX, VIEW_CONFIG.cameraSmoothRate, realDt);
    this.camera.y = damp(this.camera.y, desiredY, VIEW_CONFIG.cameraSmoothRate, realDt);

    // Guarantee the ship ALWAYS stays well inside the viewport
    const maxOffsetX = (w * 0.36) / Math.max(this.camera.zoom, 0.01);
    const maxOffsetY = (h * 0.34) / Math.max(this.camera.zoom, 0.01);
    this.camera.x = clamp(this.camera.x, this.ship.x - maxOffsetX, this.ship.x + maxOffsetX);
    this.camera.y = clamp(this.camera.y, this.ship.y - maxOffsetY, this.ship.y + maxOffsetY);
  }

  _getUiState(renderTime = this.simTime) {
    return {
      system: this.system,
      ship: this.ship,
      specs: this.specs,
      renderTime,
      prediction: this.prediction,
      target: this.target,
      activeMission: this.activeMission,
      sideContracts: this.sideContracts,
      warpFactor: this.warpFactor,
      camera: this.camera,
      zoomMode: this.zoomMode,
      money: this.money,
      score: this.score,
      installedUpgrades: this.installedUpgrades,
      runSeed: this.runSeed,
      visitedSectors: this.visitedSectors,
      dialogueLine: this.dialogueQueue[0] || null,
    };
  }
}
