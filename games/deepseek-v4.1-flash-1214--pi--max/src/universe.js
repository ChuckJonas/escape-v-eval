/* ==========================================================================
 * ESCAPE-V — universe.js
 * Analytic Kepler orbits, procedural star-system generation and ephemerides.
 *
 * Every gravitating body follows a precomputed Kepler orbit around its parent
 * (the system barycentre, or its planet for moons). Positions are pure
 * functions of simulation time, so the trajectory predictor and the live
 * simulation agree exactly and large bodies cost nothing per frame.
 * ========================================================================== */

function solveKepler(M, e) {
  M = normAngle(M);
  if (e < 1e-7) return M;
  let E = M + e * Math.sin(M) * (1 + e * Math.cos(M));
  for (let i = 0; i < 5; i++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    E -= f / fp;
  }
  return E;
}

// Position/velocity relative to the orbit's parent, for an orbit {a,e,omega,M0,n}.
// Orbits here have e <= 0.12, where the 3rd-order equation-of-centres series is
// accurate to far better than a metre and much cheaper than Newton iteration.
function orbitalPosition(o, t) {
  const M = o.M0 + o.n * t;
  const e = o.e;
  let cE, sE;
  if (e < 1e-5) {
    cE = Math.cos(M); sE = Math.sin(M);
  } else {
    const sM = Math.sin(M), cM = Math.cos(M);
    const s2 = 2 * sM * cM;
    const s3 = sM * (3 - 4 * sM * sM);
    const E = M + e * sM + 0.5 * e * e * s2 + 0.125 * e * e * e * (3 * s3 - sM);
    cE = Math.cos(E); sE = Math.sin(E);
  }
  const sq = o.sqrtOneMinusE2 || (o.sqrtOneMinusE2 = Math.sqrt(1 - e * e));
  const xp = o.a * (cE - e);
  const yp = o.a * sq * sE;
  const dE = o.n / (1 - e * cE);
  const vxp = -o.a * sE * dE;
  const vyp = o.a * sq * cE * dE;
  const co = o.co != null ? o.co : (o.co = Math.cos(o.omega));
  const so = o.so != null ? o.so : (o.so = Math.sin(o.omega));
  return {
    x: xp * co - yp * so,
    y: xp * so + yp * co,
    vx: vxp * co - vyp * so,
    vy: vxp * so + vyp * co,
  };
}

// Positions/velocities of every body in a system at simulation time t.
// Returns an array parallel to sys.bodies, cached by time.
function bodyStatesAt(sys, t) {
  if (sys._cacheT === t && sys._cacheStates) return sys._cacheStates;
  const bodies = sys.bodies;
  const states = new Array(bodies.length);
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    let s;
    if (b.fixed) {
      s = { x: 0, y: 0, vx: 0, vy: 0, body: b, index: i };
    } else {
      const rel = orbitalPosition(b.orbit, t);
      if (b.parentIdx != null) {
        const p = states[b.parentIdx];
        s = { x: p.x + rel.x, y: p.y + rel.y, vx: p.vx + rel.vx, vy: p.vy + rel.vy, body: b, index: i };
      } else {
        s = { x: rel.x, y: rel.y, vx: rel.vx, vy: rel.vy, body: b, index: i };
      }
    }
    states[i] = s;
  }
  sys._cacheT = t;
  sys._cacheStates = states;
  return states;
}

function bodyStateByIndex(sys, t, body) {
  return bodyStatesAt(sys, t)[body.idx];
}

// Create a Kepler orbit record from physical elements. `centralMu` is the
// gravitational parameter of the primary; `n` overrides it for binary pairs.
function makeOrbit(a, e, omega, M0, centralMu, nOverride) {
  return { a, e, omega: normAngle(omega), M0: normAngle(M0), n: nOverride != null ? nOverride : Math.sqrt(centralMu / (a * a * a)) };
}

function orbitExtent(o) {
  // Furthest distance of an ellipse from its focus, plus orientation-independent margin.
  return o.a * (1 + o.e);
}

/* ==========================================================================
 * System factory
 * ========================================================================== */

function makeSystemShell(seedBase, index, name, tagline) {
  const sys = {
    index,
    seedBase,
    name,
    tagline: tagline || '',
    tier: Math.min(index, 12),
    scale: 1 + 0.055 * Math.min(index, 10),
    bodies: [],
    byId: {},
    bodyByKey: {},
    radZones: [],
    debrisFields: [],
    signals: [],
    outerGate: null,
    innerGate: null,
    gateRadius: 1800,
    viewRadius: 2000,
    heatRadius: 250,
    danger: dangerLabel(index),
    primaryPadId: null,
    primaryStationId: null,
    visits: 0,
    visit: null,
    stationOffers: {},
    _cacheT: null,
    _cacheStates: null,
    _stateIndex: null,
  };
  return sys;
}

function addBody(sys, body) {
  body.id = 'b' + sys.bodies.length;
  body.idx = sys.bodies.length;
  body.mass = body.mu;
  body.parentId = body.parentId != null ? body.parentId : null;
  body.landable = !!body.landable;
  body.surfaceHazard = body.surfaceHazard || null;
  body.ring = !!body.ring;
  body.soft2 = Math.pow(Math.max(0.45, body.R * 0.025), 2);
  if (body.parentId != null) body.parentIdx = sys.byId[body.parentId].idx;
  sys.bodies.push(body);
  sys.byId[body.id] = body;
  return body;
}

