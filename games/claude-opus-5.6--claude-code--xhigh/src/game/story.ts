/**
 * Every written word that is not an instrument label. The Dead Letter Office
 * delivers mail whose address has moved, because in space every address moves.
 */

export interface Voice {
  name: string;
  /** Glyph in the message frame. */
  sign: string;
}

export const VOICES = {
  odile: { name: 'ODILE · DISPATCH', sign: 'O' },
  vee: { name: 'VEE · SHIP', sign: 'V' },
  letter: { name: 'LETTER', sign: '✉' },
  station: { name: 'STATION', sign: '⌂' },
  office: { name: 'DEAD LETTER OFFICE', sign: '§' },
} as const satisfies Record<string, Voice>;

export type VoiceId = keyof typeof VOICES;

export interface Line {
  voice: VoiceId;
  text: string;
  /** Replaces the voice's name, for station keepers. */
  as?: string;
}

const say = (voice: VoiceId, text: string): Line => ({ voice, text });

export const opening = (courier: number): Line[] => [
  say('odile', courier <= 1
    ? 'Good evening, Courier No. 1. This is Odile, night desk, Dead Letter Office. We deliver what nobody else could.'
    : `Good evening, Courier No. ${courier}. We were sorry about No. ${courier - 1}. Same desk, same mail, new rocket.`),
  say('odile', 'First one is easy: the moon right above you. It will move. They all do.'),
];

/** One registered letter waits in each ring on the way out. The last is at the black hole. */
export interface RegisteredLetter {
  title: string;
  /** Said when the job is assigned. */
  send: string;
  /** Read out on delivery. */
  body: string;
}

export const REGISTERED: readonly RegisteredLetter[] = [
  {
    title: 'Registered No. 1',
    send: 'This one is registered. Posted ninety years ago, still warm. Take a current out of the system. It carries you, you only have to steer into it.',
    body: '“To whoever carries this: I am Ilse Vane, first courier of the Office. I am going to find out where the lost mail goes. Back in three weeks.”',
  },
  {
    title: 'Registered No. 2',
    send: 'Another registered. Same handwriting. Same stamp, too, and we stopped printing that stamp before I was born.',
    body: '“Day four. Every letter that cannot be delivered drifts the same way. Outward and a little to one side. I have begun to follow the envelopes.”',
  },
  {
    title: 'Registered No. 3',
    send: 'Registered again. The postmark says last Tuesday. The ink says otherwise. Mind the weather out there.',
    body: '“Day nine. The stars get heavier out here. My watch and the ship’s clock do not agree any more. I trust the watch. It was a gift.”',
  },
  {
    title: 'Registered No. 4',
    send: 'Odd one. It is addressed to the night desk. I have not opened it. You will understand why I want it delivered properly.',
    body: '“To the night desk: do not send anyone after me. But if you must, send somebody who can hold an orbit.”',
  },
  {
    title: 'Registered No. 5',
    send: 'Last registered item. The address is a black hole called Poste Restante. That is post office French for “hold until called for”.',
    body: '“Day nineteen. I have found it. Everything we ever lost, going round and round. It is quite beautiful. Time is slow here. Tell them I said three weeks, and I meant three weeks.”',
  },
];

export const FINALE = {
  title: 'Return to Sender',
  send: 'There is a capsule close to the hole, transmitting on our frequency. For her it has been twenty days. Bring her in, Courier. Gently.',
  grab: '“You are not the postman I expected. Is that a new stamp? How long was I… no. Tell me after the landing.”',
  done: [
    say('letter', 'Ilse Vane signs for herself, in the same handwriting, and asks what ninety years of back pay comes to.'),
    say('odile', 'She is at the desk next to mine now. She reads the addresses out loud. You did that, Courier.'),
    say('office', 'The sacks from Poste Restante are open. There is no end of mail. Fly as far as you like.'),
  ],
};

/** Ordinary letters. One is read out now and then after a delivery. */
export const LETTERS: readonly string[] = [
  '“Dear neighbour, your moon is in my light again. Kindly orbit faster.”',
  '“Mother, I arrived safely. The landing was described as ‘a landing’.”',
  '“We regret that your application for the post of lighthouse keeper was lost for eleven years. The post is still open. It is very quiet.”',
  '“Enclosed: one button, blue. You will know which coat.”',
  '“I said I would write when I had something to say. The snow here falls upward on Thursdays.”',
  '“Please stop sending bees.”',
  '“Please find enclosed: bees.”',
  '“You asked if I still have the telescope. I do. I can see your kitchen.”',
  '“To the next tenant: the airlock sticks. Lift, then push. Not the other way round.”',
  '“Happy birthday! By the time this reaches you it will be somebody else’s.”',
  '“Dear Sir, regarding your invoice for one planet: we ordered a plant.”',
  '“I forgive you about the boat. Write back. Or don’t, but then I shall write again.”',
  '“The recipe works at half gravity if you hold the lid down.”',
  '“Darling, the stars are different here, but the queue at the post office is the same.”',
  '“Final reminder: your library book is now older than the library.”',
  '“Dear Grandpa, today I saw a rocket land. It bounced. Everybody clapped.”',
  '“If you are reading this, the postal service is better than its reputation.”',
  '“I counted. It has been four thousand sunrises. We only have the one sun, but the station spins.”',
];

