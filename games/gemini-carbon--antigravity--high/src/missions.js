/**
 * Escape-V — Procedural Missions, Side Contracts, Salvage Discoveries & Radio Dispatch
 *
 * Guarantees:
 * - The player ALWAYS has an active main objective; when completed, the next one is generated.
 * - Rewards grow with flight distance, gravity/hazard risk, and sector depth.
 * - Score equals cumulative money earned from missions (never reduced by spending).
 * - All dialogue/comms appear low on the screen, never block flight, and can be skipped anytime.
 */

import { BODY_STRIDE } from './ephemeris.js';
import { createRng, dist2, hypot2, formatDistance, TAU } from './math.js';

const DISPATCH_LINES = {
  start: [
    { speaker: 'M.A.R.V. // TELEMETRY', text: 'Systems green on Vespera Pad. Hold SPACE to lift off; follow the cyan arc to Selene.' },
    { speaker: 'GUILD DISPATCH 142.8', text: 'Welcome to the Drift, courier. First calibration run is loaded into your nav computer.' },
  ],
  landedSafe: [
    { speaker: 'M.A.R.V. // TELEMETRY', text: 'Strut compression nominal. Press ENTER if you want fuel, hull work, or shipyard kit.' },
    { speaker: 'PAD CONTROL', text: 'Butter-smooth touchdown, Dart. Chocks engaged—depot line is open.' },
    { speaker: 'M.A.R.V. // TELEMETRY', text: 'Textbook landing. Not a single rivet popped.' },
  ],
  landedRough: [
    { speaker: 'M.A.R.V. // TELEMETRY', text: 'Landing gear absorbed the hit, mostly. Might want a hull patch before the next burn.' },
    { speaker: 'PAD MECHANIC', text: 'Any landing you walk away from! Though your struts look a centimeter shorter.' },
  ],
  missionDone: [
    { speaker: 'MERIDIAN PAYROLL', text: 'Telemetry verified. Credits wired to your transponder; next contract is live.' },
    { speaker: 'OUTPOST OPERATOR', text: 'Right on schedule! Thought gravity would eat you on that approach. New job posted.' },
    { speaker: 'CARTOGRAPHY CORPS', text: 'Clean data packet received. Uploading your next flight vector now.' },
  ],
  jumpArrival: [
    { speaker: 'M.A.R.V. // ASTROGATION', text: 'Heliopause crossed. Local ephemeris locked—watch the gravity wells out here.' },
    { speaker: 'DEEP RELAY BUOY', text: 'Automated handshake: Welcome to frontier space. Signal latency 14.2 light-years.' },
  ],
  salvageFound: [
    { speaker: 'BLACK-BOX LOG #409', text: 'Recovered probe memory: "Note to future pilots—never eyeball periapsis around twin suns."' },
    { speaker: 'BLACK-BOX LOG #118', text: 'Ancient survey cache secured. Isotope batteries still hold trade value!' },
    { speaker: 'BLACK-BOX LOG #772', text: 'Flight recorder recovered: "Slingshot worked TOO well. Leaving my spare boots in orbit."' },
  ],
  rescuePod: [
    { speaker: 'RESCUED PROSPECTOR', text: 'You actually matched my orbit! Take my hazard stipend—just drop me at the next pad.' },
    { speaker: 'STRANDED SURVEYOR', text: 'Thruster valve froze three orbits ago. Best flying I have ever seen, courier!' },
  ],
  lowFuel: [
    { speaker: 'M.A.R.V. // WARNING', text: 'Main tank dry! Running on 17% cold-gas vapor reserve—coast smart or let solar trickle charge.' },
  ],
};

export class MissionManager {
  constructor(runSeed) {
    this.rng = createRng((runSeed ^ 0x51edcafe) >>> 0);
    this.missions = []; // Active contracts in current system ([0] is always Main Mission, [1..] Side)
    this.completedInSystem = 0;
    this.totalCompleted = 0;
    this.nextId = 1;

    // Active target selection:
    // { kind: 'mission', missionId } | { kind: 'body', bodyIndex } | { kind: 'jump', gateId }
    this.activeTarget = null;
  }

