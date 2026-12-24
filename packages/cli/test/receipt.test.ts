import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { receiptToJson, signPromise, signCheckpoint } from '@quietvote/board';
import { bytesToHex } from '@quietvote/crypto';
import { LOGK, qv, spawnQv, tmp, writeJson } from './helpers.ts';

test('verify-receipt distinguishes a signed promise from inclusion and binds external anchors', async () => {
  const dir = tmp();
  try {
    const origin = 'quietvote/v1/abcdefghijklmnopqrstuvwxyz';
    const hash = new Uint8Array(32).fill(7);
    const signed = signPromise(LOGK.secretKey, origin, 0, hash, 1800000000);
    signed.inclusion = { treeSize: 1, path: [], checkpointNote: signCheckpoint(origin, 1, hash, LOGK.secretKey, LOGK.publicKey) };
    const receipt = receiptToJson(signed);
    const path = writeJson(dir, 'receipt.json', receipt);
    const leaf = Buffer.from(receipt.leaf_hash, 'base64').toString('hex');
    const args = ['verify-receipt', path, '--log-key', bytesToHex(LOGK.publicKey), '--origin', receipt.origin, '--leaf-hash', leaf, '--json'];
    const good = await qv(args);
    assert.equal(good.code, 0, good.err);
    assert.equal(JSON.parse(good.out).inclusion, 'VERIFIED');
    assert.equal(spawnQv(args).code, 0);
    for (const [flag, bad] of [['--log-key', '11'.repeat(32)], ['--origin', 'quietvote/v1/wrong'], ['--leaf-hash', '22'.repeat(32)]]) {
      const changed = [...args]; changed[changed.indexOf(flag!) + 1] = bad!;
      assert.equal((await qv(changed)).code, 1);
    }
    const invalidProof = structuredClone(receipt);
    invalidProof.inclusion!.path = [Buffer.alloc(32).toString('base64')];
    writeJson(dir, 'receipt.json', invalidProof);
    assert.equal((await qv(args)).code, 1);
    const promise = signPromise(LOGK.secretKey, receipt.origin, receipt.seq, Buffer.from(leaf, 'hex'), receipt.sequenced_at);
    writeJson(dir, 'receipt.json', receiptToJson(promise));
    const pending = await qv(args);
    assert.equal(pending.code, 3, pending.err);
    assert.equal(JSON.parse(pending.out).inclusion, 'INCOMPLETE');
    const mutated = receiptToJson(promise); mutated.promise_sig = Buffer.alloc(64).toString('base64');
    writeJson(dir, 'receipt.json', mutated);
    assert.equal((await qv(args)).code, 1);
    writeJson(dir, 'receipt.json', null);
    assert.equal((await qv(args)).code, 4);
    assert.equal((await qv(['verify-receipt', path])).code, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('verify-receipt prints the promise and the inclusion separately: unsigned junk cannot unmake a signed promise', async () => {
  const dir = tmp();
  try {
    const origin = 'quietvote/v1/abcdefghijklmnopqrstuvwxyz', hash = new Uint8Array(32).fill(7);
    const wire = receiptToJson(signPromise(LOGK.secretKey, origin, 0, hash, 1800000000));
    const note = signCheckpoint(origin, 1, hash, LOGK.secretKey, LOGK.publicKey);
    const run = async (value: unknown, leaf = bytesToHex(hash)) => {
      const args = ['verify-receipt', writeJson(dir, 'receipt.json', value), '--log-key', bytesToHex(LOGK.publicKey), '--origin', origin, '--leaf-hash', leaf];
      const json = await qv([...args, '--json']), text = await qv(args);
      assert.equal(text.code, json.code, text.err);
      const { promise, inclusion } = JSON.parse(json.out);
      assert.match(text.out, new RegExp(`^RECEIPT PROMISE: ${promise}\\nRECEIPT INCLUSION: ${inclusion}\\n`));
      return [json.code, promise, inclusion];
    };
    const good = { tree_size: 1, path: [], checkpoint_note: note };
    assert.deepEqual(await run({ ...wire, inclusion: good }), [0, 'VERIFIED', 'VERIFIED']);
    assert.deepEqual(await run({ ...wire, note: 'x' }), [3, 'VERIFIED', 'INCOMPLETE']);
    const junk = ['junk', {}, { ...good, path: 7 }, { ...good, path: [wire.leaf_hash] }, { ...good, checkpoint_note: 'junk' }, { ...good, tree_size: 2 }];
    for (const inclusion of junk) assert.deepEqual(await run({ ...wire, inclusion }), [1, 'VERIFIED', 'FAILED'], JSON.stringify(inclusion));
    assert.deepEqual(await run({ ...wire, inclusion: good }, '22'.repeat(32)), [1, 'FAILED', 'FAILED']);
    assert.deepEqual(await run({ ...wire, promise_sig: Buffer.alloc(64).toString('base64') }), [1, 'FAILED', 'FAILED']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
