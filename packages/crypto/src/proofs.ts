import { u8, u16, u32, utf8, wipe } from './bytes.ts';
import { QvCryptoError } from './errors.ts';
import type { Rng } from './rng.ts';
import { hs, hsNz } from './transcript.ts';
import {
  G,
  ORDER,
  baseMul,
  isIdentity,
  pointMul,
  pointSub,
  pointToBytes,
  scalarAdd,
  scalarFromBytes,
  scalarMul,
  scalarSub,
  scalarToBytes,
  type Point,
  type Scalar,
} from './ristretto.ts';
import type { Ciphertext } from './elgamal.ts';

/** (c, s) compact proof (commitments are recomputed by the verifier, never transmitted). */
export interface CompactProof {
  c: Scalar;
  s: Scalar;
}

const pt = pointToBytes;
const sc = scalarToBytes;
/** 32 fresh CSPRNG bytes for a hedged nonce (`rand32` in the QV-16 §5.4 field lists). */
const rand32 = (rng: Rng): Uint8Array => rng.bytes(32);
const inRange = (x: Scalar): boolean => typeof x === 'bigint' && x >= 0n && x < ORDER;

/** Constant-time byte-wise selection: copies `when0` if `mask === 0x00`, `when1` if `mask === 0xff`. */
function ctSelectBytes(when0: Uint8Array, when1: Uint8Array, mask: number): Uint8Array {
  const invMask = mask ^ 0xff;
  const out = new Uint8Array(when0.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = (when0[i]! & invMask) | (when1[i]! & mask);
  }
  return out;
}

function guard(fn: () => boolean): boolean {
  try {
    return fn();
  } catch (e) {
    if (e instanceof QvCryptoError) return false;
    throw e;
  }
}

/** a' = [s]B1 - [c]X1 */
function commit(B1: Point, X1: Point, c: Scalar, s: Scalar): Point {
  return pointSub(pointMul(B1, s), pointMul(X1, c));
}

// ------------------------------------------------------------------ Schnorr PoK (DKG, §5.7.2)

/**
 * Nonce is hedged (QV-16 §5.4 `pok-nonce`, registry revision 2026-11-04 / QV-ADR-027 C3): it hashes the secret, the
 * statement context (manifest, i, k), the statement point A and 32 CSPRNG bytes, so a failed RNG cannot repeat u
 * across different coefficients, dealers or manifests.
 */
export function pokProve(manifestHash: Uint8Array, i: number, k: number, a: Scalar, A: Point, rng: Rng): CompactProof {
  const aBytes = sc(a);
  let nonceEntropy: Uint8Array | undefined;
  let u: Scalar;
  try {
    nonceEntropy = rand32(rng);
    u = hsNz('pok-nonce', aBytes, manifestHash, u8(i), u16(k), pt(A), nonceEntropy);
  } finally {
    wipe(aBytes);
    if (nonceEntropy !== undefined) wipe(nonceEntropy);
  }
  const R = baseMul(u);
  const c = hs('pok', manifestHash, u8(i), u16(k), pt(A), pt(R));
  return { c, s: scalarAdd(u, scalarMul(c, a)) };
}

export function pokVerify(manifestHash: Uint8Array, i: number, k: number, A: Point, proof: CompactProof): boolean {
  return guard(() => {
    if (isIdentity(A) || !inRange(proof.c) || !inRange(proof.s)) return false;
    const R = commit(G, A, proof.c, proof.s);
    return proof.c === hs('pok', manifestHash, u8(i), u16(k), pt(A), pt(R));
  });
}

// ------------------------------------------------------------------ Schnorr PoK of final share (§5.7.8)

/** Nonce is hedged (QV-16 §5.4 `pok-share-nonce`): secret s_j, ctx, j, Y_j and 32 CSPRNG bytes. */
export function shareKeyProve(ctx: Uint8Array, j: number, Yj: Point, sj: Scalar, rng: Rng): CompactProof {
  const sjBytes = sc(sj);
  let nonceEntropy: Uint8Array | undefined;
  let u: Scalar;
  try {
    nonceEntropy = rand32(rng);
    u = hsNz('pok-share-nonce', sjBytes, ctx, u8(j), pt(Yj), nonceEntropy);
  } finally {
    wipe(sjBytes);
    if (nonceEntropy !== undefined) wipe(nonceEntropy);
  }
  const R = baseMul(u);
  const c = hs('pok-share', ctx, u8(j), pt(Yj), pt(R));
  return { c, s: scalarAdd(u, scalarMul(c, sj)) };
}

