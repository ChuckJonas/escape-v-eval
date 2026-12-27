/**
 * The ship's computer coaches the pilot.
 *
 * Every hint is a rule: a situation it belongs to, and what to say.  A hint is
 * said once per run, at the moment its situation first holds and the dialogue
 * channel has room for it.  Hints never queue up behind each other (see
 * `Messages.hint`): one that cannot be said now is offered again on the next
 * frame for as long as it still applies, so the computer never talks about
 * something that is already over.  The rules are in order of urgency.
 */

import type { Controls, Ship, ShipSpec } from '../sim/ship';
import type { Body } from '../sim/system';
import type { Telemetry } from '../sim/world';
import type { Guidance } from './guidance';
import type { Run } from './run';
import { FIRST_JUMP_STAGE, SCHOOL_STAGES } from './story';
import { LAUNCH_NOW } from './windows';

/** The braking hint waits until the braking point is this close (seconds). */
const BRAKE_HINT_TIME = 15;
/** The lift-off prompt of the very first flight is repeated this often (seconds) until the ship has flown. */
const PROMPT_EVERY = 12;

/** What the controls are called: keys, or the touch buttons. */
interface Names {
  engine: string;
  pro: string;
  retro: string;
  turn: string;
  left: string;
  warp: string;
  system: string;
  map: string;
  next: string;
  port: string;
  tow: string;
  /** As prompts, in capitals. */
  callTow: string;
  boost: string;
}

const KEYS: Names = {
  engine: 'SPACE',
  pro: '↑',
  retro: '↓',
  turn: 'Tap ← or → to turn',
  left: '←',
  warp: 'Hold W',
  system: 'Hold V',
  map: 'T opens the map and the list of places. TAB steps through your missions.',
  next: 'TAB',
  port: 'Press ENTER',
  tow: 'press C to call Tully',
  callTow: 'PRESS C TO CALL TULLY',
  boost: 'PRESS B',
};

const BUTTONS: Names = {
  engine: 'ENGINE',
  pro: 'PRO',
  retro: 'RETRO',
  turn: 'Tap the ← → buttons to turn',
  left: 'the ← button',
  warp: 'Hold WARP',
  system: 'Hold SYS',
  map: 'MAP lists every place you can go. NEXT steps through your missions.',
  next: 'NEXT',
  port: 'Tap PORT',
  tow: 'call Tully from the pause menu',
  callTow: 'TAP CALL TULLY',
  boost: 'TAP BOOSTER',
};

/** The moment a rule is judged in. */
interface Situation {
  run: Run;
  g: Guidance;
  tele: Telemetry;
  ship: Ship;
  spec: ShipSpec;
  /** How the controls are called. */
  k: Names;
  stage: number;
  /** The body the target is on, or null for a gate. */
  target: Body | null;
  /** The planet or moon whose sphere the ship is in and flies relative to, or null. */
  around: Body | null;
  /** The planet of that sphere (the body itself, or the parent of a moon), or null. */
  planet: Body | null;
  /** The target is here: `around` itself, one of its moons or its planet. */
  local: boolean;
  /** Seconds of quiet coasting. */
  coast: number;
}

interface Rule {
  id: string;
  when(s: Situation): boolean;
  text(s: Situation): string;
}

/** On the ground: said one after the other once the story lines are through. */
const GROUND: Rule[] = [
  {
    id: 'heavy',
    when: (s) => s.run.heldDown(),
    text: (s) =>
      `${s.run.system.bodies[s.ship.landed]!.name} holds us down: its gravity is more than the engine can lift. A launch booster gets us off. ${
        s.run.boosters > 0 ? 'We carry one.' : 'Tully brings one, at a price.'
      }`,
  },
  {
    id: 'port',
    when: (s) => s.run.stats.landings > 0 && s.run.port() !== null,
    text: (s) => `${s.k.port} for fuel, repairs, contracts and upgrades.`,
  },
  {
    id: 'turn',
    when: (s) => s.stage === 1,
    text: (s) =>
      `Lift off, then tap ${s.k.left} to lean left: a tap is a small turn, and the stabilizer stops it. Burn in short bursts until the amber line comes down beside ${s.run.targetName}.`,
  },
  {
    id: 'window',
    when: (s) => s.target !== null && s.run.launchWindow() !== null,
    text: (s) =>
      `${s.target!.name} passes over us once a minute. The target line at the top counts down to the launch window: lift off straight up when it says LAUNCH NOW, and let go as soon as the amber line reaches ${s.target!.name}.`,
  },
  {
    id: 'transfer',
    when: (s) => s.run.transferWindow() !== null,
    text: (s) =>
      `${s.run.targetName} is at another planet. The target line at the top counts down to the transfer window, the cheapest moment to leave. Any other moment works too, for more fuel.`,
  },
  {
    id: 'map',
    when: (s) => s.stage >= SCHOOL_STAGES,
    text: (s) => s.k.map,
  },
  {
    id: 'gate',
    when: (s) => s.stage === FIRST_JUMP_STAGE,
    text: () => 'To jump, the cyan path must leave through the arc of a gate, faster than escape speed. ESC-V, with the flight readouts at the top, shows how close you are.',
  },
];

