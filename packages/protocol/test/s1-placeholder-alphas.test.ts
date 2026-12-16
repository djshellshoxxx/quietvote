// S1-01 regression (AI-assisted; QuietVote remains unaudited and not for real elections).
// Placeholder ciphertexts (`contests[].ph`, ~ph1..~phL of a limited contest) must be covered by the shared alpha collector used by
// cast/spoil overlap checks (CP-01/TR-01, S1-02). Honest ballots must not collide on any alpha, placeholders included.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bytesToHex, ctSum, hexToBytes, hsNz, limitProve, pointFromBytes, scalarAdd, scalarToBytes, streamRng, utf8,
  type Ciphertext, type Scalar,
} from '@quietvote/crypto';
import {
  analyzeBallotLog, ballotCode, binderFor, buildBallot, collectAlphas, makeCast, makeSpoil, NO_SUPERSEDES,
  type BallotBody, type BuiltBallot, type ElectionParams,
} from '../src/index.ts';
import { defaultContests, setup, type Sim } from './helpers/sim.ts';

const H = bytesToHex;
let sim: Sim;
let p: ElectionParams;
let roll: Set<string>;

const contests = defaultContests().filter((c) => c.id !== 'chair');
// budget: L=1, board: L=2 (both limited, so both carry ph ciphertexts)
const SEL = { budget: ['yes'], topics: ['a', 'c'], board: ['q', 'p'] };
// same per-contest counts as SEL (|budget|=1, |board|=2), different options: a fresh ballot that must not share ciphertexts
const SEL_OTHER = { budget: ['no'], topics: ['b'], board: ['r', 's'] };

async function init(): Promise<void> {
  if (sim !== undefined) return;
  sim = await setup({ seed: 's1-placeholder-alphas', n: 3, t: 2, voters: 4, contests });
  p = sim.params!;
  roll = new Set(sim.rollHex);
}

function build(voter: number, sel: Record<string, string[]>, seed: string): BuiltBallot {
  const v = sim.voters[voter]!;
  const r = buildBallot(p, v.secretKey, v.publicKey, NO_SUPERSEDES, sel, streamRng(seed));
  assert.ok(r.ok, JSON.stringify(r));
  return r.value;
}

/** Every `a` of every selection and placeholder ciphertext, read directly from the body (independent of collectAlphas). */
function allAlphas(body: BallotBody): Set<string> {
  const out = new Set<string>();
  for (const c of body.contests) for (const x of [...c.sel, ...(c.ph ?? [])]) out.add(x.a);
  return out;
}

/**
 * Test-only: a copy of `fresh` whose placeholder slots are `donor`'s ph items (same ciphertexts and CDS proofs), with each
 * limit proof recomputed over all slots from the public nonce derivation (hsNz 'enc-nonce', as encryptBallot does).
 * Composes existing primitives only; no new cryptography.
 */
function withDonorPlaceholders(fresh: BuiltBallot, donor: BuiltBallot): BuiltBallot {
  const body: BallotBody = structuredClone(fresh.body);
  for (const c of p.manifest.contests) {
    const L = c.selection_limit;
    if (L === undefined) continue;
    const bc = body.contests.find((x) => x.id === c.id)!;
    const dc = donor.body.contests.find((x) => x.id === c.id)!;
    const cts: Ciphertext[] = [];
    const rs: Scalar[] = [];
    c.options.forEach((o, k) => {
      const it = bc.sel[k]!;
      cts.push({ A: pointFromBytes(hexToBytes(it.a, 32), { nonIdentity: true }), B: pointFromBytes(hexToBytes(it.b, 32), { nonIdentity: true }) });
      rs.push(hsNz('enc-nonce', fresh.xi, utf8(c.id), utf8(o.id)));
    });
    bc.ph = structuredClone(dc.ph!);
    for (let k = 1; k <= L; k++) {
      const it = dc.ph![k - 1]!;
      cts.push({ A: pointFromBytes(hexToBytes(it.a, 32), { nonIdentity: true }), B: pointFromBytes(hexToBytes(it.b, 32), { nonIdentity: true }) });
      rs.push(hsNz('enc-nonce', donor.xi, utf8(c.id), utf8(`~ph${k}`)));
    }
    const R = rs.reduce((a, b) => scalarAdd(a, b), 0n);
    const sum = ctSum(cts);
    const lp = limitProve({ ctx: p.ctx, binder: binderFor(p.ctx, fresh.voterPk), cid: c.id, L, K: p.K, Asum: sum.A, Bsum: sum.B }, R, fresh.xi);
    bc.lim = { c: H(scalarToBytes(lp.c)), s: H(scalarToBytes(lp.s)) };
  }
  return { ...fresh, body, code: ballotCode(p.ctx, body) };
}

test('S1-01: collectAlphas covers placeholder ciphertexts (ph) as well as sel', async () => {
  await init();
  const ballot = build(0, SEL, 'alphas-a');
  const phCount = ballot.body.contests.reduce((n, c) => n + (c.ph?.length ?? 0), 0);
  assert.ok(phCount > 0, 'fixture ballot must contain placeholder ciphertexts');
  const got = new Set<string>();
  collectAlphas(ballot.body, got);
  assert.deepEqual([...got].sort(), [...allAlphas(ballot.body)].sort(), 'every sel AND ph ciphertext must be collected');
});

test('S1-01: analyzeBallotLog flags a spoil whose placeholder ciphertexts are reused by a cast (parity with server admission)', async () => {
  await init();
  const v = sim.voters[0]!;
  const donor = build(0, SEL, 'parity-donor');
  const fresh = build(0, SEL_OTHER, 'parity-fresh');
  const reused = withDonorPlaceholders(fresh, donor);
  const spoil = makeSpoil(p, v.secretKey, donor, 'publish');
  const cast = makeCast(p, v.secretKey, reused);
  const an = analyzeBallotLog(p, roll, [{ seq: 1, raw: spoil }, { seq: 2, raw: cast }], 0, 100);
  assert.equal(an.checkFailures.benaloh, false, JSON.stringify(an.findings));
  assert.ok(an.findings.some((f) => f.code === 'E_SPOILED_CODE_CAST' && f.cls === 'ALARM'), JSON.stringify(an.findings));
});

test('S1-01: honest ballots from the same voter and election share no ciphertext, placeholders included', async () => {
  await init();
  const a = build(1, SEL, 'honest-a');
  const b = build(1, SEL, 'honest-b');
  assert.ok(a.body.contests.some((c) => (c.ph?.length ?? 0) > 0), 'fixture must include placeholders');
  const shared = [...allAlphas(a.body)].filter((x) => allAlphas(b.body).has(x));
  assert.deepEqual(shared, []);
  assert.notEqual(H(a.code), H(b.code));
});
