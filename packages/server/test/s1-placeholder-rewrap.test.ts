// S1-01 regression test (AI-assisted; QuietVote remains unaudited and not for real elections).
// Placeholder ciphertexts (`contests[].ph`) of a limited contest are ciphertexts too: the server must refuse a cast that re-uses the
// `ph` ciphertexts of an admitted spoil (Test B), and a trustee-mode spoil that re-uses the `ph` ciphertexts of an admitted cast
// (Test D). Previously only `sel` alphas were compared (S1-02 fix covered sel only).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bytesToHex, ctSum, hexToBytes, hsNz, limitProve, pointFromBytes, scalarAdd, scalarToBytes, utf8,
  type Ciphertext, type Scalar,
} from '@quietvote/crypto';
import {
  ballotCode, binderFor, makeCast, makeSpoil, type BallotBody, type BuiltBallot, type ElectionParams,
} from '@quietvote/protocol';
import { World } from './helpers/world.ts';

const H = bytesToHex;

/**
 * Test-only: a copy of `fresh` (a genuine ballot for its selections) whose placeholder slots are `donor`'s ph items, i.e. the same
 * ciphertexts and CDS proofs, with each limit proof recomputed over all slots from the public nonce derivation (hsNz 'enc-nonce', as
 * encryptBallot does). Composes existing primitives only; no new cryptography. The selection count per limited contest must match
 * the donor's, or the limit proof cannot be valid.
 */
function withDonorPlaceholders(p: ElectionParams, fresh: BuiltBallot, donor: BuiltBallot): BuiltBallot {
  const body: BallotBody = structuredClone(fresh.body);
  for (const c of p.manifest.contests) {
    const L = c.selection_limit;
    if (L === undefined) continue;
    const bc = body.contests.find((x) => x.id === c.id)!;
    const dc = donor.body.contests.find((x) => x.id === c.id)!;
    const pt = (h: string) => pointFromBytes(hexToBytes(h, 32), { nonIdentity: true });
    const cts: Ciphertext[] = [];
    const rs: Scalar[] = [];
    c.options.forEach((o, k) => {
      const it = bc.sel[k]!;
      cts.push({ A: pt(it.a), B: pt(it.b) });
      rs.push(hsNz('enc-nonce', fresh.xi, utf8(c.id), utf8(o.id)));
    });
    bc.ph = structuredClone(dc.ph!);
    for (let k = 1; k <= L; k++) {
      const it = dc.ph![k - 1]!;
      cts.push({ A: pt(it.a), B: pt(it.b) });
      rs.push(hsNz('enc-nonce', donor.xi, utf8(c.id), utf8(`~ph${k}`)));
    }
    const R = rs.reduce((a, b) => scalarAdd(a, b), 0n);
    const sum = ctSum(cts);
    const lp = limitProve({ ctx: p.ctx, binder: binderFor(p.ctx, fresh.voterPk), cid: c.id, L, K: p.K, Asum: sum.A, Bsum: sum.B }, R, fresh.xi);
    bc.lim = { c: H(scalarToBytes(lp.c)), s: H(scalarToBytes(lp.s)) };
  }
  return { ...fresh, body, code: ballotCode(p.ctx, body) };
}

