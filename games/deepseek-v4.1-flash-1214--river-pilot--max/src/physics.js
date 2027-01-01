// Orbital mechanics, gravity, collision and coast-path prediction.
//
// Model: analytic Kepler orbits for every celestial body, plus patched-conic
// gravity for the ship. Outside every planet's sphere of influence (SOI) the
// ship falls through the system's central gravity (the star or binary
// barycentre). Inside a planet's SOI that planet's gravity owns the ship; inside
// a moon's smaller SOI, the moon does. Velocity is always continuous, while
// acceleration changes at an SOI edge, so flybys bend the path and gravity
// assists work while local orbits stay clean and stable.
//
// Inside body B's SOI the ship inherits B's own acceleration from the rest of
// the system (`bodyFrameAccel`), so relative to B it is an exact two-body
// problem: local Kepler ellipses stay stable for as long as you like.
//
// `makeField(sys)` packs every body's orbital elements into typed arrays for
// the two hot loops (live integration and coast prediction). Both use the same
// sampler, force model, step size and collision routine, so a coasting ship
// follows its predicted path to the impact point, position and time.
import { TAU, wrapAngle } from './math.js';

// ---------------------------------------------------------------------------
// Kepler orbits
// ---------------------------------------------------------------------------

/** Solve Kepler's equation M = E - e sin E for modest eccentricities. */
export function solveKepler(M, e) {
  let m = M % TAU;
  if (m < 0) m += TAU;
  let E = e < 0.8 ? m + e * Math.sin(m) : Math.PI;
  for (let i = 0; i < 8; i++) {
    const f = E - e * Math.sin(E) - m;
    const fp = 1 - e * Math.cos(E);
    const d = f / fp;
    E -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  return E;
}

/**
 * Relative state on a Kepler ellipse.
 * orbit: { a, e, n, M0, peri, dir }. The focus sits at the origin (the parent).
 */
export function keplerRelative(orbit, t) {
  const dir = orbit.dir || 1;
  const e = orbit.e || 0;
  const M = orbit.M0 + dir * orbit.n * t;
  const c = Math.cos(orbit.peri || 0);
  const s = Math.sin(orbit.peri || 0);
  if (e === 0) {
    const cosM = Math.cos(M);
    const sinM = Math.sin(M);
    const x0 = orbit.a * cosM;
    const y0 = orbit.a * sinM;
    const v0x = -orbit.a * orbit.n * sinM * dir;
    const v0y = orbit.a * orbit.n * cosM * dir;
    return {
      pos: { x: x0 * c - y0 * s, y: y0 * c + x0 * s },
      vel: { x: v0x * c - v0y * s, y: v0y * c + v0x * s },
    };
  }
  const E = solveKepler(M, e);
  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const sq = Math.sqrt(1 - e * e);
  const edot = (orbit.n / (1 - e * cosE)) * dir;
  const x0 = orbit.a * (cosE - e);
  const y0 = orbit.a * sq * sinE;
  const v0x = -orbit.a * sinE * edot;
  const v0y = orbit.a * sq * cosE * edot;
  return {
    pos: { x: x0 * c - y0 * s, y: y0 * c + x0 * s },
    vel: { x: v0x * c - v0y * s, y: v0y * c + v0x * s },
  };
}

/** Sample a static ellipse around its focus (for orbit guide lines). */
export function sampleOrbit(orbit, steps = 96) {
  const pts = [];
  const e = orbit.e || 0;
  const c = Math.cos(orbit.peri || 0);
  const s = Math.sin(orbit.peri || 0);
  const sq = Math.sqrt(1 - e * e);
  for (let i = 0; i < steps; i++) {
    const E = (i / steps) * TAU;
    const x0 = orbit.a * (Math.cos(E) - e);
    const y0 = orbit.a * sq * Math.sin(E);
    pts.push({ x: x0 * c - y0 * s, y: y0 * c + x0 * s });
  }
  return pts;
}

/** State of one body at absolute time t. `cache` must only be reused for the same t. */
export function getBodyState(sys, body, t, cache) {
  if (cache) {
    const hit = cache.get(body.id);
    if (hit) return hit;
  }
  let state;
  if (body.binarySide) {
    const pair = sys.binary;
    const rel = keplerRelative(pair.relOrbit, t);
    const sA = {
      pos: { x: -pair.fracB * rel.pos.x, y: -pair.fracB * rel.pos.y },
      vel: { x: -pair.fracB * rel.vel.x, y: -pair.fracB * rel.vel.y },
    };
    const sB = {
      pos: { x: pair.fracA * rel.pos.x, y: pair.fracA * rel.pos.y },
      vel: { x: pair.fracA * rel.vel.x, y: pair.fracA * rel.vel.y },
    };
    if (cache) {
      cache.set(pair.idA, sA);
      cache.set(pair.idB, sB);
    }
    state = body.binarySide === 'A' ? sA : sB;
    if (cache) cache.set(body.id, state);
    return state;
  }
  const orb = body.orbit;
  if (!orb) {
    state = { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } };
  } else if (orb.parentId == null) {
    state = keplerRelative(orb, t);
  } else {
    const parent = sys.bodyById.get(orb.parentId);
    const ps = getBodyState(sys, parent, t, cache);
    const rel = keplerRelative(orb, t);
    state = {
      pos: { x: ps.pos.x + rel.pos.x, y: ps.pos.y + rel.pos.y },
      vel: { x: ps.vel.x + rel.vel.x, y: ps.vel.y + rel.vel.y },
    };
  }
  if (cache) cache.set(body.id, state);
  return state;
}

