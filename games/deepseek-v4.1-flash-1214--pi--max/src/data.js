/* ==========================================================================
 * ESCAPE-V — data.js
 * Tuning constants, upgrade catalogue, body archetypes and name banks.
 * ========================================================================== */

const VERSION = '1.0';

/* ---------- flight model ---------- */
const SHIP_LEN = 11;              // visual length in world km
const SHIP_CONTACT_R = 4.4;       // body collision radius (ship centre to surface)
const RCS_ACC = 3.1;              // rad/s², both manual turn and stabiliser
const STAB_DELAY = 0.18;          // seconds of coast after releasing turn before stabiliser fires
const THROTTLE_UP = 1 / 0.70;     // throttle spool-up per second
const THROTTLE_DOWN = 1 / 0.45;   // Landing Computer throttle ease-down per second (manual release cuts)
const LAUNCH_KICK = 7.0;          // outward nudge on lift-off (km/s)
const LAUNCH_THROTTLE = 0.35;     // engine throttle assigned at lift-off
const LAUNCH_CLEAR = 8.0;         // km above surface before lift-off guard expires

const BASE_THRUST = 34;           // km/s² at full throttle, level 0
const BASE_BURN = 6.2;            // fuel units per second at full throttle, level 0
const BASE_FUEL = 100;
const BASE_HULL = 100;
const FUEL_TANK_STEP = 35;
const HULL_STEP = 30;
const ENGINE_THRUST_STEP = 0.18;
const ENGINE_BURN_STEP = 0.08;
const WARP_FACTORS = [6, 10, 15];

const PRED_HORIZON = 240;         // seconds of coasting shown by guidance
const WARN_TTI = 5.0;             // impacts become warnings inside this many seconds

/* ---------- landing envelope ---------- */
const SAFE_TILT = 28 * DEG;
const FATAL_TILT = 68 * DEG;

/* ---------- hazards & gates ---------- */
const HEAT_RATE = 38;             // heat units/s at stellar surface edge
const HEAT_COOL = 12;
const RAD_RATE = 24;
const RAD_COOL = 7;
const GATE_TRIGGER_R = 30;
const GATE_ARRIVAL_OFFSET = 76;
const SIGNAL_CLAIM_R = 38;
const HEAT_LEVEL_NAMES = { heat: ['Scorched', 'Molten'], rad: ['Tainted', 'Irradiated'] };

/* ---------- camera ---------- */
const CAM_ZOOM_RATE = 3.2;
const CAM_PAN_RATE = 5.0;
const CAM_KEY_ZOOM_RATE = 1.45;   // log2 zoom units per second while holding - / =
const CAM_MAX_ZOOM = 7.5;         // px per km
const CAM_MIN_ZOOM = 0.05;

/* ---------- upgrades ---------- */
function thrustAt(level) {
  return BASE_THRUST * (1 + ENGINE_THRUST_STEP * level);
}
function burnAt(level) {
  return BASE_BURN * (1 + ENGINE_BURN_STEP * level);
}
function maxHullAt(level) {
  return BASE_HULL + HULL_STEP * level;
}
function fuelCapAt(level) {
  return BASE_FUEL + FUEL_TANK_STEP * level;
}
function warpAt(level) {
  return WARP_FACTORS[clamp(level, 0, WARP_FACTORS.length - 1)];
}

