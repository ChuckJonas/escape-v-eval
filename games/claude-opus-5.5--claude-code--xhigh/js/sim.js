/* Escape-V — one physics step of the ship in its world: controls, engine,
 * takeoff, integration, touchdown, debris and hazards. Emits events for the
 * game layer (landed, liftoff, damage, death). Frame-rate independent: the
 * game calls tick() a whole number of times per frame. */
(function (EV) {
  'use strict';
  const CFG = EV.CFG;
  const H = CFG.H;
  const Ph = EV.Physics;
  const { wrapAngle } = EV.U;
  const { surfaceR } = EV.Universe;

  class Sim {
    constructor(sys, ship, startStep) {
      this.sys = sys;
      this.ship = ship;
      const cap = Math.ceil(CFG.PRED.horizonScanner / H) + 1200;
      this.world = new Ph.World(sys, cap + 600);
      this.pred = new EV.Predictor(this.world, cap);
      this.n = startStep || 0;
      this.events = [];
      this._rv = { x: 0, y: 0 };
      this._th = { x: 0, y: 0 };
      this._a = { x: 0, y: 0 };
    }

    get t() { return this.n * H; }

    /** Advances one fixed step. input: {left,right,pro,retro,engine}. */
    tick(input) {
      const ship = this.ship;
      const world = this.world;
      const st = ship.st;
      if (ship.dead) { this.tickWreck(); return; }
      ship.prev.x = st.x; ship.prev.y = st.y; ship.prev.angle = ship.angle;

      const refV = ship.refVelocity(world, this.n, this._rv);
      ship.attitude(input, refV);
      const power = ship.engine(input.engine);
      const th = ship.thrustAccel(this._th);

      if (ship.landed) {
        ship.syncLanded(world, this.n);
        ship.prev.x = st.x; ship.prev.y = st.y;
        let lift = false;
        if (power > 0) {
          // net acceleration along the surface normal, in the body's frame
          const b = ship.landed.body;
          const A = world.eph.accelOf(b, world.eph.slot(this.n), this._a);
          const nx = Math.cos(ship.angle), ny = Math.sin(ship.angle);
          const up = (st.gx - A.x + th.x) * nx + (st.gy - A.y + th.y) * ny;
          lift = up > 0.05;
        }
        if (!lift) {
          this.n++;
          ship.syncLanded(world, this.n);
          this.hazards();
          return;
        }
        this.events.push({ type: 'liftoff', body: ship.landed.body });
        ship.landed = null;
      }

      Ph.step(world, st, this.n, th.x, th.y);
      this.n++;

      const c = world.contact(st.x, st.y, this.n, st.planet, CFG.SHIP.contact);
      if (c >= 0) this.touchdown(c);
      else {
        const rh = world.rockHit(st.x, st.y, this.n);
        if (rh) this.hitRock(rh);
      }
      if (!ship.dead) this.hazards();
    }

    touchdown(c) {
      const ship = this.ship;
      const st = ship.st;
      const world = this.world;
      const b = this.sys.bodies[c];
      if (b.kind === 'star') return this.die(b.type === 'blackhole' ? `Crossed the event horizon of ${b.name}` : `Burned up in ${b.name}`, { gone: true });
      if (b.gas) return this.die(`Crushed in the clouds of ${b.name}`, { gone: true });
      const o = world.eph.slot(this.n);
      const ang = Math.atan2(st.y - world.eph.Y[o + c], st.x - world.eph.X[o + c]);
      const normal = Ph.surfaceNormal(b, ang);
      const vb = Ph.bodyVel(this.sys, c, this.n * H, { x: 0, y: 0 });
      const speed = Math.hypot(st.vx - vb.x, st.vy - vb.y);
      const tilt = Math.abs(wrapAngle(ship.angle - normal)) * 180 / Math.PI;
      const v = ship.assessTouchdown(speed, tilt);
      if (v.verdict === 'fatal') return this.die(`Crashed into ${b.name} at ${speed.toFixed(1)} m/s`, { body: c, ang });
      const from = ship.angle;
      ship.landOn(world, c, ang, this.n);
      ship.landed.settle = wrapAngle(from - ship.angle);
      if (v.damage > 0) this.damage(v.damage, `Rough landing on ${b.name}`);
      this.events.push({ type: 'landed', body: c, ang, speed, tilt, verdict: v.verdict, damage: v.damage });
    }

    hitRock(rh) {
      const belt = this.sys.belts[rh.belt];
      const rock = belt.rocks[rh.rock];
      const st = this.ship.st;
      const a = rock.ang + belt.omega * this.t;
      const rvx = st.vx + belt.omega * rock.r * Math.sin(a);
      const rvy = st.vy - belt.omega * rock.r * Math.cos(a);
      const speed = Math.hypot(rvx, rvy);
      rock.alive = false;
      EV.Universe.buildBeltBins(belt);
      this.events.push({ type: 'rock', x: rock.r * Math.cos(a), y: rock.r * Math.sin(a), size: rock.size, speed });
      this.damage(Math.max(4, CFG.HAZARD.debrisDamage * speed), `Hit by debris at ${speed.toFixed(0)} m/s`);
    }

    /** Heat from stars, radiation from pulsar beams and gas giant belts. */
    hazards() {
      const ship = this.ship;
      const st = ship.st;
      const Z = CFG.HAZARD;
      const o = this.world.eph.slot(this.n);
      const X = this.world.eph.X, Y = this.world.eph.Y;
      let heat = 0, rad = 0, cause = '';
      for (const i of this.sys.stars) {
        const s = this.sys.bodies[i];
        const dx = st.x - X[o + i], dy = st.y - Y[o + i];
        const d2 = dx * dx + dy * dy;
        const q = (s.heatR * s.heatR) / Math.max(d2, 1);
        if (q > heat) heat = q;
        if (s.beam) {
          const beamA = s.beam.omega * this.t;
          const a = Math.atan2(dy, dx);
          const off = Math.min(Math.abs(wrapAngle(a - beamA)), Math.abs(wrapAngle(a - beamA - Math.PI)));
          if (off < s.beam.width && d2 < this.sys.edgeR * this.sys.edgeR) { rad += Z.radBeamDps; cause = `Pulsar beam of ${s.name}`; }
        }
      }
      const p = st.planet;
      if (p >= 0) {
        const b = this.sys.bodies[p];
        if (b.radBelt) {
          const d = Math.hypot(st.x - X[o + p], st.y - Y[o + p]);
          if (d > b.radBelt.r1 && d < b.radBelt.r2) { rad += Z.radBeltDps; cause = `Radiation belt of ${b.name}`; }
        }
      }
      ship.heat = heat;
      ship.rad = rad * ship.stats.radFactor;
      if (heat > 1) {
        const dps = Math.min(Z.heatMaxDps, Z.heatDps * (heat - 1)) * ship.stats.heatFactor;
        this.damage(dps * H, 'Overheated near the star', true);
      }
      if (rad > 0) this.damage(ship.rad * H, cause, true);
    }

    damage(amount, cause, continuous) {
      const ship = this.ship;
      if (ship.dead || amount <= 0) return;
      ship.hull -= amount;
      if (!continuous) this.events.push({ type: 'damage', amount, cause });
      ship.lastDamage = { cause, t: this.t };
      if (ship.hull <= 0) { ship.hull = 0; this.die(cause); }
    }

    /** After the end: the wreck rests where it hit, or drifts on under gravity until it does. */
    tickWreck() {
      const ship = this.ship, st = ship.st, world = this.world;
      ship.prev.x = st.x; ship.prev.y = st.y; ship.prev.angle = ship.angle;
      const w = ship.wreck;
      if (w && w.gone) { this.n++; return; }
      if (!w) {
        Ph.step(world, st, this.n, 0, 0);
        this.n++;
        const c = world.contact(st.x, st.y, this.n, st.planet, CFG.SHIP.contact);
        if (c >= 0) {
          const o = world.eph.slot(this.n);
          const b = this.sys.bodies[c];
          ship.wreck = b.kind === 'star' || b.gas ? { gone: true } : { body: c, ang: Math.atan2(st.y - world.eph.Y[o + c], st.x - world.eph.X[o + c]) };
        }
        return;
      }
      this.n++;
      const o = world.eph.slot(this.n);
      const b = this.sys.bodies[w.body];
      const r = surfaceR(b, w.ang) + 1;
      st.x = world.eph.X[o + w.body] + r * Math.cos(w.ang);
      st.y = world.eph.Y[o + w.body] + r * Math.sin(w.ang);
      const vb = Ph.bodyVel(this.sys, w.body, this.n * H, this._rv);
      st.vx = vb.x; st.vy = vb.y;
    }

    die(cause, wreck) {
      const ship = this.ship;
      if (ship.dead) return;
      ship.dead = true;
      ship.wreck = wreck || null;
      ship.power = 0;
      ship.landed = null;
      ship.hull = 0;
      // debris flies in the frame of whatever the ship hit (or its own, in open space)
      let fvx = ship.st.vx, fvy = ship.st.vy, nx = 0, ny = 0;
      if (wreck && wreck.body !== undefined) {
        const vb = Ph.bodyVel(this.sys, wreck.body, this.n * H, { x: 0, y: 0 });
        fvx = vb.x; fvy = vb.y; nx = Math.cos(wreck.ang); ny = Math.sin(wreck.ang);
      }
      this.events.push({ type: 'dead', cause, x: ship.st.x, y: ship.st.y, vx: fvx, vy: fvy, nx, ny });
    }

    /** Refreshes the predicted path (call once per frame after the ticks). */
    predict(budget) {
      this.pred.sync(this.ship, this.n);
      if (!this.ship.landed && !this.ship.dead) this.pred.extend(budget, Math.round(this.ship.stats.horizon / H));
    }
  }

  EV.Sim = Sim;
})(window.EV = window.EV || {});
