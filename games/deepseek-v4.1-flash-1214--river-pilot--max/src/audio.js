// Generative calm soundtrack + synthesised sound effects.
// Everything is created lazily after the first user gesture, and every call
// degrades silently when WebAudio is unavailable or muted.

const MUSIC_CHORDS = [
  [146.83, 220.0, 261.63, 329.63, 392.0], // Dm9-ish
  [116.54, 174.61, 233.08, 293.66, 349.23], // Bbmaj7
  [130.81, 196.0, 261.63, 329.63, 392.0], // C6/9
  [110.0, 164.81, 220.0, 261.63, 329.63], // Am7add4 / F-ish
];
const ARP_SCALE = [293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99];

export class Soundscape {
  constructor(settings) {
    this.enabled = settings.sound !== false;
    this.ctx = null;
    this.master = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.noiseBuf = null;
    this.scene = 'title';
    this.padNodes = [];
    this.chordIdx = 0;
    this.nextMusicT = 0;
    this.nextArpT = 0;
    this.engGain = null;
    this.engFilter = null;
    this.engOsc = null;
    this.engOsc2 = null;
    this.engLevel = 0;
    this.rcsCooldown = 0;
    this.alarmCooldown = 0;
    this.warpGain = null;
    this.warpLevel = 0;
    this._lastMusicMood = '';
  }