function bodyService(sys, body, opts) {
  body.landable = true;
  body.serviceName = opts.serviceName;
  body.upgrades = !!opts.upgrades;
  body.priceMul = opts.priceMul != null ? opts.priceMul : 1.25;
  body.padLevel = opts.padLevel != null ? opts.padLevel : opts.upgrades ? 2 : 1;
  body.pad = true;
}

// Heat boundary (km) for a star BODY, derived from its star-type definition.
function starHeatRadius(body) {
  if (!body || !body.star) return 0;
  const def = body.star;
  if (def.blackhole || !(def.heatMul > 0)) return 0;
  return body.R * def.heatMul;
}
// Hazard boundary including a star type's intensity factor.
function effectiveHeatRadius(body) {
  if (!body || !body.star) return 0;
  return starHeatRadius(body) * (body.star.heat || 1);
}

// Operational sphere of influence for each body. Moons own a generous local
// neighbourhood around themselves inside their planet's region; planets own a
// fraction of their orbital zone; stars own everything outside. This hierarchy
// is what the guidance and prograde/retrograde references use as "dominant".
function assignSOIs(sys) {
  // For each body, grab its parent's radius (used to keep moon SOIs between the
  // moon and its planet so they do not swallow the planet's own low orbits).
  for (const b of sys.bodies) {
    if (b.kind === 'star') { b.soi = Infinity; continue; }
    const a = b.orbit ? b.orbit.a : b.R * 3;
    if (b.kind === 'moon') {
      const parent = b.parentId != null ? sys.byId[b.parentId] : null;
      const pr = parent ? parent.R : 0;
      // 0.42*(a - R_parent) keeps the SOI clear of the planet surface; 0.62*a caps it.
      b.soi = Math.min(0.62 * a, 0.42 * Math.max(a - pr, a * 0.4));
    } else {
      b.soi = Math.max(b.R * 6, a * 0.30);
    }
  }
}

/* ---------- hand-built home system ---------- */

function generateHomeSystem(seedBase) {
  const sys = makeSystemShell(seedBase, 0, 'Vela Reach', 'A gentle yellow sun, a busy spacedock, and a moon that needs its mail.');
  sys.scale = 1;

  const starDef = STAR_TYPES.yellow;
  const star = addBody(sys, {
    name: 'Vela', kind: 'star', starType: 'yellow', fixed: true,
    R: 108, mu: 1.9e6, landable: false,
    star: starDef, desc: 'Home star. A calm yellow dwarf with a habit of keeping its planets on time.',
    palette: null, style: 'star',
  });
  sys.starIds = [star.id];
  sys.centralMu = star.mu;
  sys.heatRadius = effectiveHeatRadius(star);
  sys.starLabel = starDef.label;

  // Cinder — inner scorched rock
  const cinder = addBody(sys, {
    name: 'Cinder', kind: 'planet', archetype: 'rock', style: 'rock',
    palette: { base: '#8b6452', dark: '#3c2c28', light: '#d6a37d', accent: '#c76d3b', atmo: '#e7a47a' },
    atmo: 0.18, R: 28, mu: 9.2 * 28 * 28, seed: 11,
    orbit: makeOrbit(390, 0.035, 0.7, 0.35, star.mu),
    desc: 'Warm, rust-streaked rock. Nothing here but solar panels and dust.',
    landable: true, ambient: '#e0a074',
  });
  bodyService(sys, cinder, { serviceName: 'Cinder Field Pad', upgrades: false, priceMul: 1.35 });

  // Haven — home world, primary station
  const haven = addBody(sys, {
    name: 'Haven', kind: 'planet', archetype: 'ocean', style: 'ocean',
    palette: ARCHETYPES.ocean.palette, atmo: 0.85,
    R: 54, mu: 12.5 * 54 * 54, seed: 22,
    orbit: makeOrbit(760, 0.015, 1.25, 2.25, star.mu),
    desc: 'The only world in Vela Reach with a decent cup of coffee and a working refit bay.',
    landable: true, ambient: '#7fdbe2',
  });
  bodyService(sys, haven, { serviceName: 'Haven Spacedock', upgrades: true, priceMul: 1.0, padLevel: 2 });
  sys.primaryStationId = haven.id;
  sys.primaryPadId = haven.id;

  const kestrel = addBody(sys, {
    name: 'Kestrel', kind: 'moon', archetype: 'rock', style: 'rock',
    palette: { base: '#8b9192', dark: '#3b4247', light: '#cfd2c8', accent: '#716051', atmo: '' },
    atmo: 0, R: 18, mu: 5.6 * 18 * 18, seed: 31,
    parentId: haven.id, orbit: makeOrbit(180, 0.02, 2.4, 0.2, haven.mu),
    desc: "Haven's small, pitted moon. The relay dish on its far side is always falling over.",
    landable: true, ambient: '#aebcc2',
  });
  bodyService(sys, kestrel, { serviceName: 'Kestrel Field Pad', upgrades: false, priceMul: 1.25 });

  // Ochre — ringed gas giant with two moons
  const ochre = addBody(sys, {
    name: 'Ochre', kind: 'planet', archetype: 'gas', style: 'bands',
    palette: ARCHETYPES.gas.palettes[0], atmo: 0.75, ring: true,
    R: 82, mu: 11 * 82 * 82, seed: 44,
    orbit: makeOrbit(1120, 0.022, 3.1, 4.05, star.mu),
    desc: 'A banded giant with bright rings and thunderheads wider than Haven.',
    landable: false,
  });

  const thal = addBody(sys, {
    name: 'Thal', kind: 'moon', archetype: 'ice', style: 'ice',
    palette: ARCHETYPES.ice.palette, atmo: 0.12,
    R: 24, mu: 5.8 * 24 * 24, seed: 52,
    parentId: ochre.id, orbit: makeOrbit(260, 0.025, 1.3, 5.0, ochre.mu),
    desc: 'A pale ice moon with plumes that spit glitter into Ochre\'s rings.',
    landable: true, ambient: '#bce7f0',
  });
  bodyService(sys, thal, { serviceName: 'Thal Field Pad', upgrades: false, priceMul: 1.3 });

  // Borealis — outer ice world with a remote refit depot
  const borealis = addBody(sys, {
    name: 'Borealis', kind: 'planet', archetype: 'ice', style: 'ice',
    palette: { base: '#88bfd2', dark: '#3f6e8e', light: '#eaf8fa', accent: '#b9e2e9', atmo: '#a1e5f4' },
    atmo: 0.5, R: 40, mu: 10.5 * 40 * 40, seed: 66,
    orbit: makeOrbit(1480, 0.055, 5.0, 5.25, star.mu),
    desc: 'A cold blue world at the edge of the charts. Its waystation keeps the outer gate running.',
    landable: true, ambient: '#9ad8ea',
  });
  bodyService(sys, borealis, { serviceName: 'Borealis Waystation', upgrades: true, priceMul: 1.15, padLevel: 2 });

  sys.gateRadius = 1800;
  const gateAngle = 0.48;
  sys.outerGate = { kind: 'gate', gate: 'outer', angle: gateAngle, x: Math.cos(gateAngle) * sys.gateRadius, y: Math.sin(gateAngle) * sys.gateRadius };
  sys.innerGate = null;
  sys.viewRadius = 1990;

  // A sparse outer-rim debris belt beyond Borealis.
  sys.debrisFields.push(makeDebrisField(sys, null, 1600, 1685, 13, 1.6, 3.2, 912));

  // One hidden derelict signal for scanner owners.
  sys.signals.push(makeSignal(sys, 0, 1035, 0.8, 128, 'Derelict "Moth-Eaten"'));

  sys.arrival = { x: 0, y: 0 };
  assignSOIs(sys);
  return sys;
}

