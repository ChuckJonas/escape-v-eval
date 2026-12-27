// ============================================================================
// ESCAPE-V :: 10-world.js
// Bodies, Keplerian orbits, procedural star systems, and the endless universe.
//
// Model: every body follows a *scripted* Keplerian orbit around its parent (or
// around the system barycentre). Nothing integrates the bodies themselves, so
// orbits are perfectly stable, cheap, and predictable. The ship is the only
// free particle: it feels Newtonian gravity from every body in range. That is
// the simplification that keeps the game fast and the orbits trustworthy.
//
// A body's position is the system centre plus the sum of the orbit offsets of
// every body in its ancestry chain (`b.orbits`). Chains are at most three deep
// (moon -> planet -> star), which keeps the gravity loop tight.
// ============================================================================

// Body kind constants.
const B_STAR = 0, B_PLANET = 1, B_MOON = 2, B_STATION = 3,
      B_ROCK = 4, B_DEBRIS = 5, B_ANOMALY = 6, B_BLACKHOLE = 7;

let BODY_ID = 1;

// ---------------------------------------------------------------------------
// Orbital elements. An orbit is {a, e, w, phase, n, mu} where `n` is the
// signed mean motion (rad/s) and `phase` the mean anomaly at t = 0. World
// coordinates use the screen convention: +x right, +y down, so a positive
// angular rate looks clockwise on screen.
// ---------------------------------------------------------------------------
function orbitPos(orb, t, out) {
  const M = orb.phase + orb.n * t;
  let E;
  if (orb.e < 1e-6) {
    E = M;
  } else {
    // Newton-Raphson on E - e sin E = M. Small eccentricities converge fast.
    E = M + orb.e * Math.sin(M);
    for (let i = 0; i < 5; i++) {
      const s = Math.sin(E), c = Math.cos(E);
      E -= (E - orb.e * s - M) / (1 - orb.e * c);
    }
  }
  const cE = Math.cos(E), sE = Math.sin(E);
  // Position in the orbital plane, periapsis along +x'.
  const px = orb.a * (cE - orb.e);
  const py = orb.a * Math.sqrt(1 - orb.e * orb.e) * sE;
  const cw = orb.cw, sw = orb.sw;
  out.x = px * cw - py * sw;
  out.y = px * sw + py * cw;
  return out;
}

// Velocity of a body on its orbit (collisions, landing, relative motion).
function orbitVel(orb, t, out) {
  const M = orb.phase + orb.n * t;
  let E;
  if (orb.e < 1e-6) E = M;
  else {
    E = M + orb.e * Math.sin(M);
    for (let i = 0; i < 5; i++) {
      const s = Math.sin(E), c = Math.cos(E);
      E -= (E - orb.e * s - M) / (1 - orb.e * c);
    }
  }
  const cE = Math.cos(E), sE = Math.sin(E);
  const dEdt = Math.sqrt(orb.mu / (orb.a * orb.a * orb.a)) / (1 - orb.e * cE);
  const vx0 = -orb.a * sE * dEdt;
  const vy0 = orb.a * Math.sqrt(1 - orb.e * orb.e) * cE * dEdt;
  const cw = orb.cw, sw = orb.sw;
  out.x = vx0 * cw - vy0 * sw;
  out.y = vx0 * sw + vy0 * cw;
  return out;
}

function makeOrbit(a, e, mu, phase, dirSign) {
  const n = Math.sqrt(mu / (a * a * a)) * (dirSign === undefined ? 1 : dirSign);
  const w = Math.random() * TAU; // replaced by the caller's rng below
  return { a, e, w, phase: phase === undefined ? Math.random() * TAU : phase,
           n, mu, cw: 1, sw: 0 };
}

// ---------------------------------------------------------------------------
// Name generation. Deliberately sterile-catalogue mixed with a few human words;
// that is the tone of the whole game.
// ---------------------------------------------------------------------------
const GREEK = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta',
  'Theta', 'Iota', 'Kappa', 'Lambda', 'Mu', 'Nu', 'Xi', 'Omicron', 'Pi',
  'Rho', 'Sigma', 'Tau', 'Upsilon', 'Phi', 'Chi', 'Psi', 'Omega'];
