/**
 * Escape-V — HUD Updater, Interactive Targets Map, Station & Shipyard UI,
 * Pause/Settings Overlay, V.E.R.A. Dialogue Banner, Run-End Screen, and Touch Controls.
 */

import { ECONOMY, UPGRADE_CATALOG, PALETTE } from './config.js';
import { formatDist } from './renderer.js';
import { MISSION_TYPES } from './missions.js';

export class UIController {
  constructor(callbacks) {
    this.cb = callbacks;
    this.el = {
      hudSector: document.getElementById('hud-sector'),
      hudRef: document.getElementById('hud-ref'),
      hudSpeed: document.getElementById('hud-speed'),
      hudAlt: document.getElementById('hud-alt'),
      hudNearest: document.getElementById('hud-nearest'),
      chipStab: document.getElementById('chip-stab'),
      chipWarp: document.getElementById('chip-warp'),
      chipZoom: document.getElementById('chip-zoom'),

      objKind: document.getElementById('obj-kind'),
      objReward: document.getElementById('obj-reward'),
      objTitle: document.getElementById('obj-title'),
      objTarget: document.getElementById('obj-target'),
      objDist: document.getElementById('obj-dist'),
      objClosing: document.getElementById('obj-closing'),
      objProgWrap: document.getElementById('obj-progress-wrap'),
      objProgBar: document.getElementById('obj-progress-bar'),
      btnNextMission: document.getElementById('btn-next-mission'),

      hudMoney: document.getElementById('hud-money'),
      hudScore: document.getElementById('hud-score'),
      btnMap: document.getElementById('btn-map'),
      btnSysview: document.getElementById('btn-sysview'),
      btnPause: document.getElementById('btn-pause'),

      contextBar: document.getElementById('context-bar'),
      btnOpenStation: document.getElementById('btn-open-station'),
      btnCallRescue: document.getElementById('btn-call-rescue'),

      messageBar: document.getElementById('message-bar'),
      messageText: document.getElementById('message-text'),
      btnSkipMsg: document.getElementById('btn-skip-msg'),

      hudFuelVal: document.getElementById('hud-fuel-val'),
      hudHullVal: document.getElementById('hud-hull-val'),
      hudPowerVal: document.getElementById('hud-power-val'),
      hudScoopTag: document.getElementById('hud-scoop-tag'),
      barFuel: document.getElementById('bar-fuel'),
      barHull: document.getElementById('bar-hull'),
      barPower: document.getElementById('bar-power'),
      auxGauges: document.getElementById('aux-gauges'),
      pillHeat: document.getElementById('pill-heat'),
      pillRad: document.getElementById('pill-rad'),
      pillAutoBrake: document.getElementById('pill-autobrake'),

      touchControls: document.getElementById('touch-controls'),
      tcStab: document.getElementById('tc-stab'),
      tcTab: document.getElementById('tc-tab'),
      tcStation: document.getElementById('tc-station'),

      modalMap: document.getElementById('modal-map'),
      mapTitle: document.getElementById('map-title'),
      mapSubtitle: document.getElementById('map-subtitle'),
      mapCanvas: document.getElementById('map-canvas'),
      mapMissionsList: document.getElementById('map-missions-list'),
      mapPlacesList: document.getElementById('map-places-list'),
      btnCloseMap: document.getElementById('btn-close-map'),

      modalStation: document.getElementById('modal-station'),
      stName: document.getElementById('st-name'),
      stDesc: document.getElementById('st-desc'),
      stCredits: document.getElementById('st-credits'),
      stJumpSection: document.getElementById('st-jump-section'),
      stJumpInfo: document.getElementById('st-jump-info'),
      btnDoJump: document.getElementById('btn-do-jump'),
      stServiceStatus: document.getElementById('st-service-status'),
      stFuelCur: document.getElementById('st-fuel-cur'),
      stHullCur: document.getElementById('st-hull-cur'),
      btnBuyFuel25: document.getElementById('btn-buy-fuel-25'),
      btnBuyFuelFull: document.getElementById('btn-buy-fuel-full'),
      btnBuyHull25: document.getElementById('btn-buy-hull-25'),
      btnBuyHullFull: document.getElementById('btn-buy-hull-full'),
      btnEmergencyRation: document.getElementById('btn-emergency-ration'),
      stShopList: document.getElementById('st-shop-list'),
      stOwnedList: document.getElementById('st-owned-list'),
      btnCloseStation: document.getElementById('btn-close-station'),

      modalPause: document.getElementById('modal-pause'),
      pauseMeta: document.getElementById('pause-meta'),
      btnResume: document.getElementById('btn-resume'),
      btnToggleSound: document.getElementById('btn-toggle-sound'),
      btnToggleDialogue: document.getElementById('btn-toggle-dialogue'),
      btnToggleTouch: document.getElementById('btn-toggle-touch'),
      btnPauseRescue: document.getElementById('btn-pause-rescue'),
      btnPauseRestart: document.getElementById('btn-pause-restart'),

      modalRunEnd: document.getElementById('modal-run-end'),
      endCause: document.getElementById('end-cause'),
      endScore: document.getElementById('end-score'),
      endBest: document.getElementById('end-best'),
      endNewBest: document.getElementById('end-new-best'),
      endSector: document.getElementById('end-sector'),
      endMissions: document.getElementById('end-missions'),
      endLandings: document.getElementById('end-landings'),
      endSlingshot: document.getElementById('end-slingshot'),
      btnNewRun: document.getElementById('btn-new-run'),
    };

    this.prevRefText = '';
    this.refFlashTimer = 0;
    this.messageTimer = 0;
    this.mapHitTargets = [];
    this._bindButtons();
  }

