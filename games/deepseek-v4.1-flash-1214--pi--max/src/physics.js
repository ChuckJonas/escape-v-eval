/* ==========================================================================
 * ESCAPE-V — physics.js
 * Flight model, coasting trajectory predictor, landing classification,
 * take-off/landing transitions and environmental hazards.
 * ========================================================================== */

/* ---------- gravity ---------- */

function gravityAccel(states, x, y) {
  let ax = 0, ay = 0;
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    const b = s.body;
    const dx = s.x - x, dy = s.y - y;
    const d2 = dx * dx + dy * dy + b.soft2;
    const inv = b.mu / (d2 * Math.sqrt(d2));
    ax += dx * inv;
    ay += dy * inv;
  }
  return { x: ax, y: ay };
}

// Mixture of analytical body state lookup + gravity for callers that only have a tick.

/* ---------- patched-conic gravity hierarchy ---------- */

// Pick the local gravitational primary for a point using the SOI hierarchy.
// `oldId` gets a 1.06 hysteresis margin so the reference does not flicker at a boundary.
function selectDominant(sys, states, x, y, oldId) {
  let bestMoon = null, bestMoonInf = -1;
  let bestPlanet = null, bestPlanetInf = -1;
  for (const b of sys.bodies) {
    if (b.kind !== 'moon' && b.kind !== 'planet') continue;
    const st = states[b.idx];
    const dx = st.x - x, dy = st.y - y;
    const d2 = dx * dx + dy * dy;
    const lim = b.soi * (b.id === oldId ? 1.06 : 1);
    if (d2 > lim * lim) continue;
    const inf = b.mu / (d2 + 1);
    if (b.kind === 'moon') {
      if (inf > bestMoonInf) { bestMoonInf = inf; bestMoon = b; }
    } else if (inf > bestPlanetInf) { bestPlanetInf = inf; bestPlanet = b; }
  }
  if (bestMoon) return bestMoon;
  if (bestPlanet) return bestPlanet;
  let best = null, bestStarInf = -1;
  for (const b of sys.bodies) {
    if (b.kind !== 'star') continue;
    const st = states[b.idx];
    const dx = st.x - x, dy = st.y - y;
    const inf = b.mu / (dx * dx + dy * dy + 1);
    if (inf > bestStarInf) { bestStarInf = inf; best = b; }
  }
  if (!best) {
    // Defensive fallback (every generated system has at least one star).
    best = sys.bodies[0];
    for (const b of sys.bodies) if (b.kind === 'star' && b.mu > best.mu) best = b;
  }
  return best;
}

// Inertial acceleration of a body's centre under our analytic orbits. A ship
// inside that body's SOI must share this "frame" acceleration so that its motion
// relative to the body is a clean two-body Kepler conic.
function bodyFrameAccel(sys, states, body) {
  if (!body || body.kind === 'star') return { x: 0, y: 0 };
  if (body.kind === 'moon') {
    const parent = sys.byId[body.parentId];
    const ps = states[parent.idx], ms = states[body.idx];
    const pfa = bodyFrameAccel(sys, states, parent);
    const dx = ms.x - ps.x, dy = ms.y - ps.y;
    const d2 = dx * dx + dy * dy + parent.soft2;
    const inv = parent.mu / (d2 * Math.sqrt(d2));
    return { x: pfa.x - dx * inv, y: pfa.y - dy * inv };
  }
  // Planet (or other body whose parent is the system barycentre): its analytic
  // orbit is a Kepler orbit around the system origin under sys.centralMu.
  const s = states[body.idx];
  const r2 = s.x * s.x + s.y * s.y + 1;
  const inv = sys.centralMu / (r2 * Math.sqrt(r2));
  return { x: -s.x * inv, y: -s.y * inv };
}

// Patched-conic gravity on the ship: local two-body pull from the primary
// (SOI body) plus the primary's own frame acceleration. Relative to the primary
// the ship therefore feels exactly -mu*r/r^3, making every local orbit stable;
// outside planetary SOIs the star(s) pull directly. Moving primaries, SOI
// transitions and star fields still give real slingshots, escapes and transfers.
function primaryGravityAccel(sys, states, x, y, primary) {
  if (!primary) return { x: 0, y: 0 };
  if (primary.kind === 'star') {
    let ax = 0, ay = 0;
    if (sys.starIds.length > 1) {
      for (const sid of sys.starIds) {
        const b = sys.byId[sid], s = states[b.idx];
        const dx = s.x - x, dy = s.y - y;
        const d2 = dx * dx + dy * dy + b.soft2;
        const inv = b.mu / (d2 * Math.sqrt(d2));
        ax += dx * inv; ay += dy * inv;
      }
    } else {
      const b = sys.byId[sys.starIds[0]], s = states[b.idx];
      const dx = s.x - x, dy = s.y - y;
      const d2 = dx * dx + dy * dy + b.soft2;
      const inv = b.mu / (d2 * Math.sqrt(d2));
      ax = dx * inv; ay = dy * inv;
    }
    return { x: ax, y: ay };
  }
  const s = states[primary.idx];
  const dx = s.x - x, dy = s.y - y;
  const d2 = dx * dx + dy * dy + primary.soft2;
  const inv = primary.mu / (d2 * Math.sqrt(d2));
  const fa = bodyFrameAccel(sys, states, primary);
  return { x: fa.x + dx * inv, y: fa.y + dy * inv };
}

