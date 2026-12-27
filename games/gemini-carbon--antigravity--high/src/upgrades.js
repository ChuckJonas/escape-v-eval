/**
 * Escape-V — Ship Stats Derivation, Upgrade Management & Physics-Driven Flight Aids
 *
 * Every flight aid purchased here acts strictly through physical controls:
 * it outputs only RCS angular command [-1..+1] and main engine throttle request [0..1],
 * firing real visible thrusters and burning real fuel. Nothing teleports or edits velocity.
 */

import { SHIP_BASE, UPGRADES, SELL_REFUND_RATIO } from './config.js';
import { clamp, wrapAngle, hypot2 } from './math.js';

export function getUpgradeById(id) {
  return UPGRADES.find((u) => u.id === id) || null;
}

export function computeShipStats(ownedUpgradeIds) {
  const stats = {
    maxThrust: SHIP_BASE.maxThrust,
    throttleSpoolRate: SHIP_BASE.throttleSpoolRate,
    rcsAccel: SHIP_BASE.rcsAccel,
    maxAngVel: SHIP_BASE.maxAngVel,
    maxFuel: SHIP_BASE.maxFuel,
    fuelBurnPerAccel: SHIP_BASE.fuelBurnPerAccel,
    maxHull: SHIP_BASE.maxHull,
    safeLandingSpeed: SHIP_BASE.safeLandingSpeed,
    fatalLandingSpeed: SHIP_BASE.fatalLandingSpeed,
    safeLandingAngleDeg: SHIP_BASE.safeLandingAngleDeg,
    maxAuxSlots: SHIP_BASE.maxAuxSlots,
    usedAuxSlots: 0,
    plumeStyle: 'standard',
    ramScoop: false,
    hazardMitigation: 0,
    debrisShieldSpeed: 0,
    extendedPrediction: false,
    revealSalvage: false,
    hasLandingAid: false,
    hasOrbitAid: false,
  };

  for (const id of ownedUpgradeIds) {
    const up = getUpgradeById(id);
    if (!up) continue;
    if (up.slotType === 'aux') stats.usedAuxSlots += 1;
    const ef = up.effects;
    if (ef.thrustMult) stats.maxThrust *= ef.thrustMult;
    if (ef.spoolMult) stats.throttleSpoolRate *= ef.spoolMult;
    if (ef.burnMult) stats.fuelBurnPerAccel *= ef.burnMult;
    if (ef.fuelAdd) stats.maxFuel += ef.fuelAdd;
    if (ef.hullAdd) stats.maxHull += ef.hullAdd;
    if (ef.safeSpeedAdd) stats.safeLandingSpeed += ef.safeSpeedAdd;
    if (ef.fatalSpeedAdd) stats.fatalLandingSpeed += ef.fatalSpeedAdd;
    if (ef.safeAngleAdd) stats.safeLandingAngleDeg += ef.safeAngleAdd;
    if (ef.rcsMult) stats.rcsAccel *= ef.rcsMult;
    if (ef.auxSlotAdd) stats.maxAuxSlots += ef.auxSlotAdd;
    if (ef.plumeStyle) stats.plumeStyle = ef.plumeStyle;
    if (ef.ramScoop) stats.ramScoop = true;
    if (ef.hazardMitigation) {
      stats.hazardMitigation = Math.max(stats.hazardMitigation, ef.hazardMitigation);
    }
    if (ef.debrisShieldSpeed) {
      stats.debrisShieldSpeed = Math.max(stats.debrisShieldSpeed, ef.debrisShieldSpeed);
    }
    if (ef.extendedPrediction) stats.extendedPrediction = true;
    if (ef.revealSalvage) stats.revealSalvage = true;
    if (ef.landingAid) stats.hasLandingAid = true;
    if (ef.orbitAid) stats.hasOrbitAid = true;
  }

  return stats;
}

export function canBuyUpgrade(ship, upgradeId) {
  const up = getUpgradeById(upgradeId);
  if (!up) return { ok: false, reason: 'Unknown module' };
  if (ship.upgrades.includes(upgradeId)) return { ok: false, reason: 'Installed' };
  if (ship.money < up.cost) return { ok: false, reason: 'LOW CR' };
  const stats = computeShipStats(ship.upgrades);
  if (up.slotType === 'aux' && stats.usedAuxSlots >= stats.maxAuxSlots) {
    return { ok: false, reason: `AUX ${stats.usedAuxSlots}/${stats.maxAuxSlots}` };
  }
  return { ok: true, reason: '' };
}

export function getSellPrice(upgradeId) {
  const up = getUpgradeById(upgradeId);
  if (!up) return 0;
  return Math.round(up.cost * SELL_REFUND_RATIO);
}

/**
 * Smooth optimal stopping attitude controller using only physical RCS torque [-1..+1].
 * Tracks targetAngle (and optional targetAngRate) without overshoot or chatter.
 */