  _bindButtons() {
    this.el.chipStab.addEventListener('click', () => this.cb.onToggleStabilizer());
    this.el.chipZoom.addEventListener('click', () => this.cb.onResetAutoZoom());
    this.el.btnNextMission.addEventListener('click', () => this.cb.onCycleMission());
    this.el.btnMap.addEventListener('click', () => this.cb.onToggleMap());
    this.el.btnPause.addEventListener('click', () => this.cb.onTogglePause());
    this.el.btnOpenStation.addEventListener('click', () => this.cb.onOpenStation());
    this.el.btnCallRescue.addEventListener('click', () => this.cb.onCallRescueTug());
    this.el.btnSkipMsg.addEventListener('click', () => this.hideMessage());
    this.el.pillAutoBrake.addEventListener('click', () => this.cb.onToggleAutoBrake());

    // Hold button for Star System View (desktop + touch)
    const setSys = (on) => {
      this.cb.onSetHoldControl('systemView', on);
      this.el.btnSysview.classList.toggle('active', on);
    };
    this.el.btnSysview.addEventListener('pointerdown', (e) => { e.preventDefault(); setSys(true); });
    this.el.btnSysview.addEventListener('pointerup', () => setSys(false));
    this.el.btnSysview.addEventListener('pointerleave', () => setSys(false));
    this.el.btnSysview.addEventListener('pointercancel', () => setSys(false));

    // Map modal close & click-on-map selection
    this.el.btnCloseMap.addEventListener('click', () => this.cb.onCloseModals());
    this.el.mapCanvas.addEventListener('pointerdown', (e) => {
      const rect = this.el.mapCanvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      let best = null;
      let bestD = 28;
      for (const h of this.mapHitTargets) {
        const d = Math.hypot(mx - h.x, my - h.y);
        if (d < bestD) {
          bestD = d;
          best = h;
        }
      }
      if (best) {
        this.cb.onSelectTarget(best.id, best.missionId || null);
      }
    });

    // Station modal actions
    this.el.btnCloseStation.addEventListener('click', () => this.cb.onCloseModals());
    this.el.btnDoJump.addEventListener('click', () => this.cb.onEngageJump());
    this.el.btnBuyFuel25.addEventListener('click', () => this.cb.onBuyFuel(25));
    this.el.btnBuyFuelFull.addEventListener('click', () => this.cb.onBuyFuel('full'));
    this.el.btnBuyHull25.addEventListener('click', () => this.cb.onBuyHull(25));
    this.el.btnBuyHullFull.addEventListener('click', () => this.cb.onBuyHull('full'));
    this.el.btnEmergencyRation.addEventListener('click', () => this.cb.onClaimEmergencyRation());

    // Pause modal actions
    this.el.btnResume.addEventListener('click', () => this.cb.onCloseModals());
    this.el.btnToggleSound.addEventListener('click', () => this.cb.onToggleSound());
    this.el.btnToggleDialogue.addEventListener('click', () => this.cb.onToggleDialogue());
    this.el.btnToggleTouch.addEventListener('click', () => this.cb.onCycleTouchMode());
    this.el.btnPauseRescue.addEventListener('click', () => this.cb.onCallRescueTug());
    this.el.btnPauseRestart.addEventListener('click', () => this.cb.onStartNewRun());

    // Run-End New Run button (strictly click/tap ONLY — no key binding!)
    this.el.btnNewRun.addEventListener('click', () => this.cb.onStartNewRun());

    // Touch controls binding (multi-touch safe using Pointer Events!)
    const holdButtons = document.querySelectorAll('[data-ctrl]');
    for (const btn of holdButtons) {
      const ctrl = btn.dataset.ctrl;
      const activePointers = new Set();
      const setPressed = (isDown) => {
        btn.classList.toggle('pressed', isDown);
        this.cb.onSetHoldControl(ctrl, isDown);
      };
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (btn.setPointerCapture) {
          try { btn.setPointerCapture(e.pointerId); } catch {}
        }
        activePointers.add(e.pointerId);
        setPressed(true);
      });
      const release = (e) => {
        if (!activePointers.has(e.pointerId)) return;
        activePointers.delete(e.pointerId);
        if (activePointers.size === 0) setPressed(false);
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('lostpointercapture', release);
    }

