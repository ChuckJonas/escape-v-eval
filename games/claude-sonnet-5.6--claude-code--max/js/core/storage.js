// Persistent data: best score, settings and the wreck of the last lost ship.
// Storage can be unavailable (private windows, file policies), so every access
// is guarded and the game simply forgets between visits in that case.

const KEY = 'escape-v.save.v1';

const DEFAULTS = {
  best: 0,
  runs: 0,
  wreck: null,
  settings: { sound: true, music: true, dialogue: true, navArrow: true },
};

export function loadSave() {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return structuredClone(DEFAULTS);
    const data = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULTS),
      ...data,
      settings: { ...DEFAULTS.settings, ...(data.settings || {}) },
    };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export function writeSave(save) {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(save));
  } catch {
    // Ignore quota and privacy errors.
  }
}