/* ---------- pieces shared by home and generated systems ---------- */

function makeDebrisField(sys, parentId, r0, r1, count, sizeMin, sizeMax, seed) {
  const rng = makeRng(seed >>> 0);
  let mu = sys.centralMu;
  if (parentId) mu = sys.byId[parentId].mu;
  const pieces = [];
  for (let i = 0; i < count; i++) {
    const a = rng.range(r0, r1);
    pieces.push({
      a,
      phase: rng.range(0, TAU),
      n: Math.sqrt(mu / (a * a * a)) * (rng.chance(0.12) ? -1 : 1) * rng.range(0.94, 1.06),
      size: rng.range(sizeMin, sizeMax),
      shade: rng.int(0, 2),
      active: true,
    });
  }
  return { id: 'deb' + sys.debrisFields.length, parentId, r0, r1, pieces };
}

function debrisPiecePos(sys, field, piece, t) {
  let ox = 0, oy = 0, ovx = 0, ovy = 0;
  if (field.parentId) {
    const ps = bodyStatesAt(sys, t)[sys.byId[field.parentId].idx];
    ox = ps.x; oy = ps.y; ovx = ps.vx; ovy = ps.vy;
  }
  const ang = piece.phase + piece.n * t;
  const c = Math.cos(ang), s = Math.sin(ang);
  // Circular motion; sign of n is baked into the tangential speed.
  return {
    x: ox + piece.a * c,
    y: oy + piece.a * s,
    vx: ovx - piece.a * piece.n * s,
    vy: ovy + piece.a * piece.n * c,
  };
}

function makeSignal(sys, n, a, phase, value, name) {
  return {
    id: 'sig' + n,
    name: name || 'Derelict Signal',
    a, phase, value,
    n: Math.sqrt(sys.centralMu / (a * a * a)),
    claimed: false,
  };
}

function signalPos(sys, sig, t, out) {
  // Circular orbit around the system barycentre; optionally assign radial velocity.
  const ang = sig.phase + sig.n * t;
  const c = Math.cos(ang), s = Math.sin(ang);
  out = out || {};
  out.x = sig.a * c;
  out.y = sig.a * s;
  out.vx = -sig.a * sig.n * s;
  out.vy = sig.a * sig.n * c;
  return out;
}

/* ==========================================================================
 * Procedural systems (index >= 1)
 * ========================================================================== */

