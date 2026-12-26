import { Ship, CelestialBody } from '../types.js';

export function attemptLanding(
  ship: Ship,
  targetBody: CelestialBody
): { canLand: boolean; reason?: string } {
  if (targetBody.type === 'star') {
    return { canLand: false, reason: 'Cannot land on a star' };
  }

  if (!targetBody.hasStation && targetBody.type !== 'planet') {
    return { canLand: false, reason: 'No landing zone' };
  }

  // Landing speed check (simplified - in arcade mode)
  if (Math.abs(ship.velocity.x) > 200 || Math.abs(ship.velocity.y) > 200) {
    return { canLand: false, reason: 'Too fast to land' };
  }

  return { canLand: true };
}

export function refuelShip(ship: Ship): number {
  // Refuel to full
  const refueled = ship.fuelCapacity - ship.fuel;
  ship.fuel = ship.fuelCapacity;
  return refueled;
}

export function repairShip(ship: Ship): number {
  // Repair to full
  const repaired = ship.hullMax - ship.hull;
  ship.hull = ship.hullMax;
  return repaired;
}

export interface Upgrade {
  id: string;
  name: string;
  description: string;
  cost: number;
  effect: (ship: Ship) => void;
}

export const availableUpgrades: Upgrade[] = [
  {
    id: 'engine-boost',
    name: 'Engine Boost',
    description: 'Increase main engine thrust by 25%',
    cost: 500,
    effect: (ship: Ship) => {
      ship.maxEngineThrust *= 1.25;
      ship.upgrades.engineThrust *= 1.25;
    },
  },
  {
    id: 'fuel-tank',
    name: 'Larger Fuel Tank',
    description: 'Increase fuel capacity by 50%',
    cost: 300,
    effect: (ship: Ship) => {
      const oldCapacity = ship.fuelCapacity;
      ship.fuelCapacity *= 1.5;
      ship.upgrades.fuelCapacity *= 1.5;
    },
  },
  {
    id: 'armor-plating',
    name: 'Armor Plating',
    description: 'Increase hull capacity by 30%',
    cost: 400,
    effect: (ship: Ship) => {
      const oldMax = ship.hullMax;
      ship.hullMax *= 1.3;
      ship.hull = Math.min(ship.hull, ship.hullMax);
      ship.upgrades.armor *= 1.3;
    },
  },
  {
    id: 'rcs-upgrade',
    name: 'Better RCS',
    description: 'Increase rotation speed by 20%',
    cost: 250,
    effect: (ship: Ship) => {
      ship.rcs_torque *= 1.2;
    },
  },
];
