// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  G,
  IDENTITY,
  ORDER,
  QvCryptoError,
  baseMul,
  bytesToHex,
  cdsProve,
  cdsVerify,
  combineShares,
  ctAdd,
  ctSum,
  decProve,
  decVerify,
  dhProve,
  dhVerify,
  elgamalDecryptToPoint,
  elgamalEncrypt,
  elgamalRerandomize,
  feldmanCommit,
  feldmanVerifyShare,
  h256,
  isIdentity,
  lagrangeAtZero,
  leToBigint,
  limitProve,
  limitVerify,
  pointAdd,
  pointFromBytes,
  pointMul,
  pointToBytes,
  pokProve,
  pokVerify,
  polyEval,
  reconstructSecret,
  scalarAdd,
  scalarFromBytes,
  scalarMod,
  scalarNeg,
  scalarRandomNonZero,
  scalarToBytes,
  shareKeyProve,
  shareKeyVerify,
  spoilDecProve,
  spoilDecVerify,
  streamRng,
  utf8,
  type CdsProof,
  type CdsStatement,
  type Ciphertext,
  type CompactProof,
  type DecStatement,
  type LimitStatement,
  type Point,
  type Scalar,
  type SpoilDecStatement,
} from '../src/index.ts';

const SEED = process.env.QV_FUZZ_SEED ?? 'qv-fuzz-20261211';

interface Prng {
  u32(): number;
  below(n: number): number;
  bytes(n: number): Uint8Array;
  pick<T>(xs: readonly T[]): T;
  shuffle<T>(xs: readonly T[]): T[];
}

function makePrng(label: string): Prng {
  const seedBytes = h256('manifest', utf8(`${SEED}/crypto/${label}`));
  let state = (
    ((seedBytes[0]! << 24) | (seedBytes[1]! << 16) | (seedBytes[2]! << 8) | seedBytes[3]!) ^
    ((seedBytes[4]! << 24) | (seedBytes[5]! << 16) | (seedBytes[6]! << 8) | seedBytes[7]!)
  ) >>> 0 || 0x9e3779b9;
  const u32 = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  const below = (n: number): number => {
    if (n <= 0) throw new RangeError('n must be > 0');
    return u32() % n;
  };
  const bytes = (n: number): Uint8Array => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i += 4) {
      const w = u32();
      for (let j = 0; j < 4 && i + j < n; j++) out[i + j] = (w >>> (j * 8)) & 0xff;
    }
    return out;
  };
  const pick = <T>(xs: readonly T[]): T => xs[below(xs.length)]!;
  const shuffle = <T>(xs: readonly T[]): T[] => {
    const out = [...xs];
    for (let i = out.length - 1; i > 0; i--) {
      const j = below(i + 1);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  return { u32, below, bytes, pick, shuffle };
}

function flipBit(b: Uint8Array, prng: Prng): Uint8Array {
  const out = b.slice();
  const idx = prng.below(out.length);
  out[idx] = out[idx]! ^ (1 << prng.below(8));
  return out;
}

function expectCryptoError(fn: () => unknown): QvCryptoError {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof QvCryptoError, `expected QvCryptoError, got ${String(e)}`);
    return e;
  }
  assert.fail('expected QvCryptoError but call succeeded');
}

