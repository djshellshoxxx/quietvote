// Tests for scripts/engineering/completion-matrix.mjs (node:test, no dependencies).
// Run: node --test scripts/engineering/completion-matrix.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LANES,
  SPEC_LANE,
  assignLanes,
  buildCompletionMatrix,
  evaluateMaturity,
  laneMetrics,
  pct,
  renderCompletionMatrix,
  tierCounts,
} from './completion-matrix.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function row(id, spec, priority, status, extra = {}) {
  return {
    id,
    spec,
    priority,
    status,
    covered: false,
    in_engineering_scope: !['external', 'process', 'deferred_out_of_v1'].includes(status),
    impl: [],
    tests: [],
    ...extra,
  };
}

test('pct uses floor of integer ratio and n/a for zero denominator', () => {
  assert.equal(pct(1, 3), '33%');
  assert.equal(pct(2, 3), '66%');
  assert.equal(pct(730, 730), '100%');
  assert.equal(pct(173, 530), '32%');
  assert.equal(pct(0, 0), 'n/a');
});

test('assignLanes maps every spec exactly once to a known lane', () => {
  const lanes = assignLanes(['QV-01', 'QV-05']);
  assert.equal(lanes.size, 2);
  for (const lane of lanes.values()) assert.ok(LANES.includes(lane));
  assert.equal(lanes.get('QV-05'), 'PROTOCOL');
  assert.equal(lanes.get('QV-01'), 'APPLICATION');
});

test('assignLanes throws on a spec with no lane', () => {
  assert.throws(() => assignLanes(['QV-99']), /QV-99/);
});

test('SPEC_LANE values are all valid lanes', () => {
  for (const [spec, entry] of Object.entries(SPEC_LANE)) {
    assert.match(spec, /^QV-\d{2}$/);
    assert.ok(LANES.includes(entry.lane), spec);
    assert.ok(entry.why.length > 0, spec);
  }
});

test('laneMetrics counts statuses, scope, covered share and blocked decisions', () => {
  const rows = [
    row('QV-01-REQ-001', 'QV-01', 'Must', 'implemented_tested', { covered: true, impl: ['i'], tests: ['t'] }),
    row('QV-01-REQ-002', 'QV-01', 'Must', 'partial', { impl: ['i'] }),
    row('QV-01-REQ-003', 'QV-01', 'Must', 'external'),
    row('QV-01-REQ-004', 'QV-01', 'Must', 'blocked_decision'),
    row('QV-01-REQ-005', 'QV-01', 'Could', 'process'),
  ];
  const m = laneMetrics(rows);
  assert.equal(m.total, 5);
  assert.equal(m.must, 4);
  assert.equal(m.in_scope, 3);
  assert.equal(m.excluded, 2);
  assert.equal(m.must_in_scope, 3);
  assert.equal(m.covered, 1);
  assert.equal(m.must_covered, 1);
  assert.equal(m.covered_pct, '33%');
  assert.equal(m.must_covered_pct, '33%');
  assert.equal(m.statuses.partial, 1);
  assert.equal(m.statuses.process, 1);
  assert.deepEqual(m.blocked, ['QV-01-REQ-004']);
});

test('tierCounts: T1 impl-linked, T2 test-linked, T3 and T4 zero with labels', () => {
  const rows = [
    row('A', 'QV-01', 'Must', 'implemented_tested', { covered: true, impl: ['i'], tests: ['t'] }),
    row('B', 'QV-01', 'Must', 'partial', { impl: ['i'] }),
    row('C', 'QV-01', 'Must', 'not_implemented'),
  ];
  const t = tierCounts(rows, { tasks: [{ status: 'blocked_x' }] });
  assert.equal(t.T1.count, 2);
  assert.equal(t.T2.count, 1);
  assert.equal(t.T3.count, 0);
  assert.equal(t.T4.count, 0);
  assert.match(t.T3.label, /UNVERIFIED/);
  assert.match(t.T4.label, /UNQUALIFIED/);
  assert.match(t.T3.label, /blocked_x/);
});

test('evaluateMaturity: NOT STARTED with no evidence, PARTIAL with some, COMPLETE only when all met', () => {
  const root = mkdtempSync(join(tmpdir(), 'cm-mat-'));
  try {
    mkdirSync(join(root, 'present'));
    writeFileSync(join(root, 'present', 'f.txt'), 'x');
    const none = evaluateMaturity([{ level: 'L4', name: 'n', criteria: [{ text: 'a', paths: ['missing'] }], open: [] }], root);
    assert.equal(none[0].status, 'NOT STARTED');
    const some = evaluateMaturity([{ level: 'L2', name: 'n', criteria: [{ text: 'a', paths: ['present'] }, { text: 'b', paths: ['missing'] }], open: [] }], root);
    assert.equal(some[0].status, 'PARTIAL');
    assert.deepEqual(some[0].met, ['a']);
    const openOnly = evaluateMaturity([{ level: 'L1', name: 'n', criteria: [{ text: 'a', paths: ['present'] }], open: ['approval'] }], root);
    assert.equal(openOnly[0].status, 'PARTIAL', 'an open criterion blocks COMPLETE');
    const full = evaluateMaturity([{ level: 'L0', name: 'n', criteria: [{ text: 'a', paths: ['present'] }], open: [] }], root);
    assert.equal(full[0].status, 'COMPLETE');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('renderCompletionMatrix is deterministic and lane totals sum to the requirement count', () => {
  const rows = [
    row('QV-01-REQ-001', 'QV-01', 'Must', 'partial', { impl: ['i'] }),
    row('QV-05-REQ-001', 'QV-05', 'Must', 'not_implemented'),
  ];
  const inputs = {
    rows,
    specs: [{ spec: 'QV-01', file: 'docs/01-capability-map.md', title: 'Capability Map' }, { spec: 'QV-05', file: 'docs/05-ballot-protocol.md', title: 'Ballot Protocol' }],
    matrixSha256: 'abc',
    runState: { tasks: [] },
    runStateSha256: 'def',
    maturity: [],
  };
  const a = renderCompletionMatrix(inputs);
  const b = renderCompletionMatrix(inputs);
  assert.equal(a, b);
  assert.match(a, /\| APPLICATION \| 1 \|/);
  assert.match(a, /\| PROTOCOL \| 1 \|/);
});

test('buildCompletionMatrix on the repository: lanes total 730 and committed doc is current', () => {
  const { markdown, totals } = buildCompletionMatrix(REPO);
  assert.equal(totals.APPLICATION + totals.PROTOCOL, 730);
  const committed = readFileSync(join(REPO, 'docs', 'engineering', 'COMPLETION-MATRIX.md'), 'utf8');
  assert.equal(committed, markdown);
});
