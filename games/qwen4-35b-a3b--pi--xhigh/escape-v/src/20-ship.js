// ============================================================================
// ESCAPE-V :: 20-ship.js
// The player's ship: state, flight controls, fixed-step integration,
// collisions, landing, fuel and hull.
//
// The integration is deliberately shared with the predicted path (30-predict.js)
// so that a coasting ship follows its predicted path *exactly*: same timestep,
// same force function, same operation order.
// ============================================================================

const ship = {
  x: 0, y: 0,          // world position
  vx: 0, vy: 0,        // world velocity
  ang: 0,              // heading, radians (0 = +x; increasing = clockwise on screen)
  angVel: 0,           // rad/s
  throttle: 0,          // actual engine power 0..1
  fuel: 0,
  hull: 0,
  docked: null,         // body we are landed on / docked with
  dockAngle: 0,         // surface angle when docked
  dead: false,
  deadCause: '',
  // control bookkeeping
  lastTurnInput: -99,   // sim time of the last frame a turn key was held
  rcsDir: 0,             // sign of the last applied RCS torque (for rendering)
  rcsPower: 0,           // 0..1 visual strength of the RCS puffs
  auto: { thrust: false, angAcc: 0 },   // set by the autopilot
  autopilot: false,
  lastPos: { x: 0, y: 0 },
};

// Derived ship stats, recomputed when upgrades change.
const shipStats = {
  thrust: CONFIG.THRUST_BASE,
  fuelMax: CONFIG.FUEL_CAPACITY,
  hullMax: CONFIG.HULL_BASE,
  turnAccel: CONFIG.TURN_ACCEL,
  turnMax: CONFIG.TURN_MAX,
  tractor: 0,           // debris collection radius bonus
  heatResist: 0,        // 0..1 damage reduction near stars
  radResist: 0,
  sensorRange: 1,       // map reveal multiplier
  jumpRange: 0,
};

function refreshShipStats() {
  const u = game.upgrades;
  shipStats.thrust = CONFIG.THRUST_BASE * (1 + CONFIG.THRUST_LEVEL * u.engine);
  shipStats.fuelMax = CONFIG.FUEL_CAPACITY * (1 + CONFIG.FUEL_LEVEL * u.tank);
  shipStats.hullMax = CONFIG.HULL_BASE * (1 + CONFIG.HULL_LEVEL * u.hull);
  shipStats.turnAccel = CONFIG.TURN_ACCEL * (1 + CONFIG.TURN_LEVEL * u.rcs);
  shipStats.turnMax = CONFIG.TURN_MAX * (1 + CONFIG.TURN_LEVEL * u.rcs * 0.6);
  shipStats.tractor = u.tractor > 0 ? 60 + 90 * u.tractor : 0;
  shipStats.heatResist = clamp(u.heatShield * 0.3, 0, 0.9);
  shipStats.radResist = clamp(u.radShield * 0.34, 0, 0.9);
  shipStats.sensorRange = 1 + 0.6 * u.sensors;
  // Hull can never exceed its maximum.
  ship.hull = Math.min(ship.hull, shipStats.hullMax);
  ship.fuel = Math.min(ship.fuel, shipStats.fuelMax);
}

// ---------------------------------------------------------------------------
// Fixed-step integration. Shared by the real ship and the predicted ghost.
// S = {x, y, vx, vy}; thrust is passed in as an acceleration vector so the
// ghost can pass (0, 0) and get an identical gravity treatment.
// ---------------------------------------------------------------------------
const _gA = { x: 0, y: 0 }, _gB = { x: 0, y: 0 };
function integrateStep(S, dt, t, thrustX, thrustY) {
  gravityAt(S.x, S.y, t, _gA);
  const ax0 = _gA.x + thrustX, ay0 = _gA.y + thrustY;
  S.x += S.vx * dt + 0.5 * ax0 * dt * dt;
  S.y += S.vy * dt + 0.5 * ay0 * dt * dt;
  gravityAt(S.x, S.y, t + dt, _gB);
  S.vx += 0.5 * (ax0 + _gB.x) * dt;
  S.vy += 0.5 * (ay0 + _gB.y) * dt;
}

