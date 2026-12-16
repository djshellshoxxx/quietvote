import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EN } from '../src/i18n/en.ts';

// A8-15: optional verification copy should show what the value looks like instead of only describing it.
// qv.ballot.recoveryStorage (grade 8.5) is a guarantee (g()) string and is excluded until OD-A8-5.

test('receipt standing pin hint includes an example value (A8-15)', () => {
  const entry = EN['qv.receipt.standing.pin'];
  assert.equal(entry.sensitivity, 'normal');
  assert.match(entry.message, /for example|e\.g\./i);
});
