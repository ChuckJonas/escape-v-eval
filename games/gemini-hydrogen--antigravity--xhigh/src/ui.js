/**
 * DOM HUD controller, Targets & Interactive Map modal, Station console,
 * Pause/Settings/Controls modal, and Run-End screen.
 */

import { BODY_KIND } from './constants.js';
import { formatDistance, formatSpeed, hypot } from './math.js';
import { evaluateSystemBodies, getBodySurfaceG, getSectorMeta } from './universe.js';
import {
  MAX_UPGRADE_SLOTS,
  UPGRADE_CATALOG,
  getInstalledSlotCount,
  getStationUpgradeStock,
  getUpgradeDef,
  getUpgradeNextCost,
  getUpgradeSellRefund,
} from './upgrades.js';

export class UIManager {
  constructor(callbacks) {
    this.cb = callbacks;
    this.els = {
      // Telemetry top-left
      spd: document.getElementById('hud-spd'),
      alt: document.getElementById('hud-alt'),
      near: document.getElementById('hud-near'),
      ref: document.getElementById('hud-ref'),
      warp: document.getElementById('hud-warp'),
      zoomBtn: document.getElementById('hud-zoom-btn'),
      money: document.getElementById('hud-money'),
      score: document.getElementById('hud-score'),

      // Top objective
      objTitle: document.getElementById('obj-title'),
      objBrief: document.getElementById('obj-brief'),
      objMeta: document.getElementById('obj-meta'),
      objProgressWrap: document.getElementById('obj-progress-wrap'),
      objProgressFill: document.getElementById('obj-progress-fill'),

      // Top right quick buttons
      btnNextTarget: document.getElementById('btn-next-target'),
      btnOpenMap: document.getElementById('btn-open-map'),
      btnOpenPause: document.getElementById('btn-open-pause'),

      // Secondary guidance bar (orbital speed tape)
      secTape: document.getElementById('sec-orbital-tape'),
      secTapeText: document.getElementById('sec-orbital-text'),

      // Low alerts & dialogue
      alertBanner: document.getElementById('hud-alert-banner'),
      beaconBtn: document.getElementById('btn-emergency-beacon'),
      dialogueBox: document.getElementById('hud-dialogue'),
      dialogueText: document.getElementById('dialogue-text'),
      dialogueSkip: document.getElementById('btn-skip-dialogue'),

      // Bottom ship condition
      fuelFill: document.getElementById('bar-fuel-fill'),
      fuelVal: document.getElementById('val-fuel'),
      dvVal: document.getElementById('val-dv'),
      hullFill: document.getElementById('bar-hull-fill'),
      hullVal: document.getElementById('val-hull'),
      engFill: document.getElementById('bar-eng-fill'),
      engVal: document.getElementById('val-eng'),
      stabBtn: document.getElementById('btn-stab-toggle'),
      assistBtn: document.getElementById('btn-assist-toggle'),
      stationDockBtn: document.getElementById('btn-open-station'),

      // Touch controls container
      touchControls: document.getElementById('touch-controls'),
      touchPortBtn: document.getElementById('tc-station'),
      touchNextBtn: document.getElementById('tc-next'),
      touchMapBtn: document.getElementById('tc-map'),
      touchStabBtn: document.getElementById('tc-stab'),
      touchPauseBtn: document.getElementById('tc-pause'),

      // Modals
      mapModal: document.getElementById('modal-map'),
      mapTabSystem: document.getElementById('tab-map-system'),
      mapTabGalaxy: document.getElementById('tab-map-galaxy'),
      mapCanvas: document.getElementById('map-preview-canvas'),
      mapList: document.getElementById('map-places-list'),
      mapContracts: document.getElementById('map-contracts-list'),
      mapCloseBtn: document.getElementById('btn-close-map'),

      stationModal: document.getElementById('modal-station'),
      stationName: document.getElementById('station-title'),
      stationSub: document.getElementById('station-subtitle'),
      stationFuelBtn: document.getElementById('btn-buy-fuel'),
      stationFuelFullBtn: document.getElementById('btn-buy-fuel-full'),
      stationRepairBtn: document.getElementById('btn-buy-repair'),
      stationRepairFullBtn: document.getElementById('btn-buy-repair-full'),
      stationCredits: document.getElementById('station-credits'),
      stationStatus: document.getElementById('station-ship-status'),
      stationStockList: document.getElementById('station-upgrades-stock'),
      stationInstalledList: document.getElementById('station-upgrades-installed'),
      stationCloseBtn: document.getElementById('btn-close-station'),

      pauseModal: document.getElementById('modal-pause'),
      pauseResumeBtn: document.getElementById('btn-resume'),
      soundToggleBtn: document.getElementById('btn-toggle-sound'),
      storyToggleBtn: document.getElementById('btn-toggle-story'),
      touchModeBtn: document.getElementById('btn-toggle-touch'),
      pauseRestartBtn: document.getElementById('btn-pause-restart'),

      runEndModal: document.getElementById('modal-run-end'),
      endReason: document.getElementById('end-reason'),
      endScore: document.getElementById('end-score'),
      endBestScore: document.getElementById('end-best-score'),
      endNewRecord: document.getElementById('end-new-record'),
      endStats: document.getElementById('end-stats'),
      endNewRunBtn: document.getElementById('btn-new-run'),
    };

    this.mapTab = 'system';
    this.lastMapRenderAt = 0;
    this._bindButtons();
  }

