/**
 * Sound: everything is synthesized with the Web Audio API, there are no
 * sample files.
 *
 * Continuous sounds (main engine, thrusters, wind, alarm) follow the state of
 * the ship every frame.  One-shot sounds are played for events.  The music is
 * a slow generated sequence of soft chords and single notes.
 */

export type SoundName =
  | 'click'
  | 'deny'
  | 'target'
  | 'liftoff'
  | 'land'
  | 'rough'
  | 'hit'
  | 'boom'
  | 'jump'
  | 'arrive'
  | 'mission'
  | 'fail'
  | 'buy'
  | 'sell'
  | 'refuel'
  | 'accept'
  | 'ref'
  | 'tow'
  | 'boost'
  | 'auto';

export interface FrameSound {
  /** Main engine power 0..1 (plus booster). */
  power: number;
  /** Thruster command -1..1. */
  rcs: number;
  /** Air rushing past, 0..1. */
  wind: number;
  /** 0 none, 1 warning, 2 danger. */
  alarm: number;
}

const SILENT: FrameSound = { power: 0, rcs: 0, wind: 0, alarm: 0 };

/** Chords of the music, as semitones above the root note, and the root notes in Hz. */
const CHORDS = [
  { root: 73.42, notes: [0, 7, 14, 16, 21] }, // D
  { root: 61.74, notes: [0, 7, 12, 15, 22] }, // B minor
  { root: 98.0, notes: [0, 7, 14, 16, 23] }, // G
  { root: 55.0, notes: [0, 7, 12, 14, 19] }, // A sus
];
const CHORD_TIME = 14;

export class Sound {
  private ctx: AudioContext | null = null;
  private sfx: GainNode | null = null;
  private music: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineTone: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private rcsGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private soundOn = true;
  private musicOn = true;
  private alarmIn = 0;
  private nextChord = 0;
  private nextNote = 0;
  private chord = 0;

  /** Sound may only start after a key press or a touch: call this from one. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !document.hidden) void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    const ctx = this.ctx;
    const out = ctx.createDynamicsCompressor();
    out.connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.sfx.connect(out);
    this.music = ctx.createGain();
    this.music.connect(out);
    this.applyVolumes();

    // One buffer of noise feeds the engine, the thrusters and the wind.
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      // Slightly reddened noise: less harsh than white.
      last = last * 0.6 + (Math.random() * 2 - 1) * 0.4;
      data[i] = last * 1.8;
    }
    const source = (): AudioBufferSourceNode => {
      const s = ctx.createBufferSource();
      s.buffer = noise;
      s.loop = true;
      s.start();
      return s;
    };

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 300;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    source().connect(this.engineFilter).connect(this.engineGain).connect(this.sfx);
    this.engineTone = ctx.createOscillator();
    this.engineTone.type = 'sawtooth';
    this.engineTone.frequency.value = 48;
    const toneGain = ctx.createGain();
    toneGain.gain.value = 0.35;
    this.engineTone.connect(toneGain).connect(this.engineFilter);
    this.engineTone.start();

    const rcsFilter = ctx.createBiquadFilter();
    rcsFilter.type = 'bandpass';
    rcsFilter.frequency.value = 2600;
    rcsFilter.Q.value = 0.8;
    this.rcsGain = ctx.createGain();
    this.rcsGain.gain.value = 0;
    source().connect(rcsFilter).connect(this.rcsGain).connect(this.sfx);

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 600;
    windFilter.Q.value = 0.5;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    source().connect(windFilter).connect(this.windGain).connect(this.sfx);

    this.nextChord = ctx.currentTime + 0.5;
    this.nextNote = ctx.currentTime + 4;

    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend();
      else void this.ctx.resume();
    });
  }

  setEnabled(sound: boolean, music: boolean): void {
    this.soundOn = sound;
    this.musicOn = music;
    this.applyVolumes();
  }

  private applyVolumes(): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfx || !this.music) return;
    this.sfx.gain.setTargetAtTime(this.soundOn ? 0.5 : 0, ctx.currentTime, 0.05);
    this.music.gain.setTargetAtTime(this.musicOn ? 0.16 : 0, ctx.currentTime, 0.4);
  }

  /** Follow the ship. Pass null while the game is paused. */
  frame(state: FrameSound | null, dt: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.engineGain || !this.rcsGain || !this.windGain) return;
    const s = state ?? SILENT;
    const now = ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(s.power > 0 ? 0.16 + 0.5 * s.power : 0, now, 0.04);
    this.engineFilter!.frequency.setTargetAtTime(220 + 700 * s.power, now, 0.06);
    this.engineTone!.frequency.setTargetAtTime(42 + 30 * s.power, now, 0.06);
    this.rcsGain.gain.setTargetAtTime(Math.abs(s.rcs) > 0.05 ? 0.05 + 0.1 * Math.abs(s.rcs) : 0, now, 0.02);
    this.windGain.gain.setTargetAtTime(Math.min(0.5, s.wind * 0.5), now, 0.15);