test(`fuzz-crypto: ristretto255 canonical decoding & scalar range checks (seed=${SEED})`, (t) => {
  const ITERS = 2000;
  const MUTS = 500;
  t.diagnostic(`seed=${SEED} ristretto_iters=${ITERS} point_muts=${MUTS}`);
  const prng = makePrng('ristretto');
  const rng = streamRng(`${SEED}/crypto/ristretto`);

  // Identity edge cases
  const zero32 = new Uint8Array(32);
  const idPt = pointFromBytes(zero32);
  assert.ok(isIdentity(idPt));
  assert.deepEqual(pointToBytes(idPt), zero32);
  assert.equal(expectCryptoError(() => pointFromBytes(zero32, { nonIdentity: true })).code, 'E_IDENTITY');

  // Non-canonical encodings (high bit set, odd s, >= p, non-square)
  const nonCanonical: Uint8Array[] = [
    Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? 1 : 0)), // odd encoding of 0
    Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? 0x80 : 0)), // high bit set
    Uint8Array.from({ length: 32 }, (_, i) => (i === 31 ? 0x7f : 0xff)), // 2^255 - 1 >= p
    Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? 0xed : i === 31 ? 0x7f : 0xff)), // p
    Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? 0xee : i === 31 ? 0x7f : 0xff)), // p + 1
    new Uint8Array(32).fill(0xff),
  ];
  for (const nc of nonCanonical) {
    assert.equal(expectCryptoError(() => pointFromBytes(nc)).code, 'E_POINT_DECODE');
  }

  // Wrong lengths
  for (let len = 0; len <= 64; len++) {
    if (len === 32) continue;
    assert.equal(expectCryptoError(() => pointFromBytes(prng.bytes(len))).code, 'E_POINT_DECODE');
    assert.equal(expectCryptoError(() => scalarFromBytes(prng.bytes(len))).code, 'E_LENGTH');
  }

  // Random 32-byte buffers: strict decode + canonical round-trip
  let acceptedPoints = 0;
  for (let i = 0; i < ITERS; i++) {
    const raw = prng.bytes(32);
    try {
      const p = pointFromBytes(raw);
      acceptedPoints++;
      assert.deepEqual(pointToBytes(p), raw, `decoded point must re-encode identically at iter=${i}`);
      assert.ok(pointFromBytes(pointToBytes(p)).equals(p));
      if (isIdentity(p)) {
        assert.equal(expectCryptoError(() => pointFromBytes(raw, { nonIdentity: true })).code, 'E_IDENTITY');
      } else {
        assert.ok(pointFromBytes(raw, { nonIdentity: true }).equals(p));
      }
    } catch (e) {
      assert.ok(e instanceof QvCryptoError && e.code === 'E_POINT_DECODE', `unexpected error at iter=${i}: ${String(e)}`);
    }
  }
  assert.ok(acceptedPoints > 0 && acceptedPoints < ITERS, `unexpected acceptance ratio ${acceptedPoints}/${ITERS}`);

  // Random valid points + bit mutations must never decode back to original point
  for (let i = 0; i < MUTS; i++) {
    const s = scalarRandomNonZero(rng);
    const pt = baseMul(s);
    const enc = pointToBytes(pt);
    assert.ok(pointFromBytes(enc, { nonIdentity: true }).equals(pt));
    let mut = enc;
    const flips = 1 + prng.below(3);
    for (let f = 0; f < flips; f++) mut = flipBit(mut, prng);
    if (bytesToHex(mut) === bytesToHex(enc)) mut[0] = mut[0]! ^ 1;
    try {
      const decoded = pointFromBytes(mut);
      assert.ok(!decoded.equals(pt), `mutated bytes decoded to original point at iter=${i}`);
      assert.deepEqual(pointToBytes(decoded), mut);
    } catch (e) {
      assert.ok(e instanceof QvCryptoError && e.code === 'E_POINT_DECODE');
    }
  }

  // Strict scalar decoding: never reduces mod l
  const le = (x: bigint): Uint8Array => {
    const o = new Uint8Array(32);
    let v = x;
    for (let i = 0; i < 32; i++, v >>= 8n) o[i] = Number(v & 0xffn);
    return o;
  };
  assert.equal(scalarFromBytes(le(0n)), 0n);
  assert.equal(scalarFromBytes(le(ORDER - 1n)), ORDER - 1n);
  assert.equal(expectCryptoError(() => scalarFromBytes(le(ORDER))).code, 'E_SCALAR_RANGE');
  assert.equal(expectCryptoError(() => scalarFromBytes(le(ORDER + 1n))).code, 'E_SCALAR_RANGE');
  assert.equal(expectCryptoError(() => scalarFromBytes(le((1n << 256n) - 1n))).code, 'E_SCALAR_RANGE');
  for (let i = 0; i < 1000; i++) {
    const raw = prng.bytes(32);
    const val = leToBigint(raw);
    if (val >= ORDER) {
      assert.equal(expectCryptoError(() => scalarFromBytes(raw)).code, 'E_SCALAR_RANGE');
    } else {
      const s = scalarFromBytes(raw);
      assert.equal(s, val);
      assert.deepEqual(scalarToBytes(s), raw);
    }
  }
});

