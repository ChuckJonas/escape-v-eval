/**
 * The shipyard catalogue and the ship's loadout.
 *
 * Fixed slots (engine, tank, hull, landing gear, RCS) hold exactly one item
 * each; buying another trades the old one in.  Modules go into a small number
 * of bays, so the pilot cannot have everything: shields, scoop, chute,
 * autopilots and cargo rack compete for the same space.
 */

import type { Tolerance } from '../sim/hazards';
import { baseShipSpec, type ShipSpec } from '../sim/ship';
import { SELL_FRACTION } from './balance';

export type SlotKind = 'engine' | 'tank' | 'hull' | 'gear' | 'rcs' | 'bay' | 'module';

export interface Item {
  id: string;
  kind: SlotKind;
  name: string;
  /** One line for the shop: what it changes for the pilot. */
  blurb: string;
  price: number;
  /** Lowest shipyard tier that can stock it. */
  tier: number;
}

/** What the fitted items add up to, beyond the ship specification itself. */
export interface Fittings {
  spec: ShipSpec;
  tolerance: Tolerance;
  bays: number;
  /** Side contracts the ship can carry at once. */
  cargo: number;
  autoland: boolean;
  orbiter: boolean;
}

export interface Loadout {
  engine: string;
  tank: string;
  hull: string;
  gear: string;
  rcs: string;
  bay: string;
  modules: string[];
}

export const FIXED_SLOTS = ['engine', 'tank', 'hull', 'gear', 'rcs', 'bay'] as const;
export type FixedSlot = (typeof FIXED_SLOTS)[number];

export const SLOT_NAMES: Record<SlotKind, string> = {
  engine: 'Engine',
  tank: 'Fuel tank',
  hull: 'Hull',
  gear: 'Landing gear',
  rcs: 'Thrusters',
  bay: 'Module bays',
  module: 'Modules',
};

const item = (id: string, kind: SlotKind, name: string, price: number, tier: number, blurb: string): Item => ({
  id,
  kind,
  name,
  price,
  tier,
  blurb,
});

export const ITEMS: Item[] = [
  // Engines: thrust against range. Only one fits.
  item('kestrel', 'engine', 'Kestrel K1', 0, 0, 'Stock engine. 30 m/s² thrust, standard range.'),
  item('mule', 'engine', 'Mule M4', 950, 1, 'Heavy lifter. 55 m/s² gets you off heavy worlds, but it drinks: 20% less range.'),
  item('lantern', 'engine', 'Lantern L2', 1150, 1, 'Sustainer. 90% more range, but only 21 m/s² thrust: heavy worlds will hold you down.'),
  item('torch', 'engine', 'Torch T9', 4400, 3, 'Power and range together. 80 m/s² thrust, 35% more range.'),

  item('tank1', 'tank', 'Standard tank', 0, 0, '400 units of fuel.'),
  item('tank2', 'tank', 'Saddle tanks', 520, 0, '620 units of fuel.'),
  item('tank3', 'tank', 'Long-range tanks', 1350, 1, '900 units of fuel.'),
  item('tank4', 'tank', 'Deep-space tanks', 2900, 2, '1300 units of fuel.'),

  item('hull1', 'hull', 'Standard hull', 0, 0, '100 hull points.'),
  item('hull2', 'hull', 'Braced hull', 640, 1, '150 hull points.'),
  item('hull3', 'hull', 'Double hull', 1700, 2, '220 hull points.'),

  item('gear1', 'gear', 'Standard legs', 0, 0, 'Safe touchdown up to 8 m/s, wrecked at 20.'),
  item('gear2', 'gear', 'Long-stroke legs', 460, 0, 'Safe touchdown up to 11 m/s, wrecked at 26.'),
  item('gear3', 'gear', 'Crush-core legs', 1250, 2, 'Safe touchdown up to 14 m/s, wrecked at 32.'),

  item('rcs1', 'rcs', 'Standard thrusters', 0, 0, 'Turns the ship at an easy pace.'),
  item('rcs2', 'rcs', 'Hot-gas thrusters', 380, 0, 'Turns the ship 70% faster.'),

  item('bay2', 'bay', 'Two module bays', 0, 0, 'Room for two modules.'),
  item('bay3', 'bay', 'Three module bays', 760, 1, 'Room for three modules.'),
  item('bay4', 'bay', 'Four module bays', 1900, 2, 'Room for four modules.'),

  // Modules: each takes one bay.
  item('heat', 'module', 'Heat shield', 720, 1, 'Hull takes 2.4× the heat: close passes of a star, hot worlds, hard aerobraking.'),
  item('rad', 'module', 'Radiation vault', 820, 1, 'Cuts radiation damage by 80%: the belts of giants, pulsars.'),
  item('whipple', 'module', 'Whipple plating', 520, 0, 'Cuts debris damage by 75%: rings and asteroid belts.'),
  item('scoop', 'module', 'Fuel scoop', 940, 1, 'Skim the upper air of a gas giant to fill the tank for free.'),
  item('chute', 'module', 'Drogue chute', 360, 0, 'Opens by itself when the ship sinks through air slower than 45 m/s, and slows the descent.'),
  item('orbiter', 'module', 'Orbit computer', 620, 0, 'Autopilot: makes the orbit circular at the present height. Key O.'),
  item('autoland', 'module', 'Autoland computer', 860, 1, 'Autopilot: flies the braking burn and the touchdown. Key L.'),
  item('rack', 'module', 'Cargo rack', 420, 0, 'Carry two more contracts at once.'),
];

