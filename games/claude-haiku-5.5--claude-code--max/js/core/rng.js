/**
 * Seeded random numbers. Every run and every star system is reproducible from its seed,
 * so the same run seed always builds the same universe.
 */

/** 32-bit hash of a string (xmur3). */
function xmur3(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Hash any list of values into one 32-bit seed. */
export function hashSeed(...parts) {
  return xmur3(parts.map(String).join('|'));
}

export class RNG {
  constructor(seed) {
    this.state = seed >>> 0;
  }

  /** Uniform float in [0, 1). Mulberry32. */
  next() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform float in [a, b). */
  range(a, b) {
    return a + (b - a) * this.next();
  }

  /** Uniform integer in [a, b] inclusive. */
  int(a, b) {
    return Math.min(b, Math.floor(a + (b - a + 1) * this.next()));
  }

  chance(p) {
    return this.next() < p;
  }

  pick(list) {
    return list[Math.min(list.length - 1, Math.floor(this.next() * list.length))];
  }

  /** Pick from [[value, weight], ...]. */
  weighted(pairs) {
    let total = 0;
    for (const [, w] of pairs) total += w;
    let r = this.next() * total;
    for (const [value, w] of pairs) {
      r -= w;
      if (r < 0) return value;
    }
    return pairs[pairs.length - 1][0];
  }
}
