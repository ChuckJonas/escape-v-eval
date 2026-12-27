// How a touchdown is judged. Used both for the real landing and for the
// verdict shown before it, so the two can never disagree.

import { DEG } from '../core/math.js';

/** How bad a slow fall onto the side can be, on the scale where 1 is fatal. */
const WORST_TOPPLE = 0.75;

/** Limits improve with the landing strut upgrade (level 0..2). */
export function landingLimits(level = 0) {
  const safeVn = [16, 22, 29][level];
  const safeVt = [11, 15, 19][level];
  const safeTilt = [22, 28, 34][level] * DEG;
  return {
    safeVn,
    safeVt,
    safeTilt,
    maxVn: safeVn + 24,
    maxVt: safeVt + 20,
    maxTilt: 65 * DEG,
  };
}

/** Docking at an orbital station only cares about the closing speed. */
export function dockingLimits(level = 0) {
  const safe = [12, 16, 20][level];
  return { safeVn: safe, safeVt: safe, safeTilt: Math.PI, maxVn: safe + 28, maxVt: safe + 28, maxTilt: Math.PI * 2, docking: true };
}

/**
 * vn: speed into the surface, vt: speed along it, tilt: angle from upright.
 * Returns { grade: 'safe' | 'rough' | 'fatal', damage, cause }.
 */
export function gradeTouchdown(vn, vt, tilt, lim) {
  if (lim.docking) {
    vn = Math.hypot(vn, vt);
    vt = 0;
    tilt = 0;
  }
  const over = (v, safe, max) => (v - safe) / (max - safe);
  const sn = over(vn, lim.safeVn, lim.maxVn);
  const st = over(vt, lim.safeVt, lim.maxVt);
  // Toppling at a crawl dents the ship; it takes some speed to break it.
  const crawling = Math.hypot(vn, vt) < lim.safeVn / 2;
  const sa = Math.min(over(Math.abs(tilt), lim.safeTilt, lim.maxTilt), crawling ? WORST_TOPPLE : Infinity);
  const worst = Math.max(sn, st, sa);
  const cause = worst === sn ? 'speed' : worst === st ? 'slide' : 'tilt';
  if (worst <= 0) return { grade: 'safe', damage: 0, cause: null };
  if (worst >= 1) return { grade: 'fatal', damage: Infinity, cause };
  return { grade: 'rough', damage: Math.round(8 + 62 * worst), cause };
}

/** Grade for flying into something that cannot be landed on. */
export function fatalContact() {
  return { grade: 'fatal', damage: Infinity, cause: 'crash' };
}