test(`fuzz-crypto: ElGamal homomorphism & elgamalRerandomize invariants (seed=${SEED})`, (t) => {
  const ITERS = 200;
  t.diagnostic(`seed=${SEED} elgamal_iters=${ITERS}`);
  const prng = makePrng('elgamal');
  const rng = streamRng(`${SEED}/crypto/elgamal`);

  for (let i = 0; i < ITERS; i++) {
    const x = scalarRandomNonZero(rng);
    const K = baseMul(x);
    const m1 = prng.below(500);
    const m2 = prng.below(500);
    const r1 = scalarRandomNonZero(rng);
    const r2 = scalarRandomNonZero(rng);
    const c1 = elgamalEncrypt(K, m1, r1);
    const c2 = elgamalEncrypt(K, m2, r2);

    // Pairwise additive homomorphism
    const sumPair = ctAdd(c1, c2);
    assert.ok(elgamalDecryptToPoint(sumPair, x).equals(baseMul(BigInt(m1 + m2))));
    const rSum = scalarAdd(r1, r2);
    if (rSum !== 0n) {
      const direct = elgamalEncrypt(K, m1 + m2, rSum);
      assert.ok(sumPair.A.equals(direct.A) && sumPair.B.equals(direct.B));
    }

    // Vector sum & permutation invariance
    const len = prng.below(12);
    let totalM = 0n;
    const cts: Ciphertext[] = [];
    for (let k = 0; k < len; k++) {
      const mk = prng.below(100);
      totalM += BigInt(mk);
      cts.push(elgamalEncrypt(K, mk, scalarRandomNonZero(rng)));
    }
    const agg1 = ctSum(cts);
    const agg2 = ctSum(prng.shuffle(cts));
    assert.ok(agg1.A.equals(agg2.A) && agg1.B.equals(agg2.B));
    assert.ok(elgamalDecryptToPoint(agg1, x).equals(baseMul(totalM)));

    // Rerandomize preserves plaintext and does not mutate input
    const origA = pointToBytes(c1.A);
    const origB = pointToBytes(c1.B);
    const rFresh = scalarRandomNonZero(rng);
    if (scalarAdd(r1, rFresh) !== 0n) {
      const rr = elgamalRerandomize(K, c1, rFresh);
      const expected = elgamalEncrypt(K, m1, scalarAdd(r1, rFresh));
      assert.ok(rr.A.equals(expected.A) && rr.B.equals(expected.B));
      assert.ok(elgamalDecryptToPoint(rr, x).equals(baseMul(BigInt(m1))));
      assert.deepEqual(pointToBytes(c1.A), origA);
      assert.deepEqual(pointToBytes(c1.B), origB);
    }

    // Exact cancellation to identity A must fail closed
    const rCancel = scalarNeg(r1);
    assert.throws(() => elgamalRerandomize(K, c1, rCancel), /identity/);
    assert.throws(() => elgamalRerandomize(IDENTITY, c1, rFresh), /identity/);
    for (const badR of [0n, -1n, ORDER, ORDER + 1n]) {
      assert.throws(() => elgamalEncrypt(K, 1, badR));
      assert.throws(() => elgamalRerandomize(K, c1, badR));
    }
  }
});

