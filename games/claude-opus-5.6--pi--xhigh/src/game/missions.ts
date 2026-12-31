/** One thing to do. Steps are done in order. */
export type MissionStep =
  | { kind: 'land'; bodyId: string }
  /** Fly once around the body without leaving the altitude band. */
  | { kind: 'orbit'; bodyId: string; maxAltitude: number }
  | { kind: 'flyby'; bodyId: string; maxAltitude: number }
  /** Leave the influence of the body faster than the ship came in, with the engine off. */
  | { kind: 'assist'; bodyId: string; gain: number }
  /** Reach a star that the ship has not visited yet. */
  | { kind: 'voyage'; systemId: string };

export type MissionKind =
  | 'main' | 'parcel' | 'express' | 'rescue' | 'survey' | 'flyby' | 'salvage' | 'assist' | 'tour' | 'longhaul';

export interface Mission {
  id: string;
  kind: MissionKind;
  title: string;
  client: string;
  brief: string;
  /** What the client says at the end. */
  thanks: string;
  steps: MissionStep[];
  current: number;
  reward: number;
  /** Extra pay for arriving before this many seconds have passed since the start. */
  rush: { seconds: number; bonus: number } | null;
  /** Tonnes on board while the given step is current, and until the end. */
  cargo: { mass: number; fromStep: number; label: string } | null;
  /** 1 (calm) to 5 (write a will). */
  risk: number;
  /** Simulation step at which the mission was accepted. */
  acceptedAt: number;
  /** Progress of an orbit, from -1 to 1. The sign is the direction. Turning back undoes it. */
  progress: number;
}

export function currentStep(mission: Mission): MissionStep {
  return mission.steps[Math.min(mission.current, mission.steps.length - 1)]!;
}

export function cargoMassOf(mission: Mission): number {
  return mission.cargo && mission.current >= mission.cargo.fromStep ? mission.cargo.mass : 0;
}
