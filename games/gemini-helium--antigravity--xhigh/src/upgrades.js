// Ship base specs, upgrade definitions, and derived performance calculation.
// Upgrades create meaningful tradeoffs, visible ship modifications, and unlock
// new capabilities/hazards while never scaling world difficulty against the player.

export const BASE_SHIP = {
  dryMass: 1.0,
  landingRadius: 13,       // Ship center to bottom of landing gear
  visualLength: 24,
  baseMaxFuel: 100,
  baseMaxHull: 100,
  baseThrust: 78,          // Force units -> at full tank (mass 1.38) accel = 56.5 u/s^2; empty = 78 u/s^2
  fuelMassFactor: 0.0038,  // Each fuel unit adds wet mass (feels lighter as fuel burns!)
  fuelBurnRate: 7.4,       // Fuel units/s at 100% throttle (full tank ~13.5s continuous full burn)
  rcsAccel: 4.9,           // Angular accel rad/s^2
  rcsMaxOmega: 3.1,        // Max spin rad/s
  rcsFuelRate: 0.09,       // Tiny cold-gas drain; keeps tiny reserve so ship stays steerable at 0
  throttleRampUp: 2.35,    // Full spool-up in ~0.43s (great for fine landing taps!)
  throttleRampDown: 12.0,  // Crisp cutoff on release
  safeLandSpeed: 23,       // Forgiving at start of run!
  riskyLandSpeed: 39,
  safeLandTilt: 0.50,      // ~28.6 deg
  riskyLandTilt: 0.90,     // ~51.5 deg
  stabilizerDelay: 0.10,   // Slight coast delay before stabilizer fires RCS
  heatDissipation: 14,     // Base cooling rate per second in deep shadow/space
  radResist: 0,
  heatResist: 0,
  solarScoopRate: 0,
  fuelPricePerUnit: 1.25,
  hullRepairPricePerUnit: 1.6,
};

export const UPGRADE_DEFS = [
  {
    id: 'thruster',
    name: 'Kestrel Bell',
    shortName: 'THRUST',
    maxTier: 3,
    costs: [180, 390, 760],
    sellRatio: 0.7,
    tag: 'ENGINE',
    desc: 'Wider high-impulse nozzle. +24% thrust & slightly cleaner burn. Conquers high-G worlds.',
    perTierLabel: ['+24% Thrust', '+48% Thrust', '+75% Thrust'],
    visualKey: 'bell',
  },
  {
    id: 'fuelTank',
    name: 'Pannier Casks',
    shortName: 'TANKS',
    maxTier: 3,
    costs: [160, 340, 680],
    sellRatio: 0.7,
    tag: 'RANGE',
    desc: 'External fuel tanks. +40% capacity per tier (adds slight wet mass when full).',
    perTierLabel: ['140 Fuel', '185 Fuel', '235 Fuel'],
    visualKey: 'tanks',
  },
  {
    id: 'hull',
    name: 'Ceramic Rib',
    shortName: 'ARMOR',
    maxTier: 3,
    costs: [170, 360, 720],
    sellRatio: 0.7,
    tag: 'HULL',
    desc: 'Reinforced airframe & shock struts. +35 max hull & safer hard landings.',
    perTierLabel: ['135 Hull · +22% Safe', '170 Hull · +45% Safe', '210 Hull · +70% Safe'],
    visualKey: 'armor',
  },
  {
    id: 'shield',
    name: 'Aegis Foil',
    shortName: 'SHIELD',
    maxTier: 3,
    costs: [220, 460, 880],
    sellRatio: 0.7,
    tag: 'HAZARD',
    desc: 'Multi-layer thermal & radiation cladding. Unlocks solar deep-dives & pulsar sectors.',
    perTierLabel: ['38% Resist', '64% Resist', '82% Resist'],
    visualKey: 'shield',
  },
  {
    id: 'rcs',
    name: 'Vernier Pack',
    shortName: 'RCS',
    maxTier: 2,
    costs: [140, 320],
    sellRatio: 0.7,
    tag: 'CONTROL',
    desc: 'Stronger attitude thrusters, crisper damping & higher turn authority.',
    perTierLabel: ['+38% Turn', '+75% Turn'],
    visualKey: 'rcs',
  },
  {
    id: 'scoop',
    name: 'Corona Siphon',
    shortName: 'SCOOP',
    maxTier: 2,
    costs: [260, 560],
    sellRatio: 0.7,
    tag: 'SOLAR',
    desc: 'Collects fuel passively in sunlight—even faster skimming close to stars!',
    perTierLabel: ['Solar Trickle', 'Turbo Siphon'],
    visualKey: 'scoop',
  },
  {
    id: 'landerOs',
    name: 'Lander OS',
    shortName: 'AUTOLND',
    maxTier: 1,
    costs: [240],
    sellRatio: 0.7,
    tag: 'AVIONICS',
    desc: 'Optional [B] Auto-Brake assist (OFF by default). Flies real RCS & main engine to land safely.',
    perTierLabel: ['Unlocks [B] Brake'],
    visualKey: 'avionics',
  },
  {
    id: 'keplerOs',
    name: 'Kepler OS',
    shortName: 'ORBIT',
    maxTier: 1,
    costs: [310],
    sellRatio: 0.7,
    tag: 'AVIONICS',
    desc: 'Optional [O] Circularize burn assist (OFF by default) & raises deep-space warp to 8x.',
    perTierLabel: ['[O] Circ · 8x Warp'],
    visualKey: 'kepler',
  },
];

