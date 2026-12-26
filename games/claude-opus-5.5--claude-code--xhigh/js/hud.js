/* Escape-V — the DOM heads-up display.
 * Top left: flight data. Top centre: objective. Top right: money and score.
 * Bottom: ship condition. Low centre: messages and dialogue.
 * Text is only written when it changes, to keep the DOM cheap. */
(function (EV) {
  'use strict';
  const { fmtDist, fmtSpeed, fmtMoney, fmtTime, clamp } = EV.U;
  const S = EV.Story;
  const $ = (id) => document.getElementById(id);

  class HUD {
    constructor() {
      this.cache = new Map();
      this.el = {};
      for (const id of ['f-spd', 'f-ref', 'f-vs', 'f-hs', 'f-alt', 'f-near', 'f-orb', 'f-warp', 'f-zoom', 'f-time',
        'obj-kind', 'obj-title', 'obj-stage', 'obj-extra', 'obj-keys', 'm-money', 'm-score', 'm-best',
        'g-fuel', 'g-hull', 'g-eng', 'c-stab', 'c-heat', 'c-rad', 'c-cargo', 'c-auto', 'alert', 'messages', 'top', 'shipbar', 'touch', 'hud', 'dmgflash']) this.el[id] = $(id);
      this.queue = [];       // dialogue lines waiting
      this.current = null;   // dialogue line on screen
      this.isPhone = false;
      this.el.messages.addEventListener('pointerdown', (e) => {
        const d = e.target.closest('.dlg');
        if (d) { e.preventDefault(); this.skipDialogue(); }
      });
    }

    set(id, text, cls) {
      const key = id + (cls !== undefined ? '|c' : '');
      const v = cls !== undefined ? text + '§' + cls : text;
      if (this.cache.get(key) === v) return;
      this.cache.set(key, v);
      const el = this.el[id];
      if (!el) return;
      el.textContent = text;
      if (cls !== undefined) el.className = cls;
    }

    gauge(id, frac, text, cls) {
      const el = this.el[id];
      const v = `${Math.round(frac * 200)}|${text}|${cls}`;
      if (this.cache.get(id) === v) return;
      this.cache.set(id, v);
      el.querySelector('i').style.width = `${clamp(frac, 0, 1) * 100}%`;
      el.querySelector('.v').textContent = text;
      el.className = 'gauge ' + (cls || '');
    }

    layout(w, h) {
      this.isPhone = Math.min(w, h) < 600;
      document.body.classList.toggle('phone', this.isPhone);
      document.body.classList.toggle('portrait', h > w);
    }

    /** Free rectangle for the camera between top panels and bottom bars. */
    viewRect() {
      const W = window.innerWidth, Hh = window.innerHeight;
      const top = this.el.top.getBoundingClientRect().bottom;
      let bottom = this.el.shipbar.getBoundingClientRect().top;
      const msgs = this.el.messages.getBoundingClientRect();
      if (msgs.height > 0) bottom = Math.min(bottom, msgs.top + msgs.height * 0.5);
      const y0 = clamp(top + 6, 0, Hh * 0.4);
      this.topBottom = top;
      const y1 = clamp(bottom - 6, Hh * 0.55, Hh);
      return { x0: 0, y0, x1: W, y1 };
    }

    // ---------------------------------------------------------------- messages
    message(text, kind) {
      const box = this.el.messages;
      const div = document.createElement('div');
      div.className = `msg ${kind || 'info'}`;
      div.textContent = text;
      box.appendChild(div);
      const life = 3500 + text.length * 45;
      setTimeout(() => { div.classList.add('out'); setTimeout(() => div.remove(), 600); }, life);
      while (box.querySelectorAll('.msg').length > 4) box.querySelector('.msg').remove();
    }

    dialogue(who, text, opts) {
      this.queue.push({ who, text, opts: opts || {} });
      if (!this.current) this.nextDialogue();
    }

    nextDialogue() {
      if (this.current && this.current.el) {
        const el = this.current.el;
        el.classList.add('out');
        setTimeout(() => el.remove(), 400);
      }
      clearTimeout(this.timer);
      this.current = this.queue.shift() || null;
      if (!this.current) return;
      const c = this.current;
      const who = S.CAST[c.who] || { name: c.who, role: 'station', color: '#cfe3ff', glyph: '●' };
      const el = document.createElement('div');
      el.className = 'dlg';
      el.innerHTML = `<div class="who" style="color:${who.color}"><span class="glyph">${who.glyph}</span> ${who.name}<span class="role">${who.role ? ' · ' + who.role : ''}</span></div><div class="txt"></div><div class="skip">${document.body.classList.contains('touch') ? 'tap to skip' : 'X to skip'}</div>`;
      el.querySelector('.txt').textContent = c.text;
      c.el = el;
      this.el.messages.prepend(el);
      const dur = (c.opts.long ? 6000 : 3200) + c.text.length * 48;
      this.timer = setTimeout(() => this.nextDialogue(), dur);
    }

    skipDialogue() { if (this.current) this.nextDialogue(); }

    clearMessages() {
      this.queue = [];
      clearTimeout(this.timer);
      this.current = null;
      this.el.messages.innerHTML = '';
    }

    flashDamage() {
      const el = this.el.dmgflash;
      el.classList.remove('on');
      void el.offsetWidth;
      el.classList.add('on');
    }

    // ---------------------------------------------------------------- per frame
    update(game, g, A) {
      if (game.state === 'title') return;
      const ship = game.ship, sys = game.sys;
      const st = ship.st;
      // ---- flight data
      const ref = st.dom >= 0 ? sys.bodies[st.dom].name : sys.stars.length > 1 ? `${sys.name} barycentre` : sys.bodies[sys.stars[0]].name;
      this.set('f-spd', fmtSpeed(ship.landed ? 0 : g.domSpeed));
      if (this.lastRef !== undefined && this.lastRef !== ref) {
        // the speed reference changed: make it visible
        const el = this.el['f-ref'];
        el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
      }
      this.lastRef = ref;
      this.set('f-ref', `rel ${ref}`);
      this.set('f-vs', `${g.vSpeed >= 0 ? '+' : ''}${g.vSpeed.toFixed(1)}`);
      this.set('f-hs', `${Math.abs(g.hSpeed).toFixed(1)}`);
      const nb = sys.bodies[game.near];
      this.set('f-alt', ship.landed ? 'LANDED' : fmtDist(game.nearAlt));
      this.set('f-near', `${nb.name}${nb.kind === 'star' ? ' ☀' : ''}`);
      this.set('f-orb', orbitText(game, ship, sys));
      const w = game.warp;
      this.set('f-warp', `${w}×`, w > 1 ? 'v hot' : 'v');
      this.set('f-zoom', game.cam.zoomLabel);
      // ---- objective
      this.objective(game, A);
      // ---- money
      this.set('m-money', fmtMoney(game.money), game.money < 0 ? 'neg' : '');
      this.set('m-score', Math.round(game.earned).toLocaleString('en-US'));
      this.set('m-best', Math.round(Math.max(game.best, game.earned)).toLocaleString('en-US'));
      // ---- ship condition
      const fuelF = ship.fuel / ship.stats.fuelCap;
      this.gauge('g-fuel', fuelF, `${ship.fuel.toFixed(2)} t · Δv ${Math.round(ship.deltaV)}`, fuelF < 0.1 ? 'bad' : fuelF < 0.25 ? 'warn' : '');
      const hullF = ship.hull / ship.stats.hullMax;
      this.gauge('g-hull', hullF, `${Math.ceil(ship.hull)}/${ship.stats.hullMax}`, hullF < 0.3 ? 'bad' : hullF < 0.6 ? 'warn' : '');
      this.gauge('g-eng', ship.power, `${Math.round(ship.power * 100)}% · ${Math.round(ship.stats.thrust)} kN`, ship.power > 0 ? 'hot' : '');
      this.set('c-stab', ship.stab ? 'STAB ON' : 'STAB OFF', `chip ${ship.stab ? 'on' : 'off'}`);
      const heat = ship.heat;
      this.set('c-heat', `HEAT ${Math.round(Math.min(heat, 9.99) * 100)}%`, `chip ${heat > 1 ? 'bad' : heat > 0.6 ? 'warn' : 'dim'}`);
      this.set('c-rad', ship.rad > 0 ? `RAD ${ship.rad.toFixed(0)}/s` : 'RAD 0', `chip ${ship.rad > 0 ? 'bad' : 'dim'}`);
      this.set('c-cargo', `CARGO ${ship.cargo.toFixed(1)} t`, `chip ${ship.cargo > 0 ? 'on' : 'dim'}`);
      this.set('c-auto', ship.auto ? ship.autoInfo : ship.stats.computer ? 'AUTO OFF (A)' : 'AUTO —', `chip ${ship.auto ? 'hot' : 'dim'}`);
      // ---- center alert
      this.alert(game, A);
    }

    objective(game, A) {
      const ms = game.missions;
      const m = ms.active.find((q) => q.id === game.targetSource);
      const T = g_target(game);
      if (m) {
        this.set('obj-kind', m.main ? 'MAIN OBJECTIVE' : 'CONTRACT', m.main ? 'main' : 'side');
        this.set('obj-title', m.title);
        const st = m.stages[m.stage];
        let extra = '';
        if (m.progress > 0 && m.progress < 1) extra = `progress ${Math.round(m.progress * 100)}%`;
        if (m.hint) extra = m.hint;
        if (st && st.type === 'jump' && game.escape) extra = escapeText(game);
        else if (st && st.type === 'jump' && T) extra = `${T.ly.toFixed(1)} ly · need v∞ ≥ ${Math.round(T.req)} m/s outside every planet's sphere`;
        this.set('obj-stage', `${st ? st.text : ''} · ₵${m.reward}`);
        this.set('obj-extra', extra);
      } else if (T) {
        // a free target: still keep the main objective in sight
        const main = ms.active.find((q) => q.main);
        this.set('obj-kind', 'TARGET', 'side');
        this.set('obj-title', T.name);
        this.set('obj-stage', T.isSystem ? `${T.ly.toFixed(1)} ly · need v∞ ≥ ${Math.round(T.req)} m/s` : main ? `main objective: ${main.title}` : '');
        this.set('obj-extra', T.isSystem && game.escape ? escapeText(game) : T.isSystem && main ? `main objective: ${main.title}` : '');
      } else {
        this.set('obj-kind', 'NO TARGET', 'side');
        this.set('obj-title', 'Press T to pick a destination');
        this.set('obj-stage', '');
        this.set('obj-extra', '');
      }
      const n = ms.active.length;
      this.set('obj-keys', document.body.classList.contains('touch') ? `NEXT: ${n} mission${n === 1 ? '' : 's'} · MAP: targets` : `TAB: next of ${n} mission${n === 1 ? '' : 's'} · T: targets & map`);
    }

    alert(game, A) {
      let text = '', cls = '';
      if (game.state === 'flight' && A.impact && A.imminent && !game.ship.landed) {
        text = A.verdict === 'fatal' ? `IMPACT IN ${A.tImpact.toFixed(1)} s · ${Math.round(A.impact.speed)} m/s · FATAL` : `ROUGH TOUCHDOWN IN ${A.tImpact.toFixed(1)} s`;
        cls = A.verdict === 'fatal' ? 'bad' : 'warn';
      } else if (game.state === 'flight' && game.escape && game.escape.ok && game.escape.countdown !== undefined) {
        text = `INTERSTELLAR CRUISE IN ${game.escape.countdown.toFixed(1)} s`;
        cls = 'target';
      } else if (game.drone && !game.drone.given) {
        text = `FUEL DRONE ETA ${fmtTime(game.drone.arrive - game.drone.t)}`;
        cls = 'warn';
      }
      this.set('alert', text, text ? `show ${cls}` : '');
      // sits just under the top panels, keeping the middle of the screen clear
      const top = `${Math.round((this.topBottom || 90) + 8)}px`;
      if (text && this.el.alert.style.top !== top) this.el.alert.style.top = top;
    }
  }

  function g_target(game) { return game.rs ? game.rs.target : null; }

  function escapeText(game) {
    const e = game.escape;
    if (!e) return '';
    const ok = (b) => (b ? '✓' : '✗');
    const aim = e.off === null ? 'not escaping' : `aim ${Math.round(e.off * 180 / Math.PI)}°`;
    return `v∞ ${Math.round(e.vinf)}/${Math.round(e.req)} m/s ${ok(e.speedOk)} · ${aim} ${ok(e.aimOk)} · clear of planets ${ok(e.outside)}${e.inRange ? '' : ' · OUT OF RANGE'}`;
  }

  function orbitText(game, ship, sys) {
    if (ship.landed) return `on ${sys.bodies[ship.landed.body].name}`;
    if (ship.dead) return 'SHIP LOST';
    const st = ship.st;
    const Ph = EV.Physics;
    let mu, rx, ry, vx, vy, R;
    if (st.dom >= 0) {
      const b = sys.bodies[st.dom];
      const P = game.P;
      mu = b.mu; R = b.R;
      rx = game.shipX - P.x[b.i]; ry = game.shipY - P.y[b.i];
      vx = st.vx - P.vx[b.i]; vy = st.vy - P.vy[b.i];
    } else {
      mu = sys.muCentral; R = sys.bodies[sys.stars[0]].R;
      rx = game.shipX; ry = game.shipY; vx = st.vx; vy = st.vy;
    }
    const el = Ph.orbitElements(rx, ry, vx, vy, mu);
    if (el.e >= 1) return `ESCAPE · v∞ ${Math.round(el.vinf)} m/s`;
    if (el.rp < R) return `SUBORBITAL · Ap ${fmtDist(el.ra - R)}`;
    return `Pe ${fmtDist(el.rp - R)} · Ap ${fmtDist(el.ra - R)} · ${fmtTime(el.T)}`;
  }

  EV.HUD = HUD;
})(window.EV = window.EV || {});
