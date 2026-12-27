// Name generation for stars, worlds, stations and ships.

const START = ['Al', 'Ar', 'Bel', 'Cal', 'Cer', 'Dra', 'El', 'Fen', 'Gal', 'Hel', 'Il', 'Jun', 'Kes', 'Lor', 'Mal', 'Mir', 'Nar', 'Or', 'Pel', 'Quil', 'Ros', 'Sel', 'Tal', 'Um', 'Vel', 'Wren', 'Xan', 'Yr', 'Zel'];
const MIDDLE = ['a', 'e', 'i', 'o', 'u', 'ae', 'ia', 'ei', 'au'];
const END = ['dor', 'lith', 'mar', 'nis', 'ra', 'ris', 'ron', 'sa', 'th', 'tis', 'vane', 'wen', 'x', 'nia', 'dra', 'lux', 'mir', 'var'];

export function starName(rng) {
  return rng.pick(START) + rng.pick(MIDDLE) + rng.pick(END);
}

const WORLDS = ['Anvil', 'Bramble', 'Cinder', 'Dune', 'Ember', 'Fallow', 'Gannet', 'Harrow', 'Ivory', 'Jasper', 'Kettle', 'Loam', 'Marrow', 'Nettle', 'Ochre', 'Pumice', 'Quartz', 'Rime', 'Sable', 'Tallow', 'Umber', 'Vesta', 'Wick', 'Yarrow', 'Zinc', 'Bellows', 'Clover', 'Damson', 'Flint', 'Garnet', 'Hazel', 'Juniper', 'Lantern', 'Mallow', 'Orchid', 'Peat', 'Russet', 'Slate', 'Thistle', 'Whin'];
const MOONS = ['Pip', 'Bit', 'Crumb', 'Dot', 'Fig', 'Grit', 'Hob', 'Kin', 'Lop', 'Mite', 'Nib', 'Pebble', 'Scrap', 'Tuck', 'Wisp', 'Nub', 'Tic', 'Button', 'Acorn', 'Sprig'];

export function worldName(rng, used) {
  return unique(rng, WORLDS, used, () => starName(rng));
}

export function moonName(rng, used) {
  return unique(rng, MOONS, used, () => `${rng.pick(MOONS)} ${rng.pick(['Minor', 'II', 'B'])}`);
}

function unique(rng, pool, used, fallback) {
  for (let i = 0; i < 20; i++) {
    const name = rng.pick(pool);
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  const name = fallback();
  used.add(name);
  return name;
}

const STATION_FORMS = ['{} Dock', 'Port {}', '{} Yard', '{} Post', "{}'s Rest", '{} Halt', 'Camp {}', '{} Station', 'Fort {}', '{} Works'];
const STATION_WORDS = ['Tinker', 'Gull', 'Copper', 'Lamp', 'Kite', 'Marlin', 'Bramble', 'Onion', 'Sparrow', 'Haddock', 'Puffin', 'Bellweather', 'Anchor', 'Magpie', 'Cricket', 'Old Salt', 'Penny', 'Lantern', 'Biscuit', 'Wren', 'Plover', 'Kettle'];

export function stationName(rng, used) {
  for (let i = 0; i < 20; i++) {
    const name = rng.pick(STATION_FORMS).replace('{}', rng.pick(STATION_WORDS));
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  return `Station ${rng.int(2, 99)}`;
}

export const SHIP_NAMES = ['Kestrel', 'Puffin', 'Sparrow', 'Swift', 'Wagtail', 'Curlew', 'Dunlin', 'Osprey', 'Merlin', 'Plover', 'Siskin', 'Teal', 'Avocet', 'Bunting', 'Godwit', 'Nightjar'];
