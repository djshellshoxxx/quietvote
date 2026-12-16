// TEST-ONLY STUB of @quietvote/crypto for the schema cross-check (B2A-SCHEMAS).
// NEVER FOR PRODUCTION. This file carries the real package name but is not the real package.
// It refuses to load unless QV_TEST_ONLY_CRYPTO_STUB=1 is set (validate_schemas.py sets it for its driver only).
// Replicates only the functions reached by packages/protocol/src/{manifest,schema,merkle}.ts
// with exact logic from packages/crypto/src/bytes.ts (HEX_RE, hexToBytes, isHex).
// ed25519IsStrictPoint is NOT real: it returns true for any 32-byte input, so curve-point
// validity is not exercised by this cross-check. Never used by product code.
import { createHash } from 'node:crypto';

if (process.env.QV_TEST_ONLY_CRYPTO_STUB !== '1') {
  throw new Error('TEST-ONLY crypto stub refused: set QV_TEST_ONLY_CRYPTO_STUB=1 (cross-check driver only). NEVER FOR PRODUCTION.');
}

const HEX_RE = /^(?:[0-9a-f]{2})*$/;

export function isHex(h, byteLen) {
  if (typeof h !== 'string' || !HEX_RE.test(h)) return false;
  return byteLen === undefined || h.length === 2 * byteLen;
}

export function hexToBytes(h, expectLen) {
  if (typeof h !== 'string' || !HEX_RE.test(h)) throw new Error('E_PARSE bad hex');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  if (expectLen !== undefined && out.length !== expectLen) throw new Error('E_LENGTH bad hex length');
  return out;
}

export function bytesToHex(b) {
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function concatBytes(...parts) {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function u32(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, false);
  return b;
}

export function sha256(bytes) {
  return new Uint8Array(createHash('sha256').update(bytes).digest());
}

export function h256() { throw new Error('stub: h256 not needed for validateManifest'); }
export function jcs() { throw new Error('stub: jcs not needed for validateManifest'); }

// NOT REAL: accepts any 32-byte value. See header comment.
export function ed25519IsStrictPoint(bytes) { return bytes.length === 32; }
