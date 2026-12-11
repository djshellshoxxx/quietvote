// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import { ifRangeHolds, parseRange } from '../src/range.ts';

test('parseRange: strict SP/HTAB OWS, case-insensitive bytes, and valid non-bytes RFC 9110 tokens', () => {
  assert.deepEqual(parseRange('bytes=0-0', 10), { kind: 'partial', start: 0, end: 0 });
  assert.deepEqual(parseRange(' bytes = 1-2 ', 1000), { kind: 'partial', start: 1, end: 2 });
  assert.deepEqual(parseRange('\tBYTES\t=\t1-2\t', 1000), { kind: 'partial', start: 1, end: 2 });
  assert.deepEqual(parseRange('bytes=9999999995-', 10_000_000_000), { kind: 'partial', start: 9_999_999_995, end: 9_999_999_999 });

  for (const unit of ['items', 'records', '123', 'x-custom', "a!#$%&'*+-.^_`|~0Z"]) {
    assert.deepEqual(parseRange(`${unit}=0-5`, 1000), { kind: 'ignore' }, unit);
    assert.deepEqual(parseRange(`${unit}=0-5`, 0), { kind: 'ignore' }, `${unit} on empty body`);
  }
  assert.deepEqual(parseRange('items=1-2, 3-4', 1000), { kind: 'ignore' });
  assert.deepEqual(parseRange(undefined, 0), { kind: 'ignore' });
  assert.deepEqual(parseRange(undefined, -1), { kind: 'ignore' });
});

test('parseRange: rejects control/vertical/Unicode whitespace, invalid units, invalid non-bytes sets, oversized headers, and invalid lengths', () => {
  const badHeaders = [
    // Control, vertical, and Unicode whitespace outside SP/HTAB
    '\rbytes=0-1',
    '\nbytes=0-1',
    '\vbytes=0-1',
    '\fbytes=0-1',
    '\u00a0bytes=0-1',
    '\ufeffbytes=0-1',
    'bytes\v=0-1',
    'bytes\n=0-1',
    'bytes=\v0-1',
    'bytes=\f0-1',
    'bytes=\u00a00-1',
    'bytes=0-1\r',
    'bytes=0-1\n',
    'bytes=0-1\v',
    'bytes=0-1\u00a0',
    'bytes=0-1\r\nX-Test: 1',
    // Invalid unit tokens
    '=0-1',
    'bytes',
    'my bytes=0-1',
    '"bytes"=0-1',
    '(bytes)=0-1',
    'bytes/1=0-1',
    'bytes@1=0-1',
    'bytes;=0-1',
    'bytes,=0-1',
    'bytes:=0-1',
    // Invalid non-bytes range-sets
    'items=',
    'items=   ',
    'items=1 2',
    'items=1-2,',
    'items=,1-2',
    'items=1-2\n',
    // Multi-range and malformed bytes specs
    'bytes=0-1,2-3',
    'bytes=0-1, 2-3',
    'bytes=,0-1',
    'bytes=0-1,',
    'bytes=1 -2',
    'bytes=1- 2',
    'bytes=5-2',
    'bytes=-0',
    'bytes=1000-',
    'bytes=0-9999999999999999',
    // Oversized headers (> 128 chars) even with leading/trailing spaces or unknown unit
    `${' '.repeat(122)}bytes=0-1`,
    `bytes=0-1${' '.repeat(122)}`,
    `items=${'a'.repeat(123)}`,
  ];
  for (const h of badHeaders) {
    assert.deepEqual(parseRange(h, 1000), { kind: 'unsatisfiable' }, JSON.stringify(h));
  }

  // Exact 128-char boundary succeeds
  const exact128 = `${' '.repeat(119)}bytes=0-1`;
  assert.equal(exact128.length, 128);
  assert.deepEqual(parseRange(exact128, 1000), { kind: 'partial', start: 0, end: 1 });

  // Empty and invalid lengths
  for (const badLen of [0, -1, -100, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(parseRange('bytes=0-0', badLen), { kind: 'unsatisfiable' }, `len=${badLen}`);
    assert.deepEqual(parseRange('bytes=-1', badLen), { kind: 'unsatisfiable' }, `suffix len=${badLen}`);
  }
  assert.deepEqual(parseRange('items=0-1', -1), { kind: 'unsatisfiable' });
});

test('ifRangeHolds: enforces RFC 9110 §8.8.3 strong entity-tag grammar on both client and server tags', () => {
  assert.equal(ifRangeHolds(undefined, '"a"'), true);
  assert.equal(ifRangeHolds(undefined, undefined), true);
  assert.equal(ifRangeHolds('"a"', '"a"'), true);
  assert.equal(ifRangeHolds(' "a" ', '"a"'), true);
  assert.equal(ifRangeHolds('\t"10:abcd:0:-"\t', '"10:abcd:0:-"'), true);
  assert.equal(ifRangeHolds('""', '""'), true);
  assert.equal(ifRangeHolds('"!#$%&\'()*+,-./09:;=?@AZ[\\]^_`az{|}~"', '"!#$%&\'()*+,-./09:;=?@AZ[\\]^_`az{|}~"'), true);

  const rejected: [string, string | undefined][] = [
    ['"a"', undefined],
    ['"a"', '"b"'],
    ['W/"a"', '"a"'],
    ['w/"a"', '"a"'],
    ['"a"', 'W/"a"'],
    ['W/"a"', 'W/"a"'],
    ['Wed, 21 Oct 2026 07:28:00 GMT', '"a"'],
    ['Wed, 21 Oct 2026 07:28:00 GMT', 'Wed, 21 Oct 2026 07:28:00 GMT'],
    ['a', 'a'],
    ['"a', '"a'],
    ['a"', 'a"'],
    ['""', '"a"'],
    ['', '""'],
    ['"a b"', '"a b"'],
    ['"a" "b"', '"a" "b"'],
    ['"a", "b"', '"a", "b"'],
    ['"a\nb"', '"a\nb"'],
    ['"a"\n', '"a"'],
    ['\v"a"', '"a"'],
    ['"a"\u00a0', '"a"'],
    ['"a\x7f"', '"a\x7f"'],
  ];
  for (const [ifRange, etag] of rejected) {
    assert.equal(ifRangeHolds(ifRange, etag), false, `ifRange=${JSON.stringify(ifRange)} etag=${JSON.stringify(etag)}`);
  }
});