export function shareKeyVerify(ctx: Uint8Array, j: number, Yj: Point, proof: CompactProof): boolean {
  return guard(() => {
    if (isIdentity(Yj) || !inRange(proof.c) || !inRange(proof.s)) return false;
    const R = commit(G, Yj, proof.c, proof.s);
    return proof.c === hs('pok-share', ctx, u8(j), pt(Yj), pt(R));
  });
}

// ------------------------------------------------------------------ DH-reveal DLEQ for complaints (§5.7.5)

/**
 * Proves log_G(Ej) == log_R(S). Nonce is hedged (QV-16 §5.4 `cp-dh-nonce`): secret e_j, manifest, (i, j), the statement
 * points (E_j, R, S) and 32 CSPRNG bytes.
 */
export function dhProve(mh: Uint8Array, i: number, j: number, Ej: Point, R: Point, S: Point, ej: Scalar, rng: Rng): CompactProof {
  const ejBytes = sc(ej);
  let nonceEntropy: Uint8Array | undefined;
  let u: Scalar;
  try {
    nonceEntropy = rand32(rng);
    u = hsNz('cp-dh-nonce', ejBytes, mh, u8(i), u8(j), pt(Ej), pt(R), pt(S), nonceEntropy);
  } finally {
    wipe(ejBytes);
    if (nonceEntropy !== undefined) wipe(nonceEntropy);
  }
  const a1 = baseMul(u);
  const a2 = pointMul(R, u);
  const c = hs('cp-dh', mh, u8(i), u8(j), pt(Ej), pt(R), pt(S), pt(a1), pt(a2));
  return { c, s: scalarAdd(u, scalarMul(c, ej)) };
}

export function dhVerify(mh: Uint8Array, i: number, j: number, Ej: Point, R: Point, S: Point, proof: CompactProof): boolean {
  return guard(() => {
    // C8: defence in depth (callers decode Ej/R non-identity); an identity statement proves nothing about e_j.
    if (isIdentity(Ej) || isIdentity(R) || isIdentity(S)) return false;
    if (!inRange(proof.c) || !inRange(proof.s)) return false;
    const a1 = commit(G, Ej, proof.c, proof.s);
    const a2 = commit(R, S, proof.c, proof.s);
    return proof.c === hs('cp-dh', mh, u8(i), u8(j), pt(Ej), pt(R), pt(S), pt(a1), pt(a2));
  });
}

// ------------------------------------------------------------------ CDS 0/1 (§5.10.1)

export interface CdsProof {
  c0: Scalar;
  s0: Scalar;
  c1: Scalar;
  s1: Scalar;
}

export interface CdsStatement {
  ctx: Uint8Array;
  binder: Uint8Array;
  cid: string;
  oid: string;
  K: Point;
  ct: Ciphertext;
}

function cdsChallenge(st: CdsStatement, a0: Point, b0: Point, a1: Point, b1: Point): Scalar {
  return hs('cds01', st.ctx, st.binder, utf8(st.cid), utf8(st.oid), pt(st.K), pt(st.ct.A), pt(st.ct.B), pt(a0), pt(b0), pt(a1), pt(b1));
}