const UPGRADES = [
  {
    id: 'engine', name: 'Ion Nozzle', glyph: '▲', max: 4,
    costs: [260, 480, 820, 1280],
    desc: 'A wider throat and hotter coil. Noticeably punchier launches.',
    effect: (l) => `Thrust ${thrustAt(l).toFixed(1)} km/s² · burn ${burnAt(l).toFixed(1)}/s`,
  },
  {
    id: 'tank', name: 'Extended Tank', glyph: '▤', max: 4,
    costs: [180, 320, 520, 760],
    desc: 'More fuel capacity, fitted behind the cabin.',
    effect: (l) => `Fuel capacity ${fuelCapAt(l)}`,
  },
  {
    id: 'hull', name: 'Ablative Plating', glyph: '⬡', max: 4,
    costs: [200, 360, 580, 840],
    desc: 'Layered ceramic plates. Takes more punishment before failing.',
    effect: (l) => `Max hull ${maxHullAt(l)}`,
  },
  {
    id: 'thermal', name: 'Thermal Plating', glyph: '☀', max: 2,
    costs: [420, 760],
    desc: 'Reflective skin. Resists stellar heat; unlocks Scorched (I) and Molten (II) worlds.',
    effect: (l) => `Heat & surface tolerance ${['none', 'Scorched worlds', 'Molten worlds'][l]}`,
  },
  {
    id: 'rad', name: 'Rad Shielding', glyph: '☢', max: 2,
    costs: [380, 700],
    desc: 'Dense shielding. Resists radiation belts; unlocks Tainted (I) and Irradiated (II) worlds.',
    effect: (l) => `Rad tolerance ${['none', 'Tainted worlds', 'Irradiated worlds'][l]}`,
  },
  {
    id: 'warp', name: 'Warp Coil', glyph: '≫', max: 2,
    costs: [340, 720],
    desc: 'A steadier fold field. Time warp runs faster while W is held. Controls stay unchanged.',
    effect: (l) => `Time warp ×${WARP_FACTORS[l]} (release W for ×1)`,
  },
  {
    id: 'lander', name: 'Landing Computer', glyph: '⌖', max: 1,
    costs: [620],
    desc: 'Assisted descent using the real RCS and engine. Off until toggled with L or LAND.',
    effect: (l) => (l ? 'Installed · toggle with L' : 'Not installed'),
  },
  {
    id: 'scanner', name: 'Resonance Scanner', glyph: '◈', max: 1,
    costs: [480],
    desc: 'Reveals drifting derelict signals. Fly within 38 km to claim their salvage.',
    effect: (l) => (l ? 'Derelict signals revealed' : 'Not installed'),
  },
];
const UPGRADE_BY_ID = {};
for (const u of UPGRADES) UPGRADE_BY_ID[u.id] = u;
const SELL_REFUND = 0.45;

function upgradeBuyPrice(def, nextLevel, priceMul) {
  return Math.max(5, roundTo(def.costs[nextLevel] * (priceMul || 1), 5));
}
function upgradeSellPrice(def, ownedLevel) {
  if (ownedLevel <= 0) return 0;
  return Math.round(def.costs[ownedLevel - 1] * SELL_REFUND);
}
function hazardRequirementMet(ship, body) {
  if (!body.surfaceHazard) return true;
  const lvl = ship.upgrades[body.surfaceHazard.type] || 0;
  return lvl >= body.surfaceHazard.level;
}

/* ---------- body archetypes ---------- */

