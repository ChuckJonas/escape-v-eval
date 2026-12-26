/**
 * Ship upgrades. Each family has levels; level 0 is the base ship. A level sets absolute
 * stats and adds mass. Shipyards sell the next level of a few families, chosen from the
 * run seed, so the same yard always offers the same choices.
 *
 * Upgrades only ever improve the ship. Difficulty comes from where the player goes.
 */

import { SHIP, SIM, HAZARD, ECONOMY } from '../core/config.js';
import { RNG, hashSeed } from '../core/rng.js';

/** Each level lists the stats it sets, the mass it adds, and the price to reach it. */
export const FAMILIES = {
  engine: {
    name: 'Main engine',
    minSector: 0,
    levels: [
      { label: 'Mk I', thrust: SHIP.BASE.thrust, mass: 0, price: 0, blurb: 'Base engine.' },
      { label: 'Mk II', thrust: 21, mass: 0.03, price: 900, blurb: '+24% thrust. Heavier.' },
      { label: 'Mk III', thrust: 26, mass: 0.08, price: 2400, blurb: '+53% thrust. Much heavier.' },
    ],
  },
  tank: {
    name: 'Propellant tank',
    minSector: 0,
    levels: [
      { label: '60 u', tank: SHIP.BASE.tank, mass: 0, price: 0, blurb: 'Base tank.' },
      { label: '90 u', tank: 90, mass: 0.03, price: 600, blurb: '+50% propellant.' },
      { label: '130 u', tank: 130, mass: 0.06, price: 1500, blurb: 'More than double the base propellant.' },
    ],
  },
  hull: {
    name: 'Hull plating',
    minSector: 0,
    levels: [
      { label: '100 HP', hullMax: SHIP.BASE.hull, mass: 0, price: 0, blurb: 'Base hull.' },
      { label: '150 HP', hullMax: 150, mass: 0.02, price: 700, blurb: '+50% hull.' },
      { label: '220 HP', hullMax: 220, mass: 0.05, price: 1900, blurb: '+120% hull.' },
    ],
  },
  gyro: {
    name: 'Gyro RCS',
    minSector: 0,
    levels: [
      { label: 'Mk I', rcsAlpha: SHIP.BASE.rcsAlpha, rcsRate: SHIP.BASE.rcsRate, mass: 0, price: 0, blurb: 'Base attitude thrusters.' },
      { label: 'Mk II', rcsAlpha: 4, rcsRate: 3.4, mass: 0.01, price: 500, blurb: 'Faster turns and tracking.' },
      { label: 'Mk III', rcsAlpha: 6, rcsRate: 4.6, mass: 0.02, price: 1400, blurb: 'Snap turns.' },
    ],
  },
  sensors: {
    name: 'Long-range sensors',
    minSector: 0,
    levels: [
      { label: 'Standard', horizon: SIM.HORIZON, mass: 0, price: 0, blurb: `Predicts ${SIM.HORIZON} s ahead.` },
      { label: 'Deep', horizon: SIM.HORIZON_SENSORS, mass: 0.01, price: 800, blurb: `Predicts ${SIM.HORIZON_SENSORS} s ahead.` },
    ],
  },
  legs: {
    name: 'Landing legs',
    minSector: 0,
    levels: [
      { label: 'None', legs: false, mass: 0, price: 0, blurb: 'Standard touchdown.' },
      { label: 'Fitted', legs: true, mass: 0.01, price: 700, blurb: 'Wider safe touchdown margin.' },
    ],
  },
  grapple: {
    name: 'Grapple arm',
    minSector: 0,
    levels: [
      { label: 'None', grapple: false, mass: 0, price: 0, blurb: 'No cargo handling.' },
      { label: 'Fitted', grapple: true, mass: 0.02, price: 900, blurb: 'Unlocks retrieval missions.' },
    ],
  },
  heat: {
    name: 'Heat shield',
    minSector: 1,
    levels: [
      { label: 'None', heatMult: 1, mass: 0, price: 0, blurb: 'Stars burn you in their corona.' },
      { label: 'Fitted', heatMult: 0.35, mass: 0.04, price: 1100, blurb: 'Corona damage cut to 35%.' },
    ],
  },
  rad: {
    name: 'Radiation shield',
    minSector: 2,
    levels: [
      { label: 'None', radMult: 1, mass: 0, price: 0, blurb: 'Gas giant belts hurt.' },
      { label: 'Fitted', radMult: 0.35, mass: 0.04, price: 1100, blurb: 'Belt damage cut to 35%.' },
    ],
  },
  scoop: {
    name: 'Fuel scoop',
    minSector: 2,
    levels: [
      { label: 'None', scoop: false, mass: 0, price: 0, blurb: 'No refuelling in flight.' },
      { label: 'Fitted', scoop: true, mass: 0.03, price: 1500, blurb: 'Skim gas giant air to refuel.' },
    ],
  },
  shield: {
    name: 'Shield generator',
    minSector: 2,
    levels: [
      { label: 'None', shieldPool: 0, mass: 0, price: 0, blurb: 'No shield.' },
      { label: 'Fitted', shieldPool: HAZARD.SHIELD_POOL, mass: 0.03, price: 1500, blurb: 'Absorbs the first hits.' },
    ],
  },
};

