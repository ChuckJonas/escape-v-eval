/**
 * Procedural Web Audio synthesizer for Escape-V.
 * Zero external audio assets required; cleanly toggleable and unlocked on user input.
 */

export class SoundEngine {
  constructor(initialEnabled = true) {
    this.enabled = initialEnabled;
    this.ctx = null;
    this.masterGain = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.rcsGain = null;
    this.lastBeepTime = 0;
    this.initialized = false;
  }

  unlock() {
    if (!this.enabled) return;
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.28;
      this.masterGain.connect(this.ctx.destination);

      // Build looped noise buffer for main engine & RCS thrusters
      const bufSize = this.ctx.sampleRate * 2;
      const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      let b0 = 0;
      for (let i = 0; i < bufSize; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.94 * b0 + white * 0.06;
        data[i] = b0 * 2.2;
      }

      const engineSrc = this.ctx.createBufferSource();
      engineSrc.buffer = noiseBuf;
      engineSrc.loop = true;

      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 180;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;

      engineSrc.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);
      engineSrc.start();

      // Crisp high-pass hiss for RCS
      const rcsBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const rcsData = rcsBuf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        rcsData[i] = (Math.random() * 2 - 1) * 0.45;
      }
      const rcsSrc = this.ctx.createBufferSource();
      rcsSrc.buffer = rcsBuf;
      rcsSrc.loop = true;

      const rcsFilter = this.ctx.createBiquadFilter();
      rcsFilter.type = 'bandpass';
      rcsFilter.frequency.value = 2400;
      rcsFilter.Q.value = 1.4;

      this.rcsGain = this.ctx.createGain();
      this.rcsGain.gain.value = 0;

      rcsSrc.connect(rcsFilter);
      rcsFilter.connect(this.rcsGain);
      this.rcsGain.connect(this.masterGain);
      rcsSrc.start();

      this.initialized = true;
    } catch {
      this.ctx = null;
    }
  }

  setEnabled(val) {
    this.enabled = Boolean(val);
    if (!this.enabled && this.ctx) {
      const now = this.ctx.currentTime;
      if (this.engineGain) this.engineGain.gain.setTargetAtTime(0, now, 0.03);
      if (this.rcsGain) this.rcsGain.gain.setTargetAtTime(0, now, 0.02);
      if (this.masterGain) this.masterGain.gain.setTargetAtTime(0, now, 0.03);
    } else if (this.enabled) {
      this.unlock();
      if (this.ctx && this.masterGain) {
        this.masterGain.gain.setTargetAtTime(0.28, this.ctx.currentTime, 0.04);
      }
    }
  }

  updateContinuous(enginePower, rcsActivity, paused) {
    if (!this.initialized || !this.ctx || !this.enabled || paused) {
      if (this.engineGain && this.ctx) {
        this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
        this.rcsGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
      }
      return;
    }

    const now = this.ctx.currentTime;
    const eGain = enginePower > 0.01 ? 0.06 + enginePower * 0.48 : 0;
    const eFreq = 140 + enginePower * 520;
    this.engineGain.gain.setTargetAtTime(eGain, now, 0.04);
    this.engineFilter.frequency.setTargetAtTime(eFreq, now, 0.05);

    const rGain = rcsActivity > 0.05 ? Math.min(0.16, rcsActivity * 0.14) : 0;
    this.rcsGain.gain.setTargetAtTime(rGain, now, 0.02);
  }

  playTone(freq, duration = 0.09, type = 'sine', volume = 0.18, slideTo = null) {
    if (!this.enabled || !this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), now + duration);
    }
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playClick() {
    this.playTone(620, 0.045, 'triangle', 0.12, 480);
  }

  playLand(severity) {
    if (severity === 'safe') {
      this.playTone(220, 0.12, 'triangle', 0.22, 165);
      setTimeout(() => this.playTone(440, 0.14, 'sine', 0.15, 554), 60);
    } else if (severity === 'risky') {
      this.playTone(135, 0.24, 'sawtooth', 0.26, 72);
    }
  }

  playExplosion() {
    if (!this.enabled || !this.initialized || !this.ctx) return;
    this.playTone(110, 0.55, 'sawtooth', 0.36, 36);
    this.playTone(75, 0.7, 'triangle', 0.34, 28);
  }

  playMissionComplete() {
    this.playTone(523.25, 0.12, 'sine', 0.18);
    setTimeout(() => this.playTone(659.25, 0.12, 'sine', 0.18), 85);
    setTimeout(() => this.playTone(783.99, 0.22, 'sine', 0.2), 170);
  }

  playUpgrade() {
    this.playTone(360, 0.08, 'triangle', 0.16, 720);
    setTimeout(() => this.playTone(720, 0.14, 'sine', 0.18, 960), 75);
  }

  playWarningPulse() {
    if (!this.enabled || !this.initialized || !this.ctx) return;
    const t = performance.now();
    if (t - this.lastBeepTime < 650) return;
    this.lastBeepTime = t;
    this.playTone(880, 0.08, 'square', 0.08, 660);
  }
}
