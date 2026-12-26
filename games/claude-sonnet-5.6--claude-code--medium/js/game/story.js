// Characters and lines. All of it can be skipped, or switched off in the pause menu.
export const MAGS = 'MAGS · dispatch';
export const ECHO = 'VERA-V · echo';

export const INTRO = [
  [MAGS, 'Morning, rookie. You\'re fuelled, patched and parked on Harbor. Nothing can hurt you until you light that engine.'],
  [MAGS, 'First job is easy: hop over to my beacon, just round the curve. Lift off, tip over, come down gently.'],
];

export const AFTER_MAIN = [
  [[MAGS, 'You landed it! Upright, even. Now Pip, our moon. It moves, so follow the amber BURN marker and let it lead you.']],
  [[MAGS, 'Pip\'s crew say thanks. They also say you parked on the coffee crate.'], [MAGS, 'Next: hold a clean orbit for me. Fast enough sideways that you keep missing the ground.']],
  [[MAGS, 'Textbook. Listen... the deep-space array picked up something odd out by the giant. Old call sign.'], [MAGS, 'Vera-V. A probe that hit escape velocity ninety years ago. It shouldn\'t be able to talk to us.']],
];

export const ECHOES = [
  [[ECHO, '...this is Vera, fifth of the line. All systems nominal. The sun is very small now. I am not afraid...'], [MAGS, 'That\'s her. A recorder pod, thrown off years ago. The rest of the trail leads out of this system. You\'ll want a jump drive.']],
  [[ECHO, '...I passed another star today. It pulled and I let it. Every well I fall into, I leave faster...'], [MAGS, 'Gravity assist. She never spent a gram of fuel. Keep going.']],
  [[ECHO, '...there is something dark ahead that bends the light. If I swing close enough, I may never stop...'], [MAGS, 'One more, rookie. Farther out. Please be careful.']],
  [[ECHO, '...whoever finds this: I was built to leave. You were built to come back. Do both. Vera, signing off.'], [MAGS, 'You caught up with her. Nobody ever has. The universe is still out there, though, and I still have parcels.']],
];

export const CHATTER = {
  deliver: ['Parcel\'s strapped in. Don\'t shake it. It might be bees.', 'Station crew is waiting. Gently does it.', 'It\'s "medical supplies". It clinks.'],
  hop: ['Survey beacon needs a visitor. Put it down next to the flag.', 'Geology wants boots on that exact rock. Not the one next to it.'],
  orbit: ['Science wants a stable orbit. Low point above ground, high point close in.', 'Park it in orbit and hum something while the cameras roll.'],
  rescue: ['Somebody\'s pod is adrift. Match speed, scoop them up, bring them to a station.', 'Distress call. Sounds embarrassed more than hurt.'],
  flyby: ['Close pass wanted. Dip in, grab the reading, get out.', 'The lab wants data from uncomfortably near. You\'re uncomfortably available.'],
  comet: ['A comet\'s swinging through. Match it and take a slice.'],
  salvage: ['Lost cargo tumbling in the belt. Mind the rocks.'],
};

export const WHALE = [[MAGS, 'Is that... a Lantern Whale? Match speed. Slowly. My grandmother swore they were real.']];
export const WHALE_MET = [[MAGS, 'It sang to you. I\'m logging this as "professional courtesy". The university will pay for that recording.']];
export const TUG = [[MAGS, 'Tug\'s on the way. I\'m putting it on your tab. Again: fuel gauge, rookie.']];
export const DEATH = ['The ship is lost.', 'Mags keeps your frequency open for a while.'];
