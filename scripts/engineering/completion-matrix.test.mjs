// Tests for scripts/engineering/completion-matrix.mjs (node:test, no dependencies).
// Run: node --test scripts/engineering/completion-matrix.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  KNOWN_OVERCLAIMS,
  LANES,
  MATURITY,
  SPEC_LANE,
  TIER_CITES,
  assignLanes,
  buildCompletionMatrix,
  evaluateMaturity,
  laneMetrics,
  pct,
  renderCompletionMatrix,
  specTitle,
  tierCounts,
} from './completion-matrix.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const SCRIPT = join(HERE, 'completion-matrix.mjs');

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
    note: '',
    ...extra,
  };
}

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

/** Copy only the inputs the generator reads into a temp root. */
function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'cm-root-'));
  mkdirSync(join(root, 'trace'), { recursive: true });
  mkdirSync(join(root, 'docs', 'audits'), { recursive: true });
  copyFileSync(join(REPO, 'trace', 'matrix.json'), join(root, 'trace', 'matrix.json'));
  copyFileSync(join(REPO, 'docs', 'audits', 'ENGINEERING_RUN_STATE.json'), join(root, 'docs', 'audits', 'ENGINEERING_RUN_STATE.json'));
  for (const f of readdirSync(join(REPO, 'docs'))) {
    if (/^\d{2}-.*\.md$/.test(f)) copyFileSync(join(REPO, 'docs', f), join(root, 'docs', f));
  }
  return root;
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

test('SPEC_LANE values are all valid lanes and every entry has a basis', () => {
  for (const [spec, entry] of Object.entries(SPEC_LANE)) {
    assert.match(spec, /^QV-\d{2}$/);
    assert.ok(LANES.includes(entry.lane), spec);
    assert.ok(entry.why.length > 0, spec);
  }
});

test('laneMetrics counts statuses, scope, covered share, blocked decisions and unknown priority', () => {
  const rows = [
    row('QV-01-REQ-001', 'QV-01', 'Must', 'implemented_tested', { covered: true, impl: ['i'], tests: ['t'] }),
    row('QV-01-REQ-002', 'QV-01', 'Must', 'partial', { impl: ['i'] }),
    row('QV-01-REQ-003', 'QV-01', 'Must', 'external'),
    row('QV-01-REQ-004', 'QV-01', 'Must', 'blocked_decision'),
    row('QV-01-REQ-005', 'QV-01', 'Could', 'process'),
    row('QV-01-REQ-006', 'QV-01', 'unknown', 'partial'),
  ];
  const m = laneMetrics(rows);
  assert.equal(m.total, 6);
  assert.equal(m.must, 4);
  assert.equal(m.unknown_priority, 1);
  assert.equal(m.in_scope, 4);
  assert.equal(m.excluded, 2);
  assert.equal(m.must_in_scope, 3);
  assert.equal(m.covered, 1);
  assert.equal(m.must_covered, 1);
  assert.equal(m.covered_pct, '25%');
  assert.equal(m.must_covered_pct, '33%');
  assert.equal(m.statuses.partial, 2);
  assert.deepEqual(m.blocked, ['QV-01-REQ-004']);
});