const ARCHETYPES = {
  rock: {
    landable: true, style: 'rock', R: [18, 30], g: [8, 12],
    palette: { base: '#7c888c', dark: '#343f45', light: '#c2c7bd', accent: '#6b5949', atmo: '#8fb1bd' },
    atmo: 0.25,
  },
  ocean: {
    landable: true, style: 'ocean', R: [26, 38], g: [9, 12],
    palette: { base: '#2a7f99', dark: '#0e3b57', light: '#86d3ce', accent: '#d8c89f', atmo: '#7fe0ea' },
    atmo: 0.85,
  },
  desert: {
    landable: true, style: 'rock', R: [20, 32], g: [8, 11],
    palette: { base: '#b2764b', dark: '#573426', light: '#e8ba84', accent: '#8d4930', atmo: '#f0b27a' },
    atmo: 0.5,
  },
  ice: {
    landable: true, style: 'ice', R: [18, 30], g: [6, 9],
    palette: { base: '#9ecbd2', dark: '#46778e', light: '#f0fbfb', accent: '#c6e8ec', atmo: '#a9e8f4' },
    atmo: 0.55,
  },
  lava: {
    landable: true, style: 'lava', R: [18, 30], g: [9, 12],
    palette: { base: '#4a2b2d', dark: '#1b1215', light: '#ff9648', accent: '#ffbf55', atmo: '#ff7c44' },
    atmo: 0.7, glow: '#ff6a2a',
  },
  toxic: {
    landable: true, style: 'toxic', R: [22, 34], g: [8, 11],
    palette: { base: '#6e8d48', dark: '#2c4027', light: '#d6dc7e', accent: '#a7bb50', atmo: '#b9e56d' },
    atmo: 0.8,
  },
  scorched: {
    landable: true, style: 'rock', R: [18, 30], g: [8, 12],
    palette: { base: '#70534a', dark: '#302421', light: '#c09372', accent: '#d77a42', atmo: '#e6a17a' },
    atmo: 0.2,
  },
  gas: {
    landable: false, style: 'bands', R: [32, 42], g: [7, 10],
    palettes: [
      { base: '#c48a58', dark: '#6c4432', light: '#f4d19e', accent: '#a35d41', atmo: '#f0bd88' },
      { base: '#8f6cb0', dark: '#44325f', light: '#dcc4ee', accent: '#b08bce', atmo: '#c9a7ec' },
      { base: '#4f8fa2', dark: '#24465e', light: '#b4e2e7', accent: '#73b8c9', atmo: '#9bdfea' },
    ],
    atmo: 0.75,
  },
  icegiant: {
    landable: false, style: 'bands', R: [26, 36], g: [6, 9],
    palettes: [
      { base: '#4f9fc0', dark: '#214c6c', light: '#bce8f1', accent: '#78c1d6', atmo: '#a3e2f2' },
      { base: '#5585b8', dark: '#233c68', light: '#b6d6ef', accent: '#7aa9d4', atmo: '#a2cbf0' },
    ],
    atmo: 0.65,
  },
};

/* ---------- stars ---------- */
// `R` and `mu` are base values for a scale-1 system. generateSystem scales them.
const STAR_TYPES = {
  yellow: {
    label: 'Yellow dwarf', R: 108, mu: 1.9e6, heatMul: 2.35, heat: 1.0,
    core: '#fff7d6', mid: '#ffd06a', edge: '#f39a3d', glow: '#ffb65a', corona: '#ffe6a6',
  },
  orange: {
    label: 'Orange dwarf', R: 94, mu: 1.65e6, heatMul: 2.2, heat: 0.9,
    core: '#fff0c8', mid: '#ffb35a', edge: '#d96c32', glow: '#f08f48', corona: '#ffd59c',
  },
  red: {
    label: 'Red dwarf', R: 78, mu: 1.25e6, heatMul: 2.1, heat: 0.8,
    core: '#ffd9b0', mid: '#ff8050', edge: '#b83b2c', glow: '#e8563a', corona: '#ff9b70',
  },
  white: {
    label: 'White star', R: 72, mu: 2.25e6, heatMul: 2.45, heat: 1.2,
    core: '#ffffff', mid: '#d5ecff', edge: '#86b5ee', glow: '#a9d1ff', corona: '#e7f4ff',
  },
  blue: {
    label: 'Blue giant', R: 122, mu: 3.05e6, heatMul: 2.85, heat: 1.6,
    core: '#f4f8ff', mid: '#8fbcff', edge: '#3f6de0', glow: '#5f90ff', corona: '#b9d4ff',
  },
  neutron: {
    label: 'Neutron star', R: 13, mu: 2.6e6, heatMul: 6.5, heat: 1.7, neutron: true,
    core: '#ffffff', mid: '#bfe9ff', edge: '#6fb5ff', glow: '#7ac8ff', corona: '#d8f2ff',
  },
  blackhole: {
    label: 'Black hole', R: 30, mu: 3.3e6, heatMul: 0, heat: 0, blackhole: true,
    core: '#05070b', mid: '#0b1018', edge: '#202b3c', glow: '#f2a65a', corona: '#ffcf87',
  },
};

