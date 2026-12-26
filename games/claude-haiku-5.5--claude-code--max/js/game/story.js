/**
 * Story: the main objective chain and the dialogue lines. Everything here is optional.
 * The player can skip every line; the objectives still show on screen and in the log.
 *
 * Voices: "Dispatch" is the courier company's comms. "Tuck" is the mechanic at Outpost Halo.
 * "Relay" is the old gate beacon that answers when a gate is crossed.
 */

/** Tutorial objectives for sector 0, in order. Each one is a mission with main = true. */
export const TUTORIAL = [
  {
    id: 'scan-tess',
    kind: 'survey',
    target: 'planet0-moon0',
    title: 'Scan Tess',
    text: 'Lift off from Outpost Halo and fly past Tess. Stay 1.2 to 3.2 of its radii out.',
  },
  {
    id: 'land-marrow',
    kind: 'deliver',
    target: 'planet1',
    title: 'Deliver to Marrow',
    text: 'Land on Marrow with the scan data. Upright and slow: under 7 km/s and near vertical.',
  },
  {
    id: 'return-halo',
    kind: 'deliver',
    target: 'halo',
    title: 'Dock at Outpost Halo',
    text: 'Fly back to Outpost Halo and land on the station. Press Enter there for the shop and depot.',
  },
];

/** Dialogue lines keyed by event. Each line has a speaker and text. */
export const LINES = {
  intro: [
    { who: 'Dispatch', text: 'Courier 7, you are clear to launch from Outpost Halo. The ship is Escape-V. Old, but she flies true.' },
    { who: 'Dispatch', text: 'Hold ↑ or ↓ to point along or against your path. Hold Space to burn. Turn with ← and →.' },
  ],
  'scan-tess-done': [{ who: 'Dispatch', text: 'Good scan. The lanes are cleaner when you know where you are going.' }],
  'marrow-landed': [{ who: 'Dispatch', text: 'Marrow has your delivery. Press Enter on the landing pad to open the depot.' }],
  'halo-docked': [{ who: 'Tuck', text: 'Back in one piece? Good. Fuel, hull, and upgrades are all in the shop. Prices are fair.' }],
  'first-gate': [
    { who: 'Relay', text: 'Gate open. Outbound lane. Welcome to the next sector.' },
    { who: 'Dispatch', text: 'Sector 1 is hotter. Watch the star and the debris belts.' },
  ],
  'gate-arrival': [{ who: 'Relay', text: 'Inbound gate. You are on a stable orbit at the edge of the sector. Gravity will do most of the work.' }],
  'heat-warning': [{ who: 'Dispatch', text: 'Corona heat. Get out of the star\'s zone or you will burn.' }],
  'radiation-warning': [{ who: 'Dispatch', text: 'Radiation belt. Shielding helps, or get out fast.' }],
  'debris-warning': [{ who: 'Dispatch', text: 'Debris belt. Small hits, but they add up.' }],
  'rough-landing': [{ who: 'Tuck', text: 'That was rough. Hull is damaged. Repairs are at the depot.' }],
  'fuel-empty': [{ who: 'Dispatch', text: 'Propellant is gone. You can still coast. A tanker is on its way and will top you up for a fee.' }],
  'mission-done': [{ who: 'Dispatch', text: 'Delivery confirmed. Payment is on its way.' }],
  'no-grapple': [{ who: 'Tuck', text: 'You need a grapple arm for retrieval jobs. Check the shipyard.' }],
  'run-over': [{ who: 'Dispatch', text: 'Contact lost. The lanes will remember you.' }],
};

/** Short messages for the log and message strip (no dialogue). */
export const NOTES = {
  'gate-crossed': 'Gate crossed.',
  'touch-safe': 'Safe touchdown.',
  'touch-rough': 'Rough touchdown. Hull damaged.',
  'liftoff': 'Liftoff.',
  'debris-hit': 'Debris hit.',
  'scoop-on': 'Fuel scoop: refuelling.',
  'reference': 'Reference frame',
};

/**
 * Main-objective chain after the tutorial, by step number k (k >= 3): an odd step is the
 * outbound gate of the current sector, an even step is a delivery in the sector you are in.
 */
export function nextMainStep(k) {
  return k % 2 === 1 ? { kind: 'gate' } : { kind: 'deliver' };
}

/** Story queue: lines to show, and whether the player wants them shown. */
export class StoryQueue {
  constructor() {
    this.queue = [];
    this.log = [];
    this.skipAll = false;
    this.current = null;
    this.timer = 0;
  }

  /** Queue the lines for an event. Logged in every case; shown unless skipping. */
  push(key) {
    const lines = LINES[key];
    if (!lines) return;
    for (const line of lines) {
      this.log.push(line);
      if (this.log.length > 60) this.log.shift();
      if (!this.skipAll) this.queue.push(line);
    }
  }

  /** Message-only note (no speaker). */
  note(text) {
    this.log.push({ who: '', text });
    if (this.log.length > 60) this.log.shift();
    this.queue.push({ who: '', text, note: true });
  }

  /** Advance the current line. Returns the line on screen, or null. */
  update(dt) {
    if (!this.current && this.queue.length) {
      this.current = this.queue.shift();
      this.timer = 0;
    }
    if (this.current) {
      this.timer += dt;
      const hold = this.current.note ? 3.5 : 5.5 + this.current.text.length / 25;
      if (this.timer > hold) this.current = null;
    }
    return this.current;
  }

  /** Skip the line on screen and everything queued. */
  skip() {
    this.queue.length = 0;
    this.current = null;
  }
}
