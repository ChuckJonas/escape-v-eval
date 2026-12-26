/**
 * Slow music that is never the same twice: a pad of two or three notes that
 * changes every few breaths, and single plucked notes above it. Every star
 * system has its own key.
 */
import { Rng } from '../core/rng.ts';

/** Chords as steps of the scale, all without tension. */
const CHORDS = [[0, 2, 4], [3, 5, 7], [1, 4, 6], [-2, 2, 4], [-1, 3, 5]] as const;
const SCALE = [0, 2, 4, 7, 9, 11, 14, 16]; // major with a hole where the fourth would be
const CHORD_TIME = 11;

export class Music {
  private ctx: AudioContext;
  private out: GainNode;
  private echo: DelayNode;
  private rng = new Rng(7);
  private root = 110;
  private nextChord = 0;
  private nextPluck = 0;
  private chord: readonly number[] = CHORDS[0];

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(destination);
    // Two long echoes stand in for the size of the room.
    this.echo = ctx.createDelay(2);
    this.echo.delayTime.value = 0.62;
    const soften = ctx.createBiquadFilter();
    soften.type = 'lowpass';
    soften.frequency.value = 1500;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.52;
    this.echo.connect(soften).connect(feedback).connect(this.echo);
    soften.connect(this.out);
  }

  setLevel(level: number): void {
    this.out.gain.setTargetAtTime(level, this.ctx.currentTime, 1.2);
  }

  /** Changes the key. The next chord brings it in. */
  setPlace(seed: number): void {
    this.rng = new Rng(seed);
    this.root = 98 * 2 ** (this.rng.int(0, 7) / 12);
  }

  private note(step: number, octave: number): number {
    const n = SCALE.length - 1;
    const wrapped = ((step % n) + n) % n;
    return this.root * 2 ** (octave + Math.floor(step / n) + SCALE[wrapped]! / 12);
  }

  update(): void {
    const now = this.ctx.currentTime;
    if (now > this.nextChord) {
      this.chord = this.rng.pick(CHORDS);
      this.nextChord = now + CHORD_TIME;
      this.chord.forEach((step, k) => this.pad(this.note(step, k === 0 ? -1 : 0), now, 0.05 - k * 0.009));
    }
    if (now > this.nextPluck) {
      if (this.nextPluck > 0 && this.rng.chance(0.75)) this.pluck(this.note(this.rng.pick(this.chord) + (this.rng.chance(0.3) ? 1 : 0), this.rng.chance(0.4) ? 2 : 1), now);
      this.nextPluck = now + this.rng.pick([0.62, 1.24, 1.24, 1.86, 3.1]);
    }
  }

  private pad(frequency: number, at: number, level: number): void {
    const { ctx } = this;
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(260, at);
    filter.frequency.linearRampToValueAtTime(760, at + CHORD_TIME * 0.5);
    filter.frequency.linearRampToValueAtTime(240, at + CHORD_TIME * 1.35);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + 4);
    gain.gain.linearRampToValueAtTime(level * 0.8, at + CHORD_TIME * 0.85);
    gain.gain.linearRampToValueAtTime(0, at + CHORD_TIME * 1.4);
    gain.connect(this.out);
    gain.connect(this.echo);
    filter.connect(gain);
    for (const detune of [-6, 5]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = frequency;
      osc.detune.value = detune;
      osc.connect(filter);
      osc.start(at);
      osc.stop(at + CHORD_TIME * 1.45);
    }
  }

  private pluck(frequency: number, at: number): void {
    const { ctx } = this;
    const gain = ctx.createGain();
    const level = 0.03 + this.rng.next() * 0.035;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0004, at + 2.2);
    gain.connect(this.out);
    gain.connect(this.echo);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = frequency;
    osc.connect(gain);
    osc.start(at);
    osc.stop(at + 2.3);
  }
}
