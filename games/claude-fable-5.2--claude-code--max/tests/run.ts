/**
 * Test entry point.
 *
 *   tsx tests/run.ts            every test
 *   tsx tests/run.ts --quick    without the slow ones (whole missions)
 *   tsx tests/run.ts orbit      only tests whose group or name contains "orbit"
 */

import './physics.test';
import './controls.test';
import './guidance.test';
import './generator.test';
import './game.test';
import './flights.test';
import { runAll } from './harness';

interface Process {
  argv: string[];
  exitCode?: number;
}

const proc = (globalThis as unknown as { process: Process }).process;
const args = proc.argv.slice(2);
const failed = runAll({ quick: args.includes('--quick'), filter: args.find((a) => !a.startsWith('--')) ?? '' });
proc.exitCode = failed > 0 ? 1 : 0;