function influenceOf(states, x, y, body) {
  const s = states[body.idx];
  const dx = s.x - x, dy = s.y - y;
  return body.mu / (dx * dx + dy * dy + 1);
}

/* ---------- collision geometry ---------- */

// Swept segment p0 -> p1 against a sphere. Returns the entry fraction [0,1] or -1.
function segmentSphereFrac(x0, y0, x1, y1, cx, cy, R) {
  const dx = x1 - x0, dy = y1 - y0;
  const fx = x0 - cx, fy = y0 - cy;
  const c = fx * fx + fy * fy - R * R;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return -1;
  const b = 2 * (fx * dx + fy * dy);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) / (2 * a);
  if (t1 < 0 || t1 > 1) return -1;
  return t1;
}

// Find the first body contact along a step. `states` are at the END of the step.
function findCollision(sys, states, ship, x0, y0, x1, y1, tickNow) {
  let best = null;
  const guard = ship.launchGuard;
  for (let i = 0; i < sys.bodies.length; i++) {
    const b = sys.bodies[i];
    const s = states[i];
    const R = b.R + SHIP_CONTACT_R;
    const frac = segmentSphereFrac(x0, y0, x1, y1, s.x, s.y, R);
    if (frac < 0) continue;
    if (guard && guard.bodyId === b.id && !guard.cleared) {
      const px = x0 + (x1 - x0) * frac, py = y0 + (y1 - y0) * frac;
      const dx = px - s.x, dy = py - s.y;
      const d = Math.hypot(dx, dy) || 1;
      const gap = d - R;
      const vrx = ship.vx - s.vx, vry = ship.vy - s.vy;
      const radial = (vrx * dx + vry * dy) / d;
      if (gap > LAUNCH_CLEAR) {
        guard.cleared = true;
      } else if (radial > 0.2 || tickNow - guard.tick < 0.3) {
        continue; // rising clear of the pad — ignore the ground we just left
      }
    }
    if (!best || frac < best.frac) {
      best = { frac, body: b, index: i, x: x0 + (x1 - x0) * frac, y: y0 + (y1 - y0) * frac };
    }
  }
  return best;
}

/* ---------- landing envelope ---------- */

function landingThresholds(body) {
  const safeSpeed = 18 + clamp(body.R, 10, 90) * 0.11;
  return {
    safeSpeed,
    safeTan: safeSpeed * 0.52,
    fatalSpeed: safeSpeed * 1.75,
    fatalTan: safeSpeed * 1.35,
  };
}

// The single source of truth for touchdown safety. Used both by the predictor
// and by the real contact handler, so the preview always matches the outcome.
function classifyLanding(body, vIn, vTan, tiltAbs, ship) {
  const th = landingThresholds(body);
  const tilt = clamp(tiltAbs, 0, Math.PI);
  const base = {
    vIn: Math.max(0, vIn), vTan: Math.max(0, vTan), tilt,
    safeSpeed: th.safeSpeed, safeTan: th.safeTan,
    fatalSpeed: th.fatalSpeed, fatalTan: th.fatalTan,
    damage: 0, label: 'SAFE', safety: 'safe', reasons: [], lethal: false,
  };
  if (!body.landable) {
    base.safety = 'fatal'; base.lethal = true;
    if (body.kind === 'star') {
      base.label = body.star && body.star.blackhole ? 'EVENT HORIZON' : 'STELLAR IMPACT';
      base.reasons.push('No ship survives a star.');
    } else {
      base.label = 'NO SURFACE';
      base.reasons.push('Gas giant: crush depth far above the core.');
    }
    return base;
  }
  if (body.surfaceHazard && !hazardRequirementMet(ship, body)) {
    base.safety = 'fatal'; base.lethal = true;
    base.label = body.surfaceHazard.type === 'heat' ? 'SURFACE TOO HOT' : 'RADIATION FATAL';
    base.reasons.push(body.surfaceHazard.type === 'heat'
      ? `Needs Thermal Plating ${roman(body.surfaceHazard.level)}.`
      : `Needs Rad Shielding ${roman(body.surfaceHazard.level)}.`);
    return base;
  }
  const eSpeed = clamp((base.vIn - th.safeSpeed) / (th.fatalSpeed - th.safeSpeed), 0, 1);
  const eTan = clamp((base.vTan - th.safeTan) / (th.fatalTan - th.safeTan), 0, 1);
  const eTilt = clamp((tilt - SAFE_TILT) / (FATAL_TILT - SAFE_TILT), 0, 1);
  if (base.vIn <= th.safeSpeed && base.vTan <= th.safeTan && tilt <= SAFE_TILT) {
    return base;
  }
  let fatal = false;
  if (base.vIn >= th.fatalSpeed) { fatal = true; base.reasons.push('Impact speed too high'); }
  if (base.vTan >= th.fatalTan) { fatal = true; base.reasons.push('Lateral drift too high'); }
  if (tilt >= FATAL_TILT) { fatal = true; base.reasons.push('Ship is not upright'); }
  if (fatal) {
    base.safety = 'fatal'; base.lethal = true; base.label = 'FATAL IMPACT';
    return base;
  }
  const damage = Math.round(6 + 62 * eSpeed + 18 * eTan + 16 * eTilt);
  base.damage = damage;
  base.safety = damage >= ship.hull ? 'fatal' : 'risky';
  base.lethal = damage >= ship.hull;
  base.label = base.safety === 'fatal' ? 'FATAL IMPACT' : `RISKY −${damage} HULL`;
  if (eSpeed > 0) base.reasons.push('Descent too fast');
  if (eTan > 0) base.reasons.push('Too much drift');
  if (eTilt > 0) base.reasons.push('Tilted on contact');
  return base;
}

