import type { ShipStats } from '../sim/ship.ts';

export type Slot = 'engine' | 'tank' | 'module';

/**
 * Everything a yard can sell. Mass matters: a heavier ship climbs and brakes
 * more slowly, so no part is free of cost beyond its price.
 */
export interface Upgrade {
  id: string;
  slot: Slot;
  name: string;
  /** What it changes, in numbers. */
  effect: string;
  /** What it means for the player. */
  text: string;
  price: number;
  /** Yards sell it from this danger tier on. */
  tier: number;
  apply: (stats: ShipStats) => void;
}

/** Room for modules. The engine and the tank have their own places. */
export const MODULE_BAYS = 4;
export const RESALE_SHARE = 0.65;

export interface Loadout {
  engine: string;
  tank: string;
  modules: string[];
}

const BASE_STATS: ShipStats = {
  dryMass: 14,
  fuelCapacity: 8,
  thrust: 528,
  exhaustSpeed: 2100,
  turnRate: 5,
  maxHull: 100,
  safeLanding: 16,
  hardLanding: 50,
  heatFactor: 1,
  frictionFactor: 1,
  radiationFactor: 1,
  rockFactor: 1,
  scoopRate: 0,
  melterRate: 0,
  selfRepair: 0,
};

export const UPGRADES: readonly Upgrade[] = [
  {
    id: 'engine-sparrow', slot: 'engine', name: 'Sparrow engine', price: 0, tier: 0,
    effect: '528 kN', text: 'Came with the ship. Honest, small, and slightly out of tune.',
    apply: () => {},
  },
  {
    id: 'engine-heron', slot: 'engine', name: 'Heron engine', price: 750, tier: 0,
    effect: '+45 % thrust, +1 t', text: 'Climbs harder and brakes later. Every landing gets easier.',
    apply: (s) => { s.thrust *= 1.45; s.dryMass += 1; },
  },
  {
    id: 'engine-albatross', slot: 'engine', name: 'Albatross engine', price: 900, tier: 0,
    effect: '+45 % range per tonne, same thrust, +0.6 t', text: 'Sips fuel. For pilots who plan ahead.',
    apply: (s) => { s.exhaustSpeed *= 1.45; s.dryMass += 0.6; },
  },
  {
    id: 'engine-condor', slot: 'engine', name: 'Condor engine', price: 2400, tier: 1,
    effect: '+130 % thrust, −5 % range, +2.5 t', text: 'Lifts off from ironworlds. Lifts off from nearly anything.',
    apply: (s) => { s.thrust *= 2.3; s.exhaustSpeed *= 0.95; s.dryMass += 2.5; },
  },
  {
    id: 'engine-shearwater', slot: 'engine', name: 'Shearwater engine', price: 5200, tier: 3,
    effect: '+120 % thrust, +55 % range, +1.8 t', text: 'Strong and thrifty. The yard cries a little when it sells one.',
    apply: (s) => { s.thrust *= 2.2; s.exhaustSpeed *= 1.55; s.dryMass += 1.8; },
  },
  {
    id: 'tank-standard', slot: 'tank', name: 'Standard tank', price: 0, tier: 0,
    effect: '8 t of fuel', text: 'Enough for a couple of worlds, if you behave.',
    apply: () => {},
  },
  {
    id: 'tank-long', slot: 'tank', name: 'Long tank', price: 550, tier: 0,
    effect: '13 t of fuel, +0.8 t', text: 'More range. A full tank makes the ship noticeably lazier.',
    apply: (s) => { s.fuelCapacity = 13; s.dryMass += 0.8; },
  },
  {
    id: 'tank-double', slot: 'tank', name: 'Double tank', price: 1500, tier: 1,
    effect: '20 t of fuel, +1.6 t', text: 'Crosses the gap between stars with fuel to spare. Wants a better engine.',
    apply: (s) => { s.fuelCapacity = 20; s.dryMass += 1.6; },
  },
  {
    id: 'tank-leviathan', slot: 'tank', name: 'Leviathan tank', price: 3400, tier: 3,
    effect: '32 t of fuel, +2.8 t', text: 'A fuel depot with a cockpit.',
    apply: (s) => { s.fuelCapacity = 32; s.dryMass += 2.8; },
  },
  {
    id: 'hull', slot: 'module', name: 'Ribbed hull', price: 480, tier: 0,
    effect: '+60 hull, +1.4 t', text: 'More room for mistakes. Also more to carry.',
    apply: (s) => { s.maxHull += 60; s.dryMass += 1.4; },
  },
  {
    id: 'legs', slot: 'module', name: 'Shock legs', price: 420, tier: 0,
    effect: 'safe touchdown up to 26 m/s, +0.4 t', text: 'Turns bad landings into funny stories.',
    apply: (s) => { s.safeLanding = 26; s.hardLanding = 75; s.dryMass += 0.4; },
  },
  {
    id: 'gyros', slot: 'module', name: 'Quick thrusters', price: 320, tier: 0,
    effect: '+90 % turning, +0.2 t', text: 'Stronger RCS. The nose goes where you want it, now.',
    apply: (s) => { s.turnRate *= 1.9; s.dryMass += 0.2; },
  },
  {
    id: 'computer', slot: 'module', name: 'Almanac computer', price: 500, tier: 0,
    effect: 'path twice as long, departure windows', text: 'Shows when to leave, and what waiting saves. For planners and slingshooters.',
    apply: () => {},
  },
  {
    id: 'autopilot', slot: 'module', name: 'Autopilot', price: 1300, tier: 0,
    effect: 'flies the needle for you (A), +0.3 t', text: 'Follows the guidance with the real engine and thrusters. Reads no fine print.',
    apply: (s) => { s.dryMass += 0.3; },
  },
  {
    id: 'heatshield', slot: 'module', name: 'Heat shield', price: 700, tier: 0,
    effect: '−75 % star heat, −80 % air friction, +0.9 t', text: 'Graze suns, brake in thick air, and stand on lava.',
    apply: (s) => { s.heatFactor = 0.25; s.frictionFactor = 0.2; s.dryMass += 0.9; },
  },
  {
    id: 'leadcoat', slot: 'module', name: 'Lead coat', price: 800, tier: 1,
    effect: '−75 % radiation, +1.2 t', text: 'Flares, beams, and belts lose their teeth.',
    apply: (s) => { s.radiationFactor = 0.25; s.dryMass += 1.2; },
  },
  {
    id: 'scoop', slot: 'module', name: 'Fuel scoop', price: 850, tier: 0,
    effect: 'refuels in the air of gas giants, +0.6 t', text: 'Skim the cloud tops and fly out with a full tank. Free, and terrifying.',
    apply: (s) => { s.scoopRate = 1.5; s.dryMass += 0.6; },
  },
  {
    id: 'melter', slot: 'module', name: 'Ice melter', price: 650, tier: 0,
    effect: 'refuels on icy worlds, +0.6 t', text: 'Land on ice, wait, and leave with a full tank. Comets count.',
    apply: (s) => { s.melterRate = 0.45; s.dryMass += 0.6; },
  },
  {
    id: 'deflector', slot: 'module', name: 'Rock deflector', price: 600, tier: 1,
    effect: '−80 % damage from rocks, +0.6 t', text: 'Belts become shortcuts.',
    apply: (s) => { s.rockFactor = 0.2; s.dryMass += 0.6; },
  },
  {
    id: 'mender', slot: 'module', name: 'Mender swarm', price: 1500, tier: 2,
    effect: 'repairs 0.6 hull per second, +0.4 t', text: 'A jar of tiny welders. Do not open the jar.',
    apply: (s) => { s.selfRepair = 0.6; s.dryMass += 0.4; },
  },
];

