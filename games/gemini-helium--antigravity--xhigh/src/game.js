// Main Escape-V game controller.
// Decouples real-time display rate (30–240+ fps) from deterministic fixed-step RK4 physics,
// manages smooth auto/player/system-view camera framing, multi-touch pinch zoom,
// mission flow, sector jumping, rescue towing, particle effects, and localStorage persistence.

import { generateRunSeed } from './prng.js';
import { generateStarSystem, getBodyState, getOrbitalPointState } from './universe.js';
import { computeShipStats, getUpgradeSellValue, BASE_SHIP } from './upgrades.js';
import { FIXED_DT, stepShipPhysics, findNearestBody } from './physics.js';
import { computeGuidance } from './guidance.js';
import { generateSectorMissions, createNextMainMission, resolveTargetState } from './missions.js';
import { SoundEngine } from './audio.js';
import { Renderer } from './renderer.js';
import { UIController } from './ui.js';
import { clamp, smoothDamp, formatMoney, wrapAngle } from './math.js';

const BEST_SCORE_KEY = 'escape_v_best_score';
const SKIP_STORY_KEY = 'escape_v_skip_story';
const MIN_ZOOM_FLOOR = 0.04;
const MAX_ZOOM = 2.6;

export class EscapeVGame {
  constructor(root) {
    this.root = root;
    this.canvas = root.querySelector('#game-canvas');
    this.renderer = new Renderer(this.canvas);
    this.sound = new SoundEngine();

    this.ui = new UIController(root.querySelector('#ui-root'), {
      onStartGame: () => this.startPlay(),
      onNewRun: () => this.newRun(true),
      onCloseModal: () => this.closeModal(),
      onToggleMap: () => this.toggleMap(),
      onTogglePause: () => this.togglePause(),
      onOpenStation: () => this.openStation(),
      onRescueTow: () => this.triggerRescueTow(),
      onDismissDialogue: () => { this.dialogue = null; },
      onToggleStabilizer: () => this.toggleStabilizer(),
      onNextMission: () => this.cycleMissionTarget(),
      onEnableAutoZoom: () => {
        this.manualZoom = false;
        this.showToast('AUTO VIEW ON', '');
      },
      onHoldAction: (action, down) => {
        this.sound.unlock();
        this.touchInput[action] = down;
      },
      onAcceptMission: (id) => this.acceptMission(id),
      onSelectMission: (id) => this.selectMission(id),
      onPickTarget: (target) => this.pickTarget(target),
      onBuyFuel: (amt) => this.buyFuel(amt),
      onBuyHull: (amt) => this.buyHull(amt),
      onBuyUpgrade: (id) => this.buyUpgrade(id),
      onSellUpgrade: (id) => this.sellUpgrade(id),
      onToggleMute: () => this.sound.toggleMute(),
      onToggleSkipStory: () => this.toggleSkipStory(),
      onToggleTouch: () => this.toggleTouchOverride(),
      onEndRun: () => this.forceEndRun('Mission aborted by pilot'),
    });

    this.keys = new Set();
    this.touchInput = {
      left: false, right: false, prograde: false, retrograde: false,
      thrust: false, warp: false, sysView: false,
    };
    this.activePointers = new Map();
    this.pinchLastDist = null;

    this.mode = 'title'; // 'title' | 'playing' | 'map' | 'station' | 'paused' | 'gameover'
    this.bestScore = this.loadBestScore();
    this.skipStory = this.loadSkipStory();
    this.touchDetected = ('ontouchstart' in window) || window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 680;
    this.touchOverride = false;
    this.ui.setTouchEnabled(this.touchDetected);

    this.particles = [];
    this.accumulator = 0;
    this.lastFrameMs = performance.now();
    this.realTime = 0;
    this.shake = 0;
    this.toast = null;
    this.dialogue = null;
    this.refBanner = null;
    this.guidance = null;
    this.warpFactor = 1;
    this.manualZoom = false;
    this.manualZoomVal = 0.55;
    this.cam = { x: 0, y: 0, zoom: 0.55 };
    this.guidanceTimer = 0;
    this.lastMapRedraw = 0;

    this.newRun(false);
    this.bindEvents();
    this.renderer.resize();
    this.exposeDebugHandle();
    requestAnimationFrame((t) => this.loop(t));
  }

  loadBestScore() {
    try {
      return Math.max(0, parseInt(localStorage.getItem(BEST_SCORE_KEY) || '0', 10) || 0);
    } catch { return 0; }
  }

  saveBestScore(val) {
    if (val > this.bestScore) {
      this.bestScore = val;
      try { localStorage.setItem(BEST_SCORE_KEY, String(val)); } catch {}
    }
  }

  loadSkipStory() {
    try { return localStorage.getItem(SKIP_STORY_KEY) === '1'; } catch { return false; }
  }

  toggleSkipStory() {
    this.skipStory = !this.skipStory;
    try { localStorage.setItem(SKIP_STORY_KEY, this.skipStory ? '1' : '0'); } catch {}
    if (this.skipStory) this.dialogue = null;
    return this.skipStory;
  }

  toggleTouchOverride() {
    this.touchOverride = !this.touchOverride;
    this.ui.setTouchEnabled(this.touchOverride || this.touchDetected);
    return this.touchOverride;
  }

  newRun(enterPlaying = true) {
    this.runSeed = generateRunSeed();
    this.upgrades = {};
    this.stats = computeShipStats(this.upgrades);
    this.money = 120;
    this.score = 0;
    this.sectorReached = 0;
    this.missionsDone = 0;
    this.simTime = 0;
    this.particles = [];
    this.shake = 0;
    this.toast = null;
    this.dialogue = null;
    this.refBanner = null;
    this.manualZoom = false;
    this.rescueUsedInSector = false;

    this.enterSector(0, true);
    if (enterPlaying) {
      this.mode = 'playing';
      this.ui.hideModal();
      this.sound.unlock();
      this.showWelcomeDialogue();
    } else {
      this.mode = 'title';
      this.ui.showTitleScreen(this.bestScore, this.runSeed, this.sound.isMuted());
    }
  }

