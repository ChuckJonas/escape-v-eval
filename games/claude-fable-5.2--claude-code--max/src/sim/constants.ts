/** Physical constants of the ship and the simulation. Gameplay tuning lives in game/balance.ts. */

/** Distance from the ship's centre to its landing feet: the ship touches a surface at this altitude. */
export const SHIP_CONTACT = 2.6;

/** Largest simulation step in seconds of game time. */
export const SIM_STEP = 1 / 120;

/** Drag coefficient of the bare ship (drag acceleration = k * rho * v²). */
export const SHIP_DRAG = 1;
