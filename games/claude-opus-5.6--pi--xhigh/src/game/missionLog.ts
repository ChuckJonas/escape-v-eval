import { clamp, TAU, wrapAngle } from '../core/math.ts';
import type { Goal } from '../nav/courseSolver.ts';
import { clearAltitude } from '../nav/director.ts';
import type { Body } from '../sim/body.ts';
import { DT } from '../sim/constants.ts';
import type { StarSystem } from '../sim/system.ts';
import {
  newCampaign, nextMainMission, nextStar, setDestination, skipAhead, type CampaignState,
} from './campaign.ts';
import type { Game } from './game.ts';
import { flybyCeiling, makeContract } from './missionGen.ts';
import { cargoMassOf, currentStep, type Mission } from './missions.ts';
import { noteText } from './story.ts';

export type Target =
  | { kind: 'mission'; missionId: string }
  | { kind: 'place'; bodyId: string };

export const MAX_SIDE_MISSIONS = 3;
const BOARD_SIZE = 4;
const MAX_RADIO_OFFERS = 2;

/** The missions of a run, the offers at the ports, and the target that the guidance leads to. */
export class MissionLog {
  /** Missions that the pilot has taken on. One of them is always the main mission. */
  active: Mission[] = [];
  /** Offers that arrive over the radio, open to every pilot in the system. */
  radioOffers: Mission[] = [];
  target: Target | null = null;
  /** What the guidance steers for: the target, and what to do there. */
  goal: Goal | null = null;

  private readonly game: Game;
  private readonly campaign: CampaignState;
  private readonly boards = new Map<string, Mission[]>();
  private offerCount = 0;
  /** For each orbit mission that counts right now: the last direction from the body to the ship. */
  private readonly orbitAngles = new Map<Mission, number>();

  constructor(game: Game, notesFound: number) {
    this.game = game;
    this.campaign = newCampaign(notesFound);
  }

  get main(): Mission {
    return this.active.find((m) => m.kind === 'main')!;
  }

  get side(): Mission[] {
    return this.active.filter((m) => m.kind !== 'main');
  }

  /** The mission that the target belongs to, if it belongs to one. */
  get targetMission(): Mission | null {
    const { target } = this;
    return target?.kind === 'mission' ? this.active.find((m) => m.id === target.missionId) ?? null : null;
  }

  /** The body that the view and the guidance point at. */
  get targetBody(): Body {
    const mission = this.targetMission;
    if (mission) return this.bodyOfStep(mission);
    if (this.target?.kind === 'place') return this.game.universe.body(this.target.bodyId);
    return this.game.system.gateway;
  }

  bodyOfStep(mission: Mission): Body {
    const step = currentStep(mission);
    if (step.kind === 'voyage') return this.game.universe.system(step.systemId).gateway;
    return this.game.universe.body(step.bodyId);
  }

  /** Hands out the next chapter of the main story. */
  giveMain(): Mission {
    const mission = nextMainMission(this.game.universe, this.game.system, this.campaign, this.game.visited);
    this.start(mission);
    return mission;
  }

  accept(mission: Mission): boolean {
    if (this.side.length >= MAX_SIDE_MISSIONS) return false;
    this.radioOffers = this.radioOffers.filter((m) => m !== mission);
    for (const board of this.boards.values()) {
      const i = board.indexOf(mission);
      if (i >= 0) board.splice(i, 1);
    }
    this.start(mission);
    return true;
  }

  drop(mission: Mission): void {
    if (mission.kind === 'main') return;
    this.active = this.active.filter((m) => m !== mission);
    this.loadCargo();
    if (this.target?.kind === 'mission' && this.target.missionId === mission.id) this.targetNext();
  }

  private start(mission: Mission): void {
    mission.acceptedAt = this.game.step;
    this.active.push(mission);
    this.loadCargo();
    this.setTarget({ kind: 'mission', missionId: mission.id });
    // The ship may stand on the first stop already.
    const step = currentStep(mission);
    if (step.kind === 'land' && this.game.ship.landed?.bodyId === step.bodyId) this.completeStep(mission);
  }

  /** Marks the current step as done, and pays when it was the last one. */
  completeStep(mission: Mission): void {
    mission.current++;
    mission.progress = 0;
    this.orbitAngles.delete(mission);
    this.loadCargo();
    if (mission.current < mission.steps.length) {
      this.game.events.emit('missionStep', { mission });
      this.setGoal();
      return;
    }
    const inTime = mission.rush !== null && (this.game.step - mission.acceptedAt) * DT <= mission.rush.seconds;
    const bonus = inTime ? mission.rush!.bonus : 0;
    this.game.earn(mission.reward + bonus);
    this.game.stats.missions++;
    this.active = this.active.filter((m) => m !== mission);
    this.game.events.emit('missionDone', { mission, pay: mission.reward, bonus });
    this.game.say({ speaker: 'mags', name: mission.client, text: mission.thanks, story: true });
    if (mission.kind === 'main') {
      if (mission.client === 'The letter' && this.campaign.addressFound) {
        const index = this.campaign.notes++;
        this.game.say({ speaker: 'ev', text: noteText(index), story: true });
        this.game.events.emit('noteFound', { index });
      }
      this.giveMain();
    } else if (this.target?.kind === 'mission' && this.target.missionId === mission.id) {
      this.targetNext();
    }
    this.loadCargo();
  }

