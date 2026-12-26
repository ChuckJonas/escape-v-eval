/** Ship modules. Every module takes one slot, whatever its level, so slots are the real choice. */
import { BASE_STATS, type ShipStats } from '../sim/ship.ts';

export type ModuleId =
  | 'engine' | 'tank' | 'plating' | 'legs' | 'gyros' | 'heat' | 'lead' | 'scoop' | 'hook' | 'course' | 'lander' | 'antenna' | 'bay';

export type ModuleLevels = Partial<Record<ModuleId, number>>;

/** Everything a ship can do, beyond the numbers of the flight model. */
export interface Loadout extends ShipStats {
  /** Autopilot flies to the target. */
  autoCourse: boolean;
  /** Autopilot brakes, lands, and holds orbits. */
  autoLand: boolean;
  /** Longer predicted paths, and offers from neighbouring systems. */
  antenna: boolean;
  /** Side contracts that fit in the hold. */
  contracts: number;
}

export interface ModuleDef {
  id: ModuleId;
  name: string;
  /** What it is for, in one line. */
  purpose: string;
  /** What each level does. */
  effects: string[];
  prices: number[];
  /** Installs level `level` (1-based). */
  apply(stats: Loadout, level: number): void;
}

const at = (values: readonly number[], level: number): number => values[level - 1]!;

export const MODULES: readonly ModuleDef[] = [
  {
    id: 'engine', name: 'Kestrel Engine', purpose: 'More push. Heavy worlds need it to let you go.',
    effects: ['Thrust 30 → 38', 'Thrust 47', 'Thrust 58'], prices: [320, 780, 1700],
    apply: (s, l) => {
      s.thrust = at([38, 47, 58], l);
      s.burn = at([2.85, 3.3, 3.8], l);
    },
  },
  {
    id: 'tank', name: 'Long Tank', purpose: 'More fuel, a little more weight.',
    effects: ['Tank +50, thrust −4%', 'Tank +110, thrust −7%', 'Tank +190, thrust −10%'], prices: [220, 540, 1200],
    apply: (s, l) => {
      s.tank += at([50, 110, 190], l);
      s.thrust *= at([0.96, 0.93, 0.9], l);
    },
  },
  {
    id: 'plating', name: 'Hull Plating', purpose: 'Forgives more. Weighs something too.',
    effects: ['Hull +40, thrust −3%', 'Hull +90, thrust −6%', 'Hull +160, thrust −9%'], prices: [240, 560, 1250],
    apply: (s, l) => {
      s.hull += at([40, 90, 160], l);
      s.thrust *= at([0.97, 0.94, 0.91], l);
    },
  },
  {
    id: 'legs', name: 'Long-Travel Legs', purpose: 'Land faster without a scratch.',
    effects: ['Safe touchdown up to 13 m/s', 'Up to 18 m/s', 'Up to 24 m/s'], prices: [160, 390, 820],
    apply: (s, l) => {
      s.safeSpeed = at([13, 18, 24], l);
    },
  },
  {
    id: 'gyros', name: 'Hot-Gas Thrusters', purpose: 'Turn in half the time.',
    effects: ['Turning +50%', 'Turning +110%'], prices: [140, 350],
    apply: (s, l) => {
      s.turnPower *= at([1.6, 2.4], l);
      s.turnLimit *= at([1.4, 1.8], l);
    },
  },
  {
    id: 'heat', name: 'Heat Shield', purpose: 'Opens lava worlds, sun dives, and fast air braking.',
    effects: ['Takes half the heat', 'Takes 75%', 'Takes 90%'], prices: [380, 900, 1900],
    apply: (s, l) => {
      s.heatShield = at([0.5, 0.75, 0.9], l);
    },
  },
  {
    id: 'lead', name: 'Lead Lining', purpose: 'Opens radiation belts, flare stars, and pulsars.',
    effects: ['Takes half the radiation', 'Takes 75%', 'Takes 90%'], prices: [360, 860, 1800],
    apply: (s, l) => {
      s.radShield = at([0.5, 0.75, 0.9], l);
    },
  },
  {
    id: 'scoop', name: 'Ram Scoop', purpose: 'Skim the air of a gas giant and leave with free fuel.',
    effects: ['Scoops 5 fuel/s', 'Scoops 10 fuel/s'], prices: [450, 1050],
    apply: (s, l) => {
      s.scoop = at([5, 10], l);
    },
  },
  {
    id: 'hook', name: 'Magnetic Hook', purpose: 'Catch drifting things from farther away, at speed.',
    effects: ['Reach 130 m at 28 m/s', 'Reach 220 m at 45 m/s'], prices: [180, 430],
    apply: (s, l) => {
      s.hookRange = at([130, 220], l);
      s.hookSpeed = at([28, 45], l);
    },
  },
  {
    id: 'course', name: 'Course Computer', purpose: 'Autopilot. Takes off and flies to the target. Key A.',
    effects: ['Autopilot: takeoff and cruise'], prices: [650],
    apply: (s) => {
      s.autoCourse = true;
    },
  },
  {
    id: 'lander', name: 'Landing Computer', purpose: 'Autopilot. Brakes, lands, and holds orbits. Key A.',
    effects: ['Autopilot: landing and orbit'], prices: [800],
    apply: (s) => {
      s.autoLand = true;
    },
  },
  {
    id: 'antenna', name: 'Long Antenna', purpose: 'See farther ahead, hear about distant work.',
    effects: ['Predicted path ×1.6, offers from the next systems'], prices: [260],
    apply: (s) => {
      s.antenna = true;
    },
  },
  {
    id: 'bay', name: 'Second Mail Bay', purpose: 'Carry more contracts at once.',
    effects: ['Side contracts 3 → 5'], prices: [300],
    apply: (s) => {
      s.contracts = 5;
    },
  },
];

const BY_ID = new Map(MODULES.map((m) => [m.id, m]));
export const moduleDef = (id: ModuleId): ModuleDef => BY_ID.get(id)!;

export function buildLoadout(levels: ModuleLevels): Loadout {
  const stats: Loadout = { ...BASE_STATS, autoCourse: false, autoLand: false, antenna: false, contracts: 3 };
  // The table order matters: the engine sets the thrust before weight reduces it.
  for (const def of MODULES) {
    const level = levels[def.id] ?? 0;
    if (level > 0) def.apply(stats, level);
  }
  return stats;
}
