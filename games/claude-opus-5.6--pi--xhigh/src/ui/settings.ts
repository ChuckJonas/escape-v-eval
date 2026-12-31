const SETTINGS_KEY = 'escape-v/settings';
const BEST_KEY = 'escape-v/best';
const NOTES_KEY = 'escape-v/notes';

export interface Settings {
  sound: boolean;
  music: boolean;
  story: boolean;
}

const DEFAULTS: Settings = { sound: true, music: true, story: true };

/** Private windows can refuse to store anything. Then the game simply forgets. */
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
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Nothing to do. The run itself is not affected.
  }
}

export function loadSettings(): Settings {
  return { ...DEFAULTS, ...read<Partial<Settings>>(SETTINGS_KEY) };
}

export function saveSettings(settings: Settings): void {
  write(SETTINGS_KEY, settings);
}

export function loadBest(): number {
  return Number(read<number>(BEST_KEY) ?? 0) || 0;
}

export function saveBest(score: number): void {
  write(BEST_KEY, score);
}

/** Number of notes by E. V. that were found over all runs. */
export function loadNotes(): number {
  return Number(read<number>(NOTES_KEY) ?? 0) || 0;
}

export function saveNotes(count: number): void {
  write(NOTES_KEY, count);
}
