// DOM UI builder and updater for Escape-V.
// Builds the HUD, touch controls, interactive Target Map (with live orbital preview),
// Station Refuel/Repair/Upgrade Depot, Pause/Settings/Controls Help, Title & Run-End screens.

import { UPGRADE_DEFS, getUpgradeSellValue, BASE_SHIP } from './upgrades.js';
import { CHARACTERS, resolveTargetState } from './missions.js';
import { getBodyState, getOrbitalPointState } from './universe.js';
import { isStarLike } from './physics.js';
import { formatDist, formatSpeed, formatMoney, formatMass, TAU } from './math.js';

export class UIController {
  constructor(root, callbacks) {
    this.root = root;
    this.cb = callbacks;
    this.els = {};
    this.buildDOM();
    this.lastHudUpdate = 0;
    this.mapCanvas = null;
  }

  buildDOM() {
    this.root.innerHTML = `
      <div class="hud-layer" id="hud-layer">
        <!-- Top Row -->
        <div class="hud-top">
          <div class="panel flight-panel" id="flight-panel">
            <div class="kv"><span class="k">SPD</span><span class="v accent" id="h-spd">0.0 m/s</span></div>
            <div class="kv"><span class="k">ALT</span><span class="v" id="h-alt">0 m</span></div>
            <div class="kv"><span class="k">BODY</span><span class="v" id="h-body">HAVEN</span></div>
            <div class="kv"><span class="k">ORB</span><span class="v" id="h-orb">LANDED</span></div>
            <div class="kv"><span class="k">WRP</span><span class="v" id="h-warp">1x</span></div>
            <div class="kv"><span class="k">ZOOM</span><span class="v" id="h-zoom">AUTO</span></div>
            <div class="flight-span">
              <span id="h-ref" style="color:var(--cyan);font-weight:700;">REF: HAVEN</span>
              <span id="h-vel-split" style="color:var(--ink-dim);">V 0 · H 0</span>
              <button class="pill-btn active" id="btn-auto-zoom" type="button" title="Toggle Auto View [A]">AUTO</button>
            </div>
          </div>

          <div class="panel objective-panel" id="objective-panel">
            <div class="obj-head">
              <span id="h-obj-slot">MAIN OBJECTIVE</span>
              <span id="h-obj-type" class="tag amber">LAND</span>
            </div>
            <div class="obj-title" id="h-obj-title">LAND ON CINDER</div>
            <div class="obj-meta">
              <span>DIST <strong id="h-obj-dist">--</strong></span>
              <span>CLOSING <strong id="h-obj-app">--</strong></span>
              <span>PAY <strong class="gold" id="h-obj-pay">$190</strong></span>
            </div>
          </div>

          <div class="panel sys-panel">
            <div class="sys-title" id="h-sys-name">SOLIS REACH</div>
            <div class="sys-sub" id="h-sys-sub">SEC 0 · AMBER REACH</div>
            <div class="top-actions">
              <button class="icon-btn" id="btn-map-top" type="button" title="Targets & Map [T]">MAP</button>
              <button class="icon-btn" id="btn-sys-top" type="button" title="Hold for Star System [V]">SYS</button>
              <button class="icon-btn" id="btn-pause-top" type="button" title="Pause & Help [Esc]">MENU</button>
            </div>
          </div>
        </div>

        <!-- Bottom Area -->
        <div class="hud-bottom-wrap">
          <div class="prompt-strip hidden" id="prompt-strip">
            <button class="btn primary" id="btn-open-station" type="button">OPEN STATION [ENTER]</button>
            <button class="btn danger hidden" id="btn-rescue-tow" type="button">CALL RESCUE TOW</button>
          </div>

          <div class="toast-bar hidden" id="toast-bar"></div>

          <div class="dialogue-box hidden" id="dialogue-box">
            <div class="portrait-badge" id="dlg-badge">M7</div>
            <div class="dialogue-text">
              <div class="dialogue-speaker" id="dlg-speaker">MIRA-7 · DISPATCH</div>
              <div class="dialogue-line" id="dlg-line"></div>
            </div>
            <button class="icon-btn" id="btn-dlg-skip" type="button">SKIP</button>
          </div>

          <div class="panel status-bar" id="status-bar">
            <div class="meter">
              <span class="lbl">FUEL</span>
              <div class="track"><div class="fill" id="m-fuel" style="background:var(--amber);"></div></div>
              <span class="val" id="v-fuel">100</span>
            </div>
            <div class="meter">
              <span class="lbl">HULL</span>
              <div class="track"><div class="fill" id="m-hull" style="background:var(--emerald);"></div></div>
              <span class="val" id="v-hull">100</span>
            </div>
            <div class="meter">
              <span class="lbl">THR</span>
              <div class="track"><div class="fill" id="m-thr" style="background:var(--cyan);"></div></div>
              <span class="val" id="v-thr">0%</span>
            </div>
            <div class="meter hidden" id="meter-heat" style="display:none;">
              <span class="lbl" style="color:var(--coral);">HEAT</span>
              <div class="track"><div class="fill" id="m-heat" style="background:var(--coral);"></div></div>
              <span class="val" id="v-heat">0%</span>
            </div>
            <div class="status-badges">
              <span class="badge on" id="b-stab">STAB ON</span>
              <span class="badge cyan hidden" id="b-assist" style="display:none;"></span>
              <span class="badge gold" id="b-money">$120</span>
              <span class="badge" id="b-score">SCORE $0</span>
            </div>
          </div>

          <!-- Touch Controls (shown automatically on mobile/touch or via Pause setting) -->
          <div class="touch-controls" id="touch-controls">
            <div class="touch-left">
              <div class="touch-row">
                <button class="tbtn tbtn-orient" data-hold="prograde" type="button">PG ↑</button>
                <button class="tbtn tbtn-orient" data-hold="retrograde" type="button">RG ↓</button>
              </div>
              <div class="touch-row">
                <button class="tbtn tbtn-turn" data-hold="left" type="button">↺<span>LEFT</span></button>
                <button class="tbtn tbtn-turn" data-hold="right" type="button">↻<span>RIGHT</span></button>
              </div>
            </div>

            <div class="touch-mid">
              <button class="tbtn tbtn-util active" id="tb-stab" type="button">STAB</button>
              <button class="tbtn tbtn-util" id="tb-tab" type="button">NEXT</button>
              <button class="tbtn tbtn-util" id="tb-map" type="button">MAP</button>
              <button class="tbtn tbtn-util" id="tb-sys" data-hold="sysView" type="button">SYS</button>
              <button class="tbtn tbtn-util" id="tb-dock" type="button">DOCK</button>
              <button class="tbtn tbtn-util" id="tb-esc" type="button">ESC</button>
            </div>

            <div class="touch-right">
              <button class="tbtn tbtn-warp" data-hold="warp" type="button">WARP</button>
              <button class="tbtn tbtn-burn" data-hold="thrust" type="button">BURN<span>ENGINE</span></button>
            </div>
          </div>
        </div>
      </div>

      <!-- Modal Backdrop -->
      <div class="modal-backdrop hidden" id="modal-backdrop">
        <div class="modal-card" id="modal-card"></div>
      </div>
    `;

    const q = (id) => this.root.querySelector(`#${id}`);
    this.els = {
      hudLayer: q('hud-layer'),
      spd: q('h-spd'),
      alt: q('h-alt'),
      body: q('h-body'),
      orb: q('h-orb'),
      warp: q('h-warp'),
      zoom: q('h-zoom'),
      ref: q('h-ref'),
      velSplit: q('h-vel-split'),
      autoZoomBtn: q('btn-auto-zoom'),
      objSlot: q('h-obj-slot'),
      objType: q('h-obj-type'),
      objTitle: q('h-obj-title'),
      objDist: q('h-obj-dist'),
      objApp: q('h-obj-app'),
      objPay: q('h-obj-pay'),
      sysName: q('h-sys-name'),
      sysSub: q('h-sys-sub'),
      promptStrip: q('prompt-strip'),
      openStationBtn: q('btn-open-station'),
      rescueTowBtn: q('btn-rescue-tow'),
      toast: q('toast-bar'),
      dlgBox: q('dialogue-box'),
      dlgBadge: q('dlg-badge'),
      dlgSpeaker: q('dlg-speaker'),
      dlgLine: q('dlg-line'),
      dlgSkip: q('btn-dlg-skip'),
      mFuel: q('m-fuel'),
      vFuel: q('v-fuel'),
      mHull: q('m-hull'),
      vHull: q('v-hull'),
      mThr: q('m-thr'),
      vThr: q('v-thr'),
      meterHeat: q('meter-heat'),
      mHeat: q('m-heat'),
      vHeat: q('v-heat'),
      bStab: q('b-stab'),
      bAssist: q('b-assist'),
      bMoney: q('b-money'),
      bScore: q('b-score'),
      touchWrap: q('touch-controls'),
      tbStab: q('tb-stab'),
      tbDock: q('tb-dock'),
      backdrop: q('modal-backdrop'),
      card: q('modal-card'),
    };

    // Wire fixed HUD buttons (always blur after click so Space keeps flying the ship!)
    const clickBlur = (el, fn) => {
      if (!el) return;
      el.addEventListener('click', (e) => {
        e.currentTarget.blur();
        fn();
      });
    };

    clickBlur(this.els.autoZoomBtn, () => this.cb.onEnableAutoZoom());
    clickBlur(q('btn-map-top'), () => this.cb.onToggleMap());
    clickBlur(q('btn-pause-top'), () => this.cb.onTogglePause());
    clickBlur(this.els.openStationBtn, () => this.cb.onOpenStation());
    clickBlur(this.els.rescueTowBtn, () => this.cb.onRescueTow());
    clickBlur(this.els.dlgSkip, () => this.cb.onDismissDialogue());

    // Top SYS button behaves as hold-to-view
    const sysTop = q('btn-sys-top');
    this.bindHoldButton(sysTop, 'sysView');

    // Touch controls hold bindings
    this.root.querySelectorAll('[data-hold]').forEach((btn) => {
      this.bindHoldButton(btn, btn.dataset.hold);
    });

    clickBlur(this.els.tbStab, () => this.cb.onToggleStabilizer());
    clickBlur(q('tb-tab'), () => this.cb.onNextMission());
    clickBlur(q('tb-map'), () => this.cb.onToggleMap());
    clickBlur(this.els.tbDock, () => this.cb.onOpenStation());
    clickBlur(q('tb-esc'), () => this.cb.onTogglePause());
  }

