/** Every sound of the game. All of it is synthesized, so there is nothing to load. */
import { clamp } from '../core/math.ts';
import type { Game, GameSignal } from '../game/game.ts';
import type { Settings } from '../game/run.ts';
import { airDensity } from '../sim/flow.ts';
import { Music } from './music.ts';

interface Loop {
  gain: GainNode;
  filter: BiquadFilterNode;
}

const VOICE_PITCH = { odile: 310, vee: 520, letter: 240, station: 280, office: 200 } as const;

export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private effects!: GainNode;
  private music!: Music;
  private noise!: AudioBuffer;
  private engine!: Loop;
  private jets!: Loop;
  private air!: Loop;
  private river!: Loop;
  private hum!: { osc: OscillatorNode; gain: GainNode };
  private settings: Settings;
  private place = '';
  private nextBeep = 0;
  private cautions = '';
  private typed = 0;
  private wasRunning = true;

  constructor(settings: Settings) {
    this.settings = settings;
  }

  /** Browsers allow sound only after the player has done something. */
  wake(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !document.hidden) void this.ctx.resume();
      return;
    }
    const Context = globalThis.AudioContext;
    if (!Context) return;
    const ctx = new Context();
    this.ctx = ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.ratio.value = 6;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(limiter);
    this.effects = ctx.createGain();
    this.effects.connect(this.master);
    this.music = new Music(ctx, this.master);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let k = 0; k < data.length; k++) data[k] = Math.random() * 2 - 1;
    this.engine = this.loop('lowpass', 160, 0.8);
    this.jets = this.loop('bandpass', 2600, 0.9);
    this.air = this.loop('bandpass', 700, 0.6);
    this.river = this.loop('bandpass', 260, 3);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.effects);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 48;
    osc.connect(gain);
    osc.start();
    this.hum = { osc, gain };
    this.applySettings();
  }

  applySettings(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.effects.gain.setTargetAtTime(this.settings.sound ? 1 : 0, now, 0.05);
    this.music.setLevel(this.settings.music && this.settings.sound ? 1 : 0);
  }

  /** The page is in the background. */
  suspend(): void {
    void this.ctx?.suspend();
  }

  private loop(type: BiquadFilterType, frequency: number, q: number): Loop {
    const ctx = this.ctx!;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(this.effects);
    source.start(0, Math.random() * 2);
    return { gain, filter };
  }

  // --- Continuous sounds -------------------------------------------------------------------

  update(game: Game, running: boolean): void {
    const { ctx } = this;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const { ship, flight, nav } = game;
    const alive = running && !flight.destroyed;
    const to = (gain: GainNode, level: number, time = 0.05): void => {
      gain.gain.setTargetAtTime(alive ? level : 0, now, time);
    };
    const power = ship.power;
    to(this.engine.gain, power * 0.42);
    this.engine.filter.frequency.setTargetAtTime(110 + power * (260 + flight.stats.thrust * 5), now, 0.06);
    to(this.hum.gain, power * 0.09);
    this.hum.osc.frequency.setTargetAtTime(40 + power * 16, now, 0.1);
    to(this.jets.gain, Math.abs(ship.rcs) * 0.075, 0.015);

    const { body, altitude } = flight.contact;
    const rho = body?.air ? airDensity(body, altitude) : 0;
    const rush = clamp((rho * Math.hypot(nav.travel.vx, nav.travel.vy)) / 90, 0, 1);
    to(this.air.gain, rush * 0.22, 0.12);
    this.air.filter.frequency.setTargetAtTime(400 + rush * 1400, now, 0.1);
    to(this.river.gain, flight.lane ? 0.32 : 0, 0.6);

    this.music.update();
    if (this.place !== game.system.id) {
      this.place = game.system.id;
      this.music.setPlace(game.system.seed);
    }
    if (running !== this.wasRunning) {
      this.wasRunning = running;
      this.click();
    }
    if (!alive) return;
    // Geiger counter.
    if (flight.exposure.radiation > 0 && Math.random() < clamp(flight.exposure.radiation * 0.14, 0.04, 0.7)) this.tone('square', 1900, 1900, 0.02, 0.006);
    this.warn(game, now);
    this.speak(game);
  }

  private warn(game: Game, now: number): void {
    const warning = game.alerts.some((a) => a.level === 'warning' && a.id !== 'fuel');
    if (warning && now > this.nextBeep) {
      this.nextBeep = now + 0.9;
      this.tone('square', 620, 620, 0.045, 0.11);
      this.tone('square', 466, 466, 0.045, 0.13, 0.15);
    }
    const cautions = game.alerts.filter((a) => a.level === 'caution' || a.id === 'fuel').map((a) => a.id).join();
    if (cautions !== this.cautions) {
      if (cautions.length > this.cautions.length) this.tone('triangle', 520, 520, 0.09, 0.25);
      this.cautions = cautions;
    }
  }

  /** A soft tick for every few letters on the radio, in the pitch of the speaker. */
  private speak(game: Game): void {
    const { current, visible } = game.messages;
    const count = current ? Math.floor(visible.length / 4) : 0;
    if (current && count > this.typed && visible.length < current.text.length) {
      const base = VOICE_PITCH[current.voice];
      this.tone('sine', base * (0.92 + Math.random() * 0.2), base, 0.022, 0.045);
    }
    this.typed = count;
  }

  // --- Single sounds ---------------------------------------------------------------------------

  private tone(type: OscillatorType, from: number, to: number, level: number, length: number, delay = 0): void {
    const { ctx } = this;
    if (!ctx) return;
    const at = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0002, at + length);
    osc.connect(gain).connect(this.effects);
    osc.start(at);
    osc.stop(at + length + 0.02);
  }

  private burst(frequency: number, level: number, length: number, type: BiquadFilterType = 'lowpass'): void {
    const { ctx } = this;
    if (!ctx) return;
    const at = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, frequency * 0.25), at + length);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(0.0003, at + length);
    source.connect(filter).connect(gain).connect(this.effects);
    source.start(at, Math.random());
    source.stop(at + length);
  }

  private chime(notes: readonly number[], step: number, level = 0.07): void {
    notes.forEach((n, k) => this.tone('triangle', n, n, level, 0.7, k * step));
  }

  click(): void {
    this.tone('sine', 900, 700, 0.04, 0.04);
  }

  signal(signal: GameSignal): void {
    switch (signal.type) {
      case 'touchdown':
        this.burst(260, clamp(0.12 + signal.speed * 0.02, 0, 0.7), 0.35);
        this.tone('sine', 95, 45, clamp(0.12 + signal.speed * 0.02, 0, 0.5), 0.28);
        if (signal.damage > 0) this.tone('sawtooth', 170, 60, 0.09, 0.3);
        break;
      case 'bounce': case 'rock':
        this.burst(900, 0.4, 0.3);
        this.tone('square', 210, 70, 0.1, 0.35);
        this.tone('triangle', 740, 610, 0.08, 0.5);
        break;
      case 'flare': this.burst(1800, 0.35, 1.4, 'bandpass'); break;
      case 'destroyed':
        this.burst(700, 0.9, 2.6);
        this.tone('sine', 110, 28, 0.5, 1.8);
        break;
      case 'liftoff': this.burst(320, 0.2, 0.5); break;
      case 'paid':
        this.burst(500, 0.25, 0.09);
        this.chime([523, 659, 784, 1047], 0.08);
        break;
      case 'step': this.chime([523, 784], 0.1); break;
      case 'assist': this.chime([392, 523, 659, 880, 1175], 0.06); break;
      case 'arrive': this.chime([262, 392, 523, 659], 0.16, 0.06); break;
      case 'grab': this.burst(700, 0.25, 0.1); this.tone('square', 330, 440, 0.05, 0.16); break;
      case 'accept': this.burst(420, 0.3, 0.08); this.tone('triangle', 440, 440, 0.05, 0.2); break;
      case 'buy': this.chime([880, 1175], 0.05, 0.05); break;
      case 'deny': this.tone('square', 150, 130, 0.05, 0.16); break;
      case 'target': this.tone('sine', 660, 880, 0.05, 0.07); break;
    }
  }
}
