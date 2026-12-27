/**
 * Escape-V — Procedural Web Audio Synthesizer.
 *
 * Zero external audio files. Calm, retro-technical soundscape:
 *  - Dynamic main engine roar tracking throttle smoothly
 *  - Crisp nitrogen cold-gas RCS puffs tracking |rcsCmd|
 *  - Soft space harmonic drone shifting subtly per system archetype
 *  - Clean telemetry chimes, touchdown locks, impact crunches, warning pulses, and jump sweeps
 */

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.initialized = false;
    this.masterGain = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.engineSubGain = null;
    this.rcsGain = null;
    this.ambientGain = null;
    this.ambientOsc1 = null;
    this.ambientOsc2 = null;
    this.lastWarnBeep = 0;
  }

  unlock() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended' && this.enabled) {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.enabled ? 0.55 : 0;
      this.masterGain.connect(this.ctx.destination);

      // Shared white/pink noise buffer (2 seconds looping)
      const bufSize = this.ctx.sampleRate * 2;
      const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < bufSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.12) * 0.7;
      }

      // Main Engine continuous filtered rumble
      const engNoise = this.ctx.createBufferSource();
      engNoise.buffer = noiseBuf;
      engNoise.loop = true;

      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 180;
      this.engineFilter.Q.value = 1.4;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;

      engNoise.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);
      engNoise.start();

      // Warm sub-bass thruster harmonic
      const subOsc = this.ctx.createOscillator();
      subOsc.type = 'triangle';
      subOsc.frequency.value = 62;
      this.engineSubGain = this.ctx.createGain();
      this.engineSubGain.gain.value = 0;
      subOsc.connect(this.engineSubGain);
      this.engineSubGain.connect(this.masterGain);
      subOsc.start();

      // RCS crisp cold-gas hiss
      const rcsNoise = this.ctx.createBufferSource();
      rcsNoise.buffer = noiseBuf;
      rcsNoise.loop = true;

      const rcsFilter = this.ctx.createBiquadFilter();
      rcsFilter.type = 'bandpass';
      rcsFilter.frequency.value = 2600;
      rcsFilter.Q.value = 1.8;

      this.rcsGain = this.ctx.createGain();
      this.rcsGain.gain.value = 0;

      rcsNoise.connect(rcsFilter);
      rcsFilter.connect(this.rcsGain);
      this.rcsGain.connect(this.masterGain);
      rcsNoise.start();

      // Calm space harmonic pad (very quiet, relaxing)
      const ambFilter = this.ctx.createBiquadFilter();
      ambFilter.type = 'lowpass';
      ambFilter.frequency.value = 320;

      this.ambientGain = this.ctx.createGain();
      this.ambientGain.gain.value = 0.032;

      this.ambientOsc1 = this.ctx.createOscillator();
      this.ambientOsc1.type = 'sine';
      this.ambientOsc1.frequency.value = 73.42; // D2

      this.ambientOsc2 = this.ctx.createOscillator();
      this.ambientOsc2.type = 'triangle';
      this.ambientOsc2.frequency.value = 110.0; // A2

      this.ambientOsc1.connect(ambFilter);
      this.ambientOsc2.connect(ambFilter);
      ambFilter.connect(this.ambientGain);
      this.ambientGain.connect(this.masterGain);
      this.ambientOsc1.start();
      this.ambientOsc2.start();

      this.initialized = true;
    } catch {
      this.initialized = false;
    }
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.enabled ? 0.55 : 0, now, 0.04);
    if (this.enabled && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setSystemMood(archetype) {
    if (!this.initialized || !this.ambientOsc1) return;
    const now = this.ctx.currentTime;
    const roots = {
      cradle: [73.42, 110.0],
      yellow_dwarf: [82.41, 123.47],
      red_dwarf: [65.41, 98.0],
      blue_giant: [92.5, 138.59],
      binary: [77.78, 116.54],
      pulsar: [87.31, 123.47],
      black_hole: [55.0, 82.41],
    };
    const [f1, f2] = roots[archetype] || roots.cradle;
    this.ambientOsc1.frequency.setTargetAtTime(f1, now, 0.8);
    this.ambientOsc2.frequency.setTargetAtTime(f2, now, 0.8);
  }

  updateContinuous(throttle, rcsAbs, paused) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    const effThrottle = paused || !this.enabled ? 0 : throttle;
    const effRcs = paused || !this.enabled ? 0 : Math.min(1, rcsAbs);

    this.engineGain.gain.setTargetAtTime(effThrottle * 0.42, now, 0.03);
    this.engineFilter.frequency.setTargetAtTime(160 + effThrottle * 740, now, 0.04);
    this.engineSubGain.gain.setTargetAtTime(effThrottle * 0.14, now, 0.03);
    this.rcsGain.gain.setTargetAtTime(effRcs * 0.11, now, 0.015);
  }

  _tone(freq, dur, type = 'sine', vol = 0.12, slideTo = null, delay = 0) {
    if (!this.initialized || !this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playTargetSwitch() {
    this._tone(660, 0.06, 'triangle', 0.07, 820);
  }

  playStabilizerToggle(isOn) {
    this._tone(isOn ? 520 : 390, 0.07, 'sine', 0.08, isOn ? 680 : 310);
  }

  playSafeLanding() {
    this._tone(160, 0.12, 'triangle', 0.18, 85);
    this._tone(523.25, 0.16, 'sine', 0.09, null, 0.06);
    this._tone(659.25, 0.22, 'sine', 0.09, null, 0.15);
  }

  playRoughLanding() {
    this._tone(125, 0.24, 'sawtooth', 0.22, 48);
    this._tone(230, 0.14, 'square', 0.09, 95, 0.02);
  }

  playMissionComplete() {
    this._tone(440, 0.14, 'triangle', 0.11, null, 0);
    this._tone(554.37, 0.15, 'triangle', 0.11, null, 0.09);
    this._tone(659.25, 0.26, 'triangle', 0.13, null, 0.18);
  }

  playShopPurchase() {
    this._tone(587.33, 0.11, 'sine', 0.1, 880);
  }

  playBooster() {
    this._tone(240, 0.35, 'sine', 0.14, 920);
    this._tone(480, 0.28, 'triangle', 0.09, 1280, 0.04);
  }

  playJump() {
    this._tone(140, 0.65, 'sawtooth', 0.12, 680);
    this._tone(280, 0.7, 'sine', 0.14, 1120, 0.08);
  }

  playExplosion() {
    this._tone(110, 0.55, 'sawtooth', 0.28, 28);
    this._tone(74, 0.72, 'square', 0.18, 22, 0.04);
  }

  playImminentWarning(realTimeSec) {
    if (realTimeSec - this.lastWarnBeep < 0.65) return;
    this.lastWarnBeep = realTimeSec;
    this._tone(880, 0.09, 'square', 0.055, 740);
  }
}
