// QV-18-REQ-027: a portable qv-equivocation/v1 file is checked offline against caller-pinned anchors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { MerkleTree, b64, signCheckpoint } from '@quietvote/board';
import { bytesToHex, sha256 } from '@quietvote/crypto';
import { COORD, LOGK, qv, tmp, utf8, writeJson } from './helpers.ts';

const ORIGIN = 'quietvote/v1/abcdefghijklmnopqrstuvwxyz';
const leaf = (s: string) => sha256(utf8(s));
const tree = (...names: string[]) => MerkleTree.fromLeafHashes(names.map(leaf));
const note = (t: MerkleTree, origin = ORIGIN) => signCheckpoint(origin, t.size, t.root(), LOGK.secretKey, LOGK.publicKey);
const anchors = ['--log-key', bytesToHex(LOGK.publicKey), '--origin', ORIGIN];

test('fork evidence verifies offline; unproven, unsupported and malformed evidence never passes', async () => {
  const dir = tmp();
  try {
    const run = async (value: unknown, extra: string[] = anchors) => {
      const r = await qv(['equivocation', 'verify', writeJson(dir, 'evidence.json', value), ...extra, '--json']);
      return { code: r.code, verdict: r.out ? JSON.parse(r.out).verdict as string : undefined };
    };
    const a = tree('a', 'b'), b = tree('a', 'c');
    const fork = { format: 'qv-equivocation/v1', kind: 'fork', notes: [note(a), note(b)] };
    assert.deepEqual(await run(fork), { code: 0, verdict: 'proven' });
    assert.deepEqual(await run({ ...fork, notes: [note(a), note(a)] }), { code: 1, verdict: 'not_proven' });
    assert.equal((await run(fork, ['--log-key', bytesToHex(COORD.publicKey), '--origin', ORIGIN])).code, 1);
    assert.equal((await run(fork, ['--log-key', bytesToHex(LOGK.publicKey), '--origin', 'quietvote/v1/other'])).code, 1);
    assert.equal((await run(fork, ['--origin', ORIGIN])).code, 2);

    // A consistency proof is not signed: anyone can attach a bad one to two honest tree heads.
    const small = tree('a', 'b'), big = tree('a', 'b', 'c');
    const pair = { format: 'qv-equivocation/v1', kind: 'inconsistent', notes: [note(small), note(big)] };
    const proof = (path: Uint8Array[]) => ({ old_size: 2, new_size: 3, path: path.map(b64) });
    assert.deepEqual(await run({ ...pair, proof: proof([leaf('junk')]) }), { code: 3, verdict: 'unattributable' });
    assert.deepEqual(await run({ ...pair, proof: proof(big.consistencyProof(2, 3)) }), { code: 1, verdict: 'not_proven' });
    assert.equal((await run(pair)).code, 4);

    for (const kind of ['rollback', 'missing_consistency', 'broken_promise', 'witness_conflict', 'novel']) {
      assert.deepEqual(await run({ ...fork, kind }), { code: 3, verdict: 'unsupported' }, kind);
    }
    assert.equal((await run({ ...fork, extra: 'x' })).code, 4);
    assert.equal((await run({ ...fork, format: 'qv-equivocation/v2' })).code, 4);
    assert.equal((await run({ ...fork, notes: [note(a)] })).code, 4);
    assert.equal((await run([])).code, 4);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