// ---------------------------------------------------------------------------
// Patched-conic gravity (reference implementation, used outside hot loops)
// ---------------------------------------------------------------------------

/**
 * Deepest body whose sphere of influence currently contains (x, y).
 * Returns a body, or null when the ship is in the central (solar) frame.
 * `cache` must be scoped to the same time t.
 */
export function activeBodyAt(sys, x, y, t, cache) {
  let best = null;
  let bestScore = Infinity;
  const attractors = sys.attractors || sys.planets;
  for (const body of attractors) {
    if (!(body.soi > 0)) continue;
    const s = getBodyState(sys, body, t, cache);
    const d = Math.hypot(x - s.pos.x, y - s.pos.y);
    if (d <= body.soi) {
      const score = d / body.soi;
      if (score < bestScore) {
        bestScore = score;
        best = body;
      }
    }
  }
  return best;
}

/**
 * Inertial acceleration of a body's own centre.
 * Inside B's sphere of influence the ship is simulated in B's frame, so it
 * inherits B's acceleration from the rest of the system.
 */
export function bodyFrameAccel(sys, body, t, cache) {
  if (!body) return { x: 0, y: 0 };
  if (body.binarySide) {
    const pair = sys.binary;
    if (!pair) return { x: 0, y: 0 };
    const rel = keplerRelative(pair.relOrbit, t);
    const r2 = rel.pos.x * rel.pos.x + rel.pos.y * rel.pos.y;
    const r = Math.sqrt(r2) || 1;
    const muOther = body.binarySide === 'A' ? pair.muB : pair.muA;
    const sign = body.binarySide === 'A' ? 1 : -1;
    const k = (sign * muOther) / (r2 * r);
    return { x: rel.pos.x * k, y: rel.pos.y * k };
  }
  if (!body.orbit) return { x: 0, y: 0 };
  if (body.orbit.parentId == null) {
    const s = getBodyState(sys, body, t, cache);
    const r2 = s.pos.x * s.pos.x + s.pos.y * s.pos.y;
    const r = Math.sqrt(r2);
    if (r < 1e-9) return { x: 0, y: 0 };
    const k = -sys.muCentral / (r2 * r);
    return { x: s.pos.x * k, y: s.pos.y * k };
  }
  const parent = sys.bodyById.get(body.orbit.parentId);
  const pa = bodyFrameAccel(sys, parent, t, cache);
  const rel = keplerRelative(body.orbit, t);
  const r2 = rel.pos.x * rel.pos.x + rel.pos.y * rel.pos.y;
  const r = Math.sqrt(r2) || 1;
  const k = -parent.mu / (r2 * r);
  return { x: pa.x + rel.pos.x * k, y: pa.y + rel.pos.y * k };
}

/** Acceleration at (x, y, t). Patched conic: active body's gravity in its own frame, or central. */
export function accelAt(sys, x, y, t, cache) {
  const body = activeBodyAt(sys, x, y, t, cache);
  let cx = 0;
  let cy = 0;
  let mu = sys.muCentral;
  let fx = 0;
  let fy = 0;
  if (body) {
    const s = getBodyState(sys, body, t, cache);
    cx = s.pos.x;
    cy = s.pos.y;
    mu = body.mu;
    const fa = bodyFrameAccel(sys, body, t, cache);
    fx = fa.x;
    fy = fa.y;
  }
  const dx = cx - x;
  const dy = cy - y;
  const r2 = dx * dx + dy * dy;
  if (r2 < 1e-9) return { x: fx, y: fy };
  const inv = mu / (r2 * Math.sqrt(r2));
  return { x: dx * inv + fx, y: dy * inv + fy };
}

/** One RK4 step for a coasting ship at absolute time t0. */
export function rk4Step(sys, x, y, vx, vy, t0, h) {
  const c0 = new Map();
  const cm = new Map();
  const c1 = new Map();
  const a1 = accelAt(sys, x, y, t0, c0);

  const x2 = x + vx * h * 0.5;
  const y2 = y + vy * h * 0.5;
  const vx2 = vx + a1.x * h * 0.5;
  const vy2 = vy + a1.y * h * 0.5;
  const a2 = accelAt(sys, x2, y2, t0 + h * 0.5, cm);

  const x3 = x + vx2 * h * 0.5;
  const y3 = y + vy2 * h * 0.5;
  const vx3 = vx + a2.x * h * 0.5;
  const vy3 = vy + a2.y * h * 0.5;
  const a3 = accelAt(sys, x3, y3, t0 + h * 0.5, cm);

  const x4 = x + vx3 * h;
  const y4 = y + vy3 * h;
  const vx4 = vx + a3.x * h;
  const vy4 = vy + a3.y * h;
  const a4 = accelAt(sys, x4, y4, t0 + h, c1);

  const h6 = h / 6;
  return {
    x: x + h6 * (vx + 2 * vx2 + 2 * vx3 + vx4),
    y: y + h6 * (vy + 2 * vy2 + 2 * vy3 + vy4),
    vx: vx + h6 * (a1.x + 2 * a2.x + 2 * a3.x + a4.x),
    vy: vy + h6 * (a1.y + 2 * a2.y + 2 * a3.y + a4.y),
  };
}

