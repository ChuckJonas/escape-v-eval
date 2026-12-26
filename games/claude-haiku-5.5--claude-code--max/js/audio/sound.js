/**
 * Sound: a small synthesiser on the Web Audio API. The engine hum follows the main engine's
 * power. Short cues mark messages, warnings, landings and crashes. Nothing plays until the
 * player has pressed a key or touched the screen (browsers require that), and the mute setting
 * is remembered between visits.
 */

const STORAGE_KEY = 'escape-v.sound';
const MASTER_LEVEL = 0.5;

export class Sound {
  constructor() {
    this.enabled = readEnabled();
    this.ctx = null;
    this.master = null;
    this.engineGain = null;
    this.engineOsc = null;
    this.noise = null;
    this.lastSfx = 0;
  }

  /** Create the audio graph on the first user gesture. Safe to call often. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? MASTER_LEVEL : 0;
    this.master.connect(ctx.destination);

    // Engine: a low saw through a low-pass filter. Its gain follows the power.
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 55;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 400;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    osc.connect(filter);
    filter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    osc.start();
    this.engineOsc = osc;

    // A short burst of noise for impacts.
    const len = Math.floor(ctx.sampleRate * 1.5);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;
  }

  /** Mute or unmute. Returns the new state (true = sound on). */
  toggle() {
    this.enabled = !this.enabled;
    writeEnabled(this.enabled);
    if (this.master) this.master.gain.value = this.enabled ? MASTER_LEVEL : 0;
    return this.enabled;
  }

  /** Engine hum: follows the power applied this frame. */
  update(game) {
    if (!this.ctx || !this.engineGain) return;
    const ship = game.ship;
    const power = ship && !ship.dead ? ship.thrustNow || 0 : 0;
    const now = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(power * 0.09, now, 0.05);
    this.engineOsc.frequency.setTargetAtTime(48 + power * 46, now, 0.08);
  }

  /** Play a named cue: 'message', 'warn', 'land', 'rough', 'crash', 'gate', 'mission', 'click'. */
  play(name) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    if (now - this.lastSfx < 0.03) return; // avoid clicks when many cues land in one frame
    this.lastSfx = now;
    switch (name) {
      case 'message':
        this.tone(660, 0.07, 'triangle', 0.12, now);
        break;
      case 'click':
        this.tone(1200, 0.02, 'square', 0.05, now);
        break;
      case 'warn':
        this.tone(880, 0.09, 'square', 0.1, now);
        this.tone(880, 0.09, 'square', 0.1, now + 0.16);
        break;
      case 'gate':
        this.sweep(300, 900, 0.5, now);
        break;
      case 'mission':
        [523, 659, 784].forEach((f, i) => this.tone(f, 0.12, 'triangle', 0.12, now + i * 0.09));
        break;
      case 'land':
        this.thud(0.5, now);
        break;
      case 'rough':
        this.thud(1.0, now);
        this.noiseBurst(0.35, 0.25, now);
        break;
      case 'crash':
        this.noiseBurst(1.4, 0.5, now);
        this.thud(1.4, now);
        break;
      default:
        break;
    }
  }

  /** One enveloped tone. */
  tone(freq, dur, type, vol, at) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(vol, at + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, at + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(at);
    osc.stop(at + dur + 0.02);
  }

  sweep(from, to, dur, at) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + dur);
    gain.gain.setValueAtTime(0.1, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(at);
    osc.stop(at + dur + 0.02);
  }

  /** A falling low tone for landings and impacts. */
  thud(strength, at) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.setValueAtTime(110, at);
    osc.frequency.exponentialRampToValueAtTime(38, at + 0.35);
    gain.gain.setValueAtTime(0.35 * strength, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.4);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(at);
    osc.stop(at + 0.45);
  }

  noiseBurst(strength, dur, at) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 800;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.4 * strength, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(at, Math.random() * 0.5, dur + 0.05);
  }
}

function readEnabled() {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function writeEnabled(on) {
  try {
    localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // Storage unavailable: the setting lasts for this visit only.
  }
}
