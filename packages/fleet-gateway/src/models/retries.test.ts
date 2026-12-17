import assert from 'node:assert/strict';
import {test} from 'node:test';
import {waitOf} from './retries.ts';

const POLICY = {retries: 4, delayMs: 500, maxDelayMs: 3000};

test("the gateway's own wait doubles each attempt, given or taken a tenth, never past the longest, and ends with the retries", () => {
  const least = (attempt: number) =>
    waitOf(POLICY, attempt, undefined, () => 0);
  const most = (attempt: number) =>
    waitOf(POLICY, attempt, undefined, () => 0.999999);
  assert.deepEqual([1, 2, 3, 4].map(least), [450, 900, 1800, 2700]);
  assert.deepEqual([1, 2, 3, 4].map(most), [550, 1100, 2200, 3000]);
  assert.equal(least(5), undefined);
});

test('a wait the provider asked is waited as it asked, unless longer than the longest', () => {
  assert.equal(waitOf(POLICY, 1, 2500), 2500);
  assert.equal(waitOf(POLICY, 1, 3001), undefined);
  assert.equal(waitOf(POLICY, 5, 100), undefined);
});
