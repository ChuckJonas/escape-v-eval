/** Warnings on the screen. They speak up only when something is about to happen. */
import type { Navigator } from '../guidance/navigator.ts';
import type { Flight } from '../sim/flight.ts';
import { FLARE_WARNING, flareState } from '../sim/hazards.ts';
import type { Loadout } from './modules.ts';

export interface Alert {
  id: string;
  text: string;
  level: 'caution' | 'warning';
}

/** Seconds before a collision with an obstacle, a planet without ground, or the ground. */
const OBSTACLE_TIME = 6.5;
const DEEP_TIME = 9;
const GROUND_TIME = 6;
/** On a dive the clouds are where the ship wants to be. */
const DIVE_TIME = 5;

export function findAlerts(flight: Flight, nav: Navigator, loadout: Loadout, diving: boolean, out: Alert[]): void {
  out.length = 0;
  const add = (id: string, level: Alert['level'], text: string): void => {
    out.push({ id, level, text });
  };
  addImpact(flight, nav, diving, add);
  addExposure(flight, add);
  const { ship } = flight;
  if (ship.fuel <= 0) add('fuel', 'warning', 'TANK EMPTY');
  else if (nav.fuelShort) add('fuel', 'caution', 'TOO LITTLE FUEL TO STOP');
  else if (ship.fuel < loadout.tank * 0.15) add('fuel', 'caution', 'FUEL LOW');
  if (ship.hull < loadout.hull * 0.3) add('hull', 'caution', 'HULL WEAK');
}

type Add = (id: string, level: Alert['level'], text: string) => void;

function addImpact({ ship, t }: Flight, nav: Navigator, diving: boolean, add: Add): void {
  const { impact, brake, threat } = nav;
  if (impact && !ship.landed) {
    const left = impact.t - t;
    const name = impact.body.name.toUpperCase();
    // A landing that goes to plan is no surprise. It warns when nobody brakes, or when braking is no longer enough.
    const unattended = !!brake && (brake.late || (brake.t - t < 0.2 && ship.power < 0.15));
    if (!impact.body.solid) {
      if (left < (diving ? DIVE_TIME : DEEP_TIME)) add('impact', 'warning', `${name} ${left.toFixed(0)}s — TURN AWAY`);
    } else if (left < GROUND_TIME && impact.rating !== 'safe' && unattended && nav.verticalSpeed < 0) {
      add('impact', 'warning', `${impact.rating === 'fatal' ? 'IMPACT' : 'HARD LANDING'} ${left.toFixed(0)}s — BRAKE`);
    }
  }
  if (threat && threat.t - t < OBSTACLE_TIME) add('threat', 'warning', `${threat.name.toUpperCase()} ON PATH ${Math.max(0, threat.t - t).toFixed(0)}s`);
}

function addExposure({ exposure, ship, system, sheltered, t }: Flight, add: Add): void {
  const sources = [
    ['heat', 'HEAT'], ['ground', 'HOT GROUND'], ['friction', 'AIR FRICTION'], ['radiation', 'RADIATION'], ['beam', 'PULSAR BEAM'],
  ] as const;
  for (const [id, name] of sources) if (exposure[id] > 0) add(id, 'warning', `${name} −${exposure[id].toFixed(1)}/s`);

  const distance = Math.hypot(ship.x - system.x, ship.y - system.y);
  if (!system.flare || sheltered || distance > system.edge) return;
  const flare = flareState(system.flare, t, system.edge);
  if (flare.wave >= 0 && flare.wave < distance) add('flare', 'warning', 'FLARE — GET INTO A SHADOW');
  else if (flare.next < FLARE_WARNING) add('flare', 'caution', `FLARE IN ${flare.next.toFixed(0)}s — FIND A SHADOW`);
}
