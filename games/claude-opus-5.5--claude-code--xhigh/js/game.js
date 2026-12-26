/* Escape-V — the game: run state, frame loop, targets, autopilot, economy,
 * interstellar cruises, and wiring between physics, guidance, HUD and menus. */
(function (EV) {
  'use strict';
  const CFG = EV.CFG;
  const H = CFG.H;
  const Ph = EV.Physics;
  const { clamp, wrapAngle, RNG, fmtDist, TAU } = EV.U;
  const { surfaceR } = EV.Universe;
  const S = EV.Story;

  const BEST_KEY = 'escapev.best';

  class Game {
    constructor(app) {
      this.app = app;
      this.renderer = app.renderer;
      this.guidance = new EV.Guidance.Guidance(app.renderer);
      this.input = app.input;
      this.audio = app.audio;
      this.cam = new EV.Camera();
      this.realTime = 0;
      this.acc = 0;
      this.state = 'title';     // title | flight | cruise | dead
      this.warpIdx = 0;
      this.warpTimer = 0;
      this.best = Number(localStorage.getItem(BEST_KEY) || 0);
      this.P = null;
      this.rs = null;
      this.A = {};
      this.said = new Set();
    }

    // ------------------------------------------------------------------ run
    newRun() {
      const seed = (Math.random() * 2 ** 31) >>> 0;
      this.runSeed = seed;
      this.rand = new RNG(seed ^ 0x5f3759df);
      this.galaxy = new EV.Universe.Galaxy(seed);
      this.money = CFG.ECON.startMoney;
      this.earned = 0;
      this.ship = new EV.Ship([]);
      this.visited = new Set();
      this.charted = new Set();
      this.stats = { missions: 0, relays: 0, systems: 0, landings: 0, maxDepth: 0, assists: 0, time: 0 };
      this.missions = new EV.Missions.Missions(this);
      this.droneCalls = 0;
      this.drone = null;
      this.target = null;
      this.targetSource = null;
      this.sim = null;
      this.deadTime = 0;
      this.flags = {};
      this.said.clear();
      this.escapeCountdown = 0;
      this.acc = 0;
      this.state = 'flight';
      document.body.classList.remove('titlemode');
      this.app.ui.closeAll();
      this.app.hud.clearMessages();
      this.app.hud.cache.clear();
      EV.FX.clear();
      this.flags.intro = true;
      this.say('MOTH', S.MOTH.intro[0]);
      this.say('MOTH', this.input.usingTouch ? S.MOTH.introTouch : S.MOTH.introKeys, { tutorial: true });
      this.say('MOTH', S.MOTH.intro[1]);
      this.enterSystem(this.galaxy.cell(0, 0), null);
      const home = this.sys.home;
      this.charted.add(`${this.sys.key}:${home.planet}`);
    }

    enterSystem(desc, arrival) {
      this.sysDesc = desc;
      this.sys = EV.Universe.generateSystem(desc, this.runSeed);
      const n = this.sim ? this.sim.n : 600;
      this.sim = new EV.Sim(this.sys, this.ship, n);
      this.ship.prev.x = this.ship.st.x;
      if (!this.visited.has(desc.key)) this.stats.systems++;
      this.visited.add(desc.key);
      this.stats.maxDepth = Math.max(this.stats.maxDepth, desc.depth);
      this.droneCalls = 0;
      this.drone = null;
      EV.FX.clear();
      if (!arrival) {
        const st = this.sys.stations[0];
        this.ship.landOn(this.sim.world, st.body, st.ang, n);
      } else {
        this.placeArrival(arrival.vinf);
      }
      this.cam.initialized = false;
      this.guidance.prevDom = -2;
      this.P = Ph.bodiesAt(this.sys, this.sim.t, this.P && this.P.x.length === this.sys.bodies.length ? this.P : null);
      this.missions.onEnterSystem(!!arrival);
      this.audio.setSystem(this.sys);
    }

    /** Drops the ship from cruise onto a flyby of the gateway world (integrated backwards so it's exact). */
    placeArrival(vinf) {
      const sys = this.sys, sim = this.sim, ship = this.ship;
      const gw = sys.bodies[sys.gateway];
      const back = Math.round(26 / H);
      const st = ship.st;
      for (let attempt = 0; attempt < 12; attempt++) {
        const nPe = sim.n + back;
        const P = Ph.bodiesAt(sys, nPe * H);
        const rp = gw.R * 2.4 + (gw.terrain ? gw.terrain.max : 0);
        const vRel = clamp(0.45 * vinf, 14, 42);
        const vp = Math.sqrt(vRel * vRel + 2 * gw.mu / rp);
        const phi = this.rand.range(0, TAU);
        const dir = this.rand.chance(0.5) ? 1 : -1;
        st.x = P.x[gw.i] + rp * Math.cos(phi); st.y = P.y[gw.i] + rp * Math.sin(phi);
        st.vx = P.vx[gw.i] - dir * vp * Math.sin(phi); st.vy = P.vy[gw.i] + dir * vp * Math.cos(phi);
        const g = sim.world.accel(st.x, st.y, nPe, {});
        st.gx = g.ax; st.gy = g.ay; st.dom = g.dom; st.planet = g.planet;
        for (let k = nPe; k > sim.n; k--) Ph.stepBack(sim.world, st, k);
        // check the forward path is clear until well past periapsis
        sim.pred.reset(st, sim.n);
        sim.pred.extend(back + 600, back + 600);
        if (!sim.pred.impact) break;
      }
      ship.landed = null;
      ship.omega = 0;
      ship.power = 0;
      const v = ship.refVelocity(sim.world, sim.n, { x: 0, y: 0 });
      ship.angle = Math.atan2(-v.y, -v.x);   // pointing retrograde, ready to brake
      ship.prev.x = st.x; ship.prev.y = st.y; ship.prev.angle = ship.angle;
    }

    jumpRange() { return CFG.STELLAR.jumpRange * (this.ship.stats.scanner ? 1.25 : 1); }
    vinfRequired(dist) { return (CFG.STELLAR.vinfBase + CFG.STELLAR.vinfPerLy * dist) * this.ship.stats.cryo; }

    // ------------------------------------------------------------------ money & messages
    earn(amount, why) {
      this.money += amount;
      this.earned += amount;
      if (this.earned > this.best) { this.best = this.earned; localStorage.setItem(BEST_KEY, String(Math.round(this.best))); }
      this.msg(`+₵${amount} — ${why}`, 'money');
    }

    spend(amount) { this.money -= amount; }

    msg(text, kind) { this.app.hud.message(text, kind || 'info'); }

    /** Character dialogue (skippable, can be turned off). */
    say(who, text, opts) {
      if (!this.app.settings.dialogue && who !== 'RADIO' && !(opts && opts.tutorial)) return;
      this.app.hud.dialogue(who, text, opts);
    }

    /** Says a random line from a list once per key (with cooldown). */
    quip(key, lines, cooldown) {
      const now = this.realTime;
      const last = this.said[key];
      if (last !== undefined && now - last < (cooldown || 1e9)) return;
      this.said[key] = now;
      const arr = Array.isArray(lines) ? lines : [lines];
      this.say('MOTH', arr[Math.floor(Math.random() * arr.length)]);
    }

    // ------------------------------------------------------------------ targets
    setTarget(spec, source) {
      this.target = spec;
      this.targetSource = source || null;
      this.freeArmed = false;     // a free target counts as reached only after you were away from it
    }

    targetNextMission() {
      const list = this.missions.active;
      if (list.length) this.setTarget(this.missions.targetOf(list[0]), list[0].id);
      else this.setTarget(null, null);
    }

    /** A target picked from the map (not a mission): once reached, the next mission takes over. */
    checkFreeTarget(T) {
      if (this.targetSource || !T || !this.target) return;
      const ship = this.ship, st = ship.st, spec = this.target;
      let reached = false;
      if (spec.kind === 'station') reached = !!ship.landed && this.dockedStation() === spec.station;
      else if (spec.kind === 'site') {
        const site = this.sys.sites[spec.site];
        reached = !!ship.landed && ship.landed.body === site.body && Math.abs(wrapAngle(ship.landed.ang - site.ang)) * this.sys.bodies[site.body].R <= CFG.LANDING.siteRadius;
      } else if (spec.kind === 'body') {
        const b = this.sys.bodies[spec.body];
        if (ship.landed) reached = ship.landed.body === spec.body;
        else if (st.dom === spec.body && b.kind !== 'star') {
          // a closed orbit that clears the surface counts as arriving
          const el = Ph.orbitElements(st.x - this.P.x[b.i], st.y - this.P.y[b.i], st.vx - this.P.vx[b.i], st.vy - this.P.vy[b.i], b.mu);
          reached = el.e < 1 && el.rp > b.R + (b.terrain ? b.terrain.max : 0) && el.ra < b.soi;
        }
      } else if (spec.kind === 'object') reached = Math.hypot(T.x - this.shipX, T.y - this.shipY) < 30;
      if (!reached) { this.freeArmed = true; return; }
      if (!this.freeArmed) return;
      this.msg(`Reached ${T.name}.`, 'ok');
      this.targetNextMission();
      const m = this.missions.active[0];
      if (m) this.msg(`Target: ${m.title}`, 'target');
    }

    cycleTarget() {
      const list = this.missions.active;
      if (!list.length) return;
      let i = list.findIndex((m) => m.id === this.targetSource);
      i = (i + 1) % list.length;
      this.setTarget(this.missions.targetOf(list[i]), list[i].id);
      this.msg(`Target: ${list[i].title}`, 'target');
      this.audio.beep(520, 0.05);
    }

    objectState(o, t) {
      const P = Ph.bodiesAt(this.sys, t, this._objP);
      this._objP = P;
      const a = o.phase + o.omega * t;
      return {
        x: P.x[o.parent] + o.dist * Math.cos(a), y: P.y[o.parent] + o.dist * Math.sin(a),
        vx: P.vx[o.parent] - o.omega * o.dist * Math.sin(a), vy: P.vy[o.parent] + o.omega * o.dist * Math.cos(a),
      };
    }

    /** Turns a target spec into positions/velocities at render time (see guidance). */
    resolveTarget(t) {
      if (!t) return null;
      const sys = this.sys, P = this.P, eph = this.sim.world.eph;
      if (t.kind === 'system') {
        const d = this.galaxy.cell(...t.key.split(',').map(Number));
        const here = this.sysDesc;
        const dist = Math.hypot(d.x - here.x, d.y - here.y);
        return { kind: 'system', isSystem: true, name: d.name, key: d.key, desc: d, dir: Math.atan2(d.y - here.y, d.x - here.x), ly: dist, req: this.vinfRequired(dist) };
      }
      let bi, ang = null, name, short, r = 0;
      if (t.kind === 'body') { bi = t.body; name = sys.bodies[bi].name; short = name; r = sys.bodies[bi].R; }
      else if (t.kind === 'station') { const st = sys.stations[t.station]; bi = st.body; ang = st.ang; name = st.name; short = 'pad'; }
      else if (t.kind === 'site') { const s = sys.sites[t.site]; bi = s.body; ang = s.ang; name = `${s.used === 'relay' ? 'Relay' : s.used === 'wreck' ? 'Wreck' : 'Marker'} · ${sys.bodies[bi].name}`; short = 'marker'; }
      else if (t.kind === 'object') {
        const o = sys.objects.find((q) => q.id === t.obj);
        if (!o) return null;
        const p = this.objectState(o, this.rt);
        const res = { kind: 'object', body: o.parent, name: `Pod · ${sys.bodies[o.parent].name}`, short: 'pod', x: p.x, y: p.y, vx: p.vx, vy: p.vy, r: 8 };
        res.posAt = (k, out) => { const off = eph.slot(k); const a = o.phase + o.omega * k * H; out.x = eph.X[off + o.parent] + o.dist * Math.cos(a); out.y = eph.Y[off + o.parent] + o.dist * Math.sin(a); return out; };
        return this.withClosing(res);
      }
      const b = sys.bodies[bi];
      const res = { kind: t.kind, body: bi, name, short, r };
      if (ang === null) {
        res.x = P.x[bi]; res.y = P.y[bi];
        res.posAt = (k, out) => { const off = eph.slot(k); out.x = eph.X[off + bi]; out.y = eph.Y[off + bi]; return out; };
      } else {
        const rr = surfaceR(b, ang);
        const ox = rr * Math.cos(ang), oy = rr * Math.sin(ang);
        res.ang = ang;
        res.x = P.x[bi] + ox; res.y = P.y[bi] + oy;
        res.posAt = (k, out) => { const off = eph.slot(k); out.x = eph.X[off + bi] + ox; out.y = eph.Y[off + bi] + oy; return out; };
      }
      res.vx = P.vx[bi]; res.vy = P.vy[bi];
      return this.withClosing(res);
    }

    withClosing(res) {
      const st = this.ship.st;
      const dx = res.x - this.shipX, dy = res.y - this.shipY;
      const d = Math.hypot(dx, dy) || 1;
      res.closing = -((dx * (res.vx - st.vx) + dy * (res.vy - st.vy)) / d);
      return res;
    }

    /** Station index the landed ship is docked at, or -1. */
    dockedStation() {
      const L = this.ship.landed;
      if (!L) return -1;
      const b = this.sys.bodies[L.body];
      for (const si of b.stations) {
        const st = this.sys.stations[si];
        if (Math.abs(wrapAngle(L.ang - st.ang)) * b.R <= CFG.LANDING.siteRadius) return si;
      }
      return -1;
    }

    // ------------------------------------------------------------------ actions
    handleAction(a) {
      const ui = this.app.ui;
      if (a === 'mute') { this.app.toggleSetting('sound'); return; }
      if (a === 'skip') { this.app.hud.skipDialogue(); return; }
      if (this.state === 'cruise') { if (a === 'pause' || a === 'dock') this.finishCruise(); return; }
      if (this.state !== 'flight') return;
      switch (a) {
        case 'stab':
          this.ship.stab = !this.ship.stab;
          this.msg(`Stabilizer ${this.ship.stab ? 'ON' : 'OFF'}`, 'info');
          this.audio.beep(this.ship.stab ? 700 : 400, 0.05);
          break;
        case 'nextTarget': this.cycleTarget(); break;
        case 'map': ui.openMap(); break;
        case 'pause': ui.openPause(); break;
        case 'dock': {
          const si = this.dockedStation();
          if (si >= 0) ui.openStation(si);
          else if (this.ship.landed) this.msg('No station here. Stations have a lit landing pad.', 'warn');
          else this.msg('Land on a station pad, then press Enter to open the station.', 'info');
          break;
        }
        case 'auto': this.toggleAutopilot(); break;
        default: break;
      }
    }

    // ------------------------------------------------------------------ autopilot
    toggleAutopilot() {
      const ship = this.ship;
      if (!ship.stats.computer) { this.msg('No flight computer installed. Buy one at a shipyard.', 'warn'); return; }
      if (ship.auto) { this.autopilotOff('Autopilot off'); return; }
      if (ship.landed) { this.msg('Autopilot: already landed.', 'info'); return; }
      const A = this.A;
      const T = this.rs && this.rs.target;
      const nearSurface = A.impact && A.impact.kind === 'body' && this.sys.bodies[A.impact.body].landable && A.tImpact < 90;
      if (nearSurface) ship.auto = 'land';
      else if (T && T.kind === 'object' && Math.hypot(T.x - this.shipX, T.y - this.shipY) < 4000) ship.auto = 'match';
      else ship.auto = 'circ';
      ship.autoInfo = { land: 'AUTO-LAND', match: 'MATCH TARGET', circ: 'CIRCULARIZE' }[ship.auto];
      this.msg(`Autopilot: ${ship.autoInfo}`, 'ok');
      this.audio.beep(900, 0.06);
    }

    autopilotOff(text) {
      const ship = this.ship;
      ship.auto = null;
      ship.autoAngle = null;
      if (text) this.msg(text, 'info');
    }

    /** Autopilot for one step: chooses a heading for the RCS and a throttle for the engine. */
    autopilotStep(inp) {
      const ship = this.ship, st = ship.st, sim = this.sim, sys = this.sys;
      if (inp.left || inp.right || inp.pro || inp.retro || inp.engine) { this.autopilotOff('Autopilot off (manual input)'); return; }
      if (ship.landed) { this.autopilotOff('Auto-land complete'); return; }
      if (ship.fuel <= 0) { this.autopilotOff('Autopilot off: no fuel'); return; }
      const n = sim.n;
      const o = sim.world.eph.slot(n);
      let bi = st.dom;
      let mu = bi >= 0 ? sys.bodies[bi].mu : sys.muCentral;
      let bx = bi >= 0 ? sim.world.eph.X[o + bi] : 0, by = bi >= 0 ? sim.world.eph.Y[o + bi] : 0;
      let bv = bi >= 0 ? Ph.bodyVel(sys, bi, n * H, { x: 0, y: 0 }) : { x: 0, y: 0 };
      if (ship.auto === 'land' && this.A.impact && this.A.impact.kind === 'body') {
        bi = this.A.impact.body; mu = sys.bodies[bi].mu;
        bx = sim.world.eph.X[o + bi]; by = sim.world.eph.Y[o + bi];
        bv = Ph.bodyVel(sys, bi, n * H, { x: 0, y: 0 });
      }
      const rx = st.x - bx, ry = st.y - by;
      const r = Math.hypot(rx, ry);
      const ux = rx / r, uy = ry / r;
      const vx = st.vx - bv.x, vy = st.vy - bv.y;
      const aMax = ship.maxAccel;
      let ax = 0, ay = 0, done = false;
      if (ship.auto === 'land') {
        const b = sys.bodies[bi];
        const alt = r - surfaceR(b, Math.atan2(ry, rx)) - CFG.SHIP.contact;
        const vr = vx * ux + vy * uy;
        const g = mu / (r * r);
        // descent profile: fall no faster than we can brake at half thrust, with margin
        // for the flip and engine spool-up; never thrust towards the ground
        const brake = Math.max(0.3, aMax * 0.5 - g);
        const vsT = -clamp(1.2 + Math.min(0.22 * alt, Math.sqrt(2 * brake * Math.max(0, alt - 3))), 1.2, 28);
        const tau = 0.8;
        const vtx = vx - vr * ux, vty = vy - vr * uy;
        const vt = Math.hypot(vtx, vty);
        let aUp = (vsT - vr) / tau + g;               // wanted acceleration along local up
        let aSide = -vt / tau;                         // wanted acceleration against drift
        // keep the nose in the upper hemisphere, nearly upright close to the ground
        const maxTilt = alt < 12 ? 0.25 : alt < 40 ? 0.6 : 1.2;
        // high up in weak gravity, push down gently to save time (leaving room to flip)
        const vsFast = -Math.min(14, Math.sqrt(2 * brake * Math.max(0, alt - 40)));
        if (alt > 50 && g < 4 && vr > vsFast + 2) {
          aUp = Math.max(-aMax * 0.4, (vsFast - vr) / tau + g);
        } else if (aUp < Math.abs(aSide) / Math.tan(maxTilt)) {
          if (aUp <= 0.05 && vt < 0.6) { aUp = 0; aSide = 0; }
          else aUp = Math.max(aUp, Math.abs(aSide) / Math.tan(maxTilt));
        }
        const tx = vt > 1e-6 ? vtx / vt : 0, ty = vt > 1e-6 ? vty / vt : 0;
        ax = aUp * ux + aSide * tx;
        ay = aUp * uy + aSide * ty;
        if (Math.hypot(ax, ay) < 1e-6) { ship.autoAngle = Math.atan2(uy, ux); inp.engine = false; return; }
      } else if (ship.auto === 'circ') {
        const h = rx * vy - ry * vx;
        const sgn = h >= 0 ? 1 : -1;
        const vc = Math.sqrt(mu / r);
        const tx = -uy * sgn * vc, ty = ux * sgn * vc;
        ax = tx - vx; ay = ty - vy;
        if (Math.hypot(ax, ay) < 0.35) done = true;
        const k = 1.5;
        ax *= k; ay *= k;
      } else if (ship.auto === 'match') {
        const T = this.rs && this.rs.target;
        if (!T || T.vx === undefined) { this.autopilotOff('Autopilot: no target'); return; }
        ax = T.vx - st.vx; ay = T.vy - st.vy;
        if (Math.hypot(ax, ay) < 0.25) done = true;
        ax *= 1.5; ay *= 1.5;
      }
      if (done) { this.autopilotOff(`${ship.autoInfo} complete`); return; }
      const want = Math.hypot(ax, ay);
      ship.autoAngle = Math.atan2(ay, ax);
      const err = Math.abs(wrapAngle(ship.autoAngle - ship.angle));
      const along = want * Math.cos(err);
      const cur = aMax * ship.power;
      inp.engine = err < 0.35 && along > 0.15 && (along > cur * 0.85 || (ship.power > 0 && along > cur * 0.4));
    }

    // ------------------------------------------------------------------ fuel drone
    droneCost() { return Math.round(CFG.ECON.droneBase * (1 + 0.3 * this.sys.depth) * Math.pow(1.5, this.droneCalls)); }

    callDrone() {
      if (this.drone) return;
      const cost = this.droneCost();
      this.spend(cost);
      this.droneCalls++;
      const a = this.rand.range(0, TAU);
      this.drone = { t: 0, arrive: 8, ox: Math.cos(a) * 400, oy: Math.sin(a) * 400, given: false };
      this.say('MOTH', S.MOTH.drone);
      this.msg(`Fuel drone called (₵${cost}). ETA 8 s.`, 'warn');
      if (this.money < 0) this.quip('broke', S.MOTH.broke, 60);
    }

    updateDrone(dt) {
      const d = this.drone;
      if (!d) return;
      d.t += dt;
      if (!d.given && d.t >= d.arrive) {
        d.given = true;
        const add = Math.min(CFG.ECON.droneFuel, this.ship.stats.fuelCap - this.ship.fuel);
        this.ship.fuel += add;
        this.msg(`Drone transferred ${add.toFixed(1)} t of fuel.`, 'ok');
        this.audio.chime(false);
      }
      if (d.t > d.arrive + 6) this.drone = null;
    }

    // ------------------------------------------------------------------ interstellar
    checkEscape(dt) {
      const T = this.rs && this.rs.target;
      const ship = this.ship;
      this.escape = null;
      const st = ship.st;
      const r = Math.hypot(st.x, st.y);
      if (!ship.dead && !ship.landed && r > this.sys.edgeR * CFG.STELLAR.lostFactor) {
        this.sim.die('Lost in interstellar space');
        return;
      }
      if (r > this.sys.edgeR && !(T && T.isSystem)) this.quip('lost', S.MOTH.lostWarn, 30);
      if (!T || !T.isSystem || ship.landed || ship.dead) { this.escapeCountdown = 0; return; }
      const el = Ph.orbitElements(st.x, st.y, st.vx, st.vy, this.sys.muCentral);
      const dir = Ph.escapeDirection(el);
      const off = dir === null ? null : Math.abs(wrapAngle(dir - T.dir));
      const cone = CFG.STELLAR.coneDeg * Math.PI / 180;
      const inRange = T.ly <= this.jumpRange();
      const e = {
        vinf: el.vinf, req: T.req, dir, off, outside: st.planet < 0, inRange,
        speedOk: el.vinf >= T.req, aimOk: off !== null && off <= cone,
      };
      e.ok = e.speedOk && e.aimOk && e.outside && inRange;
      this.escape = e;
      if (e.ok) {
        if (this.escapeCountdown === 0) { this.say('MOTH', S.MOTH.escapeReady); this.audio.beep(440, 0.1); }
        this.escapeCountdown += dt;
        e.countdown = Math.max(0, CFG.STELLAR.countdown - this.escapeCountdown);
        if (this.escapeCountdown >= CFG.STELLAR.countdown) this.startCruise(T, el.vinf);
      } else this.escapeCountdown = 0;
    }

    startCruise(T, vinf) {
      this.state = 'cruise';
      this.ship.auto = null;
      this.cruise = { from: this.sysDesc, to: T.desc, vinf, t: 0, dur: 7, ly: T.ly };
      this.escapeCountdown = 0;
      this.app.ui.showCruise(this.cruise);
      this.audio.cruise();
    }

    finishCruise() {
      if (this.state !== 'cruise') return;
      const c = this.cruise;
      this.app.ui.hideCruise();
      this.state = 'flight';
      this.enterSystem(c.to, { vinf: c.vinf });
      this.quip('arrival', S.MOTH.arrival);
      this.msg(`Arrived in ${this.sys.name} · ${EV.Universe.STAR_TYPES[c.to.type].label} · danger ${'▲'.repeat(c.to.danger)}`, 'target');
    }

    // ------------------------------------------------------------------ sim events
    onEvent(e) {
      const ship = this.ship;
      if (e.type === 'landed') {
        this.stats.landings++;
        const b = this.sys.bodies[e.body];
        if (e.verdict === 'safe') { this.audio.thud(0.5); if (this.stats.landings <= 3 || Math.random() < 0.25) this.quip('safe', S.MOTH.safe, 20); }
        else { this.audio.thud(1); this.audio.crunch(); this.quip('rough', S.MOTH.rough, 10); this.msg(`Rough landing: −${Math.round(e.damage)} hull`, 'bad'); }
        const key = `${this.sys.key}:${e.body}`;
        if (!this.charted.has(key)) {
          this.charted.add(key);
          const bonus = Math.max(5, Math.round(CFG.ECON.surveyBonus * (1 + 0.5 * this.sys.depth) * (1 + b.g / 12) / 5) * 5);
          this.earn(bonus, `Survey Guild: first landing on ${b.name}`);
        }
        if (ship.auto) this.autopilotOff('Auto-land complete');
        this.missions.onLanded(e.body, e.ang);
        const si = this.dockedStation();
        if (si >= 0) this.msg(`Docked at ${this.sys.stations[si].name}. ${this.input.usingTouch ? 'Tap DOCK' : 'Press Enter'} to open the station.`, 'ok');
        const P = this.P;
        const nx = Math.cos(e.ang), ny = Math.sin(e.ang);
        for (let j = 0; j < 12; j++) EV.FX.dust(ship.st.x - nx * 6, ship.st.y - ny * 6, P.vx[e.body], P.vy[e.body], nx, ny, 1, 0.2);
      } else if (e.type === 'liftoff') {
        this.audio.beep(300, 0.04);
        if (!this.flags.lifted) { this.flags.lifted = true; this.quip('liftoff', S.MOTH.liftoff); }
      } else if (e.type === 'damage') {
        this.audio.crunch();
        this.app.hud.flashDamage();
      } else if (e.type === 'rock') {
        EV.FX.impact(e.x, e.y, ship.st.vx, ship.st.vy, e.size);
        this.quip('debris', S.MOTH.debris, 15);
      } else if (e.type === 'dead') {
        EV.FX.explosion(e.x, e.y, e.vx, e.vy, e.nx, e.ny);
        this.msg(e.cause, 'bad');
        this.audio.explode();
        this.state = 'dead';
        this.deadTime = 0;
        this.warpIdx = 0;
        this.deathCause = e.cause;
        this.ship.auto = null;
      }
    }

    /** Detects gravity assists: unpowered passes through a planet's sphere that raise orbital energy. */
    trackAssist() {
      const st = this.ship.st;
      const p = st.planet;
      const E = (st.vx * st.vx + st.vy * st.vy) / 2 - this.sys.muCentral / Math.hypot(st.x, st.y);
      if (this.assistPlanet === undefined) this.assistPlanet = p;
      if (p !== this.assistPlanet) {
        if (p >= 0 && this.assistPlanet < 0) { this.assistE = E; this.assistBurn = 0; }
        if (p < 0 && this.assistPlanet >= 0 && this.assistE !== undefined && this.assistBurn < 1) {
          const r = this.sys.bodies[this.assistPlanet].dist;
          const vEq = (en) => Math.sqrt(Math.max(0, 2 * en + 2 * this.sys.muCentral / r));
          const gain = vEq(E) - vEq(this.assistE);
          if (gain > 6) { this.stats.assists++; this.quip('assist' + this.stats.assists, S.MOTH.assist(Math.round(gain))); this.msg(`Gravity assist +${Math.round(gain)} m/s`, 'ok'); }
        }
        this.assistPlanet = p;
      }
    }

    // ------------------------------------------------------------------ warp
    warpCap() {
      const A = this.A;
      if (A.tImpact < 20 && !this.ship.landed) return CFG.WARP.capImpact;
      if (this.ship.st.planet < 0) return CFG.WARP.capDeep;
      if (this.nearAlt < this.nearR * 1.5 && !this.ship.landed) return CFG.WARP.capLow;
      return CFG.WARP.capSoi;
    }

    updateWarp(dt, held) {
      const levels = CFG.WARP.levels;
      const cap = this.warpCap();
      let maxIdx = 0;
      while (maxIdx + 1 < levels.length && levels[maxIdx + 1] <= cap) maxIdx++;
      if (!held || this.state !== 'flight') { this.warpIdx = 0; this.warpTimer = 0; return; }
      if (this.warpIdx === 0) { this.warpIdx = 1; this.warpTimer = 0; if (!this.flags.warpTold) { this.flags.warpTold = true; this.say('MOTH', S.MOTH.warp); } }
      this.warpTimer += dt;
      if (this.warpTimer >= CFG.WARP.stepTime) { this.warpTimer = 0; this.warpIdx++; }
      this.warpIdx = Math.min(this.warpIdx, maxIdx);
    }

    get warp() { return CFG.WARP.levels[this.warpIdx]; }

    // ------------------------------------------------------------------ title backdrop
    /** Slowly turning preview system behind the title screen. */
    titleFrame(dt) {
      this.realTime += dt;
      document.body.classList.add('titlemode');
      if (!this.titleSys) {
        const gal = new EV.Universe.Galaxy((Math.random() * 1e9) >>> 0);
        this.titleSys = EV.Universe.generateSystem(gal.cell(0, 0), 7);
        this.titleT = 200;
      }
      this.titleT += dt * 5;
      const sys = this.titleSys;
      this.titleP = Ph.bodiesAt(sys, this.titleT, this.titleP);
      const cam = this.cam;
      cam.setView(0, 0, window.innerWidth, window.innerHeight);
      cam.update({ dt, shipX: 0, shipY: 0, mode: 'system', points: [], context: 'title', systemR: sys.edgeR * 0.82, phone: this.app.hud.isPhone, zoomRate: 0 });
      const g = { cam, sys, P: this.titleP, t: this.titleT, realTime: this.realTime, targetBody: -1, targetStation: -1, targetSite: -1, activeSites: new Map(), objects: [] };
      this.renderer.draw(g);
      this.renderer.drawLabels(g);
      this.app.inset.hide();
    }

    // ------------------------------------------------------------------ frame
    frame(dt) {
      this.realTime += dt;
      const ui = this.app.ui;
      for (const a of this.input.take()) this.handleAction(a);
      const menu = ui.isBlocking();
      let gameDt = 0;
      if (this.state === 'flight' && !menu) {
        const inp = this.input.state();
        this.updateWarp(dt, inp.warp);
        const warp = this.warp;
        this.acc += dt * warp;
        let steps = Math.floor(this.acc / H);
        this.acc -= steps * H;
        steps = Math.min(steps, 1200);
        const ship = this.ship;
        let burned = false;
        for (let s = 0; s < steps; s++) {
          const si = { left: inp.left, right: inp.right, pro: inp.pro, retro: inp.retro, engine: inp.engine };
          ship.autoAngle = null;
          if (ship.auto) this.autopilotStep(si);
          if (si.engine && ship.fuel <= 0 && !this.flags.noFuelTold) { this.flags.noFuelTold = true; this.say('MOTH', S.MOTH.noFuel, { tutorial: true }); }
          this.sim.tick(si);
          if (ship.power > 0) { burned = true; if (this.assistBurn !== undefined) this.assistBurn += ship.maxAccel * ship.power * H; }
          for (const e of this.sim.events) this.onEvent(e);
          this.sim.events.length = 0;
          this.trackAssist();
          if (this.state !== 'flight') break;
        }
        gameDt = steps * H;
        this.stats.time += gameDt;
        if (ship.fuel > ship.stats.fuelCap * 0.1) this.flags.lowFuelTold = false;
        else if (!this.flags.lowFuelTold && !ship.landed && ship.fuel > 0) { this.flags.lowFuelTold = true; this.quip('lowfuel', S.MOTH.lowFuel, 30); }
        if (ship.fuel > 0) this.flags.noFuelTold = false;
        if (ship.heat > 1.05) this.quip('heat', S.MOTH.heat, 25);
        if (ship.rad > 0) this.quip('rad', S.MOTH.rad, 40);
        void burned;
        this.sim.predict(CFG.PRED.budget);
      } else if (this.state === 'dead') {
        // the world keeps turning around the wreck
        this.acc += dt;
        const steps = Math.min(Math.floor(this.acc / H), 120);
        this.acc -= steps * H;
        for (let s = 0; s < steps; s++) this.sim.tick({});
        this.sim.events.length = 0;
        gameDt = steps * H;
        this.deadTime += dt;
        if (this.deadTime > 2.6 && !ui.isOpen('end')) ui.openEnd();
      } else if (this.state === 'cruise') {
        this.cruise.t += dt;
        if (this.cruise.t >= this.cruise.dur) this.finishCruise();
      }
      this.updateView(dt, gameDt, menu);
    }

    /** Builds the render snapshot, runs per-frame logic and draws. */
    updateView(dt, gameDt, menu) {
      const sim = this.sim, ship = this.ship, sys = this.sys;
      const alpha = this.state === 'flight' || this.state === 'dead' ? clamp(this.acc / H, 0, 1) : 1;
      const tR = (sim.n - 1 + alpha) * H;
      this.rt = tR;
      this.P = Ph.bodiesAt(sys, tR, this.P);
      const P = this.P;
      // interpolated ship pose (landed: glued to the moving surface)
      if (ship.landed) {
        const L = ship.landed;
        const b = sys.bodies[L.body];
        const rr = surfaceR(b, L.ang) + CFG.SHIP.contact + 0.02;
        this.shipX = P.x[L.body] + rr * Math.cos(L.ang);
        this.shipY = P.y[L.body] + rr * Math.sin(L.ang);
        L.settle *= 1 - EV.U.ease(dt, 0.15);
        this.shipAngle = ship.angle + L.settle;
      } else {
        this.shipX = ship.prev.x + (ship.st.x - ship.prev.x) * alpha;
        this.shipY = ship.prev.y + (ship.st.y - ship.prev.y) * alpha;
        this.shipAngle = ship.prev.angle + wrapAngle(ship.angle - ship.prev.angle) * alpha;
      }
      // reference velocity (prograde) and nearest body
      const rv = ship.refVelocity(sim.world, sim.n, { x: 0, y: 0 });
      let near = -1, nearAlt = Infinity;
      for (const b of sys.bodies) {
        const d = Math.hypot(this.shipX - P.x[b.i], this.shipY - P.y[b.i]);
        const alt = d - (b.terrain && d < b.R * 1.5 ? surfaceR(b, Math.atan2(this.shipY - P.y[b.i], this.shipX - P.x[b.i])) : b.R) - CFG.SHIP.contact;
        if (alt < nearAlt) { nearAlt = alt; near = b.i; }
      }
      this.near = near; this.nearAlt = Math.max(0, nearAlt); this.nearR = sys.bodies[near].R;
      const nb = sys.bodies[near];
      const nvx = ship.st.vx - P.vx[near], nvy = ship.st.vy - P.vy[near];
      const ux = (this.shipX - P.x[near]), uy = (this.shipY - P.y[near]);
      const ul = Math.hypot(ux, uy) || 1;
      const vSpeed = (nvx * ux + nvy * uy) / ul;
      const hSpeed = (nvy * ux - nvx * uy) / ul;
      void nb;
      const target = this.resolveTarget(this.target);
      const activeSites = new Map();
      for (const m of this.missions.active) for (const s of m.stages) if (s.target && s.target.kind === 'site') activeSites.set(s.target.site, sys.sites[s.target.site].used || 'survey');
      const objects = sys.objects.map((o) => this.objectState(o, tR));
      const input = this.input.state();
      const systemView = (input.sysView && !menu) || ui_mapOpen(this);
      const g = this.rs = {
        cam: this.cam, sys, P, t: tR, n: sim.n, realTime: this.realTime, ship,
        shipX: this.shipX, shipY: this.shipY, shipAngle: this.shipAngle,
        pred: sim.pred, world: sim.world, target, refVX: rv.x, refVY: rv.y,
        // exact speed relative to the reference body named in the HUD (no SOI blending)
        domSpeed: ship.st.dom >= 0 ? Math.hypot(ship.st.vx - P.vx[ship.st.dom], ship.st.vy - P.vy[ship.st.dom]) : Math.hypot(ship.st.vx, ship.st.vy),
        targetBody: target && target.kind === 'body' ? target.body : -1,
        targetStation: this.target && this.target.kind === 'station' ? this.target.station : -1,
        targetSite: this.target && this.target.kind === 'site' ? this.target.site : -1,
        activeSites, objects, systemView, escape: this.escape, alt: this.nearAlt, vSpeed, hSpeed,
        deadTime: this.deadTime, drone: this.drone,
        insetRect: this.app.inset.visible ? this.app.inset.rect : null,
        hudTop: this.app.hud.topBottom,
      };
      // analysis + mission checks + escape
      const A = this.A = (this.state === 'flight' || this.state === 'dead') ? EV.Guidance.analyze(g) : {};
      if (this.state === 'flight' && !menu) {
        this.missions.update(gameDt);
        this.checkFreeTarget(g.target);
        this.checkEscape(gameDt);
        g.escape = this.escape;
        this.updateDrone(gameDt);
        // effects
        if (ship.power > 0 && !ship.landed) EV.FX.exhaust(ship.st.x, ship.st.y, ship.st.vx, ship.st.vy, ship.angle, ship.power, gameDt);
        if (ship.power > 0 && this.nearAlt < 40) {
          const k = 1 - this.nearAlt / 40;
          EV.FX.dust(P.x[near] + (ux / ul) * (ul - this.nearAlt - CFG.SHIP.contact), P.y[near] + (uy / ul) * (ul - this.nearAlt - CFG.SHIP.contact), P.vx[near], P.vy[near], ux / ul, uy / ul, ship.power * k, gameDt);
        }
      }
      EV.FX.update(gameDt);
      // camera
      this.updateCamera(dt, g, A, input, menu);
      // audio
      this.audio.update(ship, this.state === 'flight' && !menu, this.warp, A);
      // draw
      this.draw(g, A, dt);
      this.app.hud.update(this, g, A);
    }

    updateCamera(dt, g, A, input, menu) {
      const cam = this.cam, ship = this.ship;
      const hud = this.app.hud;
      const r = hud.viewRect();
      cam.setView(r.x0, r.y0, r.x1, r.y1);
      if (!menu) {
        const wheel = this.input.takeWheel();
        if (wheel) cam.zoomBy(Math.pow(1.25, wheel));
        const pinch = this.input.takePinch();
        if (pinch !== 1) cam.zoomBy(pinch);
      }
      let mode = 'target';
      const pts = [];
      let ctx = 'target';
      const sys = this.sys, P = this.P;
      if (g.systemView || this.state === 'cruise') mode = 'system';
      else if (ship.landed || (A.impact && A.tImpact < CFG.PRED.closeView && !ship.dead) || ship.dead) {
        mode = 'close';
        ctx = 'close';
        if (ship.landed) {
          const b = sys.bodies[ship.landed.body];
          const a = ship.landed.ang;
          pts.push({ x: P.x[b.i] + (b.R - 10) * Math.cos(a), y: P.y[b.i] + (b.R - 10) * Math.sin(a), r: 26 });
        } else if (A.impact && A.impact.kind === 'body') {
          const b = sys.bodies[A.impact.body];
          const rr = surfaceR(b, A.impact.ang);
          pts.push({ x: P.x[b.i] + rr * Math.cos(A.impact.ang), y: P.y[b.i] + rr * Math.sin(A.impact.ang), r: 20 });
        } else if (A.impact) {
          const i = A.impact.step % g.pred.cap;
          pts.push({ x: g.pred.px[i], y: g.pred.py[i], r: 30 });
        }
      } else {
        const T = g.target;
        if (T && !T.isSystem && T.x !== undefined) {
          pts.push({ x: T.x, y: T.y, r: T.r || 10 });
          ctx = `t:${T.name}`;
        } else if (ship.st.dom >= 0) {
          const b = sys.bodies[ship.st.dom];
          pts.push({ x: P.x[b.i], y: P.y[b.i], r: b.R * 2 });
          ctx = `d:${b.i}`;
        } else {
          pts.push({ x: this.shipX + ship.st.vx * 40, y: this.shipY + ship.st.vy * 40, r: 50 });
          ctx = 'open';
        }
      }
      cam.update({
        dt, shipX: this.shipX, shipY: this.shipY, mode, points: pts, context: ctx + ':' + mode,
        systemR: sys.edgeR, phone: hud.isPhone, zoomRate: menu ? 0 : input.zoom,
      });
    }

    draw(g, A, dt) {
      const R = this.renderer;
      if (this.state === 'cruise') { R.drawCruise(this.cruise, this.realTime); this.app.inset.hide(); return; }
      this.guidance.update(g, dt);
      R.draw(g);
      this.guidance.draw(g, A);
      R.drawLabels(g);
      this.guidance.drawTarget(g);
      R.drawShipLayer(g);
      if (this.drone) R.drawDrone(g, this.drone);
      if (!this.ship.dead) this.guidance.drawShipRing(g, A);
      this.app.inset.draw(g, A);
    }
  }

  function ui_mapOpen(game) { return game.app.ui.isOpen('map') && game.app.ui.mapWantsSystemView(); }

  EV.Game = Game;
})(window.EV = window.EV || {});