function predictHeadingAt(dt, ship) {
  const w = ship.angVel;
  if (Math.abs(w) < 1e-4) return ship.heading;
  if (!ship.stab) return ship.heading + w * dt;
  const delay = Math.max(0, ship.stabTimer || 0);
  const stopTime = Math.abs(w) / RCS_ACC;
  const total = delay + stopTime;
  if (dt >= total) {
    return ship.heading + w * delay + 0.5 * w * Math.abs(w) / RCS_ACC;
  }
  if (dt <= delay) return ship.heading + w * dt;
  const t2 = dt - delay;
  return ship.heading + w * delay + w * t2 - 0.5 * Math.sign(w) * RCS_ACC * t2 * t2;
}

/* ---------- trajectory predictor ---------- */

/**
 * Integrate a ballistic (coasting) copy of the ship forward with the exact
 * same velocity-Verlet step and fixed tick as the live simulation.
 *
 * opts.target(tick, states) -> {x,y,radius} or null, used for closest approach.
 * Returns {points, marks, hit, closest, relPoints, t0, horizon, endTick}.
 */
function predictPath(sys, tick0, ship, horizon, opts) {
  opts = opts || {};
  const t0 = tick0;
  const steps = Math.round(horizon * 60);
  const sampleEvery = 5;
  const relEvery = 12;
  const x0 = ship.x, y0 = ship.y, vx0 = ship.vx, vy0 = ship.vy;
  let x = x0, y = y0, vx = vx0, vy = vy0;
  let t = tick0;
  const points = [];
  const relPoints = [];
  const marks = [];
  const markSeconds = [10, 30, 60, 120, 180];
  let markIdx = 0;

  const domId = ship.dominantId;
  const domBody = domId ? sys.byId[domId] : null;
  const domNow = domBody ? bodyStatesAt(sys, tick0 * H)[domBody.idx] : null;
  const wantRel = domBody && domBody.kind !== 'star';
  const relEnd = wantRel ? Math.max(0, Math.min(steps, Math.round(clamp(38 + domBody.R * 0.85, 48, 125) * 60))) : 0;

  let hit = null;
  let closest = null;
  let prevX = x0, prevY = y0;
  let prevDomId = ship.dominantId || null;

  points.push({ x: x0, y: y0, t: tick0 * H });
  if (wantRel) relPoints.push({ x: x0 - domNow.x + domNow.x, y: y0 - domNow.y + domNow.y, t: tick0 * H });

  for (let i = 1; i <= steps; i++) {
    const ticksPrev = tick0 + i - 1;
    const timePrev = ticksPrev * H;
    const timeNow = (ticksPrev + 1) * H;
    const s0 = bodyStatesAt(sys, timePrev);
    const dom0 = selectDominant(sys, s0, x, y, prevDomId);
    const a0 = primaryGravityAccel(sys, s0, x, y, dom0);
    const vhx = vx + a0.x * H * 0.5;
    const vhy = vy + a0.y * H * 0.5;
    const nx = x + vhx * H;
    const ny = y + vhy * H;
    const s1 = bodyStatesAt(sys, timeNow);
    const a1 = primaryGravityAccel(sys, s1, nx, ny, dom0);
    const nvx = vhx + a1.x * H * 0.5;
    const nvy = vhy + a1.y * H * 0.5;
    const nextDom = selectDominant(sys, s1, nx, ny, dom0 ? dom0.id : prevDomId);

    // closest approach to the tracked target
    let targetHitInfo = null;
    if (opts.target) {
      const tg = opts.target(ticksPrev + 1, s1);
      if (tg) {
        const dx = tg.x - nx, dy = tg.y - ny;
        const miss = Math.max(0, Math.hypot(dx, dy) - (tg.radius || 0));
        if (!closest || miss < closest.miss) {
          closest = { t: timeNow, tick: ticksPrev + 1, x: nx, y: ny, tx: tg.x, ty: tg.y, miss, hit: false };
        }
        targetHitInfo = { tg, miss };
      }
    }

    // swept collision against every gravitating body
    let bodyHit = null;
    for (let bi = 0; bi < sys.bodies.length; bi++) {
      const b = sys.bodies[bi];
      const bs = s1[bi];
      const frac = segmentSphereFrac(x, y, nx, ny, bs.x, bs.y, b.R + SHIP_CONTACT_R);
      if (frac < 0) continue;
      if (!bodyHit || frac < bodyHit.frac) {
        bodyHit = { frac, body: b, index: bi, bs };
      }
    }

    if (bodyHit) {
      const f = bodyHit.frac;
      const hx = x + (nx - x) * f, hy = y + (ny - y) * f;
      const b = bodyHit.body;
      const bs = bodyHit.bs;
      const dx = hx - bs.x, dy = hy - bs.y;
      const d = Math.hypot(dx, dy) || 1;
      const nxn = dx / d, nyn = dy / d;
      const rvx = nvx - bs.vx, rvy = nvy - bs.vy;
      const radial = rvx * nxn + rvy * nyn;
      const vIn = -radial;
      const vTan = Math.abs(rvx * -nyn + rvy * nxn);
      const hitSimTime = (ticksPrev + f) * H;
      const elapsed = hitSimTime - tick0 * H;
      const headingAtHit = predictHeadingAt(elapsed, ship);
      const tiltAbs = Math.abs(angleDiff(headingAtHit, Math.atan2(nyn, nxn)));
      const cls = classifyLanding(b, vIn, vTan, tiltAbs, ship);
      hit = {
        bodyId: b.id, bodyIndex: bodyHit.index, tick: ticksPrev + f, t: hitSimTime, elapsed,
        x: hx, y: hy, nx: nxn, ny: nyn,
        speed: Math.hypot(rvx, rvy), vIn: cls.vIn, vTan: cls.vTan, tilt: cls.tilt,
        safety: cls.safety, label: cls.label, damage: cls.damage, reasons: cls.reasons,
        lethal: cls.lethal, cls,
        shipVx: nvx, shipVy: nvy, bodyVx: bs.vx, bodyVy: bs.vy,
      };
      points.push({ x: hx, y: hy, t: hitSimTime });
      if (wantRel && i <= relEnd) {
        relPoints.push({ x: hx - bs.x + domNow.x, y: hy - bs.y + domNow.y, t: hitSimTime });
      }
      const tgtBodyIdx = opts.targetBodyId && sys.byId[opts.targetBodyId] ? sys.byId[opts.targetBodyId].idx : -1;
      if (opts.target && bodyHit.index === tgtBodyIdx) {
        closest = {
          t: hitSimTime, tick: ticksPrev + f, x: hx, y: hy,
          tx: bs.x + nxn * b.R, ty: bs.y + nyn * b.R, miss: 0, hit: true, bodyId: b.id,
        };
      } else if (opts.target && targetHitInfo) {
        // The path ends at this contact; evaluate the target at the actual contact point.
        const tg = targetHitInfo.tg;
        const missHit = Math.max(0, Math.hypot(tg.x - hx, tg.y - hy) - (tg.radius || 0));
        if (!closest || missHit < closest.miss) {
          closest = { t: hitSimTime, tick: ticksPrev + f, x: hx, y: hy, tx: tg.x, ty: tg.y, miss: missHit, hit: false };
        }
      }
      break;
    }

    x = nx; y = ny; vx = nvx; vy = nvy;
    prevX = nx; prevY = ny;
    prevDomId = nextDom ? nextDom.id : prevDomId;

    if (i % sampleEvery === 0) {
      points.push({ x, y, t: timeNow });
    }
    if (wantRel && i <= relEnd) {
      const ds = s1[domBody.idx];
      if (i % relEvery === 0) {
        relPoints.push({ x: x - ds.x + domNow.x, y: y - ds.y + domNow.y, t: timeNow });
      }
    }
    const sec = timeNow - tick0 * H;
    while (markIdx < markSeconds.length && sec >= markSeconds[markIdx]) {
      marks.push({ t: markSeconds[markIdx], absT: tick0 * H + markSeconds[markIdx], x, y, sec });
      markIdx++;
    }
  }

  if (!points.length || points[points.length - 1].t < (tick0 + steps) * H - 1e-6) {
    // no hit within horizon; last sample may lag by up to sampleEvery ticks
    points.push({ x, y, t: (tick0 + steps) * H });
  }

  return {
    t0: tick0 * H, horizon, endTick: tick0 + steps,
    points, marks, hit, closest,
    relPoints: wantRel ? relPoints : null,
    relBodyId: wantRel ? domId : null,
    domNow: domNow ? { x: domNow.x, y: domNow.y } : null,
    end: { x, y },
  };
}

