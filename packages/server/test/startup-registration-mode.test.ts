// QV-09-REQ-018: instance registration_mode open / token / closed, one test per mode.
import test from 'node:test';
import assert from 'node:assert/strict';
import { b64u } from '@quietvote/board';
import type { ServerOptions } from '../src/config.ts';
import { World, kp } from './helpers/world.ts';

interface Expectation { token?: string; status: number }
const modes: [NonNullable<ServerOptions['registrationMode']>, Expectation[]][] = [
  ['open', [{ status: 201 }]],
  ['token', [{ status: 403 }, { token: 'wrong-token', status: 403 }, { token: 'the-token', status: 201 }]],
  ['closed', [{ status: 403 }, { token: 'the-token', status: 403 }]],
];

for (const [mode, expected] of modes) test(`registration_mode ${mode} governs organization registration`, async () => {
  const w = new World({ seed: `mode-${mode}`, n: 3, t: 2, voters: 0, server: { registrationMode: mode, registrationTokens: ['the-token'] } });
  await w.start();
  try {
    assert.equal((await w.get('/api/v1/instance')).json.registration_mode, mode);
    for (const [i, { token, status }] of expected.entries()) {
      const owner = kp(`mode-${mode}`, `owner-${i}`);
      const body = { name: 'Riverside Co-op', owner_key: { pk: b64u(owner.publicKey), alg: 'ed25519' },
        ...(token === undefined ? {} : { registration_token: token }) };
      const r = await w.req('POST', '/api/v1/orgs', body, { key: owner, headers: w.idemKey() });
      assert.equal(r.status, status, r.text);
      if (status === 403) assert.equal(r.json.code, 'REGISTRATION_CLOSED');
      assert.equal(w.server.env.control.keyAnyById(r.json.keys?.[0]?.key_id ?? 'none') !== undefined, status === 201);
    }
    const stored = w.server.env.control.db.prepare('SELECT COUNT(*) AS n FROM org').get()!['n'];
    assert.equal(stored, expected.filter((e) => e.status === 201).length, 'a refused registration stores nothing');
  } finally { await w.stop(); }
});
