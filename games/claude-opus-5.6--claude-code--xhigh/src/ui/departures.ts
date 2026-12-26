/** The timetable as a small bar chart: fuel for the trip, against the moment of departure. */
import * as format from '../core/format.ts';
import { TIMETABLE_SLOTS, type Timetable } from '../guidance/timetable.ts';
import { cell, h } from './dom.ts';

export class DeparturesView {
  readonly el: HTMLElement;
  private now = cell('now', 'span');
  private best = cell('best', 'span');
  private bars = Array.from({ length: TIMETABLE_SLOTS }, () => cell('bar', 'i'));

  constructor() {
    this.el = h('section', { class: 'departures', 'aria-label': 'Departures' },
      h('div', { class: 'caption' }, h('span', {}, 'Departures'), h('span', {}, 'fuel by time of leaving')),
      h('div', { class: 'bars' }, ...this.bars.map((b) => b.el)),
      h('div', { class: 'texts' }, this.now.el, this.best.el));
  }

  update(table: Timetable, t: number): void {
    const { rows, best } = table;
    const known = rows.filter((r) => r !== undefined).length;
    // While the very next departure is not known yet, the one after it is close enough.
    const first = rows[0] !== undefined ? rows[0] : rows[1];
    // A handful of departures is enough for a first advice.
    const advise = known >= 5 && first !== undefined;
    const top = Math.max(30, ...rows.map((r) => r?.fuel ?? 0));
    rows.forEach((row, k) => {
      const bar = this.bars[k]!;
      bar.style('height', row ? `${Math.max(8, (row.fuel / top) * 100).toFixed(0)}%` : '100%');
      bar.toggle('none', row === null);
      bar.toggle('open', row === undefined);
      bar.toggle('pick', advise && !!best && row === best);
    });
    this.now.set(first ? `now ${Math.round(first.fuel)} fuel, ${format.duration(first.duration)}` : first === null ? 'no way right now' : 'working it out…');
    const wait = best ? best.t - t : 0;
    if (!advise) this.best.set('');
    else if (!best) this.best.set('no way in sight');
    else if (wait < 8) this.best.set('this is the moment');
    else this.best.set(`in ${format.duration(wait)}: ${Math.round(best.fuel)} fuel, ${format.duration(best.duration)}`);
  }
}
