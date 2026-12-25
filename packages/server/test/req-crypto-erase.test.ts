// @verifies QV-28-REQ-009
// Deleting an election removes its wrapped data key, so ciphertext that survives elsewhere can no longer be decrypted.
// Scope: DEK-sealed values only. The KEK itself stays at <dataDir>/kek/kek.bin, next to the databases it protects.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { utf8 } from '@quietvote/crypto';
import { open } from '../src/kek.ts';
import { World } from './helpers/world.ts';

const holds = (dir: string, needle: Buffer): string[] => readdirSync(dir, { recursive: true, encoding: 'utf8' })
  .filter((f) => statSync(join(dir, f)).isFile() && readFileSync(join(dir, f)).includes(needle));

test('after election deletion no retained key opens its sealed data and the wrapped key is gone from disk', async () => {
  const w = new World({ seed: 'crypto-erase', n: 3, t: 2, voters: 0 });
  await w.start();
  try {
    await w.setupOrgAndElection();
    const doomed = w.electionId, sentinel = 'synthetic-contact-sentinel@example.invalid';
    assert.equal((await w.signed('POST', `/api/v1/elections/${doomed}/invites`, { items: [{ contact: sentinel }] }, w.owner, w.idemKey())).status, 201);
    const other = (await w.signed('POST', `/api/v1/orgs/${w.orgId}/elections`, { title: 'Kept' }, w.owner, w.idemKey())).json.election_id as string;
    const env = w.server.env, kek = Buffer.from(env.kek.unsafeExport()), rt = (await w.server.pool.get(doomed))!;
    const wrapped = Buffer.from(env.control.election(doomed)!.dek_wrapped!);
    const keptWrapped = Buffer.from(env.control.election(other)!.dek_wrapped!);
    const sealed = Buffer.from(rt.edb.db.prepare('SELECT contact_enc FROM voter_invite').get()!['contact_enc'] as Uint8Array);
    const logKey = Buffer.from(rt.edb.row().log_sk_enc!);
    const dek = open(kek, wrapped, `dek:${doomed}`);
    assert.deepEqual(open(dek, sealed, 'contact'), utf8(sentinel), 'the sentinel is readable before deletion');
    assert.deepEqual(holds(w.dir, Buffer.from(sentinel)), [], 'and never stored in clear');
    assert.ok(holds(w.dir, wrapped).length > 0);

    assert.equal((await w.signed('DELETE', `/api/v1/elections/${doomed}`, { confirm: 'Annual meeting' })).status, 202);
    assert.equal(env.control.election(doomed), undefined);
    await w.server.stop();

    assert.ok(!existsSync(join(w.dir, 'elections', doomed.slice(0, 2), `${doomed}.sqlite`)));
    assert.deepEqual(holds(w.dir, wrapped), [], 'no database, journal or free page keeps the wrapped key');
    assert.deepEqual(holds(w.dir, sealed), []);
    // Even holding the ciphertext from before deletion, what the instance retains cannot open it.
    for (const [key, aad] of [[kek, 'contact'], [open(kek, keptWrapped, `dek:${other}`), 'contact']] as const) {
      assert.throws(() => open(key, sealed, aad));
      assert.throws(() => open(key, logKey, 'log_sk'));
    }
    assert.throws(() => open(kek, keptWrapped, `dek:${doomed}`), 'another wrapped key cannot stand in');
  } finally { await w.stop(); }
});