  /** Follows orbits and passes. Landings and arrivals are reported by the game. */
  check(): void {
    if (this.target?.kind === 'place') {
      // A place without solid ground is reached by passing it closely.
      const body = this.targetBody;
      if (!body.landable && this.game.stateRelativeTo(body).altitude < flybyCeiling(body)) this.targetNext();
    }
    for (const mission of [...this.active]) {
      const step = currentStep(mission);
      if (step.kind === 'orbit') this.followOrbit(mission, this.game.universe.body(step.bodyId), step.maxAltitude);
      if (step.kind === 'flyby' && !this.game.ship.landed) {
        const { altitude } = this.game.stateRelativeTo(this.game.universe.body(step.bodyId));
        if (altitude < step.maxAltitude) this.completeStep(mission);
      }
    }
  }

  /** Counts how far around the body the ship has come without leaving the band. */
  private followOrbit(mission: Mission, body: Body, maxAltitude: number): void {
    const { region, ship } = this.game;
    const state = this.game.stateRelativeTo(body);
    const inside = !ship.landed && (region === body || region?.parent === body) && state.altitude < maxAltitude;
    if (!inside) {
      mission.progress = 0;
      this.orbitAngles.delete(mission);
      return;
    }
    const angle = Math.atan2(state.dy, state.dx);
    const before = this.orbitAngles.get(mission) ?? angle;
    this.orbitAngles.set(mission, angle);
    mission.progress = clamp(mission.progress + wrapAngle(angle - before) / TAU, -1, 1);
    if (Math.abs(mission.progress) >= 0.999) this.completeStep(mission);
  }

  /** Contracts on offer at a port. */
  board(body: Body): Mission[] {
    return this.boards.get(body.id) ?? [];
  }

  /** Pins new contracts to the board of a port. */
  fillBoard(body: Body): void {
    let board = this.boards.get(body.id);
    if (!board) this.boards.set(body.id, (board = []));
    for (let tries = 0; board.length < BOARD_SIZE && tries < 12; tries++) {
      const offer = makeContract(
        this.game.universe, this.game.universe.systemOf(body), body, this.game.step, `offer${this.offerCount++}`,
      );
      if (offer && !board.some((m) => m.title === offer.title)) board.push(offer);
    }
  }

  /** Somebody somewhere needs something. */
  addRadioOffer(): void {
    if (this.radioOffers.length >= MAX_RADIO_OFFERS) return;
    for (let tries = 0; tries < 6; tries++) {
      const offer = makeContract(this.game.universe, this.game.system, null, this.game.step, `radio${this.offerCount++}`);
      if (!offer) continue;
      this.radioOffers.push(offer);
      this.game.say({ speaker: 'mags', text: `Radio call: ${offer.title}. ${offer.reward} credits. It is on your map.` });
      return;
    }
  }

  setTarget(target: Target): void {
    this.target = target;
    this.setGoal();
    this.game.events.emit('targetChanged', { name: this.targetBody.name });
  }

  /** Steps through the missions, the main one first. */
  targetNext(): void {
    const list = [...this.active].sort((a, b) => Number(b.kind === 'main') - Number(a.kind === 'main'));
    if (list.length === 0) return;
    const { target } = this;
    const at = target?.kind === 'mission' ? list.findIndex((m) => m.id === target.missionId) : -1;
    this.setTarget({ kind: 'mission', missionId: list[(at + 1) % list.length]!.id });
  }

  /** Where the letter goes next is the pilot's choice. */
  chooseStar(system: StarSystem): void {
    const main = this.main;
    const step = currentStep(main);
    if (step.kind === 'voyage' && !this.game.visited.has(system.id)) {
      setDestination(main, system);
      this.setTarget({ kind: 'mission', missionId: main.id });
    } else {
      this.setTarget({ kind: 'place', bodyId: system.gateway.id });
    }
  }

  private setGoal(): void {
    this.goal = this.goalFor(this.targetBody, this.targetMission);
    this.game.director.setGoal(this.goal);
  }

  /** What a pilot would want to do at a target. */
  goalFor(body: Body, mission: Mission | null): Goal {
    const step = mission ? currentStep(mission) : null;
    const low = clearAltitude(body);
    if (step?.kind === 'orbit') {
      return { body, mode: 'orbit', altitude: (low + step.maxAltitude) / 2, ceiling: step.maxAltitude };
    }
    if (step?.kind === 'flyby') {
      const floor = body.star ? body.star.heatRadius * 1.02 - body.radius : low;
      return {
        body, mode: 'flyby', altitude: floor + (step.maxAltitude - floor) * 0.55, ceiling: step.maxAltitude,
      };
    }
    if (step?.kind === 'assist') {
      const altitude = low + body.radius * 0.12;
      return { body, mode: 'flyby', altitude, ceiling: altitude + body.radius * 0.3 };
    }
    if (body.landable) return { body, mode: 'land', altitude: 0, ceiling: 0 };
    const ceiling = flybyCeiling(body);
    return { body, mode: 'flyby', altitude: ceiling * 0.9, ceiling };
  }

  private loadCargo(): void {
    this.game.ship.cargoMass = this.active.reduce((sum, m) => sum + cargoMassOf(m), 0);
  }

  /**
   * The ship has come to a star for the first time. If it left the old one
   * without finding the address there, the letter does not mind.
   */
  arriveAt(system: StarSystem): void {
    this.radioOffers = [];
    let { main } = this;
    if (currentStep(main).kind !== 'voyage') {
      this.active = this.active.filter((m) => m !== main);
      skipAhead(this.campaign);
      main = this.giveMain();
    }
    setDestination(main, system);
    this.completeStep(main);
    this.addRadioOffer();
  }

  /** The ship is back at a star that it knows. A voyage that led here only as a detour goes on. */
  returnTo(system: StarSystem): void {
    this.radioOffers = [];
    const { main } = this;
    const step = currentStep(main);
    if (step.kind !== 'voyage' || step.systemId !== system.id) return;
    setDestination(main, nextStar(this.game.universe, system, this.game.visited));
    this.setGoal();
  }
}