// ---------------------------------------------------------------------------
// Per-frame control: sample input, spool the engine, steer with RCS.
// Attitude is integrated on the fixed physics clock so that time warp does not
// change how the controls feel (baseline rule).
// ---------------------------------------------------------------------------
function updateShipControls(dtSim, t) {
  const S = ship;
  if (S.dead) return;
  if (S.autopilot) autopilotStep(dtSim, t);   // may set S.auto

  // --- engine -----------------------------------------------------------
  const wantThrust = (input.thrust || S.auto.thrust) && S.fuel > 0;
  if (wantThrust) {
    S.throttle = Math.min(1, S.throttle + dtSim / CONFIG.THRUST_SPOOL);
  } else {
    S.throttle = Math.max(0, S.throttle - dtSim / CONFIG.THRUST_CUT);
  }
  if (S.throttle > 0) {
    const burn = CONFIG.FUEL_BURN * S.throttle * dtSim;
    S.fuel = Math.max(0, S.fuel - burn);
    if (S.fuel <= 0) S.throttle = 0;
  }

  // --- attitude -----------------------------------------------------------
  let angAcc = 0;
  const turning = input.turnLeft || input.turnRight;
  if (turning) {
    S.lastTurnInput = t;
    if (input.turnLeft) angAcc -= shipStats.turnAccel;
    if (input.turnRight) angAcc += shipStats.turnAccel;
    S.angVel = clamp(S.angVel + angAcc * dtSim, -shipStats.turnMax, shipStats.turnMax);
  } else if (S.auto.angAcc !== 0) {
    // The autopilot steers with the RCS.
    angAcc = S.auto.angAcc;
    S.angVel = clamp(S.angVel + angAcc * dtSim, -shipStats.turnMax, shipStats.turnMax);
    S.lastTurnInput = t;
  } else if (input.prograde || input.retrograde) {
    // Point along (or against) the direction of travel and hold it there.
    const sp = hypot(S.vx, S.vy);
    if (sp > 0.5) {
      const desired = Math.atan2(S.vy, S.vx) + (input.retrograde ? Math.PI : 0);
      const d = angleDelta(S.ang, desired);
      const wantVel = clamp(d * 6, -shipStats.turnMax, shipStats.turnMax);
      angAcc = clamp((wantVel - S.angVel) * 8, -shipStats.turnAccel * 1.6, shipStats.turnAccel * 1.6);
      S.angVel = clamp(S.angVel + angAcc * dtSim, -shipStats.turnMax, shipStats.turnMax);
    }
    S.lastTurnInput = t;
  } else if (game.stabilizer && t - S.lastTurnInput > CONFIG.STAB_DELAY) {
    // Stabiliser fires the RCS to stop the rotation. It picks no direction.
    if (Math.abs(S.angVel) > 1e-4) {
      const brake = Math.min(CONFIG.STAB_BRAKE, Math.abs(S.angVel) / Math.max(dtSim, 1e-6));
      S.angVel -= Math.sign(S.angVel) * brake * dtSim;
      if (Math.abs(S.angVel) < brake * dtSim) S.angVel = 0;
    }
  }
  S.ang += S.angVel * dtSim;
  if (S.ang > Math.PI) S.ang -= TAU; else if (S.ang < -Math.PI) S.ang += TAU;
  // Visual state for the renderer.
  S.rcsDir = angAcc < 0 ? -1 : angAcc > 0 ? 1 : 0;
  S.rcsPower = clamp(Math.abs(angAcc) / shipStats.turnAccel, 0, 1);

  // --- autopilot ---------------------------------------------------------
  if (S.autopilot && !S.dead) autopilotStep(dtSim, t);

  // --- docking -----------------------------------------------------------
  if (S.docked) {
    const b = S.docked;
    S.x = b.x + Math.cos(S.dockAngle) * (b.radius + CONFIG.SHIP_RADIUS + 1);
    S.y = b.y + Math.sin(S.dockAngle) * (b.radius + CONFIG.SHIP_RADIUS + 1);
    S.vx = b.vx; S.vy = b.vy;
    // The engine lifts the ship off: no other step is necessary.
    if (S.throttle > 0.02) undock();
  }
}

