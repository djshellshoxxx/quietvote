// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bytesToHex, sha256 } from '@quietvote/crypto';
import {
  ArchiveError,
  MemoryBoardStore,
  MerkleTree,
  TarError,
  assessMissingBallot,
  buildMissingBallotReport,
  readChecksummedArchive,
  readTarStrict,
  requestMessage,
  signCheckpoint,
  signPromise,
  signRequest,
  utf8,
  verifyConsistency,
  verifyInclusion,
  writeTar,
} from '../src/index.ts';
import { LOG, NOW, ORG, ORIGIN, POLICY, W1, W2, cosign, mk, newLog, seedBytes } from './helpers.ts';

function addPrelude(log: ReturnType<typeof newLog>['log']): void {
  for (const t of ['manifest', 'ceremony_start', 'joint_key', 'roll_commit', 'election_open'] as const) {
    const e = mk(t);
    const r = log.append(e.headerBytes, e.body);
    assert.ok(r.ok, t);
  }
}

function repairTarChecksum(buf: Uint8Array): Uint8Array {
  const out = buf.slice();
  out.fill(0x20, 148, 156);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += out[i]!;
  out.set(utf8(sum.toString(8).padStart(6, '0') + '\0 '), 148);
  return out;
}

// ---- 2a: log.ts ----

test('2a: attachCosignatures enforces quarantine and read-only and skips putCheckpoint when good.length === 0', () => {
  const { log, store } = newLog();
  addPrelude(log);
  const cp = log.checkpoint();
  assert.ok(cp.ok);
  const size = log.size;
  const c1 = cosign(cp.value, W1, 'w1');
  const c2 = cosign(cp.value, W2, 'w2');

  // Read-only rejection
  store.setReadOnly(true);
  const ro = log.attachCosignatures(size, [c1], POLICY);
  assert.ok(!ro.ok && ro.error.code === 'QV_BOARD_READ_ONLY', JSON.stringify(ro));
  store.setReadOnly(false);

  // Skip putCheckpoint when no valid new cosignature is accepted
  let writes = 0;
  const origPut = store.putCheckpoint.bind(store);
  store.putCheckpoint = (c) => {
    writes++;
    origPut(c);
  };
  const noop1 = log.attachCosignatures(size, [], POLICY);
  assert.ok(noop1.ok && !noop1.value.witnessed);
  assert.equal(writes, 0, 'empty cosignature list must not call putCheckpoint');

  const forged = cosign(cp.value, W2, 'w1'); // wrong key for name w1
  const noop2 = log.attachCosignatures(size, [forged], POLICY);
  assert.ok(noop2.ok && !noop2.value.witnessed);
  assert.equal(writes, 0, 'rejected cosignatures must not call putCheckpoint');

  // Valid new cosignature writes once; re-attaching same cosignature skips putCheckpoint
  const ok1 = log.attachCosignatures(size, [c1], POLICY);
  assert.ok(ok1.ok && !ok1.value.witnessed);
  assert.equal(writes, 1);

  const dup = log.attachCosignatures(size, [c1], POLICY);
  assert.ok(dup.ok && !dup.value.witnessed);
  assert.equal(writes, 1, 'already-present cosignature must not rewrite checkpoint');

  // Quarantine rejection
  const ahead = signCheckpoint(ORIGIN, size + 10, new Uint8Array(32), LOG.secretKey, LOG.publicKey);
  const obs = log.observeExternalCheckpoint(ahead);
  assert.ok(obs.ok && obs.value === 'quarantined');
  const q = log.attachCosignatures(size, [c2], POLICY);
  assert.ok(!q.ok && q.error.code === 'QV_BOARD_QUARANTINE', JSON.stringify(q));
  assert.equal(writes, 1);
});

