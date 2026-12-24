// QV-30-REQ-007: request nonces come from the shared system source; when it fails nothing is signed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { systemRng } from '@quietvote/crypto';
import { qvSigHeader } from '../src/api/signing.ts';

const cfg = (signed: Uint8Array[]) => ({
  signer: { publicKey: new Uint8Array(32), sign: async (m: Uint8Array) => { signed.push(m); return new Uint8Array(64); } },
  audience: 'qv:test@https://example.test', now: () => 1,
});
const header = (signed: Uint8Array[]) => qvSigHeader(cfg(signed), 'POST', '/x', new Uint8Array(0));

test('the default nonce is 16 fresh bytes from systemRng', async (t) => {
  const source = t.mock.method(systemRng, 'bytes');
  const nonces = [await header([]), await header([])].map((h) => /nonce=([\w-]+),/.exec(h)![1]!);
  assert.deepEqual(source.mock.calls.map((c) => c.arguments[0]), [16, 16]);
  assert.deepEqual(nonces.map((n) => Buffer.from(n, 'base64url').length), [16, 16]);
  assert.notEqual(nonces[0], nonces[1]);
});

test('a failing random source fails closed: no signature over a zero or earlier nonce', async (t) => {
  await header([]);
  t.mock.method(globalThis.crypto, 'getRandomValues', () => { throw new Error('entropy unavailable'); });
  const signed: Uint8Array[] = [];
  await assert.rejects(header(signed), /entropy unavailable/);
  assert.equal(signed.length, 0);
});
