import type { Rng } from '../core/rng.ts';

const STAR_HEADS = [
  'Al', 'Bel', 'Cas', 'Dor', 'El', 'Fen', 'Gal', 'Hes', 'Ish', 'Jun', 'Kar', 'Lor', 'Mir', 'Nav', 'Or',
  'Per', 'Quil', 'Ras', 'Sol', 'Tar', 'Ul', 'Ver', 'Wes', 'Yar', 'Zan',
];
const STAR_TAILS = [
  'adra', 'amir', 'anth', 'aris', 'ebar', 'edon', 'enna', 'ergo', 'essa', 'ibis', 'iden', 'imar', 'ione',
  'orin', 'ossa', 'oval', 'ubra', 'umen', 'yra', 'ax',
];
const WORLD_HEADS = [
  'Am', 'Bram', 'Cinn', 'Dapp', 'Ed', 'Fig', 'Gorm', 'Hob', 'Ink', 'Jass', 'Kett', 'Lum', 'Marr', 'Nett',
  'Ott', 'Pell', 'Quor', 'Rusk', 'Sedg', 'Tamm', 'Umb', 'Vell', 'Wick', 'Yarr', 'Zest', 'Thist', 'Brack', 'Moss',
];
const WORLD_TAILS = ['a', 'el', 'er', 'ia', 'ick', 'le', 'o', 'on', 'ow', 'um', 'y', 'ing', 'et', 'and'];
const MOON_NAMES = [
  'Pip', 'Dot', 'Nub', 'Bee', 'Tuck', 'Olly', 'Fitz', 'Mote', 'Crumb', 'Wren', 'Pea', 'Jot', 'Minnow', 'Button',
  'Lark', 'Sprat', 'Thimble', 'Bobbin', 'Acorn', 'Tansy', 'Clove', 'Nettle', 'Plum', 'Sorrel', 'Juniper', 'Mallow',
  'Teasel', 'Cricket', 'Pebble', 'Marble', 'Penny', 'Farthing', 'Tuppence', 'Biscuit', 'Crouton', 'Radish',
];
const DERELICT_NAMES = [
  'SS Patience', 'SS Second Opinion', 'SS Probably Fine', 'SS Long Weekend', 'SS Overdue', 'SS Gentle Reminder',
  'SS Regards', 'SS Loose Change', 'SS Good Intentions', 'SS Unread', 'SS Return to Sender', 'SS Mild Concern',
];
const PEOPLE_FIRST = [
  'Ada', 'Bruno', 'Celeste', 'Dmitri', 'Edda', 'Farouk', 'Greta', 'Hiro', 'Imani', 'Jonas', 'Kiri', 'Lucian',
  'Mabel', 'Nils', 'Oksana', 'Priya', 'Quentin', 'Rosa', 'Stellan', 'Tove', 'Umar', 'Vera', 'Wilhelm', 'Yusuf', 'Zadie',
];
const PEOPLE_LAST = [
  'Abernathy', 'Bloom', 'Castellan', 'Drummond', 'Eklund', 'Finch', 'Grabowski', 'Halloran', 'Ito', 'Jellicoe',
  'Kowal', 'Lindqvist', 'Mbeki', 'Novak', 'Osei', 'Pemberton', 'Quist', 'Rasmussen', 'Sato', 'Thackeray', 'Vance', 'Wu',
];

export function starName(rng: Rng): string {
  return rng.pick(STAR_HEADS) + rng.pick(STAR_TAILS);
}

/** Hands out names that do not repeat within one star system. */
export class NamePool {
  private readonly rng: Rng;
  private readonly used = new Set<string>();

  constructor(rng: Rng) {
    this.rng = rng;
  }

  world(): string {
    return this.unique(() => this.rng.pick(WORLD_HEADS) + this.rng.pick(WORLD_TAILS));
  }

  moon(): string {
    return this.unique(() => this.rng.pick(MOON_NAMES));
  }

  derelict(): string {
    return this.unique(() => this.rng.pick(DERELICT_NAMES));
  }

  private unique(make: () => string): string {
    let name = make();
    for (let i = 0; i < 20 && this.used.has(name); i++) name = make();
    this.used.add(name);
    return name;
  }
}

export function personName(rng: Rng): string {
  return `${rng.pick(PEOPLE_FIRST)} ${rng.pick(PEOPLE_LAST)}`;
}
