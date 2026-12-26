// Upgrades and the ship performance they produce.
export const UPGRADES = {
  engine: { name: 'Main engine', prices: [600, 1500, 3200], info: ['Thrust 46 → 56. Shorter burns; lifts off heavy iron worlds.', 'Thrust 56 → 68. Climbs out of giant wells.', 'Thrust 68 → 82. Outruns almost anything.'] },
  tank: { name: 'Fuel tank', prices: [450, 1100, 2400], info: ['Capacity 900 → 1400 Δv.', 'Capacity 1400 → 2000 Δv.', 'Capacity 2000 → 2800 Δv.'] },
  nozzle: { name: 'Efficient nozzle', prices: [700, 1800], info: ['Burn 18% less fuel.', 'Burn 32% less fuel than stock.'] },
  hull: { name: 'Hull plating', prices: [450, 1100, 2400], info: ['Hull 100 → 145.', 'Hull 145 → 200.', 'Hull 200 → 280.'] },
  legs: { name: 'Landing struts', prices: [350, 900], info: ['Safe touchdown 15 → 19 m/s.', 'Safe touchdown 19 → 24 m/s.'] },
  rcs: { name: 'RCS thrusters', prices: [300], info: ['Turns and stops 60% faster.'] },
  nav: { name: 'Nav computer', prices: [400, 1200], info: ['Predicted path 2 → 4 min. NEW: burn preview shows where a short burn would take you.', 'Predicted path 8 min. Route search looks far enough to find slingshots.'] },
  heat: { name: 'Heat shield', prices: [700], info: ['Blocks 85% of heat. Opens Cinder, star dives and hot systems.'] },
  rad: { name: 'Radiation shield', prices: [800], info: ['Blocks 90% of radiation. Opens the inner moons of giants.'] },
  scoop: { name: 'Fuel scoop', prices: [1200], info: ['Skim a gas giant\'s upper atmosphere to refuel for free.'] },
  jump: { name: 'Jump drive', prices: [1500, 3200, 6500], info: ['Reach the 6 neighbouring stars.', 'Reach ring 2: blue giants and black holes.', 'No range limit.'] },
  autoland: { name: 'Landing computer', prices: [800], info: ['Press L to land on the nearest body, or on a beacon you target.'] },
  orbiter: { name: 'Orbit autopilot', prices: [600], info: ['Press O to circularise into a stable orbit.'] },
};

export function performance(levels) {
  const at = (id, values) => values[levels[id] || 0];
  return {
    thrust: at('engine', [46, 56, 68, 82]),
    tank: at('tank', [900, 1400, 2000, 2800]),
    burn: at('nozzle', [1, 0.82, 0.68]),
    hull: at('hull', [100, 145, 200, 280]),
    safeSpeed: at('legs', [15, 19, 24]),
    spin: at('rcs', [3.2, 4.2]),
    turnAccel: at('rcs', [7, 11.5]),
    horizon: at('nav', [120, 240, 480]),
    heatFactor: at('heat', [1, 0.15]),
    radFactor: at('rad', [1, 0.1]),
    scoop: !!levels.scoop,
    jumpRing: at('jump', [0, 1, 2, 99]),
    autoland: !!levels.autoland,
    orbiter: !!levels.orbiter,
  };
}

export const sellValue = (id, level) => Math.round(UPGRADES[id].prices[level - 1] * 0.6);
