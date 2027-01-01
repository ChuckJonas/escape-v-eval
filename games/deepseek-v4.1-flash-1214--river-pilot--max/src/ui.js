// DOM HUD, overlays, station console, map list and end screen.
//
// Everything here is plain DOM + cached text writes so the game loop can call
// updateHud() and updateMessages() every frame without thrashing layout.
import { clamp, fmtDist, fmtTime } from './math.js';
import { massInfo, placeOfferings } from './universe.js';
import { getBodyState } from './physics.js';
import {
  currentStage, missionObjective, missionRemainingReward,
  PROBE_REACH,
} from './missions.js';
import { UPGRADES, upgradePrice, sellRefund } from './ship.js';

const $ = (id) => document.getElementById(id);

const KIND_LABEL = {
  star: 'Star', planet: 'Planet', moon: 'Moon', gas: 'Gas giant',
  gate: 'Jump gate', station: 'Orbital station', probe: 'Survey drone',
  blackhole: 'Black hole', pulsar: 'Pulsar',
};
const KIND_ICON = {
  star: 'ST', planet: 'P', moon: 'M', gas: 'G', gate: 'J', station: 'D',
  probe: 'R', blackhole: 'BH', pulsar: 'PS',
};

function fmtAlt(km) {
  if (!Number.isFinite(km)) return '—';
  if (km >= 1000) return `${(km / 1000).toFixed(1)}k km`;
  if (km >= 100) return `${Math.round(km)} km`;
  return `${km.toFixed(1)} km`;
}

function fmtShort(v) {
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  if (v >= 100) return `${Math.round(v)}`;
  return `${v.toFixed(1)}`;
}

function orbitText(info, landed, compact) {
  if (landed) return 'LANDED';
  if (!info) return '—';
  if (!info.bound) return 'ESCAPE';
  if (compact) return `${fmtShort(info.pe)} / ${fmtShort(info.ap)}`;
  return `Pe ${fmtShort(info.pe)} / Ap ${fmtShort(info.ap)}`;
}

function setText(node, s) {
  if (!node) return;
  if (node.__txt !== s) { node.__txt = s; node.textContent = s; }
}
function setHTML(node, s) {
  if (!node) return;
  if (node.__html !== s) { node.__html = s; node.innerHTML = s; }
}
function setHidden(node, hidden) {
  if (!node) return;
  if (node.__hid !== hidden) { node.__hid = hidden; node.classList.toggle('hidden', !!hidden); }
}
function setBar(node, frac) {
  if (!node) return;
  const f = clamp(frac, 0, 1).toFixed(3);
  if (node.__w !== f) { node.__w = f; node.style.transform = `scaleX(${f})`; }
}