const BY_ID = new Map(ITEMS.map((it) => [it.id, it]));

export function getItem(id: string): Item {
  const it = BY_ID.get(id);
  if (!it) throw new Error(`Unknown item ${id}`);
  return it;
}

export function stockLoadout(): Loadout {
  // The drogue chute comes with the ship: it makes the home world forgiving, and it can be sold.
  return { engine: 'kestrel', tank: 'tank1', hull: 'hull1', gear: 'gear1', rcs: 'rcs1', bay: 'bay2', modules: ['chute'] };
}

/** Number of module bays a loadout has. */
export function bayCount(loadout: Loadout): number {
  return loadout.bay === 'bay4' ? 4 : loadout.bay === 'bay3' ? 3 : 2;
}

/** Work out what a loadout does. */
export function fit(loadout: Loadout): Fittings {
  const spec = baseShipSpec();
  const tolerance: Tolerance = { heat: 1, radiation: 1, debris: 1 };
  const f: Fittings = { spec, tolerance, bays: bayCount(loadout), cargo: 2, autoland: false, orbiter: false };

  switch (loadout.engine) {
    case 'mule':
      spec.thrust = 55;
      spec.efficiency = 0.8;
      break;
    case 'lantern':
      spec.thrust = 21;
      spec.efficiency = 1.9;
      break;
    case 'torch':
      spec.thrust = 80;
      spec.efficiency = 1.35;
      break;
  }
  spec.fuelCap = { tank1: 400, tank2: 620, tank3: 900, tank4: 1300 }[loadout.tank] ?? 400;
  spec.hullMax = { hull1: 100, hull2: 150, hull3: 220 }[loadout.hull] ?? 100;
  if (loadout.gear === 'gear2') {
    spec.gearSafe = 11;
    spec.gearCrash = 26;
  } else if (loadout.gear === 'gear3') {
    spec.gearSafe = 14;
    spec.gearCrash = 32;
  }
  if (loadout.rcs === 'rcs2') {
    spec.rcsAccel = 8.5;
    spec.rcsMaxRate = 4.4;
  }
  for (const m of loadout.modules) {
    switch (m) {
      case 'heat':
        tolerance.heat = 2.4;
        break;
      case 'rad':
        tolerance.radiation = 0.2;
        break;
      case 'whipple':
        tolerance.debris = 0.25;
        break;
      case 'scoop':
        spec.scoop = true;
        break;
      case 'chute':
        spec.chute = true;
        break;
      case 'orbiter':
        f.orbiter = true;
        break;
      case 'autoland':
        f.autoland = true;
        break;
      case 'rack':
        f.cargo += 2;
        break;
    }
  }
  return f;
}

/** Is `id` fitted? */
export function hasItem(loadout: Loadout, id: string): boolean {
  const it = getItem(id);
  return it.kind === 'module' ? loadout.modules.includes(id) : loadout[it.kind] === id;
}

/** What selling a fitted item pays. Stock items are worth nothing. */
export function sellValue(id: string): number {
  return Math.round(getItem(id).price * SELL_FRACTION);
}

export type BuyCheck = { ok: true; cost: number } | { ok: false; cost: number; reason: string };

/**
 * Price of fitting `id` to this loadout, after trading in what it replaces.
 * The cost can be negative when a cheaper item replaces a dearer one.
 */
export function buyCheck(loadout: Loadout, id: string, money: number): BuyCheck {
  const it = getItem(id);
  let cost = it.price;
  if (hasItem(loadout, id)) return { ok: false, cost, reason: 'Fitted' };
  if (it.kind === 'module') {
    if (loadout.modules.length >= bayCount(loadout)) return { ok: false, cost, reason: 'No free bay' };
  } else {
    cost -= sellValue(loadout[it.kind]);
    if (it.kind === 'bay' && loadout.modules.length > bayCountOf(id)) {
      return { ok: false, cost, reason: 'Remove a module first' };
    }
  }
  if (cost > money) return { ok: false, cost, reason: 'Not enough money' };
  return { ok: true, cost };
}

function bayCountOf(id: string): number {
  return id === 'bay4' ? 4 : id === 'bay3' ? 3 : 2;
}

/** Fit `id`; returns the money spent (negative: money returned). The caller has checked `buyCheck`. */
export function buy(loadout: Loadout, id: string): number {
  const it = getItem(id);
  if (it.kind === 'module') {
    loadout.modules.push(id);
    return it.price;
  }
  const cost = it.price - sellValue(loadout[it.kind]);
  loadout[it.kind] = id;
  return cost;
}

/** The stock item of a fixed slot: what is left after selling an upgrade. */
export function stockOf(kind: FixedSlot): string {
  return stockLoadout()[kind];
}

/** Can the fitted item `id` be sold? Stock items cannot; a bay upgrade only when the bays it adds are empty. */
export function canSell(loadout: Loadout, id: string): boolean {
  const it = getItem(id);
  if (!hasItem(loadout, id) || it.price === 0) return false;
  if (it.kind === 'bay') return loadout.modules.length <= 2;
  return true;
}

/** Remove `id` (a fixed slot goes back to stock); returns the money paid out. */
export function sell(loadout: Loadout, id: string): number {
  const it = getItem(id);
  if (it.kind === 'module') {
    loadout.modules = loadout.modules.filter((m) => m !== id);
  } else {
    loadout[it.kind] = stockOf(it.kind);
  }
  return sellValue(id);
}
