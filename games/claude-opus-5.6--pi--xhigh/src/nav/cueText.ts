import { formatTime } from '../core/format.ts';
import type { Cue } from './director.ts';

/** Which control the cue asks for. The touch screen lights up the button. */
export type CueControl = 'engine' | 'turn' | 'retrograde' | 'warp' | null;

export interface CueWords {
  title: string;
  hint: string;
  control: CueControl;
}

/** Burns below this are done with taps. */
const TRIM_SPEED = 5;

/**
 * Puts a cue into words.
 * @param aligned whether the nose is on the needle
 * @param burning whether the engine runs
 * @param backward whether the needle points against the direction of travel, so that one key does the job
 */
export function cueWords(
  cue: Cue, aligned: boolean, burning: boolean, backward: boolean, touch: boolean,
): CueWords {
  const engine = touch ? 'hold ENGINE' : 'hold SPACE';
  const turn = touch ? 'turn to the needle' : 'turn to the needle ← →';
  const tap = touch ? 'tap ENGINE' : 'tap SPACE';
  const back = touch ? 'hold RETRO' : 'hold ↓';
  const face: Pick<CueWords, 'hint' | 'control'> = backward
    ? { hint: back, control: 'retrograde' } : { hint: turn, control: 'turn' };
  const dv = `${Math.round(cue.deltaV)} m/s`;
  switch (cue.phase) {
    case 'none':
      return { title: '', hint: '', control: null };
    case 'launch':
      return { title: 'READY', hint: `${engine} to lift off`, control: 'engine' };
    case 'heavy':
      return { title: 'TOO HEAVY', hint: `${engine} to vent fuel`, control: 'engine' };
    case 'climb':
      if (!aligned) return { title: 'CLIMB', hint: turn, control: 'turn' };
      return { title: 'CLIMB', hint: burning ? 'keep going' : engine, control: 'engine' };
    case 'burn':
      if (!aligned) return { title: `BURN ${dv}`, hint: turn, control: 'turn' };
      if (cue.deltaV < TRIM_SPEED) return { title: `BURN ${dv}`, hint: tap, control: 'engine' };
      return { title: `BURN ${dv}`, hint: burning ? 'until it reaches 0' : engine, control: 'engine' };
    case 'avoid':
      if (!aligned) return { title: 'OBSTACLE', hint: turn, control: 'turn' };
      return { title: 'OBSTACLE', hint: engine, control: 'engine' };
    case 'coast':
      if (burning) return { title: 'ON COURSE', hint: 'release the engine', control: null };
      if (cue.awaiting === 'braking' && cue.countdown < 5) {
        return { title: `BRAKE IN ${Math.max(0, Math.ceil(cue.countdown))}`, ...face };
      }
      return {
        title: 'ON COURSE',
        hint: Number.isFinite(cue.countdown)
          ? `coast ${formatTime(cue.countdown)}${cue.countdown > 12 ? `, ${touch ? 'hold WARP' : 'W for warp'}` : ''}` : 'coast',
        control: cue.countdown > 12 ? 'warp' : null,
      };
    case 'brake':
      if (!aligned) return { title: 'BRAKE', ...face };
      return { title: 'BRAKE', hint: burning ? 'keep going' : engine, control: 'engine' };
    case 'descend':
      if (cue.throttle > 0) return { title: 'SLOW DOWN', hint: tap, control: 'engine' };
      return { title: 'DESCEND', hint: `stay upright, ${back}`, control: 'retrograde' };
    case 'circularize':
      if (!aligned) return { title: `ORBIT ${dv}`, hint: turn, control: 'turn' };
      return { title: `ORBIT ${dv}`, hint: burning ? 'until it reaches 0' : engine, control: 'engine' };
    case 'orbiting':
      return { title: 'IN ORBIT', hint: `coast around once, ${touch ? 'hold WARP' : 'W for warp'}`, control: 'warp' };
    case 'wait':
      return { title: 'NO COURSE YET', hint: 'coast, or change target', control: null };
  }
}
