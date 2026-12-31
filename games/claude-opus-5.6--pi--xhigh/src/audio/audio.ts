import { Music } from './music.ts';

/** Every sound is made on the spot. The game ships no audio files. */
export class GameAudio {
  private context: AudioContext | null = null;
  private master!: GainNode;
  private engine!: { gain: GainNode; filter: BiquadFilterNode; rumble: GainNode };
  private jets!: GainNode;
  private air!: GainNode;
  private noise!: AudioBuffer;
  private music: Music | null = null;
  private soundOn = true;
  private musicOn = true;
  private geiger = 0;
  private lastWarning = 0;

  /** Browsers only allow sound after a key or a touch, and phones may interrupt it later. Safe to call often. */
  start(): void {
    if (this.context) {
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
      return;
    }
    const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Context) return;
    const ctx = new Context();
    this.context = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.soundOn ? 0.8 : 0;
    const limiter = ctx.createDynamicsCompressor();
    this.master.connect(limiter).connect(ctx.destination);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      brown = (brown + 0.04 * white) / 1.04;
      data[i] = brown * 5 + white * 0.12;
    }

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 200;
    this.loopNoise(0.8).connect(engineFilter).connect(engineGain).connect(this.master);
    const rumble = ctx.createGain();
    rumble.gain.value = 0;
    const hum = ctx.createOscillator();
    hum.type = 'triangle';
    hum.frequency.value = 46;
    hum.connect(rumble).connect(this.master);
    hum.start();
    this.engine = { gain: engineGain, filter: engineFilter, rumble };

    this.jets = this.hiss(3200, 0.7);
    this.air = this.hiss(700, 0.6);
    this.music = new Music(ctx, this.master);
    this.music.setOn(this.musicOn);
  }

  setSound(on: boolean): void {
    this.soundOn = on;
    if (this.context) this.master.gain.setTargetAtTime(on ? 0.8 : 0, this.context.currentTime, 0.05);
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    this.music?.setOn(on);
  }

  /** Follows the engine, the thrusters, and the surroundings. Called in every frame. */
  update(dt: number, state: { power: number; torque: number; airflow: number; radiation: number; silent: boolean }): void {
    const ctx = this.context;
    if (!ctx) return;
    const now = ctx.currentTime;
    const live = state.silent ? 0 : 1;
    const power = state.power * live;
    this.engine.gain.gain.setTargetAtTime(power > 0 ? 0.16 + power * 0.5 : 0, now, 0.05);
    this.engine.filter.frequency.setTargetAtTime(180 + power * 950, now, 0.08);
    this.engine.rumble.gain.setTargetAtTime(power * 0.16, now, 0.06);
    this.jets.gain.setTargetAtTime(Math.abs(state.torque) * 0.085 * live, now, 0.02);
    this.air.gain.setTargetAtTime(state.airflow * 0.3 * live, now, 0.12);
    // Radiation ticks like an old counter.
    this.geiger += dt * state.radiation * live * 9;
    while (this.geiger > 0) {
      this.geiger -= 0.3 + Math.random() * 1.4;
      this.tone(2400, 0.012, 0.09, 'square');
    }
    this.music?.update();
  }

  // One-shot sounds.

  click(): void {
    this.tone(660, 0.05, 0.06, 'sine');
  }

  select(): void {
    this.tone(520, 0.07, 0.07, 'triangle');
    this.tone(780, 0.09, 0.06, 'triangle', 0.05);
  }

  /** The secondary guidance changed its reference. */
  reference(): void {
    this.tone(392, 0.09, 0.045, 'sine');
    this.tone(587, 0.14, 0.045, 'sine', 0.08);
  }

  message(): void {
    this.tone(880, 0.05, 0.035, 'sine');
    this.tone(1175, 0.07, 0.03, 'sine', 0.06);
  }

  warning(): void {
    if (!this.context || this.context.currentTime - this.lastWarning < 0.7) return;
    this.lastWarning = this.context.currentTime;
    this.tone(440, 0.12, 0.09, 'triangle');
    this.tone(370, 0.16, 0.09, 'triangle', 0.14);
  }

  touchdown(speed: number): void {
    const force = Math.min(1, 0.25 + speed / 30);
    this.thud(70, 0.3, 0.5 * force);
    this.burst(500, 0.3, 0.22 * force);
  }

  hit(): void {
    this.thud(95, 0.35, 0.6);
    this.burst(1400, 0.35, 0.4);
  }

  explosion(): void {
    this.thud(48, 1.4, 0.9);
    this.burst(900, 1.8, 0.8);
    this.burst(260, 2.6, 0.8);
  }

  reward(): void {
    [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.28, 0.075, 'triangle', i * 0.09));
  }

  /** A letter found, or a new star reached. */
  fanfare(): void {
    [392, 523, 659, 784, 988].forEach((f, i) => this.tone(f, 0.7, 0.06, 'triangle', i * 0.13));
  }

  whoosh(): void {
    this.burst(1800, 1.2, 0.35);
    this.tone(180, 0.9, 0.12, 'sawtooth', 0, 720);
  }

  private tone(
    frequency: number, seconds: number, volume: number, type: OscillatorType, delay = 0, slideTo = frequency,
  ): void {
    const ctx = this.context;
    if (!ctx || !this.soundOn) return;
    const at = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, at);
    if (slideTo !== frequency) osc.frequency.exponentialRampToValueAtTime(slideTo, at + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + Math.min(0.02, seconds * 0.3));
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    osc.connect(gain).connect(this.master);
    osc.start(at);
    osc.stop(at + seconds + 0.02);
  }

  private thud(frequency: number, seconds: number, volume: number): void {
    this.tone(frequency, seconds, volume, 'sine', 0, frequency * 0.45);
  }

  private burst(cutoff: number, seconds: number, volume: number): void {
    const ctx = this.context;
    if (!ctx || !this.soundOn) return;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(80, ctx.currentTime + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + seconds);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(0, Math.random());
    source.stop(ctx.currentTime + seconds);
  }

  private loopNoise(rate: number): AudioBufferSourceNode {
    const source = this.context!.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    source.playbackRate.value = rate;
    source.start();
    return source;
  }

  private hiss(frequency: number, q: number): GainNode {
    const ctx = this.context!;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const boost = ctx.createGain();
    boost.gain.value = 5;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    this.loopNoise(1).connect(filter).connect(boost).connect(gain).connect(this.master);
    return gain;
  }
}