  pickLine(category) {
    const arr = DISPATCH_LINES[category] || DISPATCH_LINES.missionDone;
    return this.rng.pick(arr);
  }

  /**
   * Populate main objective + optional side missions & orbital discoveries when entering a system.
   */
  populateForSystem(game, isRunStart = false) {
    const { system } = game;
    this.missions = [];
    this.completedInSystem = 0;

    // Spawn 1 orbiting salvage beacon + optional stranded rescue pod in system.bodies if not yet added
    if (!system._encountersSpawned) {
      system._encountersSpawned = true;
      this._spawnSystemEncounters(system);
    }

    // 1. Generate Primary Objective
    const mainMission = isRunStart
      ? this._createStarterMission(game)
      : this._generateContract(game, true);
    this.missions.push(mainMission);

    // 2. Generate 2 Side Missions (orbital survey, pod rescue, high-G delivery, or outward jump)
    const usedBodyTargets = new Set([mainMission.targetBodyIndex]);
    for (let s = 0; s < 2; s++) {
      const side = this._generateContract(game, false, usedBodyTargets);
      if (side) {
        this.missions.push(side);
        if (side.targetBodyIndex >= 0) usedBodyTargets.add(side.targetBodyIndex);
      }
    }

    this.activeTarget = { kind: 'mission', missionId: mainMission.id };
  }

  _spawnSystemEncounters(system) {
    const planets = system.bodies
      .map((b, idx) => ({ b, idx }))
      .filter((x) => x.b.kind === 'planet');
    if (planets.length === 0) return;

    // 1. Derelict Black-Box Salvage Beacon in a mid-outer heliocentric or planetary orbit
    const hostA = planets[Math.min(planets.length - 1, this.rng.int(1, planets.length - 1))];
    const salvageOrbitR = hostA.b.radius * 2.1;
    system.bodies.push({
      id: `${system.key}_salvage_0`,
      name: 'Derelict Black-Box',
      kind: 'salvage',
      landable: false,
      collidable: false,
      isSolid: false,
      collected: false,
      hiddenSignal: true,
      discovered: false,
      reward: Math.round((220 + system.depth * 105) / 10) * 10,
      parentIndex: hostA.idx,
      radius: 16,
      mu: 0,
      soiRadius: 0,
      color: '#38bdf8',
      accent: '#e0f2fe',
      orbit: {
        a: salvageOrbitR,
        e: 0.06,
        n: Math.sqrt(hostA.b.mu / Math.pow(salvageOrbitR, 3)),
        phase0: this.rng.range(0, TAU),
        argPeri: this.rng.range(0, TAU),
        dir: 1,
      },
    });

    // 2. Stranded Rescue Pod around an inner or outer planet (depth >= 0)
    const hostB = planets[this.rng.int(0, planets.length - 1)];
    const podOrbitR = hostB.b.radius * 1.78;
    system.bodies.push({
      id: `${system.key}_pod_0`,
      name: 'Distress Pod K-7',
      kind: 'pod',
      landable: false,
      collidable: false,
      isSolid: false,
      rescued: false,
      parentIndex: hostB.idx,
      radius: 14,
      mu: 0,
      soiRadius: 0,
      color: '#fb923c',
      accent: '#fef08a',
      orbit: {
        a: podOrbitR,
        e: 0.04,
        n: Math.sqrt(hostB.b.mu / Math.pow(podOrbitR, 3)),
        phase0: this.rng.range(0, TAU),
        argPeri: 0,
        dir: 1,
      },
    });
  }

  _createStarterMission(game) {
    const { system, ephem, tick, ship } = game;
    // Prefer Selene (Vespera's moon) or neighboring inner planet Cinder for an inviting first hop!
    let targetIdx = system.bodies.findIndex((b) => b.name === 'Selene');
    if (targetIdx < 0) {
      targetIdx = system.bodies.findIndex((b, idx) => b.landable && idx !== ship.landedBodyIndex);
    }
    const tBody = system.bodies[targetIdx];
    const dist = this._measureDistToBody(system, ephem, tick, ship, targetIdx);

    return {
      id: `m_${this.nextId++}`,
      isMain: true,
      type: 'land',
      title: `Calibration Run to ${tBody.name}`,
      subtitle: `Land gently on ${tBody.name} (${tBody.biomeLabel})`,
      targetBodyIndex: targetIdx,
      targetJumpGateId: null,
      reward: 240,
      bonusClean: 50,
      riskLabel: 'LOW RISK',
      createdDist: dist,
      progress: 0,
      requiredTime: 0,
    };
  }

