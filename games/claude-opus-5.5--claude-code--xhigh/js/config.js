/* Escape-V — tuning constants. Every number that shapes the feel of the game
 * lives here so it can be balanced in one place (DESIGN.md quotes them). */
(function (EV) {
  'use strict';

  EV.CFG = {
    // ---- simulation ----
    H: 1 / 60,                 // fixed physics step, seconds of game time
    G: 6.674e-11,              // only used to show masses in kg (mu = G*M)
    MAX_FRAME_DT: 0.1,         // real seconds a single frame may advance (tab stalls)
    SOI_CORE: 0.75,            // tidal shielding is full inside 75% of a sphere of influence

    // ---- time warp (hold W) ----
    WARP: {
      levels: [1, 2, 4, 8, 16],
      stepTime: 0.3,           // real seconds per warp level while W is held
      capImpact: 2,            // max warp when an impact is less than 20 s away
      capLow: 4,               // max warp below 1.5 radii altitude
      capSoi: 8,               // max warp inside a sphere of influence
      capDeep: 16,             // max warp in open space
    },

    // ---- ship (masses in tonnes, forces in kN, so kN/t = m/s^2) ----
    SHIP: {
      dryMass: 6.0,
      fuelCap: 4.0,
      thrust: 240,             // kN at 100% power
      ve: 600,                 // exhaust velocity m/s (rocket equation)
      powerRamp: 0.6,          // seconds from 0% to 100% engine power
      rcsAccel: 5.0,           // rad/s^2 of RCS angular acceleration
      stabDelay: 0.2,          // s after the turn keys are released
      hull: 100,
      contact: 6.0,            // distance from ship centre to landing-leg feet (m)
      length: 12,
      width: 5,
    },

    // ---- landing (relative speed to the surface) ----
    LANDING: {
      safeSpeed: 6,            // m/s
      safeTilt: 20,            // degrees from the local vertical
      fatalSpeed: 16,          // m/s, destroyed above this regardless of hull
      damagePerMs: 7,          // hull per m/s above safeSpeed
      damagePerDeg: 0.6,       // hull per degree above safeTilt
      siteRadius: 45,          // m along the surface counts as "at" a pad or site
    },

    // ---- trajectory prediction ----
    PRED: {
      horizon: 150,            // seconds ahead
      horizonScanner: 360,     // with the long-range scanner upgrade
      budget: 12000,           // max integration steps per frame
      imminent: 8,             // s: an unsafe impact turns into a warning
      closeView: 14,           // s: impact this close pulls the camera in
    },

    // ---- camera ----
    CAMERA: {
      shipPx: 64,              // ship length in CSS px at full zoom-in (desktop)
      shipPxPhone: 48,
      margin: 0.72,            // fraction of the view the framed things may use
      tau: 0.45,               // seconds of zoom smoothing
      userZoomRate: 1.9,       // zoom factor per second while -/= is held
      insetShipPx: 14,         // show the close-view inset below this ship size
    },

    // ---- hazards ----
    HAZARD: {
      heatDps: 22,             // hull/s at twice the safe heat flux
      heatMaxDps: 70,
      radBeamDps: 40,          // pulsar beam
      radBeltDps: 7,           // gas giant radiation belt
      shieldFactor: 0.25,      // damage multiplier with the matching shield
      debrisDamage: 3.0,       // hull per m/s of relative speed hitting debris
    },

    // ---- economy ----
    ECON: {
      startMoney: 120,
      fuelPrice: 14,           // credits per tonne at home; rises with depth
      repairPrice: 2.0,        // credits per hull point
      sellFactor: 0.5,         // upgrades sell back for half
      droneBase: 90,           // emergency fuel drone call
      droneFuel: 1.2,          // tonnes delivered by the drone
      surveyBonus: 30,         // first landing on an uncharted body
    },

    // ---- interstellar travel ----
    STELLAR: {
      jumpRange: 2.7,          // ly: systems you can cruise to
      vinfBase: 40,            // required escape excess speed: base + perLy * distance
      vinfPerLy: 35,
      coneDeg: 32,             // escape direction must be within this of the target star
      countdown: 3,            // seconds with the conditions held before the cruise
      lostFactor: 3.2,         // beyond this * system radius without a cruise the ship is lost
    },
  };
})(window.EV = window.EV || {});