export function createUI() {
  const el = {};
  const ids = [
    'app', 'view', 'flightCard', 'hSpeed', 'hRef', 'hAlt', 'hNear', 'hOrbit', 'hMass',
    'hPwrFill', 'hPwr', 'hStab', 'hWarp', 'hZoom', 'hGyro', 'hCredits', 'hScore',
    'refPanel', 'rRef', 'rSpeed', 'rAlt', 'rVs', 'rOrbit',
    'objectiveCard', 'obKind', 'obTitle', 'obReward', 'obMode', 'obTarget', 'obSub',
    'condition', 'cHullFill', 'cHull', 'cFuelFill', 'cFuel', 'cHeat', 'cRad', 'cHint',
    'landedPrompt', 'landedBtn', 'toasts', 'tugBox', 'tugBtn', 'dialogue', 'dlgText', 'dlgSkip',
    'tStation', 'tStab', 'title', 'btnBegin', 'titleBest', 'pause', 'btnSound', 'btnDialogue',
    'helpTable', 'map', 'mapKicker', 'mapCanvas', 'mapInfo', 'mapList', 'mapSetBtn', 'mapMainBtn',
    'station', 'stKicker', 'stName', 'stSub', 'stContent', 'end', 'endTitle', 'endCause',
    'endScore', 'endBest', 'endStats', 'btnNewRun', 'jumpFlash', 'insetLegend',
    'uMap', 'uTarget', 'uSys', 'uMenu', 'landedBtn',
  ];
  for (const id of ids) el[id] = $(id);
  el.cHullBar = el.cHullFill ? el.cHullFill.parentElement : null;
  el.cFuelBar = el.cFuelFill ? el.cFuelFill.parentElement : null;
  if (el.cRad) el.cRad.classList.add('rad');

  let lastLayout = -99;

  function pulseRefTag() {
    if (!el.hRef) return;
    el.hRef.classList.remove('pulse');
    void el.hRef.offsetWidth;
    el.hRef.classList.add('pulse');
  }

  function layout(g) {
    if (!el.refPanel || !el.flightCard) return;
    if (g.isTouch) { el.refPanel.style.top = ''; return; }
    const h = el.flightCard.offsetHeight || 190;
    el.refPanel.style.top = `${16 + h + 8}px`;
  }

  function toast(text, kind = '', ms = 3200) {
    if (!el.toasts) return;
    const d = document.createElement('div');
    d.className = `toast ${kind}`.trim();
    d.textContent = text;
    el.toasts.appendChild(d);
    while (el.toasts.children.length > 3) el.toasts.removeChild(el.toasts.firstChild);
    setTimeout(() => {
      d.classList.add('out');
      setTimeout(() => d.remove(), 380);
    }, ms);
  }

  // -------------------------------------------------------------------------
  // Overlays
  // -------------------------------------------------------------------------
  function syncOverlay(g) {
    const mode = g.mode;
    if (el.app) {
      el.app.className = mode === 'title' ? 'mode-title'
        : mode === 'end' ? 'mode-end'
          : mode === 'map' ? 'mode-map'
            : mode === 'pause' ? 'mode-pause'
              : mode === 'station' ? 'mode-station' : '';
    }
    setHidden(el.title, mode !== 'title');
    setHidden(el.pause, mode !== 'pause');
    setHidden(el.map, mode !== 'map');
    setHidden(el.station, mode !== 'station');
    setHidden(el.end, mode !== 'end');
    if (mode === 'title') setText(el.titleBest, String(Math.round(g.best || 0)));
    if (mode === 'pause' || mode === 'station') syncSettings(g);
  }

  function syncSettings(g) {
    if (el.btnSound) {
      setText(el.btnSound, g.settings.sound ? 'ON' : 'OFF');
      el.btnSound.classList.toggle('on', !!g.settings.sound);
    }
    if (el.btnDialogue) {
      setText(el.btnDialogue, g.settings.dialogue ? 'ON' : 'OFF');
      el.btnDialogue.classList.toggle('on', !!g.settings.dialogue);
    }
  }

  function fillHelp() {
    if (!el.helpTable) return;
    const sec = (title, rows) => {
      let h = `<div class="helpTitle">${title}</div>`;
      for (const [keys, what] of rows) {
        const ks = keys.split('|').map((k) => `<kbd>${k}</kbd>`).join('');
        h += `<div class="helpRow"><span class="keys">${ks}</span><span class="what">${what}</span></div>`;
      }
      return h;
    };
    let html = '';
    html += sec('FLIGHT', [
      ['←|→', 'Turn with RCS — hold'],
      ['↑|↓', 'Prograde / retrograde hold'],
      ['SPACE', 'Main engine — hold'],
      ['S', 'Stabilizer on / off'],
      ['W', 'Time warp ×3 / ×6 — hold'],
      ['-|=|WHEEL', 'Zoom · C resets'],
      ['TAB', 'Cycle mission targets'],
      ['T', 'Targets & chart'],
      ['V', 'Hold: view whole system'],
      ['ENTER', 'Station when landed'],
      ['X', 'Skip dialogue'],
      ['H', 'Steady gyro (if installed)'],
      ['R', 'Call tug when out of fuel'],
      ['ESC', 'Pause / settings / help'],
    ]);
    html += sec('GUIDANCE', [
      ['AMBER', 'Coasting path in the system frame, with time marks and closest approach'],
      ['TEAL', 'Coasting path and orbit in the local frame of REF (strongest gravity nearby)'],
      ['IMPACT', 'Marker on the body: time, speed, safe / rough / fatal'],
      ['CLOSE', 'Inset close view when the ship is too small to read heading and thrusters'],
    ]);
    html += sec('TOUCH', [
      ['PADS', 'Left: prograde, retrograde, turn. Right: engine, warp, stabilizer'],
      ['MAP|TARGET|SYS|MENU', 'Top-right corner · pinch to zoom'],
    ]);
    setHTML(el.helpTable, html);
  }

  function fillEnd(g) {
    const info = g.endInfo || {};
    setText(el.endTitle, info.title || 'Kestrel Lost');
    setText(el.endCause, info.cause || '');
    setText(el.endScore, String(Math.round(info.score || 0)));
    setText(el.endBest, info.newBest ? `BEST ${Math.round(info.best || 0)} · NEW BEST` : `BEST ${Math.round(info.best || 0)}`);
    const stats = info.stats || [];
    const html = stats.map((s) => `<div class="endStat"><b>${s.value}</b><span>${s.label}</span></div>`).join('');
    setHTML(el.endStats, html);
  }

  // -------------------------------------------------------------------------
  // HUD
  // -------------------------------------------------------------------------
  function updateObjective(g) {
    if (!g.sys) return;
    const ship = g.sim.ship;
    const main = g.curMain;
    const side = g.activeSide;
    let kind = 'MAIN', kindCls = '', title = '—', reward = '—', mode = '', targetName = '—', sub = '';
    const dist = g.targetInfo ? g.targetInfo.dist : 0;
    if (g.targetSource === 'side' && side) {
      const st = currentStage(side);
      const pl = g.sys.placeById.get(st.placeId);
      kind = 'SIDE'; kindCls = 'side';
      title = side.title;
      reward = `+${missionRemainingReward(side)} cr`;
      mode = missionObjective(side);
      targetName = pl ? pl.name : st.placeId;
      sub = `${Math.min(side.stage + 1, side.stages.length)}/${side.stages.length} · ${fmtDist(dist)}`;
    } else if (g.targetSource === 'main' && main) {
      const st = currentStage(main);
      const pl = g.sys.placeById.get(st.placeId);
      kind = 'MAIN'; kindCls = '';
      title = main.title;
      reward = `+${missionRemainingReward(main)} cr`;
      mode = missionObjective(main);
      targetName = pl ? pl.name : st.placeId;
      sub = `${Math.min(main.stage + 1, main.stages.length)}/${main.stages.length} · ${fmtDist(dist)}`;
    } else {
      const pl = g.sys.placeById.get(g.targetId);
      kind = 'PLACE'; kindCls = 'place';
      if (pl) {
        title = `${pl.name} · ${KIND_LABEL[pl.kind] || pl.kind}`;
        reward = '—';
        mode = pl.yard ? 'YARD' : pl.body.gate ? 'GATE' : (pl.body.landable || pl.body.dockable) ? 'DOCK' : 'VISIT';
        targetName = pl.name;
        const off = placeOfferings(pl).slice(0, 3).join(' · ');
        sub = `${fmtDist(dist)}${off ? ` · ${off}` : ''}`;
      }
    }
    setText(el.obKind, kind);
    if (el.obKind) {
      el.obKind.classList.toggle('side', kind === 'SIDE');
      el.obKind.classList.toggle('place', kind === 'PLACE');
    }
    setText(el.obTitle, title);
    setText(el.obReward, reward);
    setText(el.obMode, mode);
    setText(el.obTarget, `→ ${targetName}`);
    setText(el.obSub, sub);
  }

  function updateHud(g) {
    if (!g.sys) return;
    const ship = g.sim.ship;
    const stats = g.stats;
    const ref = g.ref;
    const near = g.nearestState;
    const landed = ship.landed;

    if (g.now - lastLayout > 0.4) { lastLayout = g.now; layout(g); }

    setText(el.hSpeed, (g.refSpeed || 0).toFixed(2));
    const refName = ref && ref.body ? ref.body.name.toUpperCase() : '—';
    setText(el.hRef, `REF ${refName}`);
    setText(el.hAlt, landed ? '0.0 km' : fmtAlt(near ? near.altitude : NaN));
    setText(el.hNear, near && near.body ? near.body.name : '—');
    setText(el.hOrbit, orbitText(g.orbitInfo, landed, !!g.isTouch));
    const nb = near && near.body;
    if (nb) {
      const mi = massInfo(nb);
      setText(el.hMass, mi.mu > 0 ? `μ ${Math.round(mi.mu)} · ${mi.pips}/5` : 'massless');
    } else setText(el.hMass, '—');

    setBar(el.hPwrFill, ship.power);
    setText(el.hPwr, `${Math.round((ship.power || 0) * 100)}%`);
    setText(el.hStab, ship.stabilizer ? 'STAB ON' : 'STAB OFF');
    if (el.hStab) el.hStab.classList.toggle('on', !!ship.stabilizer);
    setText(el.hWarp, `WARP ×${stats.warp}`);
    if (el.hWarp) el.hWarp.classList.toggle('on', !!g.warping);
    setText(el.hZoom, `ZOOM ${Math.pow(2, g.zoomOffset).toFixed(1)}×`);
    setHidden(el.hGyro, !stats.gyro);
    if (stats.gyro) {
      setText(el.hGyro, ship.gyroActive ? 'GYRO ON' : 'GYRO');
      el.hGyro.classList.toggle('on', !!ship.gyroActive);
    }
    setText(el.hCredits, `CR ${Math.round(g.credits)}`);
    setText(el.hScore, `SCORE ${Math.round(g.score)}`);

    // Local frame panel.
    setText(el.rRef, refName);
    setText(el.rSpeed, `${(g.refSpeed || 0).toFixed(2)} km/s`);
    setText(el.rAlt, landed ? '0.0 km' : fmtDist(g.refAlt || 0));
    const vs = g.refVs || 0;
    setText(el.rVs, `${vs >= 0 ? '+' : '−'}${Math.abs(vs).toFixed(2)}`);
    setText(el.rOrbit, orbitText(g.orbitInfo, landed, false));

    // Condition bar.
    const hullFrac = stats.hullMax > 0 ? ship.hull / stats.hullMax : 0;
    const fuelFrac = stats.fuelMax > 0 ? ship.fuel / stats.fuelMax : 0;
    setBar(el.cHullFill, hullFrac);
    if (el.cHullBar) {
      el.cHullBar.classList.toggle('low', hullFrac < 0.28);
      el.cHullBar.classList.toggle('mid', hullFrac >= 0.28 && hullFrac < 0.55);
    }
    setText(el.cHull, String(Math.ceil(Math.max(0, ship.hull))));
    setBar(el.cFuelFill, fuelFrac);
    if (el.cFuelBar) el.cFuelBar.classList.toggle('low', fuelFrac < 0.25);
    setText(el.cFuel, String(Math.ceil(Math.max(0, ship.fuel))));
    setHidden(el.cHeat, !(ship.heatExposure > 0.02));
    setHidden(el.cRad, !(ship.radExposure > 0.02));

    // Landed prompt (desktop & touch button state).
    const showPrompt = g.mode === 'flight' && landed && ship.alive;
    setHidden(el.landedPrompt, !showPrompt);
    if (el.landedPrompt) el.landedPrompt.classList.toggle('with-hint', !!(g.hint && g.hint.length));
    if (showPrompt) {
      const pl = g.sys.placeById.get(ship.landedOn);
      let label = 'OPEN STATION';
      if (pl) {
        if (pl.body.gate) label = 'OPEN GATE CONSOLE';
        else if (pl.yard) label = 'OPEN STATION & SHIPYARD';
        else if (pl.body.landable) label = 'OPEN STATION · REFUEL & REPAIR';
        else label = 'OPEN DOCK SERVICES';
      }
      setHTML(el.landedBtn, `<kbd>ENTER</kbd> ${label}`);
    }
    if (el.tStation) el.tStation.classList.toggle('ready', !!(g.mode === 'flight' && landed && ship.alive));
    if (el.tStab) {
      el.tStab.classList.toggle('on', !!ship.stabilizer);
      setText(el.tStab, ship.stabilizer ? 'STAB ON' : 'STAB OFF');
    }

    // Contextual hint above the condition bar.
    setText(el.cHint, g.hint || '');

    updateObjective(g);
  }

  function updateMessages(g) {
    const showDlg = !!(g.settings.dialogue && g.dialogue.cur && g.mode !== 'title' && g.mode !== 'end');
    setHidden(el.dialogue, !showDlg);
    if (showDlg) setText(el.dlgText, g.dialogue.cur);
    const showTug = !!(g.tugAvailable && g.mode === 'flight' && g.sim.ship.alive);
    setHidden(el.tugBox, !showTug);
  }

  // -------------------------------------------------------------------------
  // Station console
  // -------------------------------------------------------------------------
  function renderStation(g) {
    if (!el.stContent) return;
    const sys = g.sys;
    const ship = g.sim.ship;
    const stats = g.stats;
    const place = sys.placeById.get(g.stationPlaceId);
    if (!place) return;
    const b = place.body;
    const docked = !b.landable;
    const kind = place.yard ? 'SHIPYARD' : b.gate ? 'JUMP GATE' : docked ? 'DOCK' : 'LANDING PAD';
    setText(el.stKicker, `${kind} · SYSTEM ${g.sysIndex + 1}`);
    setText(el.stName, place.name);
    setText(el.stSub, `${KIND_LABEL[place.kind] || place.kind} · ${b.desc || ''}`);

    const credits = Math.floor(g.credits);
    const hullFrac = clamp(ship.hull / stats.hullMax, 0, 1);
    const fuelFrac = clamp(ship.fuel / stats.fuelMax, 0, 1);
    const hullCls = hullFrac < 0.28 ? 'low' : hullFrac < 0.55 ? 'mid' : '';
    const fuelCls = fuelFrac < 0.25 ? 'low' : '';

    let html = `<div class="stTop">
      <div class="stCredits">CREDITS <b>${credits.toLocaleString('en-US')}</b></div>
      <div class="stBars">
        <div class="cond-item"><span class="lbl">HULL</span><div class="bar hull ${hullCls}"><i style="transform:scaleX(${hullFrac.toFixed(3)})"></i></div><span class="val2">${Math.ceil(ship.hull)}/${stats.hullMax}</span></div>
        <div class="cond-item"><span class="lbl">FUEL</span><div class="bar fuel ${fuelCls}"><i style="transform:scaleX(${fuelFrac.toFixed(3)})"></i></div><span class="val2">${Math.ceil(ship.fuel)}/${stats.fuelMax}</span></div>
      </div>
    </div>`;

    // ---- Services (every landable / dockable place) ----
    const needFuel = Math.max(0, stats.fuelMax - ship.fuel);
    const needHull = Math.max(0, stats.hullMax - ship.hull);
    const canFuel = needFuel > 0.05 && credits >= 1;
    const canRepair = needHull > 0.05 && credits >= 2;
    const fuelFullCost = Math.ceil(needFuel);
    const hullFullCost = Math.ceil(needHull * 1.5);
    let svc = `<div class="stSection"><h3>Services <small>${place.name}</small></h3>`;
    svc += `<div class="svcRow"><div class="svcInfo"><div class="svcName">Fuel</div>
      <div class="svcDesc">Tank ${ship.fuel.toFixed(0)} / ${stats.fuelMax} · 1 cr per unit${needFuel > 0.05 ? ` · fill ${fuelFullCost} cr` : ' · full'}</div></div>
      <div class="svcBtns">
        <button class="btn buyBtn" data-st="fuel:10" ${canFuel ? '' : 'disabled'}>+10</button>
        <button class="btn buyBtn" data-st="fuel:25" ${canFuel ? '' : 'disabled'}>+25</button>
        <button class="btn buyBtn" data-st="fuel:full" ${canFuel ? '' : 'disabled'}>FILL</button>
      </div></div>`;
    svc += `<div class="svcRow"><div class="svcInfo"><div class="svcName">Hull repair</div>
      <div class="svcDesc">Hull ${Math.ceil(ship.hull)} / ${stats.hullMax} · 1.5 cr per hp${needHull > 0.05 ? ` · full ${hullFullCost} cr` : ' · sound'}</div></div>
      <div class="svcBtns">
        <button class="btn sellBtn" data-st="repair:25" ${canRepair ? '' : 'disabled'}>REPAIR 25</button>
        <button class="btn sellBtn" data-st="repair:full" ${canRepair ? '' : 'disabled'}>REPAIR ALL</button>
      </div></div>`;
    svc += `</div>`;

    // ---- Right column: yard contracts, or ship notes ----
    let right = '';
    if (place.yard) {
      right = `<div class="stSection sideBox"><h3>Yard contracts <small>${g.activeSide ? '1 active' : 'up to 1 active'}</small></h3>`;
      const list = (g.plan ? g.plan.contracts : []).filter((c) => c.yardId === place.id);
      if (!list.length) right += `<div class="emptyNote">No contracts posted at this yard right now.</div>`;
      for (const c of list) {
        const active = g.activeSide && g.activeSide.id === c.id;
        const done = g.finishedSideIds.has(c.id);
        right += `<div class="svcRow"><div class="svcInfo"><div class="svcName">${c.title}</div>
          <div class="svcDesc">${c.text} <b style="color:var(--amber)">+${c.reward} cr</b></div></div><div class="svcBtns">`;
        if (active) right += `<span class="badge side">ACTIVE</span>`;
        else if (done) right += `<span class="badge">DONE</span>`;
        else right += `<button class="btn buyBtn" data-st="acceptSide:${c.id}" ${g.activeSide ? 'disabled' : ''}>ACCEPT</button>`;
        right += `</div></div>`;
      }
      right += `</div>`;
    } else {
      right = `<div class="stSection"><h3>Ship's papers <small>R.V. Kestrel</small></h3>
        <div class="svcRow"><div class="svcInfo"><div class="svcName">Loadout</div>
          <div class="svcDesc">Thrust ${stats.mainAccel.toFixed(2)} km/s² · Warp ×${stats.warp} · Safe landing ${stats.safeSpeed.toFixed(2)} km/s at ${Math.round(stats.safeAngle * 180 / Math.PI)}°${stats.heatMul < 1 ? ' · Heat shield' : ''}${stats.radMul < 1 ? ' · Rad shield' : ''}${stats.gyro ? ' · Steady gyro' : ''}</div></div></div>
        <div class="svcRow"><div class="svcInfo"><div class="svcName">Run so far</div>
          <div class="svcDesc">Score ${Math.round(g.score)} · Systems ${g.sysIndex + 1} · Jumps ${g.runStats.jumps} · Jobs ${g.runStats.missions}</div></div></div>
        <div class="emptyNote">Upgrades are sold at shipyards — look for the YARD badge on the map. Fuel and repairs are available everywhere you can land or dock.</div>
      </div>`;
    }

    // ---- Upgrades (shipyards only) ----
    let upg = '';
    if (place.yard) {
      upg = `<div class="stSection"><h3>Shipyard upgrades <small>sell for 60%</small></h3>`;
      for (const u of UPGRADES) {
        const lv = ship.upgrades[u.id] || 0;
        const price = upgradePrice(u.id, lv);
        const refund = sellRefund(u.id, lv);
        let btns = '';
        if (price != null) btns += `<button class="btn buyBtn" data-st="upgBuy:${u.id}" ${credits < price ? 'disabled' : ''}>BUY ${price}</button>`;
        else btns += `<span class="badge">MAX</span>`;
        if (lv > 0) btns += `<button class="btn sellBtn" data-st="upgSell:${u.id}">SELL +${refund}</button>`;
        const pips = Array.from({ length: u.max }, (_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('');
        upg += `<div class="svcRow"><div class="svcInfo"><div class="svcName">${u.name}<span class="pips">${pips}</span></div>
          <div class="svcDesc">${u.desc}</div></div><div class="svcBtns">${btns}</div></div>`;
      }
      upg += `</div>`;
    }

    // ---- Jump ring (gates only) ----
    let jump = '';
    if (b.gate) {
      const main = g.curMain;
      const st = main && !main.finished ? currentStage(main) : null;
      const jumpHere = !!(st && st.jump && st.placeId === place.id);
      const jp = g.jumpPreview;
      const nextLine = jp
        ? `System ${jp.index + 1} · ${jp.name}${jp.starType && jp.starType !== 'single' ? ` · ${jp.starType} system` : ''}`
        : 'Unknown sky';
      jump = `<div class="stSection jumpBox"><h3>Jump ring <small>one way · outward</small></h3>
        <div class="jumpNext">Next stop: <b>${nextLine}</b>.<br>${jumpHere ? `Main job: dock &amp; jump pays <b>+${st.reward} cr</b> on arrival.` : 'Jumping abandons any unfinished jobs in this system.'}</div>
        <div style="margin-top:9px"><button class="btn primary" data-st="jump">ENGAGE JUMP</button></div></div>`;
    }

    html += `<div class="stGrid">${svc}${right}</div>${upg}${jump}`;
    setHTML(el.stContent, html);
  }

  // -------------------------------------------------------------------------
  // Map list & info
  // -------------------------------------------------------------------------
  function placeShipDistance(sys, ship, place, t, cache) {
    if (ship.landed && ship.landedOn === place.id) return 0;
    const bs = getBodyState(sys, place.body, t, cache);
    const cd = Math.hypot(ship.x - bs.pos.x, ship.y - bs.pos.y);
    return Math.max(0, cd - place.body.radius);
  }

  function renderMap(g) {
    if (!g.sys) return;
    const sys = g.sys;
    const ship = g.sim.ship;
    setText(el.mapKicker, `SYSTEM ${g.sysIndex + 1} · ${sys.name.toUpperCase()}`);
    const cache = new Map();
    const items = sys.places.map((p) => ({
      p, dist: placeShipDistance(sys, ship, p, g.t, cache),
    }));
    items.sort((a, b) => a.dist - b.dist);
    const mainId = g.mainTargetId;
    const sideId = g.sideTargetId;
    let rows = '';
    for (const { p, dist } of items) {
      const isSel = p.id === g.mapSel;
      const isTgt = p.id === g.targetId;
      const badges = [];
      if (p.id === mainId) badges.push('<span class="badge main">MAIN</span>');
      if (p.id === sideId) badges.push('<span class="badge side">SIDE</span>');
      if (p.yard) badges.push('<span class="badge yard">YARD</span>');
      if (p.body.gate) badges.push('<span class="badge">GATE</span>');
      const offer = placeOfferings(p).join(' · ') || (KIND_LABEL[p.kind] || p.kind);
      const icon = KIND_ICON[p.kind] || '?';
      rows += `<button class="placeRow${isSel ? ' sel' : ''}${isTgt ? ' tgt' : ''}" data-place="${p.id}">
        <span class="placeIcon">${icon}</span>
        <span class="placeMain"><span class="placeName">${p.name}</span><span class="placeTags">${offer}</span></span>
        <span class="placeRight"><span class="placeDist">${fmtDist(dist)}</span><span class="placeBadges">${badges.join('')}</span></span>
      </button>`;
    }
    setHTML(el.mapList, rows);

    const pl = g.sys.placeById.get(g.mapSel);
    if (pl) {
      const b = pl.body;
      const mi = massInfo(b);
      const dist = placeShipDistance(sys, ship, pl, g.t, cache);
      const tags = (pl.tags || []).join(' · ');
      const offer = placeOfferings(pl).join(' · ') || 'Nothing to trade';
      let landing = '';
      if (b.landable) landing = `Safe below ${b.gSafe || '—'}`;
      void landing;
      const massTxt = mi.mu > 0 ? `μ ${Math.round(mi.mu)} · ${mi.pips}/5` : 'massless';
      let info = `<h4>${pl.name}</h4>
        <div class="mi-meta">
          <span>DIST <b>${fmtDist(dist)}</b></span>
          <span>KIND <b>${KIND_LABEL[pl.kind] || pl.kind}</b></span>
          <span>MASS <b>${massTxt}</b></span>
          ${b.g != null ? `<span>GRAVITY <b>${b.g.toFixed(2)} g</b></span>` : ''}
          ${b.radius ? `<span>RADIUS <b>${fmtShort(b.radius)} km</b></span>` : ''}
          ${tags ? `<span>TAGS <b>${tags}</b></span>` : ''}
          ${b.probe ? `<span>REACH <b>${PROBE_REACH} km @ &lt;1.5 km/s</b></span>` : ''}
        </div>
        <p>${b.desc || ''}</p>
        <p><span style="color:var(--muted)">OFFERS</span> <b style="color:var(--cream);font-weight:500">${offer}</b></p>`;
      setHTML(el.mapInfo, info);
    } else {
      setHTML(el.mapInfo, '<div class="emptyNote">Select a place on the chart.</div>');
    }
    if (el.mapSetBtn) el.mapSetBtn.disabled = !g.mapSel;
    if (el.mapMainBtn) el.mapMainBtn.disabled = !g.mainTargetId;
  }

  function showJumpFlash() {
    const node = el.jumpFlash;
    if (!node) return null;
    node.classList.remove('hidden');
    node.style.animation = 'none';
    void node.offsetWidth;
    node.style.animation = '';
    return setTimeout(() => node.classList.add('hidden'), 1300);
  }

  return {
    el,
    toast,
    layout,
    pulseRefTag,
    syncOverlay,
    syncSettings,
    fillHelp,
    fillEnd,
    updateHud,
    updateMessages,
    renderStation,
    renderMap,
    showJumpFlash,
  };
}
