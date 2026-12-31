import {expect, test} from 'vitest';
import {pairsIn} from './pairs.ts';

test('names and values are read a line each, a value keeping its own =', () => {
  expect(pairsIn('\n A=1 \nB=x=y\nC=\n')).toEqual({A: '1', B: 'x=y', C: ''});
  expect(() => pairsIn('A')).toThrow('A is not name=value');
});