/** Current local reference: active SOI body, or the central star/barycentre. */
export function localReference(sys, x, y, t, cache = new Map()) {
  const active = activeBodyAt(sys, x, y, t, cache);
  if (active) {
    const state = getBodyState(sys, active, t, cache);
    return { body: active, state, active: true, vel: state.vel, pos: state.pos };
  }
  const central = sys.centralRef || sys.primaryStar;
  return {
    body: central,
    state: { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } },
    active: false,
    vel: { x: 0, y: 0 },
    pos: { x: 0, y: 0 },
  };
}

/** Nearest body by surface clearance, for altitude and the HUD readout. */
export function nearestBody(sys, x, y, t, cache = new Map()) {
  let best = null;
  let bestDist = Infinity;
  let state = null;
  for (const b of sys.gravBodies) {
    const s = getBodyState(sys, b, t, cache);
    const d = Math.hypot(x - s.pos.x, y - s.pos.y) - b.radius;
    if (d < bestDist) {
      bestDist = d;
      best = b;
      state = s;
    }
  }
  return { body: best, state, altitude: bestDist };
}

// ---------------------------------------------------------------------------
// Flat sampler: the force model for live flight and prediction
// ---------------------------------------------------------------------------

const fieldCache = new WeakMap();

/**
 * Build (or fetch) the typed-array gravity sampler for a system.
 * Layout for every body: parent indices, Kepler elements and output slots.
 */
