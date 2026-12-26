import { CelestialBody, Ship, Vec2, TrajectoryPoint } from '../types.js';
import * as math from './math.js';

// Physics constants
const G = 6.674e-11; // Gravitational constant (scaled for arcade feel)
const G_ARCADE = 1; // Arcade gravity scale factor

export const PHYSICS_SCALE = 1e9; // 1 unit = 1 billion meters
export const PHYSICS_DT = 0.016; // 60 FPS

// Calculate gravitational acceleration at a point due to bodies
export function calculateGravity(
  position: Vec2,
  bodies: CelestialBody[]
): Vec2 {
  let gravity = math.vec(0, 0);

  for (const body of bodies) {
    if (math.distanceSq(position, body.position) < 1e-10) continue;

    const dir = math.sub(body.position, position);
    const distSq = math.lengthSq(dir);
    const dist = Math.sqrt(distSq);

    // F = G * M / r^2
    // Clamp to prevent extreme accelerations near surfaces
    const minDist = body.radius * 1.1;
    const effectiveDist = Math.max(dist, minDist);

    const acc = (G_ARCADE * body.mass) / (effectiveDist * effectiveDist);
    const accelVec = math.mul(math.normalize(dir), Math.min(acc, 500)); // Clamp acceleration

    gravity = math.add(gravity, accelVec);
  }

  return gravity;
}

// Find the strongest gravity well at a position
export function getStrongestBody(
  position: Vec2,
  bodies: CelestialBody[]
): CelestialBody | null {
  let strongest: CelestialBody | null = null;
  let maxAccel = 0;

  for (const body of bodies) {
    const dist = math.distance(position, body.position);
    if (dist < body.radius) continue;

    const accel = body.mass / (dist * dist);
    if (accel > maxAccel) {
      maxAccel = accel;
      strongest = body;
    }
  }

  return strongest;
}

// Update ship physics state
export function updateShip(
  ship: Ship,
  dt: number,
  gravityWells: CelestialBody[],
  controlThrust: Vec2,
  rcsInput: number
): void {
  if (ship.landed) return;

  // Apply gravity
  const gravity = calculateGravity(ship.position, gravityWells);
  ship.velocity = math.add(ship.velocity, math.mul(gravity, dt));

  // Apply main engine thrust
  const engineThrust = math.mul(
    math.fromAngle(ship.rotation),
    controlThrust.y * ship.maxEngineThrust
  );
  ship.velocity = math.add(ship.velocity, math.mul(engineThrust, dt));

  // Apply RCS torque
  ship.angularVelocity += rcsInput * ship.rcs_torque * dt;
  ship.rotation += ship.angularVelocity * dt;

  // Apply angular drag (stabilizer effect)
  ship.angularVelocity *= 0.98;

  // Update position
  ship.position = math.add(ship.position, math.mul(ship.velocity, dt));

  // Fuel consumption
  if (controlThrust.y > 0) {
    ship.fuel -= controlThrust.y * ship.fuel_burn_rate * dt;
    if (ship.fuel < 0) ship.fuel = 0;
  }
}

// Predict trajectory forward in time
export function predictTrajectory(
  ship: Ship,
  gravityWells: CelestialBody[],
  steps: number,
  dt: number = PHYSICS_DT
): TrajectoryPoint[] {
  const trajectory: TrajectoryPoint[] = [];
  let pos = { ...ship.position };
  let vel = { ...ship.velocity };

  for (let i = 0; i < steps; i++) {
    trajectory.push({
      position: { ...pos },
      velocity: { ...vel },
      time: i * dt,
    });

    // Simple Euler integration
    const gravity = calculateGravity(pos, gravityWells);
    vel = math.add(vel, math.mul(gravity, dt));
    pos = math.add(pos, math.mul(vel, dt));

    // Check collision with bodies
    for (const body of gravityWells) {
      if (math.distance(pos, body.position) < body.radius) {
        trajectory.push({
          position: { ...pos },
          velocity: { ...vel },
          time: (i + 1) * dt,
        });
        return trajectory;
      }
    }
  }

  return trajectory;
}

// Check collision with a body
export function checkCollision(
  position: Vec2,
  radius: number,
  body: CelestialBody
): { collided: boolean; depth: number } {
  const dist = math.distance(position, body.position);
  const minDist = radius + body.radius;

  if (dist < minDist) {
    return {
      collided: true,
      depth: minDist - dist,
    };
  }

  return { collided: false, depth: 0 };
}

// Calculate impact force
export function calculateImpactForce(
  velocity: Vec2,
  collisionNormal: Vec2
): number {
  const relVel = math.dot(velocity, collisionNormal);
  return Math.max(0, relVel);
}

// Calculate safe landing velocity
export function isSafeLanding(velocity: Vec2): boolean {
  return math.length(velocity) < 50; // m/s
}

// Calculate orbital velocity for a given radius around a body
export function getOrbitalVelocity(orbitRadius: number, primaryMass: number): number {
  if (orbitRadius <= 0 || primaryMass <= 0) return 0;
  return Math.sqrt((G_ARCADE * primaryMass) / orbitRadius);
}

// Calculate escape velocity
export function getEscapeVelocity(orbitRadius: number, primaryMass: number): number {
  return Math.sqrt(2) * getOrbitalVelocity(orbitRadius, primaryMass);
}

// Find distance to surface
export function distanceToSurface(position: Vec2, body: CelestialBody): number {
  return Math.max(0, math.distance(position, body.position) - body.radius);
}

// Find altitude above body
export function getAltitude(position: Vec2, body: CelestialBody): number {
  return distanceToSurface(position, body);
}
