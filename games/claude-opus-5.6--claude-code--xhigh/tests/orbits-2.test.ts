import { test } from 'node:test';
import { checkOrbits } from './orbits.ts';

test('low orbits stay stable for ten turns (universe 2)', () => checkOrbits(2));