function pickUniqueName(rng, used, bank) {
  for (let tries = 0; tries < 80; tries++) {
    const n = rng.pick(bank);
    if (used.indexOf(n) < 0 && !used.some((u) => u.startsWith(n + ' '))) {
      used.push(n);
      return n;
    }
  }
  const fallback = bank[used.length % bank.length] + '-' + roman(used.length + 1);
  used.push(fallback);
  return fallback;
}

function generateOuterSystem(seedBase, index) {
  // Choose the system name first (stable for any caller asking about next system).
  const nameRng = makeRng(hash32(seedBase, index, 0x51a7));
  // Mixed-radix naming: unique for the first 544 outer systems, then sector-numbered.
  const nameN = index + 5;
  const suffixIdx = (Math.floor(nameN / 34) + (nameN % 34) * 5) % 16;
  const prefix = SYSTEM_PREFIX[nameN % 34];
  const suffix = SYSTEM_SUFFIX[suffixIdx];
  const sectorExtra = nameN >= 544 ? ' ' + (Math.floor(nameN / 544) + 1) : '';
  const name = `${prefix} ${suffix}${sectorExtra}`;
  const taglines = [
    'A young sun with more moons than manners.',
    'Gravity here has opinions. Bring fuel.',
    'Charts are approximate. The rocks are not.',
    'Somebody left a gate here. Nobody left a manual.',
    'The V-signal hums a little louder in this direction.',
    'Short orbits, long shadows, excellent salvage.',
  ];
  const sys = makeSystemShell(seedBase, index, name, nameRng.pick(taglines));
  const scale = sys.scale;
  const tier = sys.tier;
  const rng = makeRng(hash32(seedBase, index, 0x0b0d1e));
  const usedNames = [];

  /* ----- central object(s) ----- */
  let choices = STAR_CHOICES[STAR_CHOICES.length - 1][1];
  for (const [limit, list] of STAR_CHOICES) {
    if (index <= limit) { choices = list; break; }
  }
  let starKind = rng.pick(choices);
  if (index >= 9 && starKind === 'red') starKind = rng.pick(['blue', 'white', 'neutron', 'binary']);
  sys.starType = starKind;

  if (starKind === 'binary') {
    const muTot = 1.9e6 * scale * scale * rng.range(1.0, 1.2);
    const aBin = 128 * scale;
    const massA = rng.range(0.54, 0.64);
    const massB = 1 - massA;
    const kindA = rng.pick(['yellow', 'orange', 'white']);
    const kindB = rng.pick(['red', 'orange', 'yellow']);
    const defA = STAR_TYPES[kindA], defB = STAR_TYPES[kindB];
    const omega = rng.range(0, TAU);
    const M0 = rng.range(0, TAU);
    const n = Math.sqrt(muTot / (aBin * aBin * aBin));
    const RA = clamp(defA.R * 0.72, 46, 100) * Math.sqrt(scale);
    const RB = clamp(defB.R * 0.66, 38, 86) * Math.sqrt(scale);
    const sa = addBody(sys, {
      name: prefix + ' A', kind: 'star', starType: kindA,
      star: Object.assign({}, defA, { heatMul: defA.heatMul * 0.85 }),
      R: RA, mu: muTot * massA, landable: false, style: 'star',
      orbit: makeOrbit(aBin * (massB), 0, omega, M0, muTot, n),
      desc: 'Primary of a close binary pair.',
    });
    const sb = addBody(sys, {
      name: prefix + ' B', kind: 'star', starType: kindB,
      star: Object.assign({}, defB, { heatMul: defB.heatMul * 0.85 }),
      R: RB, mu: muTot * massB, landable: false, style: 'star',
      orbit: makeOrbit(aBin * (massA), 0, omega, M0 + Math.PI, muTot, n),
      desc: 'Companion of a close binary pair.',
    });
    sys.starIds = [sa.id, sb.id];
    sys.centralMu = muTot;
    sys.heatRadius = Math.max(effectiveHeatRadius(sa), effectiveHeatRadius(sb)) + aBin;
    sys.starLabel = kindA + ' + ' + kindB + ' binary';
  } else {
    const def = STAR_TYPES[starKind];
    const R = def.R * Math.sqrt(scale) * rng.range(0.94, 1.06);
    const mu = def.mu * scale * scale * rng.range(0.94, 1.06);
    const st = addBody(sys, {
      name: prefix, kind: 'star', starType: starKind, star: def,
      R, mu, landable: false, style: 'star', fixed: true,
      desc: def.label + '. ' + (starKind === 'blackhole'
        ? 'A singularity with an appetite and a bright accretion disk.'
        : starKind === 'neutron' ? 'A city-sized ember spinning out radiation.' : 'A luminous anchor for everything around it.'),
    });
    sys.starIds = [st.id];
    sys.centralMu = mu;
    sys.heatRadius = effectiveHeatRadius(st);
    sys.starLabel = def.label;
  }

  /* ----- planets ----- */
  let pCount = 4;
  if (rng.chance(0.35)) pCount = 3;
  pCount = clamp(pCount, 3, 4);
  // Wide enough gaps for a giant's outer moon system to sit clear of the next planet in.
  const factors = { 3: [0.52, 0.76, 1.0], 4: [0.44, 0.63, 0.82, 1.0] }[pCount];
  const outerA = 1500 * scale;
  const letters = ['Prime', 'Nova', 'Reach', 'Minor', 'Deep'];
  let gasCount = 0;
  let solidCount = 0;
  const maxGas = 1;
  let hasSafeSolid = false;
  const planets = [];
  let moonBudget = 5;

  for (let i = 0; i < pCount; i++) {
    const isOutermost = i === pCount - 1;
    const a = clamp((factors[i] + rng.range(-0.022, 0.022)) * outerA, 470 * scale, outerA * 1.02);
    const e = rng.range(0.005, 0.055) + tier * 0.0015;
    const orbit = makeOrbit(a, clamp(e, 0, 0.11), rng.range(0, TAU), rng.range(0, TAU), sys.centralMu);
    const frac = a / outerA;

    let type;
    if (isOutermost) {
      type = rng.chance(0.58) ? 'gas' : 'icegiant';
    } else if (i === 0) {
      const pool = tier <= 1 ? ['desert', 'rock', 'ocean', 'scorched'] : ['scorched', 'desert', 'lava', 'rock', 'toxic', 'ocean'];
      type = rng.pick(pool);
    } else if (frac < 0.62) {
      const pool = ['rock', 'desert', 'ocean', 'toxic'];
      if (tier >= 2) pool.push('lava');
      type = rng.pick(pool);
      // Occasionally allow a gas giant in the middle if budget remains.
      if (i > 0 && gasCount < maxGas - 1 && rng.chance(0.18)) type = rng.chance(0.5) ? 'gas' : 'icegiant';
    } else {
      const pool = ['ice', 'rock', 'ocean', 'desert'];
      if (gasCount < maxGas - 1) pool.push('gas', 'icegiant');
      type = rng.pick(pool);
    }
    const arch = ARCHETYPES[type];
    if (!arch.landable) {
      if (gasCount >= maxGas || solidCount < 1 && isOutermost) type = 'ice';
    }
    const finalArch = ARCHETYPES[type];
    if (!finalArch.landable) gasCount++; else solidCount++;
    if (gasCount > maxGas) { /* safety: force solid */ }
    const planet = buildGeneratedPlanet(sys, rng, usedNames, type, finalArch, i, orbit, scale, tier, index, planets, isOutermost);
    planets.push(planet);
  }
  // Guarantee that from the third system outward there is always at least one
  // (and from system 8, usually two) hazard worlds worth upgrading for.
  if (index >= 3) {
    const targetHazards = index >= 7 ? 2 : 1;
    let have = planets.filter((p) => p.landable && p.surfaceHazard).length;
    let hasLvl2 = planets.some((p) => p.landable && p.surfaceHazard && p.surfaceHazard.level === 2);
    // If a built-in hazard world already exists, escalating it is the safest way to
    // guarantee a level-II world even when there are only two solid planets.
    if (index >= 6 && !hasLvl2) {
      const up = planets.find((p) => p.landable && p.surfaceHazard && p.surfaceHazard.level === 1);
      if (up) {
        up.surfaceHazard.level = 2;
        up.desc = planetDescription(up.archetype, up.surfaceHazard, rng);
        if (up.surfaceHazard.type === 'heat') { up.palette = Object.assign({}, ARCHETYPES.lava.palette); up.style = 'lava'; up.atmo = 0.7; }
        hasLvl2 = true;
      }
    }
    const candidates = planets.filter((p) => p.landable && !p.surfaceHazard);
    // Keep at least one clean world so the primary station is always accessible.
    while (have < targetHazards && candidates.length > 1) {
      const pick = candidates.splice(rng.int(1, candidates.length - 1), 1)[0];
      const htype = (pick.archetype === 'ice' || pick.archetype === 'ocean' || pick.archetype === 'toxic') ? 'rad' : 'heat';
      // From system 7 outward, guarantee at least one level-II hazard world per system.
      const forceLvl2 = index >= 6 && !hasLvl2;
      const lvl = (forceLvl2 || (index >= 6 && rng.chance(0.4))) ? 2 : 1;
      if (lvl === 2) hasLvl2 = true;
      pick.surfaceHazard = { type: htype, level: lvl };
      pick.desc = planetDescription(pick.archetype, pick.surfaceHazard, rng);
      if (htype === 'heat' && lvl === 2) { pick.palette = Object.assign({}, ARCHETYPES.lava.palette); pick.style = 'lava'; pick.atmo = 0.7; }
      have++;
    }
  }
  // Guarantee at least three solid worlds (for mission targets and pads).
  for (let i = planets.length - 1; i >= 0 && solidCount < 3; i--) {
    const p = planets[i];
    if (!p.landable && !p._moonsLocked) {
      convertToSolid(sys, p, rng, index, tier);
      solidCount++;
    }
  }

  /* ----- primary station & pads ----- */
  // Choose a safe, landable, reasonably large body as the primary station.
  let primary = null;
  let bestScore = -1;
  for (const p of planets) {
    if (!p.landable || p.surfaceHazard) continue;
    let score = p.R + (p.archetype === 'ocean' ? 8 : 0) - Math.abs(p.orbit.a / outerA - 0.55) * 20;
    if (p.kind === 'planet') score += 10;
    if (score > bestScore) { bestScore = score; primary = p; }
  }
  if (!primary) {
    // Should be rare: choose a solid world and make it safe.
    for (const p of planets) {
      if (p.landable) { p.surfaceHazard = null; p.hazardType = null; primary = p; break; }
    }
  }
  for (const p of planets) {
    if (p === primary) continue;
    if (p.landable && !p.surfaceHazard) assignSecondaryService(sys, p, rng, index);
  }
  if (primary) {
    primary.pad = true;
    primary.padLevel = 2;
    primary.upgrades = true;
    primary.priceMul = roundTo(rng.range(0.95, 1.05), 0.05);
    primary.serviceName = `${primary.name} ${rng.pick(STATION_PREFIX)}`;
    sys.primaryPadId = primary.id;
    sys.primaryStationId = primary.id;
  }
  // Every landable body has a pad/fabricator (fuel and repair), hazard or not.
  for (const b of sys.bodies) {
    if (b.landable && !b.pad) {
      bodyService(sys, b, {
        serviceName: `${b.name} ${rng.pick(PAD_PREFIX)}`,
        upgrades: false,
        priceMul: roundTo(rng.range(1.25, 1.55), 0.05),
      });
    }
  }
  // Moons can host refit bays too, occasionally.
  for (const b of sys.bodies) {
    if (b.kind === 'moon' && b.landable && !b.surfaceHazard && rng.chance(0.12) && b.idx > 0) {
      b.upgrades = true;
      b.padLevel = 2;
      b.priceMul = roundTo(rng.range(1.15, 1.35), 0.05);
      b.serviceName = `${b.name} ${rng.pick(STATION_PREFIX)}`;
    }
  }

  /* ----- gates, extent ----- */
  let extent = 0;
  for (const b of sys.bodies) {
    let ex = 0;
    if (b.parentId != null) {
      const p = sys.byId[b.parentId];
      ex = (p.orbit ? orbitExtent(p.orbit) : 0) + orbitExtent(b.orbit) + b.R;
    } else if (b.orbit) {
      ex = orbitExtent(b.orbit) + b.R;
    } else {
      ex = b.R;
    }
    if (ex > extent) extent = ex;
  }
  // Debris ring / belt must fit inside the outer gate.
  const gateRadius = Math.ceil((extent + 250 * scale) / 10) * 10;
  sys.gateRadius = gateRadius;
  const gateAngle = rng.range(0, TAU);
  sys.outerGate = { kind: 'gate', gate: 'outer', angle: gateAngle, x: Math.cos(gateAngle) * gateRadius, y: Math.sin(gateAngle) * gateRadius };
  const inAngle = gateAngle + Math.PI + rng.range(-0.7, 0.7);
  sys.innerGate = { kind: 'gate', gate: 'inner', angle: normAngle(inAngle), x: Math.cos(inAngle) * gateRadius, y: Math.sin(inAngle) * gateRadius };
  sys.viewRadius = gateRadius + 170;

  /* ----- radiation belts ----- */
  const centralStar = sys.byId[sys.starIds[0]];
  if (starKind === 'blackhole' || starKind === 'neutron') {
    const b = centralStar;
    sys.radZones.push({
      id: 'rad' + sys.radZones.length, parentId: b.id, r0: b.R * (starKind === 'blackhole' ? 2.1 : 2.6),
      r1: b.R * (starKind === 'blackhole' ? 7.5 : 9), strength: 8 + tier * 1.5, name: starKind === 'blackhole' ? 'Accretion glare' : 'Pulsar wind',
    });
  }
  const gasBodies = sys.bodies.filter((b) => b.kind === 'planet' && (b.archetype === 'gas' || b.archetype === 'icegiant'));
  if (tier >= 2 && gasBodies.length && rng.chance(0.45 + 0.05 * tier)) {
    const g = gasBodies[0];
    sys.radZones.push({
      id: 'rad' + sys.radZones.length, parentId: g.id, r0: g.R * 4.4, r1: g.R * 5.3,
      strength: 5 + tier * 1.2, name: g.name + ' radiation belt',
    });
  }

  /* ----- debris ----- */
  const debrisLimit = tier >= 5 ? 2 : 1;
  if (gasBodies.length) {
    const g = gasBodies[gasBodies.length - 1];
    const parentHasMoons = sys.bodies.some((b) => b.parentId === g.id);
    const r0 = g.R * (parentHasMoons ? 4.4 : 2.1);
    const r1 = g.R * (parentHasMoons ? 4.9 : 3.0);
    if (r1 * 1.0 + 0 < gateRadius - 200) {
      sys.debrisFields.push(makeDebrisField(sys, g.id, r0, r1, 16 + Math.min(24, tier * 2), 1.2, 3.2, hash32(seedBase, index, 0xdeb1)));
    }
  }
  if (index >= 1 && (tier >= 3 || sys.debrisFields.length === 0)) {
    // A sparse belt around the barycentre in the gap before the outer gate.
    const r1 = gateRadius - 70 * scale;
    const r0 = Math.max(r1 - 70 * scale, extent - 90 * scale);
    if (r1 - r0 > 12) {
      sys.debrisFields.push(makeDebrisField(sys, null, r0, r1, 10 + Math.min(20, tier * 2), 1.8, 3.8, hash32(seedBase, index, 0xdeb2)));
    }
  }

  /* ----- derelict signals ----- */
  const sigCount = index >= 6 ? 2 : 1;
  const sigNames = ['Derelict "Moth-Eaten"', 'Ghost Beacon', 'Vanguard Cache', 'Silent Relay', 'Drift Pod', 'Cold Ledger'];
  for (let i = 0; i < sigCount; i++) {
    const a = (0.58 + i * 0.24 + rng.range(-0.05, 0.05)) * outerA;
    const val = roundTo(70 + index * 32 + rng.range(20, 90), 5);
    sys.signals.push(makeSignal(sys, i, a, rng.range(0, TAU), val, sigNames[(index + i) % sigNames.length]));
  }

  assignSOIs(sys);
  return sys;
}

