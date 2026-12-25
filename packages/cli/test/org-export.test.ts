// @verifies QV-12-REQ-002 (export half only)
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bytesToHex, sha256 } from '@quietvote/crypto';
import { fullElection } from '../../server/test/helpers/full.ts';
import { qv, writePrivateJson } from './helpers.ts';

test('org export writes hashed files once, resumes, never overwrites and marks drafts incomplete', { timeout: 120_000 }, async () => {
  const w = await fullElection('cli-org-export');
  w.clock = Date.now();
  try {
    const draft = await w.signed('POST', `/api/v1/orgs/${w.orgId}/elections`, { title: 'Draft only' }, w.owner, w.idemKey());
    assert.equal(draft.status, 201, draft.text);
    const key = writePrivateJson(w.dir, 'org-owner.key', { format: 'qv-voter-key/v1',
      public_key: bytesToHex(w.owner.publicKey), seed: bytesToHex(w.owner.secretKey) });
    const dir = join(w.dir, 'org-export');
    const run = () => qv(['online', 'org-export', '--server', w.base, '--audience', w.audience, '--key', key, '--org', w.orgId, '--out', dir], { rng: w.rng });
    const first = await run();
    assert.equal(first.code, 3, first.out + first.err);
    assert.deepEqual(JSON.parse(first.out).not_exportable, [draft.json.election_id]);
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.complete, false);
    assert.deepEqual(manifest.files.map((f: { path: string }) => f.path).sort(),
      [`elections/${w.electionId}.json`, `elections/${w.electionId}.qvb`, 'org.json']);
    for (const f of manifest.files) assert.equal(bytesToHex(sha256(readFileSync(join(dir, f.path)))), f.sha256);
    const all = manifest.files.map((f: { path: string }) => readFileSync(join(dir, f.path), 'latin1')).join('');
    assert.ok(!all.includes(bytesToHex(w.owner.secretKey)), 'no operator or owner secret is written');

    // a finished directory is only re-hashed; a changed file fails and nothing is rewritten
    assert.equal((await run()).code, 3);
    const archive = join(dir, `elections/${w.electionId}.qvb`), saved = readFileSync(archive);
    writeFileSync(archive, 'damaged');
    assert.equal((await run()).code, 1);
    assert.equal(readFileSync(archive, 'utf8'), 'damaged');
    writeFileSync(archive, saved);

    // interrupted before the manifest and sidecar: the existing archive is kept and matched to the server record
    unlinkSync(join(dir, 'manifest.json'));
    unlinkSync(join(dir, `elections/${w.electionId}.json`));
    const resumed = await run();
    assert.equal(resumed.code, 3, resumed.out + resumed.err);
    assert.deepEqual(readFileSync(archive), saved);
    assert.ok(existsSync(join(dir, 'manifest.json')));
    assert.equal(readdirSync(join(dir, 'elections')).length, 2);

    // damaged archive during resume is refused, not replaced
    unlinkSync(join(dir, 'manifest.json'));
    writeFileSync(archive, 'damaged');
    assert.equal((await run()).code, 1);
    assert.equal(existsSync(join(dir, 'manifest.json')), false);
    assert.equal(readFileSync(archive, 'utf8'), 'damaged');
  } finally { await w.stop(); }
});