    if (s.alarm > 0) {
      this.alarmIn -= dt;
      if (this.alarmIn <= 0) {
        this.alarmIn = s.alarm >= 2 ? 0.45 : 1.3;
        this.tone(s.alarm >= 2 ? 880 : 620, 0.09, 'square', 0.1);
      }
    } else {
      this.alarmIn = 0;
    }
    if (this.musicOn) this.compose();
  }

  // -------------------------------------------------------------------------
  // One-shot sounds

  play(name: SoundName): void {
    if (!this.ctx || !this.soundOn) return;
    switch (name) {
      case 'click':
        this.tone(660, 0.05, 'triangle', 0.12);
        break;
      case 'target':
        this.tone(740, 0.06, 'triangle', 0.14);
        this.tone(990, 0.08, 'triangle', 0.12, 0.07);
        break;
      case 'deny':
        this.tone(150, 0.16, 'square', 0.1);
        break;
      case 'ref':
        this.tone(520, 0.1, 'sine', 0.14);
        this.tone(390, 0.14, 'sine', 0.14, 0.1);
        break;
      case 'liftoff':
        this.burst(0.5, 500, 120, 0.25);
        break;
      case 'land':
        this.thump(90, 0.25, 0.5);
        break;
      case 'rough':
        this.thump(70, 0.4, 0.8);
        this.burst(0.35, 1800, 300, 0.4);
        break;
      case 'hit':
        this.burst(0.18, 3000, 600, 0.45);
        this.thump(120, 0.12, 0.4);
        break;
      case 'boom':
        this.burst(1.6, 2400, 60, 0.9);
        this.thump(55, 0.9, 0.9);
        break;
      case 'jump':
        this.sweep(110, 1760, 1.6, 0.2);
        this.burst(1.7, 300, 5000, 0.2);
        break;
      case 'arrive':
        this.sweep(1320, 220, 1.2, 0.16);
        break;
      case 'mission':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.16, i * 0.11));
        break;
      case 'accept':
        this.tone(523.25, 0.1, 'triangle', 0.14);
        this.tone(783.99, 0.16, 'triangle', 0.14, 0.1);
        break;
      case 'fail':
        this.tone(330, 0.2, 'sawtooth', 0.1);
        this.tone(233, 0.35, 'sawtooth', 0.1, 0.2);
        break;
      case 'buy':
        this.tone(880, 0.07, 'square', 0.07);
        this.tone(1320, 0.12, 'square', 0.07, 0.08);
        break;
      case 'sell':
        this.tone(1320, 0.07, 'square', 0.07);
        this.tone(880, 0.12, 'square', 0.07, 0.08);
        break;
      case 'refuel':
        this.burst(0.4, 900, 2600, 0.14);
        break;
      case 'tow':
        this.tone(440, 0.12, 'sine', 0.14);
        this.tone(440, 0.12, 'sine', 0.14, 0.25);
        break;
      case 'boost':
        this.burst(0.9, 400, 2400, 0.5);
        break;
      case 'auto':
        this.tone(587, 0.08, 'sine', 0.14);
        this.tone(880, 0.12, 'sine', 0.14, 0.09);
        break;
    }
  }

  /** A short note. */
  private tone(freq: number, length: number, type: OscillatorType, volume: number, delay = 0, to: AudioNode | null = this.sfx): void {
    const ctx = this.ctx;
    if (!ctx || !to) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(to);
    osc.start(t);
    osc.stop(t + length + 0.05);
  }

  /** A glide from one pitch to another. */
  private sweep(from: number, to: number, length: number, volume: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + length);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(volume, t + length * 0.3);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(this.sfx);
    osc.start(t);
    osc.stop(t + length + 0.05);
  }

  /** A low thud. */
  private thump(freq: number, length: number, volume: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.4, t + length);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(this.sfx);
    osc.start(t);
    osc.stop(t + length + 0.05);
  }

  /** A burst of noise whose colour slides from one frequency to another. */
  private burst(length: number, from: number, to: number, volume: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfx) return;
    const t = ctx.currentTime;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + length);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    src.connect(filter).connect(gain).connect(this.sfx);
    src.start(t);
  }

  // -------------------------------------------------------------------------
  // Music

  /** Schedule the music a little ahead of the clock. */
  private compose(): void {
    const ctx = this.ctx;
    const out = this.music;
    if (!ctx || !out) return;
    const now = ctx.currentTime;
    // After a long pause (hidden tab) start again from now.
    if (this.nextChord < now - 1) this.nextChord = now + 0.2;
    if (this.nextNote < now - 1) this.nextNote = now + 2;

    if (now + 0.5 >= this.nextChord) {
      const chord = CHORDS[this.chord % CHORDS.length]!;
      this.chord++;
      const t = this.nextChord;
      for (const semis of [0, 7, chord.notes[2]!]) {
        for (const detune of [-5, 6]) {
          const osc = ctx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.value = chord.root * Math.pow(2, semis / 12);
          osc.detune.value = detune;
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0, t);
          gain.gain.linearRampToValueAtTime(0.11, t + 5);
          gain.gain.linearRampToValueAtTime(0.08, t + CHORD_TIME - 2);
          gain.gain.linearRampToValueAtTime(0, t + CHORD_TIME + 5);
          osc.connect(gain).connect(out);
          osc.start(t);
          osc.stop(t + CHORD_TIME + 5.2);
        }
      }
      this.nextChord += CHORD_TIME;
    }

    if (now + 0.5 >= this.nextNote) {
      const chord = CHORDS[(this.chord + CHORDS.length - 1) % CHORDS.length]!;
      const semis = chord.notes[Math.floor(Math.random() * chord.notes.length)]!;
      const octave = Math.random() < 0.35 ? 8 : 4;
      const freq = chord.root * octave * Math.pow(2, semis / 12);
      const t = this.nextNote;
      // The note and two quieter echoes.
      [0, 0.42, 0.84].forEach((delay, k) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const gain = ctx.createGain();
        const peak = 0.12 / (1 + k * 1.6);
        gain.gain.setValueAtTime(0, t + delay);
        gain.gain.linearRampToValueAtTime(peak, t + delay + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + delay + 3.2);
        osc.connect(gain).connect(out);
        osc.start(t + delay);
        osc.stop(t + delay + 3.4);
      });
      this.nextNote += 2.2 + Math.random() * 4.5;
    }
  }
}