export const FAMILY_IDS = Object.keys(FAMILIES);

/** A fresh ship: every family at level 0. */
export function baseLevels() {
  const levels = {};
  for (const id of FAMILY_IDS) levels[id] = 0;
  return levels;
}

/** Derived stats the flight model reads. */
export function deriveStats(levels) {
  const stats = {
    thrust: 0,
    upMass: 0,
    tank: 0,
    hullMax: 0,
    rcsAlpha: 0,
    rcsRate: 0,
    heatMult: 1,
    radMult: 1,
    scoop: false,
    legs: false,
    shieldPool: 0,
    grapple: false,
    horizon: SIM.HORIZON,
  };
  for (const id of FAMILY_IDS) {
    const fam = FAMILIES[id];
    const lvl = fam.levels[levels[id] || 0];
    for (let i = 0; i <= (levels[id] || 0); i++) stats.upMass += fam.levels[i].mass;
    for (const key of Object.keys(lvl)) {
      if (['label', 'mass', 'price', 'blurb'].includes(key)) continue;
      stats[key] = lvl[key];
    }
  }
  return stats;
}

/** Price to buy a level of a family. */
export function levelPrice(id, level) {
  return FAMILIES[id].levels[level].price;
}

/** Credit value of selling the top level of a family. */
export function sellValue(id, level) {
  if (level <= 0) return 0;
  return Math.round(levelPrice(id, level) * ECONOMY.SELL_RATIO);
}

/** Display name of a family at a level: "Main engine (Mk II)". "Fitted" is left out. */
export function offerName(id, label) {
  const base = FAMILIES[id].name;
  return label === 'Fitted' ? base : `${base} (${label})`;
}

/** Multipliers are shown as a percentage change, e.g. "heat damage −65%". */
const MULTIPLIERS = { heatMult: 'heat damage', radMult: 'belt damage' };

/** Describe a level's change for display. */
export function describeChange(id, from, to) {
  const fam = FAMILIES[id];
  const a = fam.levels[from];
  const b = fam.levels[to];
  const parts = [];
  for (const key of Object.keys(b)) {
    if (['label', 'mass', 'price', 'blurb'].includes(key)) continue;
    if (a[key] === b[key]) continue;
    if (typeof b[key] === 'boolean') parts.push(b[key] ? 'fitted' : 'removed');
    else if (key in MULTIPLIERS) parts.push(`${MULTIPLIERS[key]} ${signedPercent(a[key], b[key])}`);
    else if (key === 'horizon') parts.push(`prediction ${a[key]} → ${b[key]} s`);
    else parts.push(`${fmtStat(key)} ${fmtVal(a[key])} → ${fmtVal(b[key])}`);
  }
  return parts.join(', ');
}

function signedPercent(from, to) {
  const pct = Math.round((to / from - 1) * 100);
  return `${pct < 0 ? '−' : '+'}${Math.abs(pct)}%`;
}

function fmtStat(key) {
  return {
    thrust: 'thrust',
    tank: 'tank',
    hullMax: 'hull',
    rcsAlpha: 'turn accel',
    rcsRate: 'turn rate',
    shieldPool: 'shield',
  }[key] || key;
}

function fmtVal(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(1);
  return String(v);
}

/**
 * Upgrades on sale at a shipyard. Deterministic per run seed and body, so the same yard
 * always stocks the same choices. Each offer is the next level of one family.
 * @returns {{family:string,to:number,price:number,text:string}[]}
 */
export function shipyardOffers(runSeed, sector, bodyId, levels) {
  const rng = new RNG(hashSeed(runSeed, 'yard', sector, bodyId));
  const candidates = FAMILY_IDS.filter((id) => {
    const fam = FAMILIES[id];
    const cur = levels[id] || 0;
    return fam.minSector <= sector && cur + 1 < fam.levels.length;
  });
  // Shuffle with the seeded RNG, keep a few.
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const count = Math.min(candidates.length, rng.int(3, 4));
  return candidates.slice(0, count).map((id) => {
    const from = levels[id] || 0;
    const to = from + 1;
    return {
      family: id,
      to,
      price: FAMILIES[id].levels[to].price,
      text: FAMILIES[id].levels[to].blurb,
      change: describeChange(id, from, to),
      name: offerName(id, FAMILIES[id].levels[to].label),
    };
  });
}