  startPlay() {
    this.sound.unlock();
    this.sound.playClick();
    this.mode = 'playing';
    this.ui.hideModal();
    this.showWelcomeDialogue();
  }

  showWelcomeDialogue() {
    if (this.missions && this.missions[0]) {
      this.say(this.missions[0].speaker, this.missions[0].line, 8.5);
    }
  }

  enterSector(sectorIndex, isFreshRun = false) {
    this.sectorReached = Math.max(this.sectorReached, sectorIndex);
    this.rescueUsedInSector = false;
    this.system = generateStarSystem(this.runSeed, sectorIndex);
    this.sound.setArchetypeMood(this.system.archetype.id);

    // Choose safe starting location: Haven on Sector 0, or first safe depot planet in Sector 1+
    const startBody = isFreshRun
      ? (this.system.bodyById['pl-haven'] || this.system.bodies.find((b) => b.landable && b.hasDepot) || this.system.bodies.find((b) => b.landable))
      : (this.system.bodies.find((b) => b.landable && b.hasDepot) || this.system.bodies.find((b) => b.landable));

    const surfAngle = startBody.padAngle || -Math.PI / 2;
    const bs = getBodyState(this.system, startBody, this.simTime);
    const sx = bs.x + Math.cos(surfAngle) * (startBody.radius + BASE_SHIP.landingRadius);
    const sy = bs.y + Math.sin(surfAngle) * (startBody.radius + BASE_SHIP.landingRadius);

    this.ship = {
      state: 'landed',
      landedBodyId: startBody.id,
      landedAngle: surfAngle,
      liftoffBodyId: null,
      liftoffGrace: 0,
      x: sx,
      y: sy,
      vx: bs.vx,
      vy: bs.vy,
      angle: surfAngle,
      omega: 0,
      throttle: 0,
      rcsPower: 0,
      fuel: isFreshRun ? this.stats.maxFuel : Math.max(this.ship ? this.ship.fuel : 0, this.stats.maxFuel * 0.55),
      hull: isFreshRun ? this.stats.maxHull : Math.max(this.ship ? this.ship.hull : 0, this.stats.maxHull * 0.6),
      heat: 0,
      envHeat: 0,
      envRad: 0,
      inShadow: false,
      inBeam: false,
      scoopRate: 0,
      stabilizerOn: true,
      wasHoldingOrient: false,
      orientStabilizeLatch: false,
      timeSinceTurn: 0,
      assistMode: null,
      dominantBody: startBody,
      damageFlash: 0,
      debrisCooldown: 0,
      boostCooldown: 0,
      slingTrackId: null,
      slingEntrySpeed: 0,
      slingMinAlt: 0,
      slingRewarded: false,
      deathReason: '',
    };

    this.missions = generateSectorMissions(this.system, sx, sy, this.simTime, this.missionsDone);
    const firstMain = this.missions.find((m) => m.slot === 'main') || this.missions[0];
    this.activeMissionId = firstMain ? firstMain.id : null;
    this.currentTarget = firstMain ? firstMain.target : { kind: 'gate', refId: this.system.jumpGate.id };

    this.cam.x = sx;
    this.cam.y = sy;
    this.cam.zoom = 1.05;
    this.manualZoom = false;

    this.guidance = this.buildGuidance();
    if (!isFreshRun) {
      this.sound.playJumpWarp();
      this.showToast(`ARRIVED · ${this.system.name}`, '');
      this.say('mira', `Welcome to ${this.system.name} (${this.system.archetype.label}). Watch new hazards and bigger payouts.`, 8);
    }
  }

  say(speaker, line, dur = 6.5) {
    if (this.skipStory || !line) return;
    this.dialogue = { speaker, line, timer: dur };
  }

  showToast(text, kind = '', dur = 2.6) {
    this.toast = { text, kind, timer: dur };
  }

  addMissionReward(amount) {
    const val = Math.round(amount);
    this.money += val;
    this.score += val; // Score = all money earned from missions, including spent money!
    this.saveBestScore(this.score);
  }

  getActiveMission() {
    if (!this.currentTarget) return null;
    return this.missions.find(
      (m) => m.accepted && m.target.kind === this.currentTarget.kind && m.target.refId === this.currentTarget.refId,
    ) || null;
  }

  getStationContext() {
    // Allow opening station when landed on a depot planet OR flying inside a Sky-Dock's ring!
    if (this.ship.state === 'landed') {
      const b = this.system.bodyById[this.ship.landedBodyId];
      if (b && b.hasDepot) return { kind: 'body', name: b.name, hasUpgrades: b.hasUpgrades, obj: b };
    } else if (this.ship.state === 'flying') {
      for (const st of this.system.stations) {
        const s = getOrbitalPointState(this.system, st, this.simTime);
        if (Math.hypot(this.ship.x - s.x, this.ship.y - s.y) <= st.dockRadius + 14) {
          return { kind: 'station', name: st.name, hasUpgrades: st.hasUpgrades, obj: st };
        }
      }
    }
    return null;
  }

  canOfferRescueTow() {
    if (this.ship.state === 'destroyed') return false;
    if (this.ship.fuel > 0.35) return false;
    // Allow emergency tow whenever stranded with 0 fuel (whether drifting or landed off-depot!)
    return true;
  }

