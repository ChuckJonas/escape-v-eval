/**
 * Escape-V — Core configuration, physics constants, ship baselines, and upgrade catalog.
 *
 * Units:
 *  - Distance: meters (m) in mini-solar-system arcade scale
 *  - Time: seconds (s)
 *  - Speed: meters per second (m/s)
 *  - Gravitational parameter mu = G * M in m^3 / s^2
 */

export const SIM_HZ = 60;
export const SIM_DT = 1 / SIM_HZ;
export const MAX_FRAME_DT = 0.05; // Clamp frame deltas so tab switching never explodes sim

export const SHIP = {
  LENGTH: 15,
  RADIUS: 7.5,
  FOOT_OFFSET: 8.5, // Center-to-landing-strut contact distance
  BASE_MAX_THRUST: 225, // m/s^2 (TWR ~3.0 on Cradle Prime's 74 m/s^2 gravity)
  BASE_RCS_ACCEL: 8.5, // rad/s^2 angular authority
  BASE_MAX_ANG_VEL: 5.5, // rad/s soft cap for manual spinning comfort
  THROTTLE_SPOOL_TIME: 0.42, // Seconds to build from ignition to 100% power
  THROTTLE_IGNITION: 0.14, // Immediate minimum power on Space press for fine micro-burns
  STABILIZER_DELAY: 0.11, // Seconds after releasing turn key before RCS damps spin
  BASE_MAX_FUEL: 100,
  BASE_FUEL_BURN_RATE: 6.2, // Fuel units per second at 100% throttle
  BASE_MAX_HULL: 100,
  BASE_SAFE_LAND_SPEED: 26, // m/s (forgiving early-game landing)
  BASE_FATAL_LAND_SPEED: 68, // m/s
  BASE_SAFE_TILT: (42 * Math.PI) / 180, // radians from local surface vertical
  BASE_FATAL_TILT: (105 * Math.PI) / 180,
  DOCK_EXTRA_SPEED: 8, // Extra forgiveness when docking at an orbital station
  LIFTOFF_GRACE_TIME: 0.28, // Seconds of liftoff clearance guard
  PREDICT_SECONDS_BASE: 36,
  PREDICT_SECONDS_SCANNER: 70,
  HEAT_COOL_RATE: 24, // % heat dissipated per second in cool space
  RAD_DECAY_RATE: 32, // % radiation dissipated per second outside belts
};

export const WARP = {
  NORMAL: 1,
  FAST: 4,
  DEEP_SPACE: 6, // Automatically used in wide outer sectors when far from bodies
};

export const ECONOMY = {
  STARTING_CREDITS: 120,
  FUEL_PRICE_PER_UNIT: 1.2, // Full base tank = 120 cr
  REPAIR_PRICE_PER_HP: 1.8, // Full repair = 180 cr
  SELL_REFUND_RATIO: 0.7, // Sell upgrades in a pinch for 70% of purchase cost
  RESCUE_TUG_BASE_FEE: 90,
  RESCUE_TUG_PERCENT: 0.35,
  RESCUE_FUEL_GRANT: 0.35, // 35% of max fuel
  RESCUE_HULL_WEAR: 12, // Slight grapple damage (never fatal)
  EMERGENCY_PAD_FUEL_THRESHOLD: 20, // Free emergency trickle if stranded broke on a station
};

export const UPGRADE_CATALOG = [
  {
    id: 'thruster_2',
    group: 'thruster',
    tier: 1,
    name: 'Vector Bell Mk-II',
    shortName: 'THRUST II',
    cost: 320,
    minSector: 1,
    summary: '+35% main engine thrust. Lifts smoothly off heavy worlds.',
    effect: { thrustMult: 1.35 },
  },
  {
    id: 'thruster_3',
    group: 'thruster',
    tier: 2,
    requires: 'thruster_2',
    name: 'Aerospike Drive Mk-III',
    shortName: 'THRUST III',
    cost: 780,
    minSector: 2,
    summary: '+75% main engine thrust over stock. High-G & deep-space specialist.',
    effect: { thrustMult: 1.75 },
  },
  {
    id: 'fuel_2',
    group: 'fuel',
    tier: 1,
    name: 'Cryo Saddle Tanks',
    shortName: 'TANKS II',
    cost: 280,
    minSector: 1,
    summary: '+50% fuel capacity and 12% lower fuel burn.',
    effect: { fuelMult: 1.5, burnMult: 0.88 },
  },
  {
    id: 'fuel_3',
    group: 'fuel',
    tier: 2,
    requires: 'fuel_2',
    name: 'Slush-Hydrogen Core',
    shortName: 'TANKS III',
    cost: 680,
    minSector: 2,
    summary: '+110% fuel capacity and 22% lower fuel burn.',
    effect: { fuelMult: 2.1, burnMult: 0.78 },
  },
  {
    id: 'rcs_2',
    group: 'rcs',
    tier: 1,
    name: 'High-Torque RCS Pods',
    shortName: 'RCS+',
    cost: 240,
    minSector: 1,
    summary: '+65% turn & stabilizer authority for rapid retrograde flips.',
    effect: { rcsMult: 1.65 },
  },
  {
    id: 'hull_2',
    group: 'hull',
    tier: 1,
    name: 'Composite Struts & Plating',
    shortName: 'HULL+',
    cost: 300,
    minSector: 1,
    summary: '+45 max hull, +40% safe landing speed, and wider safe tilt.',
    effect: { hullBonus: 45, safeSpeedMult: 1.4, fatalSpeedMult: 1.35, safeTiltBonus: 0.28 },
  },
  {
    id: 'shield_1',
    group: 'shield',
    tier: 1,
    name: 'Thermal & Flux Shielding',
    shortName: 'SHIELD',
    cost: 420,
    minSector: 1,
    summary: '-68% star heat & radiation intake. Opens inner orbits & pulsars.',
    effect: { hazardResist: 0.68 },
  },
  {
    id: 'scoop_1',
    group: 'scoop',
    tier: 1,
    name: 'Solar Flux Scoop',
    shortName: 'SCOOP',
    cost: 460,
    minSector: 1,
    summary: 'Slowly harvests fuel while coasting near stars. Free deep-space refills.',
    effect: { solarScoop: 1.0 },
  },
  {
    id: 'scanner_1',
    group: 'scanner',
    tier: 1,
    name: 'Grav-Wave Trajectory Core',
    shortName: 'SCANNER',
    cost: 340,
    minSector: 1,
    summary: 'Doubles trajectory prediction range (70s) and highlights slingshot gains.',
    effect: { longPredict: true },
  },
  {
    id: 'autobrake_1',
    group: 'autobrake',
    tier: 1,
    name: 'Landing Director [B]',
    shortName: 'LAND-AID',
    cost: 380,
    minSector: 1,
    summary: 'Optional flight aid (toggle [B]). Uses real RCS & main engine to brake descents.',
    effect: { landingAssist: true },
  },
];

export const PALETTE = {
  bg: '#070c16',
  cyan: '#4ce0d2',
  cyanDim: 'rgba(76, 224, 210, 0.35)',
  emerald: '#4be38a',
  emeraldDim: 'rgba(75, 227, 138, 0.32)',
  amber: '#f5b041',
  amberDim: 'rgba(245, 176, 65, 0.35)',
  coral: '#ff5a5f',
  coralDim: 'rgba(255, 90, 95, 0.38)',
  violet: '#b388ff',
  ink: '#e6eef8',
  muted: '#8299b6',
};

export const STORAGE_KEYS = {
  BEST_SCORE: 'escape_v_best_score_v1',
  SETTINGS: 'escape_v_settings_v1',
};