/* ---------- live flight step ---------- */

function getShipRelVelocity(states, domBody) {
  const s = states[domBody.idx];
  return { x: game.ship.vx - s.vx, y: game.ship.vy - s.vy, state: s };
}

// Dominant body = strongest local gravitational influence. We use a patched-
// conic hierarchy: inside a moon's sphere of influence the moon dominates;
// otherwise inside a planet's SOI the planet dominates; otherwise the star.
// A small hysteresis margin stops the reference flickering on a boundary.
function updateDominant(states) {
  const ship = game.ship, sys = game.sys;
  let best;
  if (ship.landedBodyId) best = sys.byId[ship.landedBodyId] || null;
  else best = selectDominant(sys, states, ship.x, ship.y, ship.dominantId || null);
  if (best && ship.dominantId !== best.id) {
    const prev = ship.dominantId;
    ship.dominantId = best.id;
    if (prev && game.phase === 'playing') onDominantChanged(best, sys.byId[prev]);
  }
  return best;
}

// Landing computer: a real flight aid. It chooses the nearest accessible
// landable body (often, but not always, the dominant body) and only commands
// RCS torque and the main engine throttle. Every motion comes from physics.
function computeAssist(states, dom) {
  const ship = game.ship, sys = game.sys;
  const off = { armed: false, engaged: false };
  if (!ship.upgrades.lander || !ship.assistOn) {
    ship.assist = off;
    return off;
  }
  // Target: nearest landable, reachable body by surface gap.
  let body = null, bs = null, gap = Infinity;
  for (const b of sys.bodies) {
    if (!b.landable || !hazardRequirementMet(ship, b)) continue;
    const s = states[b.idx];
    const g = Math.hypot(ship.x - s.x, ship.y - s.y) - (b.R + SHIP_CONTACT_R);
    if (g > -3 && g < gap) { gap = g; body = b; bs = s; }
  }
  if (!body) { ship.assist = off; return off; }
  const range = Math.max(240, body.R * 2.6);
  const canLand = ship.fuel > 0.2;
  if (!canLand || gap > range) {
    ship.assist = { armed: canLand && gap <= range, engaged: false, bodyId: body.id };
    return ship.assist;
  }
  const prev = ship.assist || {};
  if (!prev.engaged || prev.bodyId !== body.id) {
    if (typeof showToast === 'function') showToast(`LANDING COMPUTER · ${body.name.toUpperCase()}`, 'info', 1800);
    if (typeof playSfx === 'function') playSfx('click');
  }
  const dx = ship.x - bs.x, dy = ship.y - bs.y;
  const r = Math.hypot(dx, dy) || 1;
  const nx = dx / r, ny = dy / r;
  const rvx = ship.vx - bs.vx, rvy = ship.vy - bs.vy;
  const vRad = rvx * nx + rvy * ny;
  const g = dom ? primaryGravityAccel(sys, states, ship.x, ship.y, dom) : { x: 0, y: 0 };
  const vDesc = gap > 36 ? 17 : gap > 5 ? 4.2 + gap * 0.42 : 3.2;
  const dvx = -vDesc * nx, dvy = -vDesc * ny;
  // Commanded thrust vector: cancel gravity, then drive relative velocity to a gentle vertical descent.
  const K = 1.12;
  const ax = -g.x + K * (dvx - rvx);
  const ay = -g.y + K * (dvy - rvy);
  const cmdMag = Math.hypot(ax, ay);
  let targetAng = cmdMag > 0.4 ? Math.atan2(ay, ax) : Math.atan2(ny, nx);
  // Finish upright: as the surface nears, blend the thrust axis toward the local vertical.
  const finalBlend = 1 - smoothstep(3, 22, gap);
  targetAng = angleLerp(targetAng, Math.atan2(ny, nx), finalBlend * 0.8);
  const err = angleDiff(targetAng, ship.heading);
  const alpha = clamp(7.2 * err - 4.9 * ship.angVel, -RCS_ACC, RCS_ACC);
  const cosErr = Math.cos(err);
  const align = clamp01((cosErr - 0.72) / 0.24);
  const thrust = thrustAt(ship.upgrades.engine);
  let thrCmd = clamp(cmdMag / thrust, 0, 1) * align;
  if (ship.fuel <= 0.01) thrCmd = 0;
  ship.assist = {
    armed: true, engaged: true, bodyId: body.id, gap,
    alpha, throttle: thrCmd, targetAng, nx, ny,
  };
  return ship.assist;
}

