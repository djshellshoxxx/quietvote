// Tests for spec-graph.mjs (node:test, no dependencies).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSpecIndex,
  parseDeps,
  findSccCycles,
  analyzeTree,
  compareTrees,
  toMermaid,
} from './spec-graph.mjs';

const SAMPLE = `# Index

| ID | Document | Scope | Depends on | Status |
|---|---|---|---|---|
| QV-00 | [Charter](00-charter.md) | Mission | — | Draft |
| QV-01 | [Map](01-map.md) | Modules | QV-00 | Draft |
| QV-02 | [Reqs](02-reqs.md) | Reqs | QV-00, QV-01 | Draft |
| QV-03 | [Gov](03-gov.md) | Gov | QV-01–QV-02 | Draft |
| QV-15 | [Log](decision-log.md) | Log | All | Active |
`;

test('parseDeps handles none, single, comma list, en-dash range and All', () => {
  assert.deepEqual(parseDeps('—', ['QV-00']), { ids: [], wildcard: false, unparsed: [] });
  assert.deepEqual(parseDeps('QV-00', []).ids, ['QV-00']);
  assert.deepEqual(parseDeps('QV-00, QV-02', []).ids, ['QV-00', 'QV-02']);
  assert.deepEqual(parseDeps('QV-01–QV-03', []).ids, ['QV-01', 'QV-02', 'QV-03']);
  assert.deepEqual(parseDeps('QV-03–QV-04, QV-16–QV-17', []).ids, ['QV-03', 'QV-04', 'QV-16', 'QV-17']);
  assert.equal(parseDeps('All', []).wildcard, true);
  assert.deepEqual(parseDeps('QV-01 and something', []).unparsed, ['QV-01 and something']);
});

test('parseSpecIndex reads only QV rows and extracts the linked file name', () => {
  const rows = parseSpecIndex(SAMPLE);
  assert.deepEqual(rows.map((r) => r.id), ['QV-00', 'QV-01', 'QV-02', 'QV-03', 'QV-15']);
  assert.equal(rows[1].doc, '01-map.md');
  assert.equal(rows[1].status, 'Draft');
  assert.equal(rows[0].depsRaw, '—');
});

test('analyzeTree reports missing nodes, wildcards and no false cycle for a DAG', () => {
  const rows = parseSpecIndex(SAMPLE + '| QV-04 | [X](04.md) | X | QV-99 | Draft |\n');
  const r = analyzeTree(rows);
  assert.deepEqual(r.missingNodes, [{ from: 'QV-04', to: 'QV-99' }]);
  assert.deepEqual(r.wildcardNodes, ['QV-15']);
  assert.deepEqual(r.cycles, []);
  assert.equal(r.nodeCount, 6);
});

test('findSccCycles detects a two-node cycle and a self loop', () => {
  const g = new Map([
    ['A', ['B']],
    ['B', ['A']],
    ['C', ['C']],
    ['D', ['A']],
  ]);
  const cycles = findSccCycles(g);
  assert.deepEqual(cycles.map((c) => [...c].sort()), [['A', 'B'], ['C']]);
});

test('analyzeTree flags a cycle created by a range that includes its dependant', () => {
  const rows = parseSpecIndex([
    '| QV-05 | [b](05.md) | b | QV-16 | Draft |',
    '| QV-16 | [c](16.md) | c | QV-05–QV-06 | Draft |',
    '| QV-06 | [d](06.md) | d | — | Draft |',
  ].join('\n'));
  const r = analyzeTree(rows);
  assert.equal(r.cycles.length, 1);
  assert.deepEqual([...r.cycles[0]].sort(), ['QV-05', 'QV-16']);
});

test('compareTrees finds shared IDs with different document files and dependency diffs', () => {
  const a = analyzeTree(parseSpecIndex('| QV-16 | [x](15-x.md) | x | QV-03 | Draft |\n| QV-03 | [g](03.md) | g | — | Draft |'));
  const b = analyzeTree(parseSpecIndex('| QV-16 | [y](16-y.md) | y | QV-03, QV-04 | Draft |\n| QV-03 | [g](03.md) | g | — | Draft |\n| QV-04 | [e](04.md) | e | — | Draft |'));
  const c = compareTrees(a, b);
  assert.deepEqual(c.sharedIds, ['QV-03', 'QV-16']);
  assert.deepEqual(c.docFileMismatch, [{ id: 'QV-16', main: '15-x.md', pr71: '16-y.md' }]);
  assert.deepEqual(c.dependencyDiffs, [{ id: 'QV-16', onlyMain: [], onlyPr71: ['QV-04'] }]);
  assert.deepEqual(c.onlyPr71, ['QV-04']);
});

test('toMermaid emits one edge per dependency and skips wildcard edges', () => {
  const r = analyzeTree(parseSpecIndex(SAMPLE));
  const m = toMermaid(r, 'main');
  assert.match(m, /^graph LR/);
  assert.match(m, /QV_01 --> QV_00/);
  assert.match(m, /QV_03 --> QV_02/);
  assert.match(m, /QV_00\["QV-00"\]/);
  assert.doesNotMatch(m, /QV_15 -->/);
});

test('toMermaid highlights members of a cycle', () => {
  const r = analyzeTree(parseSpecIndex([
    '| QV-05 | [b](05.md) | b | QV-16 | Draft |',
    '| QV-16 | [c](16.md) | c | QV-05 | Draft |',
  ].join('\n')));
  const m = toMermaid(r, 'main');
  assert.match(m, /class QV_05,QV_16 cycle/);
});

test('parseDeps reports a reversed range as unparsed instead of dropping it', () => {
  const r = parseDeps('QV-03–QV-01');
  assert.deepEqual(r.ids, []);
  assert.deepEqual(r.unparsed, ['QV-03–QV-01']);
});

test('parseArgs throws when a flag is missing its value or is unknown', async () => {
  const { parseArgs } = await import('./spec-graph.mjs');
  assert.throws(() => parseArgs(['--pr71-file']), /requires a value/);
  assert.throws(() => parseArgs(['--mermaid']), /requires a value/);
  assert.throws(() => parseArgs(['--bogus']), /unknown argument/);
  assert.equal(parseArgs(['--strict']).strict, true);
});

test('parseSpecIndex reads only the Specification map section and rejects duplicate ids', () => {
  const doc = [
    '| QV-99 | [Other](x.md) | not a map row | — | Draft |',
    '## Specification map',
    '| ID | Document | Scope | Depends on | Status |',
    '|---|---|---|---|---|',
    '| QV-00 | [A](00.md) | a | — | Draft |',
    '## Exploratory ideas',
    '| QV-50 | [B](50.md) | outside | — | Draft |',
  ].join('\n');
  assert.deepEqual(parseSpecIndex(doc).map((r) => r.id), ['QV-00']);
  const dup = doc.replace('## Exploratory ideas', '| QV-00 | [C](c.md) | dup | — | Draft |\n## Exploratory ideas');
  assert.throws(() => parseSpecIndex(dup), /duplicate id QV-00/);
});
