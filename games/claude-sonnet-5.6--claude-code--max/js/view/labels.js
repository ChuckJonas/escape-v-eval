// Text over the world is queued while the frame is drawn and placed at the end,
// most important first, so that labels step aside instead of overprinting.

import { label, font, scaled } from './theme.js';

export const PRIORITY = { name: 0, mark: 1, meeting: 2, cue: 3, target: 4, impact: 5 };

class Labels {
  constructor() {
    this.items = [];
    this.taken = []; // boxes already in use: [left, top, right, bottom]
    this.memory = new Map(); // key -> the spot a label used last
    this.width = 0;
  }

  begin(width) {
    this.items.length = 0;
    this.taken.length = 0;
    this.width = width;
  }

  /** Keeps labels off an area that something else is using. */
  reserve(x, y, w, h) {
    this.taken.push([x, y, x + w, y + h]);
  }

  /**
   * `lines` are { text, color, size, weight }, stacked downwards. `spots` are
   * { x, y, align } for the first line, best first. A required label is drawn
   * at its best spot even when nothing is free; others are left out. `key`
   * names the label from frame to frame, so that it does not hop about.
   */
  add(priority, lines, spots, required = false, key = null) {
    this.items.push({ priority, lines, spots, required, key });
  }

  flush(ctx) {
    this.items.sort((a, b) => b.priority - a.priority);
    for (const { lines, spots, required, key } of this.items) {
      let width = 0;
      let height = 0;
      for (const line of lines) {
        ctx.font = font(line.size, line.weight);
        width = Math.max(width, ctx.measureText(line.text).width);
        height += scaled(line.size) + 2;
      }
      const boxes = spots.map((spot) => this.boxAt(spot, width, height, lines[0].size));
      let index = this.choose(key, boxes);
      if (index < 0) {
        if (!required) continue;
        index = 0;
      }
      const chosen = spots[index];
      const box = boxes[index];
      this.taken.push(box);
      // Required text is nudged back onto the screen.
      const shift = required ? Math.max(0, 3 - box[0]) - Math.max(0, box[2] - this.width + 3) : 0;
      let y = chosen.y;
      for (const line of lines) {
        label(ctx, line.text, chosen.x + shift, y, line.color, chosen.align, line.size, line.weight);
        y += scaled(line.size) + 2;
      }
    }
    this.items.length = 0;
  }

  /** Index of the box to use, or -1 if none is free. */
  choose(key, boxes) {
    const best = boxes.findIndex((box) => this.isFree(box));
    if (!key) return best;
    let { index = best, wait = 0 } = this.memory.get(key) ?? {};
    const holds = index >= 0 && index < boxes.length && this.isFree(boxes[index]);
    // Move when forced to; go back to a better spot only once it stays free.
    wait = holds && best < index ? wait + 1 : 0;
    if (!holds || wait > 30) {
      index = best;
      wait = 0;
    }
    this.memory.set(key, { index, wait });
    return index;
  }

  boxAt({ x, y, align }, width, height, firstSize) {
    const left = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
    const top = y - scaled(firstSize) / 2 - 1;
    return [left - 2, top, left + width + 2, top + height];
  }

  /** On the screen from side to side, and over nothing else. */
  isFree([l, t, r, b]) {
    return l >= 0 && r <= this.width && !this.taken.some(([a, c, d, e]) => l < d && r > a && t < e && b > c);
  }
}

export const labels = new Labels();
