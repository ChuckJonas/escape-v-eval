/**
 * The numbers that set the feel of the flight model.
 * Units: metres, seconds, radians. One metre is one world unit.
 */

/** Simulation tick. The same on every screen, whatever its frame rate. */
export const TICK = 1 / 120;

/** Distance from the ship's centre to the soles of its feet. */
export const SHIP_FOOT = 7;

/** Mass unit used on the instruments: gravitational parameter of a 1.00 M body. */
export const MASS_UNIT = 346_800;

/** Time warp factor while the key is held in free flight. */
export const WARP_FACTOR = 6;

/** Seconds for the main engine to reach full power. */
export const ENGINE_SPOOL = 0.45;

/** Delay between releasing a turn key and the stabilizer firing. */
export const STABILIZER_DELAY = 0.12;

/** A turn key starts with this share of the RCS and has all of it after `TURN_RAMP` seconds. Short taps aim, long presses swing. */
export const TURN_START = 0.3;
export const TURN_RAMP = 0.5;

/**
 * Tidal shielding: inside this fraction of a body's zone the pull of everything
 * else is replaced by the acceleration of the body itself. See DESIGN.md.
 */
export const SHIELD_FULL = 0.55;

/** Drag constant of the ship (1/m at reference air density 1). */
export const DRAG = 0.012;

/** Dynamic pressure (density * speed^2) the bare hull can take. */
export const AERO_HEAT_LIMIT = 2600;

/** Distance between neighbouring star systems. */
export const SECTOR = 44_000;