  _generateContract(game, isMain, excludeBodies = new Set()) {
    const { system, ephem, tick, ship } = game;
    const depthMult = 1 + system.depth * 0.36;

    // After 2+ completed missions in this system, Main Mission encourages outward star-system exploration!
    if (isMain && this.completedInSystem >= 2 && system.jumpGates.length > 0) {
      // Pick an outward jump gate (higher or equal depth)
      const outward = [...system.jumpGates].sort((a, b) => b.depth - a.depth);
      const gate = outward[0];
      const dist = hypot2(gate.x - ship.x, gate.y - ship.y);
      const reward = Math.round(((460 + gate.depth * 170) * depthMult) / 10) * 10;
      return {
        id: `m_${this.nextId++}`,
        isMain: true,
        type: 'jump',
        title: `Escape-V Jump to ${gate.targetName}`,
        subtitle: `Fly through ${gate.targetName} Departure Gate (Depth ${gate.depth})`,
        targetBodyIndex: -1,
        targetJumpGateId: gate.id,
        targetSystemKey: gate.targetKey,
        reward,
        bonusClean: 0,
        riskLabel: gate.depth > system.depth ? 'FRONTIER JUMP' : 'SECTOR JUMP',
        createdDist: dist,
        progress: 0,
        requiredTime: 0,
      };
    }

    // Check if unrescued Distress Pod is available for a side rescue mission
    const podIdx = system.bodies.findIndex(
      (b, idx) => b.kind === 'pod' && !b.rescued && !excludeBodies.has(idx)
    );
    if (!isMain && podIdx >= 0 && !this.missions.some((m) => m.type === 'rescue')) {
      const pod = system.bodies[podIdx];
      const dist = this._measureDistToBody(system, ephem, tick, ship, podIdx);
      const reward = Math.round(((340 + dist * 0.012) * depthMult) / 10) * 10;
      return {
        id: `m_${this.nextId++}`,
        isMain: false,
        type: 'rescue',
        title: `Rescue ${pod.name}`,
        subtitle: `Match orbit within 70 m at < 40 m/s`,
        targetBodyIndex: podIdx,
        targetJumpGateId: null,
        reward,
        bonusClean: 0,
        riskLabel: 'ORBITAL RENDEZVOUS',
        createdDist: dist,
        progress: 0,
        requiredTime: 0,
      };
    }

    // Pick a landable body not currently landed on
    const candidates = system.bodies
      .map((b, idx) => ({ b, idx }))
      .filter(
        (x) =>
          x.b.landable &&
          x.idx !== ship.landedBodyIndex &&
          (!excludeBodies.has(x.idx) || system.bodies.length < 4)
      );

    if (candidates.length === 0) return null;
    const chosen = this.rng.pick(candidates);
    const tBody = chosen.b;
    const dist = this._measureDistToBody(system, ephem, tick, ship, chosen.idx);

    // Compute risk multiplier from gravity, solar proximity, and radiation belts
    let riskScore = 1.0;
    let riskLabel = 'STANDARD';
    if (tBody.surfGrav >= 45) {
      riskScore += 0.45;
      riskLabel = 'HIGH GRAVITY';
    }
    if (tBody.orbit && tBody.parentIndex <= 0 && tBody.orbit.a < 4200) {
      riskScore += 0.3;
      riskLabel = 'SOLAR HEAT';
    }
    if (tBody.radBeltOuter > 0 || (tBody.parentIndex >= 0 && system.bodies[tBody.parentIndex].radBeltOuter > 0)) {
      riskScore += 0.4;
      riskLabel = 'RADIATION ZONE';
    }

    // Decide contract type: Landing Delivery vs Low-Orbit Telemetry Survey vs Slingshot Flyby
    const roll = this.rng.next();
    if (roll < 0.62 || (isMain && this.completedInSystem === 0)) {
      const basePay = 210 + dist * 0.015;
      const reward = Math.round((basePay * riskScore * depthMult) / 10) * 10;
      return {
        id: `m_${this.nextId++}`,
        isMain,
        type: 'land',
        title: `${isMain ? 'Courier Drop' : 'Supply Run'}: ${tBody.name}`,
        subtitle: `Land on ${tBody.name} (${Math.round(tBody.surfGrav)} m/s² gravity)`,
        targetBodyIndex: chosen.idx,
        targetJumpGateId: null,
        reward,
        bonusClean: Math.round((reward * 0.2) / 10) * 10,
        riskLabel,
        createdDist: dist,
        progress: 0,
        requiredTime: 0,
      };
    } else if (roll < 0.86) {
      const surveyAlt = Math.round(Math.max(220, tBody.radius * 0.72));
      const basePay = 240 + dist * 0.014;
      const reward = Math.round((basePay * riskScore * depthMult) / 10) * 10;
      return {
        id: `m_${this.nextId++}`,
        isMain,
        type: 'orbit_survey',
        title: `Orbital Scan: ${tBody.name}`,
        subtitle: `Fly below ${surveyAlt} m altitude around ${tBody.name} for 4s`,
        targetBodyIndex: chosen.idx,
        targetJumpGateId: null,
        surveyAlt,
        reward,
        bonusClean: 0,
        riskLabel: riskLabel === 'STANDARD' ? 'LOW ORBIT' : riskLabel,
        createdDist: dist,
        progress: 0,
        requiredTime: 4.0,
      };
    } else {
      // Slingshot / High-Speed Flyby around heaviest planet
      const heavy = candidates.reduce((best, cur) => (cur.b.mu > best.b.mu ? cur : best), chosen);
      const reqSpeed = Math.round(Math.max(175, Math.sqrt((2 * heavy.b.mu) / (heavy.b.radius * 1.45))));
      const passAlt = Math.round(heavy.b.radius * 1.15);
      const hDist = this._measureDistToBody(system, ephem, tick, ship, heavy.idx);
      const reward = Math.round(((280 + hDist * 0.015) * depthMult) / 10) * 10;
      return {
        id: `m_${this.nextId++}`,
        isMain,
        type: 'slingshot',
        title: `Slingshot Pass: ${heavy.b.name}`,
        subtitle: `Whip past ${heavy.b.name} (< ${passAlt} m alt) at ${reqSpeed}+ m/s`,
        targetBodyIndex: heavy.idx,
        targetJumpGateId: null,
        surveyAlt: passAlt,
        reqSpeed,
        reward,
        bonusClean: 0,
        riskLabel: 'GRAVITY ASSIST',
        createdDist: hDist,
        progress: 0,
        requiredTime: 0,
      };
    }
  }

