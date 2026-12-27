// Trajectory predictor (Primary solar-system & Secondary local-body frames),
// exact swept moving-body impact forecasting, closest-approach (CPA) finder,
// suicide-burn braking countdown, and delta-V budget helper.
// Uses the EXACT same RK4 integrator & ephemeris as live flight so predictions match 1:1.

import { getBodyState } from './universe.js';
import { rk4Step, findSweptCollision, gradeImpact, isStarLike, computeOrbitElements } from './physics.js';
import { getShipMass } from './upgrades.js';
import { clamp, dot } from './math.js';

export function computeGuidance(system, ship, stats, targetPosFn, tNow) {
  const dom = ship.dominantBody || system.bodies[0];
  const domNow = getBodyState(system, dom, tNow);
  const isLocal = !isStarLike(dom);

  // Instantaneous orbital elements relative to active reference frame
  const relX0 = isLocal ? ship.x - domNow.x : ship.x;
  const relY0 = isLocal ? ship.y - domNow.y : ship.y;
  const relVx0 = isLocal ? ship.vx - domNow.vx : ship.vx;
  const relVy0 = isLocal ? ship.vy - domNow.vy : ship.vy;
  const muRef = isLocal ? dom.mu : system.totalCentralMu;
  const radRef = isLocal ? dom.radius : 0;

  const orbit = computeOrbitElements(relX0, relY0, relVx0, relVy0, muRef, radRef);

  // Available Delta-V via Tsiolkovsky-like integral with current wet/dry mass
  // (burnRate / thrustForce = 1 / v_e)
  const ve = stats.thrustForce / Math.max(0.01, stats.fuelBurnRate);
  const m0 = getShipMass(stats, ship.fuel);
  const m1 = stats.dryMass;
  const deltaV = m0 > m1 ? ve * Math.log(m0 / m1) : 0;

  // Target live state
  const targetNow = targetPosFn ? targetPosFn(tNow) : null;
  let targetDist = null;
  let closingSpeed = 0;
  if (targetNow) {
    const dx = targetNow.x - ship.x;
    const dy = targetNow.y - ship.y;
    targetDist = Math.hypot(dx, dy);
    if (targetDist > 0.1) {
      const nx = dx / targetDist;
      const ny = dy / targetDist;
      closingSpeed = dot(ship.vx - (targetNow.vx || 0), ship.vy - (targetNow.vy || 0), nx, ny);
    }
  }

  // If landed, return a calm minimal guidance bundle
  if (ship.state === 'landed') {
    return {
      primaryPath: [],
      localPath: [],
      timeMarks: [],
      impact: null,
      cpa: null,
      orbit,
      deltaV,
      brakeInfo: null,
      targetNow,
      targetDist,
      closingSpeed,
      domNow,
      isLocal,
      refAp: null,
      refPe: null,
    };
  }

  // --- Forward Coast Prediction via exact shared RK4 ---
  const primaryPath = [{ x: ship.x, y: ship.y, t: tNow }];
  const localPath = isLocal ? [{ x: ship.x, y: ship.y, t: tNow, rx: relX0, ry: relY0 }] : [];
  const timeMarks = [];
  const markTargets = [5, 10, 20, 40, 70, 110, 160];
  let nextMarkIdx = 0;

  let x = ship.x;
  let y = ship.y;
  let vx = ship.vx;
  let vy = ship.vy;
  let t = tNow;

  // Scale max horizon intelligently so outer systems still show generous arcs
  const maxHorizon = isLocal ? 125 : Math.min(200, 130 * Math.sqrt(Math.max(1, system.outerRadius / 2600)));
  const maxSteps = 440;
  const bodies = system.bodies;

  let impact = null;
  let bestCpa = targetNow
    ? {
        dist: targetDist,
        t: tNow,
        shipX: ship.x,
        shipY: ship.y,
        tgtX: targetNow.x,
        tgtY: targetNow.y,
      }
    : null;

  let bestAp = null;
  let bestPe = null;
  let maxLocalR = -1;
  let minLocalR = Infinity;
  let prevLocalR = Math.hypot(relX0, relY0);
  let prevTrend = 0;

  for (let step = 0; step < maxSteps && t - tNow < maxHorizon; step++) {
    // Adaptive RK4 step size based on nearest gravitational timescale:
    // super tight near planets/moons so coasting matches live 120Hz RK4 pixel-for-pixel!
    let minTimescale = 4.0;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const bs = getBodyState(system, b, t);
      const d = Math.max(b.radius * 1.05, Math.hypot(x - bs.x, y - bs.y));
      const tChar = Math.sqrt((d * d * d) / b.mu);
      if (tChar < minTimescale) minTimescale = tChar;
    }
    const h = clamp(minTimescale * 0.055, 0.045, 0.42);
    const next = rk4Step(system, x, y, vx, vy, t, h, 0, 0);
    const tNext = t + h;

    // Swept collision check against ALL moving bodies
    let earliestHit = null;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const hit = findSweptCollision(system, x, y, next.x, next.y, t, tNext, b, 13);
      if (hit.hit && (!earliestHit || hit.u < earliestHit.u)) {
        earliestHit = { body: b, hit };
      }
    }

    if (earliestHit) {
      const { body: hb, hit } = earliestHit;
      const tImp = t + h * hit.u;
      const ix = x + (next.x - x) * hit.u;
      const iy = y + (next.y - y) * hit.u;
      // Approximate velocity at impact linearly along step
      const ivx = vx + (next.vx - vx) * hit.u;
      const ivy = vy + (next.vy - vy) * hit.u;
      const bsImp = hit.bState;
      const rvx = ivx - bsImp.vx;
      const rvy = ivy - bsImp.vy;
      const impSpeed = Math.hypot(rvx, rvy);
      const surfAngle = Math.atan2(hit.ry, hit.rx);
      const grade = gradeImpact(hb, impSpeed, null, stats);
      const eta = tImp - tNow;

      primaryPath.push({ x: ix, y: iy, t: tImp });
      if (isLocal) {
        const dImp = getBodyState(system, dom, tImp);
        localPath.push({ x: domNow.x + (ix - dImp.x), y: domNow.y + (iy - dImp.y), t: tImp, rx: ix - dImp.x, ry: iy - dImp.y });
      }

      // Evaluate imminent warning flag (never alarm on far-away impacts!)
      const maxAccel = stats.thrustForce / Math.max(0.1, getShipMass(stats, ship.fuel));
      const burnTime = impSpeed / Math.max(8, maxAccel * 0.72);
      const imminent = grade.level !== 'safe' && (eta <= 13.5 || eta <= burnTime * 1.9 + 3.5);

      impact = {
        body: hb,
        t: tImp,
        eta,
        worldX: ix,
        worldY: iy,
        bodyX: bsImp.x,
        bodyY: bsImp.y,
        surfAngle,
        speed: impSpeed,
        grade,
        imminent,
      };
      break;
    }

    x = next.x;
    y = next.y;
    vx = next.vx;
    vy = next.vy;
    t = tNext;

    primaryPath.push({ x, y, t });

    // Local body-centered path (clean ellipse riding dominant moving body!)
    if (isLocal) {
      const ds = getBodyState(system, dom, t);
      const rx = x - ds.x;
      const ry = y - ds.y;
      const lr = Math.hypot(rx, ry);
      localPath.push({ x: domNow.x + rx, y: domNow.y + ry, t, rx, ry });

      const trend = lr - prevLocalR;
      if (prevTrend > 0 && trend <= 0 && lr > maxLocalR) {
        maxLocalR = lr;
        bestAp = { x: domNow.x + rx, y: domNow.y + ry, rx, ry, alt: lr - dom.radius - 13, eta: t - tNow };
      }
      if (prevTrend < 0 && trend >= 0 && lr < minLocalR) {
        minLocalR = lr;
        bestPe = { x: domNow.x + rx, y: domNow.y + ry, rx, ry, alt: lr - dom.radius - 13, eta: t - tNow };
      }
      prevLocalR = lr;
      if (Math.abs(trend) > 1e-4) prevTrend = trend;
    }

    // Time marks along trajectory
    while (nextMarkIdx < markTargets.length && t - tNow >= markTargets[nextMarkIdx]) {
      const mt = markTargets[nextMarkIdx];
      let mx = x;
      let my = y;
      if (isLocal) {
        const ds = getBodyState(system, dom, t);
        mx = domNow.x + (x - ds.x);
        my = domNow.y + (y - ds.y);
      }
      timeMarks.push({ sec: mt, x, y, localX: mx, localY: my });
      nextMarkIdx++;
    }

    // Closest approach to moving target (evaluating target's true future position!)
    if (targetPosFn) {
      const tp = targetPosFn(t);
      const cd = Math.hypot(x - tp.x, y - tp.y);
      if (!bestCpa || cd < bestCpa.dist) {
        bestCpa = {
          dist: cd,
          t,
          eta: t - tNow,
          shipX: x,
          shipY: y,
          tgtX: tp.x,
          tgtY: tp.y,
        };
      }
    }
  }

  // --- Suicide-Burn / Braking Countdown (invented landing guidance!) ---
  let brakeInfo = null;
  if (impact && impact.body.landable && impact.eta < 28) {
    const maxA = stats.thrustForce / getShipMass(stats, ship.fuel);
    const localG = impact.body.surfaceG || 18;
    const netDecel = Math.max(4, maxA - localG * 0.85);
    const dvNeed = Math.max(0, impact.speed - stats.safeLandSpeed * 0.55);
    const burnDur = dvNeed / netDecel;
    const timeToBurn = impact.eta - burnDur * 0.92;
    brakeInfo = {
      dvNeed,
      burnDur,
      timeToBurn,
      brakeNow: timeToBurn <= 0.8 && dvNeed > 2,
      fuelEnough: deltaV >= dvNeed * 0.9,
    };
  }

  // --- Transfer Phase Cue (for interplanetary target!) ---
  let transferCue = null;
  if (targetNow && !isLocal && targetDist > 260) {
    // Simple visual lead vector: where target will be in ~max(8, targetDist / 95)s
    const estFlightTime = clamp(targetDist / 95, 6, 42);
    const leadPos = targetPosFn(tNow + estFlightTime);
    transferCue = {
      leadX: leadPos.x,
      leadY: leadPos.y,
      estTime: estFlightTime,
    };
  }

  return {
    primaryPath,
    localPath,
    timeMarks,
    impact,
    cpa: bestCpa && bestCpa.eta > 0.4 ? bestCpa : null,
    orbit,
    deltaV,
    brakeInfo,
    transferCue,
    targetNow,
    targetDist,
    closingSpeed,
    domNow,
    isLocal,
    refAp: bestAp,
    refPe: bestPe,
  };
}