/** Deterministic CDS prover: all nonces derive from the 64-byte ballot seed xi (§5.11). */
export function cdsProve(st: CdsStatement, m: 0 | 1, r: Scalar, xi: Uint8Array): CdsProof {
  if (typeof m !== 'number' || !Number.isSafeInteger(m) || m < 0 || m > 1) {
    throw new QvCryptoError('E_ARG', 'CDS bit must be 0 or 1');
  }
  const cidB = utf8(st.cid);
  const oidB = utf8(st.oid);
  const mByte = u8(m);
  const mask = (-m) & 0xff;
  const temps: Uint8Array[] = [mByte];
  try {
    const w = hsNz('proof-w', xi, cidB, oidB, mByte);
    const cSim = hs('proof-csim', xi, cidB, oidB);
    const sSim = hs('proof-ssim', xi, cidB, oidB);
    const { A, B } = st.ct;
    // Unconditionally evaluate the real branch and both simulated branches (no secret branch or array index on m).
    const aRealB = pt(baseMul(w));
    const bRealB = pt(pointMul(st.K, w));
    const aSimB = pt(commit(G, A, cSim, sSim));
    const bSim0B = pt(commit(st.K, B, cSim, sSim));
    const bSim1B = pt(commit(st.K, pointSub(B, G), cSim, sSim));
    temps.push(aRealB, bRealB, aSimB, bSim0B, bSim1B);

    // mask === 0x00 (m=0): slot 0 is real, slot 1 is simulated on beta_1 = B - G.
    // mask === 0xff (m=1): slot 0 is simulated on beta_0 = B, slot 1 is real.
    const a0B = ctSelectBytes(aRealB, aSimB, mask);
    const b0B = ctSelectBytes(bRealB, bSim0B, mask);
    const a1B = ctSelectBytes(aSimB, aRealB, mask);
    const b1B = ctSelectBytes(bSim1B, bRealB, mask);
    temps.push(a0B, b0B, a1B, b1B);

    const c = hs('cds01', st.ctx, st.binder, cidB, oidB, pt(st.K), pt(A), pt(B), a0B, b0B, a1B, b1B);
    const cReal = scalarSub(c, cSim);
    const sReal = scalarAdd(w, scalarMul(cReal, r));

    const cRealB = sc(cReal);
    const sRealB = sc(sReal);
    const cSimB = sc(cSim);
    const sSimB = sc(sSim);
    temps.push(cRealB, sRealB, cSimB, sSimB);

    const c0B = ctSelectBytes(cRealB, cSimB, mask);
    const s0B = ctSelectBytes(sRealB, sSimB, mask);
    const c1B = ctSelectBytes(cSimB, cRealB, mask);
    const s1B = ctSelectBytes(sSimB, sRealB, mask);
    temps.push(c0B, s0B, c1B, s1B);

    return {
      c0: scalarFromBytes(c0B),
      s0: scalarFromBytes(s0B),
      c1: scalarFromBytes(c1B),
      s1: scalarFromBytes(s1B),
    };
  } finally {
    for (const buf of temps) wipe(buf);
  }
}

export function cdsVerify(st: CdsStatement, p: CdsProof): boolean {
  return guard(() => {
    if (![p.c0, p.s0, p.c1, p.s1].every(inRange)) return false;
    if (isIdentity(st.ct.A) || isIdentity(st.ct.B) || isIdentity(st.K)) return false;
    const beta1 = pointSub(st.ct.B, G);
    const a0 = commit(G, st.ct.A, p.c0, p.s0);
    const b0 = commit(st.K, st.ct.B, p.c0, p.s0);
    const a1 = commit(G, st.ct.A, p.c1, p.s1);
    const b1 = commit(st.K, beta1, p.c1, p.s1);
    const c = cdsChallenge(st, a0, b0, a1, b1);
    return scalarAdd(p.c0, p.c1) === c;
  });
}

// ------------------------------------------------------------------ selection-limit proof (§5.10.2)

export interface LimitStatement {
  ctx: Uint8Array;
  binder: Uint8Array;
  cid: string;
  L: number;
  K: Point;
  /** Sum of all alpha / beta of the contest (real + placeholders). */
  Asum: Point;
  Bsum: Point;
}

function limitChallenge(st: LimitStatement, a: Point, b: Point): Scalar {
  return hs('cp-limit', st.ctx, st.binder, utf8(st.cid), u32(st.L), pt(st.K), pt(st.Asum), pt(st.Bsum), pt(a), pt(b));
}

export function limitProve(st: LimitStatement, R: Scalar, xi: Uint8Array): CompactProof {
  const u = hsNz('limit-w', xi, utf8(st.cid));
  const a = baseMul(u);
  const b = pointMul(st.K, u);
  const c = limitChallenge(st, a, b);
  return { c, s: scalarAdd(u, scalarMul(c, R)) };
}

export function limitVerify(st: LimitStatement, p: CompactProof): boolean {
  return guard(() => {
    if (!Number.isInteger(st.L) || st.L < 0 || st.L > 0xffffffff) return false; // C6: u32 would throw RangeError
    if (!inRange(p.c) || !inRange(p.s) || isIdentity(st.K)) return false;
    const a = commit(G, st.Asum, p.c, p.s);
    const b = commit(st.K, pointSub(st.Bsum, baseMul(BigInt(st.L))), p.c, p.s);
    return p.c === limitChallenge(st, a, b);
  });
}

// ------------------------------------------------------------------ partial decryption (§5.16)

export interface DecStatement {
  ctx: Uint8Array;
  cid: string;
  oid: string;
  j: number;
  Yj: Point;
  A: Point;
  B: Point;
  M: Point;
}

function decChallenge(st: DecStatement, a: Point, b: Point): Scalar {
  return hs('cp-dec', st.ctx, utf8(st.cid), utf8(st.oid), u8(st.j), pt(st.Yj), pt(st.A), pt(st.B), pt(st.M), pt(a), pt(b));
}

