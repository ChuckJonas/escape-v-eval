/**
 * Escape-V — HUD Controller, Interactive Targets & Starmap Modal (T),
 * Planetary Station UI (Enter), Pause/Settings/Manual (Esc), Comms & Run-End Screen
 */

import { SIM, UPGRADES } from './config.js';
import { BODY_STRIDE } from './ephemeris.js';
import { TAU, hypot2, dist2, formatDistance, formatSpeed, formatMass } from './math.js';
import { canBuyUpgrade, getSellPrice, getUpgradeById } from './upgrades.js';

export class UIManager {
  constructor(game) {
    this.game = game;
    this.activeModal = null; // 'map' | 'station' | 'pause' | 'gameover' | null
    this.mapTab = 'system'; // 'system' | 'sector'
    this.mapHitTargets = []; // Clickable markers on tactical map canvas

    this.commsTimer = 0;
    this.el = {
      speed: document.getElementById('hud-speed'),
      alt: document.getElementById('hud-alt'),
      nearest: document.getElementById('hud-nearest'),
      stab: document.getElementById('hud-stab'),
      warp: document.getElementById('hud-warp'),
      zoomBtn: document.getElementById('hud-zoom-btn'),
      money: document.getElementById('hud-money'),
      score: document.getElementById('hud-score'),
      objTag: document.getElementById('obj-tag'),
      objSystem: document.getElementById('obj-system'),
      objTitle: document.getElementById('obj-title'),
      objSub: document.getElementById('obj-sub'),
      objProgWrap: document.getElementById('obj-progress-wrap'),
      objProgBar: document.getElementById('obj-progress-bar'),
      alertBanner: document.getElementById('alert-banner'),
      commsBox: document.getElementById('comms-box'),
      commsSpeaker: document.getElementById('comms-speaker'),
      commsText: document.getElementById('comms-text'),
      btnOpenStation: document.getElementById('btn-open-station'),
      btnLandAid: document.getElementById('btn-toggle-land-aid'),
      btnOrbitAid: document.getElementById('btn-toggle-orbit-aid'),
      fuelText: document.getElementById('hud-fuel-text'),
      fuelBar: document.getElementById('hud-fuel-bar'),
      hullText: document.getElementById('hud-hull-text'),
      hullBar: document.getElementById('hud-hull-bar'),
      engText: document.getElementById('hud-eng-text'),
      engBar: document.getElementById('hud-eng-bar'),
      hazardChips: document.getElementById('hazard-chips'),
      touchStab: document.getElementById('touch-stab'),
      touchStation: document.getElementById('touch-station'),

      // Modals
      modalMap: document.getElementById('modal-map'),
      modalStation: document.getElementById('modal-station'),
      modalPause: document.getElementById('modal-pause'),
      modalGameOver: document.getElementById('modal-gameover'),

      // Map Modal elements
      tabSystem: document.getElementById('tab-map-system'),
      tabSector: document.getElementById('tab-map-sector'),
      mapCanvas: document.getElementById('tactical-map-canvas'),
      targetsList: document.getElementById('targets-list'),

      // Station Modal elements
      stationTitle: document.getElementById('station-title'),
      stationSub: document.getElementById('station-subtitle'),
      stationMoney: document.getElementById('station-money'),
      serviceCards: document.getElementById('station-service-cards'),
      auxCounter: document.getElementById('aux-slot-counter'),
      ownedList: document.getElementById('station-owned-list'),
      shopList: document.getElementById('station-shop-list'),

      // Pause Modal elements
      pauseStats: document.getElementById('pause-stats'),
      btnSound: document.getElementById('btn-toggle-sound'),
      btnStory: document.getElementById('btn-toggle-story'),
      btnTouchMode: document.getElementById('btn-toggle-touch'),

      // Game Over elements
      goReason: document.getElementById('gameover-reason'),
      goScore: document.getElementById('go-score'),
      goBest: document.getElementById('go-best'),
      goMissions: document.getElementById('go-missions'),
      goSystems: document.getElementById('go-systems'),
      btnNewRun: document.getElementById('btn-new-run'),
    };

    this._bindEvents();
    this.syncTouchVisibility();
  }

