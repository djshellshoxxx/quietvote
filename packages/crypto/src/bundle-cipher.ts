import { hkdf } from '@noble/hashes/hkdf.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { concatBytes, ctEqual, u8, utf8, wipe } from './bytes.ts';
import { QvCryptoError } from './errors.ts';
import type { Rng } from './rng.ts';

/**
 * Passphrase-encrypted container for local secret files (QV-17 trustee bundles). age-STYLE, not age-compatible:
 * a random 32-byte file key is wrapped under an scrypt-derived key (N = 2^logN, r = 8, p = 1, 16-byte salt) and
 * the payload is AES-256-GCM under HKDF(file key, payload nonce). A fresh file key, salt and nonces are drawn on
 * every seal. The whole header is bound as AAD of both AEAD layers.
 *
 *   magic "QVBUNDL1" | logN u8 | salt 16 | wrapNonce 12 | wrapped 48 | payloadNonce 12 | ct||tag
 */
const MAGIC = utf8('QVBUNDL1');
const HDR = MAGIC.length + 1 + 16 + 12 + 48 + 12;
export const BUNDLE_MIN_LOGN = 18;
/** C10: upper bound on the header work factor: 2^20 is ~1 GiB scrypt memory, read before any authentication. */
export const BUNDLE_MAX_LOGN = 20;
export const BUNDLE_DEFAULT_LOGN = 18;

export interface SealOpts {
  logN?: number;
  /** Extra authenticated (not encrypted) context, e.g. the election id. */
  aad?: Uint8Array;
  /** Test hook: permit logN < 18. Never set in production code. */
  allowWeak?: boolean;
}

async function aesKey(raw: Uint8Array, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const copy = new Uint8Array(raw);
  try {
    return await globalThis.crypto.subtle.importKey('raw', copy, { name: 'AES-GCM' }, false, [usage]);
  } finally {
    wipe(copy);
  }
}

async function kdf(passphrase: Uint8Array, salt: Uint8Array, logN: number): Promise<Uint8Array> {
  return scryptAsync(passphrase, concatBytes(utf8('qv-bundle-v1'), salt), { N: 2 ** logN, r: 8, p: 1, dkLen: 32, maxmem: 128 * 8 * (2 ** logN + 2) + 65536 });
}

function payloadKey(fileKey: Uint8Array, nonce: Uint8Array): Uint8Array {
  return hkdf(sha256, fileKey, nonce, utf8('qv-bundle-v1/payload'), 32);
}

export async function sealWithPassphrase(plaintext: Uint8Array, passphrase: string, rng: Rng, opts: SealOpts = {}): Promise<Uint8Array> {
  const logN = opts.logN ?? BUNDLE_DEFAULT_LOGN;
  if (!Number.isInteger(logN) || logN > BUNDLE_MAX_LOGN || logN < (opts.allowWeak === true ? 4 : BUNDLE_MIN_LOGN)) throw new QvCryptoError('E_ARG', 'scrypt work factor out of range');
  if (passphrase.length === 0) throw new QvCryptoError('E_ARG', 'empty passphrase');
  const salt = rng.bytes(16);
  const wrapNonce = rng.bytes(12);
  const payloadNonce = rng.bytes(12);
  const fileKey = rng.bytes(32);
  let pw: Uint8Array | undefined;
  let wrapKey: Uint8Array | undefined;
  let fileKeyCopy: Uint8Array<ArrayBuffer> | undefined;
  let pk: Uint8Array | undefined;
  let ptCopy: Uint8Array<ArrayBuffer> | undefined;
  try {
    pw = utf8(passphrase.normalize('NFKC'));
    wrapKey = await kdf(pw, salt, logN);
    const head = concatBytes(MAGIC, u8(logN), salt, wrapNonce);
    const aad = concatBytes(head, opts.aad ?? new Uint8Array(0));
    fileKeyCopy = new Uint8Array(fileKey);
    const wrapped = new Uint8Array(
      await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(wrapNonce), additionalData: new Uint8Array(aad), tagLength: 128 }, await aesKey(wrapKey, 'encrypt'), fileKeyCopy),
    );
    const hdr = concatBytes(head, wrapped, payloadNonce);
    pk = payloadKey(fileKey, payloadNonce);
    ptCopy = new Uint8Array(plaintext);
    const body = new Uint8Array(
      await globalThis.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: new Uint8Array(12), additionalData: new Uint8Array(concatBytes(hdr, opts.aad ?? new Uint8Array(0))), tagLength: 128 },
        await aesKey(pk, 'encrypt'),
        ptCopy,
      ),
    );
    return concatBytes(hdr, body);
  } finally {
    // Best-effort cleanup also covers KDF, key-import and AEAD failures (QV-30 S3).
    wipe(fileKey);
    if (fileKeyCopy !== undefined) wipe(fileKeyCopy);
    if (pw !== undefined) wipe(pw);
    if (wrapKey !== undefined) wipe(wrapKey);
    if (pk !== undefined) wipe(pk);
    if (ptCopy !== undefined) wipe(ptCopy);
  }
}

