import { test } from 'node:test';
import { checkOrbits } from './orbits.ts';

test('low orbits stay stable for ten turns (universe 1)', () => checkOrbits(1));
