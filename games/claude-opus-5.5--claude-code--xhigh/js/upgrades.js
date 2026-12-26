/* Escape-V — ship upgrades. Each upgrade costs money and adds dry mass, so
 * every purchase is a trade: more capability, less acceleration and delta-v.
 * Stats are always recomputed from the installed list (see computeStats). */
(function (EV) {
  'use strict';
  const S = EV.CFG.SHIP;
  const L = EV.CFG.LANDING;

  // stack: how many may be installed; req: upgrade that must be installed first
  const LIST = [
    { id: 'tank', name: 'Auxiliary tank', price: 380, mass: 0.35, stack: 3, icon: '▮',
      desc: '+1.6 t fuel capacity. More range, but a heavier ship.', apply: (s) => { s.fuelCap += 1.6; } },
    { id: 'engine2', name: 'Kestrel Mk2 engine', price: 650, mass: 0.6, stack: 1, icon: '▲',
      desc: 'Thrust 240 → 340 kN. Lifts off heavy worlds.', apply: (s) => { s.thrust = Math.max(s.thrust, 340); } },
    { id: 'engine3', name: 'Torch Mk3 engine', price: 1500, mass: 1.3, stack: 1, req: 'engine2', icon: '▲',
      desc: 'Thrust → 480 kN. Needed for the heaviest worlds.', apply: (s) => { s.thrust = Math.max(s.thrust, 480); } },
    { id: 'nozzle', name: 'Vacuum nozzle', price: 820, mass: 0.25, stack: 1, icon: '◗',
      desc: 'Exhaust 600 → 760 m/s: +27% delta-v per tonne, but 10% less thrust.', apply: (s) => { s.ve = 760; s.thrustMul *= 0.9; } },
    { id: 'armor', name: 'Armor plating', price: 340, mass: 0.7, stack: 2, icon: '▣',
      desc: '+40 hull. Survives more debris and rough landings.', apply: (s) => { s.hullMax += 40; } },
    { id: 'struts', name: 'Shock struts', price: 300, mass: 0.25, stack: 1, icon: '⟂',
      desc: 'Safe touchdown 6 → 9 m/s and 20° → 30° tilt.', apply: (s) => { s.safeSpeed = 9; s.safeTilt = 30; s.fatalSpeed = 20; } },
    { id: 'gyro', name: 'Control gyros', price: 240, mass: 0.12, stack: 1, icon: '↻',
      desc: 'Turning 75% stronger. Snappier attitude control.', apply: (s) => { s.rcsAccel *= 1.75; } },
    { id: 'heat', name: 'Heat shield', price: 520, mass: 0.5, stack: 1, icon: '☀',
      desc: 'Stellar heat damage ×0.25. Dive close to stars for slingshots.', apply: (s) => { s.heatFactor = EV.CFG.HAZARD.shieldFactor; } },
    { id: 'rad', name: 'Radiation vault', price: 600, mass: 0.6, stack: 1, icon: '☢',
      desc: 'Radiation damage ×0.25. Pulsar beams and radiation belts.', apply: (s) => { s.radFactor = EV.CFG.HAZARD.shieldFactor; } },
    { id: 'computer', name: 'Flight computer', price: 880, mass: 0.1, stack: 1, icon: '⌬',
      desc: 'Autopilot (A key / AUTO button): auto-land, circularize, match target speed.', apply: (s) => { s.computer = true; } },
    { id: 'scanner', name: 'Long-range scanner', price: 450, mass: 0.1, stack: 1, icon: '◎',
      desc: 'Predicted path 150 s → 360 s. Cruise range +25% (2.7 → 3.4 ly).', apply: (s) => { s.horizon = EV.CFG.PRED.horizonScanner; s.scanner = true; } },
    { id: 'cryo', name: 'Cryo bay', price: 560, mass: 0.35, stack: 1, icon: '❄',
      desc: 'Escape speed needed for interstellar cruises −35%.', apply: (s) => { s.cryo = 0.65; } },
  ];
  const BY_ID = Object.fromEntries(LIST.map((u) => [u.id, u]));

  /** Ship stats from the installed upgrade ids (array, duplicates allowed for stacks). */
  function computeStats(installed) {
    const s = {
      dryMass: S.dryMass, fuelCap: S.fuelCap, thrust: S.thrust, thrustMul: 1, ve: S.ve,
      rcsAccel: S.rcsAccel, hullMax: S.hull, safeSpeed: L.safeSpeed, safeTilt: L.safeTilt,
      fatalSpeed: L.fatalSpeed, heatFactor: 1, radFactor: 1, horizon: EV.CFG.PRED.horizon,
      computer: false, scanner: false, cryo: 1,
    };
    for (const id of installed) {
      const u = BY_ID[id];
      if (!u) continue;
      s.dryMass += u.mass;
      u.apply(s);
    }
    s.thrust *= s.thrustMul;
    return s;
  }

  function count(installed, id) { return installed.filter((x) => x === id).length; }

  /** Why an upgrade can't be bought right now, or null. */
  function blocker(installed, id, money) {
    const u = BY_ID[id];
    if (count(installed, id) >= u.stack) return 'Installed';
    if (u.req && !installed.includes(u.req)) return `Needs ${BY_ID[u.req].name}`;
    if (money < u.price) return 'Not enough credits';
    return null;
  }

  EV.Upgrades = { LIST, BY_ID, computeStats, count, blocker };
})(window.EV = window.EV || {});
