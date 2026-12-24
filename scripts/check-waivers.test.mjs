// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-24-REQ-006 QV-24-REQ-010
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkEvidenceBundle, DIRS } from './check-evidence-bundle.mjs';
import { checkWaivers } from './check-waivers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const requirements = new Set(['QV-99-REQ-001']);
const today = new Date('1999-01-01T12:00:00Z');
const waiver = (over = {}) => ({
  id: 'QV-WVR-1999-001', requirement: 'QV-99-REQ-001', reason: 'fixture', risk: 'fixture', compensatingControls: ['fixture'],
  approvedBy: ['fixture person A', 'fixture person B'], expires: '1999-02-01', releaseScope: 'fixture', ...over,
});
const findings = (entry, extra) => checkWaivers(JSON.stringify([entry]), { requirements, today, ...extra }).findings;

test('the repository waiver list, absent or empty, passes', () => {
  const r = spawnSync(process.execPath, [join(here, 'check-waivers.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /not checked: approver identity/);
  assert.deepEqual(checkWaivers('[]', { requirements, today }), { waivers: 0, findings: [] });
});

test('format, two approvers, expiry, 90 days and release notes are enforced', () => {
  assert.deepEqual(findings(waiver()), []);
  for (const [over, pattern] of [
    [{ approvedBy: ['a'] }, /two different/], [{ approvedBy: ['a', 'A'] }, /two different/], [{ approvedBy: ['a', 'TBD'] }, /two different/],
    [{ expires: '1998-12-31' }, /expired/], [{ expires: '1999-06-01' }, /90 days/], [{ expires: '1999-02-30' }, /YYYY-MM-DD/],
    [{ requirement: 'QV-99-REQ-002' }, /not a defined/], [{ compensatingControls: [] }, /compensatingControls/], [{ extra: 1 }, /unknown field/],
    [{ id: 'W1' }, /QV-WVR/],
  ]) assert.match(findings(waiver(over)).join('\n'), pattern, JSON.stringify(over));
  assert.match(findings(waiver(), { releaseNotes: 'none' })[0], /release notes/);
  assert.deepEqual(findings(waiver(), { releaseNotes: 'Waivers: QV-WVR-1999-001' }), []);
  assert.equal(checkWaivers('- id: x', { requirements, today }).findings.length, 1);
});

test('an evidence bundle needs every item, matching artifact hashes and signature presence', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'qv-evd-')), 'v0.0.1');
  for (const name of DIRS) { mkdirSync(join(dir, name), { recursive: true }); writeFileSync(join(dir, name, 'f'), 'x'); }
  const manifest = {
    release: 'v0.0.1', commit: 'a'.repeat(40), created: '1999-01-01T00:00:00Z', gates: {}, signatures: [{ keyId: 'fixture', sig: 'fixture' }],
    artifacts: [{ id: 'QV-EVD-v0.0.1-REPRO-01', kind: 'repro', path: 'repro/f', sha256: createHash('sha256').update('x').digest('hex'), covers: [] }],
  };
  for (const [name, text] of [['manifest.json', JSON.stringify(manifest)], ['rtm.json', '{}'], ['waivers.yaml', '[]'], ['claims-lint.log', 'ok'], ['known-bad-versions.json', '[]']]) writeFileSync(join(dir, name), text);
  const check = () => checkEvidenceBundle(dir, { requirements, today }).findings;
  assert.deepEqual(check(), []);
  writeFileSync(join(dir, 'repro/f'), 'y');
  assert.match(check().join(), /hash mismatch/);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, signatures: [], artifacts: [{ ...manifest.artifacts[0], path: '../x' }] }));
  assert.match(check().join(), /signatures are missing.*invalid_evidence_path/);
  rmSync(join(dir, 'drills'), { recursive: true });
  assert.match(check().join(), /drills\/: missing/);
  assert.equal(spawnSync(process.execPath, [join(here, 'check-evidence-bundle.mjs')]).status, 2);
});
