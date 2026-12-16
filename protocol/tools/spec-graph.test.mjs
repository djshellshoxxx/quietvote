// Tests for spec-graph.mjs (node:test, no dependencies).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PR71_HEAD,
  parseSpecIndex,
  parseDeps,
  findSccCycles,
  analyzeTree,
  compareTrees,
  toMermaid,
} from './spec-graph.mjs';

// Wrap bare rows in a Specification map section, as the real index has.
const MAP_HEAD = '## Specification map\n| ID | Document | Scope | Depends on | Status |\n|---|---|---|---|---|\n';
const IDX = (rows) => MAP_HEAD + rows;

const SAMPLE = `| ID | Document | Scope | Depends on | Status |
|---|---|---|---|---|
| QV-00 | [Charter](00-charter.md) | Mission | — | Draft |
| QV-01 | [Map](01-map.md) | Modules | QV-00 | Draft |
| QV-02 | [Reqs](02-reqs.md) | Reqs | QV-00, QV-01 | Draft |
| QV-03 | [Gov](03-gov.md) | Gov | QV-01–QV-02 | Draft |
| QV-15 | [Log](decision-log.md) | Log | All | Active |
`;

test('parseDeps handles none, single, comma list, en-dash range and All', () => {
  assert.deepEqual(parseDeps('—'), { ids: [], wildcard: false, unparsed: [] });
  assert.deepEqual(parseDeps('QV-00').ids, ['QV-00']);
  assert.deepEqual(parseDeps('QV-00, QV-02').ids, ['QV-00', 'QV-02']);
  assert.deepEqual(parseDeps('QV-01–QV-03').ids, ['QV-01', 'QV-02', 'QV-03']);
  assert.deepEqual(parseDeps('QV-03–QV-04, QV-16–QV-17').ids, ['QV-03', 'QV-04', 'QV-16', 'QV-17']);
  assert.equal(parseDeps('All').wildcard, true);
  assert.deepEqual(parseDeps('QV-01 and something').unparsed, ['QV-01 and something']);
});

test('parseSpecIndex reads only QV rows and extracts the linked file name', () => {
  const rows = parseSpecIndex(IDX(SAMPLE));
  assert.deepEqual(rows.map((r) => r.id), ['QV-00', 'QV-01', 'QV-02', 'QV-03', 'QV-15']);
  assert.equal(rows[1].doc, '01-map.md');
  assert.equal(rows[1].status, 'Draft');
  assert.equal(rows[0].depsRaw, '—');
});

test('analyzeTree reports missing nodes, wildcards and no false cycle for a DAG', () => {
  const rows = parseSpecIndex(IDX(SAMPLE + '| QV-04 | [X](04.md) | X | QV-99 | Draft |\n'));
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
  const rows = parseSpecIndex(IDX([
    '| QV-05 | [b](05.md) | b | QV-16 | Draft |',
    '| QV-16 | [c](16.md) | c | QV-05–QV-06 | Draft |',
    '| QV-06 | [d](06.md) | d | — | Draft |',
  ].join('\n')));
  const r = analyzeTree(rows);
  assert.equal(r.cycles.length, 1);
  assert.deepEqual([...r.cycles[0]].sort(), ['QV-05', 'QV-16']);
});

test('compareTrees finds shared IDs with different document files and dependency diffs', () => {
  const a = analyzeTree(parseSpecIndex(IDX('| QV-16 | [x](15-x.md) | x | QV-03 | Draft |\n| QV-03 | [g](03.md) | g | — | Draft |')));
  const b = analyzeTree(parseSpecIndex(IDX('| QV-16 | [y](16-y.md) | y | QV-03, QV-04 | Draft |\n| QV-03 | [g](03.md) | g | — | Draft |\n| QV-04 | [e](04.md) | e | — | Draft |')));
  const c = compareTrees(a, b);
  assert.deepEqual(c.sharedIds, ['QV-03', 'QV-16']);
  assert.deepEqual(c.docFileMismatch, [{ id: 'QV-16', main: '15-x.md', pr71: '16-y.md' }]);
  assert.deepEqual(c.dependencyDiffs, [{ id: 'QV-16', onlyMain: [], onlyPr71: ['QV-04'] }]);
  assert.deepEqual(c.onlyPr71, ['QV-04']);
});

test('toMermaid emits one edge per dependency and skips wildcard edges', () => {
  const r = analyzeTree(parseSpecIndex(IDX(SAMPLE)));
  const m = toMermaid(r, 'main');
  assert.match(m, /^graph LR/);
  assert.match(m, /QV_01 --> QV_00/);
  assert.match(m, /QV_03 --> QV_02/);
  assert.match(m, /QV_00\["QV-00"\]/);
  assert.doesNotMatch(m, /QV_15 -->/);
});

test('toMermaid highlights members of a cycle', () => {
  const r = analyzeTree(parseSpecIndex(IDX([
    '| QV-05 | [b](05.md) | b | QV-16 | Draft |',
    '| QV-16 | [c](16.md) | c | QV-05 | Draft |',
  ].join('\n'))));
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

// Golden: the real trees. Main has exactly one cycle; PR #71 (git object) has none.
// Skipped when the PR #71 object is not present in this clone.
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const hasPr71 = spawnSync('git', ['cat-file', '-e', `${PR71_HEAD}:docs/SPEC-INDEX.md`], { cwd: REPO }).status === 0;
test('golden: main has one cycle (QV-05, QV-06, QV-08, QV-09, QV-16), PR #71 has none', { skip: !hasPr71 && 'PR #71 object not in clone' }, () => {
  const main = analyzeTree(parseSpecIndex(readFileSync(resolve(REPO, 'docs', 'SPEC-INDEX.md'), 'utf8')));
  assert.deepEqual(main.cycles, [['QV-05', 'QV-06', 'QV-08', 'QV-09', 'QV-16']]);
  const pr71 = analyzeTree(parseSpecIndex(execFileSync('git', ['show', `${PR71_HEAD}:docs/SPEC-INDEX.md`], { cwd: REPO, encoding: 'utf8' })));
  assert.deepEqual(pr71.cycles, []);
  assert.equal(pr71.missingNodes.length, 0);
});

// CLI: --strict exits 1 on a cycle, 0 without it. Uses the repo's own index for both
// trees so the test needs no temp files and no git object.
const CLI = resolve(REPO, 'protocol', 'tools', 'spec-graph.mjs');
const MAIN_IDX = resolve(REPO, 'docs', 'SPEC-INDEX.md');
test('CLI --strict exits 1 when a tree has a cycle, 0 without --strict', () => {
  const args = ['--main-file', MAIN_IDX, '--pr71-file', MAIN_IDX];
  const lax = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  assert.equal(lax.status, 0);
  const strict = spawnSync(process.execPath, [CLI, ...args, '--strict'], { encoding: 'utf8' });
  assert.equal(strict.status, 1);
});

test('CLI rejects a flag with a missing value with exit 2', () => {
  const r = spawnSync(process.execPath, [CLI, '--main-file'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--main-file requires a value/);
});
