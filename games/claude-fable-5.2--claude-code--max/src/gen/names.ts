/** Procedural names for stars, worlds, stations and people. */

import type { Rng } from '../core/rng';

const STARTS = [
  'Al', 'Ar', 'Bel', 'Bry', 'Cal', 'Cor', 'Dar', 'Del', 'Eld', 'Er', 'Fen', 'Gal', 'Har', 'Hel', 'Il', 'Is',
  'Jor', 'Kal', 'Kes', 'Lor', 'Lys', 'Mar', 'Mel', 'Nor', 'Nym', 'Or', 'Os', 'Pel', 'Quin', 'Ras', 'Rel', 'Sar',
  'Sel', 'Tal', 'Tor', 'Ul', 'Val', 'Ven', 'Wyn', 'Xan', 'Yar', 'Zel', 'Om', 'Ash', 'Thal', 'Vor', 'Mir', 'Cas',
];
const MIDDLES = ['a', 'e', 'i', 'o', 'u', 'ae', 'ia', 'or', 'an', 'en', 'ar', 'el', 'is', 'on', 'ir', 'eth', 'and'];
const ENDS = [
  'a', 'ar', 'as', 'ax', 'en', 'eth', 'ia', 'is', 'ix', 'on', 'or', 'os', 'ra', 'ris', 'us', 'yn', 'ix', 'ade',
  'une', 'ola', 'ane', 'iel', 'oth', 'ara', 'ine',
];

/** A pronounceable invented name such as "Kalenor" or "Vessia". */
export function inventName(rng: Rng): string {
  const start = rng.pick(STARTS);
  const withMiddle = rng.chance(0.45);
  let name = start + (withMiddle ? rng.pick(MIDDLES) : '') + rng.pick(ENDS);
  // Avoid awkward triple vowels.
  name = name.replace(/([aeiou])\1+/g, '$1').replace(/[aeiou]{3,}/g, (m) => m.slice(0, 2));
  return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];

export function roman(n: number): string {
  return ROMAN[n - 1] ?? String(n);
}

const STATION_FORMS = [
  (n: string) => `${n} Port`,
  (n: string) => `${n} Depot`,
  (n: string) => `Port ${n}`,
  (n: string) => `${n} Landing`,
  (n: string) => `${n} Base`,
  (n: string) => `${n} Yard`,
  (n: string) => `Fort ${n}`,
  (n: string) => `${n} Halt`,
];
const OUTPOST_FORMS = [
  (n: string) => `Outpost ${n}`,
  (n: string) => `${n} Relay`,
  (n: string) => `${n} Camp`,
  (n: string) => `${n} Hut`,
  (n: string) => `${n} Cache`,
];

export function stationName(rng: Rng, shipyard: boolean): string {
  const base = inventName(rng);
  return rng.pick(shipyard ? STATION_FORMS : OUTPOST_FORMS)(base);
}

const FIRST = [
  'Ada', 'Bram', 'Cleo', 'Dov', 'Esme', 'Finn', 'Greta', 'Hale', 'Ines', 'Jun', 'Kit', 'Lena', 'Milo', 'Nell',
  'Odo', 'Pia', 'Quill', 'Rosa', 'Sven', 'Tess', 'Uma', 'Vik', 'Wren', 'Xavi', 'Yara', 'Zed', 'Mags', 'Teo',
];
const LAST = [
  'Okoro', 'Tully', 'Varga', 'Lindqvist', 'Marsh', 'Adeyemi', 'Kowalski', 'Ferro', 'Nakata', 'Brandt', 'Ossa',
  'Delacroix', 'Mbeki', 'Hartley', 'Sorensen', 'Quist', 'Rahal', 'Pike', 'Voss', 'Ibarra', 'Crane', 'Moreau',
];

export function personName(rng: Rng): string {
  return `${rng.pick(FIRST)} ${rng.pick(LAST)}`;
}

const GREETINGS = [
  'Fuel is fuel. Sign here.',
  'You landed that? On purpose? Welcome.',
  'Mind the pad lights, they are new.',
  'We do not get many hulls out here. Coffee is on the left.',
  'Welcome. Please do not ask about the smell.',
  'Docking fee is waived if you stop circling and buy something.',
  'Another Line pilot. You all have the same look.',
  'Keep it short, the dust storm is due.',
  'If it flew in, we can fix it. Probably.',
  'Welcome in. The last pilot left a hat. Is it yours?',
  'Good timing. The fuel just finished thawing.',
  'You are the first visitor this week. Act impressed.',
];

export function stationGreeting(rng: Rng): string {
  return rng.pick(GREETINGS);
}