test('2a: inclusionProofByLeaf returns err Result on out-of-range or non-integer size instead of throwing RangeError', () => {
  const { log } = newLog();
  addPrelude(log);
  const r0 = log.getReceipt(0);
  assert.ok(r0.ok);
  const lh = r0.value.leafHash;

  for (const badSize of [log.size + 1, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    let res;
    assert.doesNotThrow(() => {
      res = log.inclusionProofByLeaf(lh, badSize);
    }, `inclusionProofByLeaf threw for size=${String(badSize)}`);
    assert.ok(!res!.ok && res!.error.code === 'QV_BOARD_NOT_FOUND', `size=${String(badSize)}: ${JSON.stringify(res)}`);
  }

  // Control: valid sizes still work
  const okProof = log.inclusionProofByLeaf(lh, log.size);
  assert.ok(okProof.ok && okProof.value.seq === 0);
  const emptySize = log.inclusionProofByLeaf(lh, 0);
  assert.ok(!emptySize.ok && emptySize.error.code === 'QV_BOARD_NOT_FOUND');
});

test('2a: append validates body digest before returning duplicate: true', () => {
  const { log } = newLog();
  const entry = mk('manifest', ORG, 'manifest-body-1234');
  const first = log.append(entry.headerBytes, entry.body);
  assert.ok(first.ok && !first.value.duplicate);

  // Wrong-length body with identical headerBytes
  const badLen = log.append(entry.headerBytes, utf8('wrong'));
  assert.ok(!badLen.ok && badLen.error.code === 'QV_BOARD_BODY_DIGEST', JSON.stringify(badLen));

  // Same-length corrupted body with identical headerBytes
  const corrupted = entry.body.slice();
  corrupted[0] = corrupted[0]! ^ 1;
  const badDigest = log.append(entry.headerBytes, corrupted);
  assert.ok(!badDigest.ok && badDigest.error.code === 'QV_BOARD_BODY_DIGEST', JSON.stringify(badDigest));

  // Control: byte-identical resubmission still returns duplicate: true
  const dup = log.append(entry.headerBytes, entry.body);
  assert.ok(dup.ok && dup.value.duplicate);
});

test('2a: checkpoint wraps store.putCheckpoint errors as QV_BOARD_INTERNAL', () => {
  const { log, store } = newLog();
  const entry = mk('manifest');
  assert.ok(log.append(entry.headerBytes, entry.body).ok);

  store.putCheckpoint = () => {
    throw new Error('disk full');
  };
  let res;
  assert.doesNotThrow(() => {
    res = log.checkpoint();
  });
  assert.ok(!res!.ok && res!.error.code === 'QV_BOARD_INTERNAL', JSON.stringify(res));
});

// ---- 2b: store.ts ----

test('2b: MemoryBoardStore enforces readOnly on redactBody/putCheckpoint and validates bounds/sizes/leafHash length', () => {
  const store = new MemoryBoardStore();
  const e0 = mk('manifest');
  const e1 = mk('ceremony_start');

  // appendEntry rejects non-32-byte leafHash
  for (const badLen of [0, 31, 33]) {
    assert.throws(
      () => store.appendEntry({
        seq: 0,
        headerBytes: e0.headerBytes,
        body: e0.body,
        leafHash: new Uint8Array(badLen),
        sequencedAt: NOW,
        nonceKey: 'bad-lh',
      }),
      /32/,
      `leafHash length ${badLen}`,
    );
  }

  store.appendEntry({ seq: 0, headerBytes: e0.headerBytes, body: e0.body, leafHash: e0.leafHash, sequencedAt: NOW, nonceKey: 'k0' });
  store.appendEntry({ seq: 1, headerBytes: e1.headerBytes, body: e1.body, leafHash: e1.leafHash, sequencedAt: NOW, nonceKey: 'k1' });

  // putCheckpoint validates cp.size is non-negative safe integer
  for (const badSize of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, -0]) {
    assert.throws(
      () => store.putCheckpoint({ size: badSize, root: new Uint8Array(32), note: 'x' }),
      /size/,
      `cp.size=${String(badSize)}`,
    );
  }

  // leafHashes validates start >= 0 (never slices from end)
  assert.throws(() => store.leafHashes(-1, 2), RangeError);
  assert.throws(() => store.leafHashes(-2, 1), RangeError);
  assert.throws(() => store.leafHashes(0, -1), RangeError);
  assert.throws(() => store.leafHashes(Number.NaN, 1), RangeError);
  assert.throws(() => store.leafHashes(0.5, 2), RangeError);
  assert.deepEqual(store.leafHashes(0, 2).length, 2);
  assert.deepEqual(store.leafHashes(2, 1), []);

  // readOnly blocks redactBody and putCheckpoint
  store.setReadOnly(true);
  assert.throws(() => store.redactBody(0), /read-only/);
  assert.notEqual(store.getEntry(0)?.body, null, 'read-only redactBody must not mutate body');
  assert.throws(() => store.putCheckpoint({ size: 2, root: new Uint8Array(32), note: 'x' }), /read-only/);
  assert.equal(store.getCheckpoint(2), undefined);
});