/**
 * Computes M = [s_j]A and the Chaum-Pedersen proof. Nonce is hedged (QV-16 §5.4 `cp-dec-nonce`): secret, ctx, ids, the
 * trustee index, ciphertext points pt(A), pt(B) and 32 CSPRNG bytes. Binding the index also separates equal shares
 * held by distinct trustees (for example a threshold-one DKG) when their RNG outputs repeat.
 */
export function decProve(
  st: Omit<DecStatement, 'M'>,
  sj: Scalar,
  rng: Rng,
): { M: Point; proof: CompactProof } {
  const M = pointMul(st.A, sj);
  const full: DecStatement = { ...st, M };
  const sjBytes = sc(sj);
  let nonceEntropy: Uint8Array | undefined;
  let u: Scalar;
  try {
    nonceEntropy = rand32(rng);
    u = hsNz('cp-dec-nonce', sjBytes, st.ctx, utf8(st.cid), utf8(st.oid), u8(st.j), pt(st.A), pt(st.B), nonceEntropy);
  } finally {
    wipe(sjBytes);
    if (nonceEntropy !== undefined) wipe(nonceEntropy);
  }
  const a = baseMul(u);
  const b = pointMul(st.A, u);
  const c = decChallenge(full, a, b);
  return { M, proof: { c, s: scalarAdd(u, scalarMul(c, sj)) } };
}

export function decVerify(st: DecStatement, p: CompactProof): boolean {
  return guard(() => {
    if (isIdentity(st.Yj)) return false; // C8: a key share is never the identity (Y_j decode is non-identity)
    if (!inRange(p.c) || !inRange(p.s)) return false;
    const a = commit(G, st.Yj, p.c, p.s);
    const b = commit(st.A, st.M, p.c, p.s);
    return p.c === decChallenge(st, a, b);
  });
}

export interface SpoilDecStatement {
  ctx: Uint8Array;
  ballotCode: Uint8Array;
  cid: string;
  oid: string;
  j: number;
  Yj: Point;
  alpha: Point;
  beta: Point;
  M: Point;
}

function spoilChallenge(st: SpoilDecStatement, a: Point, b: Point): Scalar {
  return hs(
    'cp-dec-spoil',
    st.ctx,
    st.ballotCode,
    utf8(st.cid),
    utf8(st.oid),
    u8(st.j),
    pt(st.Yj),
    pt(st.alpha),
    pt(st.beta),
    pt(st.M),
    pt(a),
    pt(b),
  );
}

export function spoilDecProve(
  st: Omit<SpoilDecStatement, 'M'>,
  sj: Scalar,
  rng: Rng,
): { M: Point; proof: CompactProof } {
  const M = pointMul(st.alpha, sj);
  const full: SpoilDecStatement = { ...st, M };
  // The registry's cp-dec-nonce field list is (s_j, ctx, cid, oid, u8(j), pt(A), pt(B), rand32); for spoiled ballots the
  // ballot code is appended to the oid field (erratum E-12; IDs never contain 0x00) and (A, B) = (alpha, beta), so a
  // failed RNG cannot repeat u across different ballots, trustee indices or ciphertexts.
  const oidField = new Uint8Array([...utf8(st.oid), 0, ...st.ballotCode]);
  const sjBytes = sc(sj);
  let nonceEntropy: Uint8Array | undefined;
  let u: Scalar;
  try {
    nonceEntropy = rand32(rng);
    u = hsNz('cp-dec-nonce', sjBytes, st.ctx, utf8(st.cid), oidField, u8(st.j), pt(st.alpha), pt(st.beta), nonceEntropy);
  } finally {
    wipe(sjBytes);
    if (nonceEntropy !== undefined) wipe(nonceEntropy);
  }
  const a = baseMul(u);
  const b = pointMul(st.alpha, u);
  const c = spoilChallenge(full, a, b);
  return { M, proof: { c, s: scalarAdd(u, scalarMul(c, sj)) } };
}

export function spoilDecVerify(st: SpoilDecStatement, p: CompactProof): boolean {
  return guard(() => {
    if (isIdentity(st.Yj)) return false; // C8, as in decVerify: a key share is never the identity
    if (!inRange(p.c) || !inRange(p.s)) return false;
    const a = commit(G, st.Yj, p.c, p.s);
    const b = commit(st.alpha, st.M, p.c, p.s);
    return p.c === spoilChallenge(st, a, b);
  });
}