function buildGeneratedPlanet(sys, rng, usedNames, type, arch, i, orbit, scale, tier, index, existing, isOutermost) {
  const name = pickUniqueName(rng, usedNames, PLANET_NAMES);
  const R = rng.range(arch.R[0], arch.R[1]) * Math.pow(scale, 0.45) * rng.range(0.92, 1.08);
  let g = clamp(rng.range(arch.g[0], arch.g[1]) + tier * 0.06, 5, 15);
  const mu = g * R * R;
  let palette = arch.palettes ? rng.pick(arch.palettes) : arch.palette;
  if (!arch.palettes && type === 'ice') palette = Object.assign({}, arch.palette, {});
  const atmo = arch.landable && !arch.atmo ? 0 : arch.atmo * rng.range(0.8, 1.15);

  let surfaceHazard = null;
  if (arch.landable) {
    if (type === 'lava') {
      const lvl = index >= 5 && rng.chance(0.5) ? 2 : 1;
      surfaceHazard = { type: 'heat', level: lvl };
      // Lava worlds always look the part.
      palette = ARCHETYPES.lava.palette;
    } else if (type === 'scorched' && index >= 2 && rng.chance(0.35)) {
      surfaceHazard = { type: 'heat', level: 1 };
    } else if (type === 'toxic' && index >= 2 && rng.chance(0.4)) {
      surfaceHazard = { type: 'rad', level: 1 };
    } else if ((type === 'ice' || type === 'rock') && index >= 5 && rng.chance(0.18)) {
      surfaceHazard = { type: 'rad', level: 2 };
    } else if (index >= 3 && rng.chance(0.07 + 0.028 * Math.min(tier, 8))) {
      const htype = (type === 'ice' || type === 'ocean' || type === 'toxic') ? 'rad' : 'heat';
      const lvl = (index >= 7 && rng.chance(0.28)) ? 2 : 1;
      surfaceHazard = { type: htype, level: lvl };
      if (lvl === 2 && type === 'ice') palette = ARCHETYPES.ice.palette;
    }
  }
  const p = addBody(sys, {
    name, kind: 'planet', archetype: type,
    style: arch.style, palette: Object.assign({}, palette), atmo,
    R, mu, seed: hash32(index, i, 77) & 0xffff,
    orbit, landable: arch.landable, surfaceHazard,
    ring: (type === 'gas' || type === 'icegiant') && rng.chance(type === 'gas' ? 0.5 : 0.3),
    desc: planetDescription(type, surfaceHazard, rng),
    ambient: palette.atmo || palette.base,
  });
  // Guarantee the first solid world is safe (a place for the primary station).
  const anySolid = existing.some((q) => q.landable);
  if (p.landable && !anySolid) p.surfaceHazard = null;
  if (type === 'scorched' && p.surfaceHazard) p.style = 'lava';

  // Hazard worlds may still have an automated pad, at inflated prices.
  // Moons are added for giants and sometimes for solid worlds.
  if (!p.landable) {
    // One moon per planet keeps every moon SOI clear of its neighbours: a planet's
    // sphere of influence always contains its moon's whole domain.
    addGeneratedMoon(sys, p, 0, rng, scale, tier, index, R * rng.range(3.05, 3.3), rng.chance(0.65) ? 'rock' : 'ice', 0);
  } else if (R > 25 * Math.pow(scale, 0.45) && index >= 1 && rng.chance(0.4)) {
    const mtype = rng.chance(0.55) ? 'rock' : 'ice';
    addGeneratedMoon(sys, p, 0, rng, scale, tier, index, R * rng.range(3.0, 3.25), mtype, 0);
  }
  return p;
}

