// Tunable constants. Distances are metres, times are seconds.
export const TICK = 1 / 120;          // fixed control/simulation tick
export const SHIP_R = 4;              // collision radius; also the height of the hull centre when landed
export const WARP_NEAR = 5;           // time warp inside a planet's or moon's sphere of influence
export const WARP_DEEP = 10;          // time warp in open space
export const SPOOL_UP = 0.45;          // s from idle to full engine power
export const SPOOL_DOWN = 0.1;
export const STAB_DELAY = 0.12;       // s after releasing the turn keys before the stabilizer acts
export const SAFE_TILT = 30 * Math.PI / 180;
export const CRASH_RATIO = 2.4;       // fatal touchdown speed = safe speed × this
export const RENDEZVOUS_DIST = 90;
export const RENDEZVOUS_SPEED = 18;
export const JUMP_CHARGE = 3;         // s
export const JUMP_FUEL = 180;
export const SAVE_KEY = 'escape-v:v1';

export const COLORS = {
  bg: '#070b14', ink: '#e8e0c8', dim: '#7d8798', faint: '#2a3448',
  amber: '#ffb454', teal: '#5fd6c4', red: '#ff5d5d', green: '#8fe388', violet: '#b79cff', blue: '#6fb1ff',
};
