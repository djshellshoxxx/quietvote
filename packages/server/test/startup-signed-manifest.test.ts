// QV-12-REQ-003: after the manifest is signed, the instance admin cannot replace it, add voters or mint invites.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bytesToHex, jcs } from '@quietvote/crypto';
import { manifestHash, signRecordRaw } from '@quietvote/protocol';
import { fullElection } from './helpers/full.ts';
import { kp, type World } from './helpers/world.ts';

const admin = kp('signed-manifest-admin', 'instance-admin');

async function snapshot(w: World): Promise<unknown> {
  const rt = (await w.server.pool.get(w.electionId))!;
  return { tree: rt.log.size, root: bytesToHex(rt.log.root()), voters: rt.edb.voterCount(), pinned: rt.edb.pinnedRoll()?.root ?? null,
    invites: rt.edb.invites(undefined, undefined, 100).map((i) => [i.invite_id, i.state]), draft: rt.edb.row().draft };
}

test('instance admin cannot alter a signed manifest, add voters or mint invites', { timeout: 120_000 }, async () => {
  const w = await fullElection('signed-manifest-admin', { stopAt: 'READY', server: { adminKeys: [bytesToHex(admin.publicKey)] } });
  try {
    const path = `/api/v1/elections/${w.electionId}`, before = await snapshot(w);
    for (const [method, target, body] of [
      ['POST', `${path}/invites`, { count: 1 }],
      ['PUT', `${path}/pinned-roll`, { pinned_roll: [bytesToHex(admin.publicKey)] }],
      ['PUT', `${path}/draft`, { title: 'Admin edit' }],
    ] as const) {
      const r = await w.signed(method, target, body, admin, w.idemKey());
      assert.equal(r.status, 404, `${method} ${target}: ${r.text}`);
    }
    // A replacement manifest signed only with the admin key is refused on the log, whoever submits the entry.
    const altered = { ...w.manifest, title: 'Admin replacement' };
    const sig = signRecordRaw(admin.secretKey, admin.publicKey, manifestHash(altered), 'manifest', altered);
    for (const author of [admin, w.owner]) {
      const r = await w.post('manifest', author, { body: altered, sigs: [sig] });
      assert.ok(r.status >= 400 && r.status < 500, `manifest append: ${r.status} ${r.text}`);
    }
    assert.deepEqual(await snapshot(w), before);
    const rt = (await w.server.pool.get(w.electionId))!;
    assert.equal(bytesToHex(jcs(rt.st.manifest)), bytesToHex(jcs(w.manifest)));
  } finally { await w.stop(); }
});
