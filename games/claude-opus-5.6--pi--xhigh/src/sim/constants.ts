/**
 * Units: metres, seconds, tonnes. The world is a toy solar system: planets are
 * a few hundred metres across and orbit their star in minutes.
 */

/** Physics steps per second. The simulation and every prediction use this exact step. */
export const STEPS_PER_SECOND = 60;
export const DT = 1 / STEPS_PER_SECOND;

/** Distance from the ship's centre to its feet. The feet touch the ground first. */
export const SHIP_FOOT = 6;

/**
 * Inside this fraction of a body's influence radius its gravity rules alone.
 * From there to the full radius it blends into the gravity of its parent.
 */
export const INFLUENCE_CORE = 0.8;

/** A star's pull fades to nothing between these fractions of its range. */
export const STAR_FADE_START = 0.8;