/** Throws E_AEAD on a wrong passphrase or any tampering, E_PARSE on a malformed container. */
export async function openWithPassphrase(
  file: Uint8Array,
  passphrase: string,
  opts: Pick<SealOpts, 'aad' | 'allowWeak'> & { /** Lower cap for the header work factor, e.g. the value the caller seals with. */ maxLogN?: number } = {},
): Promise<Uint8Array> {
  if (opts.maxLogN !== undefined && (!Number.isInteger(opts.maxLogN) || opts.maxLogN < (opts.allowWeak === true ? 4 : BUNDLE_MIN_LOGN) || opts.maxLogN > BUNDLE_MAX_LOGN)) throw new QvCryptoError('E_ARG', 'scrypt work factor cap out of range');
  if (file.length < HDR + 16 || !ctEqual(file.subarray(0, MAGIC.length), MAGIC)) throw new QvCryptoError('E_PARSE', 'not a QV bundle');
  const logN = file[MAGIC.length]!;
  if (logN > Math.min(BUNDLE_MAX_LOGN, opts.maxLogN ?? BUNDLE_MAX_LOGN) || logN < (opts.allowWeak === true ? 4 : BUNDLE_MIN_LOGN)) throw new QvCryptoError('E_PARSE', 'unacceptable scrypt work factor');
  let o = MAGIC.length + 1;
  const salt = file.subarray(o, (o += 16));
  const wrapNonce = file.subarray(o, (o += 12));
  const head = file.subarray(0, o);
  const wrapped = file.subarray(o, (o += 48));
  const payloadNonce = file.subarray(o, (o += 12));
  const hdr = file.subarray(0, o);
  const extra = opts.aad ?? new Uint8Array(0);
  const pw = utf8(passphrase.normalize('NFKC'));
  let wrapKey: Uint8Array | undefined;
  let fileKey: Uint8Array | undefined;
  let pk: Uint8Array | undefined;
  try {
    try {
      wrapKey = await kdf(pw, salt, logN);
      try {
        fileKey = new Uint8Array(
          await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(wrapNonce), additionalData: new Uint8Array(concatBytes(head, extra)), tagLength: 128 }, await aesKey(wrapKey, 'decrypt'), new Uint8Array(wrapped)),
        );
      } catch {
        throw new QvCryptoError('E_AEAD', 'wrong passphrase or corrupted bundle');
      }
    } finally {
      if (wrapKey !== undefined) wipe(wrapKey);
      wipe(pw);
    }
    pk = payloadKey(fileKey, payloadNonce);
    try {
      return new Uint8Array(
        await globalThis.crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: new Uint8Array(12), additionalData: new Uint8Array(concatBytes(hdr, extra)), tagLength: 128 },
          await aesKey(pk, 'decrypt'),
          new Uint8Array(file.subarray(o)),
        ),
      );
    } catch {
      throw new QvCryptoError('E_AEAD', 'bundle payload authentication failed');
    }
  } finally {
    // Cover KDF and payload-key derivation exceptions as well as AEAD errors.
    if (fileKey !== undefined) wipe(fileKey);
    if (pk !== undefined) wipe(pk);
  }
}
