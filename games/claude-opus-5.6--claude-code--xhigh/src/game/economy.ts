/** Prices and what a station has in stock. */
import { clamp } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import type { Station, StarSystem } from '../universe/types.ts';
import { MODULES, moduleDef, type ModuleId, type ModuleLevels } from './modules.ts';

export const START_MONEY = 60;
export const START_SLOTS = 4;
export const MAX_SLOTS = 8;
export const SELL_SHARE = 0.6;
/** Stations never let a courier starve: they top up to this level for free. */
export const FREE_RATION = 22;

const SLOT_PRICES = [420, 900, 1800, 3200];
const priceLevel = (ring: number): number => 1 + 0.1 * Math.min(ring, 10);

export const fuelPrice = (ring: number): number => 0.6 * priceLevel(ring);
export const repairPrice = (ring: number): number => 1.3 * priceLevel(ring);
export const slotPrice = (slots: number): number => SLOT_PRICES[slots - START_SLOTS] ?? Infinity;

/** The tanker drone brings `DRONE_FUEL` units to a stranded ship. */
export const DRONE_FUEL = 45;
export const dronePrice = (ring: number): number => Math.round(110 * (1 + 0.4 * ring));

export const modulePrice = (id: ModuleId, level: number): number => moduleDef(id).prices[level - 1]!;

/** Money back for a module: a share of everything paid for it. */
export function sellPrice(id: ModuleId, level: number): number {
  let paid = 0;
  for (let l = 1; l <= level; l++) paid += modulePrice(id, l);
  return Math.round(paid * SELL_SHARE);
}

/** Highest level on sale. Better parts are only made farther out. */
export const levelCap = (ring: number): number => clamp(1 + Math.floor((ring + 1) / 2), 1, 3);

/** Modules a port sells. Fixed for each port, so a good shop is worth remembering. */
export function portStock(system: StarSystem, station: Station): ModuleId[] {
  if (station.tier !== 'port') return [];
  const rng = new Rng(station.seed);
  const stock = new Set<ModuleId>(system.ring === 0 && station.name.includes('General') ? ['engine', 'tank', 'legs', 'hook'] : []);
  // Dangerous systems sell the protection that they make necessary.
  if (system.beam || system.flare || system.planets.some((p) => p.radiation)) stock.add('lead');
  if (system.planets.some((p) => p.surface === 'lava')) stock.add('heat');
  for (const def of rng.shuffle(MODULES)) {
    if (stock.size >= 6) break;
    stock.add(def.id);
  }
  return MODULES.filter((m) => stock.has(m.id)).map((m) => m.id);
}

/** Level the port would install next, or 0 when it has nothing better. */
export function nextLevel(id: ModuleId, owned: ModuleLevels, ring: number): number {
  const next = (owned[id] ?? 0) + 1;
  return next <= Math.min(moduleDef(id).prices.length, Math.max(1, levelCap(ring))) ? next : 0;
}
