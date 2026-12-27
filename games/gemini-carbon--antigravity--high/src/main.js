/**
 * Escape-V — Main Game Coordinator, Fixed-Timestep Simulation Loop & State Persistence
 *
 * Frame-rate independence (30 to 240+ FPS):
 * - Physics advances strictly in fixed discrete ticks DT = 1/60 s.
 * - Time Warp (holding W) advances simulation time by WARP_FACTOR * realDt,
 *   running extra fixed ticks without altering thruster forces or control responsiveness.
 * - Rendering interpolates smoothly between (tick - 1) and (tick) by accumulator fraction alpha.
 */

import { SIM, SHIP_BASE } from './config.js';
import { lerp, lerpAngle, TAU } from './math.js';
import { EphemerisCache, evaluateSystemAtTime, BODY_STRIDE } from './ephemeris.js';
import { stepShipPhysics, predictTrajectory } from './physics.js';
import { Universe } from './universe.js';
import { MissionManager } from './missions.js';
import { computeShipStats, canBuyUpgrade, getSellPrice, getUpgradeById } from './upgrades.js';
import { AudioEngine } from './audio.js';
import { Renderer } from './renderer.js';
import { InputManager } from './input.js';
import { UIManager } from './ui.js';

const STORAGE_BEST_SCORE = 'escape_v_best_score_v1';
const STORAGE_SETTINGS = 'escape_v_settings_v1';

export class EscapeVGame {
  constructor() {
    this.settings = this._loadSettings();
    this.bestScore = this._loadBestScore();

    this.canvas = document.getElementById('game-canvas');
    this.audio = new AudioEngine(this.settings.soundOn);
    this.renderer = new Renderer(this.canvas);
    this.ephem = new EphemerisCache();

    this.universe = null;
    this.system = null;
    this.missions = null;
    this.ship = null;
    this.stats = computeShipStats([]);

    this.tick = 0;
    this.prevTick = 0;
    this.accumulator = 0;
    this.prevShip = null;
    this.interpBodies = new Float64Array(64 * BODY_STRIDE);
    this.lastTrajectory = null;
    this.jumpTransitionTimer = 0;
    this.warnedZeroFuel = false;

    this.ui = new UIManager(this);
    this.input = new InputManager(this, this.canvas);

    window.addEventListener('resize', () => this.renderer.resize());

    this.startNewRun();
    this._lastRafTime = performance.now();
    requestAnimationFrame((now) => this._frame(now));
  }

  _loadBestScore() {
    try {
      const raw = localStorage.getItem(STORAGE_BEST_SCORE);
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
    } catch (_) {
      return 0;
    }
  }

  saveBestScore() {
    try {
      localStorage.setItem(STORAGE_BEST_SCORE, String(Math.floor(this.bestScore)));
    } catch (_) {}
  }

