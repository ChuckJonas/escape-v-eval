// Flying lessons for a new pilot: one short line that follows what the ship is
// doing. It runs through the four training missions, then only speaks up for
// things met for the first time.

import { touchdownReadout } from '../game/readouts.js';
import { sells } from '../game/upgrades.js';
import { fmtMoney } from '../core/format.js';
import { wrapAngle } from '../core/math.js';

export function hintFor(game, touch) {
  if (game.status !== 'playing') return null;
  const ship = game.ship;
  const engine = touch ? 'ENGINE' : 'SPACE';
  const turn = touch ? '⟲ ⟳' : '← →';
  const retro = touch ? 'RETRO' : '↓';
  const warp = touch ? 'WARP' : 'W';
  const station = game.currentStation();

  if (game.encounters.tow) return game.encounters.pinned() ? 'Gus is bringing a booster. Sit tight.' : 'Gus is bringing fuel. Sit tight.';
  if (game.encounters.flare?.eta !== undefined) return 'Solar flare coming: put a planet or moon between you and the star.';
  if (ship.fuel < 1 && ship.mode === 'flying') return 'Out of fuel. Coast it out: Gus, the tow drone, comes to a ship adrift.';

  if (game.autopilot?.status === 'HOVERING') return `Hovering burns fuel. Take over and set down when you are ready.`;

  const readout = touchdownReadout(game);
  if (readout && readout.grade !== 'safe' && !readout.docking && readout.altitude < 160 && readout.sink > 3) {
    const v = game.relativeVelocity(game.cache.at(ship.motion.t));
    const aimed = Math.abs(wrapAngle(Math.atan2(-v.y, -v.x) - ship.angle)) < 0.25;
    return aimed
      ? `Too hard to land like that. Your aim is good: fire ${engine} to brake.`
      : `Too hard to land like that. Hold ${retro} to aim against your motion, then fire ${engine}.`;
  }

  const training = game.missions.mainIndex < 4;
  const mission = game.missions.main;
  const goal = mission.stages[mission.stage];
  const onMain = game.target?.type === 'mission' && game.target.id === mission.id;

  if (station && station.station.offers.includes('fuel') && ship.fuel < game.stats.fuelMax * 0.45) {
    return touch ? 'Tap STATION to refuel.' : 'Press ENTER to open the station and refuel.';
  }
  const target = game.resolveTarget();
  const need = target?.need;
  if (need && ship.mode === 'flying') {
    return need.label === 'fuel'
      ? `Not enough fuel to jump. The marker shows the nearest pump.`
      : `The next star is out of range: buy ${need.label} at ${need.at}.`;
  }
  if (need && station) {
    const open = touch ? 'Tap STATION' : 'Press ENTER';
    if (need.label === 'fuel') return `${open} to buy fuel.`;
    if (game.money < need.price) {
      return station.station.offers.includes('jobs')
        ? `${need.label} costs ${fmtMoney(need.price)}. ${open} for side jobs that pay.`
        : `${need.label} costs ${fmtMoney(need.price)}. Earn it with side jobs from other stations.`;
    }
    return sells(station.station, 'drive', game.levels.drive + 1)
      ? `${open} to buy ${need.label}.`
      : `Not sold here: lift off for ${need.at}.`;
  }
  if (target?.kind === 'system' && !target.unreachable) {
    if (ship.mode === 'landed') return 'Lift off and burn outward until your path crosses the jump ring.';
    if (game.jumpCharge > 0) return 'Jump drive spooling up. Brake or change target to call it off.';
    return 'The drive fires by itself past the ring at escape speed. The gold arc halves the fuel.';
  }

  if (!training || !onMain) {
    if (station && station.station.offers.includes('jobs') && game.missions.mainIndex === 4 && ship.mode === 'landed') {
      return 'Stations post side jobs for extra money, and shipyards sell upgrades.';
    }
    return null;
  }

  if (goal.goal === 'hop') {
    if (ship.mode === 'landed' && !mission.data.high) return `Hold ${engine} to lift off. The engine stops when you let go.`;
    const m = ship.motion;
    const radial = (m.x * m.vx + m.y * m.vy) / Math.hypot(m.x, m.y);
    if (!mission.data.high && radial > -6) return `The engine is strong: let go as soon as it says LET GO, and coast up past ${goal.altitude} m.`;
    // Still rising, "backwards" is nose down: that key has to wait for the fall.
    if (radial > -1) return `High enough. Let go and coast: once you start to fall, hold ${retro} to stay upright.`;
    return `Come down gently: hold ${retro} to stay upright, and tap ${engine} to keep the fall slow.`;
  }
  if (goal.goal === 'orbit') {
    if (ship.mode === 'landed') return `Lift off, then turn sideways with ${turn}: orbit is going fast enough to keep missing the ground.`;
    if (mission.data.inOrbit) return `That’s an orbit. Let go and watch the survey run. (${warp} speeds up time.)`;
    return 'Burn where the amber arrow points until the violet path closes into a loop.';
  }
  // Delivering: fly to another world.
  if (ship.mode === 'landed') return 'Lift off. Then follow the amber arrow: it says where to burn and how much.';
  if (ship.thrusting) return 'Burn until the arrow disappears, then let go.';
  if (game.navigator.cue?.mode === 'coast') return `Coasting is free. The blue path is where you will go. Hold ${warp} to skip ahead.`;
  if (game.navigator.cue?.mode === 'brake' || game.navigator.cue?.mode === 'descend') {
    return `Hold ${retro} to point against your motion, and tap ${engine} to slow down.`;
  }
  return `Turn with ${turn} until the arrow turns green, then hold ${engine}.`;
}