  _bindEvents() {
    // Top Quick Buttons
    document.getElementById('btn-next-target').addEventListener('click', () => {
      this.game.cycleMissionTarget();
    });
    document.getElementById('btn-open-map').addEventListener('click', () => {
      this.toggleMapModal();
    });
    document.getElementById('btn-pause').addEventListener('click', () => {
      this.togglePauseModal();
    });
    this.el.zoomBtn.addEventListener('click', () => {
      this.game.renderer.enableAutoZoom();
    });

    // Comms Skip
    document.getElementById('btn-skip-comms').addEventListener('click', () => {
      this.hideComms();
    });

    // Station & Flight Aids
    this.el.btnOpenStation.addEventListener('click', () => {
      this.openStationModal();
    });
    this.el.btnLandAid.addEventListener('click', () => {
      this.game.ship.aidLandingOn = !this.game.ship.aidLandingOn;
      if (this.game.ship.aidLandingOn) this.game.ship.aidOrbitOn = false;
    });
    this.el.btnOrbitAid.addEventListener('click', () => {
      this.game.ship.aidOrbitOn = !this.game.ship.aidOrbitOn;
      if (this.game.ship.aidOrbitOn) this.game.ship.aidLandingOn = false;
    });

    // Modal Close & Tabs
    document.getElementById('btn-close-map').addEventListener('click', () => this.closeModal());
    document.getElementById('btn-close-station').addEventListener('click', () => this.closeModal());
    document.getElementById('btn-resume').addEventListener('click', () => this.closeModal());

    this.el.tabSystem.addEventListener('click', () => {
      this.mapTab = 'system';
      this.el.tabSystem.classList.add('active');
      this.el.tabSector.classList.remove('active');
      this.renderMapModal();
    });
    this.el.tabSector.addEventListener('click', () => {
      this.mapTab = 'sector';
      this.el.tabSector.classList.add('active');
      this.el.tabSystem.classList.remove('active');
      this.renderMapModal();
    });

    // Interactive Tactical Map Canvas Click / Tap
    this.el.mapCanvas.addEventListener('pointerdown', (e) => {
      const rect = this.el.mapCanvas.getBoundingClientRect();
      const scaleX = this.el.mapCanvas.width / rect.width;
      const scaleY = this.el.mapCanvas.height / rect.height;
      const mx = (e.clientX - rect.left) * scaleX;
      const my = (e.clientY - rect.top) * scaleY;

      let best = null;
      let bestDist = 26;
      for (const item of this.mapHitTargets) {
        const d = hypot2(mx - item.x, my - item.y);
        if (d < bestDist) {
          bestDist = d;
          best = item;
        }
      }
      if (best) {
        this.game.selectTarget(best.targetSpec);
        this.closeModal();
      }
    });

    // Pause Settings Buttons
    this.el.btnSound.addEventListener('click', () => {
      this.game.toggleSound();
      this.syncSettingsLabels();
    });
    this.el.btnStory.addEventListener('click', () => {
      this.game.settings.skipStory = !this.game.settings.skipStory;
      if (this.game.settings.skipStory) this.hideComms();
      this.game.saveSettings();
      this.syncSettingsLabels();
    });
    this.el.btnTouchMode.addEventListener('click', () => {
      const modes = ['auto', 'on', 'off'];
      const next = modes[(modes.indexOf(this.game.settings.touchMode) + 1) % modes.length];
      this.game.settings.touchMode = next;
      this.game.saveSettings();
      this.syncTouchVisibility();
      this.syncSettingsLabels();
    });

    // Run-End New Run Button: ONLY activates via pointer/click/tap, NEVER keyboard key!
    this.el.btnNewRun.addEventListener('keydown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    this.el.btnNewRun.addEventListener('pointerup', (e) => {
      e.preventDefault();
      if (this.activeModal === 'gameover') {
        this.closeModal();
        this.game.startNewRun();
      }
    });
    this.el.btnNewRun.addEventListener('click', (e) => {
      // Allow mouse/touch click (detail > 0) or synthetic automation click, block keyboard click (detail === 0 from Enter/Space)
      if (e.detail === 0 && e.isTrusted) {
        e.preventDefault();
        return;
      }
      if (this.activeModal === 'gameover') {
        this.closeModal();
        this.game.startNewRun();
      }
    });