  _measureDistToBody(system, ephem, tick, ship, bodyIdx) {
    const base = ephem.getTickOffset(system, tick);
    const bx = ephem.data[base + bodyIdx * BODY_STRIDE];
    const by = ephem.data[base + bodyIdx * BODY_STRIDE + 1];
    return Math.max(0, dist2(ship.x, ship.y, bx, by) - system.bodies[bodyIdx].radius);
  }

  /**
   * Step through missions with Tab! Always selects a valid mission.
   */
  cycleNextMission() {
    if (this.missions.length === 0) return null;
    let curIdx = -1;
    if (this.activeTarget && this.activeTarget.kind === 'mission') {
      curIdx = this.missions.findIndex((m) => m.id === this.activeTarget.missionId);
    }
    const nextIdx = (curIdx + 1) % this.missions.length;
    const nextMission = this.missions[nextIdx];
    this.activeTarget = { kind: 'mission', missionId: nextMission.id };
    return nextMission;
  }

  getActiveMission() {
    if (this.activeTarget && this.activeTarget.kind === 'mission') {
      const found = this.missions.find((m) => m.id === this.activeTarget.missionId);
      if (found) return found;
    }
    return this.missions[0] || null;
  }

  /**
   * Resolve current target's world coordinates, velocity, name, distance, and approach speed!
   * Guarantees the player ALWAYS has a resolved target.
   */
  resolveTargetTelemetry(game, interpData = null) {
    const { system, ephem, tick, ship } = game;
    if (!this.activeTarget && this.missions.length > 0) {
      this.activeTarget = { kind: 'mission', missionId: this.missions[0].id };
    }

    let bodyIdx = -1;
    let gate = null;
    let label = '';
    let sublabel = '';
    let mission = null;

    if (this.activeTarget) {
      if (this.activeTarget.kind === 'mission') {
        mission = this.missions.find((m) => m.id === this.activeTarget.missionId) || this.missions[0];
        if (mission) {
          label = mission.title;
          sublabel = `${mission.subtitle} · +₡${mission.reward}`;
          if (mission.targetBodyIndex >= 0) {
            bodyIdx = mission.targetBodyIndex;
          } else if (mission.targetJumpGateId) {
            gate = system.jumpGates.find((g) => g.id === mission.targetJumpGateId) || system.jumpGates[0];
          }
        }
      } else if (this.activeTarget.kind === 'body') {
        bodyIdx = this.activeTarget.bodyIndex;
        const b = system.bodies[bodyIdx];
        if (b) {
          label = b.name;
          sublabel = b.landable
            ? `${b.stationName} · ${b.hasUpgrades ? 'Fuel, Repair, Upgrades' : 'Fuel, Repair'}`
            : b.kind === 'salvage'
              ? `Salvage Signal · +₡${b.reward}`
              : b.name;
        }
      } else if (this.activeTarget.kind === 'jump') {
        gate = system.jumpGates.find((g) => g.id === this.activeTarget.gateId) || system.jumpGates[0];
        if (gate) {
          label = `Jump -> ${gate.targetName}`;
          sublabel = `${gate.archetype} · ${gate.lyDist.toFixed(1)} LY · ${gate.hazardSummary}`;
        }
      }
    }

    // Fallback safety: if target vanished, fall back to primary mission
    if (bodyIdx < 0 && !gate && this.missions.length > 0) {
      mission = this.missions[0];
      this.activeTarget = { kind: 'mission', missionId: mission.id };
      label = mission.title;
      sublabel = `${mission.subtitle} · +₡${mission.reward}`;
      bodyIdx = mission.targetBodyIndex;
      if (mission.targetJumpGateId) {
        gate = system.jumpGates.find((g) => g.id === mission.targetJumpGateId) || system.jumpGates[0];
      }
    }

    let tx = 0;
    let ty = 0;
    let tvx = 0;
    let tvy = 0;
    let radius = 0;
    let targetName = label;

    if (bodyIdx >= 0 && system.bodies[bodyIdx]) {
      const b = system.bodies[bodyIdx];
      targetName = b.name;
      radius = b.radius;
      if (interpData) {
        const off = bodyIdx * BODY_STRIDE;
        tx = interpData[off];
        ty = interpData[off + 1];
        tvx = interpData[off + 2];
        tvy = interpData[off + 3];
      } else {
        const base = ephem.getTickOffset(system, tick);
        const off = base + bodyIdx * BODY_STRIDE;
        tx = ephem.data[off];
        ty = ephem.data[off + 1];
        tvx = ephem.data[off + 2];
        tvy = ephem.data[off + 3];
      }
    } else if (gate) {
      targetName = `${gate.targetName} [JUMP]`;
      tx = gate.x;
      ty = gate.y;
      radius = 120;
    }

    const dx = tx - ship.x;
    const dy = ty - ship.y;
    const centerDist = hypot2(dx, dy);
    const surfaceDist = Math.max(0, centerDist - radius);
    // Closing speed: positive when approaching target, negative when receding
    const closingSpeed =
      centerDist > 1
        ? -((dx * (tvx - ship.vx) + dy * (tvy - ship.vy)) / centerDist)
        : 0;

    return {
      type: bodyIdx >= 0 ? 'body' : 'point',
      bodyIndex: bodyIdx,
      gate,
      mission,
      targetName,
      objectiveTitle: label,
      objectiveSub: sublabel,
      x: tx,
      y: ty,
      vx: tvx,
      vy: tvy,
      radius,
      distance: surfaceDist,
      centerDist,
      closingSpeed,
    };
  }

