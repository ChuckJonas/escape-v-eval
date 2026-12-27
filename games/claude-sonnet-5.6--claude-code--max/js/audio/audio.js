// All sound is synthesised: engine and thruster noise that follow the ship,
// short effects for events, and a slow generative score. The score now and then
// slips in the call the story is about, three short notes and a long one.

const CHORDS = [
  [110, 164.8, 246.9, 329.6], // A minor add 9
  [87.3, 130.8, 220, 329.6], // F major 7
  [130.8, 196, 246.9, 329.6], // C major 7
  [98, 146.8, 246.9, 329.6], // G 6
  [82.4, 123.5, 196, 293.7], // E minor 7
  [73.4, 146.8, 220, 329.6], // D minor 9
];
const BELLS = [440, 523.3, 587.3, 659.3, 784, 880];
const CHORD_SECONDS = 9;

export class Audio {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.chord = 0;
    this.nextChord = 0;
    this.nextBell = 0;
    this.nextCall = 0;
    this.nextAlarm = 0;
  }

  /** Browsers allow sound only after the player has touched something. */
  unlock() {
    if (!this.ctx) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      this.build(new Context());
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  build(ctx) {
    this.ctx = ctx;
    const gain = (value, out) => {
      const node = ctx.createGain();
      node.gain.value = value;
      node.connect(out);
      return node;
    };
    this.master = gain(0, ctx.destination);
    this.effects = gain(1, this.master);
    this.music = gain(0, this.master);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // Continuous voices, silent until the ship asks for them.
    const loop = (type, frequency, q) => {
      const source = ctx.createBufferSource();
      source.buffer = this.noise;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const out = gain(0, this.effects);
      source.connect(filter).connect(out);
      source.start();
      return { filter, out };
    };
    this.engine = loop('lowpass', 300, 0.7);
    this.jets = loop('bandpass', 3200, 0.9);
    this.hum = ctx.createOscillator();
    this.hum.type = 'sawtooth';
    this.hum.frequency.value = 46;
    const soften = ctx.createBiquadFilter();
    soften.type = 'lowpass';
    soften.frequency.value = 130;
    this.humGain = gain(0, this.effects);
    this.hum.connect(soften).connect(this.humGain);
    this.hum.start();
    this.apply();
  }

  /** Applies the sound and music settings. */
  apply() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.settings.sound ? 0.7 : 0, now, 0.05);
    this.music.gain.setTargetAtTime(this.settings.music ? 0.8 : 0, now, 0.5);
  }

  update({ power = 0, rcs = 0, alarm = false, charge = 0, active = false }) {
    const ctx = this.ctx;
    if (!ctx || !this.settings.sound) return;
    const now = ctx.currentTime;
    const thrust = active ? power : 0;
    this.engine.out.gain.setTargetAtTime(thrust * 0.45, now, 0.03);
    this.engine.filter.frequency.setTargetAtTime(220 + thrust * 700, now, 0.05);
    this.humGain.gain.setTargetAtTime(thrust * 0.22, now, 0.03);
    this.jets.out.gain.setTargetAtTime(active ? Math.min(1, Math.abs(rcs)) * 0.07 : 0, now, 0.015);
    if (alarm && now > this.nextAlarm) {
      this.tone(880, 0.12, { type: 'square', volume: 0.09 });
      this.tone(660, 0.12, { type: 'square', volume: 0.09, delay: 0.16 });
      this.nextAlarm = now + 0.7;
    }
    if (charge > 0 && now > this.nextAlarm) {
      this.tone(220 + charge * 660, 0.18, { type: 'triangle', volume: 0.12 });
      this.nextAlarm = now + 0.2;
    }
    if (this.settings.music) this.score(now);
  }

  score(now) {
    if (now > this.nextChord) {
      this.nextChord = now + CHORD_SECONDS;
      this.chord = (this.chord + (Math.random() < 0.7 ? 1 : 2)) % CHORDS.length;
      CHORDS[this.chord].forEach((frequency, i) => {
        this.pad(frequency, CHORD_SECONDS + 3, i * 0.6);
      });
    }
    if (now > this.nextBell) {
      this.nextBell = now + 2.5 + Math.random() * 5;
      if (Math.random() < 0.45) this.bell(BELLS[Math.floor(Math.random() * BELLS.length)], 0.035);
    }
    if (!this.nextCall) this.nextCall = now + 25;
    if (now > this.nextCall) {
      this.nextCall = now + 70 + Math.random() * 60;
      this.call(0.03);
    }
  }

  pad(frequency, seconds, delay) {
    const ctx = this.ctx;
    const start = ctx.currentTime + delay;
    for (const detune of [-4, 4]) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = frequency;
      osc.detune.value = detune;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, start);
      env.gain.linearRampToValueAtTime(0.028, start + 3);
      env.gain.setValueAtTime(0.028, start + seconds - 4);
      env.gain.linearRampToValueAtTime(0, start + seconds);
      osc.connect(env).connect(this.music);
      osc.start(start);
      osc.stop(start + seconds + 0.1);
    }
  }

  bell(frequency, volume, delay = 0, seconds = 2.2) {
    this.tone(frequency, seconds, { volume, delay, out: this.music });
    this.tone(frequency * 2.76, seconds * 0.4, { volume: volume * 0.3, delay, out: this.music });
  }

  /** Three short and one long. */
  call(volume) {
    for (let i = 0; i < 3; i++) this.bell(587.3, volume, i * 0.22, 0.5);
    this.bell(466.2, volume * 1.2, 0.72, 2.6);
  }

  tone(frequency, seconds, { type = 'sine', volume = 0.2, delay = 0, to = null, out = null } = {}) {
    const ctx = this.ctx;
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, start + seconds);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(volume, start + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0008, start + seconds);
    osc.connect(env).connect(out ?? this.effects);
    osc.start(start);
    osc.stop(start + seconds + 0.05);
  }

  rush(seconds, from, to, volume) {
    const ctx = this.ctx;
    const start = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(to, start + seconds);
    const env = ctx.createGain();
    env.gain.setValueAtTime(volume, start);
    env.gain.exponentialRampToValueAtTime(0.0008, start + seconds);
    source.connect(filter).connect(env).connect(this.effects);
    source.start(start);
    source.stop(start + seconds + 0.05);
  }

  play(name, pitch = 1) {
    if (!this.ctx || !this.settings.sound) return;
    const effect = {
      thud: () => {
        this.tone(110, 0.22, { to: 40, volume: 0.45 });
        this.rush(0.18, 700, 90, 0.25);
      },
      crunch: () => {
        this.rush(0.35, 2400, 150, 0.5);
        this.tone(70, 0.3, { type: 'square', to: 35, volume: 0.18 });
      },
      boom: () => {
        this.rush(2, 1800, 50, 0.9);
        this.tone(64, 1.6, { to: 24, volume: 0.6 });
      },
      coin: () => {
        this.tone(988, 0.09, { type: 'square', volume: 0.07 });
        this.tone(1319, 0.25, { type: 'square', volume: 0.07, delay: 0.08 });
      },
      chime: () => [523.3, 659.3, 784, 1046.5].forEach((f, i) => this.tone(f, 0.6, { type: 'triangle', volume: 0.16, delay: i * 0.09 })),
      blip: () => this.tone(720 * pitch, 0.07, { type: 'triangle', volume: 0.1 }),
      radio: () => {
        this.rush(0.08, 5000, 2000, 0.09);
        for (let i = 0; i < 3; i++) this.tone(520 * pitch + i * 37, 0.045, { type: 'square', volume: 0.035, delay: 0.07 + i * 0.06 });
      },
      jump: () => {
        this.tone(60, 3.2, { type: 'sawtooth', to: 900, volume: 0.12 });
        this.rush(3.2, 150, 6000, 0.22);
      },
      arrive: () => {
        this.rush(1.1, 6000, 100, 0.35);
        [196, 293.7, 392].forEach((f) => this.tone(f, 1.6, { type: 'triangle', volume: 0.12 }));
      },
      alert: () => [740, 740, 740].forEach((f, i) => this.tone(f, 0.1, { type: 'square', volume: 0.1, delay: i * 0.16 })),
      call: () => this.call(0.12),
      debris: () => this.rush(0.12, 4000, 900, 0.35),
    }[name];
    effect?.();
  }
}
