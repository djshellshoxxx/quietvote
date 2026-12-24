import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, u8, utf8, wipe } from './bytes.ts';
import { QvCryptoError } from './errors.ts';
import type { Rng } from './rng.ts';
import {
  baseMul,
  pointFromBytes,
  pointMul,
  pointToBytes,
  scalarFromBytes,
  scalarRandomNonZero,
  scalarToBytes,
  type Point,
  type Scalar,
} from './ristretto.ts';

export interface EncryptedShare {
  R: Uint8Array; // 32
  ct: Uint8Array; // 32
  tag: Uint8Array; // 16
}

const ZERO_IV = new Uint8Array(12);

function deriveKey(mh: Uint8Array, S: Point, i: number, j: number, R: Uint8Array): Uint8Array {
  const info = concatBytes(utf8('qv1-r255-sha2/dkg-share'), u8(i), u8(j), R);
  const sBytes = pointToBytes(S);
  try {
    return hkdf(sha256, sBytes, mh, info, 32);
  } finally {
    wipe(sBytes);
  }
}
function aad(mh: Uint8Array, i: number, j: number, R: Uint8Array): Uint8Array {
  return concatBytes(mh, u8(i), u8(j), R);
}

async function aes(key: Uint8Array, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const raw = new Uint8Array(key);
  try {
    return await globalThis.crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [usage]);
  } finally {
    wipe(raw);
  }
}

/** §5.7.4: ephemeral-static DH to E_j, HKDF-SHA-256, AES-256-GCM with a single-use key and zero IV. */
export async function encryptShare(
  mh: Uint8Array,
  i: number,
  j: number,
  Ej: Point,
  y: Scalar,
  rng: Rng,
): Promise<EncryptedShare> {
  // C1: an identity E_j makes S = O, so the share key would be derivable from public data.
  if (Ej.is0()) throw new QvCryptoError('E_IDENTITY', 'recipient key is the identity');
  const r = scalarRandomNonZero(rng);
  const R = pointToBytes(baseMul(r));
  const S = pointMul(Ej, r);
  const rawKey = deriveKey(mh, S, i, j, R);
  let yBytes: Uint8Array | undefined;
  let ptCopy: Uint8Array<ArrayBuffer> | undefined;
  try {
    const key = await aes(rawKey, 'encrypt');
    yBytes = scalarToBytes(y);
    ptCopy = new Uint8Array(yBytes);
    const out = new Uint8Array(
      await globalThis.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: new Uint8Array(ZERO_IV), additionalData: new Uint8Array(aad(mh, i, j, R)), tagLength: 128 },
        key,
        ptCopy,
      ),
    );
    return { R, ct: out.slice(0, 32), tag: out.slice(32) };
  } finally {
    wipe(rawKey);
    if (yBytes !== undefined) wipe(yBytes);
    if (ptCopy !== undefined) wipe(ptCopy);
  }
}

/**
 * Decrypts given the DH value S (= [e_j]R, or the value revealed in a complaint).
 * Throws E_AEAD on authentication failure and E_SCALAR_RANGE on a non-canonical plaintext.
 */
export async function decryptShareWithDh(mh: Uint8Array, i: number, j: number, S: Point, pkg: EncryptedShare): Promise<Scalar> {
  if (pkg.ct.length !== 32 || pkg.tag.length !== 16 || pkg.R.length !== 32) throw new QvCryptoError('E_LENGTH', 'bad share package');
  const rawKey = deriveKey(mh, S, i, j, pkg.R);
  let pt: Uint8Array | undefined;
  try {
    const key = await aes(rawKey, 'decrypt');
    try {
      pt = new Uint8Array(
        await globalThis.crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: new Uint8Array(ZERO_IV), additionalData: new Uint8Array(aad(mh, i, j, pkg.R)), tagLength: 128 },
          key,
          new Uint8Array(concatBytes(pkg.ct, pkg.tag)),
        ),
      );
    } catch {
      throw new QvCryptoError('E_AEAD', 'share authentication failed');
    }
    return scalarFromBytes(pt);
  } finally {
    wipe(rawKey);
    if (pt !== undefined) wipe(pt);
  }
}

export async function decryptShare(mh: Uint8Array, i: number, j: number, ej: Scalar, pkg: EncryptedShare): Promise<Scalar> {
  const R = pointFromBytes(pkg.R, { nonIdentity: true });
  return decryptShareWithDh(mh, i, j, pointMul(R, ej), pkg);
}
