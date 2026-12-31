import { formatTime } from '../core/format.ts';
import type { Game } from '../game/game.ts';
import { DeparturePlanner, SLOT_COUNT, SLOT_SECONDS } from '../nav/departures.ts';
import { h, setClass, setText } from './dom.ts';

/** The almanac computer's display: one bar per departure time. Short bars are cheap trips. */
export class AlmanacStrip {
  readonly element: HTMLElement;
  private readonly planner = new DeparturePlanner();
  private readonly bars: HTMLElement[];
  private readonly text = h('span', {});

  constructor() {
    this.bars = Array.from({ length: SLOT_COUNT }, () => h('i', {}));
    this.element = h('div', { class: 'almanac hidden' },
      h('div', { class: 'almanac-bars', label: `One bar for every ${SLOT_SECONDS} seconds` }, ...this.bars), this.text);
  }

  update(game: Game): void {
    const waiting = game.ship.landed !== null
      || (game.region !== null && game.path.contact === null && game.ship.power === 0);
    const { goal } = game.log;
    const useful = game.has('computer') && waiting && !game.over && goal !== null
      && goal.body !== game.region && !(game.director.cue.phase === 'coast');
    setClass(this.element, 'hidden', !useful);
    if (!useful) return;

    const { planner } = this;
    planner.update(game, goal);
    const { best } = planner;
    const known = planner.slots.map((s) => s.deltaV).filter((v): v is number => v !== null && Number.isFinite(v));
    const most = Math.max(1, ...known);
    planner.slots.forEach((slot, i) => {
      const bar = this.bars[i]!;
      const open = slot.deltaV !== null && Number.isFinite(slot.deltaV);
      bar.style.height = `${open ? Math.max(12, (slot.deltaV! / most) * 100) : 6}%`;
      setClass(bar, 'best', slot === best);
      setClass(bar, 'closed', !open);
    });
    if (!best) {
      setText(this.text, 'Looking for a good moment to leave');
      return;
    }
    const wait = planner.secondsTo(best, game.step);
    const now = planner.slots.find((s) => s.deltaV !== null && Number.isFinite(s.deltaV));
    const saved = now && now !== best ? Math.round((1 - best.deltaV! / now.deltaV!) * 100) : 0;
    setText(this.text, wait < SLOT_SECONDS + 1 || saved < 4
      ? `Leave now: ${Math.round((now ?? best).deltaV!)} m/s`
      : `Best in ${formatTime(wait)}, saves ${saved} %`);
  }
}
