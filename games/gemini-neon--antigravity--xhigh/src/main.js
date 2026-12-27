/**
 * Escape-V — Main Game Orchestrator, Fixed-Timestep Simulation Loop (30–240 FPS invariant),
 * Input Router (Keyboard + Mouse Wheel + Multi-Touch + Pinch Zoom), Economy & Progression.
 */

import { SIM_DT, MAX_FRAME_DT, WARP, ECONOMY, UPGRADE_CATALOG, STORAGE_KEYS } from './config.js';
import { generateStarSystem, SYSTEM_ARCHETYPES } from './universe.js';
import {
  updateSystemKinematics,
  computeShipSpecs,
  createShipOnBody,
  evaluateDominantBody,
  stepSimulationTick,
  predictTrajectory,
  angleDiff,
} from './physics.js';
import { MissionManager, pickVeraLine } from './missions.js';
import { AudioEngine } from './audio.js';
import { Camera } from './camera.js';
import { Renderer } from './renderer.js';
import { UIController } from './ui.js';

class EscapeVGame {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.renderer = new Renderer(this.canvas);
    this.camera = new Camera();
    this.audio = new AudioEngine();
    this.missions = new MissionManager();

    this.settings = this._loadSettings();
    this.bestScore = this._loadBestScore();
    this.audio.setEnabled(this.settings.sound);
    this.hasSeenTouch = window.matchMedia('(pointer: coarse)').matches;

    // Input states (cleanly separated between keyboard and touch so neither clobbers the other!)
    this.kb = {
      left: false,
      right: false,
      prograde: false,
      retrograde: false,
      thrust: false,
      warp: false,
      zoomIn: false,
      zoomOut: false,
      systemView: false,
    };
    this.touch = {
      left: false,
      right: false,
      prograde: false,
      retrograde: false,
      thrust: false,
      warp: false,
      systemView: false,
    };

    // Game runtime state
    this.modal = null; // null | 'map' | 'station' | 'pause' | 'run_end'
    this.runSeed = 1;
    this.system = null;
    this.ship = null;
    this.specs = null;
    this.installedUpgrades = [];
    this.credits = ECONOMY.STARTING_CREDITS;
    this.score = 0; // Lifetime money earned from missions (including spent money)
    this.safeLandings = 0;
    this.bestSlingshot = 0;
    this.firstLiftoffDone = false;
    this.lowFuelWarned = false;
    this.emptyFuelWarned = false;
    this.heatWarned = false;
    this.radWarned = false;

    this.targetId = null;
    this.selectedMissionId = null;

    this.simTick = 0;
    this.accumulator = 0;
    this.realTime = 0;
    this.lastFrameTime = 0;
    this.lastPredTick = -1;
    this.prediction = null;
    this.nav = null;
    this.warpFactor = WARP.NORMAL;

    this.ui = new UIController({
      onToggleStabilizer: () => this.toggleStabilizer(),
      onResetAutoZoom: () => this.camera.setAutoMode(),
      onCycleMission: () => this.cycleMissionTarget(),
      onToggleMap: () => this.toggleModal('map'),
      onTogglePause: () => this.toggleModal('pause'),
      onOpenStation: () => this.openStationModal(),
      onCloseModals: () => this.closeModal(),
      onSetHoldControl: (name, on) => {
        this.audio.unlock();
        if (name in this.touch) this.touch[name] = on;
      },
      onSelectTarget: (targetId, missionId) => {
        this.audio.unlock();
        this.targetId = targetId;
        this.selectedMissionId = missionId;
        this.audio.playTargetSwitch();
        this.closeModal();
      },
      onBuyFuel: (amt) => this.buyFuel(amt),
      onBuyHull: (amt) => this.buyHull(amt),
      onClaimEmergencyRation: () => this.claimEmergencyRation(),
      onBuyUpgrade: (id) => this.buyUpgrade(id),
      onSellUpgrade: (id) => this.sellUpgrade(id),
      onEngageJump: () => this.engageSlipstreamJump(),
      onCallRescueTug: () => this.callRescueTug(),
      onToggleSound: () => {
        this.settings.sound = !this.settings.sound;
        this.audio.setEnabled(this.settings.sound);
        this._saveSettings();
        this._refreshPauseModal();
      },
      onToggleDialogue: () => {
        this.settings.dialogue = !this.settings.dialogue;
        if (!this.settings.dialogue) this.ui.hideMessage();
        this._saveSettings();
        this._refreshPauseModal();
      },
      onCycleTouchMode: () => {
        const order = ['auto', 'on', 'off'];
        const idx = (order.indexOf(this.settings.touchMode) + 1) % order.length;
        this.settings.touchMode = order[idx];
        this._saveSettings();
        this._updateTouchVisibility();
        this._refreshPauseModal();
      },
      onToggleAutoBrake: () => this.toggleAutoBrake(),
      onStartNewRun: () => this.startNewRun(),
    });

