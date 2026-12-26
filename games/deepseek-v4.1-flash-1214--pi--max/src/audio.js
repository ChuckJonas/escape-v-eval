/* ==========================================================================
 * ESCAPE-V — audio.js
 * Small procedural WebAudio soundscape: calm generated music and synth SFX.
 * No external files. Everything can be muted from the pause menu.
 * ========================================================================== */

const Sound = {
  ctx: null,
  master: null,
  sfxBus: null,
  musicBus: null,
  enabled: true,
  engineGain: null,
  engineFilter: null,
  rcsGain: null,
  rumbleGain: null,
  noiseBuf: null,
  musicTimer: null,
  musicStep: 0,
  started: false,

  init() {
    if (this.ctx) { this.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch (e) {
      this.ctx = null;
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.8 : 0;
    this.master.connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.75;
    this.sfxBus.connect(this.master);

    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.65;
    const delay = ctx.createDelay(1.2);
    delay.delayTime.value = 0.43;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    this.musicBus.connect(this.master);
    this.musicBus.connect(delay);
    delay.connect(fb);
    fb.connect(delay);
    delay.connect(wet);
    wet.connect(this.master);

    // reusable white-noise buffer
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let seed = 1234567;
    for (let i = 0; i < len; i++) {
      seed = (seed * 16807) % 2147483647;
      data[i] = (seed / 2147483647) * 2 - 1;
    }
    this.noiseBuf = buf;

    /* engine loop */
    const eng = ctx.createBufferSource();
    eng.buffer = buf; eng.loop = true;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass'; this.engineFilter.frequency.value = 220; this.engineFilter.Q.value = 0.7;
    this.engineGain = ctx.createGain(); this.engineGain.gain.value = 0;
    eng.connect(this.engineFilter); this.engineFilter.connect(this.engineGain); this.engineGain.connect(this.sfxBus);
    eng.start();

    // low rumble tied to engine power
    const rumble = ctx.createOscillator();
    rumble.type = 'triangle'; rumble.frequency.value = 46;
    this.rumbleGain = ctx.createGain(); this.rumbleGain.gain.value = 0;
    const lpf = ctx.createBiquadFilter(); lpf.type = 'lowpass'; lpf.frequency.value = 130;
    rumble.connect(lpf); lpf.connect(this.rumbleGain); this.rumbleGain.connect(this.sfxBus);
    rumble.start();

    /* RCS hiss loop */
    const rcs = ctx.createBufferSource();
    rcs.buffer = buf; rcs.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 0.6;
    this.rcsGain = ctx.createGain(); this.rcsGain.gain.value = 0;
    rcs.connect(bp); bp.connect(this.rcsGain); this.rcsGain.connect(this.sfxBus);
    rcs.start();

    this.startAmbient();
    this.resume();
  },

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  },

  setEnabled(on) {
    this.enabled = !!on;
    if (this.master && this.ctx) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(this.enabled ? 0.8 : 0, t, 0.06);
    }
    if (this.enabled) this.resume();
  },

  updateEngine(power, rcsActive, active) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const p = clamp01(power);
    const on = !!active;
    const engTarget = on ? 0.006 + p * 0.075 : 0;
    const rcsTarget = on && rcsActive ? 0.028 : 0;
    this.engineGain.gain.setTargetAtTime(engTarget, t, 0.07);
    this.rumbleGain.gain.setTargetAtTime(on ? p * 0.035 : 0, t, 0.08);
    this.rcsGain.gain.setTargetAtTime(rcsTarget, t, 0.025);
    this.engineFilter.frequency.setTargetAtTime(150 + p * 420, t, 0.08);
  },

  startAmbient() {
    const ctx = this.ctx;
    // Low detuned drone pad.
    const padGain = ctx.createGain();
    padGain.gain.value = 0.032;
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass'; padFilter.frequency.value = 360; padFilter.Q.value = 0.4;
    padGain.connect(padFilter); padFilter.connect(this.musicBus);
    const freqs = [73.42, 110.0, 146.83];
    freqs.forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = i === 2 ? 'sine' : 'triangle';
      o.frequency.value = f;
      o.detune.value = (i - 1) * 5;
      const g = ctx.createGain();
      g.gain.value = i === 2 ? 0.45 : 0.7;
      o.connect(g); g.connect(padGain);
      o.start();
    });
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.055;
    const lfoGain = ctx.createGain(); lfoGain.gain.value = 110;
    lfo.connect(lfoGain); lfoGain.connect(padFilter.frequency);
    lfo.start();

    // Sparse pentatonic sequence, scheduled with a timer. Low volume, lots of space.
    const scale = [293.66, 349.23, 392.0, 440.0, 523.25, 587.33, 698.46, 783.99];
    const patterns = [
      [0, -1, 2, -1, 4, -1, 2, -1, 5, -1, 3, -1, 2, -1, -1, -1],
      [2, -1, 4, -1, 5, -1, 7, -1, 5, -1, 4, -1, 2, -1, 0, -1],
      [0, -1, 3, -1, 4, -1, 2, -1, 5, -1, 4, -1, 3, -1, -1, -1],
      [4, -1, -1, 5, -1, 7, -1, -1, 5, -1, 4, -1, 2, -1, -1, -1],
    ];
    this.musicStep = 0;
    if (this.musicTimer) clearInterval(this.musicTimer);
    this.musicTimer = setInterval(() => {
      if (!this.ctx || !this.enabled || this.ctx.state !== 'running') return;
      const pat = patterns[Math.floor(this.musicStep / 32) % patterns.length];
      const note = pat[this.musicStep % 16];
      this.musicStep++;
      if (note < 0) return;
      const f = scale[note] * (Math.random() < 0.15 ? 0.5 : 1);
      this.pluck(f, 0.018 + Math.random() * 0.012, 2.4, 'sine');
      if (note >= 4 && Math.random() < 0.4) this.pluck(f * 2, 0.006, 1.6, 'triangle', 0.18);
    }, 760);
  },

  pluck(freq, vol, dur, type, delay) {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime + (delay || 0);
    const o = ctx.createOscillator();
    o.type = type || 'sine'; o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.musicBus);
    o.start(t0); o.stop(t0 + dur + 0.05);
  },

  tone(freq, freq2, dur, vol, type, delay) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx, t0 = ctx.currentTime + (delay || 0);
    const o = ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (freq2 && freq2 !== freq) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq2), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol || 0.05), t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.sfxBus);
    o.start(t0); o.stop(t0 + dur + 0.03);
  },

  noise(dur, vol, type, freq, freq2, delay) {
    if (!this.ctx || !this.enabled || !this.noiseBuf) return;
    const ctx = this.ctx, t0 = ctx.currentTime + (delay || 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type || 'lowpass';
    f.frequency.setValueAtTime(freq || 800, t0);
    if (freq2) f.frequency.exponentialRampToValueAtTime(Math.max(30, freq2), t0 + dur);
    f.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol || 0.06), t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(this.sfxBus);
    src.start(t0, Math.random() * 1.5); src.stop(t0 + dur + 0.05);
  },

  play(name) {
    if (!this.ctx || !this.enabled) return;
    switch (name) {
      case 'click': this.tone(680, 880, 0.055, 0.035, 'sine'); break;
      case 'hover': this.tone(520, 520, 0.03, 0.014, 'sine'); break;
      case 'reward':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, f, 0.22, 0.055, 'triangle', i * 0.085));
        break;
      case 'deny': this.tone(170, 115, 0.18, 0.055, 'sawtooth'); break;
      case 'pickup': this.tone(440, 660, 0.12, 0.05, 'sine'); this.tone(660, 990, 0.14, 0.04, 'sine', 0.1); break;
      case 'scanDone': this.tone(880, 880, 0.09, 0.045, 'sine'); this.tone(1174, 1174, 0.16, 0.045, 'sine', 0.1); break;
      case 'land':
        this.noise(0.28, 0.11, 'lowpass', 360, 90);
        this.tone(96, 48, 0.24, 0.085, 'sine');
        break;
      case 'thud':
        this.noise(0.35, 0.17, 'lowpass', 520, 80);
        this.tone(80, 38, 0.32, 0.12, 'triangle');
        break;
      case 'crash':
        this.noise(1.1, 0.26, 'lowpass', 1800, 70);
        this.tone(120, 32, 0.9, 0.16, 'sawtooth');
        break;
      case 'jump':
        this.tone(70, 900, 0.85, 0.07, 'sawtooth');
        this.noise(0.9, 0.1, 'bandpass', 300, 3200);
        this.tone(880, 1760, 0.45, 0.035, 'sine', 0.55);
        break;
      case 'purchase': this.tone(600, 900, 0.09, 0.045, 'triangle'); this.tone(900, 1350, 0.12, 0.035, 'sine', 0.08); break;
      case 'sell': this.tone(700, 420, 0.14, 0.045, 'triangle'); break;
      case 'warn': this.tone(880, 880, 0.09, 0.055, 'square'); this.tone(660, 660, 0.09, 0.045, 'square', 0.13); break;
      case 'tow': [330, 392, 494, 660].forEach((f, i) => this.tone(f, f, 0.18, 0.045, 'sine', i * 0.12)); break;
      case 'thrustIgnite': this.noise(0.35, 0.07, 'lowpass', 180, 900); break;
      default: this.tone(600, 600, 0.05, 0.03, 'sine');
    }
  },
};
