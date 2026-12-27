/**
 * Seeded PRNG (Mulberry32) and deterministic procedural naming utilities.
 */

export class PRNG {
  constructor(seed) {
    this.seed = (seed >>> 0) || 1;
    this.state = this.seed;
  }

  next() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min, max) {
    return min + this.next() * (max - min);
  }

  int(min, max) {
    return Math.floor(this.range(min, max + 1));
  }

  pick(arr) {
    return arr[Math.floor(this.next() * arr.length)];
  }

  chance(p) {
    return this.next() < p;
  }

  shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
}

const STAR_PREFIXES = [
  'VELA', 'CYGNUS', 'LYRA', 'DRACO', 'KEPLER', 'ARCTUR', 'ORION',
  'CETI', 'TAURI', 'AQUILA', 'CORVUS', 'HYDRA', 'CARINA', 'PAVO',
  'NORMA', 'SERPENS', 'ALTAIR', 'DENEB', 'RIGEL', 'SPICA', 'MIRA',
];

const PLANET_SYLLABLES_A = [
  'Tar', 'Ves', 'Kor', 'Hel', 'Mor', 'Cal', 'Sol', 'Nyx', 'Oph', 'Bel',
  'Zan', 'Khe', 'Iri', 'Thal', 'Vor', 'Ash', 'Syr', 'Pal', 'Ren', 'Dax',
  'Oru', 'Fen', 'Mar', 'Tel', 'Aet', 'Vyr', 'Kael', 'Lyr', 'Cae', 'Nok',
];

const PLANET_SYLLABLES_B = [
  'is', 'on', 'ea', 'us', 'ar', 'os', 'ia', 'en', 'or', 'al',
  'um', 'as', 'in', 'ra', 'el', 'an', 'ok', 'et', 'ur', 'ix',
];

const MOON_NAMES = [
  'Pebble', 'Cinder', 'Rime', 'Latch', 'Spindle', 'Grit', 'Chalk', 'Glint',
  'Mote', 'Knuckle', 'Shard', 'Drift', 'Bramble', 'Flint', 'Pip', 'Silt',
  'Tether', 'Quarry', 'Skiff', 'Nodule', 'Cairn', 'Husk', 'Wisp', 'Kestrel',
];

const STATION_NAMES = [
  'Relay-7', 'Gantry Nine', 'Drydock Vega', 'Spindle Port', 'Anvil Ring',
  'Beacon Quay', 'Port Meridian', 'Cradle Dock', 'Keel Yard', 'Outpost Halcyon',
  'Siphon Hub', 'Fulcrum Array', 'Switchyard', 'Anchor Point',
];

export function makeSystemName(rng, sectorDepth) {
  if (sectorDepth === 1) return 'CRADLE-01';
  const prefix = rng.pick(STAR_PREFIXES);
  const num = String(sectorDepth * 10 + rng.int(1, 9)).padStart(2, '0');
  return `${prefix}-${num}`;
}

export function makePlanetName(rng, usedSet) {
  for (let i = 0; i < 30; i++) {
    const name = rng.pick(PLANET_SYLLABLES_A) + rng.pick(PLANET_SYLLABLES_B);
    if (!usedSet.has(name)) {
      usedSet.add(name);
      return name;
    }
  }
  const fallback = `World-${usedSet.size + 1}`;
  usedSet.add(fallback);
  return fallback;
}

export function makeMoonName(rng, usedSet) {
  const candidates = rng.shuffle(MOON_NAMES);
  for (const name of candidates) {
    if (!usedSet.has(name)) {
      usedSet.add(name);
      return name;
    }
  }
  const fallback = `Moon-${usedSet.size + 1}`;
  usedSet.add(fallback);
  return fallback;
}

export function makeStationName(rng, usedSet) {
  const candidates = rng.shuffle(STATION_NAMES);
  for (const name of candidates) {
    if (!usedSet.has(name)) {
      usedSet.add(name);
      return name;
    }
  }
  const fallback = `Station-${usedSet.size + 1}`;
  usedSet.add(fallback);
  return fallback;
}