export function makeField(sys) {
  const hit = fieldCache.get(sys);
  if (hit) return hit;

  const bodies = sys.bodies;
  const n = bodies.length;
  const indexOf = new Map();
  for (let i = 0; i < n; i++) indexOf.set(bodies[i].id, i);

  const parent = new Int32Array(n).fill(-1);
  const mode = new Int8Array(n); // 0 static, 1 circular, 2 eccentric, 3 binary pair
  const a = new Float64Array(n);
  const ecc = new Float64Array(n);
  const nm = new Float64Array(n);
  const M0 = new Float64Array(n);
  const cp = new Float64Array(n);
  const sp = new Float64Array(n);
  const sq = new Float64Array(n);
  const dir = new Int8Array(n).fill(1);
  const isAttr = new Uint8Array(n);
  const isBinary = new Uint8Array(n); // 1 = A, 2 = B
  const mu = new Float64Array(n);

  let binaryDone = -1;
  let pairIdx = 0;
  let pairRel = null;
  const pair = sys.binary;

  for (let i = 0; i < n; i++) {
    const b = bodies[i];
    mu[i] = b.mu || 0;
    if (b.binarySide) {
      mode[i] = 3;
      isBinary[i] = b.binarySide === 'A' ? 1 : 2;
      if (binaryDone < 0) {
        binaryDone = i;
        pairIdx = i;
        pairRel = {
          n: pair.relOrbit.n, dir: pair.relOrbit.dir || 1, e: pair.relOrbit.e || 0,
          cosP: Math.cos(pair.relOrbit.peri || 0), sinP: Math.sin(pair.relOrbit.peri || 0),
        };
        // Keep the full orbit for eccentric binary pairs.
        pairRel.orbit = pair.relOrbit;
      }
      continue;
    }
    const orb = b.orbit;
    if (!orb) continue; // static at the origin
    if (orb.parentId != null) parent[i] = indexOf.get(orb.parentId);
    mode[i] = (orb.e || 0) === 0 ? 1 : 2;
    a[i] = orb.a;
    ecc[i] = orb.e || 0;
    nm[i] = orb.n;
    M0[i] = orb.M0 || 0;
    cp[i] = Math.cos(orb.peri || 0);
    sp[i] = Math.sin(orb.peri || 0);
    sq[i] = Math.sqrt(1 - ecc[i] * ecc[i]);
    dir[i] = orb.dir || 1;
  }

  const attractors = sys.attractors || sys.planets;
  const attrIdx = new Int32Array(attractors.length);
  const attrMu = new Float64Array(attractors.length);
  const attrSoi = new Float64Array(attractors.length);
  const attrInvSoi = new Float64Array(attractors.length);
  for (let k = 0; k < attractors.length; k++) {
    const b = attractors[k];
    const i = indexOf.get(b.id);
    attrIdx[k] = i;
    attrMu[k] = b.mu;
    attrSoi[k] = b.soi;
    attrInvSoi[k] = 1 / b.soi;
    isAttr[i] = 1;
  }
  const solids = sys.solidBodies || [];
  const solidIdx = new Int32Array(solids.length);
  const solidRadius = new Float64Array(solids.length);
  for (let i = 0; i < solids.length; i++) {
    solidIdx[i] = indexOf.get(solids[i].id);
    solidRadius[i] = solids[i].radius;
  }

  // Order in sys.bodies puts parents before children (stars, planets, moons,
  // gates, debris). Assert it once in development builds.
  for (let i = 0; i < n; i++) {
    if (parent[i] >= 0 && parent[i] >= i) {
      throw new Error(`Body order error: ${bodies[i].id} precedes its parent`);
    }
  }

  const field = {
    sys, n, bodies, indexOf,
    px: new Float64Array(n), py: new Float64Array(n),
    pvx: new Float64Array(n), pvy: new Float64Array(n),
    fax: new Float64Array(n), fay: new Float64Array(n),
    t: NaN,
    attrCount: attractors.length,
    solidCount: solids.length,
    muCentral: sys.muCentral,
    binary: pair,

    /** Evaluate every body's position, velocity and frame acceleration at t. */
    sample(t) {
      if (this.t === t) return this;
      const px = this.px, py = this.py, pvx = this.pvx, pvy = this.pvy;
      const fax = this.fax, fay = this.fay;
      let pairX = 0, pairY = 0, pairVx = 0, pairVy = 0;
      if (pair && pairRel) {
        const r = keplerRel(pairRel, t);
        pairX = r.x; pairY = r.y; pairVx = r.vx; pairVy = r.vy;
      }
      for (let i = 0; i < n; i++) {
        const md = mode[i];
        if (md === 0) { px[i] = 0; py[i] = 0; pvx[i] = 0; pvy[i] = 0; }
        else if (md === 3) {
          if (isBinary[i] === 1) {
            const f = -pair.fracB;
            px[i] = f * pairX; py[i] = f * pairY; pvx[i] = f * pairVx; pvy[i] = f * pairVy;
          } else {
            const f = pair.fracA;
            px[i] = f * pairX; py[i] = f * pairY; pvx[i] = f * pairVx; pvy[i] = f * pairVy;
          }
        } else {
          // Relative Kepler state around the parent.
          const M = M0[i] + dir[i] * nm[i] * t;
          let x0, y0, v0x, v0y;
          if (md === 1) {
            const c = Math.cos(M), s = Math.sin(M);
            x0 = a[i] * c; y0 = a[i] * s;
            const v = a[i] * nm[i] * dir[i];
            v0x = -v * s; v0y = v * c;
          } else {
            const E = solveKepler(M, ecc[i]);
            const cE = Math.cos(E), sE = Math.sin(E);
            const ed = nm[i] * dir[i] / (1 - ecc[i] * cE);
            x0 = a[i] * (cE - ecc[i]); y0 = a[i] * sq[i] * sE;
            v0x = -a[i] * sE * ed; v0y = a[i] * sq[i] * cE * ed;
          }
          const rx = x0 * cp[i] - y0 * sp[i];
          const ry = y0 * cp[i] + x0 * sp[i];
          const rvx = v0x * cp[i] - v0y * sp[i];
          const rvy = v0y * cp[i] + v0x * sp[i];
          const pi = parent[i];
          if (pi >= 0) {
            px[i] = px[pi] + rx; py[i] = py[pi] + ry;
            pvx[i] = pvx[pi] + rvx; pvy[i] = pvy[pi] + rvy;
          } else {
            px[i] = rx; py[i] = ry; pvx[i] = rvx; pvy[i] = rvy;
          }
        }
        // Frame acceleration for attractors.
        if (isAttr[i]) {
          if (md === 3) {
            const r2 = pairX * pairX + pairY * pairY;
            const r = Math.sqrt(r2) || 1;
            const muOther = isBinary[i] === 1 ? pair.muB : pair.muA;
            const sign = isBinary[i] === 1 ? 1 : -1;
            const k = (sign * muOther) / (r2 * r);
            fax[i] = pairX * k; fay[i] = pairY * k;
          } else if (md === 0) {
            fax[i] = 0; fay[i] = 0;
          } else if (parent[i] < 0) {
            const r2 = px[i] * px[i] + py[i] * py[i];
            const r = Math.sqrt(r2);
            if (r < 1e-9) { fax[i] = 0; fay[i] = 0; }
            else {
              const k = -this.muCentral / (r2 * r);
              fax[i] = px[i] * k; fay[i] = py[i] * k;
            }
          } else {
            const pi = parent[i];
            const dx = px[i] - px[pi], dy = py[i] - py[pi];
            const r2 = dx * dx + dy * dy;
            const r = Math.sqrt(r2) || 1;
            const k = -mu[pi] / (r2 * r);
            fax[i] = fax[pi] + dx * k; fay[i] = fay[pi] + dy * k;
          }
        }
      }
      this.t = t;
      return this;
    },

    /** Acceleration at (x, y) under the field's current sample. */
    accel(x, y, out) {
      const px = this.px, py = this.py;
      let best = -1, bestScore = 1e18;
      let bdx = 0, bdy = 0, bd2 = 0;
      for (let k = 0; k < attractors.length; k++) {
        const i = attrIdx[k];
        const dx = px[i] - x, dy = py[i] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= attrSoi[k] * attrSoi[k]) {
          const sc = Math.sqrt(d2) * attrInvSoi[k];
          if (sc < bestScore) {
            bestScore = sc; best = k; bdx = dx; bdy = dy; bd2 = d2;
          }
        }
      }
      if (best >= 0) {
        const i = attrIdx[best];
        if (bd2 < 1e-12) { out.x = this.fax[i]; out.y = this.fay[i]; return out; }
        const kk = attrMu[best] / (bd2 * Math.sqrt(bd2));
        out.x = this.fax[i] + bdx * kk;
        out.y = this.fay[i] + bdy * kk;
        return out;
      }
      const r2 = x * x + y * y;
      if (r2 < 1e-12) { out.x = 0; out.y = 0; return out; }
      const kk = -this.muCentral / (r2 * Math.sqrt(r2));
      out.x = x * kk; out.y = y * kk;
      return out;
    },

    /** Index of the active attractor at (x, y), or -1 for the central frame. */
    activeIndex(x, y) {
      const px = this.px, py = this.py;
      let best = -1, bestScore = 1e18;
      for (let k = 0; k < attractors.length; k++) {
        const i = attrIdx[k];
        const dx = px[i] - x, dy = py[i] - y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= attrSoi[k] * attrSoi[k]) {
          const sc = Math.sqrt(d2) * attrInvSoi[k];
          if (sc < bestScore) { bestScore = sc; best = k; }
        }
      }
      return best >= 0 ? attrIdx[best] : -1;
    },

    /** Whether an attractor body currently contains (x, y). */
    isInsideSoi(x, y, bodyIdx) {
      for (let k = 0; k < attractors.length; k++) {
        if (attrIdx[k] === bodyIdx) {
          const dx = this.px[bodyIdx] - x, dy = this.py[bodyIdx] - y;
          return dx * dx + dy * dy <= attrSoi[k] * attrSoi[k];
        }
      }
      return false;
    },
  };

  // Also record the orbit of the first binary body (used by sample()).
  if (pair && binaryDone >= 0) {
    pairRel.orbit = pair.relOrbit;
  }
  field.pairRel = pairRel;

  // aliases exposed for stepShip and renderers
  field.attrIdx = attrIdx;
  field.solidIdx = solidIdx;
  field.solidRadius = solidRadius;
  fieldCache.set(sys, field);
  return field;
}

