// ============================================================================
// ESCAPE-V :: 30-predict.js
// The predicted path.
//
// A "ghost" ship is integrated forward with exactly the same fixed timestep and
// the same force function as the real ship, assuming no thrust. While the real
// ship coasts, its trajectory *is* the ghost's trajectory, bit for bit.
//
// ghost.pts holds the trajectory samples: pts[2*i], pts[2*i+1] is the position
// at sim time ghost.t0 + i*DT. The sample at index i = (game.time - ghost.t0)/DT
// is the ship's current position, so the future path starts there.
//
// The ghost is reset whenever the ship's velocity changes for any other reason
// (engine burn, collision, dock, undock, new system in play).
// ============================================================================

const ghost = {
  x: 0, y: 0, vx: 0, vy: 0,   // ghost state
  pts: [],                     // flat [x0,y0,x1,y1,...] of the trajectory
  t0: 0,                       // sim time of pts[0]
  impact: null,                 // {body, t, speed, x, y} first impact on the path
  forceVersion: -1,
};

function resetGhost() {
  ghost.x = ship.x; ghost.y = ship.y;
  ghost.vx = ship.vx; ghost.vy = ship.vy;
  ghost.pts.length = 0;
  ghost.pts.push(ship.x, ship.y);   // sample 0 = state at ghost.t0
  ghost.t0 = game.time;
  ghost.impact = null;
  ghost.forceVersion = game.forceVersion;
}

// Sample index that matches the ship's current time (fractional-safe).
function ghostShipIndex() {
  return Math.round((game.time - ghost.t0) / CONFIG.DT);
}

// Append one sample to the ghost trajectory (integrating one fixed step).
function ghostAppend() {
  const t = ghost.t0 + (ghost.pts.length / 2 - 1) * CONFIG.DT;
  integrateStep(ghost, CONFIG.DT, t, 0, 0);
  ghost.pts.push(ghost.x, ghost.y);
  if (!ghost.impact) {
    const hit = bodyHitAt(ghost.x, ghost.y, t + CONFIG.DT);
    if (hit) {
      const rvx = ghost.vx - hit.vx, rvy = ghost.vy - hit.vy;
      ghost.impact = { body: hit, t: t + CONFIG.DT,
        speed: Math.sqrt(rvx * rvx + rvy * rvy), x: ghost.x, y: ghost.y };
    }
  }
}

// Extend the ghost forward by up to `budgetMs` milliseconds of work.
function extendGhost(budgetMs) {
  const start = performance.now();
  let n = 0;
  while (n < 200000) {
    ghostAppend();
    n++;
    if (ghost.impact) break;
    if ((n & 127) === 0 && performance.now() - start > budgetMs) break;
  }
  return n;
}

// Which body (if any) contains the point at time t?
function bodyHitAt(x, y, t) {
  const tmp = { x: 0, y: 0 };
  for (const sys of universe.systems) {
    for (const b of sys.bodies) {
      let bx = sys.cx, by = sys.cy;
      for (const orb of b.orbits) { orbitPos(orb, t, tmp); bx += tmp.x; by += tmp.y; }
      const dx = x - bx, dy = y - by;
      const rr = b.radius + CONFIG.SHIP_RADIUS;
      if (dx * dx + dy * dy < rr * rr) return b;
    }
  }
  return null;
}

// Called once per frame, after the simulation time has advanced.
function updatePrediction() {
  if (game.ghostDirty || ghost.forceVersion !== game.forceVersion) {
    game.ghostDirty = false;
    resetGhost();
  }
  const steps = Math.max(0, Math.round((game.time - ghost.t0) / CONFIG.DT) - (ghost.pts.length / 2 - 1));
  for (let i = 0; i < steps; i++) ghostAppend();
  if (!ghost.impact) extendGhost(CONFIG.PREDICT_BUDGET_MS);
  trimGhost();
}

// Keep only the most recent horizon of samples.
function trimGhost() {
  const cap = Math.ceil(CONFIG.PREDICT_HORIZON / CONFIG.DT) + 64;
  const n = ghost.pts.length / 2;
  if (n > cap + 4096) {
    const drop = n - cap;
    ghost.pts.splice(0, drop * 2);
    ghost.t0 += drop * CONFIG.DT;
  }
}

// ---------------------------------------------------------------------------
// Two-body orbital elements of the ship relative to a body.
// ---------------------------------------------------------------------------
function orbitElements(rx, ry, vx, vy, mu) {
  const r = Math.sqrt(rx * rx + ry * ry) + 1e-9;
  const v2 = vx * vx + vy * vy;
  const h = rx * vy - ry * vx;                 // specific angular momentum (z)
  const alpha = 2 / r - v2 / mu;                // 1/a
  const a = Math.abs(alpha) < 1e-12 ? Infinity : 1 / alpha;
  // Eccentricity vector.
  const ex = (vy * h) / mu - rx / r;
  const ey = -(vx * h) / mu - ry / r;
  const e = Math.sqrt(ex * ex + ey * ey);
  const energy = v2 / 2 - mu / r;
  const bound = energy < 0;
  const peri = bound ? Math.abs(a) * (1 - e) : Math.abs(a) * (e - 1);
  const apo = bound ? Math.abs(a) * (1 + e) : Infinity;
  const period = bound ? TAU * Math.sqrt(Math.abs(a) * Math.abs(a) * Math.abs(a) / mu) : Infinity;
  return { r, v: Math.sqrt(v2), h, a: bound ? Math.abs(a) : -Math.abs(a), e,
           energy, bound, peri, apo, period, argPeri: Math.atan2(ey, ex) };
}

// The body with the strongest gravitational pull on the ship right now.
function dominantBody(x, y) {
  let best = null, bestA = -1;
  for (const sys of universe.systems) {
    for (const b of sys.bodies) {
      if (b.mu <= 0) continue;
      const dx = b.x - x, dy = b.y - y;
      const r2 = dx * dx + dy * dy + 1;
      const a = b.mu / r2;
      if (a > bestA) { bestA = a; best = b; }
    }
  }
  return best;
}