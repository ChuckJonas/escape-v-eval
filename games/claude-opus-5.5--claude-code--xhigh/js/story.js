/* Escape-V — characters and lines. All of it is optional: dialogue never
 * blocks the controls, any line can be skipped (X key or tap), and the whole
 * story layer can be switched off in the pause menu. */
(function (EV) {
  'use strict';

  const CAST = {
    MOTH: { name: 'MOTH', role: 'ship computer', color: '#9fe8ff', glyph: '◈' },
    JUNO: { name: 'Juno Okafor', role: 'dispatcher, home port', color: '#ffd27a', glyph: '✦' },
    VELA: { name: 'Capt. Vela', role: 'recorded 41 years ago', color: '#e892ff', glyph: '▼' },
    RADIO: { name: 'Radio', role: '', color: '#b8f5c8', glyph: '≋' },
  };

  // Vela's logs, found at the V-signal relays, one per system.
  const VELA_LOGS = [
    'Log one. If you hear this, you followed the triangle-pulse. Dot-dot-dot-dash. V. I left it here so I wouldn\'t be the only one who got out.',
    'Log two. Everyone said the outer systems were empty. They\'re not empty. They\'re just far, and nobody wanted to spend the fuel to find out.',
    'Log three. I lost a landing strut on a moon back there. Note to whoever: the computer\'s "probably fine" means "absolutely not fine".',
    'Log four. Swung around a gas giant today and came out forty meters per second richer. Best trade I ever made. Gravity is the only honest broker out here.',
    'Log five. The relays aren\'t mine. I just found them. Somebody built a chain of them, pointing outward, long before any of us.',
    'Log six. Ran into a fellow named Pim at a depot. He sells fuel and terrible jokes. He wouldn\'t say who pays him to be this far out.',
    'Log seven. I\'ve figured out the V. It isn\'t a letter. It\'s a shape: two paths leaving one point. A slingshot, seen from above.',
    'Log eight. The stars are getting stranger. One of them spins and sweeps the system like a lighthouse. Keep your shielding thick and your timing thicker.',
    'Log nine. I counted. Every relay sits where you can reach it with exactly enough fuel, if you fly well. It\'s a test. Or an invitation.',
    'Log ten. I don\'t think the builders left. I think they kept going, and the relays are breadcrumbs for whoever is stubborn enough.',
    'Log eleven. Saw a black hole today. Didn\'t look at it too long. It felt like it was looking back and doing the math.',
    'Log twelve. Short one. Running low. If you\'ve come this far, you already know the secret: you never escape gravity. You just learn to borrow it.',
  ];
  function velaLog(i) {
    if (i < VELA_LOGS.length) return VELA_LOGS[i];
    const frag = ['…coordinates only…', '…carrier wave, no voice…', '…a hum, like a laugh…', '…static shaped like a V…'];
    return `Log ${i + 1}: ${frag[i % frag.length]} The relay points farther out.`;
  }

  const MOTH = {
    intro: [
      'Good morning. I am MOTH, your Mostly Obedient Trajectory Handler. We are parked, fueled, and legally insured. Two of those are true.',
      'Hold the engine to lift off. Point prograde to speed up along your path, retrograde to slow down. The cyan line is where we go if you do nothing.',
    ],
    introTouch: 'Engine is the big button on the right. Turn with the left thumb; ▲ points prograde, ▼ retrograde.',
    introKeys: 'SPACE: engine. ←/→: turn. ↑ prograde, ↓ retrograde. TAB cycles missions, T opens the map. ESC has the rest.',
    liftoff: ['And we are flying. Please keep all limbs inside the ship.', 'Liftoff. The ground will miss us. Briefly, I hope.', 'Off we go. Mind the planet, it moves.'],
    orbit: ['Stable orbit. We could circle here forever. Please don\'t make me.', 'Orbit achieved. Falling, but sideways enough to miss.'],
    soi: (name) => [`We are now mostly ${name}'s problem.`, `${name} has the strongest pull here. Guidance is now relative to it.`, `Entering ${name}'s sphere of influence.`],
    lowFuel: ['Fuel below ten percent. I mention this calmly, for now.', 'Fuel is low. A station would be lovely.'],
    noFuel: 'Tanks are dry. Open the map (T) to call a fuel drone. It will cost us. Everything does.',
    rough: ['That was a landing in the legal sense.', 'Hull damage logged. I\'ve also logged my feelings.', 'Ouch. The struts filed a complaint.'],
    safe: ['Touchdown. Gentle as a feather, if feathers weighed nine tonnes.', 'Landed. Nicely done.', 'Contact. All four legs report in.'],
    assist: (dv) => [`Gravity assist: +${dv} m/s, free of charge.`, `Slingshot! We stole ${dv} m/s from a planet. It won\'t notice.`],
    heat: ['Hull temperature rising. The star is very large and very close.', 'It\'s getting hot. That\'s the hull, not the conversation.'],
    rad: ['Radiation. I\'ll count the clicks so you don\'t have to.'],
    debris: ['Debris strike! Something small and fast disagreed with us.'],
    warp: 'Time warp. The universe hurries; the ship does not. Our thrust per second is unchanged.',
    escapeReady: 'Escape trajectory locked. Cruise engines warming.',
    arrival: ['Cruise complete. We slept forty years and I still dreamt of trajectories.', 'New system. New gravity. Same us.', 'Waking up. We\'re on a flyby of the gateway world. Brake to stay, or swing on through.'],
    drone: 'Fuel drone inbound. Try to look solvent.',
    lostWarn: 'We are leaving the system without a cruise plan. Turn around or set a star system as the target.',
    survey: (name) => [`First landing on ${name}! The Survey Guild pays for this sort of thing.`],
    broke: 'We are in debt. Very modern of us.',
  };

  const JUNO = {
    hello: 'Juno here, dispatch. New pilot, old rocket, big universe. Let\'s start small: get yourself into orbit and I\'ll find you work.',
    m2: (moon) => `Nice orbit. Survey wants a marker planted on ${moon}. Land within the marker zone, slowly. Moons are gentle, mostly.`,
    m3: (dest) => `Good flying. I\'ve got a paying crate for ${dest}. Land on their pad and it\'s yours. The money, not the crate.`,
    m4: (where) => `Strange one: there\'s a pulse coming from ${where}. Dot-dot-dot-dash. Three short, one long, over and over. Go look?`,
    m5: (sys) => `That relay points at ${sys}. You\'d need real escape speed to cruise that far. Fill up, maybe upgrade, then go. I\'ll miss the paperwork.`,
  };

  const CARGO = ['medical gel', 'seed vault samples', 'replacement gyros', 'ore assay cores', 'mail sacks', 'reactor coolant', 'frozen yogurt cultures',
    'an accordion collection', 'a crate marked DO NOT OPEN', '4,000 rubber ducks', 'wedding cake (fragile)', 'telescope mirrors', 'sourdough starter', 'spare antennas', 'chess clocks', 'algae tanks'];
  const PASSENGERS = [
    ['Dr. Imre Sato', 'Wake me when we\'re not falling.'],
    ['a retired astronaut', 'In my day we didn\'t have predicted paths. We had hope.'],
    ['a nervous accountant', 'Is that much fuel normal? Asking for the budget.'],
    ['two newlyweds', 'Honeymoon in low orbit! Can you make it... loopier?'],
    ['a geologist', 'If you land near a cliff, I won\'t complain. Much.'],
    ['an off-duty pilot', 'I won\'t backseat. Retro. RETRO. Sorry.'],
    ['a botanist with a fern', 'The fern is fine with g-forces. I am not.'],
  ];
  const GREET = {
    cheerful: ['Welcome, welcome! Fuel\'s hot, coffee\'s hotter.', 'A visitor! Come in, mind the pad lights.'],
    gruff: ['You break it, you bought it.', 'Pad\'s yours. Don\'t scratch it.'],
    tired: ['Oh. A pilot. Hi. Fuel is over there.', 'Long shift. Short questions, please.'],
    nervous: ['You came in fast! Not complaining! Hello!', 'Please don\'t crash. We just repainted.'],
    poetic: ['Another orbit closes. Welcome, traveler.', 'Every landing is a small homecoming.'],
    bureaucratic: ['Docking permit stamped. Form 7B is optional. It\'s not.', 'Welcome. Please hold for regulatory welcoming.'],
  };

  EV.Story = { CAST, MOTH, JUNO, VELA_LOGS, velaLog, CARGO, PASSENGERS, GREET };
})(window.EV = window.EV || {});
