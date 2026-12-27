/**
 * A very small test harness: no dependencies, runs under `tsx`.
 *
 *   test('name', () => { check(1 + 1 === 2, 'arithmetic'); });
 *
 * A test fails when it throws.  Tests marked `slow` fly whole missions and
 * are skipped by `--quick`.
 */

interface Case {
  group: string;
  name: string;
  slow: boolean;
  fn: () => void;
}

const cases: Case[] = [];
let group = '';

/** Name the group the following tests belong to (shown in the report). */
export function suite(name: string): void {
  group = name;
}

export function test(name: string, fn: () => void, options: { slow?: boolean } = {}): void {
  cases.push({ group, name, slow: options.slow === true, fn });
}

/** Fail the test unless `condition` holds. */
export function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

/** Fail the test unless `actual` is within `tolerance` of `expected`. */
export function near(actual: number, expected: number, tolerance: number, what: string): void {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new Error(`${what}: expected ${expected} ± ${tolerance}, got ${actual}`);
  }
}

/** Notes a test wants shown next to its result (measured values). */
let notes: string[] = [];
export function note(text: string): void {
  notes.push(text);
}

export interface Options {
  /** Skip the slow tests. */
  quick: boolean;
  /** Only run tests whose group or name contains this text. */
  filter: string;
}

/** Run every registered test and print a report. Returns the number of failures. */
export function runAll(options: Options): number {
  let failed = 0;
  let ran = 0;
  let skipped = 0;
  let lastGroup = '';
  const started = Date.now();
  for (const c of cases) {
    const label = `${c.group} ${c.name}`.toLowerCase();
    if ((options.quick && c.slow) || (options.filter && !label.includes(options.filter.toLowerCase()))) {
      skipped++;
      continue;
    }
    if (c.group !== lastGroup) {
      lastGroup = c.group;
      console.log(`\n${c.group}`);
    }
    notes = [];
    const t0 = Date.now();
    let error: unknown = null;
    try {
      c.fn();
    } catch (e) {
      error = e;
    }
    ran++;
    const ms = Date.now() - t0;
    const time = ms >= 1000 ? `  (${(ms / 1000).toFixed(1)} s)` : '';
    if (error === null) {
      console.log(`  ok    ${c.name}${time}`);
    } else {
      failed++;
      console.log(`  FAIL  ${c.name}${time}`);
      console.log(`        ${error instanceof Error ? error.message : String(error)}`);
    }
    for (const n of notes) console.log(`        ${n}`);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\n${ran - failed} passed, ${failed} failed${skipped > 0 ? `, ${skipped} skipped` : ''} in ${seconds} s`);
  return failed;
}