/** In flight, most urgent first. */
const FLIGHT: Rule[] = [
  {
    id: 'down',
    when: (s) => s.stage === 0 && s.run.mainMission.step === 1,
    text: (s) => `High enough. Let her fall, then hold ${s.k.engine} again just before the ground. Touch down nose-up, slower than ${s.spec.gearSafe} m/s.`,
  },
  {
    id: 'lock',
    when: (s) => s.run.world.navLock >= 0 && s.run.world.navLock !== s.tele.sphere,
    text: (s) => {
      const lock = s.run.world.navLock;
      const name = s.run.system.bodies[lock]!.name;
      if (s.g.impact && s.g.impact.impact.body === lock) return `The path ends on ${name}, so ${name} is now the reference: speed and ${s.k.retro} are measured against its ground.`;
      return `We are about to pass ${name}, so ${name} is now the reference: speed and ${s.k.retro} are measured against it. Brake when the alert says so, and we stay.`;
    },
  },
  {
    id: 'turn',
    when: (s) => s.stage === 1 && s.tele.altitude > 10,
    text: (s) => `${s.k.turn}: a tap is a small turn, and the stabilizer stops it. Lean towards ${s.run.targetName} and burn in short bursts until the amber line comes down beside it.`,
  },
  {
    // Not while the engine runs: during a climb the mark is there, but it is not the business at hand.
    id: 'brake',
    when: (s) => s.g.brake !== null && !s.g.brake.tooLate && s.g.brake.eta < BRAKE_HINT_TIME && s.ship.power === 0,
    text: (s) => `To land: hold ${s.k.retro} to point backwards, and burn when the BRAKE mark reaches the ship.`,
  },
  {
    id: 'land',
    when: (s) => s.g.landing !== null && s.tele.vertSpeed < -0.5 && s.stage > 0,
    text: (s) => `Come down nose-up and slower than ${s.spec.gearSafe} m/s. Green means safe.`,
  },
  {
    id: 'escape',
    when: (s) => s.around !== null && s.g.orbit.status === 'escape' && s.local && s.stage <= SCHOOL_STAGES,
    text: (s) => `Too fast: this path leaves ${s.around!.name}. Hold ${s.k.retro} to point backwards, and burn until the amber line closes again.`,
  },
  {
    id: 'chute',
    when: (s) => s.spec.chute && s.tele.rho > 0 && s.tele.vertSpeed < -4 && s.tele.altitude < 40,
    text: () => 'The chute is open: in air it slows the fall. A short burn just before the ground makes the landing safe.',
  },
  {
    id: 'slow',
    when: (s) => s.run.target.kind === 'gate' && s.g.jump !== null && s.g.jump.status === 'slow',
    text: (s) => `The path reaches the fold limit, but too slowly. Hold ${s.k.pro} and burn until ESC-V passes 100%.`,
  },
  {
    id: 'fuel',
    when: (s) => s.ship.fuel > 0 && s.ship.fuel < s.spec.fuelCap * 0.25 && !s.run.onShakedown,
    text: (s) => `Fuel is below a quarter. Ports sell fuel. In a pinch, ${s.k.tow}.`,
  },
  {
    id: 'depart',
    when: (s) => s.planet !== null && s.target !== null && !s.local && s.stage > SCHOOL_STAGES,
    text: (s) =>
      `${s.run.targetName} is not around ${s.planet!.name}. Turn to the double arrow on the ring around the ship and burn until ESC-V passes 100%: that leaves ${s.planet!.name} along its own motion, the cheap way out.`,
  },
  {
    // While the engine runs the pilot is busy: this one waits for the coast.
    id: 'meet',
    when: (s) => s.g.approach !== null && s.target !== null && s.target.index !== s.tele.ref && s.ship.power === 0 && (s.local || s.around === null),
    text: (s) => `The dashed pink circle is where ${s.target!.name} will be when we pass it, and the pink dot is where we will be then. Turn and burn until the dot is inside the circle.`,
  },
  {
    id: 'arc',
    when: (s) => s.around !== null && s.target === s.around && s.g.orbit.status === 'suborbital' && s.g.orbit.apAlt > 45 && s.ship.power === 0 && s.stage > 0,
    text: (s) => `The amber line is your path around ${s.around!.name}. It falls back to the ground unless you also build up speed sideways.`,
  },
  {
    id: 'orbit',
    when: (s) => s.around !== null && s.g.orbit.status === 'orbit',
    text: (s) => `You are in orbit: it costs no fuel to stay up. Hold ${s.k.pro} to point along your path, then burn to climb.`,
  },
  GROUND.find((r) => r.id === 'gate')!,
  {
    id: 'arrive',
    when: (s) => s.run.stats.jumps > 0 && s.around === null,
    text: (s) => {
      const lane = s.run.lane;
      if (!lane) return 'No lane to a port here: we are on a safe orbit around the new star. Pick a place from the map, then turn and burn until the pink dot is inside the dashed circle.';
      const world = s.run.system.bodies[lane.world]!.name;
      return `The fold lanes were laid to the ports: this path passes ${world} by itself. When we are there, hold ${s.k.retro} and burn to stay.`;
    },
  },
  {
    id: 'system',
    when: (s) => s.around === null && s.coast > 4,
    text: (s) => `${s.k.system} to see the whole star system.`,
  },
  {
    id: 'warp',
    when: (s) => s.coast > 9,
    text: (s) => `${s.k.warp} to make time pass faster while we coast. It eases off by itself when the engine fires or the ground is close.`,
  },
];

