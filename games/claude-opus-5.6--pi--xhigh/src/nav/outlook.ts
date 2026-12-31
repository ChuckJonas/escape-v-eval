import { TAU, wrapAngle } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import { rockDamage } from '../game/hazards.ts';
import type { Body } from '../sim/body.ts';
import { rateDamage, touchdownDamage, type TouchdownRating } from '../sim/ship.ts';
import { findEncounter, type Encounter } from './encounter.ts';
import { findFlyby, type Flyby } from './flyby.ts';

/** The coming impact, on whatever body it is. */
export interface Impact {
  /** Null for a loose rock. */
  body: Body | null;
  name: string;
  seconds: number;
  speed: number;
  rating: TouchdownRating;
  /** Place of the impact relative to the centre of the body. */
  relX: number;
  relY: number;
}

/** What the predicted path means for the pilot. Computed once per frame for all displays. */
export interface Outlook {
  target: Body;
  /** Distance from the ship to the surface of the target, and how fast it shrinks. */
  distance: number;
  closing: number;
  encounter: Encounter | null;
  impact: Impact | null;
  flyby: Flyby | null;
  /** Index of the last point of the path that is worth showing: at most one turn around the star. */
  pathEnd: number;
}

const TURN_STRIDE = 40;

export function readOutlook(game: Game): Outlook {
  const { path, ship, step, universe } = game;
  const target = game.log.targetBody;
  const state = game.stateRelativeTo(target);
  const flying = !ship.landed && !game.over;
  const pathEnd = flying ? firstTurn(game) : 0;
  const impact = flying && pathEnd === path.length - 1 ? readImpact(game) : null;
  return {
    target,
    distance: Math.max(0, state.altitude),
    closing: -(state.dx * state.vx + state.dy * state.vy) / state.distance,
    encounter: flying ? findEncounter(universe, path, target, step, pathEnd) : null,
    impact, pathEnd,
    flyby: flying ? findFlyby(game.system, path, step, game.assistEntry) : null,
  };
}

function firstTurn(game: Game): number {
  const { path, system } = game;
  const first = path.indexOf(game.step);
  let before = Math.atan2(path.y[first]! - system.y, path.x[first]! - system.x);
  let swept = 0;
  for (let i = first; i < path.length; i += TURN_STRIDE) {
    const angle = Math.atan2(path.y[i]! - system.y, path.x[i]! - system.x);
    swept += wrapAngle(angle - before);
    before = angle;
    if (Math.abs(swept) > TAU * 0.96) return i;
  }
  return path.length - 1;
}

function readImpact(game: Game): Impact | null {
  const { path, ship, universe } = game;
  const { contact } = path;
  if (!contact) return null;
  const speed = Math.hypot(contact.relVx, contact.relVy);
  const seconds = path.timeToContact(game.step);
  const { body, rock } = contact;
  if (rock) {
    return {
      body: null, name: 'loose rock', seconds, speed,
      rating: rateDamage(rockDamage(ship.stats, speed, rock.radius), ship.hull),
      relX: 0, relY: 0,
    };
  }
  const system = universe.systemOf(body!);
  const last = path.length - 1;
  return {
    body, name: body!.name, seconds, speed,
    rating: body!.landable ? rateDamage(touchdownDamage(ship.stats, speed), ship.hull) : 'fatal',
    relX: path.x[last]! - system.bodyX(body!, path.end),
    relY: path.y[last]! - system.bodyY(body!, path.end),
  };
}
