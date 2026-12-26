// In-page autopilot used by browser scenarios. Installs window.__bot(mode).
module.exports.install = async (page) => {
  await page.evaluate(() => {
    const g = EV.app.game;
    const H = EV.CFG.H;
    const orig = g.frame.bind(g);
    window.__botMode = null;
    window.__botLog = [];
    const hold = EV.app.input.hold;
    function rel(bi) {
      const st = g.ship.st, P = g.P, b = g.sys.bodies[bi];
      const rx = g.shipX - P.x[bi], ry = g.shipY - P.y[bi];
      const vx = st.vx - P.vx[bi], vy = st.vy - P.vy[bi];
      return { b, rx, ry, vx, vy, el: EV.Physics.orbitElements(rx, ry, vx, vy, b.mu) };
    }
    function point(angle) {
      const err = EV.U.wrapAngle(angle - g.ship.angle);
      // use turn keys with a simple PD
      const w = g.ship.omega;
      const want = Math.sign(err) * Math.min(Math.sqrt(2 * 3 * Math.abs(err)), 3);
      hold.left = want - w > 0.15; hold.right = want - w < -0.15;
      return Math.abs(err);
    }
    window.__bots = {
      orbit(target) {
        const bi = target;
        const R = rel(bi);
        const alt = Math.hypot(R.rx, R.ry) - R.b.R;
        const up = Math.atan2(R.ry, R.rx);
        const east = up - Math.PI / 2;
        hold.engine = false; hold.left = hold.right = hold.pro = false;
        const el = R.el;
        const apAlt = el.ra - R.b.R, peAlt = el.rp - R.b.R;
        if (g.ship.landed) { hold.engine = true; return 'liftoff'; }
        if (alt < 25 && apAlt < 60) { point(up); hold.engine = true; return 'climb'; }
        if (apAlt < 110 && el.e < 1) { const e = point(up - 0.9); hold.engine = e < 0.3; return 'turn'; }
        if (peAlt < 50) {
          const vr = (R.vx * R.rx + R.vy * R.ry) / Math.hypot(R.rx, R.ry);
          if (vr > 3) return 'coast';
          hold.pro = true;
          const pa = Math.atan2(R.vy, R.vx);
          hold.engine = Math.abs(EV.U.wrapAngle(pa - g.ship.angle)) < 0.2;
          return 'circ';
        }
        hold.pro = false;
        return 'orbit';
      },
    };
    g.frame = (dt) => {
      if (window.__botMode) {
        const s = window.__bots[window.__botMode.name](window.__botMode.arg);
        if (window.__botLog[window.__botLog.length - 1] !== s) window.__botLog.push(s);
      }
      orig(dt);
    };
  });
};

// Places the ship `alt` metres above a body's surface at angle `ang`, moving with the body
// plus (vr, vt) radial/tangential speed. Used to set up landing tests quickly.
module.exports.teleport = async (page, bi, ang, alt, vr, vt) => {
  await page.evaluate((bi, ang, alt, vr, vt) => {
    const g = EV.app.game, sim = g.sim, ship = g.ship, st = ship.st, H = EV.CFG.H;
    const b = g.sys.bodies[bi];
    const P = EV.Physics.bodiesAt(g.sys, sim.n * H);
    const r = EV.Universe.surfaceR(b, ang) + alt;
    const ux = Math.cos(ang), uy = Math.sin(ang);
    st.x = P.x[bi] + r * ux; st.y = P.y[bi] + r * uy;
    st.vx = P.vx[bi] + vr * ux - vt * uy; st.vy = P.vy[bi] + vr * uy + vt * ux;
    const a = sim.world.accel(st.x, st.y, sim.n, {});
    st.gx = a.ax; st.gy = a.ay; st.dom = a.dom; st.planet = a.planet;
    ship.landed = null; ship.omega = 0; ship.power = 0; ship.angle = ang;
    ship.prev.x = st.x; ship.prev.y = st.y; ship.prev.angle = ship.angle;
    sim.pred.reset(st, sim.n);
    g.cam.initialized = false;
  }, bi, ang, alt, vr, vt);
};