const STAR_CHOICES = [
  // [maxIndexInclusive, [types...]]
  [1, ['orange', 'red', 'yellow']],
  [3, ['yellow', 'orange', 'white', 'red', 'blue']],
  [5, ['white', 'blue', 'orange', 'red', 'white']],
  [8, ['blue', 'white', 'neutron', 'binary', 'red']],
  [99, ['blackhole', 'neutron', 'blue', 'binary', 'white']],
];

/* ---------- name banks ---------- */
const SYSTEM_PREFIX = [
  'Vela', 'Kestrel', 'Halcyon', 'Marrow', 'Orison', 'Pellucid', 'Vantage', 'Caldera',
  'Umbra', 'Lumen', 'Nadir', 'Erebus', 'Sable', 'Ionia', 'Warden', 'Aster', 'Rook',
  'Threnody', 'Cinder', 'Beryl', 'Tessellate', 'Quill', 'Morrow', 'Soter', 'Vesper',
  'Yarrow', 'Zephyr', 'Anvil', 'Brume', 'Cobalt', 'Dross', 'Elowen', 'Fathom', 'Grist',
];
const SYSTEM_SUFFIX = [
  'Reach', 'Drift', 'Gate', 'Expanse', 'Hollow', 'Verge', 'Rift', 'Cascade', 'Exile',
  'Run', 'Wake', 'Span', 'Deep', 'Fold', 'Passage', 'Margin',
];
const PLANET_NAMES = [
  'Arden', 'Brak', 'Cyra', 'Dune', 'Eos', 'Fenn', 'Gale', 'Hesper', 'Iris', 'Jove',
  'Koru', 'Lumen', 'Mica', 'Nadir', 'Orin', 'Pike', 'Quill', 'Rhea', 'Sable', 'Tarn',
  'Umber', 'Vesper', 'Wren', 'Xanthe', 'Yarrow', 'Zephyr', 'Brine', 'Cairn', 'Delve',
  'Ember', 'Flint', 'Glimmer', 'Hearth', 'Isle', 'Juniper', 'Kelp', 'Loam', 'Moss',
  'Nettle', 'Opal', 'Pallas', 'Quartz', 'Rime', 'Slate', 'Thistle', 'Ula', 'Verdant',
];
const MOON_SUFFIX = ['I', 'II', 'III', 'IV', 'a', 'b', 'c'];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];
const STATION_PREFIX = ['Spacedock', 'Relay', 'Anchorage', 'Depot', 'Waystation', 'Landing', 'Exchange', 'Haven'];
const PAD_PREFIX = ['Field Pad', 'Beacon', 'Fabricator', 'Outpost', 'Camp', 'Cache'];

/* ---------- objective text banks ---------- */
const DELIVER_TITLES = ['Cold Chain', 'Last Mile', 'Spare Parts', 'Medicine Run', 'Seed Vault', 'Mail Call', 'Pump Relay', 'Glassbloom'];
const DELIVER_DESC = [
  'A sealed crate needs to reach {name}. Set down gently.',
  'Sign for the crate, fly it to {name}, and land on the pad.',
  'The buyer at {name} is tapping their foot. Land to deliver.',
];
const SURVEY_TITLES = ['Wake Chart', 'Quiet Sky', 'Magnetic Yawn', 'Long Look', 'Deep Reading', 'Hush Survey'];
const EXPRESS_TITLES = ['Hot Freight', 'Clockwork', 'Rush Job', 'Perishables', 'Redline Delivery'];
const RESCUE_TITLES = ['Stranded Surveyor', 'Lost Boots', 'Distress Call', 'One More Seat'];
const SIDE_TITLES = ['Odd Job', 'Local Contract', 'Side Haul', 'Neighbourly Favour'];