// ---- 2c: merkle.ts ----

test('2c: verifyInclusion and verifyConsistency guard Uint8Array and Array.isArray without throwing TypeError', () => {
  const h32 = new Uint8Array(32).fill(1);
  const nonBytes: unknown[] = [null, undefined, 'a'.repeat(32), { length: 32 }, 42, []];
  const nonArrays: unknown[] = [null, undefined, {}, 'abc', 123, new Uint8Array(32)];
  const sparse = new Array<Uint8Array>(1);

  for (const bad of nonBytes) {
    assert.equal(verifyInclusion(bad as Uint8Array, 0, 1, [], h32), false);
    assert.equal(verifyInclusion(h32, 0, 1, [], bad as Uint8Array), false);
    assert.equal(verifyConsistency(1, 1, bad as Uint8Array, h32, []), false);
    assert.equal(verifyConsistency(1, 1, h32, bad as Uint8Array, []), false);
  }
  for (const badPath of [...nonArrays, sparse]) {
    assert.equal(verifyInclusion(h32, 0, 2, badPath as Uint8Array[], h32), false);
    assert.equal(verifyConsistency(1, 2, h32, h32, badPath as Uint8Array[]), false);
  }
});

// ---- 2d: tar.ts ----

test('2d: readTarStrict converts fatal TextDecoder TypeError on checksum/ustar/size fields to TarError', () => {
  const good = writeTar([{ name: 'a.txt', data: utf8('hello') }]);
  assert.equal(readTarStrict(good, { maxFiles: 2 }).size, 1);

  // Invalid UTF-8 in checksum field (148..156)
  const badCs = good.slice();
  badCs[148] = 0xff;
  assert.throws(() => readTarStrict(badCs, { maxFiles: 2 }), (e: unknown) => e instanceof TarError);

  // Invalid UTF-8 in ustar magic (257..262) with repaired header checksum
  const badUstar = good.slice();
  badUstar[257] = 0xff;
  assert.throws(() => readTarStrict(repairTarChecksum(badUstar), { maxFiles: 2 }), (e: unknown) => e instanceof TarError);

  // Invalid UTF-8 in size field (124..136) with repaired header checksum
  const badSize = good.slice();
  badSize[124] = 0xff;
  assert.throws(() => readTarStrict(repairTarChecksum(badSize), { maxFiles: 2 }), (e: unknown) => e instanceof TarError);
});

test('2d: writeTar rejects duplicate and unsafe member names while deterministically sorting valid names', () => {
  const data = utf8('x');

  // Duplicate member names
  assert.throws(() => writeTar([{ name: 'a.txt', data }, { name: 'a.txt', data }]), /duplicate/);

  // Unsafe member names (.., leading /, NUL, empty, dot, backslash, empty segment)
  for (const name of ['../escape', 'a/../b', '..', '/etc/passwd', 'a\0b', '', '.', './a', 'a//b', 'a\\b']) {
    assert.throws(() => writeTar([{ name, data }]), /unsafe/, `expected rejection for ${JSON.stringify(name)}`);
  }

  // Control: valid distinct names sort deterministically
  const t1 = writeTar([{ name: 'b.txt', data }, { name: 'a.txt', data }]);
  const t2 = writeTar([{ name: 'a.txt', data }, { name: 'b.txt', data }]);
  assert.deepEqual(t1, t2);
});

// ---- 2e: archive.ts ----

