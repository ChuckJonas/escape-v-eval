/** Procedural names for stars, planets, moons and stations. */

const ONSET = ['Ka', 'Vel', 'Tor', 'Ry', 'Sol', 'Ma', 'Ven', 'Ar', 'Ni', 'Oc', 'Qui', 'Ze', 'Bel', 'Hy', 'Ith', 'Ul', 'Ser', 'Pa', 'Dor', 'Iv', 'Lu', 'Fen', 'Cass', 'Mir'];
const MIDDLE = ['ra', 'mon', 'dis', 'ta', 'lo', 'ven', 'thi', 'ne', 'qua', 'sk', 'bar', 'ori', 'lix', 'tor', 'ep', 'ul', 'an', 'se'];
const CODA = ['', '', '', 'ia', 'on', 'is', 'us', 'a', 'ara', 'eth', 'os', 'in'];

/** A pronounceable two- or three-part name. */
export function makeName(rng) {
  const name = rng.pick(ONSET) + (rng.chance(0.6) ? rng.pick(MIDDLE) : '') + rng.pick(CODA);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Designation for a station or outpost, e.g. "Outpost Ver-7". */
export function makeDesignation(rng) {
  const letters = 'ABDEFGHKLMNPRSTVXZ';
  return `${rng.pick(letters.split(''))}${rng.pick(letters.split(''))}-${rng.int(2, 99)}`;
}