export function computeRcsSteerToAngle(currentAngle, currentAngVel, targetAngle, rcsAccel) {
  const err = wrapAngle(targetAngle - currentAngle);
  // Stopping velocity profile: v_desired = sign(err) * sqrt(2 * 0.72 * alpha * |err|)
  const absErr = Math.abs(err);
  let desiredVel;
  if (absErr < 0.08) {
    // Linear proportional damping region near lock
    desiredVel = (err / 0.08) * Math.sqrt(2 * 0.72 * rcsAccel * 0.08);
  } else {
    desiredVel = Math.sign(err) * Math.sqrt(2 * 0.72 * rcsAccel * absErr);
  }
  const velErr = desiredVel - currentAngVel;
  const cmd = clamp(velErr / (rcsAccel * 0.06), -1, 1);
  return Math.abs(cmd) < 0.015 && absErr < 0.008 ? 0 : cmd;
}

/**
 * Optional purchased flight aids (OFF until purchased AND explicitly toggled on by player).
 * Returns { active: boolean, label: string, targetAngle: number|null, throttleCmd: boolean }
 */
export function evaluateFlightAids(ship, stats, refBody, refState, localGravityMag) {
  // 1. Soft-Touch Landing Aid: engages when toggled on, airborne within 420 m of a landable body,
  //    and moving slower than 105 m/s relative to it.
  if (
    stats.hasLandingAid &&
    ship.aidLandingOn &&
    !ship.landed &&
    refBody &&
    refBody.landable
  ) {
    const dx = ship.x - refState.x;
    const dy = ship.y - refState.y;
    const dist = hypot2(dx, dy);
    const alt = dist - refBody.radius - 8.5;
    const rvx = ship.vx - refState.vx;
    const rvy = ship.vy - refState.vy;
    const relSpeed = hypot2(rvx, rvy);

    if (alt < 420 && relSpeed < 110 && dist > 1) {
      const nx = dx / dist;
      const ny = dy / dist;
      // Radial speed (negative = descending) & tangential speed
      const vRad = rvx * nx + rvy * ny;
      const vTanX = rvx - vRad * nx;
      const vTanY = rvy - vRad * ny;
      const vTan = hypot2(vTanX, vTanY);

      // Desired descent profile: gently approach -4 m/s near ground, scaling with sqrt(alt)
      const safeCap = Math.min(stats.safeLandingSpeed * 0.58, Math.max(3.2, Math.sqrt(Math.max(0, alt) * 18)));
      const targetVRad = -safeCap;

      // Desired acceleration vector to kill horizontal drift and match targetVRad
      const desiredAx = -vTanX * 1.9 + nx * ((targetVRad - vRad) * 2.4 + localGravityMag * 0.96);
      const desiredAy = -vTanY * 1.9 + ny * ((targetVRad - vRad) * 2.4 + localGravityMag * 0.96);

      // Below 28 m with low drift, lock strictly upright along surface normal
      let aimAngle;
      if (alt < 28 && vTan < 4.5) {
        aimAngle = Math.atan2(ny, nx);
      } else {
        // Clamp tilt to max 42 deg from vertical so ship doesn't nose-dive into terrain
        const rawAngle = Math.atan2(desiredAy, desiredAx);
        const normalAngle = Math.atan2(ny, nx);
        const clampedOffset = clamp(wrapAngle(rawAngle - normalAngle), -0.73, 0.73);
        aimAngle = normalAngle + clampedOffset;
      }

      const alignCos = Math.cos(wrapAngle(ship.angle - aimAngle));
      const needBurn =
        (vRad < targetVRad - 1.2 || (vTan > 3.5 && alt > 18)) && alignCos > 0.78;

      return {
        active: true,
        label: 'AUTO-LAND',
        targetAngle: aimAngle,
        throttleCmd: needBurn,
      };
    }
  }

  // 2. Periapsis Orbit Computer: circularizes around local planet/moon when inside SOI
  if (
    stats.hasOrbitAid &&
    ship.aidOrbitOn &&
    !ship.landed &&
    refBody &&
    refBody.kind !== 'star' &&
    refBody.mu > 0
  ) {
    const dx = ship.x - refState.x;
    const dy = ship.y - refState.y;
    const r = hypot2(dx, dy);
    const alt = r - refBody.radius;
    if (alt > 45 && r > 1) {
      const nx = dx / r;
      const ny = dy / r;
      const rvx = ship.vx - refState.vx;
      const rvy = ship.vy - refState.vy;
      const vCirc = Math.sqrt(refBody.mu / r);
      // Determine prograde orbital tangent direction (+CCW or -CW matching current angular momentum)
      const angMom = dx * rvy - dy * rvx;
      const sign = angMom >= 0 ? 1 : -1;
      const tx = -ny * sign;
      const ty = nx * sign;

      const targetVx = tx * vCirc;
      const targetVy = ty * vCirc;
      const dvx = targetVx - rvx;
      const dvy = targetVy - rvy;
      const dvMag = hypot2(dvx, dvy);

      if (dvMag > 2.2) {
        const aimAngle = Math.atan2(dvy, dvx);
        const alignCos = Math.cos(wrapAngle(ship.angle - aimAngle));
        return {
          active: true,
          label: 'AUTO-ORBIT',
          targetAngle: aimAngle,
          throttleCmd: alignCos > 0.92 && dvMag > 2.8,
        };
      }
    }
  }

  return { active: false, label: '', targetAngle: null, throttleCmd: false };
}
