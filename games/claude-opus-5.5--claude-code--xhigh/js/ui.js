/* Escape-V — menus and overlays: title, pause/settings/help, targets & map,
 * station (services, shipyard, contracts), interstellar cruise, run end.
 * Every menu works with the mouse, touch, and the baseline keys:
 * ↑/↓ select, ←/→ switch tabs, Enter/Space activate, Esc back, T closes the map. */
(function (EV) {
  'use strict';
  const CFG = EV.CFG;
  const { fmtDist, fmtMoney, fmtSpeed, TAU, clamp } = EV.U;
  const U = EV.Upgrades;
  const S = EV.Story;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const HELP_HTML = `
  <div class="help">
    <table>
      <tr><th>Action</th><th>Keyboard</th><th>Touch</th></tr>
      <tr><td>Turn left / right</td><td>← / → (hold)</td><td>⟲ ⟳ (left thumb)</td></tr>
      <tr><td>Point prograde / retrograde</td><td>↑ / ↓ (hold)</td><td>▲ PRO / ▼ RETRO</td></tr>
      <tr><td>Main engine</td><td>Space (hold)</td><td>ENGINE (right thumb)</td></tr>
      <tr><td>Stabilizer on / off</td><td>S</td><td>STAB</td></tr>
      <tr><td>Time warp</td><td>W (hold)</td><td>WARP (hold)</td></tr>
      <tr><td>Zoom out / in</td><td>- / = (hold), mouse wheel</td><td>pinch</td></tr>
      <tr><td>Next mission target</td><td>Tab</td><td>NEXT</td></tr>
      <tr><td>Targets menu and map</td><td>T</td><td>MAP</td></tr>
      <tr><td>Show the star system</td><td>V (hold)</td><td>SYS (hold)</td></tr>
      <tr><td>Open the station when landed</td><td>Enter</td><td>DOCK</td></tr>
      <tr><td>Pause, settings, help</td><td>Esc</td><td>❚❚</td></tr>
      <tr><td>Autopilot (flight computer upgrade)</td><td>A</td><td>AUTO</td></tr>
      <tr><td>Skip dialogue · mute</td><td>X · M</td><td>tap the dialogue</td></tr>
    </table>
    <h4>Reading the guidance</h4>
    <ul>
      <li><b class="c-pri">Cyan</b> — your path if you do nothing, relative to the star, with time marks.</li>
      <li><b class="c-sec">Amber</b> — the same path relative to the body pulling hardest (dashed ring = its sphere of influence), with periapsis (Pe) and apoapsis (Ap).</li>
      <li><b class="c-enc">Pale gold</b> — an upcoming moon or planet encounter, drawn around a ghost of the body where it will be.</li>
      <li><b class="c-tgt">Magenta</b> — your target: brackets, distance, closing speed (▼ closing, ▲ opening), closest approach.</li>
      <li><b class="c-ok">✕ green</b> / <b class="c-warn">amber</b> / <b class="c-bad">red</b> — predicted touchdown: safe, rough, fatal. "BURN IN …" tells you when to start braking.</li>
      <li>Ring around the ship: white tick = heading, ⊕ circle = prograde, ⊗ = retrograde, magenta arrow = target.</li>
      <li>Mass: ●●○○○ pips under each name (log scale). Orange dashed ring = stellar heat; violet = radiation.</li>
    </ul>
    <h4>Flying tips</h4>
    <ul>
      <li>Land slower than ${CFG.LANDING.safeSpeed} m/s and within ${CFG.LANDING.safeTilt}° of upright. Taps of the engine give gentle thrust; the power ramps up while held.</li>
      <li>To orbit: climb, then point sideways (prograde) and burn until the amber path closes around the planet.</li>
      <li>To reach a moon: burn prograde in orbit until the amber path touches the moon's orbit as the moon arrives there.</li>
      <li>Leaving a system: pick a star system in the map, then reach the required v∞ heading into the magenta cone, outside every planet's sphere.</li>
      <li>Out of fuel? The map (T) can call a fuel drone. Broke? Sell upgrades at any station.</li>
    </ul>
  </div>`;

  class UI {
    constructor(app) {
      this.app = app;
      this.open = null;
      this.sel = 0;
      this.tab = 0;
      this.root = $('overlay');
      this.box = $('overlay-box');
      this.root.addEventListener('pointerdown', (e) => { if (e.target === this.root && this.open && this.open !== 'title' && this.open !== 'end') this.back(); });
    }

    get game() { return this.app.game; }
    isOpen(n) { return this.open === n; }
    isBlocking() { return this.open !== null; }
    mapWantsSystemView() { return false; }

    closeAll() {
      this.onSelect = null;
      this.tabs = null;
      this.open = null;
      this.root.className = '';
      this.box.innerHTML = '';
      this.app.input.menuHandler = null;
      this.app.input.releaseAll();
    }

    show(name, html, cls) {
      this.onSelect = null;
      this.tabs = null;
      this.open = name;
      this.root.className = `show ${cls || name}`;
      this.box.innerHTML = html;
      this.sel = 0;
      this.openedAt = performance.now();
      this.app.input.menuHandler = (code, e) => this.key(code, e);
      this.app.input.releaseAll();
      this.bindNav();
    }

    bindNav() {
      const items = this.navItems();
      for (const el of items) {
        if (el._bound) continue;
        el._bound = true;
        el.addEventListener('pointerenter', () => { if (!this.app.input.usingTouch) this.select(this.navItems().indexOf(el), false); });
        el.addEventListener('click', (e) => {
          e.preventDefault();
          // the tap that opened this screen must not also press whatever is now under the finger
          if (this.ghostClick()) return;
          this.select(this.navItems().indexOf(el), false); this.activate(el);
        });
      }
      this.box.querySelectorAll('[data-tab]').forEach((el) => {
        if (el._bound) return;
        el._bound = true;
        el.addEventListener('click', () => { if (!this.ghostClick()) this.setTab(Number(el.dataset.tab)); });
      });
      this.select(this.sel, false);
    }

    ghostClick() { return performance.now() - (this.openedAt || 0) < 400; }

    navItems() { return [...this.box.querySelectorAll('.nav:not(.disabled)')]; }

    select(i, scroll) {
      const items = this.navItems();
      if (!items.length) return;
      this.sel = (i + items.length) % items.length;
      items.forEach((el, j) => el.classList.toggle('sel', j === this.sel));
      if (scroll !== false) items[this.sel].scrollIntoView({ block: 'nearest' });
      if (this.onSelect) this.onSelect(items[this.sel]);
    }

    activate(el) {
      if (!el || el.classList.contains('disabled')) return;
      const fn = el._act;
      if (fn) { this.app.audio.beep(600, 0.04); fn(); }
    }

    key(code, e) {
      if (code === 'ArrowDown' || (code === 'Tab' && !e.shiftKey)) { this.select(this.sel + 1); return true; }
      if (code === 'ArrowUp' || (code === 'Tab' && e.shiftKey)) { this.select(this.sel - 1); return true; }
      if (code === 'ArrowLeft') { this.setTab(this.tab - 1); return true; }
      if (code === 'ArrowRight') { this.setTab(this.tab + 1); return true; }
      if (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') {
        // a new run starts only from a click/tap on the run-end button, never from a key
        if (this.open !== 'end' && !e.repeat) this.activate(this.navItems()[this.sel]);
        return true;
      }
      if (code === 'Escape') { this.back(); return true; }
      if (code === 'KeyT' && this.open === 'map') { this.back(); return true; }
      if (code === 'KeyM') { this.app.toggleSetting('sound'); return true; }
      return true;
    }

    back() {
      if (this.open === 'title' || this.open === 'end') return;
      if (this.open === 'cruise') { this.game.finishCruise(); return; }
      this.closeAll();
    }

    setTab(t) {
      if (!this.tabs) return;
      const n = this.tabs.length;
      this.tab = (t + n) % n;
      this.tabs[this.tab]();
    }

    /** Builds an actionable list row. */
    navRow(html, act, cls) {
      return { html, act, cls };
    }

    renderRows(container, rows) {
      container.innerHTML = '';
      for (const r of rows) {
        if (r.header) { const h = document.createElement('div'); h.className = 'section'; h.textContent = r.header; container.appendChild(h); continue; }
        const d = document.createElement('div');
        const info = (r.cls || '').includes('info');
        d.className = `row ${info ? '' : 'nav'} ${r.cls || ''}`;
        d.innerHTML = r.html;
        d._act = r.act;
        d._preview = r.preview;
        d._isCurrent = !!r.cur;
        container.appendChild(d);
      }
    }

    // ================================================================ title
    openTitle() {
      const best = Math.round(this.app.game.best);
      this.show('title', `
        <div class="title-art">ESCAPE<span>-V</span></div>
        <div class="tagline">A small rocket. A fast, tiny universe. Real gravity.</div>
        <div class="row nav big primary" id="launch">▶ Launch new run</div>
        ${best > 0 ? `<div class="best">Best score ${best.toLocaleString('en-US')}</div>` : ''}
        <div class="title-help">
          <div><b>Desktop</b> · Space engine · ←/→ turn · ↑ prograde · ↓ retrograde · W warp · T map · Esc help</div>
          <div><b>Phone</b> · hold ENGINE (right thumb) · turn and point with the left thumb · pinch to zoom</div>
        </div>`);
      $('launch')._act = () => { this.app.audio.start(); this.closeAll(); this.app.game.newRun(); };
    }

    // ================================================================ pause
    openPause() {
      const st = this.app.settings;
      const g = this.game;
      this.show('pause', `
        <h2>Paused</h2>
        <div class="cols">
          <div class="col menu">
            <div class="row nav" id="p-resume">▶ Resume</div>
            <div class="row nav" id="p-sound">Sound: <b>${st.sound ? 'ON' : 'OFF'}</b></div>
            <div class="row nav" id="p-music">Music: <b>${st.music ? 'ON' : 'OFF'}</b></div>
            <div class="row nav" id="p-dlg">Story dialogue: <b>${st.dialogue ? 'ON' : 'OFF'}</b></div>
            <div class="row nav" id="p-abandon">✕ Abandon run</div>
            <div class="stats">${esc(g.sys.name)} · depth ${g.sysDesc.depth.toFixed(1)} ly · seed ${g.runSeed}</div>
          </div>
          <div class="col">${HELP_HTML}</div>
        </div>`);
      $('p-resume')._act = () => this.closeAll();
      $('p-sound')._act = () => { this.app.toggleSetting('sound'); this.openPause(); this.select(1); };
      $('p-music')._act = () => { this.app.toggleSetting('music'); this.openPause(); this.select(2); };
      $('p-dlg')._act = () => { this.app.toggleSetting('dialogue'); this.openPause(); this.select(3); };
      $('p-abandon')._act = () => {
        const el = $('p-abandon');
        if (el.dataset.confirm) { this.closeAll(); g.sim.die('Run abandoned'); g.deadTime = 2.5; }
        else { el.dataset.confirm = '1'; el.innerHTML = '✕ <b>Really abandon?</b> Press again'; }
      };
    }

    // ================================================================ map
    openMap() {
      const g = this.game;
      this.show('map', `
        <div class="map-head"><h2>Targets &amp; map · ${esc(g.sys.name)}</h2><div class="close nav" id="m-close">✕</div></div>
        <div class="map-body">
          <canvas id="mapc"></canvas>
          <div class="list" id="m-list"></div>
        </div>
        <div class="foot"><span class="k">↑/↓ select · Enter set target or accept · T/Esc close</span><span class="t">tap a row to set it as target or accept it · ✕ closes</span></div>`);
      $('m-close')._act = () => this.closeAll();
      const rows = this.mapRows();
      this.renderRows($('m-list'), rows);
      this.onSelect = (el) => this.drawMap($('mapc'), el._preview);
      this.bindNav();
      // start on the current target if it's listed
      const items = this.navItems();
      const cur = items.findIndex((el) => el._isCurrent);
      this.select(cur >= 0 ? cur : 1, true);
    }

    mapRows() {
      const g = this.game, sys = g.sys, ms = g.missions;
      const rows = [];
      const dist = (spec) => {
        const r = g.resolveTarget(spec);
        return r && r.x !== undefined ? fmtDist(Math.hypot(r.x - g.shipX, r.y - g.shipY)) : '';
      };
      const setT = (spec, src, label) => () => { g.setTarget(spec, src); g.msg(`Target: ${label}`, 'target'); this.closeAll(); };
      const isCur = (spec) => g.target && spec && JSON.stringify(g.target) === JSON.stringify(spec);
      // missions
      rows.push({ header: 'Missions' });
      for (const m of ms.active) {
        const spec = ms.targetOf(m);
        const st = m.stages[m.stage];
        rows.push({
          html: `<span class="tag ${m.main ? 'main' : 'side'}">${m.main ? 'MAIN' : 'JOB'}</span><span class="name">${esc(m.title)}</span><span class="meta">${esc(st ? st.text : '')}</span><span class="right">${spec && spec.kind === 'system' ? '' : dist(spec)} · ₵${m.reward}</span>`,
          act: setT(spec, m.id, m.title), preview: { spec, mission: m },
        });
        rows[rows.length - 1].cur = isCur(spec);
      }
      if (ms.radio.length) {
        rows.push({ header: 'Radio contracts' });
        for (const m of ms.radio) {
          const spec = ms.targetOf(m);
          rows.push({ html: `<span class="tag radio">OFFER</span><span class="name">${esc(m.title)}</span><span class="meta">${esc(m.brief)}</span><span class="right">${dist(spec)} · ₵${m.reward} · accept</span>`,
            act: () => { if (ms.accept(m)) this.closeAll(); }, preview: { spec } });
        }
      }
      if (g.ship.fuel < g.ship.stats.fuelCap * 0.15 && !g.drone) {
        rows.push({ header: 'Emergency' });
        rows.push({ html: `<span class="tag bad">SOS</span><span class="name">Call a fuel drone</span><span class="meta">Delivers ${CFG.ECON.droneFuel} t anywhere. Can put you in debt.</span><span class="right">₵${g.droneCost()}</span>`,
          act: () => { g.callDrone(); this.closeAll(); }, preview: {} });
      }
      rows.push({ header: 'Stations' });
      sys.stations.forEach((st, si) => {
        const spec = { kind: 'station', station: si };
        const b = sys.bodies[st.body];
        const svc = [`fuel ₵${st.fuelPrice}/t`, st.repair ? 'repair' : '', st.shipyard ? 'shipyard' : '', 'contracts'].filter(Boolean).join(' · ');
        rows.push({ html: `<span class="tag st">PORT</span><span class="name">${esc(st.name)}</span><span class="meta">on ${esc(b.name)} · ${svc}</span><span class="right">${dist(spec)}</span>`,
          act: setT(spec, null, st.name), preview: { spec }, cur: isCur(spec) });
      });
      rows.push({ header: 'Worlds' });
      for (const b of sys.bodies) {
        const spec = { kind: 'body', body: b.i };
        const haz = [b.hot ? 'hot' : '', b.radBelt ? 'radiation' : '', b.gas ? 'no surface' : '', b.kind === 'star' ? `heat ${fmtDist(b.heatR)}` : ''].filter(Boolean).join(', ');
        rows.push({
          html: `<span class="tag ${b.kind}">${b.kind.toUpperCase()}</span><span class="name">${esc(b.name)} <span class="pips">${EV.Render.massPips(b.mu)}</span></span><span class="meta">${esc(b.label)} · g ${b.g.toFixed(1)} · ${EV.U.fmtMass(b.mu / CFG.G)}${haz ? ' · ' + haz : ''}${b.stations.length ? ' · station' : ''}</span><span class="right">${dist(spec)}</span>`,
          act: setT(spec, null, b.name), preview: { spec }, cur: isCur(spec),
        });
      }
      rows.push({ header: `Star systems (cruise range ${g.jumpRange().toFixed(1)} ly)` });
      const nb = g.galaxy.neighbors(g.sysDesc, g.jumpRange() + 1.2);
      const main = ms.main;
      const mainKey = main && main.stages[main.stage] && main.stages[main.stage].type === 'jump' ? main.stages[main.stage].target.key : null;
      for (const q of nb.slice(0, 14)) {
        const d = q.desc;
        const spec = { kind: 'system', key: d.key, name: d.name };
        const inRange = q.dist <= g.jumpRange();
        const known = g.ship.stats.scanner || g.visited.has(d.key) || q.dist < 1.6;
        const type = EV.Universe.STAR_TYPES[d.type].label;
        rows.push({
          html: `<span class="tag sys">${d.key === mainKey ? 'SIGNAL' : 'STAR'}</span><span class="name">${esc(d.name)}${g.visited.has(d.key) ? ' ✓' : ''}</span><span class="meta">${type} · danger ${'▲'.repeat(d.danger)}${known ? '' : ' · unscanned'} · need v∞ ${Math.round(g.vinfRequired(q.dist))} m/s${inRange ? '' : ' · out of range'}</span><span class="right">${q.dist.toFixed(1)} ly</span>`,
          act: inRange ? setT(spec, mainKey === d.key && main ? main.id : null, d.name) : () => g.msg('Out of cruise range. A long-range scanner extends it.', 'warn'),
          preview: { system: d }, cls: inRange ? '' : 'dim', cur: isCur(spec),
        });
      }
      for (const r of rows) if (r.cur) r.html = r.html.replace('<span class="name">', '<span class="name">▸ ');
      return rows.map((r) => (r.header ? r : Object.assign(r, { act: r.act })));
    }

    /** Draws the system map (or the local star map) with a highlighted entry. */
    drawMap(canvas, pv) {
      if (!canvas) return;
      const g = this.game;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const W = canvas.clientWidth, Hh = canvas.clientHeight;
      if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(Hh * dpr); }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#04070d';
      ctx.fillRect(0, 0, W, Hh);
      pv = pv || {};
      if (pv.system) return this.drawStarMap(ctx, W, Hh, pv.system);
      const sys = g.sys, P = g.P;
      const cx = W / 2, cy = Hh / 2;
      // square-root radial scale: inner worlds get room, the system edge still fits
      const Rpx = Math.min(W, Hh) / 2.1, E = sys.edgeR;
      const f = (r) => Rpx * Math.sqrt(r / E);
      const Mx = (x, y) => { const r = Math.hypot(x, y); return r < 1e-6 ? cx : cx + x * f(r) / r; };
      const My = (x, y) => { const r = Math.hypot(x, y); return r < 1e-6 ? cy : cy - y * f(r) / r; };
      // planet systems are drawn locally magnified around their mapped centre
      const kLocal = (i) => { const r = Math.max(1, Math.hypot(P.x[i], P.y[i])); return 0.9 * f(r) / r; };
      const local = sys.planets.map((i) => ({ i, k: kLocal(i), soi: sys.bodies[i].soi, mx: Mx(P.x[i], P.y[i]), my: My(P.x[i], P.y[i]) }));
      const pt = (x, y) => {
        let ox = Mx(x, y), oy = My(x, y);
        for (const L of local) {
          const dx = x - P.x[L.i], dy = y - P.y[L.i];
          const d = Math.hypot(dx, dy);
          if (d >= L.soi) continue;
          const w = EV.U.smoothstep(L.soi, 0.75 * L.soi, d);
          ox = w * (L.mx + dx * L.k) + (1 - w) * ox;
          oy = w * (L.my - dy * L.k) + (1 - w) * oy;
          break;
        }
        return [ox, oy];
      };
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(150,180,255,0.2)'; ctx.setLineDash([3, 6]);
      ctx.beginPath(); ctx.arc(cx, cy, f(E), 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      for (const belt of sys.belts) { ctx.strokeStyle = 'rgba(180,170,150,0.25)'; ctx.lineWidth = Math.max(1, f(belt.r2) - f(belt.r1)); ctx.beginPath(); ctx.arc(cx, cy, f((belt.r1 + belt.r2) / 2), 0, TAU); ctx.stroke(); }
      ctx.lineWidth = 1;
      for (const b of sys.bodies) {
        if (!(b.dist > 0)) continue;
        ctx.strokeStyle = 'rgba(140,170,215,0.22)';
        ctx.beginPath();
        if (b.kind === 'moon') { const L = local.find((q) => q.i === b.parent); ctx.arc(L.mx, L.my, b.dist * L.k, 0, TAU); }
        else if (b.kind === 'planet') ctx.arc(cx, cy, f(b.dist), 0, TAU);
        else { const [x, y] = pt(P.x[b.i], P.y[b.i]); ctx.arc(cx, cy, Math.hypot(x - cx, y - cy), 0, TAU); }
        ctx.stroke();
      }
      for (const i of sys.stars) { const b = sys.bodies[i]; const [x, y] = pt(P.x[i], P.y[i]); ctx.strokeStyle = 'rgba(255,140,60,0.5)'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(x, y, Math.max(8, f(b.heatR) * 0.8), 0, TAU); ctx.stroke(); ctx.setLineDash([]); }
      // predicted path
      const pred = g.sim.pred;
      if (pred.len > 1) {
        ctx.strokeStyle = 'rgba(95,212,255,0.8)'; ctx.beginPath();
        for (let k = pred.n0; k <= pred.lastStep; k += 4) { const i = k % pred.cap; const [x, y] = pt(pred.px[i], pred.py[i]); if (k === pred.n0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
        ctx.stroke();
      }
      ctx.font = `11px ${EV.Render.FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      const labels = [];
      for (const b of sys.bodies) {
        const [x, y] = pt(P.x[b.i], P.y[b.i]);
        const r = b.kind === 'star' ? 5 : b.kind === 'moon' ? 1.8 : clamp(b.R / 70, 2.5, 6);
        ctx.fillStyle = b.kind === 'star' ? b.colors[0] : b.colors[2];
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
        for (const si of b.stations) { void si; ctx.fillStyle = '#9fe8ff'; ctx.fillRect(x + r + 1, y - r - 4, 3, 3); }
        labels.push({ text: b.name, x, y: y + r + 3, pri: b.kind === 'planet' ? 2 : b.kind === 'star' ? 1 : 0, col: 'rgba(210,225,250,0.8)' });
      }
      // ship
      const [shx, shy] = pt(g.shipX, g.shipY);
      EV.Render.drawShipMarker(ctx, shx, shy, g.shipAngle, '#ffffff');
      // highlight
      const r = pv.spec ? g.resolveTarget(pv.spec) : null;
      const placed = [];
      if (r && r.x !== undefined) {
        const [x, y] = pt(r.x, r.y);
        const rr = 9;
        ctx.strokeStyle = EV.Render.COL.target; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x, y, rr, 0, TAU); ctx.stroke();
        ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(shx, shy); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]);
        // name above the ring, on a dark plate
        ctx.textBaseline = 'bottom';
        const tw = ctx.measureText(r.name).width;
        ctx.fillStyle = 'rgba(4,7,13,0.9)';
        ctx.fillRect(x - tw / 2 - 3, y - rr - 17, tw + 6, 15);
        ctx.fillStyle = EV.Render.COL.target;
        ctx.fillText(r.name, x, y - rr - 3);
        ctx.textBaseline = 'top';
        placed.push({ x0: x - tw / 2 - 3, x1: x + tw / 2 + 3, y0: y - rr - 17, y1: y + rr });
      }
      // body labels, most important first, skipping any that would overlap
      labels.sort((a, b) => b.pri - a.pri);
      for (const L of labels) {
        const tw = ctx.measureText(L.text).width;
        const box = { x0: L.x - tw / 2 - 2, x1: L.x + tw / 2 + 2, y0: L.y - 1, y1: L.y + 13 };
        if (placed.some((q) => box.x0 < q.x1 && box.x1 > q.x0 && box.y0 < q.y1 && box.y1 > q.y0)) continue;
        placed.push(box);
        ctx.fillStyle = L.col;
        ctx.fillText(L.text, L.x, L.y);
      }
      if (r && r.isSystem) this.drawStarMap(ctx, W, Hh, r.desc);
    }

    drawStarMap(ctx, W, Hh, sel) {
      const g = this.game;
      const here = g.sysDesc;
      const range = g.jumpRange();
      const s = Math.min(W, Hh) / (2 * (range + 1.4));
      const cx = W / 2, cy = Hh / 2;
      const X = (x) => cx + (x - here.x) * s, Y = (y) => cy - (y - here.y) * s;
      ctx.fillStyle = '#04070d'; ctx.fillRect(0, 0, W, Hh);
      ctx.strokeStyle = 'rgba(232,146,255,0.35)'; ctx.setLineDash([4, 6]);
      ctx.beginPath(); ctx.arc(cx, cy, range * s, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      // direction home
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(X(0), Y(0)); ctx.stroke();
      ctx.font = `11px ${EV.Render.FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      const nb = g.galaxy.neighbors(here, range + 1.4);
      for (const q of [{ desc: here, dist: 0 }, ...nb]) {
        const d = q.desc;
        const x = X(d.x), y = Y(d.y);
        const T = EV.Universe.STAR_TYPES[d.type];
        ctx.fillStyle = T.glow;
        ctx.globalAlpha = q.dist <= range ? 1 : 0.4;
        ctx.beginPath(); ctx.arc(x, y, d === here ? 6 : 4, 0, TAU); ctx.fill();
        ctx.fillStyle = d === here ? '#ffffff' : 'rgba(210,225,250,0.85)';
        ctx.fillText((d.name || 'Home') + (g.visited.has(d.key) && d !== here ? ' ✓' : ''), x, y + 7);
        ctx.globalAlpha = 1;
        if (sel && d.key === sel.key) {
          ctx.strokeStyle = EV.Render.COL.target; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(x, y, 11, 0, TAU); ctx.stroke(); ctx.lineWidth = 1;
          ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]);
        }
      }
      ctx.fillStyle = 'rgba(210,225,250,0.6)'; ctx.textAlign = 'left';
      ctx.fillText(`you are here · ${here.depth.toFixed(1)} ly from home · dashed ring: cruise range`, 8, 8);
    }

    // ================================================================ station
    openStation(si) {
      const g = this.game, sys = g.sys;
      const st = sys.stations[si];
      this.stationIdx = si;
      const greet = S.GREET[st.keeper.mood];
      this.show('station', `
        <div class="map-head"><h2>${esc(st.name)} <span class="sub">on ${esc(sys.bodies[st.body].name)}</span></h2><div class="close nav" id="s-close">✕</div></div>
        <div class="keeper"><b>${esc(st.keeper.name)}</b>: “${esc(greet[(si + g.stats.landings) % greet.length])}”</div>
        <div class="tabs"><span data-tab="0">SERVICES</span><span data-tab="1">SHIPYARD</span><span data-tab="2">CONTRACTS</span></div>
        <div class="tabbody" id="s-body"></div>
        <div class="foot"><span class="k">←/→ tabs · ↑/↓ select · Enter buy/accept · Esc launch</span><span class="t">tap a row to buy or accept · ✕ back to the ship</span></div>`);
      $('s-close')._act = () => this.closeAll();
      this.tabs = [() => this.stationServices(), () => this.stationShipyard(), () => this.stationContracts()];
      this.setTab(0);
    }

    markTab() { this.box.querySelectorAll('[data-tab]').forEach((el) => el.classList.toggle('on', Number(el.dataset.tab) === this.tab)); }

    shipSummary(extraInstalled, removeId) {
      const g = this.game, ship = g.ship;
      const b = g.sys.bodies[g.sys.stations[this.stationIdx].body];
      let inst = ship.installed.slice();
      if (extraInstalled) inst.push(extraInstalled);
      if (removeId) inst.splice(inst.indexOf(removeId), 1);
      const s = U.computeStats(inst);
      const fuel = Math.min(ship.fuel, s.fuelCap);
      const dry = s.dryMass + ship.cargo;
      const dv = s.ve * Math.log((dry + fuel) / dry);
      const dvFull = s.ve * Math.log((dry + s.fuelCap) / dry);
      const twr = s.thrust / ((dry + s.fuelCap) * b.g);
      return { dv, dvFull, twr, mass: dry + fuel, hull: s.hullMax, s };
    }

    statsLine(sum, base) {
      const d = (a, b, f) => (base ? `${f(b)} → <b>${f(a)}</b>` : `<b>${f(a)}</b>`);
      return `Δv (full tank) ${d(sum.dvFull, base && base.dvFull, (v) => Math.round(v) + ' m/s')} · TWR here ${d(sum.twr, base && base.twr, (v) => v.toFixed(2))} · hull ${d(sum.hull, base && base.hull, (v) => v)}`;
    }

    stationServices() {
      const g = this.game, ship = g.ship, st = g.sys.stations[this.stationIdx];
      this.markTab();
      const need = ship.stats.fuelCap - ship.fuel;
      const fillCost = Math.ceil(need * st.fuelPrice);
      const hullNeed = ship.stats.hullMax - ship.hull;
      const repCost = Math.ceil(hullNeed * st.repairPrice);
      const sum = this.shipSummary();
      const rows = [
        { header: `Ship · ${fmtMoney(g.money)}` },
        { html: `<span class="meta wide">${this.statsLine(sum)} · mass ${sum.mass.toFixed(1)} t</span>`, cls: 'info', act: null },
        { header: `Fuel ${ship.fuel.toFixed(2)} / ${ship.stats.fuelCap.toFixed(1)} t · ₵${st.fuelPrice}/t` },
        { html: `<span class="name">Fill the tank</span><span class="right">${need < 0.005 ? 'full' : '₵' + fillCost}</span>`, act: () => this.buyFuel(need), cls: need < 0.005 ? 'disabled' : '' },
        { html: `<span class="name">Buy 0.5 t</span><span class="right">₵${Math.ceil(0.5 * st.fuelPrice)}</span>`, act: () => this.buyFuel(0.5), cls: need < 0.005 ? 'disabled' : '' },
        { header: `Hull ${Math.ceil(ship.hull)} / ${ship.stats.hullMax}${st.repair ? ` · ₵${st.repairPrice}/pt` : ' · no repair crew here'}` },
      ];
      if (st.repair) rows.push({ html: `<span class="name">Repair everything</span><span class="right">${hullNeed < 0.5 ? 'intact' : '₵' + repCost}</span>`, act: () => this.repair(), cls: hullNeed < 0.5 ? 'disabled' : '' });
      rows.push({ header: 'Leave' });
      rows.push({ html: '<span class="name">▲ Back to the ship</span>', act: () => this.closeAll() });
      this.renderRows($('s-body'), rows);
      this.bindNav();
    }

    buyFuel(t) {
      const g = this.game, ship = g.ship, st = g.sys.stations[this.stationIdx];
      let amount = Math.min(t, ship.stats.fuelCap - ship.fuel);
      let cost = Math.ceil(amount * st.fuelPrice);
      const cash = Math.max(0, Math.floor(g.money));
      if (cost > cash) { cost = cash; amount = cash / st.fuelPrice; }
      if (amount <= 0.001) { g.msg(g.money < 1 ? 'No credits. Sell an upgrade in the shipyard tab.' : 'Tank is full.', 'warn'); return; }
      ship.fuel = Math.min(ship.stats.fuelCap, ship.fuel + amount);
      g.spend(cost);
      g.msg(`Bought ${amount.toFixed(2)} t of fuel (₵${cost})`, 'info');
      const sel = this.sel; this.stationServices(); this.select(sel);
    }

    repair() {
      const g = this.game, ship = g.ship, st = g.sys.stations[this.stationIdx];
      let pts = ship.stats.hullMax - ship.hull;
      let cost = Math.ceil(pts * st.repairPrice);
      const cash = Math.max(0, Math.floor(g.money));
      if (cost > cash) { cost = cash; pts = cash / st.repairPrice; }
      if (pts <= 0.5) { g.msg('No credits for repairs. Sell an upgrade?', 'warn'); return; }
      ship.hull = Math.min(ship.stats.hullMax, ship.hull + pts);
      g.spend(cost);
      g.msg(`Repaired ${Math.round(pts)} hull (₵${cost})`, 'info');
      const sel = this.sel; this.stationServices(); this.select(sel);
    }

    stationShipyard() {
      const g = this.game, ship = g.ship, st = g.sys.stations[this.stationIdx];
      this.markTab();
      const base = this.shipSummary();
      const rows = [{ header: st.shipyard ? `Shipyard · ${fmtMoney(g.money)}` : `No shipyard here · scrap dealer only · ${fmtMoney(g.money)}` }];
      if (st.shipyard) {
        for (const id of st.shop) {
          const u = U.BY_ID[id];
          const why = U.blocker(ship.installed, id, g.money);
          const sum = why === 'Installed' ? null : this.shipSummary(id);
          rows.push({
            html: `<span class="tag up">${u.icon}</span><span class="name">${esc(u.name)} <span class="dim">+${u.mass} t</span></span><span class="meta">${esc(u.desc)}${sum ? '<br>' + this.statsLine(sum, base) : ''}</span><span class="right">${why ? esc(why) : '₵' + u.price}</span>`,
            act: why ? null : () => this.buy(id), cls: why ? 'blocked' : '',
          });
        }
      }
      rows.push({ header: 'Installed · sell for half price' });
      const counted = new Set();
      if (!ship.installed.length) rows.push({ html: '<span class="meta">Nothing installed yet.</span>', cls: 'info' });
      for (const id of ship.installed) {
        if (counted.has(id)) continue;
        counted.add(id);
        const u = U.BY_ID[id];
        const n = U.count(ship.installed, id);
        const dependent = U.LIST.some((v) => v.req === id && ship.installed.includes(v.id));
        rows.push({ html: `<span class="tag up">${u.icon}</span><span class="name">${esc(u.name)}${n > 1 ? ' ×' + n : ''}</span><span class="meta">${dependent ? 'remove the upgrade that needs it first' : this.statsLine(this.shipSummary(null, id), base)}</span><span class="right">${dependent ? '' : 'sell ₵' + Math.round(u.price * CFG.ECON.sellFactor)}</span>`,
          act: dependent ? null : () => this.sell(id), cls: dependent ? 'blocked' : '' });
      }
      this.renderRows($('s-body'), rows);
      this.bindNav();
    }

    buy(id) {
      const g = this.game, u = U.BY_ID[id];
      if (U.blocker(g.ship.installed, id, g.money)) return;
      g.spend(u.price);
      g.ship.refit([...g.ship.installed, id]);
      if (id === 'tank') g.ship.fuel = g.ship.fuel; // new capacity starts empty
      g.msg(`Installed ${u.name}`, 'ok');
      g.audio.chime(false);
      const sel = this.sel; this.stationShipyard(); this.select(sel);
    }

    sell(id) {
      const g = this.game, u = U.BY_ID[id];
      const inst = g.ship.installed.slice();
      inst.splice(inst.indexOf(id), 1);
      g.ship.refit(inst);
      const price = Math.round(u.price * CFG.ECON.sellFactor);
      g.money += price;
      g.msg(`Sold ${u.name} for ₵${price}`, 'info');
      const sel = this.sel; this.stationShipyard(); this.select(sel);
    }

    stationContracts() {
      const g = this.game, ms = g.missions;
      this.markTab();
      const offers = ms.offersAt(this.stationIdx);
      const body = $('s-body');
      body.innerHTML = '<div class="contracts"><canvas id="s-map"></canvas><div class="list" id="s-list"></div></div>';
      const rows = [{ header: 'Contracts on offer' }];
      for (const m of offers) {
        const spec = ms.targetOf(m);
        const r = g.resolveTarget(spec);
        const d = r && r.x !== undefined ? fmtDist(Math.hypot(r.x - g.shipX, r.y - g.shipY)) : '';
        const tags = m.tags && m.tags.length ? ` · ⚠ ${m.tags.join(', ')}` : '';
        rows.push({ html: `<span class="tag side">JOB</span><span class="name">${esc(m.title)}</span><span class="meta">${esc(m.brief)}<br>${d} away${m.dv ? ` · ~${Math.round(m.dv)} m/s Δv` : ''}${m.cargo ? ` · ${m.cargo} t cargo` : ''}${tags} · from ${esc(m.giver)}</span><span class="right">₵${m.reward}<br>accept</span>`,
          act: () => { if (ms.accept(m)) { const sel = this.sel; this.stationContracts(); this.select(sel); } }, preview: { spec } });
      }
      const side = ms.active.filter((m) => !m.main);
      if (side.length) {
        rows.push({ header: 'Your contracts' });
        for (const m of side) rows.push({ html: `<span class="tag side">ACTIVE</span><span class="name">${esc(m.title)}</span><span class="meta">${esc(m.stages[m.stage].text)}</span><span class="right">abandon</span>`, act: () => { ms.abandon(m); this.stationContracts(); }, preview: { spec: ms.targetOf(m) } });
      }
      this.renderRows($('s-list'), rows);
      this.onSelect = (el) => this.drawMap($('s-map'), el._preview);
      this.bindNav();
    }

    // ================================================================ cruise
    showCruise(c) {
      const myr = (c.ly * 9.46e15) / c.vinf / 3.156e7 / 1e6;   // honest coasting time, in millions of years
      const log = S.MOTH.arrival[Math.floor(Math.random() * S.MOTH.arrival.length)];
      this.show('cruise', `
        <div class="cruise-k">INTERSTELLAR CRUISE</div>
        <div class="cruise-t">${esc(c.from.name || 'Home')} → ${esc(c.to.name)}</div>
        <div class="cruise-s">${c.ly.toFixed(2)} ly · v∞ ${Math.round(c.vinf)} m/s · honestly ${myr.toFixed(1)} million years of coasting · MOTH logs it as “a nap”</div>
        <div class="cruise-s dim">${esc(EV.Universe.STAR_TYPES[c.to.type].label)} · danger ${'▲'.repeat(c.to.danger)}</div>
        <div class="cruise-q">“${esc(log)}”</div>
        <div class="row nav" id="c-skip">Skip ▸</div>`, 'cruise');
      $('c-skip')._act = () => this.game.finishCruise();
    }

    hideCruise() { if (this.open === 'cruise') this.closeAll(); }

    // ================================================================ end
    openEnd() {
      const g = this.game;
      const st = g.stats;
      const newBest = g.earned >= g.best && g.earned > 0;
      this.show('end', `
        <h2 class="lost">SHIP LOST</h2>
        <div class="cause">${esc(g.deathCause || 'Unknown')}</div>
        <div class="score">SCORE <b>${Math.round(g.earned).toLocaleString('en-US')}</b>${newBest ? ' <span class="newbest">NEW BEST</span>' : ''}</div>
        <div class="best">Best ${Math.round(g.best).toLocaleString('en-US')}</div>
        <table class="endstats">
          <tr><td>Missions completed</td><td>${st.missions}</td></tr>
          <tr><td>Vela relays found</td><td>${st.relays}</td></tr>
          <tr><td>Star systems visited</td><td>${st.systems}</td></tr>
          <tr><td>Farthest from home</td><td>${st.maxDepth.toFixed(1)} ly</td></tr>
          <tr><td>Landings</td><td>${st.landings}</td></tr>
          <tr><td>Gravity assists</td><td>${st.assists}</td></tr>
          <tr><td>Flight time</td><td>${EV.U.fmtTime(st.time)}</td></tr>
        </table>
        <div class="row nav big primary disabled" id="e-new" role="button">▶ New run</div>
        <div class="foot"><span class="k">click the button to fly again</span><span class="t">tap the button to fly again</span></div>`);
      const btn = $('e-new');
      btn._act = () => { this.closeAll(); g.newRun(); };
      setTimeout(() => { btn.classList.remove('disabled'); this.bindNav(); }, 1200);
    }
  }

  EV.UI = UI;
})(window.EV = window.EV || {});