  triggerRescueTow() {
    if (!this.canOfferRescueTow()) return;
    this.sound.playClick();
    // Emergency Recovery: costs 30% of current wallet (never touches score!), or if broke, drops you at nearest depot with 30% tank!
    const depot = this.system.bodies.find((b) => b.landable && b.hasDepot);
    const fee = Math.min(this.money, Math.max(40, Math.round(this.money * 0.3)));
    if (this.ship.state === 'landed' && !this.getStationContext() && depot) {
      // Fuel pod drop right where you are, or tow back to depot!
      const bs = getBodyState(this.system, depot, this.simTime);
      const pa = depot.padAngle || -Math.PI / 2;
      this.ship.landedBodyId = depot.id;
      this.ship.landedAngle = pa;
      this.ship.x = bs.x + Math.cos(pa) * (depot.radius + BASE_SHIP.landingRadius);
      this.ship.y = bs.y + Math.sin(pa) * (depot.radius + BASE_SHIP.landingRadius);
      this.ship.vx = bs.vx;
      this.ship.vy = bs.vy;
      this.ship.angle = pa;
      this.ship.omega = 0;
      this.ship.dominantBody = depot;
    } else if (depot) {
      const bs = getBodyState(this.system, depot, this.simTime);
      const pa = depot.padAngle || -Math.PI / 2;
      this.ship.state = 'landed';
      this.ship.landedBodyId = depot.id;
      this.ship.landedAngle = pa;
      this.ship.x = bs.x + Math.cos(pa) * (depot.radius + BASE_SHIP.landingRadius);
      this.ship.y = bs.y + Math.sin(pa) * (depot.radius + BASE_SHIP.landingRadius);
      this.ship.vx = bs.vx;
      this.ship.vy = bs.vy;
      this.ship.angle = pa;
      this.ship.omega = 0;
      this.ship.throttle = 0;
      this.ship.assistMode = null;
      this.ship.dominantBody = depot;
    }
    this.money = Math.max(0, this.money - fee);
    this.ship.fuel = Math.max(this.ship.fuel, this.stats.maxFuel * 0.32);
    this.rescueUsedInSector = true;
    this.showToast(`TOWED TO DEPOT (-${formatMoney(fee)})`, 'warn', 3.4);
    this.say('mira', fee > 0 ? `Guild tug got you back for ${formatMoney(fee)}. Next time pack snacks.` : 'Free Guild tow—consider this a polite warning.', 6.5);
  }

  toggleStabilizer() {
    this.ship.stabilizerOn = !this.ship.stabilizerOn;
    this.sound.playToggle(this.ship.stabilizerOn);
    this.showToast(this.ship.stabilizerOn ? 'STABILIZER ON' : 'STABILIZER OFF', this.ship.stabilizerOn ? '' : 'warn', 1.4);
  }

  toggleAssist(modeName) {
    if (modeName === 'brake' && !this.stats.hasLanderOs) return;
    if (modeName === 'circularize' && !this.stats.hasKeplerOs) return;
    this.ship.assistMode = this.ship.assistMode === modeName ? null : modeName;
    this.sound.playToggle(Boolean(this.ship.assistMode));
    this.showToast(this.ship.assistMode ? `${modeName.toUpperCase()} ARMED` : 'AUTOPILOT OFF', '', 1.6);
  }

  cycleMissionTarget() {
    const accepted = this.missions.filter((m) => m.accepted);
    if (accepted.length === 0) {
      this.currentTarget = { kind: 'gate', refId: this.system.jumpGate.id };
      this.sound.playClick();
      return;
    }
    const idx = accepted.findIndex(
      (m) => this.currentTarget && m.target.kind === this.currentTarget.kind && m.target.refId === this.currentTarget.refId,
    );
    const next = accepted[(idx + 1) % accepted.length];
    this.currentTarget = next.target;
    this.activeMissionId = next.id;
    this.sound.playClick();
    this.showToast(`TARGET → ${next.title}`, '', 1.6);
  }

  acceptMission(id) {
    const m = this.missions.find((x) => x.id === id);
    if (!m) return;
    m.accepted = true;
    this.currentTarget = m.target;
    this.activeMissionId = m.id;
    this.sound.playToggle(true);
    this.showToast(`ACCEPTED: ${m.title}`, '', 2.2);
    this.say(m.speaker, m.line, 6.5);
    this.ui.showMapModal(this.getUIState());
  }

  selectMission(id) {
    const m = this.missions.find((x) => x.id === id);
    if (!m) return;
    if (!m.accepted) m.accepted = true;
    this.currentTarget = m.target;
    this.activeMissionId = m.id;
    this.sound.playClick();
    this.closeModal();
  }

  pickTarget(target) {
    this.currentTarget = target;
    this.sound.playClick();
    this.closeModal();
  }

  toggleMap() {
    if (this.mode === 'title' || this.mode === 'gameover') return;
    if (this.mode === 'map') {
      this.closeModal();
    } else {
      this.sound.unlock();
      this.sound.playClick();
      this.mode = 'map';
      this.clearHeldControls();
      this.ui.showMapModal(this.getUIState());
    }
  }

  togglePause() {
    if (this.mode === 'title' || this.mode === 'gameover') return;
    if (this.mode === 'map' || this.mode === 'station') {
      this.closeModal();
      return;
    }
    if (this.mode === 'paused') {
      this.closeModal();
    } else {
      this.sound.unlock();
      this.sound.playClick();
      this.mode = 'paused';
      this.clearHeldControls();
      this.ui.showPauseModal(this.getUIState());
    }
  }

  openStation() {
    if (this.mode === 'title' || this.mode === 'gameover') return;
    const loc = this.getStationContext();
    if (!loc) {
      this.showToast('LAND AT A DEPOT OR SKY-DOCK', 'warn', 2.0);
      return;
    }
    this.sound.unlock();
    this.sound.playClick();
    this.mode = 'station';
    this.clearHeldControls();
    this.ui.showStationModal(this.getUIState(), loc);
  }

  closeModal() {
    if (this.mode === 'gameover' || this.mode === 'title') return;
    this.mode = 'playing';
    this.ui.hideModal();
    this.sound.playClick();
  }

  buyFuel(amount) {
    const loc = this.getStationContext();
    if (!loc) return;
    const miss = Math.max(0, this.stats.maxFuel - this.ship.fuel);
    const actual = Math.min(miss, amount);
    const cost = Math.ceil(actual * BASE_SHIP.fuelPricePerUnit);
    if (actual < 0.5 || this.money < cost) return;
    this.money -= cost;
    this.ship.fuel = Math.min(this.stats.maxFuel, this.ship.fuel + actual);
    this.sound.playPurchase();
    this.ui.showStationModal(this.getUIState(), loc);
  }

