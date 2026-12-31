/**
 * The words of the game. The letter for E. V. gives every run its reason to
 * go outward. Each of her notes also hands the player one idea about flying.
 */

export const SPEAKERS = {
  mags: 'Mags · Dispatch',
  ev: 'E. V.',
  toby: 'TOBY · Fuel drone',
  port: 'Port control',
  ship: 'Ship',
} as const;

export type Speaker = keyof typeof SPEAKERS;

/** Left behind at each address, in the order in which they are found. */
export const NOTES: readonly string[] = [
  'Dear carrier. Sorry about the climb. I wanted one more look at the next star, and you know how that goes. Forward everything. — E. V.',
  'A planet will lend you speed if you pass behind it. It never asks for it back. I have stopped feeling guilty. — E. V.',
  'I waited here for a storm to pass, in the shadow of a moon. Shadows are the cheapest shield there is. — E. V.',
  'People brake with fuel. I brake with weather. Dip into the high air, not the deep air, and hold on to your tea. — E. V.',
  'Two suns today. I had two sunsets and wrote one letter. Tell whoever writes to me that I read slowly. — E. V.',
  'Heavy worlds are honest. They tell you the price of leaving before you land. Look at the lift number. — E. V.',
  'Found the old slings. Nobody knows who built them. They throw you, and someone on the other side catches you. I cried a bit. — E. V.',
  'If you burn at the lowest point of a pass, the fuel counts double. My mother taught me that, about arguments. — E. V.',
  'I am not running away. I am running toward. It looks the same on a map. — E. V.',
  'A black hole is only a very serious planet. Keep your distance, keep your speed, and do not make jokes near it. — E. V.',
  'You have come further than anyone. If you are still carrying the letter, you may as well know: I sent it. — E. V.',
  'I wrote it to whoever would come and look. The address was only ever a direction. Keep it, or keep going. — E. V.',
];

const LATE_NOTES: readonly string[] = [
  'Still going. The stars out here do not have names yet. I left them blank for you. — E. V.',
  'I planted a flag, then took it down again. It looked bossy. — E. V.',
  'Some days I turn the stabilizer off and let the sky go round. Recommended. — E. V.',
  'If you hear music on the empty band, that is me. I only know the one song. — E. V.',
  'There is no last star. I checked. — E. V.',
];

export function noteText(index: number): string {
  return index < NOTES.length ? NOTES[index]! : LATE_NOTES[(index - NOTES.length) % LATE_NOTES.length]!;
}

export const WELCOME = {
  first: 'Morning. The Union gives you one ship and one parcel. The ship is the one with the engine. Hold it up and follow the needle.',
  firstTouch: 'Morning. The Union gives you one ship and one parcel. Hold the big button to climb, then follow the needle.',
};

export const EPITAPHS: readonly string[] = [
  'The letter was found undamaged, as always. It has been given to the next carrier.',
  'The Postal Union thanks you for your service, and asks for the boots back.',
  'Gravity sends its regards.',
  'Mags has put your mug on the high shelf, with the others.',
  'Under “reason for non-delivery” Mags wrote: “enthusiasm”.',
  'The universe is large. You found the one hard part of it.',
  'The letter goes on. It is very patient.',
  'The insurance form has a box for this. It is a well-worn box.',
];

export const TOBY_LINES: readonly string[] = [
  'Good day! I am TOBY. You are out of fuel. I am so glad we met.',
  'TOBY here again! I have put your name on a little list. It is a list of friends.',
  'Hello! I brought fuel and an invoice. Which would you like first? It is the invoice.',
  'You again! I told the other drones about you.',
];

export const PORT_GREETINGS: readonly string[] = [
  'Welcome to {port}. Put it down anywhere. Really, anywhere.',
  '{port} here. Wind is fine, ground is where you left it.',
  'This is {port}. We have fuel, soup, and opinions.',
  '{port} control. Slow is smooth, and smooth is cheaper to repair.',
];

export const SOFT_LANDINGS: readonly string[] = [
  'Barely felt that. The parcel did not even wake up.',
  'Lovely. Do that every time and I will be out of a job.',
  'Textbook. Someone should write that textbook.',
];

export const ROUGH_LANDINGS: readonly string[] = [
  'I heard that from here. There is no air between us, and I heard that.',
  'Technically a landing. Please buy the ship something nice.',
  'The ground says ow.',
];