  bindHoldButton(el, action) {
    if (!el) return;
    const set = (down) => {
      el.classList.toggle('pressed', down);
      this.cb.onHoldAction(action, down);
    };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch {}
      set(true);
    });
    const up = (e) => {
      e.preventDefault();
      set(false);
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', () => set(false));
  }

  setTouchEnabled(enabled) {
    this.els.touchWrap.classList.toggle('enabled', Boolean(enabled));
  }

  getSafeInsets() {
    const topEl = this.root.querySelector('.hud-top');
    const botEl = this.root.querySelector('.hud-bottom-wrap');
    return {
      top: topEl ? Math.ceil(topEl.getBoundingClientRect().height) : 72,
      bottom: botEl ? Math.ceil(botEl.getBoundingClientRect().height) : 64,
    };
  }

  updateHUD(state, nowMs) {
    // Throttle text DOM updates slightly for silky performance at 240fps
    if (nowMs - this.lastHudUpdate < 45) return;
    this.lastHudUpdate = nowMs;

    const { system, ship, stats, guidance, warpFactor, cam, targetMission, nearestInfo, canOpenStation, canRescue, money, score, toast, dialogue, manualZoom } = state;
    const e = this.els;

    const ref = guidance ? guidance.orbit : null;
    const relSpd = ref ? ref.speed : Math.hypot(ship.vx, ship.vy);
    e.spd.textContent = formatSpeed(relSpd);

    const altVal = nearestInfo ? Math.max(0, nearestInfo.altitude - BASE_SHIP.landingRadius) : 0;
    e.alt.textContent = formatDist(altVal);
    e.body.textContent = nearestInfo ? nearestInfo.body.name : '--';

    if (ship.state === 'landed') {
      e.orb.textContent = 'LANDED';
      e.orb.className = 'v good';
    } else if (ref) {
      e.orb.textContent = ref.state;
      e.orb.className = `v ${ref.state === 'ORBIT' ? 'good' : ref.state === 'ESCAPE' ? 'accent' : 'warn'}`;
    }

    e.warp.textContent = `${warpFactor.toFixed(warpFactor > 1 ? 0 : 0)}x`;
    e.warp.className = `v ${warpFactor > 1.1 ? 'accent' : ''}`;
    e.zoom.textContent = `${(cam.zoom * 100).toFixed(0)}%`;
    e.autoZoomBtn.classList.toggle('active', !manualZoom);
    e.autoZoomBtn.textContent = manualZoom ? 'AUTO' : 'AUTO ●';

    const domName = ship.dominantBody && !isStarLike(ship.dominantBody) ? ship.dominantBody.name : system.name;
    e.ref.textContent = `REF: ${domName}`;

    // Vertical & Horizontal speeds relative to nearest surface
    if (nearestInfo && ship.state !== 'landed') {
      const rx = ship.x - nearestInfo.state.x;
      const ry = ship.y - nearestInfo.state.y;
      const r = Math.max(1, Math.hypot(rx, ry));
      const nx = rx / r;
      const ny = ry / r;
      const rvx = ship.vx - nearestInfo.state.vx;
      const rvy = ship.vy - nearestInfo.state.vy;
      const vRad = rvx * nx + rvy * ny;
      const vTan = Math.abs(rvx * (-ny) + rvy * nx);
      e.velSplit.textContent = `V ${vRad >= 0 ? '+' : ''}${Math.round(vRad)} · H ${Math.round(vTan)}`;
    } else {
      e.velSplit.textContent = ship.state === 'landed' ? 'SURFACE LOCK' : '';
    }

    // Objective header
    if (targetMission) {
      e.objSlot.textContent = targetMission.slot === 'main' ? 'MAIN OBJECTIVE' : 'SIDE CONTRACT';
      e.objType.textContent = targetMission.type;
      e.objType.className = `tag ${targetMission.slot === 'main' ? 'amber' : 'cyan'}`;
      e.objTitle.textContent = targetMission.title;
      e.objPay.textContent = formatMoney(targetMission.reward);
    } else {
      e.objSlot.textContent = 'WAYPOINT';
      e.objType.textContent = 'NAV';
      e.objType.className = 'tag cyan';
      e.objTitle.textContent = guidance && guidance.targetNow ? guidance.targetNow.name : 'FREE FLIGHT';
      e.objPay.textContent = '--';
    }
    e.objDist.textContent = guidance && guidance.targetDist !== null ? formatDist(guidance.targetDist) : '--';
    if (guidance && guidance.targetNow) {
      const c = guidance.closingSpeed;
      e.objApp.textContent = `${c >= 0 ? '+' : ''}${formatSpeed(c)}`;
      e.objApp.style.color = c > 1 ? 'var(--emerald)' : c < -1 ? 'var(--amber)' : 'var(--ink)';
    } else {
      e.objApp.textContent = '--';
    }

    e.sysName.textContent = system.name;
    e.sysSub.textContent = `SEC ${system.sectorIndex} · ${system.archetype.label}`;

    // Meters
    const fuelPct = Math.max(0, Math.min(100, (ship.fuel / stats.maxFuel) * 100));
    e.mFuel.style.width = `${fuelPct}%`;
    e.mFuel.style.background = fuelPct < 20 ? 'var(--coral)' : fuelPct < 45 ? 'var(--amber)' : 'var(--gold)';
    e.vFuel.textContent = `${Math.round(ship.fuel)}`;

    const hullPct = Math.max(0, Math.min(100, (ship.hull / stats.maxHull) * 100));
    e.mHull.style.width = `${hullPct}%`;
    e.mHull.style.background = hullPct < 30 ? 'var(--coral)' : hullPct < 60 ? 'var(--amber)' : 'var(--emerald)';
    e.vHull.textContent = `${Math.round(ship.hull)}`;

    const thrPct = Math.round(ship.throttle * 100);
    e.mThr.style.width = `${thrPct}%`;
    e.vThr.textContent = `${thrPct}%`;

    const showHeat = ship.heat > 5 || ship.envRad > 0.5;
    e.meterHeat.style.display = showHeat ? 'flex' : 'none';
    if (showHeat) {
      e.mHeat.style.width = `${Math.min(100, ship.heat)}%`;
      e.vHeat.textContent = ship.envRad > 0.5 && ship.heat < 10 ? `RAD` : `${Math.round(ship.heat)}%`;
    }

    e.bStab.textContent = ship.stabilizerOn ? 'STAB ON' : 'STAB OFF';
    e.bStab.className = `badge ${ship.stabilizerOn ? 'on' : 'off'}`;
    e.tbStab.classList.toggle('active', ship.stabilizerOn);

    if (ship.assistMode) {
      e.bAssist.style.display = 'inline-block';
      e.bAssist.textContent = ship.assistMode === 'brake' ? 'AUTO-BRAKE [B]' : 'CIRC [O]';
    } else {
      e.bAssist.style.display = 'none';
    }

    e.bMoney.textContent = formatMoney(money);
    e.bScore.textContent = `SCORE ${formatMoney(score)}`;

    // Contextual action strip (Open Station / Rescue Tow)
    e.promptStrip.classList.toggle('hidden', !canOpenStation && !canRescue);
    e.openStationBtn.classList.toggle('hidden', !canOpenStation);
    e.rescueTowBtn.classList.toggle('hidden', !canRescue);
    e.tbDock.classList.toggle('dock-ready', canOpenStation);

    // Toast
    if (toast && toast.timer > 0) {
      e.toast.textContent = toast.text;
      e.toast.className = `toast-bar ${toast.kind || ''}`;
    } else {
      e.toast.className = 'toast-bar hidden';
    }

    // Dialogue strip
    if (dialogue && dialogue.timer > 0) {
      const ch = CHARACTERS[dialogue.speaker] || CHARACTERS.mira;
      e.dlgBox.classList.remove('hidden');
      e.dlgBadge.textContent = ch.tag;
      e.dlgBadge.style.color = ch.color;
      e.dlgSpeaker.textContent = `${ch.name} · ${ch.role}`;
      e.dlgSpeaker.style.color = ch.color;
      e.dlgLine.textContent = dialogue.line;
    } else {
      e.dlgBox.classList.add('hidden');
    }
  }

  hideModal() {
    this.els.backdrop.classList.add('hidden');
    this.els.backdrop.classList.remove('title-mode');
    this.els.hudLayer.classList.remove('title-hidden');
    this.mapCanvas = null;
  }

  showTitleScreen(bestScore, seed, muted) {
    this.els.backdrop.classList.remove('hidden');
    this.els.backdrop.classList.add('title-mode');
    this.els.hudLayer.classList.add('title-hidden');
    this.els.card.className = 'modal-card title-screen';
    this.els.card.innerHTML = `
      <div class="logo-mark">ESCAPE<span>-V</span></div>
      <div class="title-tag">ORBITAL ROGUELIKE · SEED ${seed}</div>
      <p style="font-size:11.5px;color:var(--ink-dim);line-height:1.45;margin:8px 0 14px;">
        Real gravity. Living orbits. Endless star systems.<br>
        Fly contracts, catch slingshots, upgrade your rig, push outward.
      </p>
      <div class="title-stats">
        <span>BEST SCORE <strong>${formatMoney(bestScore)}</strong></span>
        <span>SOUND <strong>${muted ? 'OFF' : 'ON'}</strong></span>
      </div>
      <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
        <button class="btn primary" id="btn-start-game" type="button" style="padding:10px 26px;font-size:13px;">LAUNCH</button>
        <button class="btn" id="btn-title-mute" type="button">${muted ? 'SOUND: OFF' : 'SOUND: ON'}</button>
      </div>
      <div style="font-size:9.5px;color:var(--ink-dim);line-height:1.5;">
        <strong style="color:var(--amber);">← →</strong> Turn · <strong style="color:var(--emerald);">↑ ↓</strong> Pro/Retro · <strong style="color:var(--amber);">SPACE</strong> Engine · <strong style="color:var(--cyan);">W</strong> Warp · <strong style="color:var(--cyan);">T</strong> Map · <strong style="color:var(--cyan);">V</strong> System
      </div>
    `;
    this.els.card.querySelector('#btn-start-game').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.cb.onStartGame();
    });
    this.els.card.querySelector('#btn-title-mute').addEventListener('click', (e) => {
      const m = this.cb.onToggleMute();
      e.currentTarget.textContent = m ? 'SOUND: OFF' : 'SOUND: ON';
      e.currentTarget.blur();
    });
  }

  showMapModal(state) {
    const { system, ship, missions, currentTarget, time } = state;
    this.els.backdrop.classList.remove('hidden');
    this.els.card.className = 'modal-card';

    const distTo = (tObj) => {
      const s = resolveTargetState(system, tObj, time);
      return s ? Math.hypot(s.x - ship.x, s.y - ship.y) : 0;
    };

    const isSame = (a, b) => a && b && a.kind === b.kind && a.refId === b.refId;

    const missionRows = missions.map((m) => {
      const d = distTo(m.target);
      const selected = isSame(currentTarget, m.target);
      const riskCol = m.riskLabel === 'HIGH' ? 'coral' : m.riskLabel === 'MOD' ? 'amber' : 'emerald';
      return `
        <div class="list-item ${selected ? 'selected' : ''}">
          <div class="info">
            <div class="name">
              <span class="tag ${m.slot === 'main' ? 'amber' : 'cyan'}">${m.slot === 'main' ? 'MAIN' : 'SIDE'}</span>
              ${m.title}
              <span class="tag ${riskCol}">${m.riskLabel}</span>
            </div>
            <div class="sub">${m.brief} · Dist: ${formatDist(d)} · Pay: <span style="color:var(--gold);">${formatMoney(m.reward)}</span></div>
          </div>
          <div style="display:flex;gap:4px;">
            ${!m.accepted ? `<button class="btn good" data-accept="${m.id}" type="button" style="padding:4px 8px;font-size:10px;">ACCEPT</button>` : ''}
            <button class="btn ${selected ? 'primary' : ''}" data-select-mission="${m.id}" type="button" style="padding:4px 8px;font-size:10px;">${selected ? 'ACTIVE' : 'TARGET'}</button>
          </div>
        </div>
      `;
    }).join('');

    const placeItems = [];
    for (const b of system.bodies) {
      if (isStarLike(b)) continue;
      const tObj = { kind: 'body', refId: b.id };
      const offers = [];
      if (b.hasDepot) offers.push('FUEL/REPAIR');
      if (b.hasUpgrades) offers.push('UPGRADES');
      if (b.landable) offers.push(`${Math.round(b.surfaceG)}g`);
      else offers.push('GAS GIANT');
      if (b.slippery) offers.push('ICE');
      if (b.radRadius > 0) offers.push('RAD');
      placeItems.push({ tObj, name: b.name, mass: formatMass(b.mu), offers, dist: distTo(tObj), desc: b.desc });
    }
    for (const st of system.stations) {
      const tObj = { kind: 'station', refId: st.id };
      placeItems.push({ tObj, name: st.name, mass: 'ORBIT', offers: ['FUEL/REPAIR', 'UPGRADES'], dist: distTo(tObj), desc: st.desc });
    }
    for (const an of system.anomalies) {
      const tObj = { kind: 'anomaly', refId: an.id };
      placeItems.push({ tObj, name: an.name, mass: 'SIGNAL', offers: ['SALVAGE'], dist: distTo(tObj), desc: an.desc });
    }
    const gateTarget = { kind: 'gate', refId: system.jumpGate.id };
    placeItems.push({ tObj: gateTarget, name: system.jumpGate.name, mass: 'RELAY', offers: [`NEXT SECTOR`], dist: distTo(gateTarget), desc: system.jumpGate.desc });

    const placeRows = placeItems.map((p) => {
      const selected = isSame(currentTarget, p.tObj);
      const offerTags = p.offers.map((o) => {
        const cls = o === 'UPGRADES' || o === 'NEXT SECTOR' ? 'gold' : o === 'FUEL/REPAIR' ? 'emerald' : o === 'RAD' ? 'violet' : 'cyan';
        return `<span class="tag ${cls}">${o}</span>`;
      }).join('');
      return `
        <div class="list-item ${selected ? 'selected' : ''}">
          <div class="info">
            <div class="name">${p.name} <span style="font-size:9px;color:var(--ink-dim);font-weight:500;">${p.mass}</span> ${offerTags}</div>
            <div class="sub">Dist: ${formatDist(p.dist)} · ${p.desc}</div>
          </div>
          <button class="btn ${selected ? 'primary' : ''}" data-pick-kind="${p.tObj.kind}" data-pick-id="${p.tObj.refId}" type="button" style="padding:4px 8px;font-size:10px;">${selected ? 'SET' : 'TRACK'}</button>
        </div>
      `;
    }).join('');

    this.els.card.innerHTML = `
      <div class="modal-header">
        <div>
          <div class="modal-title">NAV & TARGETS — ${system.name}</div>
          <div class="modal-sub">SECTOR ${system.sectorIndex} · ${system.archetype.label} · [T] OR ESC TO CLOSE</div>
        </div>
        <button class="btn" id="btn-close-modal" type="button">CLOSE</button>
      </div>
      <div class="map-grid">
        <div>
          <canvas id="map-preview-canvas" width="230" height="230"></canvas>
          <div style="font-size:9px;color:var(--ink-dim);margin-top:6px;text-align:center;">
            ▲ Ship · ◆ Depot · ⬡ Gate · ○ Target
          </div>
        </div>
        <div>
          <div class="section-lbl">CONTRACTS & MISSIONS</div>
          ${missionRows || '<div style="font-size:10px;color:var(--ink-dim);">No open contracts. Head for the Jump Gate!</div>'}
        </div>
      </div>
      <div class="list-section">
        <div class="section-lbl">STAR SYSTEM LOCATIONS</div>
        ${placeRows}
      </div>
    `;

    this.mapCanvas = this.els.card.querySelector('#map-preview-canvas');
    this.drawMapPreview(state);

    this.els.card.querySelector('#btn-close-modal').addEventListener('click', () => this.cb.onCloseModal());
    this.els.card.querySelectorAll('[data-accept]').forEach((btn) => {
      btn.addEventListener('click', () => this.cb.onAcceptMission(btn.dataset.accept));
    });
    this.els.card.querySelectorAll('[data-select-mission]').forEach((btn) => {
      btn.addEventListener('click', () => this.cb.onSelectMission(btn.dataset.selectMission));
    });
    this.els.card.querySelectorAll('[data-pick-kind]').forEach((btn) => {
      btn.addEventListener('click', () => this.cb.onPickTarget({ kind: btn.dataset.pickKind, refId: btn.dataset.pickId }));
    });
  }

  drawMapPreview(state) {
    const cv = this.mapCanvas;
    if (!cv) return;
    const rect = cv.getBoundingClientRect();
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const cssW = Math.max(120, Math.round(rect.width || 230));
    const cssH = Math.max(120, Math.round(rect.height || 230));
    if (cv.width !== Math.round(cssW * dpr) || cv.height !== Math.round(cssH * dpr)) {
      cv.width = Math.round(cssW * dpr);
      cv.height = Math.round(cssH * dpr);
    }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = cssW;
    const h = cssH;
    const { system, ship, currentTarget, time } = state;
    const scale = (Math.min(w, h) * 0.44) / system.outerRadius;
    const cx = w * 0.5;
    const cy = h * 0.5;

    ctx.fillStyle = '#050a12';
    ctx.fillRect(0, 0, w, h);

    // Subtle concentric grid
    ctx.strokeStyle = 'rgba(99, 197, 218, 0.1)';
    ctx.lineWidth = 1;
    for (const f of [0.33, 0.66, 1]) {
      ctx.beginPath();
      ctx.arc(cx, cy, system.outerRadius * f * scale, 0, TAU);
      ctx.stroke();
    }

    // Orbits
    for (const b of system.bodies) {
      if (!b.semiMajor || b.parentId) continue;
      ctx.strokeStyle = 'rgba(150, 185, 215, 0.18)';
      ctx.beginPath();
      ctx.arc(cx, cy, b.semiMajor * scale, 0, TAU);
      ctx.stroke();
    }

    // Bodies
    for (const b of system.bodies) {
      const bs = getBodyState(system, b, time);
      const sx = cx + bs.x * scale;
      const sy = cy + bs.y * scale;
      const r = Math.max(b.kind === 'star' || b.kind === 'blackhole' ? 6 : 3, b.radius * scale);
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, TAU);
      ctx.fill();
      if (b.hasDepot) {
        ctx.strokeStyle = '#e0bd6c';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(sx, sy, r + 2.5, 0, TAU);
        ctx.stroke();
      }
    }

    // Gate
    const gs = getOrbitalPointState(system, system.jumpGate, time);
    ctx.strokeStyle = '#e0bd6c';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx + gs.x * scale - 4, cy + gs.y * scale - 4, 8, 8);

    // Target highlight
    if (currentTarget) {
      const ts = resolveTargetState(system, currentTarget, time);
      if (ts) {
        ctx.strokeStyle = '#f0a830';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(cx + ts.x * scale, cy + ts.y * scale, 8, 0, TAU);
        ctx.stroke();
      }
    }

    // Ship marker
    const sx = cx + ship.x * scale;
    const sy = cy + ship.y * scale;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(ship.angle);
    ctx.fillStyle = '#58d68d';
    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.lineTo(-4, -3.5);
    ctx.lineTo(-4, 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  showStationModal(state, loc) {
    const { ship, stats, upgrades, money } = state;
    this.els.backdrop.classList.remove('hidden');
    this.els.card.className = 'modal-card';

    const fuelMiss = Math.max(0, stats.maxFuel - ship.fuel);
    const fuelFullCost = Math.ceil(fuelMiss * BASE_SHIP.fuelPricePerUnit);
    const fuel25Cost = Math.ceil(Math.min(fuelMiss, 25) * BASE_SHIP.fuelPricePerUnit);

    const hullMiss = Math.max(0, stats.maxHull - ship.hull);
    const hullFullCost = Math.ceil(hullMiss * BASE_SHIP.hullRepairPricePerUnit);
    const hull25Cost = Math.ceil(Math.min(hullMiss, 25) * BASE_SHIP.hullRepairPricePerUnit);

    const hasUpgrades = Boolean(loc.hasUpgrades);
    const upCards = hasUpgrades ? UPGRADE_DEFS.map((u) => {
      const tier = upgrades[u.id] || 0;
      const maxed = tier >= u.maxTier;
      const nextCost = maxed ? 0 : u.costs[tier];
      const sellVal = getUpgradeSellValue(u.id, tier);
      const pips = Array.from({ length: u.maxTier }, (_, i) => `<div class="pip ${i < tier ? 'filled' : ''}"></div>`).join('');
      const nextText = maxed ? 'MAXED' : u.perTierLabel[tier];
      return `
        <div class="up-card">
          <div>
            <div class="up-head">
              <span class="up-name">${u.name}</span>
              <span class="tag cyan">${u.tag}</span>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin:4px 0;">
              <div class="up-pips">${pips}</div>
              <span style="font-size:9px;color:var(--emerald);font-weight:700;">${nextText}</span>
            </div>
            <div class="up-desc">${u.desc}</div>
          </div>
          <div class="up-actions">
            <button class="btn primary" data-buy-up="${u.id}" type="button" ${maxed || money < nextCost ? 'disabled' : ''} style="padding:4px 8px;font-size:10px;">
              ${maxed ? 'MAX' : `BUY ${formatMoney(nextCost)}`}
            </button>
            ${tier > 0 ? `<button class="btn danger" data-sell-up="${u.id}" type="button" style="padding:4px 7px;font-size:9.5px;">SELL +${formatMoney(sellVal)}</button>` : ''}
          </div>
        </div>
      `;
    }).join('') : `<div style="font-size:11px;color:var(--ink-dim);padding:10px;border:1px solid var(--line-dim);border-radius:4px;">This outpost only stocks fuel & hull patching. Visit a full Guild Depot or Sky-Dock for ship upgrades.</div>`;

    this.els.card.innerHTML = `
      <div class="modal-header">
        <div>
          <div class="modal-title">${loc.name} — STATION</div>
          <div class="modal-sub">BALANCE <strong style="color:var(--gold);">${formatMoney(money)}</strong> · ${hasUpgrades ? 'FULL SHIPYARD & DEPOT' : 'OUTPOST DEPOT'}</div>
        </div>
        <button class="btn" id="btn-close-modal" type="button">UNDOCK</button>
      </div>
      <div class="station-services">
        <div class="service-box">
          <div class="st-row"><span>PROPELLANT</span><strong>${Math.round(ship.fuel)} / ${stats.maxFuel}</strong></div>
          <div class="service-btns">
            <button class="btn primary" id="btn-buy-fuel25" type="button" ${fuelMiss < 1 || money < fuel25Cost ? 'disabled' : ''}>+25 (${formatMoney(fuel25Cost)})</button>
            <button class="btn good" id="btn-buy-fuel-all" type="button" ${fuelMiss < 1 || money < fuelFullCost ? 'disabled' : ''}>FILL (${formatMoney(fuelFullCost)})</button>
          </div>
        </div>
        <div class="service-box">
          <div class="st-row"><span>HULL INTEGRITY</span><strong>${Math.round(ship.hull)} / ${stats.maxHull}</strong></div>
          <div class="service-btns">
            <button class="btn primary" id="btn-buy-hull25" type="button" ${hullMiss < 1 || money < hull25Cost ? 'disabled' : ''}>+25 (${formatMoney(hull25Cost)})</button>
            <button class="btn good" id="btn-buy-hull-all" type="button" ${hullMiss < 1 || money < hullFullCost ? 'disabled' : ''}>REPAIR (${formatMoney(hullFullCost)})</button>
          </div>
        </div>
      </div>
      <div class="section-lbl">SHIP MODULES & UPGRADES (SELL ANYTIME FOR 70% REFUND)</div>
      <div class="upgrade-grid">${upCards}</div>
    `;

    this.els.card.querySelector('#btn-close-modal').addEventListener('click', () => this.cb.onCloseModal());
    this.els.card.querySelector('#btn-buy-fuel25').addEventListener('click', () => this.cb.onBuyFuel(25));
    this.els.card.querySelector('#btn-buy-fuel-all').addEventListener('click', () => this.cb.onBuyFuel(fuelMiss));
    this.els.card.querySelector('#btn-buy-hull25').addEventListener('click', () => this.cb.onBuyHull(25));
    this.els.card.querySelector('#btn-buy-hull-all').addEventListener('click', () => this.cb.onBuyHull(hullMiss));
    this.els.card.querySelectorAll('[data-buy-up]').forEach((btn) => {
      btn.addEventListener('click', () => this.cb.onBuyUpgrade(btn.dataset.buyUp));
    });
    this.els.card.querySelectorAll('[data-sell-up]').forEach((btn) => {
      btn.addEventListener('click', () => this.cb.onSellUpgrade(btn.dataset.sellUp));
    });
  }

  showPauseModal(state) {
    const { muted, skipStory, touchOverride, runSeed, score, bestScore, stats } = state;
    this.els.backdrop.classList.remove('hidden');
    this.els.card.className = 'modal-card';
    this.els.card.innerHTML = `
      <div class="modal-header">
        <div>
          <div class="modal-title">PAUSED · ESCAPE-V</div>
          <div class="modal-sub">SEED ${runSeed} · SCORE ${formatMoney(score)} · BEST ${formatMoney(bestScore)}</div>
        </div>
        <button class="btn primary" id="btn-resume" type="button">RESUME</button>
      </div>

      <div class="settings-row">
        <span>Audio & SFX</span>
        <button class="btn ${muted ? 'danger' : 'good'}" id="btn-opt-mute" type="button">${muted ? 'SOUND: OFF' : 'SOUND: ON'}</button>
      </div>
      <div class="settings-row">
        <span>Skip Dialogue / Story</span>
        <button class="btn ${skipStory ? 'primary' : ''}" id="btn-opt-story" type="button">${skipStory ? 'SKIPPING' : 'SHOWING'}</button>
      </div>
      <div class="settings-row">
        <span>Touch Controls Overlay</span>
        <button class="btn ${touchOverride ? 'good' : ''}" id="btn-opt-touch" type="button">${touchOverride ? 'ON' : 'AUTO / OFF'}</button>
      </div>

      <div class="section-lbl" style="margin-top:12px;">BASELINE & OPTIONAL CONTROLS</div>
      <table class="controls-table">
        <tr><th>Action</th><th>Keyboard</th><th>Touch</th></tr>
        <tr><td>Turn left / right</td><td>← / → (hold)</td><td>Left thumb buttons</td></tr>
        <tr><td>Point prograde / retrograde</td><td>↑ / ↓ (hold)</td><td>PG ↑ / RG ↓ buttons</td></tr>
        <tr><td>Main engine</td><td>Space (hold)</td><td>BURN button</td></tr>
        <tr><td>Stabilizer on / off</td><td>S</td><td>STAB button</td></tr>
        <tr><td>Time warp</td><td>W (hold)</td><td>WARP button</td></tr>
        <tr><td>Zoom out / in</td><td>- / = or Wheel</td><td>Pinch screen</td></tr>
        <tr><td>Next mission target</td><td>Tab</td><td>NEXT button</td></tr>
        <tr><td>Targets menu & map</td><td>T</td><td>MAP button</td></tr>
        <tr><td>Show star system</td><td>V (hold)</td><td>SYS button</td></tr>
        <tr><td>Open station (when landed / docked)</td><td>Enter</td><td>DOCK button</td></tr>
        <tr><td>Pause, settings & help</td><td>Esc</td><td>ESC button</td></tr>
        ${stats.hasLanderOs ? '<tr><td>Auto-Brake Landing Assist (Lander OS)</td><td>B</td><td>HUD badge</td></tr>' : ''}
        ${stats.hasKeplerOs ? '<tr><td>Circularize Orbit Assist (Kepler OS)</td><td>O</td><td>HUD badge</td></tr>' : ''}
        <tr><td>Auto-frame view / Mute / Skip text</td><td>A / M / E</td><td>Tap pills</td></tr>
      </table>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;">
        <span style="font-size:9.5px;color:var(--ink-dim);">All optional assists fly through real RCS & engine physics.</span>
        <button class="btn danger" id="btn-abort-run" type="button">END RUN</button>
      </div>
    `;

    this.els.card.querySelector('#btn-resume').addEventListener('click', () => this.cb.onCloseModal());
    this.els.card.querySelector('#btn-opt-mute').addEventListener('click', (e) => {
      const m = this.cb.onToggleMute();
      e.currentTarget.textContent = m ? 'SOUND: OFF' : 'SOUND: ON';
      e.currentTarget.className = `btn ${m ? 'danger' : 'good'}`;
    });
    this.els.card.querySelector('#btn-opt-story').addEventListener('click', (e) => {
      const s = this.cb.onToggleSkipStory();
      e.currentTarget.textContent = s ? 'SKIPPING' : 'SHOWING';
      e.currentTarget.className = `btn ${s ? 'primary' : ''}`;
    });
    this.els.card.querySelector('#btn-opt-touch').addEventListener('click', (e) => {
      const t = this.cb.onToggleTouch();
      e.currentTarget.textContent = t ? 'ON' : 'AUTO / OFF';
      e.currentTarget.className = `btn ${t ? 'good' : ''}`;
    });
    this.els.card.querySelector('#btn-abort-run').addEventListener('click', () => this.cb.onEndRun());
  }

  // NOTE: Run-end screen intentionally has NO keyboard shortcut to start a new run!
  showGameOverModal(state) {
    const { score, bestScore, sectorReached, missionsDone, deathReason, runSeed } = state;
    this.els.backdrop.classList.remove('hidden');
    this.els.backdrop.classList.remove('title-mode');
    this.els.card.className = 'modal-card title-screen';
    this.els.card.innerHTML = `
      <div class="logo-mark" style="font-size:30px;color:var(--coral);">SIGNAL LOST</div>
      <div class="title-tag" style="color:var(--ink-dim);">${deathReason || 'Vessel destroyed'}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:16px 0;text-align:left;font-size:11px;">
        <div class="service-box"><div class="k" style="color:var(--ink-dim);font-size:9px;">FINAL SCORE</div><strong style="font-size:16px;color:var(--gold);">${formatMoney(score)}</strong></div>
        <div class="service-box"><div class="k" style="color:var(--ink-dim);font-size:9px;">BEST SCORE</div><strong style="font-size:16px;color:var(--emerald);">${formatMoney(bestScore)}</strong></div>
        <div class="service-box"><div class="k" style="color:var(--ink-dim);font-size:9px;">MAX SECTOR</div><strong>${sectorReached}</strong></div>
        <div class="service-box"><div class="k" style="color:var(--ink-dim);font-size:9px;">CONTRACTS</div><strong>${missionsDone}</strong></div>
      </div>
      <div style="font-size:9.5px;color:var(--ink-dim);margin-bottom:16px;">SEED ${runSeed}</div>
      <button class="btn primary" id="btn-new-run" type="button" style="padding:10px 28px;font-size:13px;">NEW RUN</button>
    `;
    // Button only — deliberately no key shortcut!
    this.els.card.querySelector('#btn-new-run').addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.cb.onNewRun();
    });
  }
}