test(`fuzz-crypto: Shamir/Feldman share verification & arbitrary subset reconstruction (seed=${SEED})`, (t) => {
  const ITERS = 80;
  t.diagnostic(`seed=${SEED} feldman_iters=${ITERS}`);
  const prng = makePrng('feldman');
  const rng = streamRng(`${SEED}/crypto/feldman`);

  for (let i = 0; i < ITERS; i++) {
    const n = 1 + prng.below(10); // 1..10
    const threshold = 1 + prng.below(n); // 1..n
    const coeffs: Scalar[] = [];
    for (let k = 0; k < threshold; k++) coeffs.push(scalarRandomNonZero(rng));
    const commitments = feldmanCommit(coeffs);
    const scalarShares = new Map<number, Scalar>();
    const A = baseMul(scalarRandomNonZero(rng));
    const pointShares = new Map<number, Point>();
    for (let j = 1; j <= n; j++) {
      const yj = polyEval(coeffs, j);
      scalarShares.set(j, yj);
      pointShares.set(j, pointMul(A, yj));
      assert.equal(feldmanVerifyShare(yj, commitments, j), true);
      assert.equal(feldmanVerifyShare(scalarAdd(yj, 1n), commitments, j), false);
    }

    // Invalid indices / out-of-range shares / tampered commitments must fail
    assert.equal(feldmanVerifyShare(scalarShares.get(1)!, commitments, 0), false);
    assert.equal(feldmanVerifyShare(scalarShares.get(1)!, commitments, -1), false);
    assert.equal(feldmanVerifyShare(scalarShares.get(1)!, commitments, 1.5), false);
    assert.equal(feldmanVerifyShare(ORDER, commitments, 1), false);
    assert.equal(feldmanVerifyShare(-1n, commitments, 1), false);
    const badCom = commitments.slice();
    const kBad = prng.below(threshold);
    badCom[kBad] = pointAdd(badCom[kBad]!, G);
    assert.equal(feldmanVerifyShare(scalarShares.get(1)!, badCom, 1), false);

    // Arbitrary t-subsets reconstruct secret and combine point shares identically
    const allIndices = Array.from({ length: n }, (_, k) => k + 1);
    const expectedPoint = pointMul(A, coeffs[0]!);
    for (let trial = 0; trial < 5; trial++) {
      const subset = prng.shuffle(allIndices).slice(0, threshold);
      assert.equal(reconstructSecret(subset, scalarShares), coeffs[0]!);
      assert.ok(combineShares(subset, pointShares).equals(expectedPoint));
    }

    // Any (t-1)-subset cannot reconstruct secret when leading coefficient is non-zero
    if (threshold >= 2) {
      const shortSubset = prng.shuffle(allIndices).slice(0, threshold - 1);
      assert.notEqual(reconstructSecret(shortSubset, scalarShares), coeffs[0]!);
    }

    // lagrangeAtZero guards against 0, negative, duplicate, missing index
    assert.equal(expectCryptoError(() => lagrangeAtZero([0, 1], 1)).code, 'E_ARG');
    assert.equal(expectCryptoError(() => lagrangeAtZero([-1, 1], 1)).code, 'E_ARG');
    assert.equal(expectCryptoError(() => lagrangeAtZero([1, 1], 1)).code, 'E_ARG');
    assert.equal(expectCryptoError(() => lagrangeAtZero([1, 2], 3)).code, 'E_ARG');
  }
});

