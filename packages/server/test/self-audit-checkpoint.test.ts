// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-18-REQ-054
import test from 'node:test';
import assert from 'node:assert/strict';
import { MerkleTree, buildEntry, hashLeaf, signCheckpoint } from '@quietvote/board';
import { ed25519Keypair, utf8 } from '@quietvote/crypto';
import { auditLog, selfAuditWork } from '../src/admin.ts';
import type { ElectionRuntime } from '../src/election.ts';
import type { JobCtl } from '../src/jobs.ts';
import { open as unseal } from '../src/kek.ts';
import { World } from './helpers/world.ts';

function auditFixture() {
  const origin = 'quietvote/v1/aaaaaaaaaaaaaaaaaaaaaaaaaa';
  const author = ed25519Keypair(new Uint8Array(32).fill(1));
  const logKey = ed25519Keypair(new Uint8Array(32).fill(2));
  const entry = buildEntry({ origin, type: 'notice', secretKey: author.secretKey, publicKey: author.publicKey,
    nonce: new Uint8Array(16), createdAt: 1_800_000_000, body: utf8('{}') });
  const stored = { headerBytes: entry.headerBytes, body: entry.body, leafHash: hashLeaf(entry.headerBytes) };
  const tree = new MerkleTree();
  const checkpoints: { size: number; root: Uint8Array; note: string }[] = [];
  const rt = {
    origin, logPk: logKey.publicKey,
    log: { get size() { return tree.size; }, root: (size?: number) => tree.root(size) },
    edb: { store: { getEntry: (index: number) => index < tree.size ? stored : undefined, listCheckpoints: () => [...checkpoints] } },
  } as unknown as ElectionRuntime;
  const append = (): void => { tree.appendLeaf(entry.headerBytes); };
  const checkpoint = (conflicting: boolean): void => {
    const root = tree.root();
    const signedRoot = new Uint8Array(root);
    if (conflicting) signedRoot[0] = signedRoot[0]! ^ 1;
    checkpoints.push({ size: tree.size, root, note: signCheckpoint(origin, tree.size, signedRoot, logKey.secretKey, logKey.publicKey) });
  };
  return { rt, append, checkpoint };
}

for (const duringYield of [false, true]) {
  test(`self-audit binds the signed checkpoint root to storage ${duringYield ? 'after yielding to new appends' : 'within its snapshot'}`, async () => {
    for (const conflicting of [false, true]) {
      const fixture = auditFixture();
      const count = duringYield ? 512 : 1;
      for (let index = 0; index < count; index++) fixture.append();
      if (!duringYield) fixture.checkpoint(conflicting);
      let yields = 0;
      const ctl: JobCtl = {
        signal: new AbortController().signal, jobId: 'checkpoint-root-test', progress() {},
        async tick() { yields++; fixture.append(); fixture.checkpoint(conflicting); },
      };
      const result = await auditLog(fixture.rt, ctl);
      assert.equal(yields, duringYield ? 1 : 0);
      assert.equal(result.tree_size, count, 'the audit retains its original snapshot size');
      assert.equal(result.checkpoints_checked, 1);
      assert.equal(result.ok, !conflicting, 'a valid log signature cannot replace the root-to-tree binding');
      assert.deepEqual(result.failures.map((failure) => failure.rule), conflicting ? ['CHECKPOINT_ROOT'] : []);
    }
  });
}

test('self-audit quarantines a signed checkpoint-root mismatch and keeps the refusal after repair/restart', async () => {
  const w = new World({ seed: 'self-audit-signed-root', n: 3, t: 2, voters: 0, witnessQuorum: 0, server: { retentionSweepMs: 0 } });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.publishManifest();
    const rt = (await w.server.pool.get(w.electionId))!;
    const cp = rt.edb.store.latestCheckpoint()!;
    const row = w.server.env.control.election(w.electionId)!;
    const dek = unseal(w.server.env.kek.unsafeExport(), row.dek_wrapped!, `dek:${w.electionId}`);
    const logKey = unseal(dek, rt.edb.row().log_sk_enc!, 'log_sk');
    let conflictingNote: string;
    try {
      const root = new Uint8Array(cp.root);
      root[0] = root[0]! ^ 1;
      conflictingNote = signCheckpoint(rt.origin, cp.size, root, logKey, rt.logPk);
    } finally { dek.fill(0); logKey.fill(0); }
    assert.equal((await auditLog(rt)).ok, true);
    rt.edb.db.prepare('UPDATE checkpoint SET note_text=? WHERE tree_size=?').run(conflictingNote, cp.size);
    const ctl: JobCtl = { signal: new AbortController().signal, jobId: 'checkpoint-root-test', progress() {}, async tick() {} };
    const outcome = await selfAuditWork(w.server.env, rt, ctl);
    const result = outcome.result as { ok: boolean; quarantined?: boolean; failures: { rule: string }[] };
    assert.equal(result.ok, false);
    assert.equal(result.quarantined, true);
    assert.deepEqual(result.failures.map((failure) => failure.rule), ['CHECKPOINT_ROOT']);
    assert.throws(() => rt.assertHealthy(), { code: 'QUARANTINED' });
    assert.equal(rt.inUse, 0);
    rt.edb.db.prepare('UPDATE checkpoint SET note_text=? WHERE tree_size=?').run(cp.note, cp.size);
    await w.server.stop();
    await w.start();
    const reopened = (await w.server.pool.get(w.electionId))!;
    assert.equal(JSON.parse(reopened.forcedQuarantine!).code, 'SELF_AUDIT_MISMATCH');
    assert.throws(() => reopened.assertHealthy(), { code: 'QUARANTINED' });
  } finally { await w.stop(); }
});
