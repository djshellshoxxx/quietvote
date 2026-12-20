import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EN } from '../src/i18n/en.ts';

// A8-15: optional verification copy should show what the value looks like. The field label stays short
// (the receipt standing panel prints it as a prefix, and app.ts uses it as the accessible name); the example
// goes in the field hint, which app.ts links with aria-describedby.
// qv.ballot.recoveryStorage (grade 8.5) is a guarantee (g()) string and is excluded until OD-A8-5.

test('receipt standing pin label stays short; the example is in its hint (A8-15)', () => {
  assert.equal(EN['qv.receipt.standing.pin'].sensitivity, 'normal');
  assert.equal(EN['qv.receipt.standing.pinHint'].sensitivity, 'normal');
  assert.ok(!/for example|e\.g\./i.test(EN['qv.receipt.standing.pin'].message), EN['qv.receipt.standing.pin'].message);
  assert.match(EN['qv.receipt.standing.pinHint'].message, /for example|e\.g\./i);
});