  buyHull(amount) {
    const loc = this.getStationContext();
    if (!loc) return;
    const miss = Math.max(0, this.stats.maxHull - this.ship.hull);
    const actual = Math.min(miss, amount);
    const cost = Math.ceil(actual * BASE_SHIP.hullRepairPricePerUnit);
    if (actual < 0.5 || this.money < cost) return;
    this.money -= cost;
    this.ship.hull = Math.min(this.stats.maxHull, this.ship.hull + actual);
    this.sound.playPurchase();
    this.ui.showStationModal(this.getUIState(), loc);
  }

  buyUpgrade(id) {
    const loc = this.getStationContext();
    if (!loc || !loc.hasUpgrades) return;
    const tier = this.upgrades[id] || 0;
    const def = this.findUpgrade(id);
    if (!def || tier >= def.maxTier) return;
    const cost = def.costs[tier];
    if (this.money < cost) return;
    this.money -= cost;
    this.upgrades[id] = tier + 1;
    const prevMaxHull = this.stats.maxHull;
    const prevMaxFuel = this.stats.maxFuel;
    this.stats = computeShipStats(this.upgrades);
    if (this.stats.maxHull > prevMaxHull) this.ship.hull += (this.stats.maxHull - prevMaxHull);
    if (this.stats.maxFuel > prevMaxFuel) this.ship.fuel += (this.stats.maxFuel - prevMaxFuel) * 0.5;
    this.sound.playPurchase();
    this.showToast(`INSTALLED ${def.name.toUpperCase()}`, '', 2.2);
    this.ui.showStationModal(this.getUIState(), loc);
  }

  sellUpgrade(id) {
    const loc = this.getStationContext();
    if (!loc) return;
    const tier = this.upgrades[id] || 0;
    if (tier <= 0) return;
    const refund = getUpgradeSellValue(id, tier);
    this.upgrades[id] = tier - 1;
    this.money += refund;
    this.stats = computeShipStats(this.upgrades);
    this.ship.fuel = Math.min(this.ship.fuel, this.stats.maxFuel);
    this.ship.hull = Math.min(this.ship.hull, this.stats.maxHull);
    if (!this.stats.hasLanderOs && this.ship.assistMode === 'brake') this.ship.assistMode = null;
    if (!this.stats.hasKeplerOs && this.ship.assistMode === 'circularize') this.ship.assistMode = null;
    this.sound.playClick();
    this.showToast(`SOLD MODULE (+${formatMoney(refund)})`, 'warn', 2.0);
    this.ui.showStationModal(this.getUIState(), loc);
  }

  findUpgrade(id) {
    const map = {
      thruster: { name: 'Kestrel Bell', maxTier: 3, costs: [180, 390, 760] },
      fuelTank: { name: 'Pannier Casks', maxTier: 3, costs: [160, 340, 680] },
      hull: { name: 'Ceramic Rib', maxTier: 3, costs: [170, 360, 720] },
      shield: { name: 'Aegis Foil', maxTier: 3, costs: [220, 460, 880] },
      rcs: { name: 'Vernier Pack', maxTier: 2, costs: [140, 320] },
      scoop: { name: 'Corona Siphon', maxTier: 2, costs: [260, 560] },
      landerOs: { name: 'Lander OS', maxTier: 1, costs: [240] },
      keplerOs: { name: 'Kepler OS', maxTier: 1, costs: [310] },
    };
    return map[id] || null;
  }

  forceEndRun(reason) {
    this.ship.state = 'destroyed';
    this.ship.deathReason = reason;
    this.ship.throttle = 0;
    this.mode = 'gameover';
    this.clearHeldControls();
    this.saveBestScore(this.score);
    this.ui.showGameOverModal({
      score: this.score,
      bestScore: this.bestScore,
      sectorReached: this.sectorReached,
      missionsDone: this.missionsDone,
      deathReason: reason,
      runSeed: this.runSeed,
    });
  }

  clearHeldControls() {
    this.keys.clear();
    for (const k of Object.keys(this.touchInput)) this.touchInput[k] = false;
  }