const SYL_A = ['Car', 'Vel', 'Tor', 'Mir', 'Zen', 'Ost', 'Kal', 'Ryn', 'Bel',
  'Cor', 'Hal', 'Nes', 'Quir', 'Sol', 'Tal', 'Veg', 'Wen', 'Yax', 'Zhu', 'Ael'];
const SYL_B = ['da', 'vos', 'rin', 'tia', 'kesh', 'lund', 'mara', 'nor', 'pea',
  'qua', 'ris', 'sen', 'to', 'una', 'vis', 'wa', 'xes', 'yul', 'zee', 'a'];
const SYL_C = ['Prime', 'Minor', 'Major', 'IX', 'VII', 'III', 'II', 'V', 'X', 'IV'];

function sylName(rng) {
  let s = rng.pick(SYL_A) + rng.pick(SYL_B);
  if (rng() < 0.35) s += rng.pick(SYL_B);
  return s;
}

function bodyName(rng, kind, extra) {
  if (kind === B_STAR) {
    const style = rng();
    if (style < 0.4) return 'HD ' + rng.int(1000, 99999);
    if (style < 0.7) return 'Kepler-' + rng.int(100, 9000);
    if (style < 0.85) return 'Gliese ' + rng.int(100, 900);
    return sylName(rng) + ' ' + rng.pick(SYL_C);
  }
  if (kind === B_PLANET) {
    if (rng() < 0.5) return sylName(rng) + ' ' + rng.pick(['I', 'II', 'III', 'IV', 'V', 'VI']);
    return sylName(rng) + '-' + rng.int(1, 99);
  }
  if (kind === B_MOON) return extra + ' ' + rng.pick(GREEK) + ' ' + rng.int(1, 9);
  if (kind === B_STATION) {
    if (rng() < 0.5) return 'Station ' + rng.pick(GREEK) + '-' + rng.int(1, 99);
    return sylName(rng) + ' Station';
  }
  if (kind === B_ROCK) return rng.pick(['Rock', 'Stone', 'Shard', 'Fragment']) + ' ' + rng.int(100, 999);
  if (kind === B_DEBRIS) return 'Debris ' + rng.int(100, 999);
  if (kind === B_ANOMALY) return 'Signal ' + rng.pick(['?', '!!', '??', '...']) + ' ' + rng.int(10, 99);
  if (kind === B_BLACKHOLE) return 'Hole ' + rng.int(1, 99);
  return 'Unknown';
}

// ---------------------------------------------------------------------------
// Body factory
// ---------------------------------------------------------------------------
function makeBody(opts) {
  return {
    id: BODY_ID++,
    kind: opts.kind,
    name: opts.name,
    parent: opts.parent || null,   // body this orbits (null = orbits system centre)
    system: opts.system || null,
    orbit: opts.orbit || null,
    orbits: null,                  // ancestry chain of orbits, filled in later
    mu: opts.mu || 0,
    radius: opts.radius || 0,
    color: opts.color || '#8899aa',
    color2: opts.color2 || null,
    // features
    atmo: opts.atmo || 0,          // atmosphere radius multiplier (0 = none)
    heat: opts.heat || 0,          // 0..1 heat hazard strength
    rad: opts.rad || 0,            // 0..1 radiation belt strength
    rings: opts.rings || 0,        // 0..1 ring visibility
    settlement: !!opts.settlement, // can be landed on, has services
    services: opts.services || null,
    hazard: opts.hazard || 0,      // 0..1 general danger rating
    salvage: opts.salvage || 0,    // debris value multiplier
    discovered: false,
    x: 0, y: 0, vx: 0, vy: 0,     // world state, refreshed each frame
    spin: opts.spin || 0,
    tag: opts.tag || '',
    isPrimary: !!opts.isPrimary,
  };
}

// Build the ancestry chain (list of orbit objects whose offsets sum to the
// body's position relative to the system centre).
function linkChains(sys) {
  for (const b of sys.bodies) {
    const chain = [];
    let cur = b;
    while (cur) {
      if (cur.orbit) chain.push(cur.orbit);
      cur = cur.parent;
    }
    b.orbits = chain;
  }
}

// ---------------------------------------------------------------------------
// System generation
// ---------------------------------------------------------------------------
function systemRadiusFor(depth, rng) {
  // Systems get larger and more spread out with depth.
  return 3200 * (1 + 0.55 * depth) * rng.range(0.85, 1.2);
}