    window.addEventListener('resize', () => this.syncTouchVisibility());
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch' && this.game.settings.touchMode === 'auto') {
          document.body.classList.add('show-touch');
        }
      },
      { passive: true }
    );
  }

  syncTouchVisibility() {
    const mode = this.game.settings.touchMode;
    const isPortraitOrMobile =
      window.innerWidth <= 860 ||
      window.innerHeight > window.innerWidth ||
      window.matchMedia('(pointer: coarse)').matches;
    const show = mode === 'on' || (mode === 'auto' && isPortraitOrMobile);
    document.body.classList.toggle('show-touch', show);
  }

  syncSettingsLabels() {
    this.el.btnSound.textContent = `SOUND: ${this.game.settings.soundOn ? 'ON' : 'OFF'}`;
    this.el.btnStory.textContent = `DIALOGUE: ${this.game.settings.skipStory ? 'SKIPPED' : 'ON'}`;
    this.el.btnTouchMode.textContent = `TOUCH UI: ${this.game.settings.touchMode.toUpperCase()}`;
    this.el.pauseStats.textContent = `Best Score: ${this.game.bestScore.toLocaleString()} · Sector Depth ${this.game.system.depth}`;
  }

  showComms(speaker, text, duration = 6.5, isStory = true) {
    if (isStory && this.game.settings.skipStory) return;
    this.el.commsSpeaker.textContent = speaker;
    this.el.commsText.textContent = text;
    this.el.commsBox.classList.remove('hidden');
    this.commsTimer = duration;
  }

  hideComms() {
    this.commsTimer = 0;
    this.el.commsBox.classList.add('hidden');
  }

  isPausedByModal() {
    return this.activeModal !== null;
  }

  closeModal() {
    this.activeModal = null;
    this.el.modalMap.classList.add('hidden');
    this.el.modalStation.classList.add('hidden');
    this.el.modalPause.classList.add('hidden');
    this.el.modalGameOver.classList.add('hidden');
  }

  toggleMapModal() {
    if (this.activeModal === 'gameover') return;
    if (this.activeModal === 'map') {
      this.closeModal();
    } else {
      this.closeModal();
      this.activeModal = 'map';
      this.el.modalMap.classList.remove('hidden');
      this.renderMapModal();
      this.game.audio.playUiBlip(540);
    }
  }

  openStationModal() {
    if (this.activeModal === 'gameover') return;
    if (this.activeModal === 'station') {
      this.closeModal();
      return;
    }
    if (!this.game.ship.landed || this.game.ship.landedBodyIndex < 0) return;
    this.closeModal();
    this.activeModal = 'station';
    this.el.modalStation.classList.remove('hidden');
    this.renderStationModal();
    this.game.audio.playUiBlip(620);
  }

  togglePauseModal() {
    if (this.activeModal === 'gameover') return;
    if (this.activeModal === 'pause') {
      this.closeModal();
    } else if (this.activeModal !== null) {
      this.closeModal();
    } else {
      this.activeModal = 'pause';
      this.syncSettingsLabels();
      this.el.modalPause.classList.remove('hidden');
      this.game.audio.playUiBlip(420);
    }
  }

  showGameOverModal(reason) {
    this.closeModal();
    this.activeModal = 'gameover';
    this.el.goReason.textContent = reason;
    this.el.goScore.textContent = this.game.ship.score.toLocaleString();
    this.el.goBest.textContent = this.game.bestScore.toLocaleString();
    this.el.goMissions.textContent = String(this.game.missions.totalCompleted);
    this.el.goSystems.textContent = String(this.game.universe.visitedKeys.size);
    this.el.modalGameOver.classList.remove('hidden');
  }

  /**
   * Update live HUD metrics every animation frame without unnecessary DOM churn.
   */
  updateHUD(renderShip, interpBodies, targetInfo, trajectory, controls, realDt) {
    const { game } = this;
    const { ship, stats, system } = game;

    if (this.commsTimer > 0) {
      this.commsTimer -= realDt;
      if (this.commsTimer <= 0) this.hideComms();
    }

    // 1. Speed (relative to dominant gravity reference body) & Nearest Body Altitude
    let refVx = 0;
    let refVy = 0;
    if (ship.refBodyIndex >= 0) {
      refVx = interpBodies[ship.refBodyIndex * BODY_STRIDE + 2];
      refVy = interpBodies[ship.refBodyIndex * BODY_STRIDE + 3];
    }
    const relSpeed = ship.landed ? 0 : hypot2(renderShip.vx - refVx, renderShip.vy - refVy);
    this.el.speed.textContent = formatSpeed(relSpeed);

    const nearIdx = ship.nearestBodyIndex >= 0 ? ship.nearestBodyIndex : 0;
    const nearBody = system.bodies[nearIdx];
    const nbx = interpBodies[nearIdx * BODY_STRIDE];
    const nby = interpBodies[nearIdx * BODY_STRIDE + 1];
    const alt = Math.max(0, hypot2(renderShip.x - nbx, renderShip.y - nby) - nearBody.radius - SIM.SHIP_RADIUS);

    this.el.alt.textContent = ship.landed ? 'LANDED' : formatDistance(alt);
    const refBody = ship.refBodyIndex >= 0 ? system.bodies[ship.refBodyIndex] : nearBody;
    const gText = nearBody.surfGrav ? ` (${(nearBody.surfGrav / SIM.STD_GRAVITY).toFixed(1)}G)` : '';
    this.el.nearest.textContent =
      refBody && refBody.id !== nearBody.id
        ? `${nearBody.name}${gText} [REF: ${refBody.name}]`
        : `${nearBody.name}${gText}`;

    // 2. Stabilizer, Time Warp, Zoom, Money, Score
    this.el.stab.textContent = ship.stabilizerOn ? 'STAB ON' : 'STAB OFF';
    this.el.stab.className = ship.stabilizerOn ? 'chip chip-on' : 'chip chip-warn';
    this.el.touchStab.classList.toggle('t-active', ship.stabilizerOn);

    const warping = controls.timeWarp && !this.isPausedByModal() && !ship.destroyed;
    this.el.warp.textContent = warping ? `WARP ${SIM.WARP_FACTOR}×` : 'WARP 1×';
    this.el.warp.className = warping ? 'chip chip-warn' : 'chip';

    const zoomDisplay = (game.renderer.zoom / 1.0).toFixed(2);
    const zoomTag = game.renderer.autoZoomMode ? 'A' : 'M';
    this.el.zoomBtn.textContent = `ZOOM ${zoomDisplay}× ${zoomTag}`;

    this.el.money.textContent = `₡${Math.floor(ship.money).toLocaleString()}`;
    this.el.score.textContent = Math.floor(ship.score).toLocaleString();

    // 3. Current Objective Top Panel
    if (targetInfo) {
      const m = targetInfo.mission;
      this.el.objTag.textContent = m
        ? m.isMain
          ? `MAIN OBJECTIVE · ${m.riskLabel}`
          : `SIDE CONTRACT · ${m.riskLabel}`
        : 'NAV TARGET';
      this.el.objSystem.textContent = `${system.name} · SECTOR ${system.depth}`;
      this.el.objTitle.textContent = `${targetInfo.objectiveTitle} (${formatDistance(targetInfo.distance)})`;
      this.el.objSub.textContent = targetInfo.objectiveSub;

      if (m && m.requiredTime > 0) {
        this.el.objProgWrap.classList.remove('hidden');
        this.el.objProgBar.style.width = `${Math.min(100, (m.progress / m.requiredTime) * 100)}%`;
      } else {
        this.el.objProgWrap.classList.add('hidden');
      }
    }

    // 4. Ship Condition Bottom Bar (Fuel, Hull, Engine Power, Hazards)
    const fuelPct = Math.round((ship.fuel / stats.maxFuel) * 100);
    this.el.fuelText.textContent = `${Math.ceil(ship.fuel)}/${stats.maxFuel} (${fuelPct}%)`;
    this.el.fuelBar.style.width = `${Math.min(100, (ship.fuel / stats.maxFuel) * 100)}%`;
    this.el.fuelBar.style.background = fuelPct <= 15 ? 'var(--crimson)' : 'var(--cyan)';

    const hullPct = Math.round((ship.hull / stats.maxHull) * 100);
    this.el.hullText.textContent = `${Math.ceil(ship.hull)}/${stats.maxHull} (${hullPct}%)`;
    this.el.hullBar.style.width = `${Math.min(100, (ship.hull / stats.maxHull) * 100)}%`;
    this.el.hullBar.style.background =
      hullPct <= 28 ? 'var(--crimson)' : hullPct <= 55 ? 'var(--amber)' : 'var(--emerald)';

    const engPct = Math.round(ship.throttle * 100);
    this.el.engText.textContent = ship.sputtering && engPct > 0 ? 'VAPOR 17%' : `${engPct}%`;
    this.el.engBar.style.width = `${engPct}%`;

    // Hazard status chips
    let hazHtml = '';
    if (ship.heatLoad > 0.05) hazHtml += `<span class="chip chip-warn">SOLAR HEAT</span>`;
    if (ship.radLoad > 0.05) hazHtml += `<span class="chip chip-warn">RADIATION</span>`;
    if (ship.scooping) hazHtml += `<span class="chip chip-on">RAM-SCOOP</span>`;
    if (ship.activeAidLabel) hazHtml += `<span class="chip chip-on">${ship.activeAidLabel}</span>`;
    if (this.el.hazardChips.innerHTML !== hazHtml) {
      this.el.hazardChips.innerHTML = hazHtml;
    }

    // 5. Landed Station Button & Optional Purchased Flight Aid Toggles
    const canDock = ship.landed && ship.landedBodyIndex >= 0 && !ship.destroyed;
    this.el.btnOpenStation.classList.toggle('hidden', !canDock);
    this.el.touchStation.disabled = !canDock;
    this.el.touchStation.classList.toggle('dock-ready', canDock);

    this.el.btnLandAid.classList.toggle('hidden', !stats.hasLandingAid);
    if (stats.hasLandingAid) {
      this.el.btnLandAid.textContent = `AUTO-LAND: ${ship.aidLandingOn ? 'ON' : 'OFF'}`;
      this.el.btnLandAid.classList.toggle('pill-aid-on', ship.aidLandingOn);
    }

    this.el.btnOrbitAid.classList.toggle('hidden', !stats.hasOrbitAid);
    if (stats.hasOrbitAid) {
      this.el.btnOrbitAid.textContent = `AUTO-ORBIT: ${ship.aidOrbitOn ? 'ON' : 'OFF'}`;
      this.el.btnOrbitAid.classList.toggle('pill-aid-on', ship.aidOrbitOn);
    }

    // 6. Imminent Impact Warning Banner (ONLY when imminent!)
    const imp = trajectory && trajectory.impact;
    if (imp && imp.imminent && !ship.destroyed) {
      this.el.alertBanner.textContent = `⚠ IMMINENT IMPACT: ${imp.bodyName.toUpperCase()} IN ${imp.timeLeft.toFixed(1)}s (${Math.round(imp.speed)} m/s · ${imp.severity})`;
      this.el.alertBanner.classList.remove('hidden');
    } else if (ship.heatLoad > 0.45 || ship.radLoad > 0.45) {
      this.el.alertBanner.textContent =
        ship.heatLoad > ship.radLoad
          ? '⚠ CORONA THERMAL OVERLOAD — CLIMB AWAY FROM STAR'
          : '⚠ RADIATION BELT — CLEAR MAGNETOSPHERE';
      this.el.alertBanner.classList.remove('hidden');
    } else {
      this.el.alertBanner.classList.add('hidden');
    }
  }

  /**
   * Populate Targets Directory & draw Tactical System Map / Sector Starmap (`T`).
   */
  renderMapModal() {
    const { game } = this;
    const { system, ephem, tick, ship, missions, universe } = game;
    const base = ephem.getTickOffset(system, tick);
    const data = ephem.data;

    // 1. Build Directory List (Missions, Bodies/Stations, Neighboring Star Systems)
    const listEl = this.el.targetsList;
    listEl.innerHTML = '';

    const addHeader = (title) => {
      const h = document.createElement('div');
      h.className = 'dir-section-lbl';
      h.textContent = title;
      listEl.appendChild(h);
    };

    const addRow = (title, offer, distStr, isSelected, onPick) => {
      const row = document.createElement('div');
      row.className = `target-row${isSelected ? ' selected' : ''}`;
      row.innerHTML = `
        <div>
          <div class="t-row-title">${title}</div>
          <div class="t-row-offer">${offer}</div>
        </div>
        <div class="t-row-dist">${distStr}</div>
      `;
      row.addEventListener('click', () => {
        onPick();
        this.closeModal();
      });
      listEl.appendChild(row);
    };

    // Section A: Missions
    addHeader('CONTRACTS IN SYSTEM');
    for (const m of missions.missions) {
      let d = 0;
      if (m.targetBodyIndex >= 0) {
        const off = base + m.targetBodyIndex * BODY_STRIDE;
        d = Math.max(0, dist2(ship.x, ship.y, data[off], data[off + 1]) - system.bodies[m.targetBodyIndex].radius);
      } else if (m.targetJumpGateId) {
        const g = system.jumpGates.find((jg) => jg.id === m.targetJumpGateId);
        if (g) d = dist2(ship.x, ship.y, g.x, g.y);
      }
      const isSel =
        missions.activeTarget &&
        missions.activeTarget.kind === 'mission' &&
        missions.activeTarget.missionId === m.id;
      const prefix = m.isMain ? '★ [MAIN] ' : '◇ [SIDE] ';
      addRow(
        `${prefix}${m.title}`,
        `${m.subtitle} · Reward +₡${m.reward}`,
        formatDistance(d),
        isSel,
        () => game.selectTarget({ kind: 'mission', missionId: m.id })
      );
    }

    // Section B: Planets, Moons & Signals
    addHeader('WORLDS, STATIONS & SIGNALS');
    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      if (b.kind === 'star' || b.kind === 'singularity') continue;
      if ((b.kind === 'salvage' && (b.collected || (b.hiddenSignal && !b.discovered))) || (b.kind === 'pod' && b.rescued)) {
        continue;
      }
      const off = base + i * BODY_STRIDE;
      const d = Math.max(0, dist2(ship.x, ship.y, data[off], data[off + 1]) - b.radius);
      const isSel =
        missions.activeTarget &&
        missions.activeTarget.kind === 'body' &&
        missions.activeTarget.bodyIndex === i;

      let offer = '';
      if (b.landable) {
        const services = b.hasUpgrades ? 'Fuel · Repair · Upgrades ⚙' : 'Fuel · Repair';
        offer = `${b.kind === 'moon' ? 'Moon' : b.biomeLabel} · ${(b.surfGrav / SIM.STD_GRAVITY).toFixed(1)}G (${formatMass(b.mu)}) · ${services}`;
      } else if (b.kind === 'pod') {
        offer = 'Distress Beacon · Match orbit to rescue pilot';
      } else if (b.kind === 'salvage') {
        offer = `Derelict Signal · Salvage +₡${b.reward}`;
      }

      addRow(b.name, offer, formatDistance(d), isSel, () =>
        game.selectTarget({ kind: 'body', bodyIndex: i })
      );
    }

    // Section C: Neighboring Star Systems (Jump Gates)
    addHeader('NEIGHBORING STAR SYSTEMS (ESCAPE-V JUMP)');
    for (const gate of system.jumpGates) {
      const d = dist2(ship.x, ship.y, gate.x, gate.y);
      const visited = universe.visitedKeys.has(gate.targetKey) ? ' · Visited' : ' · Uncharted';
      const isSel =
        missions.activeTarget &&
        missions.activeTarget.kind === 'jump' &&
        missions.activeTarget.gateId === gate.id;

      addRow(
        `⇢ ${gate.targetName} (Sector ${gate.depth})`,
        `${gate.archetype} · ${gate.hazardSummary}${visited}`,
        `${gate.lyDist.toFixed(1)} LY (${formatDistance(d)})`,
        isSel,
        () => game.selectTarget({ kind: 'jump', gateId: gate.id })
      );
    }

    // 2. Render Interactive Map Canvas
    this._drawTacticalMapCanvas(data, base);
  }

  _drawTacticalMapCanvas(ephemData, ephemBase) {
    const canvas = this.el.mapCanvas;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    this.mapHitTargets = [];

    ctx.fillStyle = '#050912';
    ctx.fillRect(0, 0, w, h);

    const { system, ship, universe, missions } = this.game;

    if (this.mapTab === 'system') {
      const scale = (Math.min(w, h) * 0.44) / system.heliopauseRadius;

      // Heliopause boundary
      ctx.strokeStyle = 'rgba(92, 225, 230, 0.25)';
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(cx, cy, system.heliopauseRadius * scale, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);

      // Orbits & Bodies (with collision-free label placement so inner moons/pods never overlap!)
      const placedLabels = [];
      const canPlaceLabel = (lx, ly, lw) => {
        for (const box of placedLabels) {
          if (Math.abs(lx - box.x) < (lw + box.w) * 0.5 + 4 && Math.abs(ly - box.y) < 12) {
            return false;
          }
        }
        placedLabels.push({ x: lx, y: ly, w: lw });
        return true;
      };

      const shX = cx + ship.x * scale;
      const shY = cy - ship.y * scale;
      placedLabels.push({ x: shX, y: shY - 7, w: 26 });

      for (let i = 0; i < system.bodies.length; i++) {
        const b = system.bodies[i];
        if ((b.kind === 'salvage' && (b.collected || (b.hiddenSignal && !b.discovered))) || (b.kind === 'pod' && b.rescued)) {
          continue;
        }
        const off = ephemBase + i * BODY_STRIDE;
        const bx = ephemData[off];
        const by = ephemData[off + 1];
        const sx = cx + bx * scale;
        const sy = cy - by * scale;

        if (b.orbit && b.orbit.a > 0 && b.parentIndex <= 0) {
          ctx.strokeStyle = 'rgba(135, 178, 214, 0.16)';
          ctx.beginPath();
          ctx.arc(cx, cy, b.orbit.a * scale, 0, TAU);
          ctx.stroke();
        }

        const r = b.kind === 'star' ? 7 : b.kind === 'planet' ? 4.5 : 2.8;
        ctx.fillStyle = b.color || '#ffffff';
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, TAU);
        ctx.fill();

        if (b.hasUpgrades) {
          ctx.strokeStyle = '#f5b942';
          ctx.beginPath();
          ctx.arc(sx, sy, r + 3, 0, TAU);
          ctx.stroke();
        }

        // Highlight mission targets on map
        const hasMission = missions.missions.find((m) => m.targetBodyIndex === i);
        if (hasMission) {
          ctx.strokeStyle = hasMission.isMain ? '#f5b942' : '#5ce1e6';
          ctx.lineWidth = 1.4;
          ctx.strokeRect(sx - 7, sy - 7, 14, 14);
        }

        if (b.kind !== 'star' && b.kind !== 'singularity') {
          ctx.font = '10px ui-monospace, monospace';
          const lw = ctx.measureText(b.name).width;
          const ly = sy + r + 11;
          if ((b.kind === 'planet' || hasMission) && canPlaceLabel(sx, ly, lw)) {
            ctx.fillStyle = hasMission ? '#fde68a' : '#cbd5e1';
            ctx.textAlign = 'center';
            ctx.fillText(b.name, sx, ly);
          }

          this.mapHitTargets.push({
            x: sx,
            y: sy,
            targetSpec: hasMission
              ? { kind: 'mission', missionId: hasMission.id }
              : { kind: 'body', bodyIndex: i },
          });
        }
      }

      // Jump Gates around rim
      for (const gate of system.jumpGates) {
        const gx = cx + gate.x * scale;
        const gy = cy - gate.y * scale;
        ctx.strokeStyle = '#5ce1e6';
        ctx.beginPath();
        ctx.arc(gx, gy, 5, 0, TAU);
        ctx.stroke();
        ctx.font = '9px ui-monospace, monospace';
        ctx.fillStyle = '#67e8f9';
        ctx.textAlign = 'center';
        ctx.fillText(gate.targetName, gx, gy - 8);
        this.mapHitTargets.push({
          x: gx,
          y: gy,
          targetSpec: { kind: 'jump', gateId: gate.id },
        });
      }

      // Ship position dot
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(shX, shY, 3.8, 0, TAU);
      ctx.fill();
      ctx.font = '700 9px ui-monospace, monospace';
      ctx.fillText('YOU', shX, shY - 7);
    } else {
      // Sector Starmap View
      const curNode = universe.getCurrentNode();
      const neighbors = universe.getNeighbors(curNode.gx, curNode.gy);
      const lyScale = 24;

      // Hyperlane links from current star
      for (const nb of neighbors) {
        const nx = cx + (nb.node.mapX - curNode.mapX) * lyScale;
        const ny = cy - (nb.node.mapY - curNode.mapY) * lyScale;
        ctx.strokeStyle = 'rgba(92, 225, 230, 0.25)';
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(nx, ny);
        ctx.stroke();
      }

      // Draw all discovered neighborhood nodes
      for (const node of universe.nodes.values()) {
        const sx = cx + (node.mapX - curNode.mapX) * lyScale;
        const sy = cy - (node.mapY - curNode.mapY) * lyScale;
        if (sx < 18 || sx > w - 18 || sy < 18 || sy > h - 18) continue;

        const isCur = node.key === curNode.key;
        const isNeighbor = neighbors.some((n) => n.node.key === node.key);

        ctx.fillStyle = node.starColor;
        ctx.globalAlpha = isCur || isNeighbor ? 1 : 0.42;
        ctx.beginPath();
        ctx.arc(sx, sy, isCur ? 7 : 5, 0, TAU);
        ctx.fill();

        if (isCur) {
          ctx.strokeStyle = '#4ade80';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(sx, sy, 11, 0, TAU);
          ctx.stroke();
        }

        ctx.font = isCur ? '700 10px ui-monospace, monospace' : '10px ui-monospace, monospace';
        ctx.fillStyle = isCur ? '#4ade80' : '#e2edf8';
        ctx.textAlign = 'center';
        ctx.fillText(`${node.name} (D${node.depth})`, sx, sy + 16);
        ctx.globalAlpha = 1;

        if (isNeighbor) {
          const gate = system.jumpGates.find((g) => g.targetKey === node.key);
          if (gate) {
            this.mapHitTargets.push({
              x: sx,
              y: sy,
              targetSpec: { kind: 'jump', gateId: gate.id },
            });
          }
        }
      }
    }
  }

  /**
   * Render Planetary Station Modal (`Enter` when landed): Refuel, Hull Repair, Buy & Sell Upgrades!
   */
  renderStationModal() {
    const { game } = this;
    const { ship, system } = game;
    const stats = game.stats;
    const body = system.bodies[ship.landedBodyIndex];
    if (!body) return;

    // Check if landed close to the planet's lighted Station Beacon Pad -> 15% Pad Discount!
    let angleDiff = Math.abs(((ship.landedAngle - (body.stationAngle || 0) + Math.PI * 3) % TAU) - Math.PI);
    const onBeaconPad = angleDiff < 0.55;
    const discount = onBeaconPad ? 0.85 : 1.0;

    this.el.stationTitle.textContent = body.stationName.toUpperCase();
    this.el.stationSub.textContent = onBeaconPad
      ? `${body.name} · Precision Pad Docked (15% Service Discount!)`
      : `${body.name} · Remote Surface Line Connected`;
    this.el.stationMoney.textContent = `₡${Math.floor(ship.money).toLocaleString()}`;
    this.el.auxCounter.textContent = `AUX ${stats.usedAuxSlots}/${stats.maxAuxSlots}`;

    // 1. Fuel & Hull Repair Cards (supports partial purchase when low on money!)
    const fuelMissing = Math.max(0, stats.maxFuel - ship.fuel);
    const unitFuelCost = body.fuelPrice * discount;
    const quarterFuel = Math.min(fuelMissing, stats.maxFuel * 0.25);
    const quarterFuelCost = Math.max(1, Math.ceil(quarterFuel * unitFuelCost));
    const affordableFuel = unitFuelCost > 0 ? Math.min(fuelMissing, ship.money / unitFuelCost) : fuelMissing;
    const fullFuelCost = Math.ceil(affordableFuel * unitFuelCost);

    const hullMissing = Math.max(0, stats.maxHull - ship.hull);
    const unitRepairCost = body.repairPrice * discount;
    const quarterHull = Math.min(hullMissing, 25);
    const quarterHullCost = Math.max(1, Math.ceil(quarterHull * unitRepairCost));
    const affordableHull = unitRepairCost > 0 ? Math.min(hullMissing, ship.money / unitRepairCost) : hullMissing;
    const fullHullCost = Math.ceil(affordableHull * unitRepairCost);

    this.el.serviceCards.innerHTML = '';

    // Fuel card
    const fuelCard = document.createElement('div');
    fuelCard.className = 'service-card';
    fuelCard.innerHTML = `
      <div>
        <div class="u-title">Propellant Tank (${Math.ceil(ship.fuel)} / ${stats.maxFuel})</div>
        <div class="u-desc">Rate: ₡${unitFuelCost.toFixed(1)} per unit</div>
      </div>
      <div class="btn-group">
        <button type="button" class="act-btn buy" id="st-fuel-25" ${fuelMissing < 0.5 || ship.money < quarterFuelCost ? 'disabled' : ''}>
          +${Math.round(quarterFuel)} (₡${fuelMissing < 0.5 ? 0 : quarterFuelCost})
        </button>
        <button type="button" class="act-btn buy" id="st-fuel-max" ${fuelMissing < 0.5 || affordableFuel < 0.5 ? 'disabled' : ''}>
          ${affordableFuel >= fuelMissing - 0.5 ? 'FILL' : `+${Math.floor(affordableFuel)}`} (₡${fuelMissing < 0.5 ? 0 : fullFuelCost})
        </button>
      </div>
    `;
    this.el.serviceCards.appendChild(fuelCard);

    // Hull card
    const hullCard = document.createElement('div');
    hullCard.className = 'service-card';
    hullCard.innerHTML = `
      <div>
        <div class="u-title">Hull Integrity (${Math.ceil(ship.hull)} / ${stats.maxHull})</div>
        <div class="u-desc">Rate: ₡${unitRepairCost.toFixed(1)} per point</div>
      </div>
      <div class="btn-group">
        <button type="button" class="act-btn buy" id="st-hull-25" ${hullMissing < 0.5 || ship.money < quarterHullCost ? 'disabled' : ''}>
          +${Math.round(quarterHull)} (₡${hullMissing < 0.5 ? 0 : quarterHullCost})
        </button>
        <button type="button" class="act-btn buy" id="st-hull-max" ${hullMissing < 0.5 || affordableHull < 0.5 ? 'disabled' : ''}>
          ${affordableHull >= hullMissing - 0.5 ? 'REPAIR ALL' : `+${Math.floor(affordableHull)}`} (₡${hullMissing < 0.5 ? 0 : fullHullCost})
        </button>
      </div>
    `;
    this.el.serviceCards.appendChild(hullCard);

    document.getElementById('st-fuel-25').addEventListener('click', () => {
      if (fuelMissing >= 0.5 && ship.money >= quarterFuelCost) {
        ship.money -= quarterFuelCost;
        ship.fuel = Math.min(stats.maxFuel, ship.fuel + quarterFuel);
        game.audio.playUiBlip(720);
        this.renderStationModal();
      }
    });
    document.getElementById('st-fuel-max').addEventListener('click', () => {
      if (affordableFuel >= 0.5 && ship.money >= fullFuelCost) {
        ship.money -= fullFuelCost;
        ship.fuel = Math.min(stats.maxFuel, ship.fuel + affordableFuel);
        game.audio.playUiBlip(780);
        this.renderStationModal();
      }
    });
    document.getElementById('st-hull-25').addEventListener('click', () => {
      if (hullMissing >= 0.5 && ship.money >= quarterHullCost) {
        ship.money -= quarterHullCost;
        ship.hull = Math.min(stats.maxHull, ship.hull + quarterHull);
        game.audio.playUiBlip(720);
        this.renderStationModal();
      }
    });
    document.getElementById('st-hull-max').addEventListener('click', () => {
      if (affordableHull >= 0.5 && ship.money >= fullHullCost) {
        ship.money -= fullHullCost;
        ship.hull = Math.min(stats.maxHull, ship.hull + affordableHull);
        game.audio.playUiBlip(820);
        this.renderStationModal();
      }
    });

    // 2. Installed Upgrades (Sellable at ANY station for 75% refund!)
    this.el.ownedList.innerHTML = '';
    if (ship.upgrades.length === 0) {
      this.el.ownedList.innerHTML = `<div class="u-desc">No aftermarket modules installed yet.</div>`;
    } else {
      for (const uid of ship.upgrades) {
        const up = getUpgradeById(uid);
        if (!up) continue;
        // Prevent selling Expanded Module Bay if 4th aux slot is currently occupied
        const blocksAux =
          uid === 'aux_bay' && stats.usedAuxSlots > stats.maxAuxSlots - 1;
        const refund = getSellPrice(uid);
        const card = document.createElement('div');
        card.className = 'upgrade-card';
        card.innerHTML = `
          <div>
            <div class="u-title">${up.name} <span class="u-tag">${up.shortTag}</span></div>
            <div class="u-desc">${up.slotType === 'aux' ? '[AUX MODULE] ' : ''}${up.description}</div>
          </div>
          <button type="button" class="act-btn sell" ${blocksAux ? 'disabled title="Sell an Aux module first"' : ''}>
            SELL +₡${refund}
          </button>
        `;
        card.querySelector('button').addEventListener('click', () => {
          game.sellUpgrade(uid);
          this.renderStationModal();
        });
        this.el.ownedList.appendChild(card);
      }
    }

    // 3. Available Upgrades Shop (only stocked on planets with Guild Shipyards!)
    this.el.shopList.innerHTML = '';
    if (!body.hasUpgrades) {
      this.el.shopList.innerHTML = `
        <div class="upgrade-card">
          <div>
            <div class="u-title">Automated Surface Depot</div>
            <div class="u-desc">This outpost only carries propellant and hull patching. Visit a Guild Shipyard (marked ⚙ on the Map) to purchase new ship upgrades.</div>
          </div>
        </div>
      `;
    } else {
      for (const uid of body.availableUpgrades) {
        const up = getUpgradeById(uid);
        if (!up) continue;
        const check = canBuyUpgrade(ship, uid);
        const installed = ship.upgrades.includes(uid);
        const card = document.createElement('div');
        card.className = 'upgrade-card';
        card.innerHTML = `
          <div>
            <div class="u-title">${up.name} <span class="u-tag">${up.shortTag}</span></div>
            <div class="u-desc">${up.slotType === 'aux' ? '[AUX SLOT] ' : '[CORE] '}${up.description}</div>
          </div>
          <button type="button" class="act-btn buy" ${!check.ok ? 'disabled' : ''}>
            ${installed ? 'INSTALLED' : check.ok ? `BUY ₡${up.cost}` : `₡${up.cost} (${check.reason})`}
          </button>
        `;
        card.querySelector('button').addEventListener('click', () => {
          if (game.buyUpgrade(uid)) {
            this.renderStationModal();
          }
        });
        this.el.shopList.appendChild(card);
      }
    }
  }
}
