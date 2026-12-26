/** Dialogue on the radio. It never stops the game, and it can always be skipped. */
import type { Line } from './story.ts';

const LETTERS_PER_SECOND = 46;
const HOLD = 2.4;

export class Messages {
  private queue: Line[] = [];
  current: Line | null = null;
  /** Seconds since the current line appeared. */
  age = 0;
  /** Off: only lines that matter for the flight come through. */
  storyOn = true;

  say(lines: Line | readonly Line[], vital = false): void {
    if (!vital && !this.storyOn) return;
    this.queue.push(...(Array.isArray(lines) ? lines : [lines as Line]));
    // Old chatter is dropped rather than read out late.
    if (this.queue.length > 6) this.queue.splice(0, this.queue.length - 6);
    if (!this.current) this.next();
  }

  /** Text typed so far. */
  get visible(): string {
    return this.current ? this.current.text.slice(0, Math.ceil(this.age * LETTERS_PER_SECOND)) : '';
  }

  get waiting(): number {
    return this.queue.length;
  }

  update(dt: number): void {
    if (!this.current) return;
    this.age += dt;
    const { length } = this.current.text;
    if (this.age > length / LETTERS_PER_SECOND + HOLD + length * 0.028) this.next();
  }

  /** Goes to the next line at once. */
  next(): void {
    this.current = this.queue.shift() ?? null;
    this.age = 0;
  }

  /** Skips everything that is waiting. */
  skipAll(): void {
    this.queue.length = 0;
    this.current = null;
    this.age = 0;
  }
}