function convertToSolid(sys, p, rng, index, tier) {
  // Turn an outermost giant into a solid ice world when a system needs pads.
  const type = 'ice';
  const arch = ARCHETYPES.ice;
  p.archetype = type; p.style = arch.style; p.palette = Object.assign({}, arch.palette);
  p.atmo = 0.5; p.landable = true; p.surfaceHazard = null; p.ring = false;
  p.mu = rng.range(7, 10) * p.R * p.R;
  p.desc = planetDescription(type, null, rng);
  p.ambient = arch.palette.atmo;
  // Moons were generated with the old (giant) mass. Recompute their mean motion
  // so their analytic orbits stay exactly consistent with the patched-conic frame.
  for (const m of sys.bodies) {
    if (m.parentId === p.id && m.orbit) m.orbit.n = Math.sqrt(p.mu / (m.orbit.a * m.orbit.a * m.orbit.a));
  }
}

function addGeneratedMoon(sys, planet, moonIndex, rng, scale, tier, index, orbitA, type, hazardChance) {
  const arch = ARCHETYPES[type];
  let R = clamp(rng.range(12, 25) * Math.pow(scale, 0.35) * rng.range(0.9, 1.1), 9, 34);
  // Keep moons from rivaling their planet in size; this preserves a usable SOI
  // so that stable orbits and landings around moons always fit inside it.
  R = Math.min(R, planet.R * 0.28);
  const g = rng.range(4.8, 7.4);
  const name = `${planet.name} ${MOON_SUFFIX[moonIndex] || roman(moonIndex + 1)}`;
  const palette = Object.assign({}, arch.palette);
  if (type === 'rock' && rng.chance(0.5)) {
    palette.base = '#8a8178'; palette.dark = '#403a37'; palette.light = '#d8c8b4'; palette.accent = '#8b6c55';
  }
  let surfaceHazard = null;
  if (index >= 6 && rng.chance(hazardChance)) surfaceHazard = { type: rng.chance(0.5) ? 'rad' : 'heat', level: 1 };
  const moon = addBody(sys, {
    name, kind: 'moon', archetype: type, style: arch.style, palette, atmo: 0,
    R, mu: g * R * R, seed: hash32(index, planet.idx, 300 + moonIndex) & 0xffff,
    parentId: planet.id, orbit: makeOrbit(orbitA, rng.range(0.0, 0.012), rng.range(0, TAU), rng.range(0, TAU), planet.mu),
    landable: true, surfaceHazard,
    desc: `A ${type === 'ice' ? 'frozen' : 'rocky'} companion of ${planet.name}.`,
    ambient: palette.atmo || palette.base,
  });
  if (moon.surfaceHazard) moon.style = type === 'rock' ? 'lava' : 'ice';
  return moon;
}

