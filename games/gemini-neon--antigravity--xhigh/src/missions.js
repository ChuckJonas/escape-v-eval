/**
 * Escape-V — Mission Generator, Objective Tracker, and V.E.R.A. Flight AI Chatter.
 *
 * Mission rewards scale strictly with distance, hazard, and sector depth (never ship power).
 * The player always has an active Main Objective plus optional Side Missions cycleable via Tab
 * or selectable from the interactive Targets Map (T).
 */

import { PRNG } from './rng.js';

export const MISSION_TYPES = {
  LAND: 'land',
  ORBIT_SCAN: 'orbit_scan',
  SALVAGE: 'salvage',
  FLYBY: 'flyby',
  JUMP: 'jump',
};

const CARGO_NAMES = [
  'Calibration Core', 'Cryo Med-Pods', 'Gyro Spares', 'Isotope Battery',
  'Nav Ephemeris Tape', 'Hydroponic Seeds', 'Optical Relay', 'Survey Transponder',
  'Pressurized Mail', 'Hull Sealant Crates', 'Telemetry Crystals',
];

function calcDistanceReward(dist, base, mult) {
  const distBonus = Math.min(380, Math.round(dist * 0.065));
  return Math.round((base + distBonus) * mult / 10) * 10;
}

export class MissionManager {
  constructor() {
    this.missions = [];
    this.completedInSector = 0;
    this.totalCompleted = 0;
    this.nextId = 1;
    this.rng = new PRNG(1);
    this.visitedTargets = new Set();
  }

  initSector(system, ship) {
    this.missions = [];
    this.completedInSector = 0;
    this.visitedTargets = new Set();
    if (ship.landedBodyId) this.visitedTargets.add(ship.landedBodyId);
    this.rng = new PRNG((system.seed ^ 0x9e3779b9) >>> 0);

    // 1. Always spawn a clear Main Mission
    const main = this._createMainMission(system, ship, true);
    this.missions.push(main);

    // 2. Spawn 2–3 interesting Side Missions (orbit scan, salvage, flyby, or distant delivery)
    this._populateSideMissions(system, ship);

    return main;
  }

  getMainMission() {
    return this.missions.find((m) => m.isMain && !m.completed) || this.missions[0] || null;
  }

  getActiveMissions() {
    return this.missions.filter((m) => !m.completed);
  }