/** Fast relative Kepler state for the binary pair sampler: writes into a scratch object. */
const _kr = { x: 0, y: 0, vx: 0, vy: 0 };
function keplerRel(p, t) {
  const dir = p.dir || 1;
  const M = p.orbit.M0 + dir * p.orbit.n * t;
  if ((p.e || 0) === 0) {
    const cM = Math.cos(M), sM = Math.sin(M);
    const x0 = p.orbit.a * cM, y0 = p.orbit.a * sM;
    const v0x = -p.orbit.a * p.orbit.n * sM * dir;
    const v0y = p.orbit.a * p.orbit.n * cM * dir;
    _kr.x = x0 * p.cosP - y0 * p.sinP;
    _kr.y = y0 * p.cosP + x0 * p.sinP;
    _kr.vx = v0x * p.cosP - v0y * p.sinP;
    _kr.vy = v0y * p.cosP + v0x * p.sinP;
    return _kr;
  }
  const E = solveKepler(M, p.e);
  const cE = Math.cos(E), sE = Math.sin(E);
  const sqe = Math.sqrt(1 - p.e * p.e);
  const ed = p.orbit.n * dir / (1 - p.e * cE);
  const x0 = p.orbit.a * (cE - p.e), y0 = p.orbit.a * sqe * sE;
  const v0x = -p.orbit.a * sE * ed, v0y = p.orbit.a * sqe * cE * ed;
  _kr.x = x0 * p.cosP - y0 * p.sinP;
  _kr.y = y0 * p.cosP + x0 * p.sinP;
  _kr.vx = v0x * p.cosP - v0y * p.sinP;
  _kr.vy = v0y * p.cosP + v0x * p.sinP;
  return _kr;
}

// ---------------------------------------------------------------------------
// Landing / collision classification
// ---------------------------------------------------------------------------

/**
 * Classify a touchdown or collision.
 * Returns { verdict, damage, label, pct }. verdict: 'safe' | 'rough' | 'fatal'.
 * angleErr is the absolute angle between the nose and local vertical (radians).
 */