// Advance the ship by one fixed simulation substep.
// rdt = real-time share of this substep (controls act at real-time rates).
// sdt = simulated time (equal to H; warp runs several of these per real tick).
function advanceFlightSubstep(rdt, sdt) {
  const sys = game.sys, ship = game.ship;
  const tick = game.tick;
  const states0 = bodyStatesAt(sys, tick * H);

  /* --- dominant body & flight aids --- */
  const dom = updateDominant(states0);
  const assist = computeAssist(states0, dom);
  let alpha = 0;
  let engineDemand = game.input.engine;
  let rcsMode = 'off';
  ship.rcsActive = false;
  ship.rcsDir = 0;

  if (assist.engaged) {
    alpha = assist.alpha;
    engineDemand = assist.throttle;
    if (Math.abs(alpha) > 0.08) { ship.rcsActive = true; ship.rcsDir = sign(alpha); }
  } else if (game.input.left || game.input.right) {
    const dir = (game.input.left ? 1 : 0) + (game.input.right ? -1 : 0);
    if (dir !== 0) {
      alpha = dir * RCS_ACC;
      ship.rcsActive = true; ship.rcsDir = dir;
    }
    ship.stabTimer = STAB_DELAY;
  } else if (game.input.prograde || game.input.retrograde) {
    // Prograde / retrograde hold: point along velocity relative to the dominant body.
    let rv = null;
    if (dom) rv = getShipRelVelocity(states0, dom);
    const speedRel = rv ? Math.hypot(rv.x, rv.y) : 0;
    let valid = speedRel > 0.35;
    let targetAng = ship.heading;
    if (valid) {
      targetAng = Math.atan2(rv.y, rv.x) + (game.input.retrograde && !game.input.prograde ? Math.PI : 0);
      const err = angleDiff(targetAng, ship.heading);
      alpha = clamp(8.2 * err - 5.2 * ship.angVel, -RCS_ACC, RCS_ACC);
      if (Math.abs(alpha) > 0.06) { ship.rcsActive = true; ship.rcsDir = sign(alpha); }
    } else {
      // No meaningful velocity vector: hold heading and damp rotation.
      alpha = clamp(-ship.angVel * 6, -RCS_ACC, RCS_ACC);
      if (Math.abs(alpha) > 0.06) { ship.rcsActive = true; ship.rcsDir = sign(alpha); }
    }
    ship.stabTimer = STAB_DELAY * 0.7;
  } else if (ship.stab) {
    if (ship.stabTimer > 0) {
      ship.stabTimer = Math.max(0, ship.stabTimer - rdt);
    } else if (Math.abs(ship.angVel) > 0.012) {
      // Bang-bang counter-thrust: the stabiliser rotates the ship with real RCS authority.
      alpha = -sign(ship.angVel) * RCS_ACC;
      ship.rcsActive = true; ship.rcsDir = sign(alpha);
    } else if (ship.angVel !== 0) {
      ship.angVel = 0;
    }
  }

  // Integrate rotation (real-time authority; warp never multiplies it).
  if (alpha !== 0) {
    ship.angVel += alpha * rdt;
    // Stabiliser crossing zero: stop cleanly instead of chattering.
    if (!assist.engaged && ship.stab && !(game.input.left || game.input.right || game.input.prograde || game.input.retrograde) && ship.stabTimer <= 0) {
      const before = ship.angVel - alpha * rdt;
      if (before * ship.angVel <= 0) {
        // advance only the fraction needed to reach zero angular velocity
        const frac = Math.abs(before) / Math.abs(alpha);
        ship.heading = normAngle(ship.heading + before * frac * rdt + 0.5 * alpha * (frac * rdt) * (frac * rdt));
        ship.angVel = 0;
      } else {
        ship.heading = normAngle(ship.heading + ship.angVel * rdt);
      }
    } else {
      ship.heading = normAngle(ship.heading + ship.angVel * rdt);
    }
  } else if (assist.engaged) {
    // computer holds attitude passively with residual damping
    ship.angVel *= Math.max(0, 1 - 4 * rdt);
    ship.heading = normAngle(ship.heading + ship.angVel * rdt);
  } else {
    ship.heading = normAngle(ship.heading + ship.angVel * rdt);
  }
  ship.rcsTorque = alpha;

  /* --- engine & fuel --- */
  const burnRate = burnAt(ship.upgrades.engine);
  if (assist.engaged) {
    const want = clamp(engineDemand, 0, 1);
    if (ship.fuel > 0) {
      ship.throttle += clamp(want - ship.throttle, -THROTTLE_DOWN * rdt, THROTTLE_UP * rdt);
    } else {
      ship.throttle = Math.max(0, ship.throttle - THROTTLE_DOWN * rdt);
    }
  } else if (engineDemand && ship.fuel > 0) {
    // Manual main engine: power builds while held and cuts immediately on release.
    ship.throttle = Math.min(1, ship.throttle + THROTTLE_UP * rdt);
  } else {
    ship.throttle = 0;
  }
  ship.throttle = clamp(ship.throttle, 0, 1);
  if (ship.throttle <= 0) ship.throttle = 0;

  let dvx = 0, dvy = 0;
  const thrustAccel = thrustAt(ship.upgrades.engine);
  if (ship.throttle > 0 && ship.fuel > 0) {
    const burn = Math.min(ship.fuel, burnRate * ship.throttle * rdt);
    ship.fuel = Math.max(0, ship.fuel - burn);
    const accel = thrustAccel * ship.throttle;
    dvx = Math.cos(ship.heading) * accel * rdt;
    dvy = Math.sin(ship.heading) * accel * rdt;
    ship.thrustAccel = accel;
  } else {
    ship.thrustAccel = 0;
  }
  if (ship.fuel <= 0) ship.fuel = 0;

  /* --- coasting integration (velocity Verlet, identical to predictor) --- */
  const prevX = ship.x, prevY = ship.y;
  const a0 = primaryGravityAccel(sys, states0, ship.x, ship.y, dom);
  let vhx = ship.vx + a0.x * sdt * 0.5;
  let vhy = ship.vy + a0.y * sdt * 0.5;
  if (dvx !== 0 || dvy !== 0) { vhx += dvx; vhy += dvy; }
  // Note: thrust is added to the half-step velocity, which makes it a kick-drift-kick
  // step. With no thrust the arithmetic is exactly the predictor's Verlet step.
  const nx = ship.x + vhx * sdt;
  const ny = ship.y + vhy * sdt;
  const nt = tick + 1;
  const t1sec = nt * H;
  const states1 = bodyStatesAt(sys, t1sec);
  const a1 = primaryGravityAccel(sys, states1, nx, ny, dom);
  const nvx = vhx + a1.x * sdt * 0.5;
  const nvy = vhy + a1.y * sdt * 0.5;

  ship.x = nx; ship.y = ny; ship.vx = nvx; ship.vy = nvy;
  ship.thrustPower = ship.throttle;

  const hit = findCollision(sys, states1, ship, prevX, prevY, nx, ny, nt);
  if (hit) {
    handleShipCollision(hit, states1, nt);
    return false;
  }
  game.tick = nt;
  return true;
}