  /** Must be called from a user gesture (pointer/key/touch). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.85 : 0;
      this.master.connect(this.ctx.destination);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.55;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2400;
      this.musicGain.connect(lp);
      lp.connect(this.master);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.9;
      this.sfxGain.connect(this.master);

      // Subtle stereo-ish delay for the arpeggio.
      const delay = this.ctx.createDelay(1.0);
      delay.delayTime.value = 0.36;
      const fb = this.ctx.createGain();
      fb.gain.value = 0.32;
      const wet = this.ctx.createGain();
      wet.gain.value = 0.35;
      delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(this.musicGain);
      this.arpBus = this.ctx.createGain();
      this.arpBus.gain.value = 0.11;
      this.arpBus.connect(this.musicGain);
      this.arpBus.connect(delay);

      this.padBus = this.ctx.createGain();
      this.padBus.gain.value = 0.1;
      this.padBus.connect(this.musicGain);

      this.noiseBuf = this._makeNoise(1.2);
      this._buildEngine();
      this.nextMusicT = this.ctx.currentTime + 0.15;
      this.nextArpT = this.ctx.currentTime + 1.2;
      this._startChord(this.nextMusicT);
    } catch {
      this.ctx = null;
    }
  }

  _makeNoise(sec) {
    const len = Math.floor(this.ctx.sampleRate * sec);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? 0.85 : 0, this.ctx.currentTime, 0.05);
    }
  }

  setScene(scene) {
    this.scene = scene;
  }

  _buildEngine() {
    const c = this.ctx;
    this.engGain = c.createGain();
    this.engGain.gain.value = 0;
    this.engFilter = c.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 260;
    this.engFilter.Q.value = 0.8;
    this.engOsc = c.createOscillator();
    this.engOsc.type = 'sawtooth';
    this.engOsc.frequency.value = 46;
    this.engOsc2 = c.createOscillator();
    this.engOsc2.type = 'sine';
    this.engOsc2.frequency.value = 70;
    const g2 = c.createGain();
    g2.gain.value = 0.7;
    this.engOsc.connect(this.engFilter);
    this.engOsc2.connect(g2); g2.connect(this.engFilter);
    this.engFilter.connect(this.engGain);
    this.engGain.connect(this.sfxGain);
    this.engOsc.start();
    this.engOsc2.start();

    // Warp shimmer: a quiet high sine pair that fades in while W is held.
    this.warpGain = c.createGain();
    this.warpGain.gain.value = 0;
    const wf = c.createBiquadFilter();
    wf.type = 'bandpass';
    wf.frequency.value = 1100;
    wf.Q.value = 1.6;
    const wo = c.createOscillator();
    wo.type = 'triangle';
    wo.frequency.value = 660;
    wo.connect(wf); wf.connect(this.warpGain); this.warpGain.connect(this.sfxGain);
    wo.start();
    this.warpOsc = wo;
  }

  _startChord(when) {
    if (!this.ctx || !this.padBus) return;
    const c = this.ctx;
    const now = c.currentTime;
    // Fade the previous chord out.
    for (const n of this.padNodes) {
      try {
        n.gain.gain.cancelScheduledValues(now);
        n.gain.gain.setTargetAtTime(0, now, 1.4);
        n.osc.stop(now + 7.5);
      } catch { /* already stopped */ }
    }
    this.padNodes = [];
    const chord = MUSIC_CHORDS[this.chordIdx % MUSIC_CHORDS.length];
    this.chordIdx++;
    const hold = 9.0;
    chord.forEach((f, i) => {
      const osc = c.createOscillator();
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.value = f * (i === 0 ? 1 : 1);
      osc.detune.value = (i % 2 ? 1 : -1) * (4 + i);
      const g = c.createGain();
      g.gain.value = 0;
      g.gain.setTargetAtTime(i === 0 ? 0.2 : 0.085, when, 2.2);
      g.gain.setTargetAtTime(0, when + hold - 2.2, 2.2);
      osc.connect(g); g.connect(this.padBus);
      osc.start(when);
      osc.stop(when + hold + 1.5);
      this.padNodes.push({ osc, gain: g });
    });
    this.nextMusicT = when + hold - 0.4;
  }

  _pluck(when, freq, vol) {
    if (!this.ctx || !this.arpBus) return;
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'triangle';
    o.frequency.value = freq;
    const o2 = c.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = freq * 2.002;
    const g = c.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(vol, when + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, when + 1.5);
    const g2 = c.createGain();
    g2.gain.value = 0.22;
    o.connect(g); o2.connect(g2); g2.connect(g); g.connect(this.arpBus);
    o.start(when); o2.start(when);
    o.stop(when + 1.7); o2.stop(when + 1.7);
  }

  /** Called every frame: schedules music and drives continuous engine sound. */
  update(dt, state) {
    if (!this.ctx || !this.enabled) return;
    const c = this.ctx;
    if (c.state === 'suspended') return;
    const now = c.currentTime;

    // Scheduler: keep ~0.6 s of music queued.
    let guard = 0;
    while (this.nextMusicT < now + 0.5 && guard++ < 3) this._startChord(Math.max(this.nextMusicT, now + 0.05));

    const density = this.scene === 'title' ? 1.65 : this.scene === 'end' ? 2.6 : 1.35;
    guard = 0;
    while (this.nextArpT < now + 0.5 && guard++ < 6) {
      if (this.nextArpT < now - 0.2) this.nextArpT = now + 0.1;
      const mood = this.scene;
      // Sparse, calm: sometimes rest.
      const rest = Math.random() < (mood === 'end' ? 0.55 : 0.34);
      if (!rest) {
        const idx = Math.floor(Math.random() * ARP_SCALE.length);
        const f = ARP_SCALE[idx] * (Math.random() < 0.2 ? 0.5 : 1);
        this._pluck(this.nextArpT, f, 0.5 + Math.random() * 0.35);
      }
      this.nextArpT += density * (0.7 + Math.random() * 0.6);
    }

    // Engine drone follows power.
    const power = state && state.ship ? (state.ship.engineFiring ? state.ship.power : 0) : 0;
    const target = power * 0.26;
    this.engLevel += (target - this.engLevel) * Math.min(1, dt * 12);
    if (this.engGain) {
      this.engGain.gain.setTargetAtTime(this.engLevel, now, 0.04);
      const f = 42 + power * 46;
      this.engOsc.frequency.setTargetAtTime(f, now, 0.08);
      this.engOsc2.frequency.setTargetAtTime(f * 1.5, now, 0.08);
      this.engFilter.frequency.setTargetAtTime(170 + power * 520, now, 0.08);
    }
    // Warp shimmer.
    const warp = state && state.warping ? 0.035 : 0;
    this.warpLevel += (warp - this.warpLevel) * Math.min(1, dt * 5);
    if (this.warpGain) {
      this.warpGain.gain.setTargetAtTime(this.warpLevel, now, 0.08);
      if (this.warpOsc) this.warpOsc.frequency.setTargetAtTime(520 + this.warpLevel * 9000, now, 0.15);
    }
    if (this.rcsCooldown > 0) this.rcsCooldown -= dt;
    if (this.alarmCooldown > 0) this.alarmCooldown -= dt;
  }

  rcs(cmd) {
    if (!this.ctx || !this.enabled || this.rcsCooldown > 0) return;
    const a = Math.abs(cmd);
    if (a < 0.18) return;
    this.rcsCooldown = 0.085;
    try {
      const c = this.ctx;
      const now = c.currentTime;
      const src = c.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = cmd > 0 ? 2400 : 1900;
      bp.Q.value = 1.1;
      const g = c.createGain();
      const vol = 0.1 * a;
      g.gain.setValueAtTime(vol, now);
      g.gain.exponentialRampToValueAtTime(0.0005, now + 0.09);
      src.connect(bp); bp.connect(g); g.connect(this.sfxGain);
      src.start(now, Math.random() * 0.5, 0.11);
    } catch { /* ignore */ }
  }

  _tone(freq, dur, type, vol, slideTo, delay = 0) {
    if (!this.ctx || !this.enabled) return;
    try {
      const c = this.ctx;
      const now = c.currentTime + delay;
      const o = c.createOscillator();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, now);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0006, now + dur);
      o.connect(g); g.connect(this.sfxGain);
      o.start(now); o.stop(now + dur + 0.03);
    } catch { /* ignore */ }
  }

  _noiseBurst(dur, freq, vol, q = 0.8, type = 'lowpass') {
    if (!this.ctx || !this.enabled) return;
    try {
      const c = this.ctx;
      const now = c.currentTime;
      const src = c.createBufferSource();
      src.buffer = this.noiseBuf;
      const f = c.createBiquadFilter();
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = c.createGain();
      g.gain.setValueAtTime(vol, now);
      g.gain.exponentialRampToValueAtTime(0.0005, now + dur);
      src.connect(f); f.connect(g); g.connect(this.sfxGain);
      src.start(now, Math.random() * 0.6, dur + 0.05);
    } catch { /* ignore */ }
  }

  play(name) {
    if (!this.ctx || !this.enabled) return;
    switch (name) {
      case 'click': this._tone(660, 0.06, 'triangle', 0.07, 520); break;
      case 'buy': this._tone(523, 0.09, 'triangle', 0.12); this._tone(784, 0.16, 'triangle', 0.11, null, 0.07); break;
      case 'sell': this._tone(784, 0.09, 'triangle', 0.1); this._tone(523, 0.16, 'triangle', 0.1, null, 0.07); break;
      case 'deny': this._tone(180, 0.16, 'square', 0.05, 140); break;
      case 'chime':
        this._tone(659.25, 0.32, 'sine', 0.13);
        this._tone(987.77, 0.36, 'sine', 0.11, null, 0.11);
        this._tone(1318.5, 0.5, 'sine', 0.08, null, 0.22);
        break;
      case 'dock': this._noiseBurst(0.2, 500, 0.16); this._tone(392, 0.3, 'sine', 0.1, 523.25, 0.05); break;
      case 'rough': this._noiseBurst(0.32, 320, 0.4); this._tone(110, 0.28, 'sine', 0.2, 62); break;
      case 'liftoff': this._noiseBurst(0.45, 260, 0.2); this._tone(82, 0.5, 'sawtooth', 0.05, 140); break;
      case 'bad': this._noiseBurst(0.5, 200, 0.5); this._tone(70, 0.7, 'sine', 0.25, 38); break;
      case 'jump':
        this._tone(146.8, 1.1, 'sine', 0.16, 1174.7);
        this._tone(220, 1.0, 'triangle', 0.1, 880, 0.08);
        this._noiseBurst(1.0, 1200, 0.12, 0.7, 'bandpass');
        break;
      case 'tug': this._tone(220, 0.5, 'triangle', 0.1, 110); this._noiseBurst(0.6, 380, 0.12); break;
      case 'alarm':
        if (this.alarmCooldown > 0) break;
        this.alarmCooldown = 0.75;
        this._tone(880, 0.1, 'square', 0.045); this._tone(880, 0.1, 'square', 0.045, null, 0.16);
        break;
      case 'warp':
        this._tone(300, 0.35, 'sine', 0.06, 600); break;
      default: break;
    }
  }
}