export function classifyImpact(body, speed, angleErr, stats) {
  if (body.dockable) {
    const soft = stats.dockSpeed ?? 2.0;
    const fatalV = stats.fatalSpeed * 1.15;
    if (speed <= soft) {
      return { verdict: 'safe', damage: 0, label: 'DOCKING ALIGNED', pct: 0 };
    }
    if (speed > fatalV) {
      return { verdict: 'fatal', damage: stats.hullMax + 1, label: 'FATAL IMPACT', pct: 1 };
    }
    const f = clampUnit((speed - soft) / Math.max(0.01, fatalV - soft));
    const damage = Math.max(1, Math.round(stats.hullMax * (0.08 + 0.34 * f)));
    return {
      verdict: 'rough',
      damage,
      label: 'HARD DOCKING',
      pct: damage / stats.hullMax,
      detail: 'TOO FAST',
    };
  }
  if (body.landable) {
    const safeV = stats.safeSpeed;
    const fatalV = stats.fatalSpeed;
    const safeA = stats.safeAngle;
    const fatalA = stats.fatalAngle;
    if (speed > fatalV || angleErr > fatalA) {
      return {
        verdict: 'fatal', damage: stats.hullMax + 1, label: 'FATAL IMPACT', pct: 1,
        detail: speed > fatalV ? 'TOO FAST' : 'NOT UPRIGHT',
      };
    }
    if (speed <= safeV && angleErr <= safeA) {
      return { verdict: 'safe', damage: 0, label: 'SAFE LANDING', pct: 0 };
    }
    const fSpeed = Math.max(0, (speed - safeV) / Math.max(0.01, fatalV - safeV));
    const fAngle = Math.max(0, (angleErr - safeA) / Math.max(0.01, fatalA - safeA));
    const f = clampUnit(Math.max(fSpeed, fAngle));
    const gearEase = 1 - 0.25 * (stats.landingGear || 0);
    const damage = Math.max(1, Math.round(stats.hullMax * (0.12 + 0.42 * Math.pow(f, 1.12)) * gearEase));
    return {
      verdict: 'rough',
      damage,
      label: 'ROUGH LANDING',
      pct: damage / stats.hullMax,
      detail: fSpeed >= fAngle ? 'TOO FAST' : 'NOT UPRIGHT',
    };
  }
  if (body.kind === 'asteroid') {
    const limit = stats.fatalSpeed * 0.82;
    if (speed > limit) {
      return { verdict: 'fatal', damage: stats.hullMax + 1, label: 'FATAL IMPACT', pct: 1, detail: 'DEBRIS' };
    }
    const f = clampUnit(speed / limit);
    const damage = Math.round(stats.hullMax * (0.1 + 0.4 * f));
    return { verdict: 'rough', damage, label: 'DEBRIS IMPACT', pct: damage / stats.hullMax, detail: 'DEBRIS' };
  }
  // Stars, black holes, gas giants and other lethal envelopes.
  return { verdict: 'fatal', damage: stats.hullMax + 1, label: 'FATAL IMPACT', pct: 1 };
}

function clampUnit(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Orientation under no input after dt seconds. */
export function coastOrientation(ship, dt) {
  if (ship.stabilizer) {
    const residual = Math.max(-0.12, Math.min(0.12, ship.angVel * 0.09));
    return ship.angle + residual;
  }
  return ship.angle + ship.angVel * dt;
}

// ---------------------------------------------------------------------------
// Coast prediction
// ---------------------------------------------------------------------------

/** Segment-vs-circle entering parameter in [0,1], or -1 for no hit. */
function segmentCircle(rel0x, rel0y, rel1x, rel1y, R) {
  const c = rel0x * rel0x + rel0y * rel0y - R * R;
  if (c <= 0) return 0;
  const dx = rel1x - rel0x;
  const dy = rel1y - rel0y;
  const a = dx * dx + dy * dy;
  if (a < 1e-14) return -1;
  const b = 2 * (rel0x * dx + rel0y * dy);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  let s = (-b - sq) / (2 * a);
  if (s < 0 || s > 1) {
    s = (-b + sq) / (2 * a);
    if (s < 0 || s > 1) return -1;
  }
  return s;
}

const ZERO_STATE = { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 } };

/**
 * Integrate the path the ship takes if the player lets go of everything.
 * Stops at the first solid impact. Also finds closest approach to the target
 * and records time marks.
 *
 * opts: { now, horizon, step, stats, shipRadius, targetBody, markTimes,
 *         ignoreBodyId, solids, field }
 * ship needs: x, y, vx, vy, angle, angVel, stabilizer, landed, docked.
 */
