/** The state of one run, and everything that outlives it. */
import { wrapAngle } from '../core/math.ts';
import type { Body } from '../universe/types.ts';
import { START_MONEY, START_SLOTS, sellPrice } from './economy.ts';
import type { Mission } from './missions.ts';
import type { ModuleId, ModuleLevels } from './modules.ts';

/** Plain data. It is saved as JSON at every landing. */
export interface Run {
  seed: number;
  courier: number;
  /** Universe time at the last save. */
  time: number;
  /** Universe time when the run began. */
  startedAt: number;
  money: number;
  /** All money earned from missions. Spending does not lower it. */
  score: number;
  modules: ModuleLevels;
  slots: number;
  /** Index 0 is the main mission. */
  missions: Mission[];
  /** Number of main missions handed out so far. */
  mainIndex: number;
  /** Open offers and how often the board was refilled, per system. */
  boards: Record<string, { round: number; offers: Mission[] }>;
  visitedSystems: string[];
  /** Bodies landed on, in order. Each one gives a stamp for the album. */
  stamps: string[];
  visits: Record<string, number>;
  lettersRead: number;
  recorderFound: boolean;
  sawWhale: boolean;
  tally: { missions: number; landings: number; softest: number; assists: number; farthest: number };
}

/** Entry in `stamps` for the whale. All others are body ids. */
export const WHALE_STAMP = 'whale';

/** Where the ship stood when the run was saved. */
export interface Berth {
  bodyId: string;
  longitude: number;
  fuel: number;
  hull: number;
}

export interface SaveGame {
  version: 1;
  run: Run;
  berth: Berth;
}

/** What is left of the previous courier. */
export interface Wreck {
  courier: number;
  ring: number;
  gift: { module: ModuleId; level: number } | null;
}

export interface Records {
  bestScore: number;
  bestCourier: number;
  runs: number;
  wreck: Wreck | null;
  /** How often the flight coach has shown each lesson. */
  lessons: Record<string, number>;
}

export interface Settings {
  sound: boolean;
  music: boolean;
  coach: boolean;
  story: boolean;
}

export function newRun(seed: number, courier: number): Run {
  return {
    seed, courier, time: 0, startedAt: 0, money: START_MONEY, score: 0, modules: {}, slots: START_SLOTS,
    missions: [], mainIndex: 0, boards: {}, visitedSystems: [], stamps: [], visits: {}, lettersRead: 0, recorderFound: false, sawWhale: false,
    tally: { missions: 0, landings: 0, softest: Infinity, assists: 0, farthest: 0 },
  };
}

const KEYS = { save: 'escape-v.run', records: 'escape-v.records', settings: 'escape-v.settings' } as const;

const DEFAULT_RECORDS: Records = { bestScore: 0, bestCourier: 0, runs: 0, wreck: null, lessons: {} };
const DEFAULT_SETTINGS: Settings = { sound: true, music: true, coach: true, story: true };

/** Browser storage can be missing or full. The game goes on without it. */
function read<T>(key: string): T | null {
  try {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private windows may refuse. Nothing to do.
  }
}

export const loadRecords = (): Records => ({ ...DEFAULT_RECORDS, lessons: {}, ...read<Partial<Records>>(KEYS.records) });
export const saveRecords = (records: Records): void => write(KEYS.records, records);
export const loadSettings = (): Settings => ({ ...DEFAULT_SETTINGS, ...read<Partial<Settings>>(KEYS.settings) });
export const saveSettings = (settings: Settings): void => write(KEYS.settings, settings);

export function loadGame(): SaveGame | null {
  const save = read<SaveGame>(KEYS.save);
  if (save?.version !== 1) return null;
  // JSON has no Infinity.
  save.run.tally.softest ??= Infinity;
  return save;
}
export const saveGame = (save: SaveGame | null): void => write(KEYS.save, save);

/** Starts the run at a moment when the pad is on top of the planet and the moon comes up beside it. */
export function pleasantStart(planet: Body): number {
  const moon = planet.moons[0]!;
  const pad = planet.station!.longitude + planet.spinPhase;
  let best = 0;
  let bestOff = Infinity;
  for (let t = 0; t < 6000; t += 1) {
    const moonAngle = moon.orbit!.phase + moon.orbit!.peri + moon.orbit!.rate * t;
    const padAngle = pad + planet.spin * t;
    const upright = Math.abs(wrapAngle(padAngle + Math.PI / 2));
    // A little before the zenith: the moon comes toward the ship.
    const off = upright + Math.abs(wrapAngle(moonAngle - padAngle + 0.6 * Math.sign(moon.orbit!.rate)));
    if (off < bestOff) {
      bestOff = off;
      best = t;
    }
  }
  return best;
}

/** The best module of this ship survives for the next courier to find. */
export function makeWreck(run: Run, ring: number): Wreck {
  const owned = Object.entries(run.modules) as [ModuleId, number][];
  owned.sort((a, b) => sellPrice(b[0], b[1]) - sellPrice(a[0], a[1]));
  const best = owned[0];
  return { courier: run.courier, ring, gift: best ? { module: best[0], level: Math.max(1, best[1] - 1) } : null };
}
