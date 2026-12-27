/**
 * Escape-V — Core Tuning, Physical Constants, Upgrades & Visual Theme
 *
 * Units:
 *   Length: meters (m) — ship radius ~8 m, moons 110–190 m, planets 280–680 m, stars 950–1550 m
 *   Time:   seconds (s) — fixed simulation tick DT = 1/60 s
 *   Speed:  m/s — orbital speeds ~35–260 m/s, interplanetary flight ~20–50 s without time warp
 */

export const SIM = {
  DT: 1 / 60,
  WARP_FACTOR: 5,
  STD_GRAVITY: 28, // 1.0G reference (starter world surface gravity in m/s^2)
  SHIP_RADIUS: 8.5, // Center-of-mass to landing gear pads (m)
  BASE_PREDICTION_TICKS: 3300, // 55 seconds of bit-exact future prediction at 60 Hz
  EXTENDED_PREDICTION_TICKS: 5760, // 96 seconds with Deep-Range Telemetry Array
  RING_BUFFER_SIZE: 8192, // Ephemeris cache capacity (> 136 seconds of ticks)
  SOI_HYSTERESIS: 1.04, // Prevents rapid reference-frame flicker on equal-gravity boundary
};

export const SHIP_BASE = {
  maxThrust: 102, // m/s^2 main engine acceleration (TWR ~3.6 on starter world)
  throttleSpoolRate: 3.8, // Full power in ~0.22s from initial 0.18 ignition kick
  throttleInitialKick: 0.18,
  rcsAccel: 5.4, // rad/s^2 angular acceleration
  maxAngVel: 5.2, // rad/s cap under manual hold so taps stay controllable
  stabilizerDelay: 0.13, // Short pause (s) after releasing turn keys before RCS arrests spin
  maxFuel: 100,
  fuelBurnPerAccel: 0.0155, // Fuel units per (m/s^2 * s) -> ~63s continuous full-power burn
  emergencyThrustRatio: 0.17, // Sputtering cold-gas reserve thrust when tank hits 0
  solarTrickleCap: 10, // Emergency solar/thermal trickle recharges up to 10 fuel units
  maxHull: 100,
  safeLandingSpeed: 21, // m/s forgiving safe touchdown threshold at start of run
  fatalLandingSpeed: 64, // m/s impact speed that destroys base hull outright
  safeLandingAngleDeg: 33, // Degrees from surface normal for clean upright touchdown
  maxAuxSlots: 3,
};

export const CAMERA = {
  MIN_ZOOM: 0.011, // Full huge outer star system view
  MAX_ZOOM: 4.4, // Tight close-up on rocket and thrusters
  CLOSE_VIEW_ZOOM_THRESHOLD: 1.32, // Show Close View inset when main zoom is below this
  MANUAL_ZOOM_RATE: 1.75, // Exponential zoom factor per second while holding - / =
  SMOOTH_SPEED: 6.5, // Camera exponential smoothing rate
};

export const THEME = {
  bgDeep: '#060a12',
  bgVignette: '#0b1322',
  gridLine: 'rgba(110, 175, 220, 0.075)',
  gridAccent: 'rgba(110, 175, 220, 0.16)',
  orbitLine: 'rgba(135, 178, 214, 0.18)',
  primaryPath: '#5ce1e6',
  primaryPathDim: 'rgba(92, 225, 230, 0.25)',
  secondaryPath: '#4ade80',
  secondaryPathDim: 'rgba(74, 222, 128, 0.28)',
  target: '#f5b942',
  targetDim: 'rgba(245, 185, 66, 0.28)',
  safe: '#4ade80',
  risky: '#f59e0b',
  fatal: '#fb7185',
  textPrimary: '#e2edf8',
  textMuted: '#8ba3bc',
  shipHull: '#dce8f5',
  shipTrim: '#4f7ea8',
  flameCore: '#fff9e6',
  flameMid: '#ffb347',
  flameOuter: '#ff5e36',
  flameIonMid: '#67e8f9',
  flameIonOuter: '#3b82f6',
};

/**
 * Upgrade Catalog
 * - Core upgrades improve ship systems directly (stackable / tiered choices).
 * - Auxiliary modules occupy limited Aux Slots (3 base, 4 with Expanded Avionics Bay),
 *   creating meaningful build decisions and unlocking new zones or physics-driven flight aids.
 * - Every upgrade can be sold back at 75% value when landed to fund emergency fuel or repairs.
 */
