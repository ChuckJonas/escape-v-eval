// Radio chatter, low on the screen. It types itself out, moves on by itself,
// and can be skipped at any moment. Nothing in the game waits for it.

import { SPEAKERS } from '../game/story.js';
import { setText, show } from './dom.js';
import { onTap } from './input.js';

const TYPE_PER_SECOND = 55;

export class Dialogue {
  constructor(root, { onBlip = () => {} } = {}) {
    this.root = root;
    this.name = root.querySelector('.who');
    this.text = root.querySelector('.line');
    this.onBlip = onBlip;
    this.queue = [];
    this.line = null;
    this.age = 0;
    this.enabled = true;
    const skip = root.querySelector('.skip');
    skip.addEventListener('pointerdown', (e) => e.stopPropagation());
    onTap(skip, () => this.clear());
    // A tap finishes the line, or moves to the next one.
    onTap(root, () => this.advance());
  }

  say(lines) {
    if (!this.enabled) return;
    this.queue.push(...lines);
    if (!this.line) this.next();
  }

  next() {
    this.line = this.queue.shift() ?? null;
    this.age = 0;
    show(this.root, !!this.line);
    if (!this.line) return;
    const speaker = SPEAKERS[this.line.who] ?? SPEAKERS.station;
    setText(this.name, speaker.role ? `${speaker.name} · ${speaker.role}` : speaker.name);
    this.root.style.setProperty('--who', speaker.color);
    setText(this.text, '');
    this.onBlip(this.line.who);
  }

  advance() {
    if (!this.line) return;
    if (this.typed < this.line.text.length) this.age = this.line.text.length / TYPE_PER_SECOND;
    else this.next();
  }

  clear() {
    this.queue.length = 0;
    this.line = null;
    show(this.root, false);
  }

  get typed() {
    return Math.floor(this.age * TYPE_PER_SECOND);
  }

  update(dt) {
    if (!this.line) return;
    this.age += dt;
    setText(this.text, this.line.text.slice(0, this.typed));
    // Stay long enough to be read, then go on.
    const reading = 2.2 + this.line.text.length * 0.05;
    if (this.age > this.line.text.length / TYPE_PER_SECOND + reading) this.next();
  }
}
