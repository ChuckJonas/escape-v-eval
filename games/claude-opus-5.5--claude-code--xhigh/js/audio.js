/* Escape-V — synthesized sound (Web Audio, no files): engine rumble, RCS
 * hiss, UI beeps, impacts, a geiger counter for radiation, and a slow
 * generative ambient score whose key follows the star system. */
(function (EV) {
  'use strict';

  class Audio {
    constructor() {
      this.ctx = null;
      this.enabled = true;
      this.musicOn = true;
      this.started = false;
    }

    /** Must be called from a user gesture. */
    start() {
      if (this.started) { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.started = true;
      const ctx = this.ctx = new AC();
      this.master = ctx.createGain();
      this.master.gain.value = this.enabled ? 0.8 : 0;
      this.master.connect(ctx.destination);
      this.sfx = ctx.createGain(); this.sfx.gain.value = 0.9; this.sfx.connect(this.master);
      this.music = ctx.createGain(); this.music.gain.value = this.musicOn ? 0.32 : 0; this.music.connect(this.master);
      // noise buffer
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
      this.brown = buf;
      const wb = ctx.createBuffer(1, len, ctx.sampleRate);
      const wd = wb.getChannelData(0);
      for (let i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;
      this.white = wb;
      // engine
      const eng = ctx.createBufferSource(); eng.buffer = buf; eng.loop = true;
      this.engF = ctx.createBiquadFilter(); this.engF.type = 'lowpass'; this.engF.frequency.value = 200;
      this.engG = ctx.createGain(); this.engG.gain.value = 0;
      eng.connect(this.engF).connect(this.engG).connect(this.sfx);
      eng.start();
      const hum = ctx.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 46;
      const humF = ctx.createBiquadFilter(); humF.type = 'lowpass'; humF.frequency.value = 160;
      this.humG = ctx.createGain(); this.humG.gain.value = 0;
      hum.connect(humF).connect(this.humG).connect(this.sfx);
      hum.start();
      // rcs
      const rcs = ctx.createBufferSource(); rcs.buffer = wb; rcs.loop = true;
      const rf = ctx.createBiquadFilter(); rf.type = 'highpass'; rf.frequency.value = 2500;
      this.rcsG = ctx.createGain(); this.rcsG.gain.value = 0;
      rcs.connect(rf).connect(this.rcsG).connect(this.sfx);
      rcs.start();
      // music bus with a soft echo
      this.delay = ctx.createDelay(2); this.delay.delayTime.value = 0.9;
      const fb = ctx.createGain(); fb.gain.value = 0.38;
      const df = ctx.createBiquadFilter(); df.type = 'lowpass'; df.frequency.value = 1400;
      this.delay.connect(df).connect(fb).connect(this.delay);
      df.connect(this.music);
      this.musicIn = ctx.createGain(); this.musicIn.gain.value = 1;
      this.musicIn.connect(this.music);
      this.musicIn.connect(this.delay);
      this.nextChord = ctx.currentTime + 1;
      this.root = 110;
      this.mode = [0, 3, 7, 10, 14, 17];
      this.geigerT = 0;
    }

    setEnabled(on) { this.enabled = on; if (this.master) this.master.gain.setTargetAtTime(on ? 0.8 : 0, this.ctx.currentTime, 0.05); }
    setMusic(on) { this.musicOn = on; if (this.music) this.music.gain.setTargetAtTime(on ? 0.32 : 0, this.ctx.currentTime, 0.3); }

    setSystem(sys) {
      const type = sys.desc.type;
      const roots = { yellow: 110, red: 98, white: 123.5, blue: 130.8, binary: 103.8, pulsar: 92.5, blackhole: 82.4 };
      const modes = {
        yellow: [0, 4, 7, 11, 14, 19], red: [0, 3, 7, 10, 14, 15], white: [0, 5, 7, 12, 14, 19], blue: [0, 2, 7, 9, 14, 16],
        binary: [0, 4, 7, 9, 14, 16], pulsar: [0, 1, 7, 10, 13, 15], blackhole: [0, 3, 6, 10, 13, 18],
      };
      this.root = roots[type] || 110;
      this.mode = modes[type] || modes.yellow;
    }

    tone(freq, dur, opts) {
      if (!this.ctx || !this.enabled) return;
      opts = opts || {};
      const ctx = this.ctx;
      const t0 = ctx.currentTime + (opts.delay || 0);
      const o = ctx.createOscillator();
      o.type = opts.type || 'sine';
      o.frequency.setValueAtTime(freq, t0);
      if (opts.slide) o.frequency.exponentialRampToValueAtTime(opts.slide, t0 + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(opts.vol || 0.12, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(opts.bus || this.sfx);
      o.start(t0);
      o.stop(t0 + dur + 0.05);
    }

    noise(dur, opts) {
      if (!this.ctx || !this.enabled) return;
      opts = opts || {};
      const ctx = this.ctx;
      const t0 = ctx.currentTime;
      const s = ctx.createBufferSource(); s.buffer = opts.white ? this.white : this.brown;
      const f = ctx.createBiquadFilter(); f.type = opts.filter || 'lowpass';
      f.frequency.setValueAtTime(opts.f0 || 800, t0);
      if (opts.f1) f.frequency.exponentialRampToValueAtTime(opts.f1, t0 + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(opts.vol || 0.4, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      s.connect(f).connect(g).connect(this.sfx);
      s.start(t0, Math.random());
      s.stop(t0 + dur + 0.05);
    }

    beep(freq, dur, delay) { this.tone(freq, dur || 0.08, { type: 'triangle', vol: 0.08, delay }); }
    chime(big) {
      const r = 523.25;
      const notes = big ? [0, 4, 7, 12] : [0, 7];
      notes.forEach((n, i) => this.tone(r * Math.pow(2, n / 12), 0.5, { type: 'sine', vol: 0.1, delay: i * 0.09 }));
    }
    thud(k) { this.tone(70, 0.35, { vol: 0.25 * k, slide: 40 }); this.noise(0.2, { f0: 400, vol: 0.25 * k }); }
    crunch() { this.noise(0.35, { f0: 2400, f1: 300, vol: 0.45, white: true, filter: 'bandpass' }); }
    explode() { this.noise(2.2, { f0: 1800, f1: 60, vol: 0.9 }); this.tone(55, 1.4, { vol: 0.4, slide: 30 }); }
    warn() { this.tone(880, 0.12, { type: 'square', vol: 0.05 }); this.tone(660, 0.12, { type: 'square', vol: 0.05, delay: 0.14 }); }
    cruise() { this.tone(110, 3.5, { type: 'sawtooth', vol: 0.06, slide: 880 }); this.noise(3, { f0: 200, f1: 3000, vol: 0.2, white: true, filter: 'bandpass' }); }

    /** Per-frame: engine/RCS levels, warnings, radiation clicks, music. */
    update(ship, live, warp, A) {
      if (!this.ctx) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const p = live ? ship.power : 0;
      this.engF.frequency.setTargetAtTime(160 + 1100 * p, now, 0.05);
      this.engG.gain.setTargetAtTime(p * 0.55, now, 0.04);
      this.humG.gain.setTargetAtTime(p * 0.12, now, 0.05);
      const a = live ? Math.min(1, Math.abs(ship.alpha) / (ship.stats.rcsAccel || 1)) : 0;
      this.rcsG.gain.setTargetAtTime(a * 0.05, now, 0.03);
      // imminent impact warning
      if (live && A && A.impact && A.imminent) {
        if (!this.warnT || now - this.warnT > 0.6) { this.warnT = now; this.warn(); }
      }
      // radiation geiger clicks
      if (live && ship.rad > 0 && Math.random() < ship.rad * 0.02) this.noise(0.015, { f0: 3000, vol: 0.25, white: true, filter: 'highpass' });
      // ambient music: a soft chord every few seconds
      if (this.musicOn && now > this.nextChord) {
        const notes = this.mode.slice().sort(() => Math.random() - 0.5).slice(0, 3);
        const base = this.root * (Math.random() < 0.3 ? 0.5 : 1);
        notes.forEach((n, i) => {
          const f = base * Math.pow(2, n / 12);
          const t0 = now + i * 0.35;
          const o = ctx.createOscillator(); o.type = i === 0 ? 'triangle' : 'sine'; o.frequency.value = f;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0, t0);
          g.gain.linearRampToValueAtTime(0.05, t0 + 1.8);
          g.gain.linearRampToValueAtTime(0, t0 + 6.5);
          o.connect(g).connect(this.musicIn);
          o.start(t0); o.stop(t0 + 7);
        });
        this.nextChord = now + 5 + Math.random() * 5;
      }
    }
  }

  EV.Audio = Audio;
})(window.EV = window.EV || {});