    this._bindKeyboardAndPointer();
    this._updateTouchVisibility();
    this.startNewRun();

    // Expose a clean read-only/debug hook for automated QA testing
    window.__escapeV = this;

    this.lastFrameTime = performance.now();
    requestAnimationFrame((t) => this._frame(t));
  }

  _loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          sound: parsed.sound !== false,
          dialogue: parsed.dialogue !== false,
          touchMode: ['auto', 'on', 'off'].includes(parsed.touchMode) ? parsed.touchMode : 'auto',
        };
      }
    } catch {}
    return { sound: true, dialogue: true, touchMode: 'auto' };
  }

  _saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(this.settings));
    } catch {}
  }

  _loadBestScore() {
    try {
      const v = Number(localStorage.getItem(STORAGE_KEYS.BEST_SCORE) || '0');
      return Number.isFinite(v) && v >= 0 ? v : 0;
    } catch {
      return 0;
    }
  }

  _saveBestScore(val) {
    try {
      localStorage.setItem(STORAGE_KEYS.BEST_SCORE, String(Math.floor(val)));
    } catch {}
  }

  isMobileLayout() {
    return window.innerWidth <= 780;
  }

  isTouchVisible() {
    if (this.settings.touchMode === 'on') return true;
    if (this.settings.touchMode === 'off') return false;
    return this.hasSeenTouch || this.isMobileLayout();
  }

  _updateTouchVisibility() {
    this.ui.setTouchVisible(this.isTouchVisible());
  }

  sayVera(key, customText = null) {
    if (!this.settings.dialogue) return;
    const msg = customText || pickVeraLine(key);
    if (msg) this.ui.showMessage(msg, 6.8);
  }

  startNewRun(explicitSeed = null) {
    this.audio.unlock();
    this.ui.closeAllModals();
    this.ui.hideRunEnd();
    this.modal = null;
    this._clearHeldInputs();

    this.runSeed = explicitSeed !== null ? (explicitSeed >>> 0) : ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
    this.installedUpgrades = [];
    this.specs = computeShipSpecs(this.installedUpgrades);
    this.credits = ECONOMY.STARTING_CREDITS;
    this.score = 0;
    this.safeLandings = 0;
    this.bestSlingshot = 0;
    this.firstLiftoffDone = false;
    this.lowFuelWarned = false;
    this.emptyFuelWarned = false;
    this.heatWarned = false;
    this.radWarned = false;

    this._enterSector(1, 0, 0, true);
    if (this.isTouchVisible()) {
      this.sayVera('runStart', 'V.E.R.A.: Systems nominal on Cradle Prime. Hold ENGINE to lift off — use ◄/► to steer and PRO/RET to align.');
    } else {
      this.sayVera('runStart');
    }
  }

  _enterSector(sectorDepth, routeRisk, branchSalt, isFreshRun = false) {
    this.system = generateStarSystem(this.runSeed, sectorDepth, routeRisk, branchSalt);
    this.renderer.clearSystemCache();
    this.audio.setSystemMood(this.system.archetype);

    this.simTick = 0;
    this.accumulator = 0;
    this.lastPredTick = -1;
    updateSystemKinematics(this.system, 0);

    const startBody = this.system.bodyById.get(this.system.homeBodyId) || this.system.bodies.find((b) => b.landable);
    const prevFuel = this.ship && !isFreshRun ? Math.min(this.specs.maxFuel, Math.max(this.ship.fuel, this.specs.maxFuel * 0.4)) : this.specs.maxFuel;
    const prevHull = this.ship && !isFreshRun ? Math.min(this.specs.maxHull, this.ship.hull) : this.specs.maxHull;
    const prevStab = this.ship && !isFreshRun ? this.ship.stabilizerOn : true;
    const prevAutoBrake = this.ship && !isFreshRun ? this.ship.autoBrakeOn : false;

    this.ship = createShipOnBody(this.system, startBody, -Math.PI / 2, this.specs);
    if (!isFreshRun) {
      this.ship.fuel = prevFuel;
      this.ship.hull = prevHull;
      this.ship.stabilizerOn = prevStab;
      this.ship.autoBrakeOn = prevAutoBrake;
    }

    const firstMain = this.missions.initSector(this.system, this.ship);
    if (firstMain) {
      this.targetId = firstMain.targetId;
      this.selectedMissionId = firstMain.id;
    }

    this.nav = evaluateDominantBody(this.system, this.ship.x, this.ship.y, this.ship.dominantBodyId);
    this.prediction = predictTrajectory(this.system, this.ship, this.specs, this.simTick, this.getTargetObject());
    this.camera.reset(this.ship.x, this.ship.y, this.isMobileLayout() ? 1.15 : 1.55);

    if (!isFreshRun) {
      if (this.system.archetype === SYSTEM_ARCHETYPES.BINARY) this.sayVera('sectorBinary');
      else if (this.system.archetype === SYSTEM_ARCHETYPES.PULSAR) this.sayVera('sectorPulsar');
      else if (this.system.archetype === SYSTEM_ARCHETYPES.BLACK_HOLE) this.sayVera('sectorBlackHole');
      else this.sayVera('sectorNew');
    }
  }

  getTargetObject() {
    if (!this.system) return null;
    if (this.targetId) {
      const b = this.system.bodyById.get(this.targetId);
      if (b) return b;
      const d = this.system.derelicts.find((p) => p.id === this.targetId && !p.salvaged);
      if (d) return d;
    }
    const main = this.missions.getMainMission();
    if (main) {
      this.targetId = main.targetId;
      this.selectedMissionId = main.id;
      return this.system.bodyById.get(main.targetId) || this.system.derelicts.find((p) => p.id === main.targetId) || null;
    }
    return this.system.planets[0] || null;
  }

  getActiveSelectedMission() {
    const active = this.missions.getActiveMissions();
    if (this.selectedMissionId) {
      const found = active.find((m) => m.id === this.selectedMissionId);
      if (found) return found;
    }
    const byTarget = active.find((m) => m.targetId === this.targetId);
    return byTarget || null;
  }

  cycleMissionTarget() {
    if (this.modal === 'run_end') return;
    this.audio.unlock();
    const active = this.missions.getActiveMissions();
    if (active.length === 0) return;
    const curIdx = active.findIndex((m) => m.id === this.selectedMissionId || m.targetId === this.targetId);
    const next = active[(curIdx + 1) % active.length];
    this.selectedMissionId = next.id;
    this.targetId = next.targetId;
    this.audio.playTargetSwitch();
  }

  toggleStabilizer() {
    if (!this.ship || !this.ship.alive || this.modal === 'run_end') return;
    this.audio.unlock();
    this.ship.stabilizerOn = !this.ship.stabilizerOn;
    this.audio.playStabilizerToggle(this.ship.stabilizerOn);
  }

  toggleAutoBrake() {
    if (!this.ship || !this.ship.alive || !this.specs.landingAssist) return;
    this.audio.unlock();
    this.ship.autoBrakeOn = !this.ship.autoBrakeOn;
    this.audio.playStabilizerToggle(this.ship.autoBrakeOn);
  }

  toggleModal(kind) {
    if (this.modal === 'run_end') return;
    this.audio.unlock();
    if (this.modal === kind) {
      this.closeModal();
      return;
    }
    this.ui.closeAllModals();
    this._clearHeldInputs();
    this.modal = kind;
    if (kind === 'map') {
      this.ui.renderMapModal({
        system: this.system,
        ship: this.ship,
        missions: this.missions.missions,
        currentTargetId: this.targetId,
        prediction: this.prediction,
      });
    } else if (kind === 'pause') {
      this._refreshPauseModal();
    }
  }

  openStationModal() {
    if (!this.ship || !this.ship.alive || !this.ship.landed || this.modal === 'run_end') return;
    this.audio.unlock();
    this.ui.closeAllModals();
    this._clearHeldInputs();
    this.modal = 'station';
    this._refreshStationModal();
  }

  closeModal() {
    if (this.modal === 'run_end') return;
    this.ui.closeAllModals();
    this.modal = null;
  }

  _refreshStationModal() {
    if (this.modal !== 'station') return;
    this.ui.renderStationModal({
      system: this.system,
      ship: this.ship,
      specs: this.specs,
      credits: this.credits,
      installedUpgrades: this.installedUpgrades,
    });
  }

  _refreshPauseModal() {
    if (this.modal !== 'pause') return;
    this.ui.renderPauseModal({
      runSeed: this.runSeed,
      bestScore: this.bestScore,
      soundOn: this.settings.sound,
      dialogueOn: this.settings.dialogue,
      touchMode: this.settings.touchMode,
      canRescue: Boolean(this.ship && this.ship.alive && !this.ship.landed && this.ship.fuel <= 0.01),
    });
  }

  buyFuel(amount) {
    const body = this.system.bodyById.get(this.ship.landedBodyId);
    if (!body || !body.services || !body.services.fuel) return;
    const need = Math.max(0, this.specs.maxFuel - this.ship.fuel);
    const buyAmt = amount === 'full' ? need : Math.min(amount, need);
    const cost = Math.ceil(buyAmt * ECONOMY.FUEL_PRICE_PER_UNIT);
    if (buyAmt < 0.5 || this.credits < cost) return;
    this.credits -= cost;
    this.ship.fuel = Math.min(this.specs.maxFuel, this.ship.fuel + buyAmt);
    this.lowFuelWarned = false;
    this.emptyFuelWarned = false;
    this.audio.playShopPurchase();
    this._refreshStationModal();
  }

  buyHull(amount) {
    const body = this.system.bodyById.get(this.ship.landedBodyId);
    if (!body || !body.services || !body.services.repair) return;
    const need = Math.max(0, this.specs.maxHull - this.ship.hull);
    const buyAmt = amount === 'full' ? need : Math.min(amount, need);
    const cost = Math.ceil(buyAmt * ECONOMY.REPAIR_PRICE_PER_HP);
    if (buyAmt < 0.5 || this.credits < cost) return;
    this.credits -= cost;
    this.ship.hull = Math.min(this.specs.maxHull, this.ship.hull + buyAmt);
    this.audio.playShopPurchase();
    this._refreshStationModal();
  }

  claimEmergencyRation() {
    const body = this.system.bodyById.get(this.ship.landedBodyId);
    if (!body || !body.services || !body.services.fuel) return;
    if (this.credits >= ECONOMY.EMERGENCY_PAD_FUEL_THRESHOLD || this.installedUpgrades.length > 0) return;
    this.ship.fuel = Math.min(this.specs.maxFuel, Math.max(this.ship.fuel, this.specs.maxFuel * 0.25));
    this.lowFuelWarned = false;
    this.emptyFuelWarned = false;
    this.audio.playShopPurchase();
    this._refreshStationModal();
  }

  buyUpgrade(upgId) {
    const u = UPGRADE_CATALOG.find((x) => x.id === upgId);
    if (!u || this.installedUpgrades.includes(upgId) || this.credits < u.cost) return;
    if (u.requires && !this.installedUpgrades.includes(u.requires)) return;
    const oldMaxHull = this.specs.maxHull;
    const oldMaxFuel = this.specs.maxFuel;
    this.credits -= u.cost;
    this.installedUpgrades.push(upgId);
    this.specs = computeShipSpecs(this.installedUpgrades);
    // Grant newly added hull/fuel capacity immediately so purchase feels rewarding!
    if (this.specs.maxHull > oldMaxHull) this.ship.hull += this.specs.maxHull - oldMaxHull;
    if (this.specs.maxFuel > oldMaxFuel) this.ship.fuel += (this.specs.maxFuel - oldMaxFuel) * 0.5;
    this.audio.playShopPurchase();
    this._refreshStationModal();
  }

  sellUpgrade(upgId) {
    const idx = this.installedUpgrades.indexOf(upgId);
    if (idx < 0) return;
    const u = UPGRADE_CATALOG.find((x) => x.id === upgId);
    if (!u) return;
    const refund = Math.round(u.cost * ECONOMY.SELL_REFUND_RATIO);
    this.installedUpgrades.splice(idx, 1);
    this.credits += refund;
    this.specs = computeShipSpecs(this.installedUpgrades);
    this.ship.hull = Math.min(this.ship.hull, this.specs.maxHull);
    this.ship.fuel = Math.min(this.ship.fuel, this.specs.maxFuel);
    if (!this.specs.landingAssist) this.ship.autoBrakeOn = false;
    this.audio.playShopPurchase();
    this._refreshStationModal();
  }

  engageSlipstreamJump() {
    if (!this.ship || !this.ship.landed) return;
    const gate = this.system.bodyById.get(this.ship.landedBodyId);
    if (!gate || gate.kind !== 'gate' || !gate.jumpMeta) return;
    const jm = gate.jumpMeta;
    const jumpPayout = this.missions.completeJumpMission();
    if (jumpPayout > 0) {
      this._awardMoney(jumpPayout);
    }
    this.closeModal();
    this.audio.playJump();
    this._enterSector(jm.nextSector, jm.routeRisk, jm.branchSalt, false);
  }

  callRescueTug() {
    if (!this.ship || !this.ship.alive || this.ship.landed) return;
    this.audio.unlock();
    this.closeModal();

    // Find nearest fuel-capable station/planet
    const safePads = this.system.bodies.filter((b) => b.landable && b.services && b.services.fuel);
    const pad = safePads.sort(
      (a, b) => Math.hypot(a.x - this.ship.x, a.y - this.ship.y) - Math.hypot(b.x - this.ship.x, b.y - this.ship.y)
    )[0] || this.system.bodies.find((b) => b.landable);

    if (!pad) return;

    // Steep real consequence: towing fee + light grapple hull wear (never fatal!)
    const fee = Math.min(this.credits, Math.round(ECONOMY.RESCUE_TUG_BASE_FEE + this.credits * ECONOMY.RESCUE_TUG_PERCENT));
    this.credits = Math.max(0, this.credits - fee);
    if (fee < 40 && this.installedUpgrades.length > 0) {
      // Salvage company impounds cheapest non-depended module if you couldn't pay!
      const ownedSet = new Set(this.installedUpgrades);
      const removable = this.installedUpgrades.find(
        (id) => !UPGRADE_CATALOG.some((other) => other.requires === id && ownedSet.has(other.id))
      );
      if (removable) {
        this.installedUpgrades = this.installedUpgrades.filter((id) => id !== removable);
        this.specs = computeShipSpecs(this.installedUpgrades);
      }
    }

    const rescued = createShipOnBody(this.system, pad, -Math.PI / 2, this.specs);
    rescued.fuel = Math.max(this.ship.fuel, Math.round(this.specs.maxFuel * ECONOMY.RESCUE_FUEL_GRANT));
    rescued.hull = Math.max(12, Math.min(this.specs.maxHull, this.ship.hull - ECONOMY.RESCUE_HULL_WEAR));
    rescued.stabilizerOn = this.ship.stabilizerOn;
    rescued.autoBrakeOn = this.ship.autoBrakeOn;
    this.ship = rescued;
    this.lowFuelWarned = false;
    this.emptyFuelWarned = false;
    this.camera.addShake(8);
    this.audio.playRoughLanding();
    this.sayVera('rescueTug', `V.E.R.A.: Salvage tug towed us to ${pad.name} (fee ₵ ${fee}, +35% emergency fuel).`);
  }

  _awardMoney(amount) {
    if (amount <= 0) return;
    this.credits += amount;
    this.score += amount;
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      this._saveBestScore(this.bestScore);
    }
  }

  _clearHeldInputs() {
    for (const k of Object.keys(this.kb)) this.kb[k] = false;
    for (const k of Object.keys(this.touch)) this.touch[k] = false;
    this.ui.el.btnSysview.classList.remove('active');
    document.querySelectorAll('.tc-btn.pressed').forEach((el) => el.classList.remove('pressed'));
  }

  _bindKeyboardAndPointer() {
    const preventCodes = new Set([
      'Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
      'Tab', 'Minus', 'Equal', 'NumpadAdd', 'NumpadSubtract',
    ]);

    window.addEventListener('keydown', (e) => {
      if (preventCodes.has(e.code)) e.preventDefault();
      this.audio.unlock();

      // Run-End screen: STRICTLY NO KEY STARTS A NEW RUN!
      if (this.modal === 'run_end') {
        return;
      }

      if (e.code === 'Escape') {
        if (this.modal) this.closeModal();
        else this.toggleModal('pause');
        return;
      }

      if (e.code === 'KeyT' && !e.repeat) {
        if (this.modal === 'map') this.closeModal();
        else if (!this.modal) this.toggleModal('map');
        return;
      }

      if (e.code === 'Enter' && !e.repeat) {
        if (!this.modal && this.ship && this.ship.alive && this.ship.landed) {
          this.openStationModal();
        }
        return;
      }

      // Block flight keys while modal is open
      if (this.modal) return;

      if (e.code === 'ArrowLeft') this.kb.left = true;
      else if (e.code === 'ArrowRight') this.kb.right = true;
      else if (e.code === 'ArrowUp') this.kb.prograde = true;
      else if (e.code === 'ArrowDown') this.kb.retrograde = true;
      else if (e.code === 'Space') this.kb.thrust = true;
      else if (e.code === 'KeyW') this.kb.warp = true;
      else if (e.code === 'KeyV') this.kb.systemView = true;
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-') this.kb.zoomOut = true;
      else if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '=' || e.key === '+') this.kb.zoomIn = true;
      else if (e.code === 'KeyS' && !e.repeat) this.toggleStabilizer();
      else if (e.code === 'Tab' && !e.repeat) this.cycleMissionTarget();
      else if (e.code === 'KeyB' && !e.repeat) this.toggleAutoBrake();
      else if (e.code === 'Digit0' && !e.repeat) this.camera.setAutoMode();
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'ArrowLeft') this.kb.left = false;
      else if (e.code === 'ArrowRight') this.kb.right = false;
      else if (e.code === 'ArrowUp') this.kb.prograde = false;
      else if (e.code === 'ArrowDown') this.kb.retrograde = false;
      else if (e.code === 'Space') this.kb.thrust = false;
      else if (e.code === 'KeyW') this.kb.warp = false;
      else if (e.code === 'KeyV') this.kb.systemView = false;
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-') this.kb.zoomOut = false;
      else if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '=' || e.key === '+') this.kb.zoomIn = false;
    });

    window.addEventListener('blur', () => this._clearHeldInputs());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this._clearHeldInputs();
    });

    // Mouse wheel smooth zoom on main canvas
    this.canvas.addEventListener('wheel', (e) => {
      if (this.modal) return;
      e.preventDefault();
      this.audio.unlock();
      const factor = Math.pow(1.0016, -e.deltaY);
      this.camera.adjustManualZoom(factor, this.system, window.innerWidth, window.innerHeight);
    }, { passive: false });

    // Pinch-to-zoom on canvas (two-finger touch)
    const activeTouches = new Map();
    let prevPinchDist = null;

    this.canvas.addEventListener('pointerdown', (e) => {
      this.audio.unlock();
      if (e.pointerType === 'touch') {
        if (!this.hasSeenTouch) {
          this.hasSeenTouch = true;
          this._updateTouchVisibility();
        }
        activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activeTouches.size === 2) {
          const pts = Array.from(activeTouches.values());
          prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        }
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!activeTouches.has(e.pointerId)) return;
      activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activeTouches.size === 2 && !this.modal) {
        const pts = Array.from(activeTouches.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (prevPinchDist && prevPinchDist > 12 && dist > 12) {
          const factor = dist / prevPinchDist;
          this.camera.adjustManualZoom(factor, this.system, window.innerWidth, window.innerHeight);
        }
        prevPinchDist = dist;
      }
    });

    const endTouch = (e) => {
      activeTouches.delete(e.pointerId);
      if (activeTouches.size < 2) prevPinchDist = null;
    };
    this.canvas.addEventListener('pointerup', endTouch);
    this.canvas.addEventListener('pointercancel', endTouch);

    window.addEventListener('resize', () => {
      this._updateTouchVisibility();
      if (this.modal === 'map') {
        this.ui.renderMapModal({
          system: this.system,
          ship: this.ship,
          missions: this.missions.missions,
          currentTargetId: this.targetId,
          prediction: this.prediction,
        });
      }
    });
  }

  _getCombinedControls() {
    return {
      left: this.kb.left || this.touch.left,
      right: this.kb.right || this.touch.right,
      prograde: this.kb.prograde || this.touch.prograde,
      retrograde: this.kb.retrograde || this.touch.retrograde,
      thrust: this.kb.thrust || this.touch.thrust,
      warp: this.kb.warp || this.touch.warp,
      systemView: this.kb.systemView || this.touch.systemView,
    };
  }

  _handleEvents(events) {
    for (const ev of events) {
      if (ev.type === 'liftoff') {
        if (!this.firstLiftoffDone) {
          this.firstLiftoffDone = true;
          this.sayVera('firstLiftoff');
        }
      } else if (ev.type === 'landing') {
        if (ev.quality === 'safe') {
          this.safeLandings++;
          this.audio.playSafeLanding();
          this.sayVera('safeLanding');
        } else {
          this.camera.addShake(Math.min(14, 5 + ev.damage * 0.25));
          this.renderer.spawnSparks(this.ship.x, this.ship.y, Math.cos(this.ship.angle), Math.sin(this.ship.angle), 18);
          this.audio.playRoughLanding();
          this.sayVera('roughLanding');
        }
      } else if (ev.type === 'booster') {
        this.camera.addShake(4);
        this.audio.playBooster();
        this.sayVera('booster');
      } else if (ev.type === 'debris_hit') {
        this.camera.addShake(9);
        this.renderer.spawnSparks(ev.x, ev.y, 0, -1, 16);
        this.audio.playRoughLanding();
      } else if (ev.type === 'death') {
        this.camera.addShake(18);
        this.renderer.spawnExplosion(ev.x, ev.y, 60);
        this.audio.playExplosion();
        this._clearHeldInputs();
        const isNewBest = this.score > 0 && this.score >= this.bestScore;
        setTimeout(() => {
          if (this.ship && !this.ship.alive) {
            this.modal = 'run_end';
            this.ui.renderRunEndModal({
              cause: ev.cause,
              score: this.score,
              bestScore: this.bestScore,
              isNewBest,
              sectorDepth: this.system.sectorDepth,
              missionsDone: this.missions.totalCompleted,
              safeLandings: this.safeLandings,
              bestSlingshot: this.bestSlingshot,
            });
          }
        }, 650);
      }
    }
  }

  _frame(nowMs) {
    const rawDt = (nowMs - this.lastFrameTime) / 1000;
    this.lastFrameTime = nowMs;
    const realDt = Math.min(MAX_FRAME_DT, Math.max(0.0001, rawDt));
    this.realTime += realDt;

    this.ui.tickMessage(realDt);

    const paused = this.modal === 'pause' || this.modal === 'map' || this.modal === 'station';
    const controls = paused || this.modal === 'run_end'
      ? { left: false, right: false, prograde: false, retrograde: false, thrust: false, warp: false, systemView: false }
      : this._getCombinedControls();

    // Time warp: ONLY while W / touch WARP is held! Normal 1× immediately on release!
    const deepSpace = this.system.sectorDepth >= 2 && this.nav && !this.nav.dominantBody && this.nav.nearestAlt > 260;
    this.warpFactor = controls.warp ? (deepSpace ? WARP.DEEP_SPACE : WARP.FAST) : WARP.NORMAL;

    // Fixed-timestep simulation loop (guarantees identical speed from 30 to 240 FPS!)
    if (!paused) {
      this.accumulator += realDt * this.warpFactor;
      const maxSteps = Math.ceil(this.warpFactor * 4) + 2;
      let steps = 0;

      while (this.accumulator >= SIM_DT && steps < maxSteps) {
        const events = stepSimulationTick(this.system, this.ship, this.specs, controls, this.simTick);
        this.simTick++;
        this.accumulator -= SIM_DT;
        steps++;

        if (events.length > 0) this._handleEvents(events);

        // Update missions & rewards
        const completions = this.missions.update(this.system, this.ship, SIM_DT, events);
        for (const c of completions) {
          this._awardMoney(c.payout);
          this.audio.playMissionComplete();
          const bonusTxt = c.bonusPaid > 0 ? ` (+₵${c.bonusPaid} express bonus!)` : '';
          this.sayVera('missionComplete', `CONTRACT COMPLETE: ${c.mission.title} — Paid ₵ ${c.payout}${bonusTxt}`);
          // Automatically point to next main objective when target reached!
          if (c.nextMain) {
            this.targetId = c.nextMain.targetId;
            this.selectedMissionId = c.nextMain.id;
          } else {
            const main = this.missions.getMainMission();
            if (main) {
              this.targetId = main.targetId;
              this.selectedMissionId = main.id;
            }
          }
        }

        // Spawn live engine exhaust & ground-effect dust particles
        if (this.ship.alive && this.ship.throttle > 0.02) {
          const backX = -Math.cos(this.ship.angle);
          const backY = -Math.sin(this.ship.angle);
          const nozX = this.ship.x + backX * 9;
          const nozY = this.ship.y + backY * 9;
          const jetSpd = 65 + this.ship.throttle * 130;
          const spread = (Math.random() - 0.5) * 28;
          this.renderer.spawnExhaust(
            nozX,
            nozY,
            this.ship.vx + backX * jetSpd - backY * spread,
            this.ship.vy + backY * jetSpd + backX * spread,
            this.ship.throttle,
            false
          );
          if (this.nav && this.nav.nearestBody && this.nav.nearestBody.landable && this.nav.nearestAlt < 42) {
            const b = this.nav.nearestBody;
            const nx = (this.ship.x - b.x) / (Math.hypot(this.ship.x - b.x, this.ship.y - b.y) || 1);
            const ny = (this.ship.y - b.y) / (Math.hypot(this.ship.x - b.x, this.ship.y - b.y) || 1);
            const side = Math.random() < 0.5 ? -1 : 1;
            this.renderer.spawnExhaust(
              b.x + nx * (b.radius + 2),
              b.y + ny * (b.radius + 2),
              b.vx + (-ny * side * 42) + nx * 18,
              b.vy + (nx * side * 42) + ny * 18,
              this.ship.throttle,
              true
            );
          }
        }
      }

      // Update visual particles smoothly in real-time * warp
      this.renderer.updateParticles(realDt * Math.min(2.5, this.warpFactor));
    }

    // Refresh nav & trajectory prediction whenever simulation advanced (at most 60 Hz!)
    const targetObj = this.getTargetObject();
    if (this.simTick !== this.lastPredTick || !this.prediction) {
      this.lastPredTick = this.simTick;
      this.nav = evaluateDominantBody(this.system, this.ship.x, this.ship.y, this.ship.dominantBodyId);
      this.prediction = predictTrajectory(this.system, this.ship, this.specs, this.simTick, targetObj);

      // Track best slingshot gain & V.E.R.A. praise
      if (this.prediction && this.prediction.slingshot && this.prediction.slingshot.deltaV > this.bestSlingshot) {
        if (this.prediction.slingshot.deltaV >= 24 && this.bestSlingshot < 24) {
          this.sayVera('slingshot');
        }
        this.bestSlingshot = this.prediction.slingshot.deltaV;
      }

      // Contextual V.E.R.A. fuel / hazard advisories
      if (this.ship.alive && !this.ship.landed) {
        const fuelPct = this.ship.fuel / this.specs.maxFuel;
        if (fuelPct <= 0 && !this.emptyFuelWarned) {
          this.emptyFuelWarned = true;
          this.sayVera('emptyFuel');
        } else if (fuelPct < 0.18 && fuelPct > 0 && !this.lowFuelWarned) {
          this.lowFuelWarned = true;
          this.sayVera('lowFuel');
        }
        if (this.ship.heat > 58 && !this.heatWarned) {
          this.heatWarned = true;
          this.sayVera('heatWarn');
        } else if (this.ship.heat < 20) {
          this.heatWarned = false;
        }
        if (this.ship.radiation > 58 && !this.radWarned) {
          this.radWarned = true;
          this.sayVera('radWarn');
        } else if (this.ship.radiation < 20) {
          this.radWarned = false;
        }
      }
    }

    // Imminent impact warning chime (ONLY when imminent!)
    if (!paused && this.ship.alive && this.prediction && this.prediction.impact && this.prediction.impact.imminent) {
      this.audio.playImminentWarning(this.realTime);
    }

    // Continuous engine & RCS sound update
    this.audio.updateContinuous(
      this.ship.alive ? this.ship.throttle : 0,
      this.ship.alive ? Math.abs(this.ship.rcsCmd) : 0,
      paused || this.modal === 'run_end'
    );

    // Smooth render interpolation between prev and curr tick for silky 60–240 FPS!
    const alpha = paused ? 1 : Math.max(0, Math.min(1, this.accumulator / SIM_DT));
    const renderShipX = this.ship.prevX + (this.ship.x - this.ship.prevX) * alpha;
    const renderShipY = this.ship.prevY + (this.ship.y - this.ship.prevY) * alpha;
    const renderShipAngle = this.ship.prevAngle + angleDiff(this.ship.prevAngle, this.ship.angle) * alpha;

    const isMobile = this.isMobileLayout();
    const safeInsets = this.ui.getSafeInsets(isMobile, this.isTouchVisible());

    // Update smooth framing camera
    this.camera.update(realDt, {
      system: this.system,
      shipX: renderShipX,
      shipY: renderShipY,
      ship: this.ship,
      targetObj,
      prediction: this.prediction,
      nav: this.nav,
      viewW: window.innerWidth,
      viewH: window.innerHeight,
      safeInsets,
      holdSystemView: controls.systemView,
      zoomInHeld: !paused && this.kb.zoomIn,
      zoomOutHeld: !paused && this.kb.zoomOut,
    });

    // Render world & guidance
    this.renderer.render({
      system: this.system,
      ship: this.ship,
      shipX: renderShipX,
      shipY: renderShipY,
      shipAngle: renderShipAngle,
      specs: this.specs,
      installedUpgrades: this.installedUpgrades,
      camera: this.camera,
      prediction: this.prediction,
      nav: this.nav,
      targetObj,
      activeMissions: this.missions.missions,
      simTime: this.simTick * SIM_DT,
      realTime: this.realTime,
      realDt,
      safeInsets,
      isMobile,
    });

    // Update HUD DOM
    this.ui.updateHUD({
      system: this.system,
      ship: this.ship,
      specs: this.specs,
      nav: this.nav,
      camera: this.camera,
      warpFactor: this.warpFactor,
      credits: this.credits,
      score: this.score,
      activeMission: this.getActiveSelectedMission(),
      targetObj,
    });

    requestAnimationFrame((t) => this._frame(t));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new EscapeVGame();
});
