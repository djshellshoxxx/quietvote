// @verifies QV-13-REQ-093
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clockOffBy } from '../src/flow/receipt.ts';

test('the clock warning needs a signed board time that falls outside signing and receipt by more than 60 s', () => {
  // In step, including a slow request: the board's time lies between the two device readings.
  assert.equal(clockOffBy(1000, 1000, 1000), undefined);
  assert.equal(clockOffBy(1000, 1200, 1400), undefined);
  // Exactly 60 s is tolerated, 61 is not, in both directions.
  assert.equal(clockOffBy(1000, 1060, 1000), undefined);
  assert.equal(clockOffBy(1000, 1061, 1000), 61, 'device behind the board');
  assert.equal(clockOffBy(1060, 1000, 1060), undefined);
  assert.equal(clockOffBy(1061, 1000, 1061), -61, 'device ahead of the board');
  // A retry answered with the first receipt, hours later, is not a wrong clock.
  assert.equal(clockOffBy(1000, 1001, 30_000), undefined);
});