function makeServices(rng, depth) {
  return {
    fuel: true,
    repair: true,
    upgrades: rng.chance(0.55 + depth * 0.05),
    missions: true,
    priceMod: rng.range(0.8, 1.4),
  };
}

function generateSystem(depth, cx, cy, rng) {
  const sysRadius = systemRadiusFor(depth, rng);
  const sys = {
    depth, cx, cy, radius: sysRadius,
    name: 'System ' + depth,
    bodies: [],
    stars: [],
    danger: 0,
    discovered: false,
  };

  // --- star(s) ----------------------------------------------------------
  const starMu = 1.05e6 * (1 + 0.45 * depth);
  const binary = depth >= 1 && rng.chance(0.14);
  if (binary) {
    // Two stars orbiting their common barycentre (the system centre).
    const mu0 = starMu * 0.62, mu1 = starMu * 0.38;
    const sep = sysRadius * 0.09;
    const w = rng() * TAU;
    const n = Math.sqrt((mu0 + mu1) / (sep * sep * sep));
    const a0 = sep * mu1 / (mu0 + mu1), a1 = sep * mu0 / (mu0 + mu1);
    const o0 = { a: a0, e: 0, w, phase: 0, n, mu: mu1, cw: Math.cos(w), sw: Math.sin(w) };
    const o1 = { a: a1, e: 0, w, phase: Math.PI, n, mu: mu0, cw: Math.cos(w), sw: Math.sin(w) };
    const s0 = makeBody({ kind: B_STAR, name: bodyName(rng, B_STAR), system: sys,
      parent: null, orbit: o0, mu: mu0, radius: rng.range(130, 220),
      color: rng.pick(PALETTE.star), heat: 1, hazard: 0.4 + depth * 0.05, isPrimary: true });
    const s1 = makeBody({ kind: B_STAR, name: bodyName(rng, B_STAR), system: sys,
      parent: null, orbit: o1, mu: mu1, radius: rng.range(90, 160),
      color: rng.pick(PALETTE.star), heat: 1, hazard: 0.4 + depth * 0.05 });
    sys.bodies.push(s0, s1);
    sys.stars.push(s0, s1);
  } else {
    const st = makeBody({
      kind: B_STAR, name: bodyName(rng, B_STAR), system: sys,
      parent: null, orbit: null, mu: starMu,
      radius: rng.range(120, 260) * (1 + depth * 0.06),
      color: rng.pick(PALETTE.star), heat: 1, hazard: 0.4 + depth * 0.05,
      isPrimary: true,
    });
    sys.bodies.push(st);
    sys.stars.push(st);
  }

  const star = sys.stars[0];

  // --- planets -----------------------------------------------------------
  const nPlanets = clamp(3 + Math.floor(depth * 0.7) + rng.int(0, 2), 3, 8);
  const dir = rng.chance(0.75) ? 1 : -1;   // most systems rotate one way
  const HILL_PLANETS = 4;
  // Orbital distances form a gentle geometric progression so the whole system
  // stays compact and fast ("small, fast solar system"). The total spread of
  // orbital distances is bounded by `spread`, independent of planet count.
  const spread = rng.range(6, 13);
  const ratio = Math.pow(spread, 1 / Math.max(1, nPlanets - 1));
  let a = sysRadius * rng.range(0.12, 0.2);
  for (let i = 0; i < nPlanets; i++) {
    const gas = rng() < 0.3 + depth * 0.03;
    const pr = gas ? rng.range(70, 130) : rng.range(30, 80);
    const gravity = rng.range(1.6, 4.6) * (gas ? 1.5 : 1);
    // Hill-sphere floor: a planet can only hold a stable orbit inside ~0.5 of
    // its Hill radius, so force r_H >= HILL_PLANETS * pr. Without this, a
    // close-in planet's Hill sphere would be smaller than itself and no orbit
    // would be possible at all.
    const aMin = HILL_PLANETS * Math.cbrt(3 * star.mu / gravity) * Math.cbrt(pr);
    a = Math.max(a, aMin);
    const e = rng() < 0.55 ? rng.range(0, 0.12) : rng.range(0.05, 0.3);
    const orbit = makeOrbit(a, e, star.mu, rng() * TAU, dir);
    orbit.w = rng() * TAU; orbit.cw = Math.cos(orbit.w); orbit.sw = Math.sin(orbit.w);
    const planet = makeBody({
      kind: B_PLANET, name: bodyName(rng, B_PLANET), system: sys,
      parent: star, orbit, mu: gravity * pr * pr, radius: pr,
      color: gas ? rng.pick(PALETTE.gas) : rng.pick(PALETTE.rock),
      color2: gas ? rng.pick(PALETTE.gas) : rng.pick(PALETTE.ice),
      atmo: gas ? rng.range(1.25, 1.7) : (rng.chance(0.3) ? rng.range(1.06, 1.18) : 0),
      heat: 0,
      rad: rng.chance(0.18 + depth * 0.04) ? rng.range(0.3, 1) : 0,
      rings: gas && rng.chance(0.5) ? rng.range(0.4, 1) : 0,
      settlement: !gas && rng.chance(0.4),
      hazard: 0.2 + depth * 0.06 + (e > 0.15 ? 0.2 : 0),
      spin: rng.range(-0.4, 0.4),
    });
    // Heat hazard: only very close-in planets scorch, and gently.
    planet.heat = clamp(1 - a / (sysRadius * 0.22), 0, 1) * 0.55;
    if (planet.settlement) planet.services = makeServices(rng, depth);
    sys.bodies.push(planet);

    // --- moons -----------------------------------------------------------
    const nMoons = gas ? rng.int(1, 3) : (rng.chance(0.5) ? rng.int(0, 2) : 0);
    let ma = pr * rng.range(2.2, 3.2);
    for (let m = 0; m < nMoons; m++) {
      const mr = rng.range(9, 26);
      const mgrav = rng.range(0.8, 2.2);
      const mo = makeOrbit(ma, rng.range(0, 0.1), planet.mu, rng() * TAU,
                           rng.chance(0.85) ? dir : -dir);
      mo.w = rng() * TAU; mo.cw = Math.cos(mo.w); mo.sw = Math.sin(mo.w);
      const moon = makeBody({
        kind: B_MOON, name: bodyName(rng, B_MOON, planet.name), system: sys,
        parent: planet, orbit: mo, mu: mgrav * mr * mr, radius: mr,
        color: rng.pick(PALETTE.rock), color2: rng.pick(PALETTE.ice),
        hazard: 0.1 + depth * 0.04,
      });
      if (rng.chance(0.25)) { moon.settlement = true; moon.services = makeServices(rng, depth); }
      sys.bodies.push(moon);
      ma *= rng.range(1.5, 2.1);
    }
    a *= ratio * rng.range(0.9, 1.1);
  }

  // --- stations -----------------------------------------------------------
  const planets = sys.bodies.filter(b => b.kind === B_PLANET);
  const nStations = rng.int(1, 2) + (depth >= 2 && rng.chance(0.5) ? 1 : 0);
  for (let i = 0; i < nStations; i++) {
    // Half the stations orbit a planet, half drift around the star.
    const host = (planets.length && rng.chance(0.5)) ? rng.pick(planets) : star;
    let orbit;
    if (host.orbit) {
      orbit = makeOrbit(host.radius * rng.range(2.5, 6), rng.range(0, 0.15),
                        host.mu, rng() * TAU, rng.chance(0.8) ? dir : -dir);
    } else {
      orbit = makeOrbit(sys.radius * rng.range(0.25, 0.8), rng.range(0, 0.2),
                        star.mu, rng() * TAU, rng.chance(0.8) ? dir : -dir);
    }
    orbit.w = rng() * TAU; orbit.cw = Math.cos(orbit.w); orbit.sw = Math.sin(orbit.w);
    const st = makeBody({
      kind: B_STATION, name: bodyName(rng, B_STATION), system: sys,
      parent: host, orbit, mu: 0, radius: rng.range(9, 16),
      color: '#9fb4c8', settlement: true,
      services: makeServices(rng, depth), hazard: 0.1,
    });
    sys.bodies.push(st);
  }

  // --- asteroid belts / debris ------------------------------------------------
  const nBelts = rng.int(0, depth >= 3 ? 2 : 1);
  for (let i = 0; i < nBelts; i++) {
    const beltA = sys.radius * rng.range(0.35, 0.95);
    const n = rng.int(8, 18);
    for (let j = 0; j < n; j++) {
      const orbit = makeOrbit(beltA * rng.range(0.9, 1.1), rng.range(0, 0.25),
                              star.mu, rng() * TAU, rng.chance(0.8) ? dir : -dir);
      orbit.w = rng() * TAU; orbit.cw = Math.cos(orbit.w); orbit.sw = Math.sin(orbit.w);
      const rock = makeBody({
        kind: B_ROCK, name: bodyName(rng, B_ROCK), system: sys,
        parent: star, orbit, mu: 0, radius: rng.range(3, 9),
        color: rng.pick(PALETTE.rock), hazard: 0.5, salvage: rng.range(0.5, 2),
      });
      sys.bodies.push(rock);
    }
  }

  // --- debris fields (salvage targets) ---------------------------------------
  // Some systems have a loose debris ring: collectible fragments that salvage
  // missions ask for. They drift on wide, inclined orbits around the star.
  if (rng.chance(0.4 + depth * 0.04)) {
    const n = rng.int(6, 14);
    const ringA = sys.radius * rng.range(0.5, 1.0);
    for (let j = 0; j < n; j++) {
      const orbit = makeOrbit(ringA * rng.range(0.85, 1.15), rng.range(0, 0.3),
                              star.mu, rng() * TAU, rng.chance(0.7) ? dir : -dir);
      orbit.w = rng() * TAU; orbit.cw = Math.cos(orbit.w); orbit.sw = Math.sin(orbit.w);
      const deb = makeBody({
        kind: B_DEBRIS, name: bodyName(rng, B_DEBRIS), system: sys,
        parent: star, orbit, mu: 0, radius: rng.range(2, 6),
        color: rng.pick(PALETTE.ice), hazard: 0.2, salvage: rng.range(0.6, 1.6),
      });
      sys.bodies.push(deb);
    }
  }

  // --- anomalies (story) -----------------------------------------------------
  if (depth >= 1 && rng.chance(0.35 + depth * 0.05)) {
    const orbit = makeOrbit(sys.radius * rng.range(0.5, 1.1), rng.range(0, 0.4),
                            star.mu, rng() * TAU, dir);
    orbit.w = rng() * TAU; orbit.cw = Math.cos(orbit.w); orbit.sw = Math.sin(orbit.w);
    const an = makeBody({
      kind: B_ANOMALY, name: bodyName(rng, B_ANOMALY), system: sys,
      parent: star, orbit, mu: star.mu * 0.02, radius: rng.range(6, 14),
      color: rng.pick(PALETTE.exotic), hazard: 0.6, tag: 'anomaly',
    });
    sys.bodies.push(an);
  }

  // --- black hole (deep space only) ----------------------------------------------
  if (depth >= 4 && rng.chance(0.18)) {
    const orbit = makeOrbit(sys.radius * rng.range(0.6, 1.0), rng.range(0, 0.3),
                            star.mu, rng() * TAU, dir);
    orbit.w = rng() * TAU; orbit.cw = Math.cos(orbit.w); orbit.sw = Math.sin(orbit.w);
    const bh = makeBody({
      kind: B_BLACKHOLE, name: bodyName(rng, B_BLACKHOLE), system: sys,
      parent: star, orbit, mu: star.mu * rng.range(8, 30), radius: rng.range(14, 30),
      color: '#12081e', hazard: 1, tag: 'blackhole',
    });
    sys.bodies.push(bh);
  }

  linkChains(sys);
  sys.danger = clamp(0.15 + depth * 0.14 + (binary ? 0.1 : 0), 0, 1);
  return sys;
}

