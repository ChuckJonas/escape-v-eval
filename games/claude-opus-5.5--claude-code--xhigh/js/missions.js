/* Escape-V — missions: the main objective chain (follow the V-signal outward),
 * station contracts, radio contracts, and the Survey Guild's standing offer
 * for first landings. Rewards grow with the delta-v a trip needs, with the
 * hazards on the way and with depth (distance from home). */
(function (EV) {
  'use strict';
  const CFG = EV.CFG;
  const H = CFG.H;
  const { RNG, hashInts, wrapAngle, TAU } = EV.U;
  const Ph = EV.Physics;
  const S = EV.Story;

  // ------------------------------------------------------------ delta-v estimates
  const lowR = (b) => b.R * 1.25;
  const asc = (b) => (b.gas ? 0 : 1.2 * Math.sqrt(b.g * b.R));
  function escLO(b, vinf) { const r = lowR(b); return Math.sqrt(vinf * vinf + 2 * b.mu / r) - Math.sqrt(b.mu / r); }
  function hohmann(mu, r1, r2) {
    const a = (r1 + r2) / 2;
    return [Math.abs(Math.sqrt(mu / r1) * (Math.sqrt(r2 / a) - 1)), Math.abs(Math.sqrt(mu / r2) * (1 - Math.sqrt(r1 / a)))];
  }
  /** Rough surface-to-surface delta-v between two bodies of a system (m/s). */
  function estimateDV(sys, A, B) {
    const bodies = sys.bodies;
    if (A === B) return 0.9 * asc(A);
    const pa = A.kind === 'moon' ? A.parent : A.i;
    const pb = B.kind === 'moon' ? B.parent : B.i;
    if (pa === pb) {
      const P = bodies[pa];
      const rA = A.kind === 'moon' ? A.dist : lowR(P);
      const rB = B.kind === 'moon' ? B.dist : lowR(P);
      const [d1, d2] = hohmann(P.mu, rA, rB);
      return (A.kind === 'moon' ? asc(A) + escLO(A, d1) : asc(A) + d1) + (B.kind === 'moon' ? escLO(B, d2) + asc(B) : d2 + asc(B));
    }
    const PA = bodies[pa], PB = bodies[pb];
    const [v1, v2] = hohmann(sys.muCentral, PA.dist, PB.dist);
    let t = escLO(PA, v1) + escLO(PB, v2);
    t += A.kind === 'moon' ? asc(A) + escLO(A, Math.sqrt(PA.mu / A.dist) * 0.4) : asc(A);
    t += B.kind === 'moon' ? asc(B) + escLO(B, Math.sqrt(PB.mu / B.dist) * 0.4) : asc(B);
    return t;
  }

  function riskOf(sys, b) {
    const tags = [];
    let mul = 1;
    if (b.hot) { tags.push('heat'); mul *= 1.2; }
    if (!b.gas && b.g > 12) { tags.push('heavy'); mul *= 1.35; }
    const p = b.kind === 'moon' ? sys.bodies[b.parent] : b;
    if (p.radBelt) { tags.push('radiation'); mul *= 1.25; }
    if (sys.stars.some((i) => sys.bodies[i].beam)) { tags.push('pulsar'); mul *= 1.2; }
    return { tags, mul };
  }

  const round5 = (x) => Math.max(5, Math.round(x / 5) * 5);

  // ------------------------------------------------------------ missions
  class Missions {
    constructor(game) {
      this.game = game;
      this.active = [];
      this.offers = new Map();     // station index -> [mission]
      this.radio = [];             // radio offers
      this.mainStep = 0;           // progress in the main chain
      this.relayCount = 0;
      this.nextId = 1;
      this.radioTimer = 40;
      this.orbitProg = new Map();
      this.relaySystems = new Set(); // systems whose relay has been found
    }

    get sys() { return this.game.sys; }
    get depthMul() { return 1 + 0.6 * this.sys.depth; }
    rng(extra) { return new RNG(hashInts(this.game.runSeed, this.nextId * 7919, extra || 0, Math.floor(this.game.sim.n / 60))); }

    // ---------------- target helpers
    stationTarget(si) { return { kind: 'station', station: si }; }
    siteTarget(id) { return { kind: 'site', site: id }; }
    bodyTarget(bi) { return { kind: 'body', body: bi }; }

    targetOf(m) {
      const st = m.stages[m.stage];
      return st ? st.target : null;
    }

    /** Body index of a target spec (for distances and delta-v). */
    bodyOfTarget(t) {
      const sys = this.sys;
      if (!t) return -1;
      if (t.kind === 'body') return t.body;
      if (t.kind === 'station') return sys.stations[t.station].body;
      if (t.kind === 'site') return sys.sites[t.site].body;
      if (t.kind === 'object') { const o = sys.objects.find((q) => q.id === t.obj); return o ? o.parent : -1; }
      return -1;
    }

    // ---------------- system entry
    onEnterSystem(arrived) {
      this.offers.clear();
      this.radio = [];
      this.orbitProg.clear();
      // side contracts are local: leaving the system voids them
      const lost = this.active.filter((m) => !m.main && m.systemKey !== this.sys.key);
      for (const m of lost) { this.active.splice(this.active.indexOf(m), 1); if (m.cargo && m.cargoLoaded) this.game.ship.cargo = Math.max(0, this.game.ship.cargo - m.cargo); }
      if (lost.length) this.game.msg(`${lost.length} contract${lost.length > 1 ? 's' : ''} voided when you left the system.`, 'warn');
      const main = this.main;
      if (main && main.stages[main.stage].type === 'jump') {
        if (main.stages[main.stage].target.key === this.sys.key) {
          this.completeStage(main);
        } else if (arrived) {
          // re-aim the signal from here if the old target is out of range
          const tKey = main.stages[main.stage].target.key;
          const near = this.game.galaxy.neighbors(this.sys.desc, this.game.jumpRange()).find((q) => q.desc.key === tKey);
          if (!near) { this.active.splice(this.active.indexOf(main), 1); this.makeMain(); }
        }
      }
      if (!this.main) this.makeMain();
      this.radioTimer = 30;
    }

    get main() { return this.active.find((m) => m.main) || null; }

    newMission(o) {
      return Object.assign({
        id: this.nextId++, main: false, kind: 'courier', title: '', brief: '', giver: '', reward: 0, cargo: 0, cargoLoaded: false,
        systemKey: this.sys.key, stages: [], stage: 0, state: 'offer', tags: [], dv: 0,
      }, o);
    }

    // ---------------- main chain
    makeMain() {
      const sys = this.sys;
      const g = this.game;
      let m = null;
      if (sys.desc.home && this.mainStep < 5) {
        const H0 = sys.home;
        const B = sys.bodies;
        if (this.mainStep === 0) {
          m = this.newMission({ main: true, kind: 'orbit', title: `Shakedown: orbit ${B[H0.planet].name}`, giver: 'JUNO', brief: S.JUNO.hello, reward: 60,
            stages: [{ type: 'orbit', target: this.bodyTarget(H0.planet), hold: 2, text: `Reach a stable orbit around ${B[H0.planet].name}` }] });
        } else if (this.mainStep === 1) {
          const site = this.claimSite(H0.moon, 'survey');
          m = this.newMission({ main: true, kind: 'survey', title: `Plant a marker on ${B[H0.moon].name}`, giver: 'JUNO', brief: S.JUNO.m2(B[H0.moon].name), reward: 110,
            stages: [{ type: 'land', target: this.siteTarget(site), text: `Land at the survey marker on ${B[H0.moon].name}` }] });
        } else if (this.mainStep === 2) {
          const dest = sys.stations.findIndex((s) => s.body === H0.cold);
          const st = sys.stations[dest];
          const dv = estimateDV(sys, B[H0.planet], B[st.body]);
          m = this.newMission({ main: true, kind: 'courier', title: `Deliver ${S.CARGO[0]} to ${st.name}`, giver: 'JUNO', brief: S.JUNO.m3(st.name), reward: round5(90 + dv * 1.1), cargo: 0.6,
            stages: [{ type: 'land', target: this.stationTarget(dest), text: `Deliver the cargo to ${st.name}`, deliver: true }] });
          m.cargoLoaded = true;
          g.ship.cargo += m.cargo;
        } else if (this.mainStep === 3) {
          const moonB = B[B[H0.giant].children[1]];
          const site = this.claimSite(moonB.i, 'relay');
          m = this.newMission({ main: true, kind: 'relay', title: 'Trace the V-signal', giver: 'JUNO', brief: S.JUNO.m4(moonB.name), reward: 260,
            stages: [{ type: 'land', target: this.siteTarget(site), text: `Land at the signal source on ${moonB.name}`, relay: true }] });
        } else {
          m = this.makeJumpMain();
          m.brief = S.JUNO.m5(m.stages[0].target.name);
        }
      } else if (!this.relaySystems.has(sys.key)) {
        // find this system's relay
        const cands = sys.bodies.filter((b) => b.landable && b.sites.some((id) => !sys.sites[id].used));
        const rng = this.rng(5);
        cands.sort((a, b) => (b.g + (b.hot ? 4 : 0)) - (a.g + (a.hot ? 4 : 0)));
        const b = cands[Math.min(cands.length - 1, rng.int(0, Math.min(2, cands.length - 1)))];
        const site = this.claimSite(b.i, 'relay');
        const gw = sys.bodies[sys.gateway];
        const dv = estimateDV(sys, gw, b);
        m = this.newMission({ main: true, kind: 'relay', title: `Find Vela's relay in ${sys.name}`, giver: 'MOTH', brief: `The V-signal repeats from ${b.name}. Land at the relay.`,
          reward: round5((120 + dv * 1.3) * this.depthMul * riskOf(sys, b).mul), tags: riskOf(sys, b).tags,
          stages: [{ type: 'land', target: this.siteTarget(site), text: `Land at the relay on ${b.name}`, relay: true }] });
      } else {
        m = this.makeJumpMain();
      }
      m.state = 'active';
      this.active.unshift(m);
      if (m.brief) g.say(m.giver || 'MOTH', m.brief);
      g.setTarget(this.targetOf(m), m.id);
      return m;
    }

    makeJumpMain() {
      const g = this.game;
      const sys = this.sys;
      const here = sys.desc;
      const range = g.jumpRange();
      const nb = g.galaxy.neighbors(here, range);
      let best = null;
      for (const q of nb) {
        const gain = q.desc.depth - here.depth;
        const score = gain - 0.15 * q.dist + (g.visited.has(q.desc.key) ? -5 : 0);
        if (!best || score > best.score) best = { q, score };
      }
      const q = best ? best.q : nb[0];
      const name = q.desc.name;
      const reward = round5((260 + 140 * q.dist) * (1 + 0.5 * here.depth));
      return this.newMission({ main: true, kind: 'jump', title: `Follow the signal to ${name}`, giver: 'MOTH', brief: '', reward,
        stages: [{ type: 'jump', target: { kind: 'system', key: q.desc.key, name }, text: `Escape ${sys.name} toward ${name}` }] });
    }

    claimSite(bodyIdx, kind) {
      const sys = this.sys;
      const b = sys.bodies[bodyIdx];
      let id = b.sites.find((s) => !sys.sites[s].used);
      if (id === undefined) id = b.sites[0];
      sys.sites[id].used = kind;
      return id;
    }

    releaseSite(m) {
      for (const st of m.stages) if (st.target && st.target.kind === 'site') this.sys.sites[st.target.site].used = false;
    }

    // ---------------- station and radio contracts
    offersAt(si) {
      let list = this.offers.get(si);
      if (!list) { list = []; this.offers.set(si, list); }
      let guard = 0;
      while (list.length < 3 && guard++ < 10) {
        const m = this.makeOffer(si, list.length + guard * 3);
        if (m) list.push(m);
      }
      return list;
    }

    makeOffer(si, salt) {
      const sys = this.sys;
      const rng = this.rng(si * 31 + salt);
      const st = sys.stations[si];
      const here = sys.bodies[st.body];
      const kind = rng.weighted([[4, 'courier'], [2, 'passenger'], [2.5, 'survey'], [2, 'orbit'], [1.5, 'rescue'], [sys.stars.length && this.sys.depth > 0.4 ? 1 : 0.4, 'corona'], [1.5, 'salvage']]);
      const keeper = st.keeper.name;
      if (kind === 'courier' || kind === 'passenger') {
        const dests = sys.stations.map((_, i) => i).filter((i) => i !== si);
        if (!dests.length) return null;
        const di = rng.pick(dests);
        const ds = sys.stations[di];
        const dB = sys.bodies[ds.body];
        const dv = estimateDV(sys, here, dB);
        const risk = riskOf(sys, dB);
        if (kind === 'courier') {
          const cargo = Math.round(rng.range(0.3, 2.2) * 10) / 10;
          const what = rng.pick(S.CARGO);
          return this.newMission({ kind, title: `Haul ${what} to ${ds.name}`, giver: keeper, brief: `${cargo} t of ${what}. Heavier ship, better pay.`, cargo, dv, tags: risk.tags,
            reward: round5(((45 + 1.25 * dv) * risk.mul + cargo * 30) * this.depthMul),
            stages: [{ type: 'land', target: this.stationTarget(di), text: `Deliver ${what} to ${ds.name}`, deliver: true }] });
        }
        const [who, quip] = rng.pick(S.PASSENGERS);
        return this.newMission({ kind, title: `Fly ${who} to ${ds.name}`, giver: keeper, brief: `“${quip}”`, cargo: 0.15, dv, tags: risk.tags,
          reward: round5((60 + 1.35 * dv) * risk.mul * this.depthMul),
          stages: [{ type: 'land', target: this.stationTarget(di), text: `Drop ${who} at ${ds.name}`, deliver: true }] });
      }
      if (kind === 'survey' || kind === 'rescue') {
        const cands = sys.bodies.filter((b) => b.landable && b.sites.some((id) => !sys.sites[id].used));
        if (!cands.length) return null;
        const b = rng.pick(cands);
        const site = b.sites.find((id) => !sys.sites[id].used);
        const dv = estimateDV(sys, here, b);
        const risk = riskOf(sys, b);
        if (kind === 'survey') {
          return this.newMission({ kind, title: `Survey marker on ${b.name}`, giver: keeper, brief: `Land at the marked site on ${b.name}. Data uploads on touchdown.`, dv, tags: risk.tags,
            reward: round5((50 + 1.2 * dv) * risk.mul * this.depthMul), siteKind: 'survey',
            stages: [{ type: 'land', target: this.siteTarget(site), text: `Land at the survey marker on ${b.name}`, claim: 'survey' }] });
        }
        const back = this.nearestStation(b.i, si);
        const dv2 = dv + estimateDV(sys, b, sys.bodies[sys.stations[back].body]);
        return this.newMission({ kind, title: `Rescue a pilot on ${b.name}`, giver: keeper, brief: `A courier went down on ${b.name}. Land next to the wreck, then bring them to ${sys.stations[back].name}.`, dv: dv2, tags: risk.tags,
          reward: round5((70 + 1.2 * dv2) * risk.mul * this.depthMul), siteKind: 'wreck',
          stages: [
            { type: 'land', target: this.siteTarget(site), text: `Land beside the wreck on ${b.name}`, claim: 'wreck', pickup: 0.2 },
            { type: 'land', target: this.stationTarget(back), text: `Bring the pilot to ${sys.stations[back].name}`, deliver: true },
          ] });
      }
      if (kind === 'orbit') {
        const cands = sys.bodies.filter((b) => b.kind !== 'star');
        const b = rng.pick(cands);
        const maxAlt = Math.round(b.R * (b.gas ? 0.6 : 0.5) + (b.terrain ? b.terrain.max : 0) + 20);
        const dv = estimateDV(sys, here, b) - asc(b) * 0.5 + estimateDV(sys, b, here) * 0.5;
        const risk = riskOf(sys, b);
        return this.newMission({ kind, title: `Low-orbit scan of ${b.name}`, giver: keeper, brief: `Complete one full orbit of ${b.name} with periapsis and apoapsis below ${maxAlt} m altitude.`, dv, tags: risk.tags,
          reward: round5((55 + 1.0 * dv) * risk.mul * this.depthMul),
          stages: [{ type: 'orbit', target: this.bodyTarget(b.i), maxAlt, revolutions: 1, text: `One full orbit of ${b.name} below ${maxAlt} m` }] });
      }
      if (kind === 'corona') {
        const star = sys.bodies[sys.stars[0]];
        const alt = Math.round(star.heatR * 0.8 - star.R);
        return this.newMission({ kind, title: `Corona sample from ${star.name}`, giver: keeper, brief: `Dip below ${alt} m above ${star.name}. Hot work: a heat shield helps.`, tags: ['heat'],
          reward: round5(320 * this.depthMul),
          stages: [{ type: 'flyby', target: this.bodyTarget(star.i), alt, text: `Pass within ${alt} m of ${star.name}'s surface` }] });
      }
      if (kind === 'salvage') {
        const cands = sys.bodies.filter((b) => b.kind !== 'star' && b.soi > 0);
        const b = rng.pick(cands);
        const obj = this.makeObject(b, rng);
        const back = this.nearestStation(b.i, si);
        const dv = estimateDV(sys, here, b) + estimateDV(sys, b, sys.bodies[sys.stations[back].body]) * 0.8;
        return this.newMission({ kind, title: `Salvage a pod at ${b.name}`, giver: keeper, brief: `A cargo pod is drifting in orbit around ${b.name}. Match its speed within 4 m/s, come within 30 m, then deliver it.`, dv, objId: obj.id,
          reward: round5((90 + 1.3 * dv) * this.depthMul), cargo: 0.8,
          stages: [
            { type: 'rendezvous', target: { kind: 'object', obj: obj.id }, text: `Rendezvous with the pod at ${b.name}`, pickup: 0.8 },
            { type: 'land', target: this.stationTarget(back), text: `Deliver the pod to ${sys.stations[back].name}`, deliver: true },
          ] });
      }
      return null;
    }

    makeObject(b, rng) {
      const sys = this.sys;
      const dist = Math.min(b.R * rng.range(1.7, 2.6), b.soi * 0.6);
      const o = { id: `obj${this.nextId}_${sys.objects.length}`, name: 'cargo pod', parent: b.i, dist, phase: rng.range(0, TAU), omega: Math.sqrt(b.mu / dist ** 3) * (rng.chance(0.8) ? 1 : -1), spin: rng.range(0, 6) };
      sys.objects.push(o);
      return o;
    }

    nearestStation(bodyIdx, fallback) {
      const sys = this.sys;
      const b = sys.bodies[bodyIdx];
      const P = Ph.bodiesAt(sys, this.game.sim.t);
      let best = fallback, bd = Infinity;
      sys.stations.forEach((s, i) => {
        const d = Math.hypot(P.x[s.body] - P.x[b.i], P.y[s.body] - P.y[b.i]) + (s.body === bodyIdx ? -1e6 : 0);
        if (d < bd) { bd = d; best = i; }
      });
      return best;
    }

    makeRadioOffer() {
      const sys = this.sys;
      if (!sys.stations.length) return;
      const si = this.game.rand.int(0, sys.stations.length - 1);
      const m = this.makeOffer(si, 999 + this.nextId);
      if (!m || m.kind === 'courier' || m.kind === 'passenger') return;
      m.giver = 'RADIO';
      m.radio = true;
      m.expires = this.game.sim.t + 240;
      this.radio.push(m);
      this.game.msg(`Incoming contract: ${m.title} — ₵${m.reward}. Open the map (T) to review.`, 'radio');
      this.game.audio.beep(880, 0.08); this.game.audio.beep(1320, 0.1, 0.1);
    }

    accept(m) {
      const g = this.game;
      if (this.active.filter((q) => !q.main).length >= 4) { g.msg('Contract limit reached (4). Finish one first.', 'warn'); return false; }
      for (const [si, list] of this.offers) { const i = list.indexOf(m); if (i >= 0) list.splice(i, 1); void si; }
      const ri = this.radio.indexOf(m); if (ri >= 0) this.radio.splice(ri, 1);
      m.state = 'active';
      for (const st of m.stages) if (st.claim && st.target.kind === 'site') this.sys.sites[st.target.site].used = st.claim;
      if (m.cargo && !m.stages.some((s) => s.pickup)) { g.ship.cargo += m.cargo; m.cargoLoaded = true; }
      this.active.push(m);
      g.msg(`Accepted: ${m.title} (₵${m.reward})`, 'ok');
      g.setTarget(this.targetOf(m), m.id);
      g.audio.beep(660, 0.07);
      return true;
    }

    abandon(m) {
      if (m.main) return;
      const i = this.active.indexOf(m);
      if (i < 0) return;
      this.active.splice(i, 1);
      this.releaseSite(m);
      if (m.cargoLoaded) this.game.ship.cargo = Math.max(0, this.game.ship.cargo - m.cargo);
      this.game.msg(`Abandoned: ${m.title}`, 'warn');
      if (this.game.targetSource === m.id) this.game.targetNextMission();
    }

    // ---------------- progress
    onLanded(body, ang) {
      const sys = this.sys;
      for (const m of this.active.slice()) {
        const st = m.stages[m.stage];
        if (!st || st.type !== 'land') continue;
        const t = st.target;
        let tb, ta;
        if (t.kind === 'station') { tb = sys.stations[t.station].body; ta = sys.stations[t.station].ang; }
        else { tb = sys.sites[t.site].body; ta = sys.sites[t.site].ang; }
        if (tb !== body) continue;
        const off = Math.abs(wrapAngle(ang - ta)) * sys.bodies[body].R;
        if (off <= CFG.LANDING.siteRadius) this.completeStage(m);
        else this.game.msg(`${Math.round(off)} m from the ${t.kind === 'station' ? 'pad' : 'marker'}. Hop closer (within ${CFG.LANDING.siteRadius} m).`, 'warn');
      }
    }

    /** Per-frame checks for orbit, flyby and rendezvous stages. */
    update(dt) {
      const g = this.game;
      const sys = this.sys;
      const ship = g.ship;
      const n = g.sim.n;
      const t = g.sim.t;
      for (const m of this.active.slice()) {
        const st = m.stages[m.stage];
        if (!st) continue;
        if (st.type === 'orbit') this.checkOrbit(m, st, dt);
        else if (st.type === 'flyby') {
          const bi = st.target.body;
          const o = g.sim.world.eph.slot(n);
          const d = Math.hypot(ship.st.x - g.sim.world.eph.X[o + bi], ship.st.y - g.sim.world.eph.Y[o + bi]);
          if (d - sys.bodies[bi].R < st.alt && !ship.dead) this.completeStage(m);
        } else if (st.type === 'rendezvous') {
          const ob = sys.objects.find((q) => q.id === st.target.obj);
          if (!ob) continue;
          const p = g.objectState(ob, t);
          const d = Math.hypot(ship.st.x - p.x, ship.st.y - p.y);
          const v = Math.hypot(ship.st.vx - p.vx, ship.st.vy - p.vy);
          if (d < 30 && v < 4 && !ship.landed) {
            sys.objects.splice(sys.objects.indexOf(ob), 1);
            this.completeStage(m);
          } else if (d < 60 && v >= 4) m.hint = `Too fast: ${v.toFixed(1)} m/s relative (need < 4)`;
          else m.hint = null;
        }
      }
      // radio contracts
      this.radio = this.radio.filter((m) => m.expires > t);
      this.radioTimer -= dt;
      if (this.radioTimer <= 0) {
        this.radioTimer = 150 + g.rand.range(0, 90);
        if (this.radio.length < 2 && !ship.landed) this.makeRadioOffer();
      }
    }

    checkOrbit(m, st, dt) {
      const g = this.game, ship = g.ship, sys = this.sys;
      const bi = st.target.body;
      const b = sys.bodies[bi];
      let prog = this.orbitProg.get(m.id) || { t: 0, ang: 0, last: null };
      const reset = () => { prog = { t: 0, ang: 0, last: null }; this.orbitProg.set(m.id, prog); m.hint = null; };
      if (ship.landed || ship.st.dom !== bi) return reset();
      const n = g.sim.n;
      const o = g.sim.world.eph.slot(n);
      const rx = ship.st.x - g.sim.world.eph.X[o + bi], ry = ship.st.y - g.sim.world.eph.Y[o + bi];
      const v = Ph.bodyVel(sys, bi, n * H, { x: 0, y: 0 });
      const el = Ph.orbitElements(rx, ry, ship.st.vx - v.x, ship.st.vy - v.y, b.mu);
      const floor = b.R + (b.terrain ? b.terrain.max : 0) + 6;
      const ok = el.e < 1 && el.rp > floor && el.ra < b.soi * 0.74 && (!st.maxAlt || (el.ra - b.R <= st.maxAlt));
      if (!ok) {
        if (st.maxAlt && el.e < 1 && el.rp > floor && el.ra - b.R > st.maxAlt) m.hint = `Apoapsis too high: lower it below ${st.maxAlt} m`;
        else m.hint = null;
        return reset();
      }
      m.hint = null;
      if (st.revolutions) {
        const a = Math.atan2(ry, rx);
        if (prog.last !== null) prog.ang += Math.abs(wrapAngle(a - prog.last));
        prog.last = a;
        m.progress = Math.min(1, prog.ang / (TAU * st.revolutions));
        if (prog.ang >= TAU * st.revolutions) this.completeStage(m);
      } else {
        prog.t += dt;
        m.progress = Math.min(1, prog.t / st.hold);
        if (prog.t >= st.hold) this.completeStage(m);
      }
      this.orbitProg.set(m.id, prog);
    }

    completeStage(m) {
      const g = this.game;
      const st = m.stages[m.stage];
      if (st.pickup) { g.ship.cargo += st.pickup; m.cargoLoaded = true; m.cargo = st.pickup; g.msg(st.type === 'rendezvous' ? 'Pod secured in the cargo clamp.' : 'Pilot aboard. "Thank you! I owe you a drink. Or a lot of drinks."', 'ok'); }
      if (st.relay) this.onRelay(m);
      m.stage++;
      m.progress = 0;
      if (m.stage >= m.stages.length) this.complete(m);
      else {
        g.audio.chime(false);
        if (g.targetSource === m.id) g.setTarget(this.targetOf(m), m.id);
      }
    }

    complete(m) {
      const g = this.game;
      const i = this.active.indexOf(m);
      if (i >= 0) this.active.splice(i, 1);
      m.state = 'done';
      if (m.cargoLoaded) g.ship.cargo = Math.max(0, g.ship.cargo - m.cargo);
      this.releaseSite(m);
      g.earn(m.reward, m.title);
      g.stats.missions++;
      g.audio.chime(true);
      if (m.main) {
        if (m.kind === 'relay') { this.relayCount++; this.relaySystems.add(this.sys.key); }
        this.mainStep++;
        this.makeMain();
      } else if (g.targetSource === m.id) g.targetNextMission();
    }

    onRelay(m) {
      const g = this.game;
      const i = this.relayCount;
      g.say('VELA', S.velaLog(i), { long: true });
      g.stats.relays++;
    }

    /** Distance (m) from the ship to a mission's current target, or null. */
    distanceTo(m) {
      const t = this.targetOf(m);
      const r = this.game.resolveTarget(t);
      if (!r || r.x === undefined) return null;
      return r.surfDist !== undefined ? r.surfDist : Math.hypot(r.x - this.game.shipX, r.y - this.game.shipY);
    }
  }

  EV.Missions = { Missions, estimateDV, riskOf };
})(window.EV = window.EV || {});
