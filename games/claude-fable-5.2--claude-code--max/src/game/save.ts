/**
 * What is kept between runs: the best score and the settings.
 * Stored in the browser's local storage; the game works without it.
 */

export interface SaveData {
  best: number;
  sound: boolean;
  music: boolean;
  dialogue: boolean;
  hints: boolean;
  runs: number;
  /** Flight school passed once: later runs start after it. */
  trained: boolean;
}

const KEY = 'escape-v.save.v1';

const DEFAULTS: SaveData = { best: 0, sound: true, music: true, dialogue: true, hints: true, runs: 0, trained: false };

export function loadSave(): SaveData {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const data = JSON.parse(raw) as Partial<SaveData>;
    return {
      best: typeof data.best === 'number' && isFinite(data.best) ? data.best : 0,
      sound: data.sound !== false,
      music: data.music !== false,
      dialogue: data.dialogue !== false,
      hints: data.hints !== false,
      runs: typeof data.runs === 'number' ? data.runs : 0,
      trained: data.trained === true,
    };
  } catch {
    // Storage blocked or corrupt: play without it.
    return { ...DEFAULTS };
  }
}

export function storeSave(data: SaveData): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    // Nothing to do: the settings simply will not survive a reload.
  }
}

/** Enter a score in the record. Returns true when it is a new best. */
export function recordScore(save: SaveData, score: number): boolean {
  if (score <= save.best) return false;
  save.best = score;
  return true;
}