  _loadSettings() {
    const defaults = { soundOn: true, skipStory: false, touchMode: 'auto' };
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return {
        soundOn: typeof parsed.soundOn === 'boolean' ? parsed.soundOn : true,
        skipStory: typeof parsed.skipStory === 'boolean' ? parsed.skipStory : false,
        touchMode: ['auto', 'on', 'off'].includes(parsed.touchMode) ? parsed.touchMode : 'auto',
      };
    } catch (_) {
      return defaults;
    }
  }

  saveSettings() {
    try {
      localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(this.settings));
    } catch (_) {}
  }

  toggleSound() {
    this.settings.soundOn = !this.settings.soundOn;
    this.audio.setEnabled(this.settings.soundOn);
    this.saveSettings();
  }

  toggleStabilizer() {
    if (this.ship && !this.ship.destroyed) {
      this.ship.stabilizerOn = !this.ship.stabilizerOn;
      this.audio.playUiBlip(this.ship.stabilizerOn ? 640 : 380);
    }
  }

  /**
   * Initialize a brand-new procedural run safely landed on Vespera Pad with a first objective.
   */
  startNewRun(explicitSeed = null) {
    const seed =
      explicitSeed !== null
        ? explicitSeed >>> 0
        : ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 0x12345678;

    this.input.resetAllHeld();
    this.ui.closeModal();
    this.renderer.particles.length = 0;

    this.universe = new Universe(seed);
    this.system = this.universe.getCurrentSystem();
    this.tick = 0;
    this.prevTick = 0;
    this.accumulator = 0;
    this.jumpTransitionTimer = 0;
    this.warnedZeroFuel = false;

    this.stats = computeShipStats([]);

    // Find safe starter planet Vespera
    let startIdx = this.system.bodies.findIndex((b) => b.name === 'Vespera');
    if (startIdx < 0) {
      startIdx = this.system.bodies.findIndex((b) => b.landable);
    }
    const startBody = this.system.bodies[startIdx];

    // Spawn encounters & missions BEFORE binding ephemeris buffer size so bodyCount is final!
    this.ship = {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      angle: startBody.stationAngle,
      angVel: 0,
      throttle: 0,
      currentAccel: 0,
      rcsTorque: 0,
      stabilizerOn: true, // On at start of every run!
      stabilizerHoldTimer: 0,
      landed: true,
      landedBodyIndex: startIdx,
      landedAngle: startBody.stationAngle,
      liftoffBodyIndex: -1,
      liftoffGraceTicks: 0,
      refBodyIndex: startIdx,
      nearestBodyIndex: startIdx,
      refTransitionTimer: 0,
      fuel: SHIP_BASE.maxFuel,
      hull: SHIP_BASE.maxHull,
      sputtering: false,
      scooping: false,
      heatLoad: 0,
      radLoad: 0,
      debrisCooldown: 0,
      fluxCooldown: 0,
      money: 90, // Modest starter pocket float (does NOT count toward mission score!)
      score: 0,
      upgrades: [],
      aidLandingOn: false,
      aidOrbitOn: false,
      activeAidLabel: '',
      destroyed: false,
      destroyReason: '',
    };

    // Pre-create missions (which also appends system orbital encounters) then bind ephemeris
    this.missions = new MissionManager(seed);
    // Temporarily evaluate base system so starter mission distance measurement works
    this.ephem.bindSystem(this.system);
    const bState = this.ephem.getBodyAtTick(this.system, 0, startIdx);
    const padR = startBody.radius + SIM.SHIP_RADIUS;
    this.ship.x = bState.x + Math.cos(startBody.stationAngle) * padR;
    this.ship.y = bState.y + Math.sin(startBody.stationAngle) * padR;
    this.ship.vx = bState.vx;
    this.ship.vy = bState.vy;

    this.missions.populateForSystem(this, true);
    // Rebind ephemeris to include spawned orbital pods/salvage signals
    this.ephem.bindSystem(this.system);
    this._ensureInterpBuffer();

    this.prevShip = this._snapshotShip();
    this.prevTick = this.tick;
    this.renderer.resetCameraForShip(this.ship.x, this.ship.y, 1.75);

    const intro = this.missions.pickLine('start');
    const isTouch = document.body.classList.contains('show-touch');
    const introText = isTouch
      ? intro.text.replace('SPACE', 'BURN').replace('ENTER', 'OPEN STATION')
      : intro.text;
    this.ui.showComms(intro.speaker, introText, 7.5, true);
  }

  _ensureInterpBuffer() {
    const needed = this.system.bodies.length * BODY_STRIDE;
    if (this.interpBodies.length < needed) {
      this.interpBodies = new Float64Array(needed + 16 * BODY_STRIDE);
    }
  }

  _snapshotShip() {
    return {
      x: this.ship.x,
      y: this.ship.y,
      vx: this.ship.vx,
      vy: this.ship.vy,
      angle: this.ship.angle,
    };
  }

  selectTarget(targetSpec) {
    this.missions.activeTarget = targetSpec;
    this.renderer.enableAutoZoom();
    this.audio.playUiBlip(660);
  }

  cycleMissionTarget() {
    if (this.ship.destroyed) return;
    const next = this.missions.cycleNextMission();
    if (next) {
      this.renderer.enableAutoZoom();
      this.audio.playUiBlip(600);
    }
  }

  buyUpgrade(upgradeId) {
    const check = canBuyUpgrade(this.ship, upgradeId);
    if (!check.ok) return false;
    const up = getUpgradeById(upgradeId);
    const oldStats = this.stats;
    this.ship.money -= up.cost;
    this.ship.upgrades.push(upgradeId);
    this.stats = computeShipStats(this.ship.upgrades);

    // Grant newly added tank/hull capacity immediately
    if (this.stats.maxFuel > oldStats.maxFuel) {
      this.ship.fuel += this.stats.maxFuel - oldStats.maxFuel;
    }
    if (this.stats.maxHull > oldStats.maxHull) {
      this.ship.hull += this.stats.maxHull - oldStats.maxHull;
    }
    this.audio.playChime([523.25, 659.25, 880]);
    return true;
  }

  sellUpgrade(upgradeId) {
    const idx = this.ship.upgrades.indexOf(upgradeId);
    if (idx < 0) return false;
    const refund = getSellPrice(upgradeId);
    this.ship.upgrades.splice(idx, 1);
    this.ship.money += refund; // Refund restores credits without inflating mission score
    this.stats = computeShipStats(this.ship.upgrades);
    this.ship.fuel = Math.min(this.ship.fuel, this.stats.maxFuel);
    this.ship.hull = Math.min(this.ship.hull, this.stats.maxHull);
    if (!this.stats.hasLandingAid) this.ship.aidLandingOn = false;
    if (!this.stats.hasOrbitAid) this.ship.aidOrbitOn = false;
    this.audio.playUiBlip(480);
    return true;
  }

  // --- Physics & World Event Callbacks ---

  onShipLanded(bodyIndex, impactResult) {
    const isRough = impactResult.severity !== 'SAFE';
    this.audio.playTouchdown(isRough);
    this.missions.handleLanding(this, bodyIndex, impactResult);
    const line = this.missions.pickLine(isRough ? 'landedRough' : 'landedSafe');
    this.ui.showComms(line.speaker, line.text, 5.5, true);
  }

  onHullDamage(dmg, message) {
    this.audio.playTouchdown(true);
    this.ui.showComms('HULL TELEMETRY', message, 4.0, false);
  }

  onDebrisDeflected() {
    this.audio.playUiBlip(920, 0.04, 'triangle', 0.14);
  }

  onFluxBoost(ring) {
    this.audio.playJumpSweep();
    this.ui.showComms('FLUX GATE TELEMETRY', `${ring.name} magnetic impulse engaged (+${ring.boostDv} m/s)!`, 4.0, false);
  }

  onMissionCompleted(bannerText, line) {
    this.audio.playChime([523.25, 659.25, 783.99, 1046.5]);
    this.ui.showComms(line.speaker, `${bannerText} — ${line.text}`, 6.5, true);
  }

  onDiscovery(bannerText, line) {
    this.audio.playChime([587.33, 783.99, 987.77]);
    this.ui.showComms(line.speaker, `${bannerText} — ${line.text}`, 6.5, true);
  }

  onShipDestroyed(reason) {
    this.audio.playExplosion();
    this.renderer.spawnExplosion(this.ship.x, this.ship.y, this.ship.vx, this.ship.vy);
    this.input.resetAllHeld();
    if (this.ship.score > this.bestScore) {
      this.bestScore = this.ship.score;
      this.saveBestScore();
    }
    this.ui.showGameOverModal(reason);
  }

  onTriggerInterstellarJump(gate) {
    const [gx, gy] = gate.targetKey.split(',').map(Number);
    const arrivalAngle = gate.bearing + Math.PI;

    this.system = this.universe.travelTo(gx, gy);
    this.jumpTransitionTimer = 1.3;
    this.audio.playJumpSweep();

    // Place ship inbound well inside the new system's heliopause with safe prograde orbital drift
    const entryR = this.system.heliopauseRadius * 0.78;
    const entryX = Math.cos(arrivalAngle) * entryR;
    const entryY = Math.sin(arrivalAngle) * entryR;
    const vCirc = Math.sqrt(this.system.totalStarMu / entryR) * 0.78;
    const inwardSpeed = 48;

    const tanX = -Math.sin(arrivalAngle);
    const tanY = Math.cos(arrivalAngle);
    const inX = -Math.cos(arrivalAngle);
    const inY = -Math.sin(arrivalAngle);

    this.ship.x = entryX;
    this.ship.y = entryY;
    this.ship.vx = tanX * vCirc + inX * inwardSpeed;
    this.ship.vy = tanY * vCirc + inY * inwardSpeed;
    this.ship.angle = Math.atan2(this.ship.vy, this.ship.vx);
    this.ship.angVel = 0;
    this.ship.throttle = 0;
    this.ship.landed = false;
    this.ship.landedBodyIndex = -1;
    this.ship.refBodyIndex = 0;
    this.ship.nearestBodyIndex = 0;

    // Populate encounters & contracts in the new system, then rebind ephemeris cache
    this.ephem.bindSystem(this.system);
    this.missions.handleSystemJumpCompleted(this, gate.targetKey);
    this.ephem.bindSystem(this.system);
    this._ensureInterpBuffer();

    this.prevShip = this._snapshotShip();
    this.prevTick = this.tick;
    this.renderer.resetCameraForShip(this.ship.x, this.ship.y, 0.08);
    this.renderer.enableAutoZoom();

    const line = this.missions.pickLine('jumpArrival');
    this.ui.showComms(line.speaker, `Arrived in ${this.system.name} (${this.system.archetype}). ${line.text}`, 7.0, true);
  }

  /**
   * Main requestAnimationFrame loop (consistent simulation speed from 30 to 240+ FPS).
   */
  _frame(now) {
    const rawDt = (now - this._lastRafTime) / 1000;
    this._lastRafTime = now;
    const realDt = Math.min(Math.max(rawDt, 0.0005), 0.1);

    const paused = this.ui.isPausedByModal();
    this.input.updateContinuousZoom(realDt);

    if (!paused) {
      const warpMult = this.input.controls.timeWarp && !this.ship.destroyed ? SIM.WARP_FACTOR : 1;
      this.accumulator += realDt * warpMult;

      // Cap catch-up steps per frame to avoid spiral of death on backgrounded tab
      const maxSteps = 24;
      let steps = 0;
      while (this.accumulator >= SIM.DT && steps < maxSteps) {
        this.prevShip = this._snapshotShip();
        this.prevTick = this.tick;
        stepShipPhysics(this, this.input.controls);
        this.missions.updateInFlight(this, SIM.DT);

        if (this.ship.fuel <= 0 && !this.warnedZeroFuel) {
          this.warnedZeroFuel = true;
          const line = this.missions.pickLine('lowFuel');
          this.ui.showComms(line.speaker, line.text, 7.0, false);
        } else if (this.ship.fuel > 5) {
          this.warnedZeroFuel = false;
        }

        this.accumulator -= SIM.DT;
        steps += 1;
      }
      if (steps === maxSteps) {
        this.accumulator = 0;
      }

      if (this.jumpTransitionTimer > 0) {
        this.jumpTransitionTimer = Math.max(0, this.jumpTransitionTimer - realDt);
      }
    }

    // Sub-tick visual interpolation factor alpha in [0..1)
    const alpha = paused ? 1 : this.accumulator / SIM.DT;
    const prev = this.prevShip || this.ship;
    const renderShip = {
      x: lerp(prev.x, this.ship.x, alpha),
      y: lerp(prev.y, this.ship.y, alpha),
      vx: lerp(prev.vx, this.ship.vx, alpha),
      vy: lerp(prev.vy, this.ship.vy, alpha),
      angle: lerpAngle(prev.angle, this.ship.angle, alpha),
    };

    const interpSimTime = lerp(this.prevTick, this.tick, alpha) * SIM.DT;
    evaluateSystemAtTime(this.system, Math.max(0, interpSimTime), this.interpBodies, 0);

    // Resolve active Target telemetry & compute bit-exact future trajectory prediction
    const targetForPredictor = this.missions.resolveTargetTelemetry(this, null);
    const trajectory = predictTrajectory(this, targetForPredictor);
    this.lastTrajectory = trajectory;

    const targetForRender = this.missions.resolveTargetTelemetry(this, this.interpBodies);

    if (!paused) {
      this.renderer.updateParticles(this, renderShip, realDt);
    }
    this.renderer.updateCamera(
      this,
      renderShip,
      this.interpBodies,
      targetForRender,
      trajectory,
      this.input.controls,
      realDt
    );

    this.renderer.render(
      this,
      renderShip,
      this.interpBodies,
      Math.max(0, interpSimTime),
      targetForRender,
      trajectory,
      realDt
    );

    this.ui.updateHUD(
      renderShip,
      this.interpBodies,
      targetForRender,
      trajectory,
      this.input.controls,
      realDt
    );
    this.audio.updateContinuous(this, paused, realDt);

    requestAnimationFrame((t) => this._frame(t));
  }
}

// Boot Escape-V
const game = new EscapeVGame();
window.__ESCAPE_V__ = game;