test('tierCounts: T1 any impl link, T2 test-linked, T3 and T4 zero with labels', () => {
  const rows = [
    row('A', 'QV-01', 'Must', 'implemented_tested', { covered: true, impl: ['i'], tests: ['t'] }),
    row('B', 'QV-01', 'Must', 'partial', { impl: ['i'] }),
    row('C', 'QV-01', 'Must', 'not_implemented'),
  ];
  const t = tierCounts(rows, { tasks: [{ status: 'blocked_x' }] });
  assert.equal(t.T1.count, 2);
  assert.match(t.T1.label, /any impl link \(may include manifests\/config\)/);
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
    const openOnly = evaluateMaturity([{ level: 'L1', name: 'n', criteria: [{ text: 'a', paths: ['present'] }], open: [{ text: 'approval' }] }], root);
    assert.equal(openOnly[0].status, 'PARTIAL', 'an open item blocks COMPLETE');
    const full = evaluateMaturity([{ level: 'L0', name: 'n', criteria: [{ text: 'a', paths: ['present'] }], open: [] }], root);
    assert.equal(full[0].status, 'COMPLETE');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('specTitle extracts the title and throws when the heading does not match', () => {
  assert.equal(specTitle('# QV-05 — Ballot Protocol (user-facing)\n', 'docs/05-ballot-protocol.md'), 'Ballot Protocol (user-facing)');
  assert.throws(() => specTitle('Intro text\n', 'docs/99-x.md'), /no level-1 heading/);
  assert.throws(() => specTitle('# Some other title\n', 'docs/99-x.md'), /does not match/);
});

test('renderCompletionMatrix is deterministic; lane totals sum to the row count', () => {
  const rows = [
    row('QV-01-REQ-001', 'QV-01', 'Must', 'partial', { impl: ['i'] }),
    row('QV-05-REQ-001', 'QV-05', 'Must', 'not_implemented'),
  ];
  const inputs = {
    rows,
    specs: [
      { spec: 'QV-01', file: 'docs/01-capability-map.md', title: 'Capability Map' },
      { spec: 'QV-05', file: 'docs/05-ballot-protocol.md', title: 'Ballot Protocol' },
    ],
    matrixSha256: 'abc',
    runState: { tasks: [] },
    runStateSha256: 'def',
    maturity: [],
    knownOverclaims: [],
  };
  const a = renderCompletionMatrix(inputs);
  assert.equal(a, renderCompletionMatrix(inputs));
  assert.match(a, /\| APPLICATION \| 1 \|/);
  assert.match(a, /\| PROTOCOL \| 1 \|/);
  assert.match(a, /Unknown priority/);
});

test('lane sensitivity is computed, not hard-coded: flipping a spec changes the reported percentages', () => {
  const rows = [
    row('QV-01-REQ-001', 'QV-01', 'Must', 'implemented_tested', { covered: true, impl: ['i'], tests: ['t'] }),
    row('QV-01-REQ-002', 'QV-01', 'Must', 'partial', { impl: ['i'] }),
    row('QV-05-REQ-001', 'QV-05', 'Must', 'implemented_tested', { covered: true, impl: ['i'], tests: ['t'] }),
    row('QV-05-REQ-002', 'QV-05', 'Must', 'not_implemented'),
    row('QV-01-REQ-003', 'QV-01', 'Must', 'not_implemented'),
  ];
  const inputs = {
    rows,
    specs: [
      { spec: 'QV-01', file: 'docs/01-capability-map.md', title: 'Capability Map' },
      { spec: 'QV-05', file: 'docs/05-ballot-protocol.md', title: 'Ballot Protocol' },
    ],
    matrixSha256: 'a',
    runState: { tasks: [] },
    runStateSha256: 'b',
    maturity: [],
    knownOverclaims: [],
  };
  const out = renderCompletionMatrix(inputs);
  // Before: APPLICATION 1/3 = 33%, PROTOCOL 1/2 = 50%. Flip QV-05 to APPLICATION: PROTOCOL has no rows (n/a),
  // APPLICATION 2/5 = 40%.
  assert.match(out, /QV-05 to APPLICATION: PROTOCOL covered n\/a \(was 50%\); APPLICATION covered 40% \(was 33%\)/);
});

test('known overclaim is reported as reported and adjusted, and an unknown id throws', () => {
  const rows = [row('QV-07-REQ-021', 'QV-07', 'Should', 'implemented_tested', { covered: true, impl: ['i'], tests: ['t'] })];
  const base = {
    rows,
    specs: [{ spec: 'QV-07', file: 'docs/07-threat-model-security.md', title: 'Threat Model' }],
    matrixSha256: 'a',
    runState: { tasks: [] },
    runStateSha256: 'b',
    maturity: [],
  };
  const out = renderCompletionMatrix({ ...base, knownOverclaims: [{ id: 'QV-07-REQ-021', reason: 'r', cite: 'c' }] });
  assert.match(out, /Known data caveats/);
  assert.match(out, /QV-07-REQ-021/);
  assert.throws(() => renderCompletionMatrix({ ...base, knownOverclaims: [{ id: 'QV-99-REQ-001', reason: 'r', cite: 'c' }] }), /QV-99-REQ-001/);
});

test('KNOWN_OVERCLAIMS and TIER_CITES anchors still exist in the repository (drift guard)', () => {
  const cited = [
    ...KNOWN_OVERCLAIMS.map((o) => o.cite),
    ...TIER_CITES,
    ...MATURITY.flatMap((l) => l.open.map((o) => o.cite)).filter(Boolean),
  ];
  for (const c of cited) {
    const lines = readFileSync(join(REPO, c.file), 'utf8').split(/\r?\n/);
    assert.ok(lines[c.line - 1]?.includes(c.quote), `${c.file}:${c.line} no longer contains ${JSON.stringify(c.quote)}`);
  }
});

test('--check exits 1 on a stale doc and 0 after --write; CLI exit 2 on bad usage and bad root', () => {
  const root = fixtureRoot();
  try {
    assert.equal(runCli(['--root', root, '--check']).status, 1, 'missing doc is stale');
    assert.equal(runCli(['--root', root, '--write']).status, 0);
    assert.equal(runCli(['--root', root, '--check']).status, 0);
    appendFileSync(join(root, 'docs', 'engineering', 'COMPLETION-MATRIX.md'), '\nstale\n');
    assert.equal(runCli(['--root', root, '--check']).status, 1, 'edited doc is stale');
    assert.equal(runCli(['--bogus']).status, 2);
    assert.equal(runCli(['--root', join(root, 'nope'), '--check']).status, 2);
    assert.equal(runCli(['--root', root]).status, 0, 'default mode prints to stdout');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('buildCompletionMatrix on the repository: committed doc is current (renderer and build guards enforce 730)', () => {
  const { markdown, totals } = buildCompletionMatrix(REPO);
  assert.equal(totals.APPLICATION + totals.PROTOCOL, JSON.parse(readFileSync(join(REPO, 'trace', 'matrix.json'), 'utf8')).requirements.length);
  const committed = readFileSync(join(REPO, 'docs', 'engineering', 'COMPLETION-MATRIX.md'), 'utf8');
  assert.equal(committed, markdown);
});