  _bindButtons() {
    const blurThen = (fn) => (e) => {
      e.currentTarget?.blur?.();
      fn();
    };
    this.els.btnNextTarget.addEventListener('click', blurThen(() => this.cb.onNextTarget()));
    this.els.btnOpenMap.addEventListener('click', blurThen(() => this.cb.onToggleTargetsMenu()));
    this.els.btnOpenPause.addEventListener('click', blurThen(() => this.cb.onTogglePause()));
    this.els.zoomBtn.addEventListener('click', blurThen(() => this.cb.onResetAutoZoom()));
    this.els.stabBtn.addEventListener('click', blurThen(() => this.cb.onToggleStabilizer()));
    this.els.assistBtn.addEventListener('click', blurThen(() => this.cb.onToggleAutopilot()));
    this.els.stationDockBtn.addEventListener('click', blurThen(() => this.cb.onOpenStation()));
    this.els.beaconBtn.addEventListener('click', blurThen(() => this.cb.onTriggerBeacon()));
    this.els.dialogueSkip.addEventListener('click', blurThen(() => this.cb.onSkipDialogue()));

    // Touch auxiliary buttons
    this.els.touchPortBtn?.addEventListener('click', () => this.cb.onOpenStation());
    this.els.touchNextBtn?.addEventListener('click', () => this.cb.onNextTarget());
    this.els.touchMapBtn?.addEventListener('click', () => this.cb.onToggleTargetsMenu());
    this.els.touchStabBtn?.addEventListener('click', () => this.cb.onToggleStabilizer());
    this.els.touchPauseBtn?.addEventListener('click', () => this.cb.onTogglePause());

    // Map modal
    this.els.mapCloseBtn.addEventListener('click', () => this.cb.onCloseModals());
    this.els.mapTabSystem.addEventListener('click', () => {
      this.mapTab = 'system';
      this.els.mapTabSystem.classList.add('is-active');
      this.els.mapTabGalaxy.classList.remove('is-active');
      this.cb.onRefreshMap?.();
    });
    this.els.mapTabGalaxy.addEventListener('click', () => {
      this.mapTab = 'galaxy';
      this.els.mapTabGalaxy.classList.add('is-active');
      this.els.mapTabSystem.classList.remove('is-active');
      this.cb.onRefreshMap?.();
    });

    // Station modal
    this.els.stationCloseBtn.addEventListener('click', () => this.cb.onCloseModals());
    this.els.stationFuelBtn.addEventListener('click', () => this.cb.onBuyFuel(25));
    this.els.stationFuelFullBtn.addEventListener('click', () => this.cb.onBuyFuel(9999));
    this.els.stationRepairBtn.addEventListener('click', () => this.cb.onBuyRepair(25));
    this.els.stationRepairFullBtn.addEventListener('click', () => this.cb.onBuyRepair(9999));

    // Pause modal
    this.els.pauseResumeBtn.addEventListener('click', () => this.cb.onCloseModals());
    this.els.soundToggleBtn.addEventListener('click', () => this.cb.onToggleSound());
    this.els.storyToggleBtn.addEventListener('click', () => this.cb.onToggleAutoSkipStory());
    this.els.touchModeBtn.addEventListener('click', () => this.cb.onCycleTouchMode());
    this.els.pauseRestartBtn.addEventListener('click', () => {
      this.cb.onCloseModals();
      this.cb.onStartNewRun();
    });

    // Run-end button (NO keyboard shortcut attached; click/tap only)
    this.els.endNewRunBtn.addEventListener('click', () => this.cb.onStartNewRun());
    this.els.endNewRunBtn.addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
      }
    });
  }

  updateTouchVisibility(showTouch) {
    document.body.classList.toggle('show-touch', showTouch);
  }

  getCanvasInsets() {
    const narrow = window.innerWidth < 760;
    const objEl = document.getElementById('hud-objective');
    const topRect = objEl ? objEl.getBoundingClientRect().bottom : (narrow ? 144 : 84);

    let bottomPx = 78;
    const shipEl = document.getElementById('hud-bottom-ship');
    const lowEl = document.getElementById('hud-low-stack');
    if (lowEl && !lowEl.classList.contains('hidden')) {
      const r = lowEl.getBoundingClientRect();
      if (r.height > 4) {
        bottomPx = Math.max(bottomPx, window.innerHeight - r.top);
      }
    }
    if (shipEl) {
      const sr = shipEl.getBoundingClientRect();
      if (sr.height > 4) {
        bottomPx = Math.max(bottomPx, window.innerHeight - sr.top);
      }
    }
    return {
      top: Math.max(narrow ? 136 : 80, topRect + 8),
      bottom: bottomPx + 10,
    };
  }

  updateHud(state) {
    const {
      ship,
      specs,
      system,
      prediction,
      activeMission,
      warpFactor,
      camera,
      zoomMode,
      money,
      score,
      dialogueLine,
    } = state;

    const dom = prediction?.domNow;
    const refState = dom ? dom.domState : { vx: 0, vy: 0 };
    const relSpeed = hypot(ship.vx - refState.vx, ship.vy - refState.vy);
    const nearestAlt = dom ? Math.max(0, dom.nearestAlt - 9) : 0;

    this.els.spd.textContent = `${formatSpeed(relSpeed)} m/s`;
    this.els.alt.textContent = formatDistance(nearestAlt);
    this.els.near.textContent = dom ? dom.nearestBody.name : '---';
    this.els.ref.textContent = dom ? dom.domBody.name : system.meta.name;

    this.els.warp.textContent = warpFactor > 1.1 ? `${warpFactor.toFixed(0)}x WARP` : '1x';
    this.els.warp.classList.toggle('is-warn', warpFactor > 1.1);

    const zoomLabel = `${camera.zoom.toFixed(2)}x ${zoomMode === 'auto' ? 'AUTO' : 'MAN'}`;
    this.els.zoomBtn.textContent = zoomLabel;

    this.els.money.textContent = `¤ ${Math.floor(money)}`;
    this.els.score.textContent = `${Math.floor(score).toLocaleString()}`;

    // Objective header
    if (activeMission) {
      this.els.objTitle.textContent = activeMission.title;
      this.els.objBrief.textContent = activeMission.brief;
      this.els.objMeta.textContent = `REWARD ¤${activeMission.reward} · ${activeMission.hazardTag}`;
      if (activeMission.durationNeeded > 0) {
        this.els.objProgressWrap.classList.remove('hidden');
        const pct = Math.min(100, (activeMission.progress / activeMission.durationNeeded) * 100);
        this.els.objProgressFill.style.width = `${pct.toFixed(1)}%`;
      } else {
        this.els.objProgressWrap.classList.add('hidden');
      }
    }

    // Secondary orbital speed tape when in planetary/moon SOI
    if (prediction?.hasSecondary && prediction.secondaryStats && !ship.landedBodyId) {
      const st = prediction.secondaryStats;
      this.els.secTape.classList.remove('hidden');
      const regime = st.isEscaping ? 'ESCAPE' : st.minAlt > 2 ? 'ORBIT' : 'SUBORBITAL';
      this.els.secTapeText.textContent =
        `${dom.domBody.name} · V ${Math.round(st.vRel)} · Vc ${Math.round(st.vCirc)} · Ve ${Math.round(st.vEsc)} · ${regime}`;
    } else {
      this.els.secTape.classList.add('hidden');
    }

    // Alerts (ONLY imminent risky/fatal impact, active hazard, or fuel=0)
    const imp = prediction?.impact;
    const isImminentDanger =
      imp && imp.timeToImpact <= 8.0 && imp.classification.status !== 'SAFE';
    if (ship.activeHazard) {
      this.els.alertBanner.textContent = `HAZARD: ${ship.activeHazard} — TAKING DAMAGE`;
      this.els.alertBanner.className = 'alert-banner is-danger';
    } else if (isImminentDanger) {
      this.els.alertBanner.textContent =
        `${imp.classification.status} IMPACT ON ${imp.bodyName.toUpperCase()} IN ${imp.timeToImpact.toFixed(1)}s (${Math.round(imp.impactSpeed)} m/s)`;
      this.els.alertBanner.className =
        imp.classification.status === 'FATAL' ? 'alert-banner is-danger' : 'alert-banner is-warn';
    } else if (ship.inSlipstream) {
      this.els.alertBanner.textContent = 'SLIPSTREAM CORRIDOR — ACCELERATING';
      this.els.alertBanner.className = 'alert-banner is-mint';
    } else if (ship.fuel <= 0 && !ship.landedBodyId) {
      this.els.alertBanner.textContent = 'FUEL DEPLETED — BALLISTIC DRIFT';
      this.els.alertBanner.className = 'alert-banner is-warn';
    } else {
      this.els.alertBanner.className = 'alert-banner hidden';
    }

    // Emergency beacon button when fuel is dry
    this.els.beaconBtn.classList.toggle('hidden', ship.fuel > 0.5 || !ship.alive);

    // Dialogue strip
    if (dialogueLine) {
      this.els.dialogueBox.classList.remove('hidden');
      this.els.dialogueText.textContent = dialogueLine;
    } else {
      this.els.dialogueBox.classList.add('hidden');
    }

    // Ship Condition Bar (Fuel, Hull, Engine Power, Stabilizer, Autopilot, Dock)
    const fuelPct = (ship.fuel / Math.max(specs.maxFuel, 1)) * 100;
    const hullPct = (ship.hull / Math.max(specs.maxHull, 1)) * 100;
    const engPct = ship.enginePower * 100;
    const remDv = Math.round((ship.fuel / 4.2) * specs.thrustAccel);

    this.els.fuelFill.style.width = `${fuelPct.toFixed(1)}%`;
    this.els.fuelFill.classList.toggle('is-low', fuelPct < 22);
    this.els.fuelVal.textContent = `${Math.round(ship.fuel)}/${specs.maxFuel}`;
    this.els.dvVal.textContent = `ΔV ${remDv}`;

    this.els.hullFill.style.width = `${hullPct.toFixed(1)}%`;
    this.els.hullFill.classList.toggle('is-low', hullPct < 30);
    this.els.hullVal.textContent = `${Math.round(ship.hull)}/${specs.maxHull}`;

    this.els.engFill.style.width = `${engPct.toFixed(1)}%`;
    this.els.engVal.textContent = `${Math.round(engPct)}%`;

    this.els.stabBtn.textContent = ship.stabilizerOn ? 'STAB: ON' : 'STAB: OFF';
    this.els.stabBtn.classList.toggle('is-on', ship.stabilizerOn);
    if (this.els.touchStabBtn) {
      this.els.touchStabBtn.textContent = ship.stabilizerOn ? 'STAB ON' : 'STAB OFF';
      this.els.touchStabBtn.classList.toggle('is-on', ship.stabilizerOn);
    }

    if (specs.hasAutopilot) {
      this.els.assistBtn.classList.remove('hidden');
      this.els.assistBtn.textContent = ship.autopilotOn ? 'ASSIST: ON' : 'ASSIST: OFF';
      this.els.assistBtn.classList.toggle('is-on', ship.autopilotOn);
    } else {
      this.els.assistBtn.classList.add('hidden');
    }

    // Station dock button when landed on a body with a station
    const landedBody = ship.landedBodyId
      ? system.bodies.find((b) => b.id === ship.landedBodyId)
      : null;
    const canStation = Boolean(landedBody?.station);
    this.els.stationDockBtn.classList.toggle('hidden', !canStation);
    if (canStation) {
      this.els.stationDockBtn.textContent = `[ENTER] ${landedBody.station.name}`;
    }
    if (this.els.touchPortBtn) {
      this.els.touchPortBtn.classList.toggle('hidden', !canStation);
    }
  }

  renderMapModal(state) {
    const { system, ship, renderTime, target, sideContracts, activeMission, runSeed, visitedSectors } = state;
    const bodyStates = evaluateSystemBodies(system, renderTime);

    // Draw interactive map preview canvas
    const canvas = this.els.mapCanvas;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(260, Math.round(rect.width || 360));
    const h = Math.max(190, Math.round(rect.height || 230));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#070c14';
    ctx.fillRect(0, 0, w, h);

    if (this.mapTab === 'system') {
      const scale = Math.min(w, h) * 0.44 / Math.max(system.escapeRadius, 1);
      const cx = w * 0.5;
      const cy = h * 0.5;

      // Escape ring
      ctx.strokeStyle = 'rgba(242, 184, 75, 0.25)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, system.escapeRadius * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      for (let i = 0; i < system.bodies.length; i++) {
        const b = system.bodies[i];
        const bs = bodyStates[i];
        const parent = b.parentIndex >= 0 ? bodyStates[b.parentIndex] : { x: 0, y: 0 };
        if (b.orbitRadius > 0) {
          ctx.strokeStyle = 'rgba(140, 180, 220, 0.16)';
          ctx.beginPath();
          ctx.arc(cx + parent.x * scale, cy + parent.y * scale, b.orbitRadius * scale, 0, Math.PI * 2);
          ctx.stroke();
        }
        const px = cx + bs.x * scale;
        const py = cy + bs.y * scale;
        const pr = Math.max(2.5, b.radius * scale);
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        ctx.fill();

        if (target?.kind === 'body' && target.bodyId === b.id) {
          ctx.strokeStyle = '#f2b84b';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(px, py, pr + 5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.lineWidth = 1;
        }
      }

      // Ship blip
      ctx.fillStyle = '#42e3b4';
      ctx.beginPath();
      ctx.arc(cx + ship.x * scale, cy + ship.y * scale, 3.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Galaxy / Neighbor Star Systems view
      const curMeta = system.meta;
      const neighborMetas = system.neighbors.map((id) => getSectorMeta(id, runSeed));
      const allMetas = [curMeta, ...neighborMetas];
      let maxSpread = 260;
      for (const m of allMetas) {
        maxSpread = Math.max(maxSpread, hypot(m.gx - curMeta.gx, m.gy - curMeta.gy) + 70);
      }
      const scale = Math.min(w, h) * 0.42 / maxSpread;
      const cx = w * 0.5;
      const cy = h * 0.5;

      // Links from current system to neighbors
      ctx.strokeStyle = 'rgba(88, 204, 255, 0.28)';
      ctx.lineWidth = 1.2;
      for (const m of neighborMetas) {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + (m.gx - curMeta.gx) * scale, cy + (m.gy - curMeta.gy) * scale);
        ctx.stroke();
      }

      for (const m of allMetas) {
        const sx = cx + (m.gx - curMeta.gx) * scale;
        const sy = cy + (m.gy - curMeta.gy) * scale;
        const isCurrent = m.id === curMeta.id;
        const isTargeted = target?.kind === 'sector' && target.sectorId === m.id;
        ctx.fillStyle = isCurrent ? '#42e3b4' : m.tier > curMeta.tier ? '#f2b84b' : '#8ea5bc';
        ctx.beginPath();
        ctx.arc(sx, sy, isCurrent ? 6 : 4.5, 0, Math.PI * 2);
        ctx.fill();
        if (isTargeted) {
          ctx.strokeStyle = '#f2b84b';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(sx, sy, 9, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = '#dce7f5';
        ctx.font = '10px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(m.name, sx, sy - 9);
      }
    }

    // Build Places List
    const listEl = this.els.mapList;
    listEl.innerHTML = '';

    if (this.mapTab === 'system') {
      for (let i = 0; i < system.bodies.length; i++) {
        const b = system.bodies[i];
        const bs = bodyStates[i];
        const dist = Math.max(0, hypot(bs.x - ship.x, bs.y - ship.y) - b.radius);
        const offers = [];
        if (b.station) {
          if (b.station.hasFuel) offers.push('Fuel');
          if (b.station.hasRepair) offers.push('Repair');
          if (b.station.hasUpgrades) offers.push('Upgrades');
        } else if (b.landable) {
          offers.push('Surface');
        } else {
          offers.push(b.kind === BODY_KIND.GAS_GIANT ? 'Gravity Assist' : 'Hazard');
        }
        const gSurf = Math.round(getBodySurfaceG(b));
        const isTarget = target?.kind === 'body' && target.bodyId === b.id;

        const row = document.createElement('button');
        row.type = 'button';
        row.className = `map-row ${isTarget ? 'is-selected' : ''}`;
        row.innerHTML = `
          <div class="map-row-main">
            <strong>${b.name}</strong>
            <span class="tag">${b.kind.replace('_', ' ').toUpperCase()} · ${gSurf}G</span>
          </div>
          <div class="map-row-sub">
            <span>${formatDistance(dist)}</span>
            <span>${offers.join(' · ')}</span>
          </div>`;
        row.addEventListener('click', () => {
          this.cb.onSelectTarget({ kind: 'body', bodyId: b.id, label: b.name });
        });
        listEl.appendChild(row);
      }

      for (const sal of system.salvageNodes) {
        if (sal.collected) continue;
        const ang = sal.phase0 + sal.omega * renderTime;
        const sx = Math.cos(ang) * sal.orbitRadius;
        const sy = Math.sin(ang) * sal.orbitRadius;
        const dist = hypot(sx - ship.x, sy - ship.y);
        const isTarget = target?.kind === 'salvage' && target.salvageId === sal.id;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `map-row ${isTarget ? 'is-selected' : ''}`;
        row.innerHTML = `
          <div class="map-row-main">
            <strong>${sal.name}</strong>
            <span class="tag">SALVAGE</span>
          </div>
          <div class="map-row-sub">
            <span>${formatDistance(dist)}</span>
            <span>+${sal.fuelAmount} Fuel · ¤${sal.creditValue}</span>
          </div>`;
        row.addEventListener('click', () => {
          this.cb.onSelectTarget({ kind: 'salvage', salvageId: sal.id, label: sal.name });
        });
        listEl.appendChild(row);
      }
    } else {
      // Neighbor star systems list
      const curMeta = system.meta;
      for (const nId of system.neighbors) {
        const m = getSectorMeta(nId, runSeed);
        const dirAngle = Math.atan2(m.gy - curMeta.gy, m.gx - curMeta.gx);
        const distToHorizon = Math.max(0, system.escapeRadius - hypot(ship.x, ship.y));
        const visited = visitedSectors.has(nId);
        const isTarget = target?.kind === 'sector' && target.sectorId === nId;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `map-row ${isTarget ? 'is-selected' : ''}`;
        row.innerHTML = `
          <div class="map-row-main">
            <strong>${m.name}</strong>
            <span class="tag">TIER ${m.tier} · ${m.dangerLabel}</span>
          </div>
          <div class="map-row-sub">
            <span>Edge ${formatDistance(distToHorizon)}</span>
            <span>${visited ? 'Visited' : 'Uncharted · High Payouts'}</span>
          </div>`;
        row.addEventListener('click', () => {
          this.cb.onSelectTarget({
            kind: 'sector',
            sectorId: nId,
            directionAngle: dirAngle,
            label: `Jump: ${m.name}`,
          });
        });
        listEl.appendChild(row);
      }
    }

    // Available Missions / Side Contracts preview with distance before accepting
    const contractsEl = this.els.mapContracts;
    contractsEl.innerHTML = '';
    const allMissions = [activeMission, ...sideContracts].filter(Boolean);
    for (const m of allMissions) {
      const card = document.createElement('div');
      card.className = `contract-card ${activeMission?.id === m.id ? 'is-active' : ''}`;
      let liveDist = m.distAtOffer || 0;
      if (m.targetKind === 'body') {
        const idx = system.bodies.findIndex((b) => b.id === m.targetBodyId);
        if (idx >= 0) liveDist = hypot(bodyStates[idx].x - ship.x, bodyStates[idx].y - ship.y);
      }
      card.innerHTML = `
        <div class="contract-head">
          <strong>${m.title}</strong>
          <span class="contract-reward">¤${m.reward}</span>
        </div>
        <p>${m.brief}</p>
        <div class="contract-foot">
          <span>${formatDistance(liveDist)} · ${m.hazardTag}</span>
          <button type="button" class="btn-mini">${activeMission?.id === m.id ? 'ACTIVE' : 'ACCEPT'}</button>
        </div>`;
      const btn = card.querySelector('button');
      btn.addEventListener('click', () => {
        this.cb.onAcceptMission(m);
      });
      contractsEl.appendChild(card);
    }
  }

  renderStationModal(state) {
    const { system, ship, specs, money, installedUpgrades } = state;
    const body = system.bodies.find((b) => b.id === ship.landedBodyId);
    const st = body?.station;
    if (!body || !st) return;

    const discount = ship.landedOnPad ? 0.9 : 1.0;
    const fuelUnitCost = Math.max(0.5, st.fuelPrice * discount);
    const repairUnitCost = Math.max(0.6, st.repairPrice * discount);

    this.els.stationName.textContent = st.name;
    this.els.stationSub.textContent = ship.landedOnPad
      ? `${body.name} · PAD DOCKED (10% Guild Discount)`
      : `${body.name} · Surface Radio Link`;
    this.els.stationCredits.textContent = `¤ ${Math.floor(money)}`;
    this.els.stationStatus.textContent =
      `Fuel ${Math.round(ship.fuel)}/${specs.maxFuel} · Hull ${Math.round(ship.hull)}/${specs.maxHull} · Slots ${getInstalledSlotCount(installedUpgrades)}/${MAX_UPGRADE_SLOTS}`;

    const fuelNeeded = Math.max(0, specs.maxFuel - ship.fuel);
    const fuel25 = Math.min(25, fuelNeeded);
    this.els.stationFuelBtn.disabled = !st.hasFuel || fuelNeeded < 0.5 || money < Math.ceil(fuel25 * fuelUnitCost);
    this.els.stationFuelBtn.textContent = fuelNeeded < 0.5
      ? 'Tank Full'
      : `Refuel +${Math.round(fuel25)} (¤${Math.ceil(fuel25 * fuelUnitCost)})`;

    this.els.stationFuelFullBtn.disabled = !st.hasFuel || fuelNeeded < 0.5 || money < Math.ceil(fuelUnitCost);
    this.els.stationFuelFullBtn.textContent = fuelNeeded < 0.5
      ? 'Tank Full'
      : `Fill Tank (¤${Math.ceil(fuelNeeded * fuelUnitCost)})`;

    const hullNeeded = Math.max(0, specs.maxHull - ship.hull);
    const rep25 = Math.min(25, hullNeeded);
    this.els.stationRepairBtn.disabled = !st.hasRepair || hullNeeded < 0.5 || money < Math.ceil(rep25 * repairUnitCost);
    this.els.stationRepairBtn.textContent = !st.hasRepair
      ? 'No Repair Bay'
      : hullNeeded < 0.5
        ? 'Hull 100%'
        : `Repair +${Math.round(rep25)} (¤${Math.ceil(rep25 * repairUnitCost)})`;

    this.els.stationRepairFullBtn.disabled = !st.hasRepair || hullNeeded < 0.5 || money < Math.ceil(repairUnitCost);
    this.els.stationRepairFullBtn.textContent = !st.hasRepair
      ? 'No Repair Bay'
      : hullNeeded < 0.5
        ? 'Hull 100%'
        : `Full Repair (¤${Math.ceil(hullNeeded * repairUnitCost)})`;

    // Stock Upgrades
    this.els.stationStockList.innerHTML = '';
    if (!st.hasUpgrades) {
      this.els.stationStockList.innerHTML = '<div class="muted-note">No Shipwright bay at this outpost. You can still sell installed hardware below if needed.</div>';
    } else {
      const stockIds = getStationUpgradeStock(st, system.meta.tier);
      const slotsUsed = getInstalledSlotCount(installedUpgrades);
      for (const id of stockIds) {
        const def = getUpgradeDef(id);
        const curLvl = installedUpgrades[id] || 0;
        const cost = getUpgradeNextCost(id, installedUpgrades);
        const maxed = cost === null;
        const slotBlocked = curLvl === 0 && slotsUsed >= MAX_UPGRADE_SLOTS;

        const item = document.createElement('div');
        item.className = 'upgrade-row';
        item.innerHTML = `
          <div>
            <div class="upgrade-title">${def.name} <span class="tag">${def.tag}</span> <span class="lvl">Lv ${curLvl}/${def.maxLevel}</span></div>
            <div class="upgrade-desc">${def.summary}</div>
          </div>
          <button type="button" class="btn-action" ${maxed || slotBlocked || money < cost ? 'disabled' : ''}>
            ${maxed ? 'MAXED' : slotBlocked ? 'SLOTS FULL' : `BUY ¤${cost}`}
          </button>`;
        item.querySelector('button').addEventListener('click', () => this.cb.onBuyUpgrade(id));
        this.els.stationStockList.appendChild(item);
      }
    }

    // Installed Upgrades (always sellable at ANY station to buy fuel/repairs in a pinch!)
    this.els.stationInstalledList.innerHTML = '';
    const installedIds = UPGRADE_CATALOG.map((u) => u.id).filter((id) => (installedUpgrades[id] || 0) > 0);
    if (installedIds.length === 0) {
      this.els.stationInstalledList.innerHTML = '<div class="muted-note">No upgrades installed.</div>';
    } else {
      for (const id of installedIds) {
        const def = getUpgradeDef(id);
        const lvl = installedUpgrades[id];
        const refund = getUpgradeSellRefund(id, installedUpgrades);
        const item = document.createElement('div');
        item.className = 'upgrade-row';
        item.innerHTML = `
          <div>
            <div class="upgrade-title">${def.name} <span class="lvl">Lv ${lvl}/${def.maxLevel}</span></div>
            <div class="upgrade-desc">${def.summary}</div>
          </div>
          <button type="button" class="btn-sell">SELL +¤${refund}</button>`;
        item.querySelector('button').addEventListener('click', () => this.cb.onSellUpgrade(id));
        this.els.stationInstalledList.appendChild(item);
      }
    }
  }

  renderPauseModal(settings) {
    this.els.soundToggleBtn.textContent = `Sound: ${settings.soundEnabled ? 'ON' : 'OFF'}`;
    this.els.storyToggleBtn.textContent = `Dialogue: ${settings.autoSkipStory ? 'SKIP' : 'ON'}`;
    this.els.touchModeBtn.textContent = `Touch Controls: ${settings.touchMode.toUpperCase()}`;
  }

  showModal(name) {
    this.els.mapModal.classList.toggle('hidden', name !== 'map');
    this.els.stationModal.classList.toggle('hidden', name !== 'station');
    this.els.pauseModal.classList.toggle('hidden', name !== 'pause');
    this.els.runEndModal.classList.toggle('hidden', name !== 'runEnd');
  }

  showRunEndScreen({ reason, score, bestScore, isNewRecord, systemsVisited, missionsCompleted }) {
    this.els.endReason.textContent = reason || 'Vessel destroyed in deep space.';
    this.els.endScore.textContent = Math.floor(score).toLocaleString();
    this.els.endBestScore.textContent = Math.floor(bestScore).toLocaleString();
    this.els.endNewRecord.classList.toggle('hidden', !isNewRecord);
    this.els.endStats.textContent = `Systems Explored: ${systemsVisited} · Missions Completed: ${missionsCompleted}`;
    this.showModal('runEnd');
  }
}