  _createMainMission(system, ship, isFirstInSector) {
    const id = `m_${this.nextId++}`;

    // Sector 1, first contract: ALWAYS a friendly hop to Cradle Prime's moon Pebble!
    if (system.sectorDepth === 1 && isFirstInSector) {
      const pebble = system.bodyById.get('moon_1_0');
      if (pebble) {
        return {
          id,
          isMain: true,
          type: MISSION_TYPES.LAND,
          title: 'Deliver Calibration Core to Pebble',
          shortTitle: 'Land on Pebble',
          description: 'Lift off and touch down gently on Pebble, Cradle Prime\'s low-G moon.',
          targetId: pebble.id,
          targetName: pebble.name,
          reward: 260,
          bonusTimer: null,
          bonusReward: 0,
          progress: 0,
          duration: 0,
          completed: false,
        };
      }
    }

    // After 2 completed main contracts in a sector, direct the player to the Frontier Jump Gate!
    if (this.completedInSector >= 2) {
      const gate = system.bodyById.get('gate_standard') || system.bodies.find((b) => b.kind === 'gate');
      if (gate) {
        return {
          id,
          isMain: true,
          type: MISSION_TYPES.JUMP,
          title: `Chart Sector ${system.sectorDepth + 1}`,
          shortTitle: `Jump via ${gate.name}`,
          description: `Dock at either Slipstream Gate and engage the jump drive to enter Sector ${system.sectorDepth + 1}.`,
          targetId: gate.id,
          targetName: gate.name,
          reward: Math.round(300 * system.rewardMult / 10) * 10,
          progress: 0,
          duration: 0,
          completed: false,
        };
      }
    }

    // Otherwise choose an engaging landable body we aren't currently sitting on
    const candidates = system.bodies.filter(
      (b) => b.landable && b.kind !== 'gate' && b.id !== ship.landedBodyId && !this.visitedTargets.has(b.id)
    );
    const pool = candidates.length > 0
      ? candidates
      : system.bodies.filter((b) => b.landable && b.kind !== 'gate' && b.id !== ship.landedBodyId);

    // On Sector 1 step 2, favor Vespera or Boreas Dock for great progression
    let target = null;
    if (system.sectorDepth === 1 && this.completedInSector === 1) {
      target = system.bodyById.get('planet_2') || system.bodyById.get('station_3');
    }
    if (!target && pool.length > 0) {
      // Pick by moderate-to-far distance for exciting flight
      pool.sort((a, b) => {
        const da = Math.hypot(a.x - ship.x, a.y - ship.y);
        const db = Math.hypot(b.x - ship.x, b.y - ship.y);
        return da - db;
      });
      const pickIdx = this.completedInSector === 0 ? 0 : Math.min(pool.length - 1, this.rng.int(Math.floor(pool.length / 2), pool.length - 1));
      target = pool[pickIdx];
    }

    if (!target) {
      const gate = system.bodyById.get('gate_standard');
      return {
        id,
        isMain: true,
        type: MISSION_TYPES.JUMP,
        title: `Jump to Sector ${system.sectorDepth + 1}`,
        shortTitle: `Dock at ${gate.name}`,
        description: 'Dock at a Slipstream Gate to jump to the next star system.',
        targetId: gate.id,
        targetName: gate.name,
        reward: Math.round(300 * system.rewardMult / 10) * 10,
        progress: 0,
        duration: 0,
        completed: false,
      };
    }

    const dist = Math.hypot(target.x - ship.x, target.y - ship.y);
    const cargo = this.rng.pick(CARGO_NAMES);
    const gravBonus = target.gravityG > 1.25 ? Math.round((target.gravityG - 1) * 160) : 0;
    const reward = calcDistanceReward(dist, 210 + gravBonus, system.rewardMult);
    const hasExpress = this.completedInSector >= 1 && this.rng.chance(0.45);
    const expressTime = hasExpress ? Math.round(Math.max(35, dist / 46 + 22)) : null;

    return {
      id,
      isMain: true,
      type: MISSION_TYPES.LAND,
      title: `Deliver ${cargo} to ${target.name}`,
      shortTitle: `Land on ${target.name}`,
      description: target.services.fuel
        ? `Touch down on ${target.name} to deliver ${cargo.toLowerCase()}.`
        : `Uninhabited drop on ${target.name} (no fuel station on site — pack extra!).`,
      targetId: target.id,
      targetName: target.name,
      reward,
      bonusTimer: expressTime,
      bonusRemaining: expressTime,
      bonusReward: hasExpress ? Math.round(reward * 0.35 / 10) * 10 : 0,
      progress: 0,
      duration: 0,
      completed: false,
    };
  }