// ---------------------------------------------------------------------------
// The universe: a chain of systems that follows the player outward.
// ---------------------------------------------------------------------------
const universe = {
  systems: [],          // generated systems, in depth order
  current: null,        // system nearest to the player
  rng: null,
  seed: 0,
  maxDepth: 0,
  lastGenX: 0, lastGenY: 0, hasGen: false,   // rate limiter for generation
};

function universeReset(seed) {
  universe.rng = makeRNG(seed);
  const rng = universe.rng;
  const s0 = generateSystem(0, 0, 0, rng);
  s0.discovered = true;
  universe.systems.length = 0;
  universe.systems.push(s0);
  universe.current = s0;
  universe.maxDepth = 0;
  refreshBodies(0);          // give bodies real positions before anything reads them
  ensureSystemsAhead(0, 0);
}

// Keep a system near the player, generating the next one in the direction they
// are travelling. Called every frame; cheap.
//
// Generation is rate-limited by *distance travelled*, not by frames: a new
// system appears only once the ship has moved a threshold distance since the
// last one. Without this, a ship moving through a field of systems would
// regenerate endlessly (each new system becoming "nearest" and re-triggering
// the check every frame).
function ensureSystemsAhead(x, y) {
  const rng = universe.rng;
  const cur = nearestSystem(x, y);
  if (!cur) return;
  const d = hypot(cur.cx - x, cur.cy - y);
  // Still inside the current system's neighbourhood: nothing to do.
  if (d < cur.radius * 0.5) return;
  // Rate limit: only generate once the ship has travelled a threshold away from
  // the point where the last system was created.
  if (universe.hasGen) {
    const moved = hypot(x - universe.lastGenX, y - universe.lastGenY);
    if (moved < cur.radius * 0.6) return;
  }
  // Generate the next system ahead, in the direction from the current system to
  // the ship (i.e. the direction of travel when moving away).
  const ang = Math.atan2(y - cur.cy, x - cur.cx);
  const depth = cur.depth + 1;
  const gap = cur.radius * rng.range(0.55, 0.8) + 900 + depth * 250;
  const cx = cur.cx + Math.cos(ang) * (cur.radius + gap);
  const cy = cur.cy + Math.sin(ang) * (cur.radius + gap);
  const s = generateSystem(depth, cx, cy, rng);
  universe.systems.push(s);
  if (depth > universe.maxDepth) universe.maxDepth = depth;
  universe.lastGenX = x; universe.lastGenY = y; universe.hasGen = true;
}

