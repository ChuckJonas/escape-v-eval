/** A beginner has to survive the first missions with the baseline keys alone. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Cadet, FRAME, quietGame } from './cadet.ts';

const MISSIONS = 3;
/** Seconds that one mission may take, time warp included. */
const PATIENCE = 240;

export function beginnerTest(seeds: readonly number[]): void {
  for (const seed of seeds) {
    test(`a beginner completes the first ${MISSIONS} missions (universe ${seed})`, () => {
      const game = quietGame(seed);
      const cadet = new Cadet(game);
      let since = 0;
      let done = 0;
      while (done < MISSIONS) {
        cadet.step();
        since += FRAME;
        if (game.run.tally.missions > done) {
          done = game.run.tally.missions;
          since = 0;
        }
        assert.ok(!game.flight.destroyed, `lost the ship in mission ${done + 1}: ${game.end?.cause} ${game.end?.where}`);
        assert.ok(since < PATIENCE, `mission ${done + 1} takes too long`);
      }
    });
  }
}
