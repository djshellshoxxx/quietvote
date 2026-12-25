// @verifies QV-13-REQ-072
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { displayOrder } from '../src/ui/display-order.ts';

const names = ['Zebra', 'apple', 'Öl', 'item 10', 'item 9'];

test('displayed lists follow the viewer locale, not byte order, and leave the source untouched', () => {
  const source = [...names];
  assert.deepEqual(displayOrder(source, (x) => x, 'de'), ['apple', 'item 10', 'item 9', 'Öl', 'Zebra']);
  assert.deepEqual(displayOrder(source, (x) => x, 'sv'), ['apple', 'item 10', 'item 9', 'Zebra', 'Öl']);
  assert.deepEqual(source, names);
});