function planetDescription(type, hazard, rng) {
  const lines = {
    rock: ['Weathered highlands and long shadows.', 'A quiet ball of stone and old craters.', 'Dust, cliffs and a very thin sky.'],
    ocean: ['Shallow teal seas under restless cloud.', 'Warm oceans and scattered island chains.', 'A wet world with bright weather.'],
    desert: ['Rust-coloured dunes that glow at noon.', 'Dry canyon country and ochre haze.', 'Wind-carved mesas under a pale sky.'],
    ice: ['Blue ice sheets creak under the starlight.', 'A frozen rind over a dark ocean.', 'Glaciers and craters, bright as a mirror.'],
    lava: ['Molten rivers crawl between basalt plates.', 'A restless crust split by orange seams.', 'The surface glows. Your hull will notice.'],
    toxic: ['Acid clouds and yellow-green haze.', 'Thick air with a chemical bite.', 'Bright mossy clouds over a harsh ground.'],
    scorched: ['Sun-baked rock with softened edges.', 'A hot, iron-rich crust.', 'Heat shimmers on the horizon.'],
    gas: ['Banded clouds with storms the size of worlds.', 'A deep giant with a striped sky.', 'No surface — just weather all the way down.'],
    icegiant: ['A cold blue giant wrapped in methane haze.', 'Pale bands and high, fast winds.', 'Beautiful from orbit. Not a landing site.'],
  };
  let s = rng.pick(lines[type] || lines.rock);
  if (hazard) s += hazard.type === 'heat' ? ` Needs Thermal Plating ${roman(hazard.level)} to land.` : ` Needs Rad Shielding ${roman(hazard.level)} to land.`;
  return s;
}

