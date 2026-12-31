import type { Body } from '../sim/body.ts';
import type { StarSystem } from '../sim/system.ts';
import type { Mission } from './missions.ts';
import type { Speaker } from './story.ts';

export interface Message {
  speaker: Speaker;
  /** Overrides the speaker's name, for clients. */
  name?: string;
  text: string;
  /** Story can be switched off. News is always shown. */
  story?: boolean;
}

/** Everything that happens in a run and that the screen or the sound may react to. */
export interface GameEvents {
  message: Message;
  liftoff: { body: Body };
  landed: { body: Body; speed: number; damage: number };
  /** Damage from a hit, not from a slow burn. */
  hit: { damage: number };
  destroyed: { cause: string };
  missionStep: { mission: Mission };
  missionDone: { mission: Mission; pay: number; bonus: number };
  noteFound: { index: number };
  addressBook: { body: Body; pay: number };
  systemEntered: { system: StarSystem; first: boolean };
  /** The body that the secondary guidance refers to has changed. Null is open space. */
  referenceChanged: { from: Body | null; to: Body | null };
  targetChanged: { name: string };
  /** The ship became faster than the star's escape speed. */
  escaped: { system: StarSystem };
  slingEntered: { outbound: boolean };
  assist: { body: Body; gain: number };
  flareWarning: { seconds: number };
  fuelOut: Record<string, never>;
  droneArrived: { fee: number };
  autopilot: { engaged: boolean };
}
