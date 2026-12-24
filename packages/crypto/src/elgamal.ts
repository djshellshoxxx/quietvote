import { wipe } from './bytes.ts';
import { QvCryptoError } from './errors.ts';
import {
  G,
  IDENTITY,
  ORDER,
  baseMul,
  isIdentity,
  pointAdd,
  pointFromBytes,
  pointMul,
  pointSub,
  pointSum,
  pointToBytes,
  type Point,
  type Scalar,
} from './ristretto.ts';

/** Exponential ElGamal ciphertext: A = [r]G, B = [m]G + [r]K. */
export interface Ciphertext {
  A: Point;
  B: Point;
}

export function elgamalEncrypt(K: Point, m: bigint | number, r: Scalar): Ciphertext {
  if (isIdentity(K)) throw new QvCryptoError('E_IDENTITY', 'ElGamal key must not be identity');
  // C4: r must be a canonical non-zero scalar; r = l (or any multiple) would reduce to 0 and give A = O.
  if (typeof r !== 'bigint' || r <= 0n || r >= ORDER) throw new Error('ElGamal randomness must be in [1, l)');
  const valid = typeof m === 'number' ? Number.isSafeInteger(m) && m >= 0 && !Object.is(m, -0) : typeof m === 'bigint' && m >= 0n;
  if (!valid) throw new QvCryptoError('E_ARG', 'bad ElGamal plaintext');
  const isBit = typeof m === 'bigint' ? m <= 1n : m <= 1;
  const A = baseMul(r);
  const rK = pointMul(K, r);
  if (isBit) {
    // Constant-time vote-bit selection over { [0]G + [r]K, [1]G + [r]K } with zero branches on m in {0, 1}.
    // Computing both uniformly distributed candidates avoids pointMul's s === 0n early return and IDENTITY zero-limb timing.
    const b0 = pointToBytes(rK);
    const b1 = pointToBytes(pointAdd(G, rK));
    const sel = new Uint8Array(32);
    try {
      const mask = (-Number(m)) & 0xff;
      const invMask = mask ^ 0xff;
      for (let i = 0; i < 32; i++) sel[i] = (b0[i]! & invMask) | (b1[i]! & mask);
      return { A, B: pointFromBytes(sel) };
    } finally {
      wipe(b0);
      wipe(b1);
      wipe(sel);
    }
  }
  return { A, B: pointAdd(baseMul(BigInt(m)), rK) };
}

/**
 * Add an encryption of zero using fresh caller-supplied randomness in [1, ORDER).
 * The result encrypts the same plaintext with randomness old_r + r (mod ORDER).
 * Refuse cancellation to the identity A, which would reveal the plaintext point;
 * the caller must draw fresh randomness and retry. K must be non-identity.
 * This transforms ciphertexts only: existing proofs and signatures are invalidated
 * and must not be reused. It does not authorize modifying a submitted ballot.
 */
export function elgamalRerandomize(K: Point, ct: Ciphertext, r: Scalar): Ciphertext {
  if (isIdentity(K)) throw new Error('ElGamal key must not be identity');
  const result = ctAdd(ct, elgamalEncrypt(K, 0, r));
  if (isIdentity(result.A)) throw new Error('ElGamal randomness cancels to identity');
  return result;
}

export function ctAdd(x: Ciphertext, y: Ciphertext): Ciphertext {
  return { A: pointAdd(x.A, y.A), B: pointAdd(x.B, y.B) };
}
export function ctSum(cts: readonly Ciphertext[]): Ciphertext {
  return { A: pointSum(cts.map((c) => c.A)), B: pointSum(cts.map((c) => c.B)) };
}
export const ctZero = (): Ciphertext => ({ A: IDENTITY, B: IDENTITY });

/** Decrypt to the group element [m]G given the full secret x (tests only; production uses threshold shares). */
export function elgamalDecryptToPoint(ct: Ciphertext, x: Scalar): Point {
  return pointSub(ct.B, pointMul(ct.A, x));
}

export { G };
