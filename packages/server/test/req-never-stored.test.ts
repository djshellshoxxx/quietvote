// @verifies QV-28-REQ-006
// Network and device identifiers and client-held secrets offered to the server must not reach any file or log line.
// Ballot plaintext, voter and trustee keys are scanned by privacy-markers.test.ts; column names by startup-columns.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { b64u } from '@quietvote/board';
import { makeCast } from '@quietvote/protocol';
import { signRequest } from '../src/index.ts';
import { World } from './helpers/world.ts';

const CANARY = {
  'x-forwarded-for': '203.0.113.201', 'x-real-ip': '198.51.100.202', forwarded: 'for=192.0.2.203',
  'user-agent': 'CanaryAgent/7.7 (device-model-canary)', 'accept-language': 'xx-canary-locale',
  'sec-ch-ua-platform': 'canary-platform', 'x-device-id': 'canary-device-fingerprint-0001', cookie: 'session=canary-cookie-value',
};
const SECRETS = { passphrase: 'canary trustee passphrase words', secret_key: 'canary-voter-secret-key-0001', share: 'canary-trustee-share-0001', fingerprint: 'canary-browser-fingerprint-0001' };

test('identifiers and client secrets sent on write paths are not persisted or logged', async () => {
  const w = new World({ seed: 'never-stored', n: 3, t: 2, voters: 3, witnessQuorum: 0 });
  await w.start();
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => real(input, { ...init, headers: { ...CANARY, ...(init?.headers as Record<string, string>) } });
  try {
    await w.setupOrgAndElection();
    const base = `/api/v1/elections/${w.electionId}`;
    const invites = (await w.signed('POST', `${base}/invites`, { count: 3 }, w.owner, w.idemKey())).json.invites as { code: string }[];
    for (const [i, voter] of w.voters.entries()) {
      // A client that sends a secret in an extra field is refused, and the refusal keeps nothing of it.
      const leaky = await w.req('POST', `${base}/registrations`, { ...w.registrationBody(invites[i]!.code, voter), ...SECRETS });
      assert.equal(leaky.status, 400, leaky.text);
      assert.equal((await w.req('POST', `${base}/registrations`, w.registrationBody(invites[i]!.code, voter))).status, 201);
    }
    w.rollHex = w.voters.map((v) => Buffer.from(v.publicKey).toString('hex')).sort();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    assert.equal((await w.open()).status, 201);
    const ballot = w.build(0, { budget: ['yes'], chair: ['ann'] });
    const entry = w.entry('ballot', w.voters[0]!, makeCast(w.params, w.voters[0]!.secretKey, ballot));
    const extra = await w.req('POST', `${base}/log/entries`, { header: b64u(entry.headerBytes), body: b64u(entry.body), ...SECRETS });
    assert.equal(extra.status, 400, extra.text);
    assert.equal((await w.submit(entry.headerBytes, entry.body)).status, 201);
    // A signed management call carries the same headers.
    const auth = signRequest(w.owner.secretKey, w.owner.publicKey, 'GET', `${base}/invites`, w.audience, new Uint8Array(), w.nowSec, w.rng.bytes(16));
    assert.equal((await real(w.base + `${base}/invites`, { headers: { ...CANARY, authorization: auth } })).status, 200);
    await w.server.stop();

    const needles = [...Object.values(CANARY), ...Object.values(SECRETS), '127.0.0.1'];
    const surfaces: [string, Buffer][] = [['log', Buffer.from(w.logs.join('\n'))],
      ...readdirSync(w.dir, { recursive: true, encoding: 'utf8' }).filter((f) => statSync(join(w.dir, f)).isFile())
        .map((f): [string, Buffer] => [f, readFileSync(join(w.dir, f))])];
    assert.ok(surfaces.length > 3 && w.logs.length > 0);
    for (const [name, bytes] of surfaces) for (const needle of needles) assert.ok(!bytes.includes(needle), `${name} holds ${needle}`);
  } finally { globalThis.fetch = real; await w.stop(); }
});