  /**
   * Check continuous in-flight mission conditions (orbital survey, slingshot, rescue pod, salvage, jump)
   */
  updateInFlight(game, dt) {
    const { system, ephem, tick, ship, stats } = game;
    if (ship.destroyed) return;

    const base = ephem.getTickOffset(system, tick);
    const data = ephem.data;

    // 1. Check orbiting Salvage Black-Box & Rescue Pod pickups
    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      if (b.kind === 'salvage' && !b.collected) {
        const off = base + i * BODY_STRIDE;
        const d = hypot2(ship.x - data[off], ship.y - data[off + 1]);
        if (!b.discovered && (stats.revealSalvage || d < 1500)) {
          b.discovered = true;
        }
        if (d < 85) {
          b.collected = true;
          this._awardMissionMoney(game, b.reward);
          if (game.onDiscovery) {
            game.onDiscovery(`Black-Box Recovered (+₡${b.reward})`, this.pickLine('salvageFound'));
          }
          if (this.activeTarget && this.activeTarget.kind === 'body' && this.activeTarget.bodyIndex === i) {
            this._advanceTargetAfterCompletion(game, null);
          }
        }
      } else if (b.kind === 'pod' && !b.rescued) {
        const off = base + i * BODY_STRIDE;
        const d = hypot2(ship.x - data[off], ship.y - data[off + 1]);
        const relV = hypot2(ship.vx - data[off + 2], ship.vy - data[off + 3]);
        if (d < 72 && relV < 42) {
          b.rescued = true;
          const rescueM = this.missions.find((m) => m.type === 'rescue' && m.targetBodyIndex === i);
          if (rescueM) {
            this._completeMission(game, rescueM, 0, 'rescuePod');
          } else {
            const bonus = 300 + system.depth * 90;
            this._awardMissionMoney(game, bonus);
            if (game.onDiscovery) {
              game.onDiscovery(`Distress Pod Rescued (+₡${bonus})`, this.pickLine('rescuePod'));
            }
          }
        }
      }
    }

