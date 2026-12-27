/**
 * Core game constants, balance numbers, and color/visual tokens for Escape-V.
 * All physics constants use consistent simulation units (u for distance, s for time).
 */

export const FIXED_DT = 1 / 60;
export const MAX_ACCUM_REAL_DT = 0.1;
export const TIME_WARP_FACTOR = 5;

export const GRAVITY_SOFTEN_FRAC = 0.25;
export const PREDICTION_STEPS_BASE = 3000; // 50s at 1/60s
export const PREDICTION_STEPS_SCANNER = 4800; // 80s with Scanner Mk II
export const PREDICTION_STEP_STRIDE = 2; // Sample curve vertices every 2 steps (1/30s)

export const SHIP_BASE = {
  collisionRadius: 9,
  landOffset: 9.5,
  thrustAccel: 195,
  rcsAccel: 6.4,
  stabilizerAccel: 7.2,
  stabilizerDelay: 0.08,
  stabilizerStopEpsilon: 0.03,
  progradeGainP: 5.8,
  progradeGainD: 3.1,
  maxManualSpin: 8.5,
  engineRampUpTime: 0.32,
  fuelBurnRate: 4.2, // units/s at 100% throttle
  maxFuel: 100,
  maxHull: 100,
  safeLandingSpeed: 52,
  riskyLandingSpeed: 94,
  safeTiltRad: 0.62, // ~35.5 deg
  riskyTiltRad: 1.05, // ~60 deg
  imminentImpactTime: 8.0, // seconds before impact when risky/fatal becomes an active warning
  emergencyFuelGrant: 24,
  emergencyRescueCost: 120,
};

export const VIEW_CONFIG = {
  minZoom: 0.03,
  maxZoom: 2.6,
  closeInsetThreshold: 0.45,
  zoomSmoothRate: 6.5,
  cameraSmoothRate: 8.5,
  landedZoom: 1.15,
  approachZoom: 0.72,
  systemMarginFactor: 0.41,
  manualZoomSpeed: 1.55, // exponential factor per second holding - or =
};

export const COLORS = {
  bgDeep: '#060a11',
  bgGrid: 'rgba(110, 148, 185, 0.07)',
  bgOrbitRing: 'rgba(130, 168, 204, 0.14)',
  textPrimary: '#e7eef6',
  textSecondary: '#8ea5bc',
  textMuted: '#566b80',
  accentCyan: '#58ccff',
  accentGold: '#f2b84b',
  accentMint: '#42e3b4',
  accentRed: '#ff5d6c',
  accentAmber: '#ffaa3b',
  primaryPath: 'rgba(88, 204, 255, 0.78)',
  secondaryPath: 'rgba(66, 227, 180, 0.88)',
  cpaLine: 'rgba(242, 184, 75, 0.65)',
  flameCore: '#fff6d6',
  flameOuter: '#ff822e',
  rcsGas: '#bdeaff',
  soiRing: 'rgba(66, 227, 180, 0.22)',
  escapeRing: 'rgba(242, 184, 75, 0.25)',
};

export const SYSTEM_ARCHETYPES = {
  STANDARD: 'standard',
  BINARY: 'binary',
  SCORCHED: 'scorched',
  MAGNETAR: 'magnetar',
  DEBRIS: 'debris',
  SINGULARITY: 'singularity',
};

export const BODY_KIND = {
  STAR: 'star',
  BLACK_HOLE: 'black_hole',
  PLANET: 'planet',
  GAS_GIANT: 'gas_giant',
  MOON: 'moon',
  STATION: 'station',
};

export const STORAGE_KEYS = {
  bestScore: 'escape_v_best_score_v1',
  soundEnabled: 'escape_v_sound_enabled_v1',
  autoSkipStory: 'escape_v_auto_skip_story_v1',
  touchMode: 'escape_v_touch_mode_v1',
};