export const UPGRADE_MAP = Object.fromEntries(UPGRADE_DEFS.map((u) => [u.id, u]));

export function computeShipStats(upgrades) {
  const thruster = upgrades.thruster || 0;
  const fuelTank = upgrades.fuelTank || 0;
  const hull = upgrades.hull || 0;
  const shield = upgrades.shield || 0;
  const rcs = upgrades.rcs || 0;
  const scoop = upgrades.scoop || 0;
  const landerOs = upgrades.landerOs || 0;
  const keplerOs = upgrades.keplerOs || 0;

  const thrustMult = [1, 1.24, 1.48, 1.75][thruster] || 1;
  const maxFuel = [100, 140, 185, 235][fuelTank] || 100;
  const maxHull = [100, 135, 170, 210][hull] || 100;
  const landMult = [1, 1.22, 1.45, 1.70][hull] || 1;
  const hazardResist = [0, 0.38, 0.64, 0.82][shield] || 0;
  const rcsMult = [1, 1.38, 1.75][rcs] || 1;
  const scoopBase = [0, 1.6, 3.6][scoop] || 0;
  const burnEfficiency = [1, 0.94, 0.88, 0.82][thruster] || 1;

  return {
    dryMass: BASE_SHIP.dryMass + fuelTank * 0.05 + hull * 0.06,
    maxFuel,
    maxHull,
    thrustForce: BASE_SHIP.baseThrust * thrustMult,
    fuelBurnRate: BASE_SHIP.fuelBurnRate * thrustMult * burnEfficiency,
    fuelMassFactor: BASE_SHIP.fuelMassFactor,
    rcsAccel: BASE_SHIP.rcsAccel * rcsMult,
    rcsMaxOmega: BASE_SHIP.rcsMaxOmega * (1 + rcs * 0.16),
    rcsFuelRate: BASE_SHIP.rcsFuelRate * (1 - rcs * 0.28),
    safeLandSpeed: BASE_SHIP.safeLandSpeed * landMult,
    riskyLandSpeed: BASE_SHIP.riskyLandSpeed * landMult,
    safeLandTilt: Math.min(0.75, BASE_SHIP.safeLandTilt + hull * 0.06),
    riskyLandTilt: Math.min(1.12, BASE_SHIP.riskyLandTilt + hull * 0.06),
    heatResist: hazardResist,
    radResist: hazardResist,
    heatDissipation: BASE_SHIP.heatDissipation * (1 + shield * 0.55),
    solarScoopRate: scoopBase,
    maxDeepWarp: keplerOs > 0 ? 8 : 4,
    hasLanderOs: landerOs > 0,
    hasKeplerOs: keplerOs > 0,
    thrusterTier: thruster,
    fuelTankTier: fuelTank,
    hullTier: hull,
    shieldTier: shield,
    rcsTier: rcs,
    scoopTier: scoop,
  };
}

export function getShipMass(stats, fuel) {
  return stats.dryMass + Math.max(0, fuel) * stats.fuelMassFactor;
}

export function getUpgradeSellValue(id, currentTier) {
  const def = UPGRADE_MAP[id];
  if (!def || currentTier <= 0) return 0;
  return Math.round(def.costs[currentTier - 1] * def.sellRatio);
}
