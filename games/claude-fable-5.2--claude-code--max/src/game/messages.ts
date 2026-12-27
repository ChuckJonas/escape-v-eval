/**
 * Messages and dialogue.
 *
 * Two channels, both low on the screen and neither ever blocking the game:
 *
 *  - Dialogue: story lines and the ship computer's hints, one line at a
 *    time, each of which can be skipped.  Story dialogue and hints can be
 *    switched off in the settings.
 *  - Notices: short reports of things that just happened ("Touchdown...",
 *    "Contract accepted...").  They appear at once and fade by themselves.
 *
 * Story lines wait their turn in a queue.  Hints never queue: a hint is about
 * what the pilot is doing right now, so it is either shown (almost) at once
 * or not taken at all, and the game offers it again while it still applies.
 */

export type DialogueKind = 'talk' | 'hint';
export type NoticeKind = 'info' | 'good' | 'warn';

export interface DialogueLine {
  id: number;
  who: string;
  text: string;
  kind: DialogueKind;
  /** Seconds the line stays up. */
  duration: number;
}

export interface Notice {
  id: number;
  text: string;
  kind: NoticeKind;
  age: number;
  duration: number;
}

const MAX_QUEUE = 8;
/** A story line on screen is shown at least this long before a hint may cut it short. */
const TALK_GRACE = 3;
/** A hint on screen is shown at least this long before the next hint may replace it. */
const HINT_HOLD = 5.5;
/** Once a hint is taken, the line on screen has this long left. */
const HANDOVER = 0.8;
const MAX_NOTICES = 3;

export class Messages {
  /** The dialogue line on screen. */
  current: DialogueLine | null = null;
  /** Seconds the current line has been shown. */
  age = 0;
  /** Notices on screen, oldest first. */
  readonly notices: Notice[] = [];
  /** Story dialogue on / off. */
  dialogue = true;
  /** Flight hints on / off. */
  hints = true;
  /** Story lines waiting their turn. */
  private queue: DialogueLine[] = [];
  /** The hint that follows the line on screen. */
  private nextHint: DialogueLine | null = null;
  private nextId = 1;

  private make(who: string, text: string, kind: DialogueKind): DialogueLine {
    return { id: this.nextId++, who, text, kind, duration: Math.max(3.5, 2 + text.length * 0.06) };
  }

  private notice(text: string, kind: NoticeKind, who: string): void {
    const full = who ? `${who}: ${text}` : text;
    const last = this.notices[this.notices.length - 1];
    if (last && last.text === full) {
      last.age = Math.min(last.age, 0.3);
      return;
    }
    this.notices.push({ id: this.nextId++, text: full, kind, age: 0, duration: kind === 'warn' ? 6 : 4.5 });
    if (this.notices.length > MAX_NOTICES) this.notices.shift();
  }

  /** A character speaks. */
  say(who: string, text: string): void {
    if (!this.dialogue) return;
    this.queue.push(this.make(who, text, 'talk'));
    if (this.queue.length > MAX_QUEUE) this.queue.shift();
  }

  /**
   * The ship's computer offers a hint about what the pilot is doing right now.
   * Returns true when the hint is taken: it is on screen, or will be as soon
   * as the line on screen has had its time.  An offer that is not taken is
   * simply forgotten; make it again while it still applies.
   */
  hint(text: string): boolean {
    if (!this.hints || this.nextHint) return false;
    const now = this.current;
    if (now) {
      const least = Math.min(now.duration, now.kind === 'hint' ? HINT_HOLD : TALK_GRACE);
      if (now.kind === 'hint' && this.age + HANDOVER < least) return false;
      now.duration = Math.min(now.duration, Math.max(least, this.age + HANDOVER));
    }
    this.nextHint = this.make('OPAL', text, 'hint');
    return true;
  }

  /** The dialogue channel is silent: nothing on screen and nothing waiting. */
  get quiet(): boolean {
    return !this.current && !this.nextHint && this.queue.length === 0;
  }

  info(text: string, who = ''): void {
    this.notice(text, 'info', who);
  }

  good(text: string, who = ''): void {
    this.notice(text, 'good', who);
  }

  warn(text: string, who = ''): void {
    this.notice(text, 'warn', who);
  }

  /** Skip the dialogue line on screen. */
  skip(): void {
    this.current = null;
  }

  /** Forget the story lines that have not been spoken yet: what they are about is over. */
  dropTalk(): void {
    this.queue = [];
    if (this.current?.kind === 'talk') this.current = null;
  }

  /** Skip the dialogue line on screen and everything waiting behind it. */
  skipAll(): void {
    this.current = null;
    this.nextHint = null;
    this.queue = [];
  }

  /** Dialogue lines waiting behind the current one. */
  get waiting(): number {
    return this.queue.length + (this.nextHint ? 1 : 0);
  }

  update(dt: number): void {
    if (this.current) {
      this.age += dt;
      // Read faster when lines are piling up.
      const hurry = this.queue.length > 2 ? 0.7 : 1;
      if (this.age >= this.current.duration * hurry) this.current = null;
    }
    if (!this.current) {
      // A hint is about now: it goes ahead of the story lines.
      this.current = this.nextHint ?? this.queue.shift() ?? null;
      this.nextHint = null;
      this.age = 0;
    }
    for (let i = this.notices.length - 1; i >= 0; i--) {
      const n = this.notices[i]!;
      n.age += dt;
      if (n.age >= n.duration) this.notices.splice(i, 1);
    }
  }
}