  _populateSideMissions(system, ship) {
    // Side 1: Orbital Telemetry Scan around a planet or gas giant!
    const scanBodies = system.bodies.filter(
      (b) => (b.kind === 'planet' || (b.kind === 'star' && b.starType === 'black_hole')) && b.id !== ship.landedBodyId
    );
    if (scanBodies.length > 0) {
      const sb = this.rng.pick(scanBodies);
      const bandMin = sb.radius + (sb.isGasGiant ? 48 : 34);
      const bandMax = sb.radius + (sb.isGasGiant ? 155 : 115);
      const dist = Math.hypot(sb.x - ship.x, sb.y - ship.y);
      const reward = calcDistanceReward(dist, sb.isGasGiant ? 270 : 210, system.rewardMult);
      this.missions.push({
        id: `m_${this.nextId++}`,
        isMain: false,
        type: MISSION_TYPES.ORBIT_SCAN,
        title: `Orbital Scan: ${sb.name}`,
        shortTitle: `Orbit ${sb.name} (4.5s)`,
        description: `Hold altitude ${Math.round(bandMin - sb.radius)}–${Math.round(bandMax - sb.radius)} m above ${sb.name} for 4.5s.`,
        targetId: sb.id,
        targetName: sb.name,
        bandMin,
        bandMax,
        duration: 4.5,
        progress: 0,
        reward,
        completed: false,
      });
    }

    // Side 2: Drifting Black-Box Salvage Pod!
    const pod = system.derelicts.find((d) => !d.salvaged);
    if (pod) {
      const dist = Math.hypot(pod.x - ship.x, pod.y - ship.y);
      const reward = calcDistanceReward(dist, 240, system.rewardMult);
      this.missions.push({
        id: `m_${this.nextId++}`,
        isMain: false,
        type: MISSION_TYPES.SALVAGE,
        title: `Recover ${pod.name}`,
        shortTitle: `Intercept ${pod.name}`,
        description: `Rendezvous within 68 m of ${pod.name} at <36 m/s relative speed for 2.2s.`,
        targetId: pod.id,
        targetName: pod.name,
        pickupRadius: 68,
        maxRelSpeed: 36,
        duration: 2.2,
        progress: 0,
        reward,
        completed: false,
      });
    }

    // Side 3: High-Speed Slingshot / Corona Survey Flyby (Gas Giant or Inner Scorch/Star)
    const giant = system.bodies.find((b) => b.isGasGiant) || system.stars[0];
    if (giant) {
      const passRadius = giant.kind === 'star' ? giant.heatRadius * 0.92 : giant.radius + 135;
      const dist = Math.hypot(giant.x - ship.x, giant.y - ship.y);
      const reward = calcDistanceReward(dist, 230, system.rewardMult);
      this.missions.push({
        id: `m_${this.nextId++}`,
        isMain: false,
        type: MISSION_TYPES.FLYBY,
        title: `Gravity Flyby: ${giant.name}`,
        shortTitle: `Skim ${giant.name}`,
        description: `Pass within ${Math.round(passRadius - giant.radius)} m of ${giant.name} to capture gravimetric data.`,
        targetId: giant.id,
        targetName: giant.name,
        passRadius,
        duration: 0,
        progress: 0,
        reward,
        completed: false,
      });
    }
  }

  /**
   * Called every sim tick to update timed missions, orbit scans, salvages, flybys, and landings.
   * Returns list of newly completed missions `{ mission, payout, bonusPaid, nextMain }`.
   */
  update(system, ship, dt, landingEvents) {
    const completions = [];
    if (!ship.alive) return completions;

    const landedBodyIds = new Set();
    if (ship.landed && ship.landedBodyId) landedBodyIds.add(ship.landedBodyId);
    for (const ev of landingEvents) {
      if (ev.type === 'landing') landedBodyIds.add(ev.bodyId);
    }

    for (const m of this.missions) {
      if (m.completed) continue;

      if (m.bonusRemaining != null && m.bonusRemaining > 0 && !ship.landed) {
        m.bonusRemaining = Math.max(0, m.bonusRemaining - dt);
      }

      let done = false;

      if (m.type === MISSION_TYPES.LAND) {
        if (landedBodyIds.has(m.targetId)) {
          done = true;
        }
      } else if (m.type === MISSION_TYPES.ORBIT_SCAN) {
        const b = system.bodyById.get(m.targetId);
        if (b && !ship.landed) {
          const d = Math.hypot(ship.x - b.x, ship.y - b.y);
          if (d >= m.bandMin && d <= m.bandMax) {
            m.progress = Math.min(m.duration, m.progress + dt);
            if (m.progress >= m.duration) done = true;
          } else {
            m.progress = Math.max(0, m.progress - dt * 0.35);
          }
        }
      } else if (m.type === MISSION_TYPES.SALVAGE) {
        const pod = system.derelicts.find((p) => p.id === m.targetId);
        if (pod && !pod.salvaged && !ship.landed) {
          const d = Math.hypot(ship.x - pod.x, ship.y - pod.y);
          const relV = Math.hypot(ship.vx - pod.vx, ship.vy - pod.vy);
          if (d <= m.pickupRadius && relV <= m.maxRelSpeed) {
            m.progress = Math.min(m.duration, m.progress + dt);
            if (m.progress >= m.duration) {
              pod.salvaged = true;
              done = true;
            }
          } else {
            m.progress = Math.max(0, m.progress - dt * 0.4);
          }
        }
      } else if (m.type === MISSION_TYPES.FLYBY) {
        const b = system.bodyById.get(m.targetId);
        if (b && !ship.landed) {
          const d = Math.hypot(ship.x - b.x, ship.y - b.y);
          if (d <= m.passRadius) {
            done = true;
          }
        }
      }
      // Note: MISSION_TYPES.JUMP is completed when jumping through any Slipstream Gate!

      if (done) {
        m.completed = true;
        this.totalCompleted++;
        this.visitedTargets.add(m.targetId);
        const bonusPaid = m.bonusRemaining != null && m.bonusRemaining > 0 ? m.bonusReward : 0;
        const payout = m.reward + bonusPaid;

        let nextMain = null;
        if (m.isMain) {
          this.completedInSector++;
          nextMain = this._createMainMission(system, ship, false);
          this.missions.push(nextMain);
        }
        completions.push({ mission: m, payout, bonusPaid, nextMain });
      }
    }

    return completions;
  }