function undock() {
  const S = ship;
  if (!S.docked) return;
  const b = S.docked;
  // Leave from just outside the surface, carrying the body's velocity so a
  // take-off from a moving body never clips it.
  S.dockAngle = Math.atan2(S.y - b.y, S.x - b.x);
  S.x = b.x + Math.cos(S.dockAngle) * (b.radius + CONFIG.SHIP_RADIUS + 2);
  S.y = b.y + Math.sin(S.dockAngle) * (b.radius + CONFIG.SHIP_RADIUS + 2);
  S.vx = b.vx; S.vy = b.vy;
  S.docked = null;
  game.ghostDirty = true;
  game.events.push({ type: 'undock', body: b });
  audio.play('undock');
}

function dock(body) {
  const S = ship;
  S.docked = body;
  S.dockAngle = Math.atan2(S.y - body.y, S.x - body.x);
  S.throttle = 0;
  S.angVel = 0;
  game.ghostDirty = true;
  game.events.push({ type: 'dock', body });
  audio.play('dock');
}

// ---------------------------------------------------------------------------
// Physics step for the real ship (called once per fixed timestep).
// ---------------------------------------------------------------------------
function stepShipPhysics(dt, t) {
  const S = ship;
  if (S.dead) return;
  if (S.docked) return; // docked ships are on rails

  // Thrust acts along the heading.
  const thrust = shipStats.thrust * S.throttle;
  const tx = Math.cos(S.ang) * thrust, ty = Math.sin(S.ang) * thrust;
  integrateStep(S, dt, t, tx, ty);

  // Hazards: heat, radiation, collisions.
  hazardsStep(dt, t);
  collisionsStep(t);
}

// ---------------------------------------------------------------------------
// Nearest body helpers (used by the HUD and guidance).
// ---------------------------------------------------------------------------
function nearestBody(x, y, filter) {
  let best = null, bestD = Infinity;
  for (const sys of universe.systems) {
    for (const b of sys.bodies) {
      if (filter && !filter(b)) continue;
      const dx = b.x - x, dy = b.y - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = b; }
    }
  }
  return best;
}

function bodyDistance(x, y, b) {
  return hypot(b.x - x, b.y - y) - b.radius;
}

// ---------------------------------------------------------------------------
// Collisions and landing
// ---------------------------------------------------------------------------
function collisionsStep(t) {
  const S = ship;
  if (S.dead) return;
  const tmp = { x: 0, y: 0 };
  for (const sys of universe.systems) {
    for (const b of sys.bodies) {
      if (b === S.docked) continue;
      // Body position at this exact step time (bodies move!).
      let bx = sys.cx, by = sys.cy, bvx = 0, bvy = 0;
      for (const orb of b.orbits) {
        orbitPos(orb, t, tmp); bx += tmp.x; by += tmp.y;
        orbitVel(orb, t, tmp); bvx += tmp.x; bvy += tmp.y;
      }
      const dx = S.x - bx, dy = S.y - by;
      const d2 = dx * dx + dy * dy;
      const rr = b.radius + CONFIG.SHIP_RADIUS;
      if (d2 > rr * rr) continue;

      const d = Math.sqrt(d2) + 1e-9;
      const nx = dx / d, ny = dy / d;                 // outward normal
      const rvx = S.vx - bvx, rvy = S.vy - bvy;       // velocity relative to body
      const impact = -(rvx * nx + rvy * ny);          // closing speed (>0 = hitting)
      const tang = rvx * -ny + rvy * nx;

      if (b.kind === B_ROCK || b.kind === B_DEBRIS) {
        // Small bodies shatter on contact; debris is salvage.
        if (b.kind === B_DEBRIS && impact < 50) {
          collectDebris(b);
        } else {
          damageHull(CONFIG.DEBRIS_HIT * Math.max(0, impact) * 0.5, 'debris');
          destroyBody(b);
          game.shake = Math.min(1, game.shake + 0.4);
          game.ghostDirty = true;
          audio.play('hit');
        }
        continue;
      }

      // Big body impact.
      const landable = b.settlement || b.kind === B_MOON || b.kind === B_STATION;
      if (landable) {
        const upright = Math.cos(S.ang) * nx + Math.sin(S.ang) * ny;
        if (impact <= CONFIG.LAND_SAFE && upright > CONFIG.LAND_UPRIGHT) {
          dock(b);
          game.events.push({ type: 'landed', body: b, safe: true });
          audio.play('land');
          continue;
        } else if (impact <= CONFIG.LAND_ROUGH) {
          damageHull(CONFIG.HULL_PER_IMPACT * (impact - CONFIG.LAND_SAFE) * 0.6, 'impact');
          game.events.push({ type: 'landed', body: b, safe: false });
          audio.play('crash');
          game.shake = Math.min(1, game.shake + 0.6);
          dock(b);
          continue;
        } else {
          killShip('impact');
          return;
        }
      } else {
        // Non-landable: bounce, with damage proportional to speed.
        damageHull(CONFIG.HULL_PER_IMPACT * Math.max(0, impact - CONFIG.LAND_SAFE * 0.5) * 0.5, 'impact');
        // Reflect the normal component, damp the tangential one.
        const vn = rvx * nx + rvy * ny;
        S.vx = bvx + rvx - 1.4 * vn * nx;
        S.vy = bvy + rvy - 1.4 * vn * ny;
        S.vx *= 0.85; S.vy *= 0.85;
        game.shake = Math.min(1, game.shake + 0.5);
        game.ghostDirty = true;
        audio.play('hit');
        game.events.push({ type: 'bounce', body: b });
        continue;
      }
    }
  }
}