/** What gets the ship off a world too heavy for its engine. */
function heldDownCue(run: Run, k: Names): string {
  if (run.boostLeft > 0) return `BOOSTER LIT: HOLD ${k.engine}`;
  if (run.boosters > 0) return `TOO HEAVY FOR THE ENGINE: ${k.boost} FOR THE BOOSTER`;
  if (run.tow.phase !== 'none') return 'TOO HEAVY FOR THE ENGINE: TULLY BRINGS A BOOSTER';
  return `TOO HEAVY FOR THE ENGINE: ${k.callTow}`;
}

export class Coach {
  /** The one simple thing to do right now, shown as a prompt above the ship's condition; null when there is none. */
  cue: string | null = null;
  private readonly seen = new Set<string>();
  /** Seconds the ship has been coasting with nothing going on. */
  private coast = 0;
  /** Seconds until the lift-off prompt is shown (again). */
  private prompt = 0;

  constructor(private readonly run: Run) {}

  /** Look at the situation and say what helps most, if anything. `dt` is real seconds. */
  update(dt: number, c: Controls): void {
    const run = this.run;
    const { tele, system, spec } = run.world;
    const ship = run.ship;
    const g = run.guidance;
    const bodies = system.bodies;
    const landed = ship.landed >= 0;

    const quiet = !landed && !c.engine && !c.warp && ship.power === 0 && (!g.impact || g.impact.eta > 40);
    this.coast = quiet ? this.coast + dt : 0;

    const target = run.target.kind === 'gate' ? null : bodies[run.target.body]!;
    const around = !landed && tele.sphere >= 0 && tele.ref === tele.sphere ? bodies[tele.sphere]! : null;
    const planet = around ? (around.kind === 'moon' ? bodies[around.parent]! : around) : null;
    const local = target !== null && planet !== null && (target === planet || target.parent === planet.index);
    const s: Situation = { run, g, tele, ship, spec, k: run.touch ? BUTTONS : KEYS, stage: run.stage, target, around, planet, local, coast: this.coast };

    this.cue = null;
    if (!landed) {
      // A booster gives far more than it takes to get away: say when it is enough.
      if (run.boostLeft > 0 && ship.power > 0 && around && g.orbit.status === 'escape') this.cue = `FAST ENOUGH TO LEAVE ${around.name.toUpperCase()}: LET GO`;
      this.offer(FLIGHT, s);
      return;
    }
    const firstFlight = run.stage === 0 && run.stats.liftoffs === 0;
    const window = run.launchWindow();
    if (firstFlight && run.clock > 1) this.cue = `HOLD ${s.k.engine} TO LIFT OFF`;
    else if (run.heldDown()) this.cue = heldDownCue(run, s.k);
    else if (window !== null && window < LAUNCH_NOW) this.cue = `LAUNCH NOW: HOLD ${s.k.engine}`;
    // On the ground nothing is urgent: the story lines go first.
    if (!run.messages.quiet) return;
    if (firstFlight) {
      this.prompt -= dt;
      if (this.prompt <= 0 && run.clock > 2 && run.messages.hint(`Hold ${s.k.engine} for about a second to lift off, then let go. Power builds while you hold it.`)) {
        this.prompt = PROMPT_EVERY;
      }
      return;
    }
    this.offer(GROUND, s);
  }

  /** Offer the first rule that applies and has not been said yet. */
  private offer(rules: Rule[], s: Situation): void {
    for (const rule of rules) {
      if (this.seen.has(rule.id) || !rule.when(s)) continue;
      if (this.run.messages.hint(rule.text(s))) this.seen.add(rule.id);
      return;
    }
  }
}