    // 2. Check active Orbital Survey & Slingshot missions
    for (let mIdx = this.missions.length - 1; mIdx >= 0; mIdx--) {
      const m = this.missions[mIdx];
      if (m.targetBodyIndex < 0 || m.targetBodyIndex >= system.bodies.length) continue;
      const b = system.bodies[m.targetBodyIndex];
      if (!b) continue;
      const off = base + m.targetBodyIndex * BODY_STRIDE;
      const alt = hypot2(ship.x - data[off], ship.y - data[off + 1]) - b.radius;
      const relV = hypot2(ship.vx - data[off + 2], ship.vy - data[off + 3]);

      if (m.type === 'orbit_survey' && !ship.landed) {
        if (alt > 0 && alt <= m.surveyAlt) {
          m.progress += dt;
          if (m.progress >= m.requiredTime) {
            this._completeMission(game, m, 0, 'missionDone');
          }
        }
      } else if (m.type === 'slingshot' && !ship.landed) {
        if (alt > 0 && alt <= m.surveyAlt && relV >= m.reqSpeed) {
          this._completeMission(game, m, 0, 'missionDone');
        }
      }
    }

    // 3. Check Interstellar Jump Gate / Heliopause Escape-V Crossing!
    if (!ship.landed) {
      const rFromCenter = hypot2(ship.x, ship.y);
      const radialOutV = rFromCenter > 1 ? (ship.x * ship.vx + ship.y * ship.vy) / rFromCenter : 0;

      // Check proximity to any Jump Gate Buoy when moving outward
      for (const gate of system.jumpGates) {
        const dGate = hypot2(ship.x - gate.x, ship.y - gate.y);
        if (dGate < gate.triggerRadius && radialOutV > 22) {
          if (game.onTriggerInterstellarJump) {
            game.onTriggerInterstellarJump(gate);
          }
          return;
        }
      }

      // Or pure Heliopause Escape-V crossing anywhere outside heliopauseRadius moving outward!
      if (rFromCenter > system.heliopauseRadius && radialOutV > 30 && system.jumpGates.length > 0) {
        const shipBearing = Math.atan2(ship.y, ship.x);
        // Jump toward the neighboring star system aligned closest with our escape vector
        let bestGate = system.jumpGates[0];
        let bestDiff = Infinity;
        for (const g of system.jumpGates) {
          let diff = Math.abs(((shipBearing - g.bearing + Math.PI * 3) % TAU) - Math.PI);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestGate = g;
          }
        }
        if (game.onTriggerInterstellarJump) {
          game.onTriggerInterstellarJump(bestGate);
        }
      }
    }
  }

  /**
   * Called when ship lands safely or roughly on `bodyIndex`.
   */
  handleLanding(game, bodyIndex, impactResult) {
    // Check if any landing mission targets this body
    const matching = this.missions.filter(
      (m) => m.type === 'land' && m.targetBodyIndex === bodyIndex
    );
    for (const m of matching) {
      const bonus = impactResult.severity === 'SAFE' ? m.bonusClean || 0 : 0;
      this._completeMission(game, m, bonus, 'missionDone');
    }

    // If the player manually targeted this planet/moon in T map, reaching it advances target to next mission!
    if (
      this.activeTarget &&
      this.activeTarget.kind === 'body' &&
      this.activeTarget.bodyIndex === bodyIndex
    ) {
      this._advanceTargetAfterCompletion(game, null);
    }
  }

  /**
   * Called when arriving in a new star system via Jump Gate / Heliopause Escape-V.
   */
  handleSystemJumpCompleted(game, destinationKey) {
    const jumpMissions = this.missions.filter(
      (m) => m.type === 'jump' && m.targetSystemKey === destinationKey
    );
    for (const m of jumpMissions) {
      this._awardMissionMoney(game, m.reward);
      this.totalCompleted += 1;
    }
    this.populateForSystem(game, false);
  }

  _awardMissionMoney(game, amount) {
    if (amount <= 0) return;
    game.ship.money += amount;
    game.ship.score += amount; // Score is cumulative money earned from missions!
    if (game.ship.score > game.bestScore) {
      game.bestScore = game.ship.score;
      game.saveBestScore();
    }
  }

  _completeMission(game, mission, bonus, lineCategory) {
    const idx = this.missions.findIndex((m) => m.id === mission.id);
    if (idx < 0) return;
    this.missions.splice(idx, 1);

    const totalPay = mission.reward + (bonus || 0);
    this._awardMissionMoney(game, totalPay);
    this.completedInSystem += 1;
    this.totalCompleted += 1;

    // If it was the Main Mission (or no missions remain), generate the next Main Objective immediately!
    if (mission.isMain || this.missions.length === 0) {
      const nextMain = this._generateContract(game, true);
      if (nextMain) {
        this.missions.unshift(nextMain);
      }
    } else if (!this.missions.some((m) => m.isMain)) {
      this.missions[0].isMain = true;
    }

    // Keep side contract board lively
    if (this.missions.length < 2) {
      const extra = this._generateContract(game, false, new Set([this.missions[0]?.targetBodyIndex]));
      if (extra) this.missions.push(extra);
    }

    this._advanceTargetAfterCompletion(game, mission.id);

    const bonusText = bonus > 0 ? ` (+₡${bonus} Gentle Bonus!)` : '';
    if (game.onMissionCompleted) {
      game.onMissionCompleted(
        `Contract Complete: +₡${totalPay}${bonusText}`,
        this.pickLine(lineCategory)
      );
    }
  }

  _advanceTargetAfterCompletion(game, completedMissionId) {
    if (
      !this.activeTarget ||
      (this.activeTarget.kind === 'mission' && this.activeTarget.missionId === completedMissionId) ||
      this.activeTarget.kind === 'body'
    ) {
      if (this.missions.length > 0) {
        this.activeTarget = { kind: 'mission', missionId: this.missions[0].id };
      }
    }
  }
}