test('2e: readChecksummedArchive rejects SHA256SUMS listing SHA256SUMS itself', () => {
  const payload = utf8('{"ok":true}\n');
  const sumLine = `${bytesToHex(sha256(payload))}  election.json\n`;
  const selfLine = `${'00'.repeat(32)}  SHA256SUMS\n`;

  const goodTar = writeTar([
    { name: 'election.json', data: payload },
    { name: 'SHA256SUMS', data: utf8(sumLine) },
  ]);
  assert.equal(readChecksummedArchive(goodTar, { maxFiles: 4 }).size, 2);

  const selfRefTar = writeTar([
    { name: 'election.json', data: payload },
    { name: 'SHA256SUMS', data: utf8(sumLine + selfLine) },
  ]);
  assert.throws(
    () => readChecksummedArchive(selfRefTar, { maxFiles: 4 }),
    (e: unknown) => e instanceof ArchiveError && e.rule === 'BUNDLE_FORMAT',
  );
});

// ---- 2f: missing-ballot.ts ----

test('2f: assessMissingBallot rejects invalid nowS values', () => {
  const anchors = { logPublicKey: LOG.publicKey, origin: ORIGIN };
  const leaf = seedBytes('promised-leaf');
  const t = MerkleTree.fromLeafHashes([seedBytes('a'), leaf, seedBytes('c')]);
  const note = signCheckpoint(ORIGIN, 1, t.root(1), LOG.secretKey, LOG.publicKey);
  const receipt = signPromise(LOG.secretKey, ORIGIN, 1, leaf, NOW);
  const built = buildMissingBallotReport(receipt, note, null, anchors);
  assert.ok(built.ok);

  for (const badNow of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1.5, Number.MAX_SAFE_INTEGER + 1, -0, '100' as unknown as number]) {
    const res = assessMissingBallot(built.value, anchors, badNow);
    assert.ok(!res.ok && res.error.code === 'QV_BOARD_BAD_PROOF', `nowS=${String(badNow)}: ${JSON.stringify(res)}`);
  }

  // Control: 0 and positive safe integers still succeed
  assert.ok(assessMissingBallot(built.value, anchors, 0).ok);
  assert.ok(assessMissingBallot(built.value, anchors, NOW + 100).ok);
});

// ---- 2g: request-auth.ts ----

test('2g: requestMessage and signRequest reject NUL in fields, invalid ts, and out-of-range nonce lengths', () => {
  const goodNonce = new Uint8Array(16).fill(1);
  const body = utf8('{"hello":1}');

  // Valid baseline (including boundary nonce lengths 12 and 32 and ts=0)
  for (const nonceLen of [12, 16, 32]) {
    const n = new Uint8Array(nonceLen).fill(2);
    assert.ok(requestMessage('POST', '/api/v1/orgs', 'qv:inst@https://example.test', 0, n, body).length > 0);
    assert.match(signRequest(ORG.secretKey, ORG.publicKey, 'POST', '/api/v1/orgs', 'qv:inst@https://example.test', body, NOW, n), /^QV-Sig /);
  }

  // NUL bytes in method, target, or audience
  assert.throws(() => requestMessage('PO\0ST', '/api', 'qv:a@b', NOW, goodNonce, body), RangeError);
  assert.throws(() => requestMessage('POST', '/api\0/x', 'qv:a@b', NOW, goodNonce, body), RangeError);
  assert.throws(() => requestMessage('POST', '/api', 'qv:a\0b', NOW, goodNonce, body), RangeError);
  assert.throws(() => signRequest(ORG.secretKey, ORG.publicKey, 'POST', '/api\0/x', 'qv:a@b', body, NOW, goodNonce), RangeError);

  // Invalid ts
  for (const badTs of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, -0]) {
    assert.throws(() => requestMessage('GET', '/api', 'qv:a@b', badTs, goodNonce, body), RangeError, `ts=${String(badTs)}`);
    assert.throws(() => signRequest(ORG.secretKey, ORG.publicKey, 'GET', '/api', 'qv:a@b', body, badTs, goodNonce), RangeError, `signRequest ts=${String(badTs)}`);
  }

  // Invalid nonce length (<12 or >32 or non-Uint8Array)
  for (const badNonce of [new Uint8Array(0), new Uint8Array(11), new Uint8Array(33), 'a'.repeat(16) as unknown as Uint8Array]) {
    assert.throws(() => requestMessage('GET', '/api', 'qv:a@b', NOW, badNonce, body), RangeError);
    assert.throws(() => signRequest(ORG.secretKey, ORG.publicKey, 'GET', '/api', 'qv:a@b', body, NOW, badNonce), RangeError);
  }
});
