// All sound is synthesised: engine and RCS noise, effects, and a slow ambient score.
import { settings } from './game/game.js';

const NOTES = [110, 130.81, 146.83, 164.81, 196, 220, 261.63, 293.66, 329.63];
const CHORDS = [[0, 3, 5], [1, 4, 6], [2, 5, 7], [0, 4, 8]];

export class Audio {
  constructor() { this.ctx = null; this.next = 0; this.step = 0; }

  /** Browsers only allow sound after a user gesture. */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = (this.ctx = new Ctx());
    this.master = ctx.createGain(); this.master.connect(ctx.destination);
    this.music = ctx.createGain(); this.music.gain.value = 0.5; this.music.connect(this.master);
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = (type, freq) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const filter = ctx.createBiquadFilter(); filter.type = type; filter.frequency.value = freq;
      const gain = ctx.createGain(); gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.master); src.start();
      return gain;
    };
    this.engine = noise('lowpass', 320);
    this.rcs = noise('highpass', 2600);
  }

  tone(freq, dur, { type = 'sine', vol = 0.15, slide = 0, delay = 0, out = this.master, attack = 0.01 } = {}) {
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(out);
    osc.start(t); osc.stop(t + dur + 0.05);
  }

  play(name) {
    if (!this.ctx || !settings.sound) return;
    const T = (...a) => this.tone(...a);
    ({
      click: () => T(660, 0.06, { type: 'square', vol: 0.04 }),
      good: () => [523, 659, 784].forEach((f, i) => T(f, 0.22, { delay: i * 0.08, type: 'triangle' })),
      cash: () => [880, 1318].forEach((f, i) => T(f, 0.18, { delay: i * 0.07, type: 'square', vol: 0.05 })),
      radio: () => [420, 560].forEach((f, i) => T(f, 0.07, { delay: i * 0.08, type: 'square', vol: 0.03 })),
      warn: () => T(740, 0.18, { type: 'square', vol: 0.07, slide: 0.8 }),
      alarm: () => [0, 1, 2].forEach((i) => T(520, 0.2, { delay: i * 0.25, type: 'sawtooth', vol: 0.08 })),
      thud: () => T(110, 0.3, { type: 'triangle', vol: 0.35, slide: 0.35 }),
      lift: () => T(90, 0.5, { type: 'triangle', vol: 0.15, slide: 2 }),
      explode: () => { T(90, 1.4, { type: 'sawtooth', vol: 0.4, slide: 0.2 }); T(60, 1.8, { vol: 0.4, slide: 0.4 }); },
      charge: () => T(150, 3, { type: 'sawtooth', vol: 0.06, slide: 6, attack: 1 }),
      jump: () => T(1200, 1.2, { vol: 0.2, slide: 0.1 }),
      whale: () => [[180, 1.5], [260, 0.7], [150, 2]].forEach(([f, s], i) => T(f, 1.6, { delay: i * 1.1, slide: s, vol: 0.14, attack: 0.3 })),
    })[name]?.();
  }

  update(game, running) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(settings.sound ? 1 : 0, now, 0.05);
    this.engine.gain.setTargetAtTime(running ? game.ship.power * 0.3 : 0, now, 0.05);
    this.rcs.gain.setTargetAtTime(running && game.ship.rcs ? 0.035 : 0, now, 0.02);
    for (const name of game.sounds) this.play(name);
    game.sounds.length = 0;
    if (!settings.sound || !settings.music || now < this.next - 0.2) return;
    this.next = now + 7;
    // Farther out the chords sink lower.
    const depth = game.sys.ring ? 0.75 : 1;
    const chord = CHORDS[this.step++ % CHORDS.length];
    chord.forEach((n, i) => this.tone(NOTES[n] * depth, 8, { delay: i * 0.4, vol: 0.035, attack: 2.5, out: this.music }));
    if (this.step % 2) this.tone(NOTES[chord[2]] * 4 * depth, 3, { delay: 3.5, vol: 0.012, type: 'triangle', attack: 0.4, out: this.music });
  }
}
