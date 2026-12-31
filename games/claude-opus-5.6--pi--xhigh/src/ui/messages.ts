import type { Message } from '../game/events.ts';
import { SPEAKERS } from '../game/story.ts';
import { h } from './dom.ts';

const MAX_VISIBLE = 2;

/** Dialogue and news, low on the screen. Nothing here ever stops the game. */
export class MessageFeed {
  /** With the story switched off, only news is shown. */
  storyOn = true;
  onShow: (message: Message) => void = () => {};

  private readonly root: HTMLElement;
  private readonly queue: Message[] = [];
  private readonly shown: Array<{ el: HTMLElement; left: number }> = [];

  constructor(root: HTMLElement) {
    this.root = root;
  }

  add(message: Message): void {
    if (message.story && !this.storyOn) return;
    this.queue.push(message);
  }

  clear(): void {
    this.queue.length = 0;
    this.skip();
  }

  /** Puts away everything that is on the screen. */
  skip(): void {
    for (const item of this.shown) item.el.remove();
    this.shown.length = 0;
  }

  update(dt: number): void {
    for (let i = this.shown.length - 1; i >= 0; i--) {
      const item = this.shown[i]!;
      item.left -= dt * (this.queue.length > 2 ? 1.8 : 1);
      if (item.left <= 0) {
        item.el.remove();
        this.shown.splice(i, 1);
      } else if (item.left < 0.4) item.el.classList.add('leaving');
    }
    if (this.queue.length > 0 && this.shown.length < MAX_VISIBLE) this.show(this.queue.shift()!);
  }

  private show(message: Message): void {
    const el = h('div', { class: `message from-${message.speaker}` },
      h('span', { class: 'speaker', text: message.name ?? SPEAKERS[message.speaker] }),
      h('p', { text: message.text }));
    const item = { el, left: 3.2 + message.text.length * 0.052 };
    el.addEventListener('click', () => (item.left = 0));
    this.root.append(el);
    this.shown.push(item);
    this.onShow(message);
  }
}