  /**
   * Completes any active Jump mission when the player jumps to a new sector.
   */
  completeJumpMission() {
    let payout = 0;
    for (const m of this.missions) {
      if (!m.completed && m.type === MISSION_TYPES.JUMP) {
        m.completed = true;
        this.totalCompleted++;
        payout += m.reward;
      }
    }
    return payout;
  }
}

/**
 * V.E.R.A. — Vector Estimation & Rescue Assistant (calm, dry-humored shipboard AI).
 * 100% skippable and toggleable in Pause Settings.
 */
export const VERA_LINES = {
  runStart: [
    'V.E.R.A.: Systems nominal on Cradle Prime. Hold SPACE to lift off — arrows steer, ↑/↓ align prograde/retrograde.',
  ],
  firstLiftoff: [
    'V.E.R.A.: Liftoff clean. Watch the cyan path and match your diamond to Pebble\'s ghost ring.',
  ],
  safeLanding: [
    'V.E.R.A.: Textbook touchdown. The landing struts send their thanks.',
    'V.E.R.A.: Smooth contact. Press ENTER if you want station fuel, repairs, or upgrades.',
    'V.E.R.A.: Clean pad arrest. Still got every rivet we launched with.',
    'V.E.R.A.: Nicely parked. Gravity filed a mild complaint.',
  ],
  roughLanding: [
    'V.E.R.A.: Technically a landing. Structurally a disagreement with the ground.',
    'V.E.R.A.: Down in one mostly-connected piece. Recommend a hull check.',
    'V.E.R.A.: Lithobraking works, though the shipyard charges extra for it.',
  ],
  missionComplete: [
    'V.E.R.A.: Contract logged and credits wired. Next waypoint locked.',
    'V.E.R.A.: Delivery confirmed. Dispatch is pleased — rare for them.',
    'V.E.R.A.: Telemetry uploaded. Account balance looking healthier.',
  ],
  slingshot: [
    'V.E.R.A.: Clean gravity assist! Isaac Newton sends his regards.',
    'V.E.R.A.: Free delta-v harvested from orbital momentum. Savvy flying.',
  ],
  booster: [
    'V.E.R.A.: Slipstream ring engaged — velocity surge + capacitor fuel trickle.',
  ],
  lowFuel: [
    'V.E.R.A.: Fuel below 18%. Remember: gravity is free, thrust isn\'t.',
  ],
  emptyFuel: [
    'V.E.R.A.: Tanks dry. Cold-gas RCS remains active — coast to a pad or call the Rescue Tug.',
  ],
  heatWarn: [
    'V.E.R.A.: Hull thermal load rising. Pull clear of the stellar corona.',
  ],
  radWarn: [
    'V.E.R.A.: High radiation flux detected. Time your crossing or install shielding.',
  ],
  sectorBinary: [
    'V.E.R.A.: Binary star system confirmed. Both suns pull simultaneously — watch your curves.',
  ],
  sectorPulsar: [
    'V.E.R.A.: Magnetar pulsar ahead. Slip between the sweeping radiation beams.',
  ],
  sectorBlackHole: [
    'V.E.R.A.: Singularity detected. Stay outside the event horizon — tremendous slingshots available.',
  ],
  sectorNew: [
    'V.E.R.A.: Slipstream exit clean. Fresh star system charted — higher bounties active.',
  ],
  rescueTug: [
    'V.E.R.A.: Salvage tug dropped us at the nearest pad. Expensive ride, still breathing.',
  ],
};

export function pickVeraLine(key) {
  const arr = VERA_LINES[key];
  if (!arr || arr.length === 0) return '';
  return arr[Math.floor(Math.random() * arr.length)];
}