  bindEvents() {
    window.addEventListener('resize', () => {
      this.renderer.resize();
      if (window.innerWidth <= 680) {
        this.touchDetected = true;
        this.ui.setTouchEnabled(true);
      }
    });

    window.addEventListener('keydown', (e) => {
      // Prevent browser scrolling/focusing on flight keys
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'Tab'].includes(e.code)) {
        e.preventDefault();
      }
      this.sound.unlock();

      // IMPORTANT: On gameover screen, NO key starts a new run!
      if (this.mode === 'gameover' || this.mode === 'title') return;

      if (e.code === 'Escape') {
        if (!e.repeat) this.togglePause();
        return;
      }
      if (e.code === 'KeyT' && !e.repeat) {
        if (this.mode === 'playing' || this.mode === 'map') this.toggleMap();
        return;
      }
      if (e.code === 'Enter' && !e.repeat) {
        if (this.mode === 'playing' && this.getStationContext()) {
          this.openStation();
        }
        return;
      }

      if (this.mode !== 'playing') return;

      if (!e.repeat) {
        if (e.code === 'KeyS') this.toggleStabilizer();
        else if (e.code === 'Tab') this.cycleMissionTarget();
        else if (e.code === 'KeyB') this.toggleAssist('brake');
        else if (e.code === 'KeyO') this.toggleAssist('circularize');
        else if (e.code === 'KeyA') {
          this.manualZoom = false;
          this.showToast('AUTO VIEW ON', '', 1.2);
        } else if (e.code === 'KeyM') {
          const m = this.sound.toggleMute();
          this.showToast(m ? 'SOUND OFF' : 'SOUND ON', '', 1.2);
        } else if (e.code === 'KeyE') {
          this.dialogue = null;
        }
      }

      this.keys.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.clearHeldControls();
    });

    // Mouse wheel smooth zoom
    this.canvas.addEventListener('wheel', (e) => {
      if (this.mode !== 'playing') return;
      e.preventDefault();
      this.sound.unlock();
      const factor = Math.exp(-e.deltaY * 0.0014);
      this.applyPlayerZoomFactor(factor);
    }, { passive: false });

    // Multi-touch pinch-to-zoom on canvas
    this.canvas.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.activePointers.size === 2) {
        const pts = [...this.activePointers.values()];
        this.pinchLastDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.activePointers.has(e.pointerId)) return;
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.mode === 'playing' && this.activePointers.size === 2) {
        const pts = [...this.activePointers.values()];
        const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (this.pinchLastDist && d > 10) {
          this.applyPlayerZoomFactor(d / this.pinchLastDist);
        }
        this.pinchLastDist = d;
      }
    });
    const endPtr = (e) => {
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size < 2) this.pinchLastDist = null;
    };
    this.canvas.addEventListener('pointerup', endPtr);
    this.canvas.addEventListener('pointercancel', endPtr);
    this.canvas.addEventListener('pointerleave', endPtr);
  }

  getSysFitZoom() {
    const safe = this.ui.getSafeInsets();
    const availW = Math.max(200, this.renderer.width - 60);
    const availH = Math.max(200, this.renderer.height - safe.top - safe.bottom - 50);
    return clamp(Math.min(availW, availH) / (this.system.outerRadius * 2.15), MIN_ZOOM_FLOOR, 0.45);
  }

  applyPlayerZoomFactor(factor) {
    if (!this.manualZoom) {
      this.manualZoom = true;
      this.manualZoomVal = this.cam.zoom;
    }
    const minZ = Math.min(MIN_ZOOM_FLOOR, this.getSysFitZoom() * 0.85);
    this.manualZoomVal = clamp(this.manualZoomVal * factor, Math.max(0.03, minZ), MAX_ZOOM);
  }

  readInput() {
    return {
      left: this.keys.has('ArrowLeft') || this.touchInput.left,
      right: this.keys.has('ArrowRight') || this.touchInput.right,
      prograde: this.keys.has('ArrowUp') || this.touchInput.prograde,
      retrograde: this.keys.has('ArrowDown') || this.touchInput.retrograde,
      thrust: this.keys.has('Space') || this.touchInput.thrust,
      warp: this.keys.has('KeyW') || this.touchInput.warp,
      sysView: this.keys.has('KeyV') || this.touchInput.sysView,
      zoomOut: this.keys.has('Minus') || this.keys.has('NumpadSubtract'),
      zoomIn: this.keys.has('Equal') || this.keys.has('NumpadAdd'),
    };
  }

  buildGuidance() {
    const targetFn = this.currentTarget
      ? (t) => resolveTargetState(this.system, this.currentTarget, t)
      : null;
    return computeGuidance(this.system, this.ship, this.stats, targetFn, this.simTime);
  }

  handlePhysicsEvents(events) {
    for (const ev of events) {
      if (ev.type === 'liftoff') {
        this.sound.playLiftoff();
        this.shake = Math.max(this.shake, 0.28);
        this.spawnSurfaceBurst(this.ship.x, this.ship.y, this.ship.angle, 14, '#d9cbb4');
      } else if (ev.type === 'landed') {
        this.sound.playLand(ev.grade.level);
        this.shake = Math.max(this.shake, ev.grade.level === 'safe' ? 0.22 : 0.72);
        this.spawnSurfaceBurst(this.ship.x, this.ship.y, this.ship.angle, ev.grade.level === 'safe' ? 14 : 24, ev.grade.level === 'safe' ? '#c9c2b2' : '#f0a830');
        if (ev.grade.level === 'safe') {
          this.showToast(`SAFE LANDING ON ${ev.body.name}`, '', 2.2);
        } else {
          this.showToast(`HARD LANDING -${ev.grade.damage} HULL`, 'warn', 2.8);
          this.say('mira', 'That one rattled the teacups. Check your hull if this planet has a depot.', 5);
        }
        this.checkLandingMissions(ev.body);
      } else if (ev.type === 'destroyed') {
        this.sound.playLand('fatal');
        this.shake = 1.0;
        this.spawnExplosion(this.ship.x, this.ship.y);
        setTimeout(() => {
          if (this.ship.state === 'destroyed' && this.mode === 'playing') {
            this.mode = 'gameover';
            this.saveBestScore(this.score);
            this.ui.showGameOverModal({
              score: this.score,
              bestScore: this.bestScore,
              sectorReached: this.sectorReached,
              missionsDone: this.missionsDone,
              deathReason: this.ship.deathReason,
              runSeed: this.runSeed,
            });
          }
        }, 650);
      } else if (ev.type === 'refChanged') {
        this.sound.playRefChange();
        this.refBanner = { from: ev.from, to: ev.to, timer: 1.9 };
      } else if (ev.type === 'debrisHit') {
        this.sound.playHit();
        this.shake = Math.max(this.shake, 0.55);
        this.showToast(`DEBRIS IMPACT -${ev.damage} HULL`, 'bad', 2.0);
        this.spawnBurst(this.ship.x, this.ship.y, 12, '#e85a4f', 70);
      } else if (ev.type === 'boostRing') {
        this.sound.playBoostRing();
        this.shake = Math.max(this.shake, 0.35);
        this.showToast(`BOOST RING +${ev.dv} m/s`, '', 2.0);
        this.spawnBurst(this.ship.x, this.ship.y, 18, '#63c5da', 120);
      } else if (ev.type === 'slingshot') {
        this.sound.playSlingshot();
        const bonus = Math.round(60 + ev.gain * 2.5);
        this.addMissionReward(bonus);
        this.showToast(`GRAVITY ASSIST +${Math.round(ev.gain)} m/s (+${formatMoney(bonus)})`, '', 3.0);
        this.spawnBurst(this.ship.x, this.ship.y, 16, '#e0bd6c', 95);
        this.checkSlingshotMissions(ev.body);
      } else if (ev.type === 'fuelEmpty') {
        this.showToast('MAIN FUEL DEPLETED — COAST / TOW AVAILABLE', 'bad', 3.5);
        this.say('boris', 'Tanks are dry, kid. Coast for a sling, use a solar scoop, or hit Rescue Tow.', 7);
      } else if (ev.type === 'assistDone') {
        this.sound.playToggle(false);
        this.showToast(`AUTOPILOT: ${ev.label}`, '', 2.0);
      }
    }
  }

  checkLandingMissions(body) {
    const done = [];
    for (const m of this.missions) {
      if (!m.accepted) continue;
      if ((m.type === 'LAND' || m.type === 'DELIVERY') && m.target.kind === 'body' && m.target.refId === body.id) {
        done.push(m);
      }
    }
    for (const m of done) this.completeMission(m);
  }

  checkSlingshotMissions(body) {
    const done = [];
    for (const m of this.missions) {
      if (m.accepted && m.type === 'SLINGSHOT' && m.bodyId === body.id) done.push(m);
    }
    for (const m of done) this.completeMission(m);
  }

  updateContinuousMissions(dt) {
    if (this.ship.state === 'destroyed') return;

    // Interstellar Jump Gate check (advances to next sector even if user picked it directly on map!)
    const gs = getOrbitalPointState(this.system, this.system.jumpGate, this.simTime);
    if (Math.hypot(this.ship.x - gs.x, this.ship.y - gs.y) <= this.system.jumpGate.triggerRadius * 0.85) {
      const gateM = this.missions.find((m) => m.type === 'JUMP GATE');
      if (gateM) this.addMissionReward(gateM.reward);
      else this.addMissionReward(250 + this.system.sectorIndex * 180);
      this.missionsDone++;
      this.enterSector(this.system.sectorIndex + 1, false);
      return;
    }

    const completed = [];
    for (const m of this.missions) {
      if (!m.accepted) continue;
      if (m.type === 'SURVEY' || m.type === 'SALVAGE' || m.type === 'DEEP DIVE') {
        const ts = resolveTargetState(this.system, m.target, this.simTime);
        if (!ts) continue;
        const d = Math.hypot(this.ship.x - ts.x, this.ship.y - ts.y);
        const rad = m.scanDist || ts.radius || 75;
        if (d <= rad) {
          m.progress = clamp(m.progress + dt / (m.holdTime || 1.5), 0, 1);
          if (m.progress >= 1) completed.push(m);
        } else {
          m.progress = Math.max(0, m.progress - dt * 0.25);
        }
      }
    }
    for (const m of completed) this.completeMission(m);
  }

  completeMission(mission) {
    this.missions = this.missions.filter((m) => m.id !== mission.id);
    this.addMissionReward(mission.reward);
    this.missionsDone++;
    this.sound.playMissionComplete();
    this.spawnBurst(this.ship.x, this.ship.y, 24, '#e0bd6c', 110);
    this.showToast(`COMPLETE: ${mission.title} +${formatMoney(mission.reward)}`, '', 3.5);

    if (mission.slot === 'main') {
      const nextMain = createNextMainMission(
        this.system,
        this.ship.x,
        this.ship.y,
        this.simTime,
        mission.stage || 0,
        mission.target.refId,
      );
      this.missions.unshift(nextMain);
      this.currentTarget = nextMain.target;
      this.activeMissionId = nextMain.id;
      this.say(nextMain.speaker, nextMain.line, 7.5);
    } else {
      // Point to main mission (or Jump Gate if none left)
      const main = this.missions.find((m) => m.slot === 'main');
      if (main) {
        this.currentTarget = main.target;
        this.activeMissionId = main.id;
      } else {
        this.currentTarget = { kind: 'gate', refId: this.system.jumpGate.id };
      }
    }
  }

  spawnSurfaceBurst(x, y, normalAng, count, color) {
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 2.2;
      const ang = normalAng + spread + Math.PI * 0.5 * (Math.random() < 0.5 ? 1 : -1);
      const spd = 18 + Math.random() * 52;
      this.particles.push({
        x, y,
        vx: this.ship.vx + Math.cos(ang) * spd,
        vy: this.ship.vy + Math.sin(ang) * spd,
        size: 1.8 + Math.random() * 2.8,
        color,
        life: 0.45 + Math.random() * 0.45,
        maxLife: 0.9,
      });
    }
  }

  spawnBurst(x, y, count, color, speedMax) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 15 + Math.random() * speedMax;
      this.particles.push({
        x, y,
        vx: this.ship.vx + Math.cos(ang) * spd,
        vy: this.ship.vy + Math.sin(ang) * spd,
        size: 2 + Math.random() * 2.6,
        color,
        life: 0.4 + Math.random() * 0.5,
        maxLife: 0.9,
      });
    }
  }

  spawnExplosion(x, y) {
    this.spawnBurst(x, y, 28, '#f0a830', 140);
    this.spawnBurst(x, y, 18, '#e85a4f', 95);
    this.spawnBurst(x, y, 14, '#e8e2d0', 180);
  }

  updateParticles(dt, nearestInfo) {
    // Live exhaust particles kicking off nearby surface or drifting behind ship
    if (this.ship.state === 'flying' && this.ship.throttle > 0.08) {
      const backAng = this.ship.angle + Math.PI;
      const nx = this.ship.x + Math.cos(backAng) * 14;
      const ny = this.ship.y + Math.sin(backAng) * 14;
      const nearGround = nearestInfo && nearestInfo.altitude < 60;
      if (Math.random() < (nearGround ? 0.9 : 0.45)) {
        const sp = 55 + this.ship.throttle * 95;
        const spread = (Math.random() - 0.5) * 0.45;
        this.particles.push({
          x: nx, y: ny,
          vx: this.ship.vx + Math.cos(backAng + spread) * sp,
          vy: this.ship.vy + Math.sin(backAng + spread) * sp,
          size: nearGround ? 3.2 : 1.9,
          color: nearGround ? '#cfc3af' : (Math.random() < 0.5 ? '#f5b858' : '#7dd2ec'),
          life: 0.25 + Math.random() * 0.25,
          maxLife: 0.5,
          alpha: 0.65,
        });
      }
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
  }

  updateCamera(dt, input, nearestInfo) {
    const w = this.renderer.width;
    const h = this.renderer.height;
    const safe = this.ui.getSafeInsets();
    const availW = Math.max(180, w - 70);
    const availH = Math.max(180, h - safe.top - safe.bottom - 70);
    const sysZoom = this.getSysFitZoom();

    // Handle keyboard smooth zoom hold (- / =)
    if (input.zoomOut) this.applyPlayerZoomFactor(Math.exp(-1.55 * dt));
    if (input.zoomIn) this.applyPlayerZoomFactor(Math.exp(1.55 * dt));

    let goalX = this.ship.x;
    let goalY = this.ship.y;
    let goalZoom = this.cam.zoom;

    // 1. Holding V: Star System View (overrides zoom temporarily, restores smoothly on release!)
    if (input.sysView) {
      goalX = 0;
      goalY = 0;
      // Ensure ship always stays inside view even if ship flew past outerRadius
      const shipReach = Math.hypot(this.ship.x, this.ship.y) * 1.12;
      const span = Math.max(this.system.outerRadius, shipReach) * 2.1;
      goalZoom = clamp(Math.min(availW, availH) / span, 0.025, sysZoom * 1.1);
    } else if (this.manualZoom) {
      goalZoom = this.manualZoomVal;
      goalX = this.ship.x;
      goalY = this.ship.y;
    } else {
      // 2. Automatic View: Close-up when landed or approaching/imminent impact; otherwise frame Ship + Target!
      const closeLand = this.ship.state === 'landed';
      const imp = this.guidance && this.guidance.impact;
      const imminentApproach = imp && (imp.eta < 16 || (nearestInfo && nearestInfo.altitude < nearestInfo.body.radius * 0.95));
      const closeToSurface = nearestInfo && !nearestInfo.body.lethal && nearestInfo.altitude < Math.max(110, nearestInfo.body.radius * 0.85);

      if (closeLand) {
        const b = nearestInfo ? nearestInfo.body : this.ship.dominantBody;
        const bs = getBodyState(this.system, b, this.simTime);
        goalX = this.ship.x * 0.72 + bs.x * 0.28;
        goalY = this.ship.y * 0.72 + bs.y * 0.28;
        goalZoom = clamp(Math.min(availW, availH) / (b.radius * 3.1 + 120), 0.45, 1.35);
      } else if (imminentApproach || closeToSurface) {
        const b = imp ? imp.body : nearestInfo.body;
        const bs = getBodyState(this.system, b, this.simTime);
        const span = Math.max(240, Math.hypot(this.ship.x - bs.x, this.ship.y - bs.y) * 2.15 + b.radius * 0.9);
        goalX = this.ship.x * 0.6 + bs.x * 0.4;
        goalY = this.ship.y * 0.6 + bs.y * 0.4;
        goalZoom = clamp(Math.min(availW, availH) / span, 0.28, 1.25);
      } else if (this.guidance && this.guidance.targetNow) {
        const tn = this.guidance.targetNow;
        const dx = Math.abs(tn.x - this.ship.x);
        const dy = Math.abs(tn.y - this.ship.y);
        const pad = Math.max(200, (tn.radius || 40) * 3.0);
        const zX = availW / (dx * 1.28 + pad);
        const zY = availH / (dy * 1.28 + pad);
        goalZoom = clamp(Math.min(zX, zY), sysZoom * 0.9, 1.15);
        goalX = (this.ship.x + tn.x) * 0.5;
        goalY = (this.ship.y + tn.y) * 0.5;
        // Keep ship safely inside viewport even if target is huge distance away
        const maxOffX = (availW * 0.42) / goalZoom;
        const maxOffY = (availH * 0.42) / goalZoom;
        goalX = clamp(goalX, this.ship.x - maxOffX, this.ship.x + maxOffX);
        goalY = clamp(goalY, this.ship.y - maxOffY, this.ship.y + maxOffY);
      } else {
        goalZoom = clamp(0.45, sysZoom, 1.1);
      }
    }

    // Offset slightly for HUD top/bottom vertical center balance
    const vertShiftPx = (safe.top - safe.bottom) * 0.5;
    goalY -= vertShiftPx / Math.max(0.03, goalZoom);

    // Log-space zoom smoothing feels silky across orders of magnitude!
    const rate = input.sysView ? 7.5 : 4.2;
    this.cam.zoom = Math.exp(smoothDamp(Math.log(this.cam.zoom), Math.log(goalZoom), rate, dt));
    this.cam.x = smoothDamp(this.cam.x, goalX, rate + 1.5, dt);
    this.cam.y = smoothDamp(this.cam.y, goalY, rate + 1.5, dt);

    // Hard guarantee ship stays in view when not in destroyed state
    if (!input.sysView && this.ship.state !== 'destroyed') {
      const limX = (w * 0.44) / this.cam.zoom;
      const limY = (h * 0.42) / this.cam.zoom;
      this.cam.x = clamp(this.cam.x, this.ship.x - limX, this.ship.x + limX);
      this.cam.y = clamp(this.cam.y, this.ship.y - limY, this.ship.y + limY);
    }
  }

  getUIState() {
    const nearestInfo = findNearestBody(this.system, this.ship.x, this.ship.y, this.simTime);
    return {
      mode: this.mode,
      system: this.system,
      ship: this.ship,
      stats: this.stats,
      upgrades: this.upgrades,
      missions: this.missions,
      currentTarget: this.currentTarget,
      target: this.mode === 'title' ? null : this.currentTarget,
      targetMission: this.mode === 'title' ? null : this.getActiveMission(),
      guidance: this.guidance,
      nearestInfo,
      nearestAlt: nearestInfo.altitude,
      warpFactor: this.warpFactor,
      cam: this.cam,
      time: this.simTime,
      money: this.money,
      score: this.score,
      bestScore: this.bestScore,
      runSeed: this.runSeed,
      muted: this.sound.isMuted(),
      skipStory: this.skipStory,
      touchOverride: this.touchOverride,
      manualZoom: this.manualZoom,
      canOpenStation: Boolean(this.getStationContext()) && this.mode === 'playing',
      canRescue: this.canOfferRescueTow() && this.mode === 'playing',
      toast: this.toast,
      dialogue: this.dialogue,
      safeInsets: this.ui.getSafeInsets(),
      particles: this.particles,
      shake: this.shake,
      refBanner: this.refBanner,
    };
  }

  loop(nowMs) {
    const realDt = clamp((nowMs - this.lastFrameMs) / 1000, 0, 0.05);
    this.lastFrameMs = nowMs;
    this.realTime += realDt;

    this.renderer.resize();
    const input = this.mode === 'playing' ? this.readInput() : {
      left: false, right: false, prograde: false, retrograde: false,
      thrust: false, warp: false, sysView: false, zoomOut: false, zoomIn: false,
    };

    // Animate background planets subtly even on title screen so the universe feels alive!
    if (this.mode === 'title') {
      this.simTime += realDt * 0.55;
      const b = this.system.bodyById['pl-haven'] || this.system.bodies[1] || this.system.bodies[0];
      const bs = getBodyState(this.system, b, this.simTime);
      this.ship.x = bs.x + Math.cos(this.ship.landedAngle) * (b.radius + BASE_SHIP.landingRadius);
      this.ship.y = bs.y + Math.sin(this.ship.landedAngle) * (b.radius + BASE_SHIP.landingRadius);
      this.cam.x = smoothDamp(this.cam.x, 0, 2, realDt);
      this.cam.y = smoothDamp(this.cam.y, 0, 2, realDt);
      this.cam.zoom = Math.exp(smoothDamp(Math.log(this.cam.zoom), Math.log(this.getSysFitZoom() * 1.15), 1.8, realDt));
      this.sound.updateContinuous(0, 0, 0, true);
    } else if (this.mode === 'playing') {
      // Compute time warp factor (strictly only while W / WARP held; controls NEVER scale stronger per sim second!)
      const nearestPre = findNearestBody(this.system, this.ship.x, this.ship.y, this.simTime);
      const deepSpace = nearestPre.altitude > 480 && this.ship.state === 'flying';
      const targetWarp = input.warp ? (deepSpace ? this.stats.maxDeepWarp : 4) : 1;
      // Instant snap back to 1x on release!
      this.warpFactor = input.warp ? smoothDamp(this.warpFactor, targetWarp, 12, realDt) : 1;

      this.accumulator += realDt * this.warpFactor;
      const maxStepsPerFrame = 48;
      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < maxStepsPerFrame) {
        const events = stepShipPhysics(this.system, this.ship, this.stats, input, FIXED_DT, this.simTime);
        this.simTime += FIXED_DT;
        this.accumulator -= FIXED_DT;
        steps++;
        if (events.length > 0) this.handlePhysicsEvents(events);
        this.updateContinuousMissions(FIXED_DT);
      }
      if (steps >= maxStepsPerFrame) this.accumulator = 0;

      // Decay visual timers
      this.ship.damageFlash = Math.max(0, this.ship.damageFlash - realDt * 2.2);
      this.shake = Math.max(0, this.shake - realDt * 3.0);
      if (this.toast) {
        this.toast.timer -= realDt;
        if (this.toast.timer <= 0) this.toast = null;
      }
      if (this.dialogue) {
        this.dialogue.timer -= realDt;
        if (this.dialogue.timer <= 0) this.dialogue = null;
      }
      if (this.refBanner) {
        this.refBanner.timer -= realDt;
        if (this.refBanner.timer <= 0) this.refBanner = null;
      }

      const nearestNow = findNearestBody(this.system, this.ship.x, this.ship.y, this.simTime);
      this.updateParticles(realDt, nearestNow);

      // Update guidance every ~50ms or immediately while thrusting/turning
      this.guidanceTimer -= realDt;
      if (this.guidanceTimer <= 0 || this.ship.throttle > 0.02) {
        this.guidance = this.buildGuidance();
        this.guidanceTimer = 0.04;
      }

      // Imminent impact warning sonar (ONLY when imminent!)
      if (this.guidance && this.guidance.impact && this.guidance.impact.imminent && this.ship.state === 'flying') {
        this.sound.playWarningPing(this.guidance.impact.grade.level === 'fatal');
      }

      this.updateCamera(realDt, input, nearestNow);
      this.sound.updateContinuous(
        this.ship.state === 'destroyed' ? 0 : this.ship.throttle,
        this.ship.state === 'flying' ? Math.abs(this.ship.rcsPower) : 0,
        this.stats.thrusterTier,
        false,
      );
    } else {
      // Paused / Map / Station / Gameover
      this.sound.updateContinuous(0, 0, 0, true);
      if (this.mode === 'map' && nowMs - this.lastMapRedraw > 120) {
        this.ui.drawMapPreview(this.getUIState());
        this.lastMapRedraw = nowMs;
      }
    }

    const uiState = this.getUIState();
    this.renderer.render(uiState, this.realTime);
    this.ui.updateHUD(uiState, nowMs);

    requestAnimationFrame((t) => this.loop(t));
  }

  // Expose read-only telemetry snapshot for automated verification scripts
  exposeDebugHandle() {
    window.__ESCAPE_V__ = {
      getSnapshot: () => ({
        mode: this.mode,
        simTime: this.simTime,
        runSeed: this.runSeed,
        sector: this.system.sectorIndex,
        ship: {
          state: this.ship.state,
          x: this.ship.x,
          y: this.ship.y,
          vx: this.ship.vx,
          vy: this.ship.vy,
          angle: this.ship.angle,
          omega: this.ship.omega,
          throttle: this.ship.throttle,
          rcsPower: this.ship.rcsPower,
          fuel: this.ship.fuel,
          hull: this.ship.hull,
          stabilizerOn: this.ship.stabilizerOn,
          landedBodyId: this.ship.landedBodyId,
          dominantBodyId: this.ship.dominantBody ? this.ship.dominantBody.id : null,
        },
        cam: { ...this.cam, manualZoom: this.manualZoom },
        warpFactor: this.warpFactor,
        money: this.money,
        score: this.score,
        bestScore: this.bestScore,
        target: this.currentTarget,
        guidanceSummary: this.guidance ? {
          pathLen: this.guidance.primaryPath.length,
          localLen: this.guidance.localPath.length,
          hasImpact: Boolean(this.guidance.impact),
          impactImminent: Boolean(this.guidance.impact && this.guidance.impact.imminent),
          targetDist: this.guidance.targetDist,
        } : null,
      }),
    };
  }
}

export { wrapAngle };
