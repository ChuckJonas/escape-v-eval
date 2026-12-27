/**
 * Gameplay tuning in one place: economy, guidance thresholds, jump rules.
 * Physics constants of the ship live in sim/ship.ts and sim/constants.ts.
 */

import { DEG } from '../core/math';

/** Half-width of a jump gate on the fold limit. Crossing outside it costs hull. */
export const GATE_HALF_ANGLE = 30 * DEG;
/** Hull lost per radian of misalignment beyond the gate when folding off-axis. */
export const FOLD_SHEAR_PER_RAD = 16;
/** Seconds the fold animation lasts. */
export const FOLD_DURATION = 3.2;
/**
 * After a jump the ship appears at ARRIVAL_RADIUS (a fraction of the fold
 * radius), on a lane that passes a port where one can be laid (see
 * game/arrival.ts).  Where none can, it is set on a closed orbit around the
 * new star: the inbound leg of an ellipse that reaches out to
 * ARRIVAL_APOAPSIS and in to ARRIVAL_PERIAPSIS.  Left alone, it neither
 * leaves the system again nor falls into the star.
 */
export const ARRIVAL_RADIUS = 0.72;
export const ARRIVAL_APOAPSIS = 0.97;
export const ARRIVAL_PERIAPSIS = 0.36;

/** An impact closer than this many seconds is a warning (also scaled by braking time). */
export const IMPACT_WARN_TIME = 9;
/**
 * Landing lock: when the path comes down on a landable body within this many
 * seconds, that body becomes the reference (speed, retrograde hold, secondary
 * path).  Kept until the impact is further off than NAV_LOCK_KEEP, and for a
 * moment after the path stops meeting the ground, so it cannot flicker.
 */
export const NAV_LOCK_TIME = 30;
export const NAV_LOCK_KEEP = 45;
export const NAV_LOCK_HOLD = 1.5;
/** While the engine runs, the lock is only taken when the ground is this close (seconds). */
export const NAV_LOCK_BURNING = 10;
/**
 * Arrival lock: out between the planets, when the path is about to enter the
 * sphere of the world the pilot is heading for, that world becomes the
 * reference this many seconds ahead, so that speed and the retrograde hold
 * are measured against it by the time the pilot must brake.  Kept until the
 * entry is further off than ARRIVAL_LOCK_KEEP.
 */
export const ARRIVAL_LOCK_TIME = 20;
export const ARRIVAL_LOCK_KEEP = 30;
/**
 * Time warp is cut when an impact is this close (seconds of game time), and
 * on arriving at the world of the target: from this long before its sphere
 * until the closest point of the pass.
 */
export const WARP_CUT_TIME = 7;

/** How far ahead the guidance looks at most, in seconds of game time. */
export const PREDICT_HORIZON = 1200;

/** Starting money. */
export const START_MONEY = 120;
/**
 * Fuel aboard for the very first flight of flight school.  Three and a half
 * seconds of engine are enough to leave the home world for good, and a pilot
 * who has never flown holds the key down.  With this much aboard the ship
 * tops out near 100 m, below the moon, and comes back under its chute
 * whatever the pilot does.  The tank is filled, free, when the flight is done.
 */
export const SHAKEDOWN_FUEL = 55;

/** Price of one unit of fuel at a price multiplier of 1. */
export const FUEL_PRICE = 0.3;
/** Price of one hull point at a price multiplier of 1. */
export const REPAIR_PRICE = 2.2;
/** Fraction of the purchase price paid when selling an upgrade. */
export const SELL_FRACTION = 0.6;

/** Reward multiplier per jump from home. */
export const DEPTH_REWARD = 0.55;

/** Tully's Towing: fee of the first call at home, rise per call, and how far into debt it will go. */
export const TOW_BASE_FEE = 140;
export const TOW_FEE_STEP = 70;
export const TOW_CREDIT = 1500;
/** Seconds of game time until the tanker arrives, and the share of the tank it fills. */
export const TOW_DELAY = 14;
export const TOW_FUEL_FRACTION = 0.4;
/** The tanker can be called when the tank is below this fraction. */
export const TOW_CALL_BELOW = 0.25;

/** Launch booster: extra thrust (m/s²) while it burns, how long it burns, and its price. */
export const BOOST_THRUST = 45;
export const BOOST_TIME = 6;
export const BOOSTER_PRICE = 160;
/** Boosters the ship can carry. */
export const BOOSTER_MAX = 2;

/** A port's contract board is redrawn when the pilot lands there again after this many seconds. */
export const BOARD_REFRESH = 90;