function handleShipCollision(hit, states, tickAt) {
  const ship = game.ship, sys = game.sys;
  const b = hit.body;
  const bs = states[hit.index];
  const dx = hit.x - bs.x, dy = hit.y - bs.y;
  const d = Math.hypot(dx, dy) || 1;
  const nx = dx / d, ny = dy / d;
  const rvx = ship.vx - bs.vx, rvy = ship.vy - bs.vy;
  const radial = rvx * nx + rvy * ny;
  const vIn = -radial;
  const vTan = Math.abs(rvx * -ny + rvy * nx);
  const tiltAbs = Math.abs(angleDiff(ship.heading, Math.atan2(ny, nx)));
  const cls = classifyLanding(b, vIn, vTan, tiltAbs, ship);
  game.tick = tickAt;
  ship.x = hit.x; ship.y = hit.y;
  ship.thrustPower = 0;

  if (cls.safety === 'fatal') {
    ship.fatalKind = bodyFatalLabel(b);
    onFatalImpact(b, cls);
    return;
  }
  if (cls.damage > 0) {
    applyHullDamage(cls.damage, `rough landing on ${b.name}`, { landing: true });
    if (game.phase !== 'playing') return;
  }
  settleOnBody(b, bs, nx, ny, tickAt);
  onTouchdown(b, cls);
}