const BY_ID = new Map(UPGRADES.map((u) => [u.id, u]));

export function upgrade(id: string): Upgrade {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`Unknown upgrade: ${id}`);
  return found;
}

export function startingLoadout(): Loadout {
  return { engine: 'engine-sparrow', tank: 'tank-standard', modules: [] };
}

export function shipStats(loadout: Loadout): ShipStats {
  const stats = { ...BASE_STATS };
  for (const id of [loadout.engine, loadout.tank, ...loadout.modules]) upgrade(id).apply(stats);
  return stats;
}

export function isInstalled(loadout: Loadout, id: string): boolean {
  return loadout.engine === id || loadout.tank === id || loadout.modules.includes(id);
}

/** The part that weighs most, among those that can be left behind. Null for a bare ship. */
export function heaviestPart(loadout: Loadout): string | null {
  const weight = (id: string) => {
    const stats = { ...BASE_STATS };
    upgrade(id).apply(stats);
    return stats.dryMass - BASE_STATS.dryMass;
  };
  // Engines stay. They are what lifts the ship.
  const parts = [loadout.tank, ...loadout.modules].filter((id) => weight(id) > 0);
  return parts.sort((a, b) => weight(b) - weight(a))[0] ?? null;
}

/** What a port pays for a part. */
export function resaleValue(id: string): number {
  return Math.round(upgrade(id).price * RESALE_SHARE);
}

/** What buying a part costs after the old engine or tank is traded in. */
export function netPrice(loadout: Loadout, id: string): number {
  const part = upgrade(id);
  if (part.slot === 'module') return part.price;
  return part.price - resaleValue(part.slot === 'engine' ? loadout.engine : loadout.tank);
}

/** Puts a part into the loadout. The caller has checked price and room. */
export function install(loadout: Loadout, id: string): void {
  const part = upgrade(id);
  if (part.slot === 'engine') loadout.engine = id;
  else if (part.slot === 'tank') loadout.tank = id;
  else loadout.modules.push(id);
}

/** Takes a part out. Engine and tank fall back to the ones the ship came with. */
export function remove(loadout: Loadout, id: string): void {
  if (loadout.engine === id) loadout.engine = 'engine-sparrow';
  else if (loadout.tank === id) loadout.tank = 'tank-standard';
  else loadout.modules = loadout.modules.filter((m) => m !== id);
}