test('S1-01: refuse a cast that re-uses the placeholder ciphertexts of an admitted, published spoil', { timeout: 300_000 }, async (t) => {
  const w = new World({ seed: 's1-placeholder-rewrap', n: 3, t: 2, voters: 4 });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    assert.equal((await w.open()).status, 201);

    const v = w.voters[0]!;
    // 1. Donor: a genuine ballot, published as a spoil (reveal opens its selections; its ph ciphertexts are now public).
    const donor = w.build(0, { budget: ['no'], chair: ['cy'] });
    const rs = await w.post('ballot_audit', v, makeSpoil(w.params, v.secretKey, donor, 'publish'));
    t.diagnostic(`1. publish spoil of donor ballot ${H(donor.code).slice(0, 16)}...: ${rs.status}`);
    assert.equal(rs.status, 201, rs.text);
    w.tick(15);
    // Replay: the admitted spoil's placeholder ciphertexts must be rebuilt from the durable log after a restart.
    await w.server.stop();
    await w.start();

    // 2. Cast with fresh selection ciphertexts (same count per limited contest) and the donor's placeholder ciphertexts.
    const fresh = w.build(0, { budget: ['yes'], chair: ['bob'] });
    const c = withDonorPlaceholders(w.params, fresh, donor);
    const rc = await w.post('ballot', v, makeCast(w.params, v.secretKey, c));
    t.diagnostic(`2. cast re-using donor placeholders under ${H(c.code).slice(0, 16)}...: ${rc.status} ${rc.json?.reason ?? ''}`);
    assert.equal(rc.status, 422, rc.text);
    assert.equal(rc.json.reason, 'E_SPOILED_CODE_CAST');
  } finally {
    await w.stop();
  }
});

test('S1-01: refuse a publish-mode spoil that re-uses the placeholder ciphertexts of an admitted cast', { timeout: 300_000 }, async (t) => {
  const w = new World({ seed: 's1-placeholder-spoil-after-cast', n: 3, t: 2, voters: 4 });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    assert.equal((await w.open()).status, 201);

    const v = w.voters[0]!;
    // 1. Cast C (admitted): its placeholder ciphertexts are on the log and counted.
    const donor = w.build(0, { budget: ['yes'], chair: ['bob'] });
    const cast = await w.post('ballot', v, makeCast(w.params, v.secretKey, donor));
    assert.equal(cast.status, 201, cast.text);
    w.last.set(H(v.publicKey), H(donor.code));
    w.tick(15);

    // 2. Publish-mode spoil with fresh selection ciphertexts and C's placeholder ciphertexts. The overlap check runs before reveal
    // verification, so the refusal reason is the overlap, not E_SPOIL_MISMATCH (the reveal cannot reproduce C's placeholders).
    const fresh = w.build(0, { budget: ['no'], chair: ['cy'] });
    const spoilBody = withDonorPlaceholders(w.params, fresh, donor);
    const rs = await w.post('ballot_audit', v, makeSpoil(w.params, v.secretKey, spoilBody, 'publish'));
    t.diagnostic(`publish-mode spoil re-using cast placeholders: ${rs.status} ${rs.json?.reason ?? ''}`);
    assert.equal(rs.status, 422, rs.text);
    assert.equal(rs.json.reason, 'E_SPOILED_CODE_CAST');
  } finally {
    await w.stop();
  }
});

test('S1-01: refuse a trustee-mode spoil that re-uses the placeholder ciphertexts of an admitted cast',{ timeout: 300_000 }, async (t) => {
  const w = new World({ seed: 's1-placeholder-trustee', n: 3, t: 2, voters: 4, spoilTrustees: true });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    assert.equal((await w.open()).status, 201);

    const v = w.voters[0]!;
    // 1. Cast C (admitted): its placeholder ciphertexts are on the log and counted.
    const donor = w.build(0, { budget: ['yes'], chair: ['bob'] });
    const cast = await w.post('ballot', v, makeCast(w.params, v.secretKey, donor));
    assert.equal(cast.status, 201, cast.text);
    w.last.set(H(v.publicKey), H(donor.code));
    w.tick(15);

    // 2. Trustee-mode spoil (no reveal) with fresh selection ciphertexts and C's placeholder ciphertexts.
    const fresh = w.build(0, { budget: ['no'], chair: ['cy'] });
    const spoilBody = withDonorPlaceholders(w.params, fresh, donor);
    const rs = await w.post('ballot_audit', v, makeSpoil(w.params, v.secretKey, spoilBody, 'trustees'));
    t.diagnostic(`trustee-mode spoil re-using cast placeholders: ${rs.status} ${rs.json?.reason ?? ''}`);
    assert.equal(rs.status, 422, rs.text);
    assert.equal(rs.json.reason, 'E_SPOILED_CODE_CAST');
  } finally {
    await w.stop();
  }
});
