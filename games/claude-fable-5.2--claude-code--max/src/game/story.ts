/**
 * The main objective: the Outbound Line.
 *
 * ESCAPE-V is the fifth survey ship of the Outbound Line.  The first four
 * went out through the gates and were not heard from again.  The main
 * objective first teaches flying in the home system (a hop off the pad and
 * back, then three flights of growing length), then sends the pilot through
 * the first gate and after that ever further out, finding what is left of
 * the earlier ships on the way.
 *
 * `mainMission(stage)` builds the objective for a stage; there is always a
 * next one.
 */

import type { StarSystem } from '../sim/system';
import { makeStep, type Mission } from './missions';

export interface Line {
  who: string;
  text: string;
}

export const OPAL = 'OPAL';
const ROSA = 'Rosa Quill';
/**
 * How high the first flight has to climb, in metres.  Little: the engine
 * takes most of a second to build up power, and the splash of fuel on board
 * must do for the landing as well.  A burn let go half a second after the
 * ship's computer says so tops out near 20 m, with two fifths of the fuel
 * left for the landing.  One let go a whole second late tops out near 65 m
 * with next to nothing left, and comes down on the chute alone: a rough
 * landing, which the Line mends for free when the flight is over.
 */
export const SHAKEDOWN_HEIGHT = 5;
/** The first landing site: how far around Tessa from the port (radians, to the left), and how close to land. */
const GULL_ROCK_ARC = 0.9;
const GULL_ROCK_RADIUS = 75;

/** Wrecks of the earlier ships: how far out each lies, and its last log entry. */
export const WRECKS = [
  { name: 'ESCAPE-I', depth: 2, log: "'Tank dry on the far side. No tow comes out this far. Tell the Line: build depots before you build ships.'" },
  { name: 'ESCAPE-II', depth: 4, log: "'We tried to scoop a giant without a shield. The scoop worked. The hull did not.'" },
  { name: 'ESCAPE-III', depth: 6, log: "'The star flares on a clock. We learned the clock one flare too late.'" },
  { name: 'ESCAPE-IV', depth: 8, log: "'Nothing broke. We simply kept going. It is beautiful out here. Do not send anyone after us. Or do.'" },
];

/** Spoken at the start of a run that skips flight school. */
export const VETERAN_INTRO: Line[] = [
  { who: ROSA, text: 'Morning, pilot. ESCAPE-V is fuelled, and she is yours again. No shakedown this time: straight to work.' },
];

export interface Stage {
  mission: Mission;
  /** Spoken when the stage begins. */
  intro: Line[];
  /** Spoken when it is completed. */
  outro: Line[];
}

function bodyIndex(system: StarSystem, name: string): number {
  const i = system.bodies.findIndex((b) => b.name === name);
  if (i < 0) throw new Error(`No body named ${name} in ${system.name}`);
  return i;
}

function base(title: string, brief: string, reward: number, giver: string): Mission {
  return {
    id: 0,
    kind: 'main',
    title,
    brief,
    giver,
    steps: [],
    step: 0,
    reward,
    precisionBonus: 0,
    precise: false,
    risks: [],
    distance: '',
    destination: '',
    mapSystem: '',
    mapBody: -1,
    mapAngle: null,
  };
}

/** The first stages are flight school: a pilot who has passed them once starts after them. */
export const SCHOOL_STAGES = 2;
/** The stage that sends the pilot through a gate for the first time. */
export const FIRST_JUMP_STAGE = 4;

/** The depth the open-ended stages aim for: the first jump leads to depth 1. */
export function stageDepth(stage: number): number {
  return Math.max(1, stage - FIRST_JUMP_STAGE + 1);
}