export const CARGO: readonly string[] = [
  'soap, 40 kg', 'a box of door handles', 'one upright piano, upright', 'seed potatoes', 'somebody’s winter coats',
  'spare spectacles', 'a wedding dress', 'three crates of tea', 'a very polite summons', 'replacement stars for a flag',
  'forty-one postcards', 'sheet music', 'a prosthetic leg, left', 'marmalade', 'tax forms', 'a chess set, black pieces only',
  'printer ink', 'an accordion, sealed', 'a jar of real soil', 'light bulbs', 'yesterday’s newspapers', 'a kite',
];
export const FRAGILE_CARGO: readonly string[] = [
  'an aquarium, occupied', 'eggs, assorted', 'a chandelier', 'a birthday cake, 3 tiers', 'champagne', 'a sleeping cat',
  'one soap bubble (certified)', 'a house of cards', 'old thermometers',
];
export const EXPRESS_CARGO: readonly string[] = [
  'ice cream', 'antivenom', 'tonight’s theatre tickets', 'a kidney', 'an apology', 'fresh bread', 'a retraction', 'divorce papers',
];
export const LOST_THINGS: readonly string[] = [
  'Mail sack', 'Parcel, no label', 'Lost trunk', 'Sealed crate', 'Tin of buttons',
];
export const CASTAWAYS: readonly string[] = [
  'Prof. Wren', 'Two brothers and a goat', 'Inspector Moll', 'A tired tourist', 'The ferryman', 'Miss Ottoline', 'A choir (small)',
];
export const SITE_JOBS: readonly string[] = [
  'empty the mailbox', 'wind up the beacon', 'read the seismograph', 'change the light bulb', 'collect a core sample', 'water the plant',
];

const GREETINGS = [
  'Mind the paint.', 'Kettle’s on. It has been on since spring.', 'You’re the first ship this week. Second, if we count the one that missed.',
  'Sign here. And here. Not there.', 'Fuel’s on the left, regrets on the right.', 'We don’t get many visitors who stop.',
  'If anybody asks, the pad was like that already.', 'Letters? For us? Really?', 'Nice rocket. Did it come like that?',
  'We dusted the pad for you.', 'Stay as long as you like. Everyone who leaves says goodbye, and it gets tiring.',
];
export const greeting = (seed: number, visits: number): string => GREETINGS[(seed + visits * 5) % GREETINGS.length]!;

export const LANDING_REMARKS = {
  bullseye: ['Dead centre. I am recording this for the others.', 'On the pad. On the middle of the pad. I have no notes.', 'The pad says thank you.'],
  soft: ['I felt nothing. For a ship, that is praise.', 'Soft as a stamp.', 'Touchdown. Barely.'],
  rough: ['That was a landing. I have filed it under “landing”.', 'Some of that noise was me.', 'The legs would like a word.', 'We have arrived in most of the ways that matter.'],
  bounce: ['The other way up, please.', 'I believe that was the roof.'],
};

export const ARRIVALS: Record<string, string> = {
  yellow: 'A decent yellow star. Somebody ordered it from a catalogue.',
  orange: 'Old orange star. Slow, warm, forgiving. Enjoy it.',
  giant: 'Blue giant. Everything here is big, and the shade is expensive. Stay out of the heat ring.',
  binary: 'Two suns, going round each other. The middle is not a shortcut.',
  flare: 'Flare star. When it erupts, put a planet between you and it. Any planet.',
  pulsar: 'Pulsar. Two beams, turning. Cross behind them, never in front.',
  blackhole: 'No sun. Just a place where the light goes round the outside. Do not go to see where it ends.',
};

export const WHALE_SEEN: Line[] = [
  { voice: 'vee', text: 'Contact. Ninety metres, no transponder, no engine. It is singing.' },
  { voice: 'vee', text: 'I do not have a form for this. I made it a stamp.' },
];

export const HINT_EMPTY_TANK = 'The tank is dry. I can call a tanker drone, or we can admire the view until it hits us.';
export const DRONE_COMING = 'Tanker drone is on its way. It charges by the metre.';
export const DRONE_DONE = 'Hose off. That was not cheap, and we both know it.';

export const DEATHS: Record<string, string> = {
  landing: 'met the ground sooner than planned',
  rock: 'was hit by a small rock with right of way',
  crushed: 'went to see what is under the clouds',
  heat: 'flew too close to a star, like in the story',
  ground: 'stood too long on hot ground',
  radiation: 'took the scenic route through a radiation belt',
  friction: 'came in a little fast',
  beam: 'was swept up by a pulsar',
  flare: 'was caught in the open by a flare',
  hole: 'fell into a black hole and is, strictly speaking, still falling',
  scuttled: 'handed in the keys',
};
