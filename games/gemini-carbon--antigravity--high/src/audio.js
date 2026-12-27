/**
 * Escape-V — Procedural WebAudio Synthesizer
 *
 * Synthesizes rocket thruster rumble, pneumatic RCS puffs, UI telemetry blips,
 * mission chimes, jump transit sweeps, and restrained proximity alerts with zero external files.
 * Cleanly muted/unmuted from the Esc pause menu.
 */

import { clamp } from './math.js';

export class AudioEngine {
  constructor(enabled = true) {
    this.enabled = enabled;
    this.ctx = null;
    this.masterGain = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.engineSubOsc = null;
    this.rcsGain = null;
    this.alertCooldown = 0;
    this._initialized = false;
  }

  unlock() {
    if (!this.enabled) return;
    if (!this._initialized) {
      this._initGraph();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setEnabled(on) {
    this.enabled = on;
    if (on) {
      this.unlock();
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(0.45, this.ctx.currentTime, 0.04);
      }
    } else if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.03);
    }
  }

  _initGraph() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.enabled ? 0.45 : 0;
      this.masterGain.connect(this.ctx.destination);

      // Shared 2-second looping noise buffer for rocket exhaust & RCS thrusters
      const rate = this.ctx.sampleRate;
      const len = rate * 2;
      const buf = this.ctx.createBuffer(1, len, rate);
      const ch = buf.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        // Warm pink/brown blend
        lastOut = (lastOut + 0.06 * white) / 1.06;
        ch[i] = clamp(lastOut * 3.2 + white * 0.18, -1, 1);
      }

      // 1. Main Engine Thruster Channel
      const engNoise = this.ctx.createBufferSource();
      engNoise.buffer = buf;
      engNoise.loop = true;

      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 180;
      this.engineFilter.Q.value = 1.2;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;

      this.engineSubOsc = this.ctx.createOscillator();
      this.engineSubOsc.type = 'sawtooth';
      this.engineSubOsc.frequency.value = 58;
      const subGain = this.ctx.createGain();
      subGain.gain.value = 0.22;

      engNoise.connect(this.engineFilter);
      this.engineSubOsc.connect(subGain);
      subGain.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);

      engNoise.start();
      this.engineSubOsc.start();

      // 2. Pneumatic RCS Thruster Hiss Channel
      const rcsNoise = this.ctx.createBufferSource();
      rcsNoise.buffer = buf;
      rcsNoise.loop = true;

      const rcsFilter = this.ctx.createBiquadFilter();
      rcsFilter.type = 'bandpass';
      rcsFilter.frequency.value = 2400;
      rcsFilter.Q.value = 0.9;

      this.rcsGain = this.ctx.createGain();
      this.rcsGain.gain.value = 0;

      rcsNoise.connect(rcsFilter);
      rcsFilter.connect(this.rcsGain);
      this.rcsGain.connect(this.masterGain);
      rcsNoise.start();

      this._initialized = true;
    } catch (_) {
      this._initialized = false;
    }
  }

  /**
   * Update continuous thruster & proximity audio levels each frame.
   */
  updateContinuous(game, paused, realDt) {
    if (!this._initialized || !this.ctx) return;
    const now = this.ctx.currentTime;

    if (!this.enabled || paused || game.ship.destroyed) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.03);
      this.rcsGain.gain.setTargetAtTime(0, now, 0.02);
      return;
    }

    const ship = game.ship;
    const throttle = ship.sputtering ? ship.throttle * 0.25 : ship.throttle;
    const isIon = game.stats.plumeStyle !== 'standard';

    this.engineGain.gain.setTargetAtTime(throttle * 0.55, now, 0.035);
    this.engineFilter.frequency.setTargetAtTime(
      (isIon ? 320 : 140) + throttle * (isIon ? 950 : 620),
      now,
      0.04
    );
    this.engineSubOsc.frequency.setTargetAtTime((isIon ? 92 : 54) + throttle * 38, now, 0.04);

    const rcsLevel = Math.abs(ship.rcsTorque);
    this.rcsGain.gain.setTargetAtTime(rcsLevel * 0.22, now, 0.02);

    // Subtle proximity warning beep ONLY when impact is imminent
    if (this.alertCooldown > 0) {
      this.alertCooldown -= realDt;
    } else if (game.lastTrajectory && game.lastTrajectory.impact && game.lastTrajectory.impact.imminent) {
      const tLeft = game.lastTrajectory.impact.timeLeft;
      this.playUiBlip(880, 0.06, 'sine', 0.14);
      this.alertCooldown = clamp(tLeft * 0.14, 0.32, 1.1);
    }
  }

  playUiBlip(freq = 560, duration = 0.055, type = 'sine', vol = 0.16) {
    if (!this.enabled) return;
    this.unlock();
    if (!this._initialized || !this.ctx) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  playChime(notes = [523.25, 659.25, 783.99]) {
    if (!this.enabled) return;
    this.unlock();
    if (!this._initialized || !this.ctx) return;

    notes.forEach((freq, i) => {
      const start = this.ctx.currentTime + i * 0.075;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.18, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  }

  playTouchdown(isRough = false) {
    this.playUiBlip(isRough ? 110 : 165, isRough ? 0.22 : 0.12, isRough ? 'sawtooth' : 'triangle', 0.26);
  }

  playExplosion() {
    this.playUiBlip(72, 0.55, 'sawtooth', 0.35);
  }

  playJumpSweep() {
    if (!this.enabled) return;
    this.unlock();
    if (!this._initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.45);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.52);
  }
}