function bodyFatalLabel(b) {
  if (b.kind === 'star') return b.star && b.star.blackhole ? 'the event horizon of ' + b.name : 'the surface of ' + b.name;
  if (!b.landable) return 'the crushing clouds of ' + b.name;
  if (b.surfaceHazard) {
    return b.surfaceHazard.type === 'heat'
      ? 'the scorching surface of ' + b.name
      : 'the irradiated surface of ' + b.name;
  }
  return b.name;
}

function settleOnBody(b, bs, nx, ny, tickAt) {
  const ship = game.ship;
  const R = b.R + SHIP_CONTACT_R;
  ship.landedBodyId = b.id;
  ship.landAngle = Math.atan2(ny, nx);
  ship.x = bs.x + nx * R;
  ship.y = bs.y + ny * R;
  ship.vx = bs.vx; ship.vy = bs.vy;
  ship.heading = ship.landAngle;
  ship.angVel = 0;
  ship.throttle = 0;
  ship.thrustAccel = 0;
  ship.rcsActive = false;
  ship.rcsDir = 0;
  ship.stabTimer = STAB_DELAY;
  ship.launchGuard = null;
  ship.dominantId = b.id;
  ship.assist = { armed: false, engaged: false };
  game.tick = tickAt;
  game.stats.landings++;
}

// Hold the ship to the moving surface. Called once per simulation substep while landed.
function holdLandedAtTick(tickAt) {
  const ship = game.ship, sys = game.sys;
  const b = sys.byId[ship.landedBodyId];
  if (!b) return;
  const bs = bodyStatesAt(sys, tickAt * H)[b.idx];
  const nx = Math.cos(ship.landAngle), ny = Math.sin(ship.landAngle);
  const R = b.R + SHIP_CONTACT_R;
  ship.x = bs.x + nx * R;
  ship.y = bs.y + ny * R;
  ship.vx = bs.vx; ship.vy = bs.vy;
  ship.heading = ship.landAngle;
  ship.angVel = 0;
  ship.throttle = 0;
  ship.thrustAccel = 0;
  ship.thrustPower = 0;
  ship.rcsActive = false;
  ship.rcsDir = 0;
  ship.dominantId = b.id;
}

