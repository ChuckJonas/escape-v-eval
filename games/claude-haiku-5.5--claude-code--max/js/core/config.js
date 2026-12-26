/**
 * Tunable constants for Escape-V. Every number that shapes the game lives here.
 *
 * Units: distance in km, time in seconds, mass in "ship units" (dry ship = 1).
 * The baseline rules (controls, guidance rules, landing rules) are fixed by the
 * spec; the balance numbers below are ours and are documented in DESIGN.md.
 */

export const SIM = {
  /** Fixed major physics step, seconds. Prediction uses the same step, so a coasting
   *  ship arrives exactly where the predicted path says, at the time it says. */
  STEP: 1 / 30,
  /** Upper bound on RK4 substeps per major step (used only very close to strong gravity). */
  MAX_SUBSTEPS: 16,
  /** A major step is split so that it is at most (shortest local orbital time / this). */
  SUBSTEP_DIVISOR: 40,
  /** Real frame time is clamped so a stalled tab cannot explode the simulation. */
  MAX_FRAME_DT: 0.1,
  /** Time warp multiplier while the warp key is held. Controls do not change strength. */
  WARP_MAX: 8,
  /** Coast prediction horizon in seconds (base ship, and with the Sensors upgrade). */
  HORIZON: 150,
  HORIZON_SENSORS: 420,
  /** Milliseconds per frame spent extending a prediction, so frames never stall. */
  PREDICT_BUDGET_MS: 2.5,
};

export const SHIP = {
  /** Drawn length in km. Deliberately large enough to read on a phone screen. */
  LENGTH: 12,
  DRY_MASS: 1,
  /** Mass added per unit of propellant (propellant is heavy, so a full tank slows the ship). */
  MASS_PER_FUEL: 0.004,
  /** Propellant units burned per second at full power. */
  FUEL_BURN: 1,
  /** Seconds for the main engine power to build to full while the key is held. */
  ENGINE_RISE: 0.8,
  /** Seconds for the engine power to fall to zero on release. */
  ENGINE_FALL: 0.1,
  /** Seconds after the last turn key release before the stabilizer starts working. */
  STAB_DELAY: 0.25,
  /** Stabilizer damping gain (1/s). It only ever opposes rotation; it never picks a direction. */
  STAB_GAIN: 6,
  /** Prograde / retrograde tracking: proportional and derivative gains. */
  TRACK_KP: 9,
  TRACK_KD: 5,
  /** Base ship (before upgrades). */
  BASE: {
    thrust: 17,        // engine force; acceleration = thrust * power / mass
    tank: 60,          // propellant capacity, units
    hull: 100,         // hull points
    rcsAlpha: 2.5,     // RCS angular acceleration, rad/s^2
    rcsRate: 2.2,      // RCS angular rate limit, rad/s
  },
  /** Hull points below which the hull warning turns on. */
  HULL_WARN: 0.35,
};

export const LANDING = {
  /** A touchdown is "safe" when relative speed and tilt are below these. */
  V_SAFE: 7,        // km/s relative to the surface
  TILT_SAFE: 25,    // degrees from upright
  /** "Rough" touchdowns still land but damage the hull. Above these, the ship is lost. */
  V_ROUGH: 14,
  TILT_ROUGH: 60,
  /** Hull damage for a rough landing: base + per km/s over V_SAFE + per degree over TILT_SAFE. */
  DAMAGE_BASE: 6,
  DAMAGE_PER_KMS: 2.5,
  DAMAGE_PER_DEG: 0.12,
  /** Landing legs upgrade multiplies the safe thresholds. */
  LEGS_SPEED_MULT: 1.4,
  LEGS_TILT_MULT: 1.6,
};

export const HAZARD = {
  /** Heat zone radius around stars, as a multiple of the star radius. */
  HEAT_ZONE_MULT: 2.4,
  /** Hull damage per second at the edge of the heat zone; falls off with (zone/d)^2. */
  HEAT_RATE: 2.0,
  /** Radiation belts around gas giants, multiples of the planet radius. */
  RAD_INNER: 1.5,
  RAD_OUTER: 3.0,
  RAD_RATE: 1.2,
  /** Debris belts: expected hits per second while inside, and damage per hit. */
  DEBRIS_HITS_PER_S: 0.22,
  DEBRIS_DAMAGE_MIN: 2,
  DEBRIS_DAMAGE_MAX: 6,
  /** Black hole tidal zone, multiple of the horizon radius, and damage per second. */
  TIDAL_MULT: 2.6,
  TIDAL_RATE: 4.0,
  /** Shield absorbs damage up to this pool, then recharges after a quiet period. */
  SHIELD_POOL: 30,
  SHIELD_DELAY: 4,
  SHIELD_RECHARGE: 2.5,
  /** Fuel scoop: rate (units/s) while skimming a gas giant's upper atmosphere. */
  SCOOP_RATE: 6,
};

export const ECONOMY = {
  START_MONEY: 1200,
  /** Depot prices vary by planet by +/- this fraction. */
  PRICE_SPREAD: 0.35,
  FUEL_PRICE: 6,        // credits per propellant unit
  REPAIR_PRICE: 12,     // credits per hull point
  SELL_RATIO: 0.5,      // selling an upgrade returns this fraction of its price
  /** Mission reward = base * (1 + sector * SECTOR_GROWTH) * distance factor * risk factor. */
  MISSION_BASE: 180,
  SECTOR_GROWTH: 0.35,
  /** Out of propellant: a tanker reaches the ship after this long (the run goes on, for a fee). */
  TANKER_DELAY_S: 90,
  /** The tanker fills this fraction of the tank, at this multiple of the base fuel price. */
  TANKER_FILL: 0.2,
  TANKER_PRICE_MULT: 3,
};

export const UNIVERSE = {
  /** Innermost planet orbit radius in sector 0, km. Outer sectors scale this up. */
  A1_BASE: 6500,
  A1_GROWTH: 0.1,
  A1_MAX_MULT: 2.6,
  /** Innermost planet orbital period range, seconds. */
  T1_MIN: 150,
  T1_MAX: 190,
  /** Gate ring sits this far outside the outermost body. */
  GATE_RADIUS_MULT: 1.25,
  GATE_RADIUS_PAD: 5000,
  /** Angular half-width of a gate in radians. */
  GATE_HALF_WIDTH: 0.32,
  /** Earth's gravitational parameter, km^3/s^2. Body masses are shown as multiples of it. */
  EARTH_MU: 398600,
};

export const VIEW = {
  /** Fraction of the shorter screen side that the framed ship + target should fill. */
  FRAME_FILL: 0.42,
  /** Ship drawn at least this many pixels long, so it never vanishes. */
  MIN_SHIP_PX: 14,
  /** The close-up inset appears when the ship is smaller than this many pixels. */
  INSET_SHIP_PX: 22,
};

/** Persistent storage key for the best score. */
export const STORAGE_KEY = 'escape-v.best-score';