export const UPGRADES = [
  {
    id: 'vector_nozzle',
    name: 'Vector Nozzle Mk.II',
    category: 'Propulsion',
    slotType: 'core',
    cost: 260,
    minDepth: 0,
    shortTag: '+30% THRUST',
    description: 'High-pressure gimbaled bell increases main engine thrust by 30% and sharpens ignition spool.',
    effects: { thrustMult: 1.30, spoolMult: 1.35 },
  },
  {
    id: 'ion_chamber',
    name: 'Plasma-Isp Injector',
    category: 'Propulsion',
    slotType: 'core',
    cost: 320,
    minDepth: 0,
    shortTag: '-28% FUEL BURN',
    description: 'Magnetic fuel pre-ionizer cuts propellant consumption by 28% with a high-velocity cyan plume.',
    effects: { burnMult: 0.72, plumeStyle: 'ion' },
  },
  {
    id: 'fusion_torch',
    name: 'Helios Fusion Torch',
    category: 'Propulsion',
    slotType: 'core',
    cost: 680,
    minDepth: 2,
    shortTag: '+40% THRUST / -18% BURN',
    description: 'Deep-frontier fusion sustainer built for heavy-gravity worlds and fast outer-system transfers.',
    effects: { thrustMult: 1.40, burnMult: 0.82, plumeStyle: 'fusion' },
  },
  {
    id: 'drop_tanks',
    name: 'Conformal Propellant Tanks',
    category: 'Propellant',
    slotType: 'core',
    cost: 220,
    minDepth: 0,
    shortTag: '+55 MAX FUEL',
    description: 'Saddle tanks mounted flush along the fuselage boost total fuel capacity by 55%.',
    effects: { fuelAdd: 55 },
  },
  {
    id: 'shock_struts',
    name: 'Hydraulic Landing Gear',
    category: 'Airframe',
    slotType: 'core',
    cost: 200,
    minDepth: 0,
    shortTag: '+55% SAFE IMPACT',
    description: 'Wide-stance oleo struts absorb rough touchdowns up to 32 m/s and steeper surface slopes.',
    effects: { safeSpeedAdd: 11.5, fatalSpeedAdd: 22, safeAngleAdd: 11 },
  },
  {
    id: 'composite_hull',
    name: 'Titanium-Carbon Hull',
    category: 'Airframe',
    slotType: 'core',
    cost: 280,
    minDepth: 0,
    shortTag: '+60 MAX HULL',
    description: 'Honeycomb pressure hull adds 60 integrity points and reduces collision scrape damage.',
    effects: { hullAdd: 60 },
  },
  {
    id: 'gyro_rcs',
    name: 'High-Torque RCS Pods',
    category: 'Flight Control',
    slotType: 'core',
    cost: 190,
    minDepth: 0,
    shortTag: '+55% TURN RATE',
    description: 'Upgraded cold-gas thrusters rotate and stabilize the ship 55% faster.',
    effects: { rcsMult: 1.55 },
  },
  {
    id: 'aux_bay',
    name: 'Expanded Module Bay',
    category: 'Airframe',
    slotType: 'core',
    cost: 520,
    minDepth: 1,
    shortTag: '+1 AUX SLOT',
    description: 'Unlocks a 4th Auxiliary Module slot so you can run an extra shield, scoop, or flight computer.',
    effects: { auxSlotAdd: 1 },
  },
  // --- Auxiliary Slot Modules (tactical build choices!) ---
  {
    id: 'ram_scoop',
    name: 'Solar Ram-Scoop Vanes',
    category: 'Aux Module',
    slotType: 'aux',
    cost: 340,
    minDepth: 0,
    shortTag: 'SOLAR REFUEL',
    description: 'Deployable collector fins scoop hydrogen ions while coasting—fastest near stars and binary coronas.',
    effects: { ramScoop: true },
  },
  {
    id: 'thermal_rad_shield',
    name: 'Ablative Mag-Thermal Shield',
    category: 'Aux Module',
    slotType: 'aux',
    cost: 420,
    minDepth: 1,
    shortTag: '-80% HEAT & RAD',
    description: 'Blocks 80% of solar corona heat and giant-planet radiation belt damage, opening inner cinder worlds.',
    effects: { hazardMitigation: 0.80 },
  },
  {
    id: 'whipple_bumper',
    name: 'Whipple Debris Deflector',
    category: 'Aux Module',
    slotType: 'aux',
    cost: 330,
    minDepth: 1,
    shortTag: 'DEBRIS ARMOR',
    description: 'Forward composite bumper shrugs off orbital ring debris impacts below 95 m/s.',
    effects: { debrisShieldSpeed: 95 },
  },
  {
    id: 'telemetry_array',
    name: 'Deep-Range Telemetry Array',
    category: 'Aux Module',
    slotType: 'aux',
    cost: 290,
    minDepth: 0,
    shortTag: '+75% PATH & SALVAGE',
    description: 'Extends trajectory prediction to 96s and reveals hidden derelict black-box signals in every system.',
    effects: { extendedPrediction: true, revealSalvage: true },
  },
  {
    id: 'landing_autopilot',
    name: 'Soft-Touch Landing Aid',
    category: 'Aux Module (Flight Aid)',
    slotType: 'aux',
    cost: 390,
    minDepth: 0,
    shortTag: 'PHYSICS AUTO-LAND',
    description: 'Toggleable aid (off by default). Below 420 m altitude, fires real RCS & main engine to guide touchdown.',
    effects: { landingAid: true },
  },
  {
    id: 'orbit_autopilot',
    name: 'Periapsis Orbit Computer',
    category: 'Aux Module (Flight Aid)',
    slotType: 'aux',
    cost: 440,
    minDepth: 1,
    shortTag: 'PHYSICS AUTO-ORBIT',
    description: 'Toggleable aid (off by default). Near local periapsis, steers RCS and fires main engine to circularize.',
    effects: { orbitAid: true },
  },
];

export const SELL_REFUND_RATIO = 0.75;