/* ---------- story ---------- */
const STORY = {
  intro: [
    ['MOTH', "Morning, pilot. Haven Spacedock cleared you for a milk run to Kestrel. I've heard that before."],
    ['JUNO', "Kestrel's relay is down. Take the crate over and mind the landing — the moon's small, but it bites."],
  ],
  tips: {
    lift: 'Hold SPACE to lift off. The pad releases you automatically.',
    turn: '← / → turn with RCS. The stabiliser stops your spin after you let go.',
    prograde: 'Hold ↑ to point prograde. Hold SPACE to burn toward your target.',
    retrograde: 'Hold ↓ to flip retrograde and slow down before you arrive.',
    land: 'Land upright and slow. Watch the amber FLIGHT CONSOLE for descent, drift and tilt.',
    station: 'Touchdown. Press ENTER to open the station — fuel, repairs, refits and contracts.',
    map: 'Press T for the Nav Map, Tab to cycle missions, and hold W for time warp.',
  },
  firstLanding: [['JUNO', 'Beautiful touchdown. Fuel, repairs and a better nozzle are waiting in the station.']],
  firstStation: [['MOTH', 'That is a refit bay. Upgrades are real metal, not vibes — and you can sell them back if you get desperate.']],
  firstJump: [['MOTH', 'Gate signature matches the V-frequency. Somebody built a road out here and forgot to leave a map.']],
  firstDamage: [['MOTH', 'Hull breached. That was not a landing, that was an opinion.']],
  firstSalvage: [['JUNO', 'Salvage claim logged. That is spendable credit — it will not raise your mission score, but it buys fuel and plating.']],
  firstUpgrade: [['MOTH', 'New hardware fitted. Try not to void the warranty in the first minute.']],
  starLines: {
    blackhole: [['MOTH', 'That is a black hole. The bright ring is not an invitation.']],
    neutron: [['MOTH', 'Pulsar wind on the sensors. Give it a very wide berth.']],
    binary: [['MOTH', 'Two suns. Twice the heat, twice the gravity, one very confused compass.']],
    blue: [['MOTH', 'Blue giant. Hot temper. Keep clear unless your thermal plating is up to it.']],
  },
  milestones: {
    1: [['JUNO', "You're past Vela Reach now. The charts get thin from here; trust your coast line."]],
    3: [['MOTH', 'Radiation counts are climbing. If you see a purple belt, it is not a nebula. It is a warning.']],
    5: [['JUNO', 'Half the lanes out here are uncharted. Some planets are hot enough to eat your hull — check the map before you land.']],
    8: [['MOTH', 'The V-signal is getting louder. Whatever Escape-V is, somebody wanted us to find it.']],
    12: [['MOTH', 'Another jump, another impossible little solar system. I am starting to like the people who built this.']],
  },
  jumpGeneric: [
    ['MOTH', 'Gate folded clean. New stars, same bills.'],
    ['JUNO', 'Signal locked. Keep following the V.'],
    ['MOTH', 'Sensors show a fresh pile of rocks. Try not to kiss any of them.'],
  ],
  quips: [
    ['MOTH', 'Crate delivered. Nobody clapped.'],
    ['JUNO', 'Payment cleared. Spend it before the ship does.'],
    ['MOTH', 'Textbook. Mostly.'],
  ],
  missions: {
    expire: [['JUNO', 'Window closed. The client is sulking; I reassigned you something else.']],
    cancelledJump: [['JUNO', 'Local contracts dropped when you jumped. New board, same pilot.']],
  },
};

const DANGER_LABELS = [
  [0, 'SAFE HARBOR'],
  [2, 'CHARTED'],
  [4, 'UNRULY'],
  [6, 'HOSTILE'],
  [8, 'FORBIDDEN'],
  [9999, 'ABYSSAL'],
];
function dangerLabel(index) {
  for (const [limit, label] of DANGER_LABELS) if (index <= limit) return label;
  return 'ABYSSAL';
}