test(`fuzz-crypto: proof soundness & total fail-closed verification across all 5 proof systems (seed=${SEED})`, (t) => {
  const ITERS = 80;
  t.diagnostic(`seed=${SEED} proofs_iters=${ITERS}`);
  const prng = makePrng('proofs');
  const rng = streamRng(`${SEED}/crypto/proofs`);

  const badScalars = (orig: Scalar): Scalar[] => [
    scalarAdd(orig, 1n),
    0n,
    -1n,
    ORDER,
    ORDER + 1n,
    (1n << 256n) - 1n,
    scalarRandomNonZero(rng),
  ];

  for (let iter = 0; iter < ITERS; iter++) {
    const ctx = prng.bytes(32);
    const binder = prng.bytes(32);
    const mh = prng.bytes(32);
    const cid = `contest-${iter}-${prng.below(100)}`;
    const oid = `opt-${prng.below(50)}`;
    const x = scalarRandomNonZero(rng);
    const K = baseMul(x);
    const xi = prng.bytes(64);

    // 1. CDS 0/1
    const m = (iter % 2) as 0 | 1;
    const r = scalarRandomNonZero(rng);
    const ct = elgamalEncrypt(K, m, r);
    const cdsSt: CdsStatement = { ctx, binder, cid, oid, K, ct };
    const cdsPf = cdsProve(cdsSt, m, r, xi);
    assert.equal(cdsVerify(cdsSt, cdsPf), true);
    assert.equal(cdsVerify({ ...cdsSt, ctx: flipBit(ctx, prng) }, cdsPf), false);
    assert.equal(cdsVerify({ ...cdsSt, binder: flipBit(binder, prng) }, cdsPf), false);
    assert.equal(cdsVerify({ ...cdsSt, cid: `${cid}x` }, cdsPf), false);
    assert.equal(cdsVerify({ ...cdsSt, oid: `${oid}x` }, cdsPf), false);
    assert.equal(cdsVerify({ ...cdsSt, K: pointAdd(K, G) }, cdsPf), false);
    assert.equal(cdsVerify({ ...cdsSt, K: IDENTITY }, cdsPf), false);
    assert.equal(cdsVerify({ ...cdsSt, ct: { A: pointAdd(ct.A, G), B: ct.B } }, cdsPf), false);
    assert.equal(cdsVerify({ ...cdsSt, ct: { A: ct.A, B: pointAdd(ct.B, G) } }, cdsPf), false);
    assert.equal(cdsVerify({ ...cdsSt, ct: { A: IDENTITY, B: ct.B } }, cdsPf), false);
    assert.equal(cdsVerify({ ...cdsSt, ct: { A: ct.A, B: IDENTITY } }, cdsPf), false);
    for (const k of ['c0', 's0', 'c1', 's1'] as const) {
      for (const bad of badScalars(cdsPf[k])) {
        const mutated: CdsProof = { ...cdsPf, [k]: bad };
        assert.equal(cdsVerify(cdsSt, mutated), false);
      }
    }
    // Forged witness (encrypting 2 or -1)
    const badCt: Ciphertext = { A: baseMul(r), B: pointAdd(baseMul(iter % 2 === 0 ? 2n : ORDER - 1n), pointMul(K, r)) };
    const badCdsSt: CdsStatement = { ...cdsSt, ct: badCt };
    assert.equal(cdsVerify(badCdsSt, cdsProve(badCdsSt, 0, r, xi)), false);
    assert.equal(cdsVerify(badCdsSt, cdsProve(badCdsSt, 1, r, xi)), false);

    // 2. Limit proof
    const L = 1 + prng.below(5);
    const chosen = prng.below(L + 1);
    const rs: Scalar[] = [];
    const cts: Ciphertext[] = [];
    for (let k = 0; k < L + 2; k++) {
      const rk = scalarRandomNonZero(rng);
      rs.push(rk);
      cts.push(elgamalEncrypt(K, k < chosen ? 1 : 0, rk));
    }
    // Correct limit statement requires plaintext sum == L
    const padCts: Ciphertext[] = [];
    const padRs: Scalar[] = [];
    for (let k = 0; k < L; k++) {
      const rk = scalarRandomNonZero(rng);
      padRs.push(rk);
      padCts.push(elgamalEncrypt(K, k < L - chosen ? 1 : 0, rk));
    }
    const allCts = [...cts, ...padCts];
    const allRs = [...rs, ...padRs];
    const sum = ctSum(allCts);
    const Rsum = allRs.reduce((a, b) => scalarAdd(a, b), 0n);
    const limSt: LimitStatement = { ctx, binder, cid, L, K, Asum: sum.A, Bsum: sum.B };
    const limPf = limitProve(limSt, Rsum, xi);
    assert.equal(limitVerify(limSt, limPf), true);
    assert.equal(limitVerify({ ...limSt, L: L + 1 }, limPf), false);
    assert.equal(limitVerify({ ...limSt, L: -1 }, limPf), false);
    assert.equal(limitVerify({ ...limSt, L: 0x1_0000_0000 }, limPf), false);
    assert.equal(limitVerify({ ...limSt, L: Number.NaN }, limPf), false);
    assert.equal(limitVerify({ ...limSt, K: IDENTITY }, limPf), false);
    assert.equal(limitVerify({ ...limSt, ctx: flipBit(ctx, prng) }, limPf), false);
    assert.equal(limitVerify({ ...limSt, binder: flipBit(binder, prng) }, limPf), false);
    assert.equal(limitVerify({ ...limSt, cid: `${cid}y` }, limPf), false);
    assert.equal(limitVerify({ ...limSt, Asum: pointAdd(sum.A, G) }, limPf), false);
    assert.equal(limitVerify({ ...limSt, Bsum: pointAdd(sum.B, G) }, limPf), false);
    for (const k of ['c', 's'] as const) {
      for (const bad of badScalars(limPf[k])) {
        const mutated: CompactProof = { ...limPf, [k]: bad };
        assert.equal(limitVerify(limSt, mutated), false);
      }
    }
    // Overvote: sum = L + 1 must fail even with prover running honestly
    const overCts = [...allCts, elgamalEncrypt(K, 1, scalarRandomNonZero(rng))];
    const overSum = ctSum(overCts);
    const overSt: LimitStatement = { ...limSt, Asum: overSum.A, Bsum: overSum.B };
    assert.equal(limitVerify(overSt, limitProve(overSt, scalarAdd(Rsum, 1n), xi)), false);

    // 3. Decryption DLEQ & Spoil-Decryption DLEQ
    const sj = scalarRandomNonZero(rng);
    const Yj = baseMul(sj);
    const jIdx = 1 + prng.below(32);
    const decBase = { ctx, cid, oid, j: jIdx, Yj, A: ct.A, B: ct.B };
    const decRes = decProve(decBase, sj, rng);
    const decSt: DecStatement = { ...decBase, M: decRes.M };
    assert.equal(decVerify(decSt, decRes.proof), true);
    assert.equal(decVerify({ ...decSt, Yj: IDENTITY }, decRes.proof), false);
    assert.equal(decVerify({ ...decSt, j: jIdx === 1 ? 2 : 1 }, decRes.proof), false);
    assert.equal(decVerify({ ...decSt, j: -1 }, decRes.proof), false);
    assert.equal(decVerify({ ...decSt, j: 256 }, decRes.proof), false);
    assert.equal(decVerify({ ...decSt, ctx: flipBit(ctx, prng) }, decRes.proof), false);
    assert.equal(decVerify({ ...decSt, cid: `${cid}z` }, decRes.proof), false);
    assert.equal(decVerify({ ...decSt, oid: `${oid}z` }, decRes.proof), false);
    assert.equal(decVerify({ ...decSt, M: pointAdd(decRes.M, G) }, decRes.proof), false);
    assert.equal(decVerify({ ...decSt, A: pointAdd(ct.A, G) }, decRes.proof), false);
    assert.equal(decVerify({ ...decSt, B: pointAdd(ct.B, G) }, decRes.proof), false);
    for (const k of ['c', 's'] as const) {
      for (const bad of badScalars(decRes.proof[k])) {
        assert.equal(decVerify(decSt, { ...decRes.proof, [k]: bad }), false);
      }
    }
    const wrongDec = decProve(decBase, scalarAdd(sj, 1n), rng);
    assert.equal(decVerify({ ...decBase, M: wrongDec.M }, wrongDec.proof), false);

    const ballotCode = prng.bytes(32);
    const spoilBase = { ctx, ballotCode, cid, oid, j: jIdx, Yj, alpha: ct.A, beta: ct.B };
    const spRes = spoilDecProve(spoilBase, sj, rng);
    const spoilSt: SpoilDecStatement = { ...spoilBase, M: spRes.M };
    assert.equal(spoilDecVerify(spoilSt, spRes.proof), true);
    assert.equal(spoilDecVerify({ ...spoilSt, ballotCode: flipBit(ballotCode, prng) }, spRes.proof), false);
    assert.equal(spoilDecVerify({ ...spoilSt, Yj: IDENTITY }, spRes.proof), false);
    assert.equal(spoilDecVerify({ ...spoilSt, j: 256 }, spRes.proof), false);
    assert.equal(decVerify(decSt, spRes.proof), false);
    assert.equal(spoilDecVerify(spoilSt, decRes.proof), false);

    // 4. Schnorr PoK & ShareKey PoK
    const dealerI = 1 + prng.below(32);
    const coeffK = prng.below(2) === 0 ? prng.below(10) : 0xffff;
    const a = scalarRandomNonZero(rng);
    const A = baseMul(a);
    const pokPf = pokProve(mh, dealerI, coeffK, a, A, rng);
    assert.equal(pokVerify(mh, dealerI, coeffK, A, pokPf), true);
    assert.equal(pokVerify(flipBit(mh, prng), dealerI, coeffK, A, pokPf), false);
    assert.equal(pokVerify(mh, dealerI + 1, coeffK, A, pokPf), false);
    assert.equal(pokVerify(mh, dealerI, coeffK === 0 ? 1 : 0, A, pokPf), false);
    assert.equal(pokVerify(mh, -1, coeffK, A, pokPf), false);
    assert.equal(pokVerify(mh, dealerI, 65536, A, pokPf), false);
    assert.equal(pokVerify(mh, dealerI, coeffK, IDENTITY, pokPf), false);
    assert.equal(pokVerify(mh, dealerI, coeffK, pointAdd(A, G), pokPf), false);
    for (const k of ['c', 's'] as const) {
      for (const bad of badScalars(pokPf[k])) {
        assert.equal(pokVerify(mh, dealerI, coeffK, A, { ...pokPf, [k]: bad }), false);
      }
    }

    const skPf = shareKeyProve(ctx, jIdx, Yj, sj, rng);
    assert.equal(shareKeyVerify(ctx, jIdx, Yj, skPf), true);
    assert.equal(shareKeyVerify(flipBit(ctx, prng), jIdx, Yj, skPf), false);
    assert.equal(shareKeyVerify(ctx, jIdx + 1, Yj, skPf), false);
    assert.equal(shareKeyVerify(ctx, -1, Yj, skPf), false);
    assert.equal(shareKeyVerify(ctx, jIdx, IDENTITY, skPf), false);
    assert.equal(shareKeyVerify(ctx, jIdx, pointAdd(Yj, G), skPf), false);
    assert.equal(shareKeyVerify(ctx, jIdx, Yj, { c: scalarMod(skPf.c + 1n), s: skPf.s }), false);

    // 5. DH-reveal DLEQ
    const e = scalarRandomNonZero(rng);
    const E = baseMul(e);
    const R = baseMul(scalarRandomNonZero(rng));
    const S = pointMul(R, e);
    const accused = 1 + prng.below(32);
    const accuser = accused === 1 ? 2 : 1;
    const dhPf = dhProve(mh, accused, accuser, E, R, S, e, rng);
    assert.equal(dhVerify(mh, accused, accuser, E, R, S, dhPf), true);
    assert.equal(dhVerify(flipBit(mh, prng), accused, accuser, E, R, S, dhPf), false);
    assert.equal(dhVerify(mh, accuser, accused, E, R, S, dhPf), false);
    assert.equal(dhVerify(mh, -1, accuser, E, R, S, dhPf), false);
    assert.equal(dhVerify(mh, accused, 256, E, R, S, dhPf), false);
    assert.equal(dhVerify(mh, accused, accuser, IDENTITY, R, S, dhPf), false);
    assert.equal(dhVerify(mh, accused, accuser, E, IDENTITY, S, dhPf), false);
    assert.equal(dhVerify(mh, accused, accuser, E, R, IDENTITY, dhPf), false);
    assert.equal(dhVerify(mh, accused, accuser, pointAdd(E, G), R, S, dhPf), false);
    assert.equal(dhVerify(mh, accused, accuser, E, pointAdd(R, G), S, dhPf), false);
    assert.equal(dhVerify(mh, accused, accuser, E, R, pointAdd(S, G), dhPf), false);
    for (const k of ['c', 's'] as const) {
      for (const bad of badScalars(dhPf[k])) {
        assert.equal(dhVerify(mh, accused, accuser, E, R, S, { ...dhPf, [k]: bad }), false);
      }
    }
  }
});