    this.el.tcStab.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.cb.onToggleStabilizer();
    });
    this.el.tcTab.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.cb.onCycleMission();
    });
    this.el.tcStation.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.cb.onOpenStation();
    });
  }

  setTouchVisible(visible) {
    this.el.touchControls.classList.toggle('hidden', !visible);
  }

  showMessage(text, duration = 6.5) {
    if (!text) return;
    this.el.messageText.textContent = text;
    this.el.messageBar.classList.remove('hidden');
    this.messageTimer = duration;
  }

  hideMessage() {
    this.el.messageBar.classList.add('hidden');
    this.messageTimer = 0;
  }

  tickMessage(realDt) {
    if (this.messageTimer > 0) {
      this.messageTimer -= realDt;
      if (this.messageTimer <= 0) {
        this.hideMessage();
      }
    }
    if (this.refFlashTimer > 0) {
      this.refFlashTimer -= realDt;
      if (this.refFlashTimer <= 0) {
        this.el.hudRef.classList.remove('ref-flash');
      }
    }
  }

  /**
   * Computes exact live HUD safe insets from rendered DOM panels so the camera,
   * Attitude Scope inset, and offscreen pointers never overlap any UI element.
   */
  getSafeInsets(isMobile, touchVisible) {
    const hudTop = document.querySelector('.hud-top');
    const condPanel = document.getElementById('ship-condition');
    const topRect = hudTop ? hudTop.getBoundingClientRect() : null;
    const condRect = condPanel ? condPanel.getBoundingClientRect() : null;

    const topInset = topRect ? Math.ceil(topRect.bottom) + 6 : (isMobile ? 196 : 112);
    const bottomInset = condRect
      ? Math.ceil(window.innerHeight - condRect.top) + 18
      : (touchVisible ? 195 : 94);

    return {
      top: Math.min(window.innerHeight * 0.4, topInset),
      bottom: Math.min(window.innerHeight * 0.42, bottomInset),
      left: isMobile ? 10 : 18,
      right: isMobile ? 10 : 18,
    };
  }

  /**
   * Updates live HUD telemetry every frame (cheap DOM updates guarded by string changes).
   */
  updateHUD({ system, ship, specs, nav, camera, warpFactor, credits, score, activeMission, targetObj }) {
    this.el.hudSector.textContent = `SEC ${system.sectorDepth} · ${system.name}`;

    // Velocity & Reference Frame (with visible highlight when reference changes!)
    const refBody = nav && nav.dominantBody ? nav.dominantBody : null;
    const refLabel = refBody ? `REL ${refBody.name.toUpperCase()}` : `REL ${system.name}`;
    if (refLabel !== this.prevRefText) {
      const hadPrev = this.prevRefText !== '';
      this.prevRefText = refLabel;
      this.el.hudRef.textContent = refLabel;
      if (hadPrev) {
        this.el.hudRef.classList.add('ref-flash');
        this.refFlashTimer = 1.1;
      }
    }

    const rvx = refBody ? ship.vx - refBody.vx : ship.vx;
    const rvy = refBody ? ship.vy - refBody.vy : ship.vy;
    const spd = Math.hypot(rvx, rvy);
    this.el.hudSpeed.textContent = `${Math.round(spd)} m/s`;

    // Altitude & Nearest Body
    if (ship.landed) {
      this.el.hudAlt.textContent = 'LANDED';
    } else if (nav && nav.nearestBody) {
      this.el.hudAlt.textContent = formatDist(Math.max(0, nav.nearestAlt - 8.5));
    }
    if (nav && nav.nearestBody) {
      const nb = nav.nearestBody;
      const gTag = nb.kind === 'star' ? 'STAR' : nb.kind === 'station' ? 'DOCK' : nb.kind === 'gate' ? 'GATE' : `${nb.gravityG.toFixed(2)}G`;
      this.el.hudNearest.textContent = `${nb.name} (${gTag})`;
    }

    // Stabilizer, Warp, Zoom
    this.el.chipStab.textContent = ship.stabilizerOn ? 'STAB ON' : 'STAB OFF';
    this.el.chipStab.classList.toggle('chip-on', ship.stabilizerOn);
    this.el.tcStab.classList.toggle('tc-active', ship.stabilizerOn);

    this.el.chipWarp.textContent = `WARP ${warpFactor.toFixed(1)}×`;
    this.el.chipWarp.classList.toggle('chip-warn', warpFactor > 1.05);

    const zMode = camera.isManual() ? 'MAN' : 'AUTO';
    this.el.chipZoom.textContent = `ZOOM ${camera.zoom.toFixed(2)}× ${zMode}`;
    this.el.chipZoom.classList.toggle('chip-on', !camera.isManual());

    // Current Objective & Target Readout
    if (activeMission) {
      this.el.objKind.textContent = activeMission.isMain ? 'MAIN OBJECTIVE' : 'SIDE CONTRACT';
      const bonusStr = activeMission.bonusRemaining != null && activeMission.bonusRemaining > 0
        ? ` (+₵${activeMission.bonusReward} · ${Math.ceil(activeMission.bonusRemaining)}s)`
        : '';
      this.el.objReward.textContent = `₵ ${activeMission.reward}${bonusStr}`;
      this.el.objTitle.textContent = activeMission.title;
      if (activeMission.duration > 0) {
        this.el.objProgWrap.classList.remove('hidden');
        this.el.objProgBar.style.width = `${Math.min(100, (activeMission.progress / activeMission.duration) * 100).toFixed(1)}%`;
      } else {
        this.el.objProgWrap.classList.add('hidden');
      }
    } else if (targetObj) {
      this.el.objKind.textContent = 'MANUAL TARGET';
      this.el.objReward.textContent = targetObj.kind ? targetObj.kind.toUpperCase() : 'WAYPOINT';
      this.el.objTitle.textContent = targetObj.description || `Navigate to ${targetObj.name}`;
      this.el.objProgWrap.classList.add('hidden');
    }

    if (targetObj) {
      const dx = targetObj.x - ship.x;
      const dy = targetObj.y - ship.y;
      const d = Math.hypot(dx, dy) || 1;
      const surfD = Math.max(0, d - (targetObj.radius || 0));
      const closeSpd = ((ship.vx - (targetObj.vx || 0)) * dx + (ship.vy - (targetObj.vy || 0)) * dy) / d;
      this.el.objTarget.textContent = targetObj.name;
      this.el.objDist.textContent = formatDist(surfD);
      this.el.objClosing.textContent = `${closeSpd >= 0 ? '+' : ''}${Math.round(closeSpd)} m/s`;
      this.el.objClosing.style.color = closeSpd > 1 ? PALETTE.emerald : closeSpd < -1 ? PALETTE.amber : PALETTE.muted;
    }

    // Economy & Score
    this.el.hudMoney.textContent = `₵ ${credits}`;
    this.el.hudScore.textContent = `${score.toLocaleString()}`;

    // Ship Condition (Fuel, Hull, Engine Power, Heat/Rad, Landing Aid)
    const fuelPct = Math.max(0, Math.min(100, (ship.fuel / specs.maxFuel) * 100));
    const hullPct = Math.max(0, Math.min(100, (ship.hull / specs.maxHull) * 100));
    const powPct = Math.round(ship.throttle * 100);

    this.el.hudFuelVal.textContent = `${Math.ceil(ship.fuel)} / ${specs.maxFuel}`;
    this.el.barFuel.style.width = `${fuelPct.toFixed(1)}%`;
    this.el.barFuel.classList.toggle('bar-danger', fuelPct < 18);
    this.el.hudScoopTag.classList.toggle('hidden', ship.scoopRate <= 0.12);

    this.el.hudHullVal.textContent = `${Math.ceil(ship.hull)} / ${specs.maxHull}`;
    this.el.barHull.style.width = `${hullPct.toFixed(1)}%`;
    this.el.barHull.classList.toggle('bar-danger', hullPct < 30);

    this.el.hudPowerVal.textContent = `${powPct}%`;
    this.el.barPower.style.width = `${powPct}%`;

    const showHeat = ship.heat > 5;
    const showRad = ship.radiation > 5;
    const showAid = specs.landingAssist;
    this.el.auxGauges.classList.toggle('hidden', !showHeat && !showRad && !showAid);
    this.el.pillHeat.classList.toggle('hidden', !showHeat);
    if (showHeat) this.el.pillHeat.textContent = `HEAT ${Math.round(ship.heat)}%`;
    this.el.pillRad.classList.toggle('hidden', !showRad);
    if (showRad) this.el.pillRad.textContent = `RAD ${Math.round(ship.radiation)}%`;
    this.el.pillAutoBrake.classList.toggle('hidden', !showAid);
    if (showAid) {
      this.el.pillAutoBrake.textContent = ship.autoBrakeOn
        ? (ship.autoBrakeActive ? 'LAND-AID FIRING [B]' : 'LAND-AID ON [B]')
        : 'LAND-AID OFF [B]';
      this.el.pillAutoBrake.classList.toggle('aid-on', ship.autoBrakeOn);
    }

    // Contextual Prompts: Open Station (when landed) or Call Rescue Tug (when fuel empty in space)
    const landedBody = ship.landed ? system.bodyById.get(ship.landedBodyId) : null;
    const canOpenStation = Boolean(ship.alive && landedBody);
    const strandedNoFuel = Boolean(ship.alive && !ship.landed && ship.fuel <= 0.01);
    const touchShown = !this.el.touchControls.classList.contains('hidden');

    // On touch/phone, the dedicated touch STATION button handles station opening without duplicating the banner
    this.el.btnOpenStation.classList.toggle('hidden', !canOpenStation || touchShown);
    this.el.tcStation.classList.toggle('hidden', !canOpenStation);
    if (canOpenStation) {
      const lbl = landedBody.kind === 'gate'
        ? `SLIPSTREAM GATE`
        : landedBody.services && (landedBody.services.fuel || landedBody.services.repair || landedBody.services.shipyard)
          ? `OPEN ${landedBody.name.toUpperCase()}`
          : `SURFACE STATUS`;
      this.el.btnOpenStation.innerHTML = `${lbl} <kbd>ENTER</kbd>`;
      this.el.tcStation.textContent = landedBody.kind === 'gate' ? 'JUMP GATE' : 'STATION';
    }

    this.el.btnCallRescue.classList.toggle('hidden', !strandedNoFuel);
    this.el.contextBar.classList.toggle('hidden', (!canOpenStation || touchShown) && !strandedNoFuel);
  }

  /**
   * Opens & refreshes the Targets Menu + Interactive System Map (T).
   */
  renderMapModal({ system, ship, missions, currentTargetId, prediction }) {
    this.el.modalMap.classList.remove('hidden');
    this.el.mapTitle.textContent = `${system.name} — SECTOR ${system.sectorDepth} (${system.archetypeLabel})`;
    this.el.mapSubtitle.textContent = `Reward Multiplier ${system.rewardMult.toFixed(2)}× · Click any place or mission to lock target.`;

    // 1. Missions list
    this.el.mapMissionsList.innerHTML = '';
    const active = missions.filter((m) => !m.completed);
    for (const m of active) {
      const targetObj = system.bodyById.get(m.targetId) || system.derelicts.find((p) => p.id === m.targetId);
      const dist = targetObj ? Math.max(0, Math.hypot(targetObj.x - ship.x, targetObj.y - ship.y) - (targetObj.radius || 0)) : 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `target-item ${m.targetId === currentTargetId ? 'selected' : ''}`;
      btn.innerHTML = `
        <div class="ti-top">
          <span>${m.isMain ? '★ ' : '◆ '}${m.title}</span>
          <span style="color:var(--emerald)">₵ ${m.reward}</span>
        </div>
        <div class="ti-sub">${m.description}</div>
        <div class="ti-tags">
          <span class="tag tag-amber">${m.isMain ? 'MAIN' : 'SIDE'}</span>
          <span class="tag">${formatDist(dist)}</span>
          <span class="tag">${m.type.replace('_', ' ').toUpperCase()}</span>
        </div>
      `;
      btn.addEventListener('click', () => this.cb.onSelectTarget(m.targetId, m.id));
      this.el.mapMissionsList.appendChild(btn);
    }

    // 2. All Places in System
    this.el.mapPlacesList.innerHTML = '';
    const places = system.bodies.filter((b) => b.kind !== 'star' || b.starType === 'black_hole');
    for (const b of places) {
      const dist = Math.max(0, Math.hypot(b.x - ship.x, b.y - ship.y) - b.radius);
      const offers = [];
      if (b.services && b.services.fuel) offers.push('<span class="tag tag-green">FUEL</span>');
      if (b.services && b.services.repair) offers.push('<span class="tag tag-green">REPAIR</span>');
      if (b.services && b.services.shipyard) offers.push('<span class="tag">SHIPYARD</span>');
      if (b.kind === 'gate' && b.jumpMeta) {
        offers.push(`<span class="tag tag-amber">SECTOR ${b.jumpMeta.nextSector} · ${b.jumpMeta.rewardMult}×</span>`);
        offers.push(`<span class="tag">${b.jumpMeta.targetArchetypeLabel}</span>`);
      }
      if (b.isGasGiant) offers.push('<span class="tag tag-amber">NO SURFACE · SLINGSHOT</span>');
      if (b.landable && b.services && !b.services.fuel && !b.services.repair && !b.services.shipyard && b.kind !== 'gate') {
        offers.push('<span class="tag">NO SERVICES</span>');
      }

      const gravStr = b.kind === 'gate'
        ? 'JUMP GATE'
        : b.kind === 'station'
          ? 'ORBITAL PORT'
          : b.kind === 'star'
            ? 'SINGULARITY'
            : `${b.gravityG.toFixed(2)}G`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `target-item ${b.id === currentTargetId ? 'selected' : ''}`;
      btn.innerHTML = `
        <div class="ti-top">
          <span>${b.name}</span>
          <span style="color:var(--muted)">${formatDist(dist)} · ${gravStr}</span>
        </div>
        <div class="ti-sub">${b.description || ''}</div>
        <div class="ti-tags">${offers.join('')}</div>
      `;
      btn.addEventListener('click', () => this.cb.onSelectTarget(b.id, null));
      this.el.mapPlacesList.appendChild(btn);
    }

    // 3. Render interactive radar map canvas
    this._drawSystemMapCanvas(system, ship, currentTargetId, prediction);
  }

  _drawSystemMapCanvas(system, ship, currentTargetId, prediction) {
    const canvas = this.el.mapCanvas;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, rect.width);
    const h = Math.max(200, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#050a14';
    ctx.fillRect(0, 0, w, h);

    const span = system.systemOuterRadius * 2.62;
    const scale = Math.min(w, h - 26) / span;
    const cx = w * 0.5;
    const cy = (h - 20) * 0.5;
    const toSc = (wx, wy) => ({ x: cx + wx * scale, y: cy + wy * scale });

    // Orbits
    ctx.lineWidth = 1;
    for (const b of system.bodies) {
      if (b.orbitRadius <= 0) continue;
      let ox = 0, oy = 0;
      if (b.parentId) {
        const p = system.bodyById.get(b.parentId);
        if (p) { ox = p.x; oy = p.y; }
      }
      const c = toSc(ox, oy);
      ctx.strokeStyle = b.kind === 'gate' ? 'rgba(76, 224, 210, 0.22)' : 'rgba(120, 165, 215, 0.16)';
      ctx.beginPath();
      ctx.arc(c.x, c.y, b.orbitRadius * scale, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Predicted trajectory on map
    if (prediction && prediction.primaryPoints.length > 1) {
      ctx.strokeStyle = 'rgba(76, 224, 210, 0.65)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = 0; i < prediction.primaryPoints.length; i++) {
        const p = toSc(prediction.primaryPoints[i].x, prediction.primaryPoints[i].y);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }

    // Bodies & hit targets
    this.mapHitTargets = [];
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';

    for (const b of system.bodies) {
      const p = toSc(b.x, b.y);
      const r = b.kind === 'star'
        ? Math.max(7, b.radius * scale)
        : b.kind === 'planet'
          ? Math.max(4.5, b.radius * scale)
          : Math.max(3, b.radius * scale);

      if (b.kind === 'star') {
        ctx.fillStyle = b.starType === 'black_hole' ? '#ff9c42' : b.color;
      } else if (b.kind === 'gate') {
        ctx.fillStyle = PALETTE.cyan;
      } else if (b.services && b.services.shipyard) {
        ctx.fillStyle = PALETTE.emerald;
      } else {
        ctx.fillStyle = (b.theme && b.theme.base) || '#9ab0c7';
      }

      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();

      if (b.id === currentTargetId) {
        ctx.strokeStyle = PALETTE.amber;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (b.kind !== 'moon' && b.kind !== 'station' || b.id === currentTargetId) {
        const shortLabel = b.kind === 'gate' && b.jumpMeta ? `→ ${b.jumpMeta.targetName}` : b.name;
        const tw = ctx.measureText(shortLabel).width;
        const lx = Math.max(tw * 0.5 + 6, Math.min(w - tw * 0.5 - 6, p.x));
        const ly = p.y > h - 42 ? p.y - r - 6 : p.y + r + 11;
        ctx.fillStyle = b.id === currentTargetId ? PALETTE.amber : b.kind === 'gate' ? PALETTE.cyan : 'rgba(210, 228, 248, 0.85)';
        ctx.fillText(shortLabel, lx, ly);
      }

      if (b.kind !== 'star' || b.starType === 'black_hole') {
        this.mapHitTargets.push({ id: b.id, x: p.x, y: p.y });
      }
    }

    // Salvage pods
    for (const pod of system.derelicts) {
      if (pod.salvaged) continue;
      const p = toSc(pod.x, pod.y);
      ctx.fillStyle = PALETTE.amber;
      ctx.fillRect(p.x - 2.5, p.y - 2.5, 5, 5);
      this.mapHitTargets.push({ id: pod.id, x: p.x, y: p.y });
    }

    // Ship marker
    const sp = toSc(ship.x, ship.y);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /**
   * Opens & refreshes the Station / Shipyard / Jump Gate Overlay (Enter when landed).
   */
  renderStationModal({ system, ship, specs, credits, installedUpgrades }) {
    const body = system.bodyById.get(ship.landedBodyId);
    if (!body) return;
    this.el.modalStation.classList.remove('hidden');

    const svc = body.services || {};
    this.el.stName.textContent = body.kind === 'gate' ? body.name.toUpperCase() : `${body.name.toUpperCase()} — PORT TERMINAL`;
    const tags = [];
    if (svc.fuel) tags.push('Fuel');
    if (svc.repair) tags.push('Hull Repair');
    if (svc.shipyard) tags.push('Shipyard Upgrades');
    if (svc.jumpGate) tags.push('Interstellar Slipstream');
    this.el.stDesc.textContent = tags.length > 0 ? tags.join(' · ') : 'Uninhabited Surface — No Local Services';
    this.el.stCredits.textContent = `₵ ${credits}`;

    // Jump Gate panel
    if (body.kind === 'gate' && body.jumpMeta) {
      const jm = body.jumpMeta;
      this.el.stJumpSection.classList.remove('hidden');
      this.el.stJumpInfo.textContent = `Destination: ${jm.targetName} (Sector ${jm.nextSector} · ${jm.targetArchetypeLabel}) · Reward Multiplier ${jm.rewardMult.toFixed(2)}× · ${jm.routeRisk > 0 ? 'HIGH HAZARD FRONTIER' : 'STANDARD FRONTIER'}`;
    } else {
      this.el.stJumpSection.classList.add('hidden');
    }

    // Fuel & Hull buttons
    const needFuel = Math.max(0, specs.maxFuel - ship.fuel);
    const needHull = Math.max(0, specs.maxHull - ship.hull);
    const fuel25Amt = Math.min(25, needFuel);
    const fuel25Cost = Math.ceil(fuel25Amt * ECONOMY.FUEL_PRICE_PER_UNIT);
    const fuelFullCost = Math.ceil(needFuel * ECONOMY.FUEL_PRICE_PER_UNIT);
    const hull25Amt = Math.min(25, needHull);
    const hull25Cost = Math.ceil(hull25Amt * ECONOMY.REPAIR_PRICE_PER_HP);
    const hullFullCost = Math.ceil(needHull * ECONOMY.REPAIR_PRICE_PER_HP);

    this.el.stFuelCur.textContent = `${Math.ceil(ship.fuel)} / ${specs.maxFuel}`;
    this.el.stHullCur.textContent = `${Math.ceil(ship.hull)} / ${specs.maxHull}`;

    this.el.btnBuyFuel25.textContent = needFuel < 0.5 ? 'FULL' : `+${Math.ceil(fuel25Amt)} (₵ ${fuel25Cost})`;
    this.el.btnBuyFuel25.disabled = !svc.fuel || needFuel < 0.5 || credits < fuel25Cost;
    this.el.btnBuyFuelFull.textContent = needFuel < 0.5 ? 'TANK FULL' : `FILL (₵ ${fuelFullCost})`;
    this.el.btnBuyFuelFull.disabled = !svc.fuel || needFuel < 0.5 || credits < fuelFullCost;

    this.el.btnBuyHull25.textContent = needHull < 0.5 ? 'INTACT' : `+${Math.ceil(hull25Amt)} (₵ ${hull25Cost})`;
    this.el.btnBuyHull25.disabled = !svc.repair || needHull < 0.5 || credits < hull25Cost;
    this.el.btnBuyHullFull.textContent = needHull < 0.5 ? '100% HULL' : `REPAIR ALL (₵ ${hullFullCost})`;
    this.el.btnBuyHullFull.disabled = !svc.repair || needHull < 0.5 || credits < hullFullCost;

    if (!svc.fuel && !svc.repair) {
      this.el.stServiceStatus.textContent = 'No resupply pumps or repair gantries on this body.';
    } else if (!svc.repair) {
      this.el.stServiceStatus.textContent = 'Fuel depot online. No hull repair facility here.';
    } else {
      this.el.stServiceStatus.textContent = 'Pad umbilical connected. Press ESC or lift off with SPACE when ready.';
    }

    // Emergency free fuel ration if broke on a fuel pad with no sellable upgrades (prevents softlock)
    const showRation = svc.fuel && ship.fuel < specs.maxFuel * 0.22 && credits < ECONOMY.EMERGENCY_PAD_FUEL_THRESHOLD && installedUpgrades.length === 0;
    this.el.btnEmergencyRation.classList.toggle('hidden', !showRation);

    // Shipyard Upgrades
    this.el.stShopList.innerHTML = '';
    const ownedSet = new Set(installedUpgrades);
    if (!svc.shipyard || !body.shopItems || body.shopItems.length === 0) {
      this.el.stShopList.innerHTML = `<p class="st-note">No shipyard upgrades stocked at ${body.name}. Check major spaceports or orbital docks on the [T] Map.</p>`;
    } else {
      for (const upgId of body.shopItems) {
        const u = UPGRADE_CATALOG.find((item) => item.id === upgId);
        if (!u) continue;
        const owned = ownedSet.has(u.id);
        const missingReq = u.requires && !ownedSet.has(u.requires);
        const canBuy = !owned && !missingReq && credits >= u.cost;
        const row = document.createElement('div');
        row.className = 'upgrade-row';
        row.innerHTML = `
          <div class="upg-info">
            <h4>${u.name}</h4>
            <p>${u.summary}</p>
          </div>
          <button type="button" class="svc-btn ${canBuy ? 'svc-accent' : ''}" ${canBuy ? '' : 'disabled'}>
            ${owned ? 'INSTALLED' : missingReq ? 'NEEDS MK-II' : `BUY ₵ ${u.cost}`}
          </button>
        `;
        const b = row.querySelector('button');
        if (canBuy) b.addEventListener('click', () => this.cb.onBuyUpgrade(u.id));
        this.el.stShopList.appendChild(row);
      }
    }

    // Installed Upgrades (Sellable at ANY port with fuel/repair/shipyard!)
    this.el.stOwnedList.innerHTML = '';
    const canSellHere = Boolean(svc.fuel || svc.repair || svc.shipyard);
    if (installedUpgrades.length === 0) {
      this.el.stOwnedList.innerHTML = '<p class="st-note">Stock V-09 configuration (no aftermarket modules installed).</p>';
    } else {
      for (const upgId of installedUpgrades) {
        const u = UPGRADE_CATALOG.find((item) => item.id === upgId);
        if (!u) continue;
        const refund = Math.round(u.cost * ECONOMY.SELL_REFUND_RATIO);
        // Prevent selling Mk-II while Mk-III depending on it is still installed
        const hasDependent = UPGRADE_CATALOG.some((other) => other.requires === u.id && ownedSet.has(other.id));
        const row = document.createElement('div');
        row.className = 'upgrade-row';
        row.innerHTML = `
          <div class="upg-info">
            <h4>${u.name}</h4>
            <p>${u.summary}</p>
          </div>
          <button type="button" class="svc-btn svc-warn" ${canSellHere && !hasDependent ? '' : 'disabled'}>
            ${!canSellHere ? 'NO BUYER' : hasDependent ? 'SELL MK-III FIRST' : `SELL +₵ ${refund}`}
          </button>
        `;
        const b = row.querySelector('button');
        if (canSellHere && !hasDependent) b.addEventListener('click', () => this.cb.onSellUpgrade(u.id));
        this.el.stOwnedList.appendChild(row);
      }
    }
  }

  renderPauseModal({ runSeed, bestScore, soundOn, dialogueOn, touchMode, canRescue }) {
    this.el.modalPause.classList.remove('hidden');
    this.el.pauseMeta.textContent = `Run Seed #${runSeed} · Best Score ${bestScore.toLocaleString()}`;
    this.el.btnToggleSound.textContent = soundOn ? 'ON' : 'OFF';
    this.el.btnToggleDialogue.textContent = dialogueOn ? 'ON' : 'OFF';
    this.el.btnToggleTouch.textContent = touchMode.toUpperCase();
    this.el.btnPauseRescue.classList.toggle('hidden', !canRescue);
  }

  renderRunEndModal({ cause, score, bestScore, isNewBest, sectorDepth, missionsDone, safeLandings, bestSlingshot }) {
    this.el.modalRunEnd.classList.remove('hidden');
    this.el.endCause.textContent = cause || 'Hull integrity lost';
    this.el.endScore.textContent = score.toLocaleString();
    this.el.endBest.textContent = bestScore.toLocaleString();
    this.el.endNewBest.classList.toggle('hidden', !isNewBest);
    this.el.endSector.textContent = `${sectorDepth}`;
    this.el.endMissions.textContent = `${missionsDone}`;
    this.el.endLandings.textContent = `${safeLandings}`;
    this.el.endSlingshot.textContent = `${Math.round(bestSlingshot)} m/s`;
  }

  closeAllModals() {
    this.el.modalMap.classList.add('hidden');
    this.el.modalStation.classList.add('hidden');
    this.el.modalPause.classList.add('hidden');
  }

  hideRunEnd() {
    this.el.modalRunEnd.classList.add('hidden');
  }
}