export function predictCoast(sys, ship, opts = {}) {
  const horizon = opts.horizon ?? 120;
  const h = opts.step ?? 0.05;
  const now = opts.now ?? 0;
  const stats = opts.stats;
  const shipR = opts.shipRadius ?? 0.85;
  const target = opts.targetBody || null;
  const markTimes = opts.markTimes || [10, 20, 40, 60, 90, 120];
  const points = [];
  const marks = [];
  const markSet = new Float64Array(markTimes.length);
  for (let i = 0; i < markTimes.length; i++) markSet[i] = markTimes[i];
  let ca = null;
  let impact = null;

  if (ship.landed || ship.docked) {
    return {
      points: [], marks: [], impact: null, ca: null, horizon, totalT: 0,
      landed: true, startRefId: null, landedOn: ship.landedOn || null,
    };
  }

  const field = opts.field || makeField(sys);
  field.sample(now);
  const { px, py, pvx, pvy } = field;

  let x = ship.x;
  let y = ship.y;
  let vx = ship.vx;
  let vy = ship.vy;
  let t = 0;
  const startRefIdx = field.activeIndex(x, y);
  const startRefId = startRefIdx >= 0 ? field.bodies[startRefIdx].id : null;
  points.push({ t: 0, x, y, vx, vy, refIdx: startRefIdx, refId: startRefId });

  const targetIdx = target ? field.indexOf.get(target.id) : -1;
  if (target && targetIdx >= 0) {
    const dist0 = Math.hypot(x - px[targetIdx], y - py[targetIdx]);
    ca = {
      t: 0, dist: dist0, shipX: x, shipY: y,
      tx: px[targetIdx], ty: py[targetIdx], idx: 0,
    };
  }

  const ignoreId = opts.ignoreBodyId ?? null;
  const solids = opts.solids || sys.solidBodies;
  const solidFieldIdx = new Int32Array(solids.length);
  const solidRad = new Float64Array(solids.length);
  for (let i = 0; i < solids.length; i++) {
    solidFieldIdx[i] = field.indexOf.get(solids[i].id);
    solidRad[i] = solids[i].radius;
  }
  const nSol = solids.length;
  const prevX = new Float64Array(nSol), prevY = new Float64Array(nSol);
  const prevVx = new Float64Array(nSol), prevVy = new Float64Array(nSol);
  const curX = new Float64Array(nSol), curY = new Float64Array(nSol);
  const curVx = new Float64Array(nSol), curVy = new Float64Array(nSol);
  for (let i = 0; i < nSol; i++) {
    const si = solidFieldIdx[i];
    prevX[i] = px[si]; prevY[i] = py[si]; prevVx[i] = pvx[si]; prevVy[i] = pvy[si];
  }
  let ignoreMask = null;
  if (ignoreId) {
    ignoreMask = new Uint8Array(nSol);
    for (let i = 0; i < nSol; i++) if (solids[i].id === ignoreId) ignoreMask[i] = 1;
  }

  let nextMark = 0;
  let totalT = 0;
  const a1 = { x: 0, y: 0 }, a2 = { x: 0, y: 0 }, a3 = { x: 0, y: 0 }, a4 = { x: 0, y: 0 };
  const steps = Math.ceil(horizon / h);

  for (let step = 0; step < steps; step++) {
    const t0 = now + t;
    field.sample(t0);
    field.accel(x, y, a1);

    const x2 = x + vx * h * 0.5;
    const y2 = y + vy * h * 0.5;
    const vx2 = vx + a1.x * h * 0.5;
    const vy2 = vy + a1.y * h * 0.5;
    field.sample(t0 + h * 0.5);
    field.accel(x2, y2, a2);

    const x3 = x + vx2 * h * 0.5;
    const y3 = y + vy2 * h * 0.5;
    const vx3 = vx + a2.x * h * 0.5;
    const vy3 = vy + a2.y * h * 0.5;
    field.accel(x3, y3, a3);

    const x4 = x + vx3 * h;
    const y4 = y + vy3 * h;
    const vx4 = vx + a3.x * h;
    const vy4 = vy + a3.y * h;
    const tn = t0 + h;
    field.sample(tn);
    field.accel(x4, y4, a4);

    const h6 = h / 6;
    const nx = x + h6 * (vx + 2 * vx2 + 2 * vx3 + vx4);
    const ny = y + h6 * (vy + 2 * vy2 + 2 * vy3 + vy4);
    const nvx = vx + h6 * (a1.x + 2 * a2.x + 2 * a3.x + a4.x);
    const nvy = vy + h6 * (a1.y + 2 * a2.y + 2 * a3.y + a4.y);

    // Body states at the end of this step are in the field right now.
    for (let i = 0; i < nSol; i++) {
      const si = solidFieldIdx[i];
      curX[i] = px[si]; curY[i] = py[si]; curVx[i] = pvx[si]; curVy[i] = pvy[si];
    }

    let hitBody = -1;
    let hitS = 2;
    // Broad phase: if the midpoint of the relative segment is farther than the
    // contact radius plus the half-step travel, there is no hit this step.
    const midX = (x + nx) * 0.5;
    const midY = (y + ny) * 0.5;
    const stepPad = Math.hypot(nx - x, ny - y) * 0.5 + 0.9; // +0.9 covers body motion
    for (let i = 0; i < nSol; i++) {
      if (ignoreMask && ignoreMask[i]) continue;
      const reach = solidRad[i] + stepPad;
      const rxm = midX - (prevX[i] + curX[i]) * 0.5;
      const rym = midY - (prevY[i] + curY[i]) * 0.5;
      if (rxm * rxm + rym * rym > reach * reach) continue;
      const R = solidRad[i] + shipR;
      const s = segmentCircle(x - prevX[i], y - prevY[i], nx - curX[i], ny - curY[i], R);
      if (s >= 0 && s <= 1 && s < hitS) {
        hitS = s;
        hitBody = i;
      }
    }

    if (hitBody >= 0) {
      const b = solids[hitBody];
      const s = hitS;
      const bx = prevX[hitBody] + (curX[hitBody] - prevX[hitBody]) * s;
      const by = prevY[hitBody] + (curY[hitBody] - prevY[hitBody]) * s;
      const bvx = prevVx[hitBody] + (curVx[hitBody] - prevVx[hitBody]) * s;
      const bvy = prevVy[hitBody] + (curVy[hitBody] - prevVy[hitBody]) * s;
      const sxL = x + (nx - x) * s;
      const syL = y + (ny - y) * s;
      let rx = sxL - bx;
      let ry = syL - by;
      let rl = Math.hypot(rx, ry);
      if (rl < 1e-6) {
        rx = x - prevX[hitBody];
        ry = y - prevY[hitBody];
        rl = Math.hypot(rx, ry) || 1;
      }
      const nxn = rx / rl;
      const nyn = ry / rl;
      const stopX = bx + nxn * (b.radius + shipR);
      const stopY = by + nyn * (b.radius + shipR);
      const cvx = vx + (nvx - vx) * s;
      const cvy = vy + (nvy - vy) * s;
      const relVx = cvx - bvx;
      const relVy = cvy - bvy;
      const speed = Math.hypot(relVx, relVy);
      const tHit = t + h * s;
      const ang = coastOrientation(ship, tHit);
      const angErr = Math.abs(wrapAngle(ang - Math.atan2(nyn, nxn)));
      const cls = classifyImpact(b, speed, angErr, stats);
      impact = {
        bodyId: b.id,
        body: b,
        t: tHit,
        absT: now + tHit,
        nx: nxn,
        ny: nyn,
        x: bx + nxn * b.radius,
        y: by + nyn * b.radius,
        shipX: stopX,
        shipY: stopY,
        speed,
        angErr,
        verdict: cls.verdict,
        damage: cls.damage,
        label: cls.label,
        detail: cls.detail,
        pct: cls.pct,
      };
      // Reference at the impact point.
      const refIdx = field.activeIndex(stopX, stopY);
      points.push({
        t: tHit, x: stopX, y: stopY, vx: cvx, vy: cvy,
        refIdx, refId: refIdx >= 0 ? field.bodies[refIdx].id : null, impact: true,
      });
      totalT = tHit;
      break;
    }

    const simT = t + h;
    const refIdx = field.activeIndex(nx, ny);
    points.push({
      t: simT, x: nx, y: ny, vx: nvx, vy: nvy,
      refIdx, refId: refIdx >= 0 ? field.bodies[refIdx].id : null,
    });

    if (target && targetIdx >= 0) {
      const d = Math.hypot(nx - px[targetIdx], ny - py[targetIdx]);
      if (d < ca.dist) {
        ca = {
          t: simT, dist: d, shipX: nx, shipY: ny,
          tx: px[targetIdx], ty: py[targetIdx], idx: points.length - 1,
        };
      }
    }
    while (nextMark < markSet.length && markSet[nextMark] <= simT + 1e-9) {
      marks.push({ t: markSet[nextMark], x: nx, y: ny, idx: points.length - 1 });
      nextMark++;
    }

    x = nx; y = ny; vx = nvx; vy = nvy;
    t = simT;
    totalT = t;
    prevX.set(curX); prevY.set(curY); prevVx.set(curVx); prevVy.set(curVy);
  }

  return {
    points, marks, impact, ca, horizon, totalT, landed: false,
    startRefId, startRefIdx,
  };
}

// ---------------------------------------------------------------------------
// Orbital elements from a relative state
// ---------------------------------------------------------------------------

/** Osculating two-body elements from r=(rx,ry), v=(vx,vy) around parameter mu. */
export function orbitElements(rx, ry, vx, vy, mu) {
  const r = Math.hypot(rx, ry);
  if (r < 1e-9) return { bound: false, e: 1, r: 0, pe: 0 };
  const v2 = vx * vx + vy * vy;
  const energy = v2 * 0.5 - mu / r;
  const h = rx * vy - ry * vx;
  const ex = (vy * h) / mu - rx / r;
  const ey = (-vx * h) / mu - ry / r;
  const e = Math.hypot(ex, ey);
  const p = (h * h) / mu;
  if (energy >= -1e-9) {
    return { bound: false, e, energy, pe: p / (1 + e), r, direction: h >= 0 ? 1 : -1 };
  }
  const a = -mu / (2 * energy);
  const period = TAU * Math.sqrt((a * a * a) / mu);
  return {
    bound: true, e, a, period, pe: a * (1 - e), ap: a * (1 + e), energy, r,
    direction: h >= 0 ? 1 : -1,
  };
}

export { ZERO_STATE };
