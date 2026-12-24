// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-33-REQ-007 QV-27-REQ-013 QV-33-REQ-008
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkAdvisories, checkAdvisory, FIELDS } from './check-advisories.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ID = 'QV-SA-1999-001';
const TODAY = new Date('1999-03-01T00:00:00Z');
const TEMPLATE = readFileSync(join(ROOT, 'docs/templates/ADVISORY-TEMPLATE.md'), 'utf8');

function filled(over = {}) {
  const values = {
    Severity: 'High (fixture)', CVE: 'none: fixture', Published: '1999-02-20', Reported: '1999-02-01', 'Fixed versions': '0.0.2',
    'Post-mortem': 'due 1999-03-10', ...over,
  };
  return TEMPLATE.replace('[FILL: QV-SA-YYYY-NNN] — [FILL: short title]', `${ID} — fixture`)
    .replace(/\*\*([^*\n]+?):\*\*[ \t]*\[FILL[^\]]*\]/g, (_, label) => `**${label}:** ${values[label] ?? 'fixture text'}`)
    .replace(/\[FILL\]/g, 'no action');
}

function repo({ advisory = filled(), signature = true, testName = `regression ${ID}`, row = ID } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'qv-adv-'));
  for (const dir of ['advisories', 'packages/x/test', 'trace']) mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, 'advisories', `${ID}.md`), advisory);
  if (signature) writeFileSync(join(root, 'advisories', `${ID}.md.minisig`), 'external');
  writeFileSync(join(root, 'packages/x/test/a.test.ts'), `// ${ID}\ntest('${testName}', () => {});\n`);
  writeFileSync(join(root, 'trace/links.json'), JSON.stringify({ requirements: { 'QV-33-REQ-008': { note: row } } }));
  return root;
}

test('the template carries every mandatory field and is rejected unfilled', () => {
  for (const field of [...FIELDS, 'Post-mortem']) assert.ok(TEMPLATE.includes(`**${field}:**`), field);
  assert.ok(checkAdvisory(ID, TEMPLATE, TODAY).findings.includes('unfilled template value'));
});

test('a complete signed, tested and traced advisory passes; zero advisories passes', () => {
  assert.deepEqual(checkAdvisories(repo(), TODAY), { advisories: 1, findings: [] });
  assert.deepEqual(checkAdvisories(mkdtempSync(join(tmpdir(), 'qv-adv-')), TODAY), { advisories: 0, findings: [] });
});

test('missing fields, roles, dates, post-mortem and signature are reported', () => {
  const has = (result, pattern) => assert.ok(result.findings.some(f => pattern.test(f)), `${pattern}: ${result.findings}`);
  has(checkAdvisory(ID, filled().replace(/- \*\*Detection:\*\*.*\n/, ''), TODAY), /field: Detection/);
  has(checkAdvisory(ID, filled().replace(/ {2}- Trustees:.*\n/, ''), TODAY), /lacks: Trustees/);
  has(checkAdvisory(ID, filled({ Published: '1999-02-30' }), TODAY), /Published is not a date/);
  has(checkAdvisory(ID, filled({ 'Post-mortem': 'not required' }), TODAY), /needs a post-mortem/);
  has(checkAdvisory(ID, filled({ 'Post-mortem': 'due 1999-06-01' }), TODAY), /within 30 days/);
  has(checkAdvisory(ID, filled({ 'Post-mortem': 'due 1999-03-10' }), new Date('1999-04-01T00:00:00Z')), /overdue/);
  assert.deepEqual(checkAdvisory(ID, filled({ Severity: 'Low (fixture)', 'Post-mortem': 'not required' }), TODAY).findings, []);
  has(checkAdvisories(repo({ signature: false }), TODAY), /no detached signature/);
});

test('negative fixture: a fixed advisory without a named test or trace row fails, and the CLI exits 1', () => {
  const root = repo({ testName: 'unrelated', row: 'nothing' });
  assert.deepEqual(checkAdvisories(root, TODAY).findings, [
    `${ID}: no test name contains the advisory id`, `${ID}: no trace/links.json row mentions the advisory id`,
  ]);
  const run = spawnSync(process.execPath, [join(ROOT, 'scripts/check-advisories.mjs'), '--root', root], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(checkAdvisories(repo({ advisory: filled({ 'Fixed versions': 'none: not fixed yet' }), testName: 'x', row: 'x' }), TODAY).findings, []);
});
