// Tests for normative-lint.mjs (node:test, no dependencies).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSpecText, totalsOf, reqIdCollisions } from './normative-lint.mjs';

test('counts upper-case RFC 2119 keywords and ignores fenced code', () => {
  const text = [
    '# Title',
    'The system MUST log. It SHOULD retry. Clients MAY cache. Node MUST NOT drop.',
    '```',
    'MUST inside code',
    '```',
  ].join('\n');
  const r = analyzeSpecText(text);
  assert.equal(r.upper.MUST, 2);
  assert.equal(r.upper.SHOULD, 1);
  assert.equal(r.upper.MAY, 1);
  assert.equal(r.upper.SHALL, 0);
});

test('counts lower-case must/shall/should separately', () => {
  const r = analyzeSpecText('The server must verify. It shall store. It should retry. Plain may is not counted.');
  assert.equal(r.lower.must, 1);
  assert.equal(r.lower.shall, 1);
  assert.equal(r.lower.should, 1);
});

test('collects distinct QV-nn-REQ-nnn ids', () => {
  const r = analyzeSpecText('| QV-05-REQ-001 | a |\n| QV-05-REQ-001 | a again |\n| QV-05-REQ-002 | b |');
  assert.deepEqual(r.reqIds, ['QV-05-REQ-001', 'QV-05-REQ-002']);
  assert.equal(r.reqRowCount, 3);
});

test('flags requirement rows and bullets without an id, not headings or prose', () => {
  const text = [
    '## Requirements',
    '| QV-05-REQ-001 | The system shall log. | Must |',
    '| The system shall log without id. | x |',
    '- The client must cache.',
    '- QV-05-REQ-003 The client must cache.',
    'Prose sentence with must in it.',
  ].join('\n');
  const r = analyzeSpecText(text);
  assert.equal(r.keywordLinesWithoutId.length, 2);
  assert.deepEqual(r.keywordLinesWithoutId.map((x) => x.line), [3, 4]);
});

test('totalsOf sums per-file metrics', () => {
  const a = analyzeSpecText('- MUST one. MUST two.');
  const b = analyzeSpecText('| QV-01-REQ-001 | x shall y |');
  const t = totalsOf({ 'a.md': a, 'b.md': b });
  assert.equal(t.upper.MUST, 2);
  assert.equal(t.lower.shall, 1);
  assert.equal(t.distinctReqIds, 1);
  assert.equal(t.keywordLinesWithoutId, 1);
});

test('reqIdCollisions finds shared ids with differing row text across trees', () => {
  const main = { 'x.md': analyzeSpecText('| QV-17-REQ-001 | Disclose participation. |') };
  const pr71 = { 'y.md': analyzeSpecText('| QV-17-REQ-001 | Key ceremony roles. |\n| QV-17-REQ-002 | Same. |') };
  const c = reqIdCollisions(main, pr71);
  assert.deepEqual(c.shared, ['QV-17-REQ-001']);
  assert.deepEqual(c.differentText, ['QV-17-REQ-001']);
});

test('tilde fences (~~~) are skipped like backtick fences', () => {
  const r = analyzeSpecText('~~~\nMUST inside tilde fence\n~~~\nThe system MUST log.');
  assert.equal(r.upper.MUST, 1);
});
