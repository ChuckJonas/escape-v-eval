// Ship upgrades: data and the stats they add up to. Level 0 is what a new ship
// carries. minTier is the sector at which shipyards start selling a level.

export const UPGRADES = {
  engine: {
    name: 'Main engine',
    levels: [
      { accel: 55 },
      { label: 'Torch II', price: 900, accel: 70, blurb: 'Thrust 55 → 70. Quicker transfers; lifts off from bigger worlds.' },
      { label: 'Torch III', price: 2200, accel: 88, minTier: 1, blurb: 'Thrust 70 → 88. Heavy worlds come within reach.' },
      { label: 'Torch IV', price: 4800, accel: 110, minTier: 3, blurb: 'Thrust 88 → 110. Nothing holds you down.' },
    ],
  },
  tank: {
    name: 'Fuel tank',
    levels: [
      { fuel: 2400 },
      { label: 'Long tank', price: 700, fuel: 3400, blurb: 'Tank 2,400 → 3,400 m/s of Δv.' },
      { label: 'Twin tanks', price: 1600, fuel: 4600, minTier: 1, blurb: 'Tank 3,400 → 4,600 m/s of Δv.' },
      { label: 'Tank farm', price: 3400, fuel: 6200, minTier: 3, blurb: 'Tank 4,600 → 6,200 m/s of Δv.' },
    ],
  },
  nozzle: {
    name: 'Nozzle',
    levels: [
      { rate: 1 },
      { label: 'Bell nozzle', price: 900, rate: 0.8, blurb: 'Burns 20% less fuel for the same push.' },
      { label: 'Plasma bell', price: 2600, rate: 0.66, minTier: 2, blurb: 'Burns 34% less fuel than stock.' },
    ],
  },
  hull: {
    name: 'Hull plating',
    levels: [
      { hull: 100 },
      { label: 'Riveted plate', price: 800, hull: 150, blurb: 'Hull 100 → 150. Heavier: thrust and turning −3%.' },
      { label: 'Ceramic plate', price: 1900, hull: 210, minTier: 1, blurb: 'Hull 150 → 210. Heavier: thrust and turning −3%.' },
      { label: 'Keel armour', price: 4200, hull: 280, minTier: 3, blurb: 'Hull 210 → 280. Heavier: thrust and turning −3%.' },
    ],
  },
  legs: {
    name: 'Landing struts',
    levels: [
      {},
      { label: 'Sprung struts', price: 600, blurb: 'Safe touchdown 16 → 22 m/s, and more tilt.' },
      { label: 'Active struts', price: 1500, minTier: 2, blurb: 'Safe touchdown 22 → 29 m/s, and more tilt.' },
    ],
  },
  rcs: {
    name: 'RCS thrusters',
    levels: [
      { turn: 4.5, spin: 3 },
      { label: 'Quad thrusters', price: 500, turn: 7, spin: 4, blurb: 'Turn and stop much faster.' },
    ],
  },
  drive: {
    name: 'Jump drive',
    levels: [
      { range: 13.5 },
      { label: 'Drive II', price: 1200, range: 17.5, blurb: 'Jump range 13.5 → 17.5 ly.' },
      { label: 'Drive III', price: 2600, range: 22.5, minTier: 1, blurb: 'Jump range 17.5 → 22.5 ly.' },
      { label: 'Drive IV', price: 5200, range: 29, minTier: 2, blurb: 'Jump range 22.5 → 29 ly.' },
      { label: 'Drive V', price: 9500, range: 37, minTier: 4, blurb: 'Jump range 29 → 37 ly.' },
    ],
  },
  heat: {
    name: 'Heat shield',
    levels: [
      { shield: 0 },
      { label: 'Ablative shield', price: 900, shield: 0.55, blurb: 'Halves heat: aerobrake harder, dip nearer to stars.' },
      { label: 'Sun shield', price: 2400, shield: 0.85, minTier: 2, blurb: 'Blocks 85% of heat.' },
    ],
  },
  rad: {
    name: 'Radiation shield',
    levels: [
      { shield: 0 },
      { label: 'Lead lining', price: 1000, shield: 0.55, blurb: 'Halves radiation from belts, flares and pulsars.' },
      { label: 'Mag bubble', price: 2600, shield: 0.85, minTier: 2, blurb: 'Blocks 85% of radiation.' },
    ],
  },
  deflector: {
    name: 'Debris deflector',
    levels: [{}, { label: 'Deflector', price: 800, blurb: 'Debris hits do 70% less harm.' }],
  },
  scoop: {
    name: 'Fuel scoop',
    levels: [{}, { label: 'Ram scoop', price: 1300, blurb: 'Skim a gas giant’s cloud tops to fill up for free. Keep your speed up, or you sink.' }],
  },
  scanner: {
    name: 'Scanner',
    levels: [
      { horizon: 150, flareWarning: 14 },
      { label: 'Long scanner', price: 750, horizon: 360, flareWarning: 28, blurb: 'Predicts 6 minutes ahead and warns of solar flares twice as early.' },
    ],
  },
  orbitAssist: {
    name: 'Orbit computer',
    levels: [{}, { label: 'Orbit computer', price: 700, blurb: 'Press O or ORB: it flies you into a round orbit, even from the ground.' }],
  },
  autoland: {
    name: 'Landing computer',
    levels: [{}, { label: 'Landing computer', price: 1100, blurb: 'Press L or LAND: it brakes and sets you down on the world below.' }],
  },
  approach: {
    name: 'Rendezvous computer',
    levels: [{}, { label: 'Rendezvous computer', price: 900, blurb: 'Press K or RDV within 900 m of your target: it closes in and matches speed.' }],
  },
};

export const UPGRADE_KEYS = Object.keys(UPGRADES);

export function startingLevels() {
  return Object.fromEntries(UPGRADE_KEYS.map((k) => [k, 0]));
}

export function computeStats(levels) {
  const at = (k) => UPGRADES[k].levels[levels[k]];
  const weight = 1 - 0.03 * levels.hull;
  return {
    accel: at('engine').accel * weight,
    fuelMax: at('tank').fuel,
    fuelRate: at('nozzle').rate,
    hullMax: at('hull').hull,
    legs: levels.legs,
    turnAccel: at('rcs').turn * weight,
    spinMax: at('rcs').spin,
    range: at('drive').range,
    heatShield: at('heat').shield,
    radShield: at('rad').shield,
    deflector: levels.deflector > 0,
    scoop: levels.scoop > 0,
    horizon: at('scanner').horizon,
    flareWarning: at('scanner').flareWarning,
    orbitAssist: levels.orbitAssist > 0,
    autoland: levels.autoland > 0,
    approach: levels.approach > 0,
  };
}

/**
 * Whether a station's shipyard sells upgrade `key` at `level` or better. Stock
 * entries read "key:highest level".
 */
export function sells(station, key, level) {
  return !!station?.offers.includes('shipyard') && station.stock.some((entry) => {
    const [k, highest] = entry.split(':');
    return k === key && Number(highest) >= level;
  });
}

/** Upgrades fetch 60% of their price when sold back. */
export function sellValue(key, level) {
  return Math.round((UPGRADES[key].levels[level].price || 0) * 0.6);
}