/** Build the main objective for `stage` (0, 1, 2, ...). `home` is the home system. */
export function mainMission(stage: number, home: StarSystem): Stage {
  if (stage === 0) {
    const tessa = bodyIndex(home, 'Tessa');
    const m = base('Shakedown', 'Prove the ship flies: lift off from Meridian Port, climb a little, and land again.', 60, ROSA);
    m.steps = [
      makeStep('climb', `Lift off and climb ${SHAKEDOWN_HEIGHT} m above Tessa`, 'Tessa', { system: home.id, body: tessa, altitude: SHAKEDOWN_HEIGHT }),
      makeStep('land', 'Land on Tessa again, gently', 'Tessa', { system: home.id, body: tessa }),
    ];
    return {
      mission: m,
      intro: [
        { who: ROSA, text: 'Morning, pilot. ESCAPE-V is fuelled, and nobody else signed for her. She is yours.' },
        { who: ROSA, text: 'Shake her down first: up a little, then back on the ground. Gently. There is only a splash in the tank: enough for a hop, not enough to get lost.' },
      ],
      outro: [{ who: ROSA, text: 'She flies. So do you, more or less. I have filled the tank and knocked out the dents. From here on, you pay.' }],
    };
  }
  if (stage === 1) {
    const tessa = bodyIndex(home, 'Tessa');
    const port = home.bodies[tessa]!.station!;
    const m = base('First Hop', 'Carry a spare relay to the mast on Gull Rock, a short hop around Tessa from the port.', 100, ROSA);
    m.steps = [
      makeStep('site', `Land within ${GULL_ROCK_RADIUS} m of the Gull Rock mast`, 'Gull Rock', {
        system: home.id,
        body: tessa,
        angle: port.angle + GULL_ROCK_ARC,
        radius: GULL_ROCK_RADIUS,
      }),
    ];
    return {
      mission: m,
      intro: [
        { who: ROSA, text: 'Now a job, a small one. The mast on Gull Rock needs a spare relay. It is a short hop to the left of here.' },
        { who: OPAL, text: 'I am OPAL, the ship computer. I do the sums, you do the flying. The amber line is where we will come down.' },
      ],
      outro: [{ who: ROSA, text: 'Relay is up. You can land where you mean to. That is most of the job.' }],
    };
  }
  if (stage === SCHOOL_STAGES) {
    const m = base('Moonshot', 'Deliver a relay coupling to Pip Depot, on the small grey moon that passes over Tessa once a minute.', 200, ROSA);
    m.steps = [makeStep('land', 'Land on Pip to deliver the coupling', 'Pip Depot', { system: home.id, body: bodyIndex(home, 'Pip') })];
    return {
      mission: m,
      intro: [
        { who: ROSA, text: 'Next stop is off-world. Pip Depot needs a relay coupling. Pip is the grey moon that passes overhead once a minute.' },
        { who: OPAL, text: 'The pink circle shows where Pip will be when we get there. I will count down the launch window.' },
        { who: OPAL, text: 'Pip has no air: the chute will not help there. We brake with the engine, tail first.' },
      ],
      outro: [{ who: 'Odo Marsh', text: 'Coupling received, pilot in one piece. Rosa owes me a coffee.' }],
    };
  }
  if (stage === 3) {
    const m = base('The Yard Run', 'Take a survey core to Sable Yard, on the outer moon of Brask, the next planet out.', 400, ROSA);
    m.steps = [makeStep('land', 'Land on Sable to deliver the survey core', 'Sable Yard', { system: home.id, body: bodyIndex(home, 'Sable') })];
    return {
      mission: m,
      intro: [
        { who: ROSA, text: 'Nicely done. Next: a survey core for Sable Yard. Sable is the outer moon of Brask, one orbit out from us.' },
        { who: ROSA, text: 'Greta at the Yard sells upgrades, if you can pay. Keep off Brask itself: it is too heavy for your engine.' },
      ],
      outro: [
        { who: 'Greta Ferro', text: 'So you are the fifth. The other four went out through the gates and never called back.' },
        { who: 'Greta Ferro', text: 'The gates are the bright arcs on the ring around the system. Cross the ring faster than escape speed and you fold through to the next star.' },
      ],
    };
  }

  const depth = stageDepth(stage);
  const wreck = WRECKS.find((w) => w.depth === depth);
  if (stage === FIRST_JUMP_STAGE) {
    const m = base('Cross the Line', 'Leave the home system through a gate and land at a port on the far side.', 900, ROSA);
    m.steps = [
      makeStep('reach', 'Jump to another system: cross the fold limit at escape speed', 'Jump gate', { depth: 1 }),
      makeStep('port', 'Land at a port in this system', 'Port', { depth: 1 }),
    ];
    return {
      mission: m,
      intro: [
        { who: ROSA, text: 'This is it: cross the line. Pick a gate, build up speed, and land at a port on the far side.' },
        { who: OPAL, text: 'Fill the tank first. Out there, nobody owes us a coffee.' },
      ],
      outro: [{ who: ROSA, text: 'ESCAPE-V, we read you. Faintly. Keep going outward, and find where the others went.' }],
    };
  }
  if (wreck) {
    const m = base(
      `Find ${wreck.name}`,
      `A beacon on the old Line frequency: ${wreck.name} lies ${depth} jumps from home. Land beside the wreck and read its log.`,
      700 + 650 * depth,
      'Outbound Line',
    );
    m.steps = [
      makeStep('reach', `Reach a system ${depth} jumps from home`, 'Jump gate', { depth }),
      // The site is chosen when the pilot arrives: see Run.assignWreck.
      makeStep('site', `Land within 40 m of the wreck of ${wreck.name}`, wreck.name, { depth, radius: 40 }),
    ];
    return {
      mission: m,
      intro: [{ who: OPAL, text: `A beacon on the old Line frequency. ${wreck.name} is somewhere ${depth} jumps out.` }],
      outro: [
        { who: `Log of ${wreck.name}`, text: wreck.log },
        {
          who: OPAL,
          text:
            wreck.name === 'ESCAPE-IV'
              ? 'No more wrecks on the charts. From here on, we are the furthest anyone has been.'
              : 'Log copied and sent home. The Line pays well for bad news.',
        },
      ],
    };
  }
  const m = base(
    `Chart the Line: ${depth} jumps out`,
    `The Line pays for every lane charted. Reach a system ${depth} jumps from home and land at a port there.`,
    500 + 420 * depth,
    'Outbound Line',
  );
  m.steps = [
    makeStep('reach', `Reach a system ${depth} jumps from home`, 'Jump gate', { depth }),
    makeStep('port', 'Land at a port in this system', 'Port', { depth }),
  ];
  return {
    mission: m,
    intro: [{ who: OPAL, text: `The Line pays for every lane charted. Next: any system ${depth} jumps from home.` }],
    outro: [{ who: OPAL, text: 'Lane charted. The money is real even if the map is not finished.' }],
  };
}