// Drop systems that are far behind so the body count stays bounded.
function cullSystems(x, y) {
  const cur = nearestSystem(x, y);
  if (!cur) return;
  universe.current = cur;
  const lim = cur.radius * 3.2;
  for (let i = universe.systems.length - 1; i >= 0; i--) {
    const s = universe.systems[i];
    if (s === cur) continue;
    if (Math.abs(s.depth - cur.depth) > 2 && hypot(s.cx - x, s.cy - y) > lim) {
      universe.systems.splice(i, 1);
    }
  }
}

function nearestSystem(x, y) {
  let best = null, bestD = Infinity;
  for (const s of universe.systems) {
    const d = hypot(s.cx - x, s.cy - y);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

// Refresh every body's world position and velocity at time t.
function refreshBodies(t) {
  const tmp = { x: 0, y: 0 }, vel = { x: 0, y: 0 };
  for (const sys of universe.systems) {
    for (const b of sys.bodies) {
      let x = sys.cx, y = sys.cy, vx = 0, vy = 0;
      for (const orb of b.orbits) {
        orbitPos(orb, t, tmp); x += tmp.x; y += tmp.y;
        orbitVel(orb, t, vel); vx += vel.x; vy += vel.y;
      }
      b.x = x; b.y = y; b.vx = vx; b.vy = vy;
    }
  }
}

// Gravity acceleration at a point in time. Pure function of (x, y, t): the
// predicted path and the real flight use exactly this, so they agree.
function gravityAt(x, y, t, out) {
  let ax = 0, ay = 0;
  const cutoff2 = CONFIG.GRAV_CUTOFF * CONFIG.GRAV_CUTOFF;
  const tmp = { x: 0, y: 0 };
  for (const sys of universe.systems) {
    for (const b of sys.bodies) {
      if (b.mu <= 0) continue;
      let bx = sys.cx, by = sys.cy;
      for (const orb of b.orbits) { orbitPos(orb, t, tmp); bx += tmp.x; by += tmp.y; }
      const dx = bx - x, dy = by - y;
      const r2 = dx * dx + dy * dy;
      if (r2 > cutoff2) continue;
      const r = Math.sqrt(r2) + 1e-9;
      // Softened slightly inside the body so the near field stays finite.
      const a = b.mu / (r2 + b.radius * b.radius * 0.25);
      ax += a * dx / r;
      ay += a * dy / r;
    }
  }
  out.x = ax; out.y = ay;
  return out;
}