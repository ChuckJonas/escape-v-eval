import type { Rng } from '../core/rng.ts';

const WORLDS = [
  'Tella', 'Morrow', 'Quill', 'Brine', 'Osk', 'Pell', 'Harrow', 'Nim', 'Sallow', 'Verge', 'Dunmore', 'Kestle',
  'Ondine', 'Wick', 'Farrow', 'Ember', 'Lull', 'Tarn', 'Ashby', 'Corrin', 'Mirth', 'Gant', 'Selvedge', 'Thole',
  'Ibis', 'Lantern', 'Hob', 'Juniper', 'Cask', 'Rue', 'Bellwether', 'Fathom', 'Mote', 'Larder', 'Cinder', 'Plover',
  'Sorrel', 'Anvil', 'Tansy', 'Drift', 'Candle', 'Yarrow', 'Bramble', 'Skerry', 'Merrow', 'Flint', 'Dapple', 'Wren',
  'Croft', 'Hollow', 'Isolde', 'Barrow', 'Tinder', 'Oriel', 'Gable', 'Pumice', 'Sedge', 'Nettle', 'Umber', 'Vesper',
  'Spindle', 'Marl', 'Eider', 'Loam', 'Kettle', 'Perch', 'Rook', 'Sable', 'Teasel', 'Wharf', 'Alder', 'Bobbin',
  'Chaff', 'Dibble', 'Errand', 'Fennel', 'Gimlet', 'Hasp', 'Inkwell', 'Jetty', 'Knoll', 'Lichen', 'Myrtle', 'Noggin',
  'Orrery', 'Parsley', 'Quarry', 'Ratchet', 'Saltbox', 'Thimble', 'Upland', 'Vellum', 'Whittle', 'Yonder', 'Zephyr', 'Button',
];

const STARS = [
  'Halden', 'Cepheline', 'Arcady', 'Murrow', 'Ostrava', 'Calloway', 'Benedek', 'Tamsin', 'Ravel', 'Octavo', 'Severin',
  'Lindqvist', 'Marchbank', 'Ambrose', 'Corvane', 'Delacroix', 'Eastlake', 'Fenwick', 'Galatea', 'Holloway', 'Ingram',
  'Jessamine', 'Kirkwall', 'Leander', 'Montague', 'Northcote', 'Oberon', 'Pemberton', 'Quillon', 'Rosalind', 'Sinclair',
  'Thackeray', 'Ulverton', 'Valerian', 'Winslow', 'Yardley', 'Zennor', 'Astrid', 'Blackwood', 'Carrow', 'Dunwich',
];

const KEEPERS = [
  'Bo Tanaka', 'Agnes Pruitt', 'Old Ferris', 'Dov Marek', 'Lucinda Oyelaran', 'Captain Biscuit', 'Hester Vane-Low',
  'Pim', 'Ruth Abernathy', 'Tomas Quell', 'Unit 12-B', 'Ottoline Grey', 'Sanjay Holt', 'Mags', 'Father Ignatius',
  'Wilhelmina Post', 'Kit Sorensen', 'The Hendricks Twins', 'Nadia Frost', 'Gus Applewhite', 'Ivo Lem', 'Pearl',
];

/** Hands out names without repeats inside one star system. */
export class NamePool {
  private worlds: string[];
  private keepers: string[];

  constructor(rng: Rng) {
    this.worlds = rng.shuffle(WORLDS);
    this.keepers = rng.shuffle(KEEPERS);
  }

  world(): string {
    return this.worlds.pop() ?? 'Nowhere';
  }

  keeper(): string {
    return this.keepers.pop() ?? 'Night Clerk';
  }
}

/** Star names repeat only after the list is used up, and then get a number. */
export function starName(order: number, offset: number): string {
  const n = STARS.length;
  const name = STARS[(order * 17 + offset) % n]!;
  const lap = Math.floor(order / n);
  return lap === 0 ? name : `${name} ${lap + 1}`;
}
