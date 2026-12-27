// Procedural Web Audio soundscape & SFX synthesizer.
// Zero external files required. Unlocks cleanly on first user gesture and
// respects the Pause menu mute toggle (persisted in localStorage).

const MUTE_KEY = 'escape_v_muted';

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.rcsGain = null;
    this.rcsFilter = null;
    this.droneGain = null;
    this.droneOscA = null;
    this.droneOscB = null;
    this.muted = false;
    this.ready = false;
    this.lastWarnTime = 0;

    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  isMuted() {
    return this.muted;
  }

  setMuted(m) {
    this.muted = Boolean(m);
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      // ignore storage errors
    }
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  unlock() {
    if (this.ready) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;

    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.42;
      this.master.connect(this.ctx.destination);

      // Shared white-noise buffer for engine rumble and RCS gas puffs
      const len = this.ctx.sampleRate * 2;
      const noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        data[i] = (b0 + b1 + b2 + w * 0.18) * 1.4;
      }

      // Main engine loop
      const engSrc = this.ctx.createBufferSource();
      engSrc.buffer = noiseBuf;
      engSrc.loop = true;
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 260;
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;
      engSrc.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.master);
      engSrc.start();

      // RCS hiss loop
      const rcsSrc = this.ctx.createBufferSource();
      rcsSrc.buffer = noiseBuf;
      rcsSrc.loop = true;
      this.rcsFilter = this.ctx.createBiquadFilter();
      this.rcsFilter.type = 'bandpass';
      this.rcsFilter.frequency.value = 2200;
      this.rcsFilter.Q.value = 1.6;
      this.rcsGain = this.ctx.createGain();
      this.rcsGain.gain.value = 0;
      rcsSrc.connect(this.rcsFilter);
      this.rcsFilter.connect(this.rcsGain);
      this.rcsGain.connect(this.master);
      rcsSrc.start();

      // Subtle retro-analog ambient space pad
      this.droneOscA = this.ctx.createOscillator();
      this.droneOscB = this.ctx.createOscillator();
      this.droneOscA.type = 'sine';
      this.droneOscB.type = 'triangle';
      this.droneOscA.frequency.value = 55;
      this.droneOscB.frequency.value = 82.4;
      const droneFilter = this.ctx.createBiquadFilter();
      droneFilter.type = 'lowpass';
      droneFilter.frequency.value = 190;
      this.droneGain = this.ctx.createGain();
      this.droneGain.gain.value = 0.06;
      this.droneOscA.connect(droneFilter);
      this.droneOscB.connect(droneFilter);
      droneFilter.connect(this.droneGain);
      this.droneGain.connect(this.master);
      this.droneOscA.start();
      this.droneOscB.start();

      this.ready = true;
    } catch {
      this.ready = false;
    }
  }

  setArchetypeMood(archetypeId) {
    if (!this.ready || !this.droneOscA) return;
    const now = this.ctx.currentTime;
    const freqs = {
      amber: [55, 82.4],
      binary: [61.7, 92.5],
      blue: [65.4, 98.0],
      pulsar: [58.3, 87.3],
      blackhole: [41.2, 61.7],
      shattered: [49.0, 73.4],
    }[archetypeId] || [55, 82.4];
    this.droneOscA.frequency.setTargetAtTime(freqs[0], now, 1.0);
    this.droneOscB.frequency.setTargetAtTime(freqs[1], now, 1.0);
  }

  updateContinuous(throttle, rcsAbs, thrusterTier = 0, paused = false) {
    if (!this.ready || !this.ctx) return;
    const now = this.ctx.currentTime;
    const engLevel = paused ? 0 : throttle * (0.28 + thrusterTier * 0.04);
    this.engineGain.gain.setTargetAtTime(engLevel, now, 0.035);
    this.engineFilter.frequency.setTargetAtTime(160 + throttle * (520 + thrusterTier * 140), now, 0.05);
    const rcsLevel = paused ? 0 : rcsAbs * 0.11;
    this.rcsGain.gain.setTargetAtTime(rcsLevel, now, 0.02);
    this.droneGain.gain.setTargetAtTime(paused ? 0.025 : 0.055, now, 0.25);
  }

  tone(freq, dur, vol = 0.12, type = 'sine', slideTo = null) {
    if (!this.ready || this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + dur);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playClick() {
    this.tone(720, 0.05, 0.06, 'triangle', 460);
  }

  playToggle(on) {
    this.tone(on ? 520 : 340, 0.09, 0.08, 'triangle', on ? 760 : 250);
  }

  playRefChange() {
    this.tone(420, 0.12, 0.055, 'sine', 600);
  }

  playLiftoff() {
    this.tone(110, 0.28, 0.14, 'sawtooth', 52);
    this.tone(240, 0.18, 0.07, 'triangle', 380);
  }

  playLand(level) {
    if (level === 'safe') {
      this.tone(140, 0.16, 0.13, 'triangle', 70);
      setTimeout(() => this.tone(440, 0.16, 0.07, 'sine', 660), 65);
    } else if (level === 'risky') {
      this.tone(110, 0.25, 0.20, 'sawtooth', 42);
      this.tone(220, 0.14, 0.10, 'square', 110);
    } else {
      this.tone(95, 0.65, 0.28, 'sawtooth', 24);
      this.tone(180, 0.48, 0.20, 'square', 32);
    }
  }

  playMissionComplete() {
    const notes = [392, 493.88, 587.33, 783.99];
    notes.forEach((f, idx) => {
      setTimeout(() => this.tone(f, 0.26, 0.10, 'triangle'), idx * 80);
    });
  }

  playSlingshot() {
    this.tone(280, 0.35, 0.11, 'sine', 760);
    setTimeout(() => this.tone(560, 0.28, 0.09, 'triangle', 880), 90);
  }

  playBoostRing() {
    this.tone(210, 0.34, 0.14, 'sawtooth', 920);
  }

  playJumpWarp() {
    this.tone(120, 0.9, 0.16, 'triangle', 680);
    setTimeout(() => this.tone(240, 0.85, 0.12, 'sine', 1240), 120);
  }

  playPurchase() {
    this.tone(523, 0.1, 0.09, 'triangle');
    setTimeout(() => this.tone(659, 0.15, 0.09, 'triangle'), 75);
  }

  playWarningPing(fatal = false) {
    if (!this.ready || this.muted || !this.ctx) return;
    const now = performance.now();
    const minGap = fatal ? 460 : 880;
    if (now - this.lastWarnTime < minGap) return;
    this.lastWarnTime = now;
    this.tone(fatal ? 880 : 620, 0.12, fatal ? 0.09 : 0.06, 'sine', fatal ? 680 : 540);
  }

  playHit() {
    this.tone(130, 0.18, 0.18, 'sawtooth', 48);
  }
}
