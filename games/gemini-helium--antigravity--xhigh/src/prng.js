// Deterministic seeded PRNG (Mulberry32) and seed string hashing.
// Used for procedural star systems, names, missions, and visual textures
// so every run is uniquely reproducible from its seed string.

export function hashSeedString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function generateRunSeed() {
  const prefixes = ['EV', 'KR', 'VX', 'SL', 'OR', 'AR', 'ZN', 'HX', 'PL', 'CY'];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  const num = (Math.floor(Math.random() * 0xffff) + 0x1000).toString(16).toUpperCase().slice(0, 4);
  const tag = Math.floor(Math.random() * 90 + 10);
  return `${prefix}-${num}-${tag}`;
}

export function createRng(seed) {
  let state = typeof seed === 'string' ? hashSeedString(seed) : (seed >>> 0);
  if (state === 0) state = 0x9e3779b9;

  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    range(min, max) {
      return min + this.next() * (max - min);
    },
    int(min, max) {
      return Math.floor(this.range(min, max + 1));
    },
    pick(arr) {
      return arr[Math.floor(this.next() * arr.length)];
    },
    chance(p) {
      return this.next() < p;
    },
    shuffle(arr) {
      const out = arr.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(this.next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}