function assignSecondaryService(sys, body, rng, index) {
  const extra = rng.chance(0.22);
  if (extra) {
    body.upgrades = true; body.padLevel = 2;
    body.priceMul = roundTo(rng.range(1.1, 1.32), 0.05);
    body.serviceName = `${body.name} ${rng.pick(STATION_PREFIX)}`;
  } else {
    body.upgrades = false; body.padLevel = 1;
    body.priceMul = roundTo(rng.range(1.2, 1.5), 0.05);
    body.serviceName = `${body.name} ${rng.pick(PAD_PREFIX)}`;
  }
  body.pad = true;
}

// Cached system factory. Systems are immutable apart from small runtime marks.
const SYSTEM_CACHE_LIMIT = 8;
function getSystem(seedBase, index) {
  index = Math.max(0, index | 0);
  if (!game.systems) game.systems = new Map();
  if (game.systems.has(index)) {
    const cached = game.systems.get(index);
    // Refresh cache LRU position.
    game.systems.delete(index);
    game.systems.set(index, cached);
    return cached;
  }
  const sys = index === 0 ? generateHomeSystem(seedBase) : generateOuterSystem(seedBase, index);
  sys.visit = null;
  game.systems.set(index, sys);
  // Keep memory bounded on very long runs; revisited systems regenerate identically.
  while (game.systems.size > SYSTEM_CACHE_LIMIT) {
    const oldest = game.systems.keys().next().value;
    if (oldest === game.currentSystemIndex) break;
    game.systems.delete(oldest);
  }
  return sys;
}

/* ---------- display names for targets & gates ---------- */

function nextSystemName(seedBase, index, dir) {
  const target = index + dir;
  if (target < 0) return null;
  const s = getSystem(seedBase, target);
  return s.name;
}