function performLaunch() {
  const ship = game.ship, sys = game.sys;
  const body = sys.byId[ship.landedBodyId];
  if (!body) return;
  const bs = bodyStatesAt(sys, game.tick * H)[body.idx];
  const nx = Math.cos(ship.landAngle), ny = Math.sin(ship.landAngle);
  const R = body.R + SHIP_CONTACT_R + 0.45;
  ship.landedBodyId = null;
  ship.x = bs.x + nx * R;
  ship.y = bs.y + ny * R;
  ship.vx = bs.vx + nx * LAUNCH_KICK;
  ship.vy = bs.vy + ny * LAUNCH_KICK;
  ship.heading = ship.landAngle;
  ship.angVel = 0;
  ship.throttle = Math.max(ship.throttle, LAUNCH_THROTTLE);
  ship.stabTimer = STAB_DELAY;
  ship.launchGuard = { bodyId: body.id, tick: game.tick, cleared: false };
  ship.assistOn = false;
  ship.assist = { armed: false, engaged: false };
  game.stats.launches++;
  onLiftoff(body);
}

/* ---------- hazards ---------- */

function updateHazards(states, sdt) {
  const sys = game.sys, ship = game.ship;
  const thermal = ship.upgrades.thermal || 0;
  const rad = ship.upgrades.rad || 0;

  // Heat from stars (closest star edge relative to its heat radius).
  let heatIn = 0;
  for (const id of sys.starIds) {
    const star = sys.byId[id];
    if (!star.star || star.star.heatMul <= 0) continue;
    const hs = effectiveHeatRadius(star);
    const s = states[star.idx];
    const d = Math.hypot(ship.x - s.x, ship.y - s.y);
    if (d < hs) heatIn = Math.max(heatIn, (1 - d / hs) * (star.star.heat || 1) * 1.15);
  }

  // Radiation from spherical-shell zones.
  let radIn = 0;
  for (const z of sys.radZones) {
    const ps = states[sys.byId[z.parentId].idx];
    const d = Math.hypot(ship.x - ps.x, ship.y - ps.y);
    if (d > z.r0 && d < z.r1) {
      const mid = (z.r0 + z.r1) * 0.5, half = (z.r1 - z.r0) * 0.5;
      const shape = clamp01(1 - Math.pow(Math.abs(d - mid) / half, 2));
      // The bump is flat-ish at the centre of the belt.
      radIn = Math.max(radIn, Math.pow(shape, 0.45) * (0.55 + z.strength / 16));
    }
  }

  ship.heatIn = heatIn;
  ship.radIn = radIn;

  if (heatIn > 0) {
    ship.heat += heatIn * HEAT_RATE * (1 - 0.42 * thermal) * sdt;
  } else {
    ship.heat -= HEAT_COOL * sdt;
  }
  ship.heat = clamp(ship.heat, 0, 140);
  if (ship.heat > 55 && !game.flags.heatWarn && game.phase === 'playing') {
    game.flags.heatWarn = true;
    queueTip('Hull overheating. Pull away from the star — Thermal Plating resists heat.', 7);
    playSfx('warn');
  }
  if (ship.heat > 100) {
    applyHullDamage((ship.heat - 100) * 0.18 * Math.max(0.1, 1 - 0.55 * thermal) * sdt, 'heat', { env: true, silent: true });
  }

  if (radIn > 0) {
    ship.rad += radIn * RAD_RATE * (1 - 0.42 * rad) * sdt;
  } else {
    ship.rad -= RAD_COOL * sdt;
  }
  ship.rad = clamp(ship.rad, 0, 140);
  if (ship.rad > 55 && !game.flags.radWarn && game.phase === 'playing') {
    game.flags.radWarn = true;
    queueTip('Radiation dose climbing. Leave the purple belt — Rad Shielding resists it.', 7);
    playSfx('warn');
  }
  if (ship.rad > 100) {
    applyHullDamage((ship.rad - 100) * 0.16 * Math.max(0.1, 1 - 0.55 * rad) * sdt, 'radiation', { env: true, silent: true });
  }
}

function checkDebris(states) {
  const sys = game.sys, ship = game.ship;
  if (ship.landedBodyId) return;
  if (ship.landingGrace > 0) { ship.landingGrace -= H; return; }
  for (const field of sys.debrisFields) {
    for (const piece of field.pieces) {
      if (!piece.active) continue;
      const p = debrisPiecePos(sys, field, piece, game.tick * H);
      const dx = ship.x - p.x, dy = ship.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d < piece.size + 2.6) {
        const nx = d > 1e-4 ? dx / d : 1, ny = d > 1e-4 ? dy / d : 0;
        const rvx = ship.vx - p.vx, rvy = ship.vy - p.vy;
        const relSpeed = Math.hypot(rvx, rvy);
        const dmg = clamp(6 + relSpeed * 0.22, 8, 30);
        piece.active = false;
        const kick = Math.max(5, Math.min(22, relSpeed * 0.28));
        ship.vx += nx * kick; ship.vy += ny * kick;
        spawnHitFx(p.x, p.y, Math.min(20, 6 + relSpeed * 0.2));
        applyHullDamage(dmg, 'debris impact', { debris: true });
        game.cam.shake = Math.max(game.cam.shake, Math.min(16, 4 + relSpeed * 0.12));
        if (game.phase !== 'playing') return;
      }
    }
  }
}
