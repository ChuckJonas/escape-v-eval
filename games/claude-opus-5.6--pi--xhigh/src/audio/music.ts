/** Semitones above the root for the chords of the piece. They never hurry anywhere. */
const CHORDS: ReadonlyArray<readonly number[]> = [
  [0, 7, 12, 16, 19],
  [-3, 4, 9, 12, 19],
  [-7, 5, 9, 12, 16],
  [-5, 2, 7, 11, 14],
  [0, 7, 11, 16, 23],
  [-8, 4, 8, 11, 16],
];
const CHORD_SECONDS = 9;
const ROOT = 130.8;
const LOOK_AHEAD = 1.5;

/** Quiet, endless music: slow pads, and now and then a few notes, like a far radio station. */
export class Music {
  private readonly ctx: AudioContext;
  private readonly out: GainNode;
  private nextChord: number;
  private chord = 0;
  private on = true;

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 1500;

    // A simple echo gives the notes some room.
    const echo = ctx.createDelay(1.5);
    echo.delayTime.value = 0.62;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.42;
    this.out.connect(tone).connect(destination);
    tone.connect(echo).connect(feedback).connect(echo);
    feedback.connect(destination);
    this.nextChord = ctx.currentTime + 0.4;
  }

  setOn(on: boolean): void {
    this.on = on;
    this.out.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.4);
  }

  /** Plans the next chord a little ahead of time. */
  update(): void {
    const now = this.ctx.currentTime;
    if (this.nextChord < now - 1) this.nextChord = now + 0.2;
    if (!this.on || this.nextChord > now + LOOK_AHEAD) return;
    const notes = CHORDS[this.chord]!;
    this.pad(notes, this.nextChord);
    this.melody(notes, this.nextChord);
    this.nextChord += CHORD_SECONDS;
    this.chord = Math.random() < 0.7 ? (this.chord + 1) % CHORDS.length : Math.floor(Math.random() * CHORDS.length);
  }

  private pad(notes: readonly number[], at: number): void {
    notes.slice(0, 4).forEach((n, i) => {
      for (const detune of [-5, 5]) {
        const osc = this.ctx.createOscillator();
        osc.type = i === 0 ? 'sine' : 'triangle';
        osc.frequency.value = pitch(i === 0 ? n - 12 : n);
        osc.detune.value = detune;
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(i === 0 ? 0.045 : 0.017, at + 3.2);
        gain.gain.linearRampToValueAtTime(0, at + CHORD_SECONDS + 3.4);
        osc.connect(gain).connect(this.out);
        osc.start(at);
        osc.stop(at + CHORD_SECONDS + 3.5);
      }
    });
  }

  private melody(notes: readonly number[], at: number): void {
    const count = Math.floor(Math.random() * 5);
    for (let i = 0; i < count; i++) {
      const start = at + 1 + i * (0.62 * (1 + Math.floor(Math.random() * 3)));
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = pitch(notes[1 + Math.floor(Math.random() * (notes.length - 1))]! + 12);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.038, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.6);
      osc.connect(gain).connect(this.out);
      osc.start(start);
      osc.stop(start + 1.7);
    }
  }
}

function pitch(semitones: number): number {
  return ROOT * Math.pow(2, semitones / 12);
}