function destroyBody(b) {
  // Remove a small body from its system (asteroid smashed).
  const sys = b.system;
  const i = sys.bodies.indexOf(b);
  if (i >= 0) {
    sys.bodies.splice(i, 1);
    game.particles.push(...burstParticles(b.x, b.y, b.color, 10));
  }
}

function collectDebris(b) {
  const sys = b.system;
  const i = sys.bodies.indexOf(b);
  if (i >= 0) sys.bodies.splice(i, 1);
  const value = CONFIG.SALVAGE_VALUE * (b.salvage || 1) * (1 + 0.4 * b.system.depth);
  game.earn(value, 'salvage');
  game.stats.debris++;
  game.particles.push(...burstParticles(b.x, b.y, '#ffd27a', 6));
  game.events.push({ type: 'collect', value });
  audio.play('collect');
}

// ---------------------------------------------------------------------------
// Hazards: heat near stars, radiation belts, being lost with no fuel.
// ---------------------------------------------------------------------------
function hazardsStep(dt, t) {
  const S = ship;
  if (S.dead || S.docked) return;
  let dmg = 0;
  for (const sys of universe.systems) {
    for (const b of sys.bodies) {
      if (b.heat > 0 || b.rad > 0) {
        const dx = S.x - b.x, dy = S.y - b.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (b.heat > 0) {
          // Heat zone reaches well beyond the surface for stars.
          const zone = b.radius * (1 + b.heat * 10);
          if (d < zone) {
            const f = 1 - d / zone;
            dmg += CONFIG.HEAT_RATE * b.heat * f * f * (1 - shipStats.heatResist);
          }
        }
        if (b.rad > 0) {
          const zone = b.radius * 9;
          if (d < zone && d > b.radius) {
            const f = 1 - (d - b.radius) / (zone - b.radius);
            dmg += CONFIG.RAD_RATE * b.rad * f * (1 - shipStats.radResist);
          }
        }
      }
    }
  }
  if (dmg > 0) damageHull(dmg * dt, 'hazard');

  // Black holes: crossing the horizon ends the run.
  for (const sys of universe.systems) {
    for (const b of sys.bodies) {
      if (b.kind !== B_BLACKHOLE) continue;
      const dx = S.x - b.x, dy = S.y - b.y;
      if (dx * dx + dy * dy < b.radius * b.radius * 4) { killShip('blackhole'); return; }
    }
  }

  // Adrift with an empty tank: real consequences, but not instant death.
  if (S.fuel <= 0) {
    game.adrift += dt;
    if (game.adrift > 45) {
      const near = nearestBody(S.x, S.y, b => b.settlement);
      if (!near || bodyDistance(S.x, S.y, near) > 15000) killShip('adrift');
    }
  } else {
    game.adrift = 0;
  }
}

function damageHull(amount, cause) {
  if (amount <= 0 || ship.dead) return;
  ship.hull -= amount;
  game.hullFlash = Math.min(1, game.hullFlash + amount * 0.02);
  if (ship.hull <= 0) {
    ship.hull = 0;
    killShip(cause === 'hazard' ? 'hull' : cause);
  }
}

function killShip(cause) {
  if (ship.dead) return;
  ship.dead = true;
  ship.deadCause = cause;
  ship.throttle = 0;
  game.endRun(cause);
}