// @verifies QV-09-REQ-015, QV-18-REQ-031, QV-28-REQ-013
// QV-28 §11.2: an ARCHIVED, CANCELLED, ABORTED or IMPORTED election is deleted only after a public export of its final tree
// exists and is acknowledged, or 30 days after its deletion notice. The imported case is in imports.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bytesToHex } from '@quietvote/crypto';
import { EXPORT_DELETE_GRACE_MS } from '../src/export-model.ts';
import { waitJob } from './helpers/full.ts';
import { World, kp } from './helpers/world.ts';

const admin = kp('delete-after-export', 'admin');
const binding = (r: any): { tree_size: number; root_hash: string; sha256: string } => ({ tree_size: r.tree_size, root_hash: r.root_hash, sha256: r.sha256 });

async function ended(seed: string, how: 'CANCELLED' | 'ABORTED'): Promise<World> {
  const w = new World({ seed, n: 3, t: 2, voters: 3, server: { adminKeys: [bytesToHex(admin.publicKey)] } });
  await w.start(); await w.setupOrgAndElection(); await w.registerVoters();
  assert.equal((await w.publishManifest()).status, 201);
  if (how === 'ABORTED') {
    w.tick();
    assert.equal((await w.post('ceremony_start', w.coord[0]!, w.marker('dkg-open', w.mh))).status, 201);
  }
  w.tick();
  const r = how === 'CANCELLED' ? await w.post('election_cancel', w.coord[0]!, w.control('cancel'))
    : await w.post('ceremony_abort', w.coord[0]!, w.control('abort'));
  assert.equal(r.status, 201, r.text);
  return w;
}
const path = (w: World): string => `/api/v1/elections/${w.electionId}`;
const remove = (w: World) => w.signed('DELETE', path(w), { confirm: 'Annual meeting' });
async function refused(w: World, unmet: RegExp): Promise<void> {
  const r = await remove(w);
  assert.equal(r.status, 409, r.text);
  assert.equal(r.json.code, 'STATE_CONFLICT');
  assert.match(r.json.detail, unmet);
}
async function makeExport(w: World): Promise<any> {
  const response = await w.signed('POST', `${path(w)}/exports`, { kind: 'public' }, w.owner, w.idemKey());
  assert.equal(response.status, 202, response.text);
  const job = await waitJob(w, response.json.job_id);
  assert.equal(job.state, 'done', JSON.stringify(job));
  return (await w.signed('GET', job.result_ref)).json;
}
const deletions = (w: World): any[] =>
  w.server.env.control.db.prepare("SELECT * FROM operator_audit WHERE action='election.delete'").all();

for (const state of ['CANCELLED', 'ABORTED'] as const) {
  test(`${state}: refused without an export, then without notice or acknowledgement, then for one millisecond short of 30 days`, { timeout: 180_000 }, async () => {
    const w = await ended(`delete-${state.toLowerCase()}`, state);
    try {
      await refused(w, /unmet condition: no recorded public export/);
      const record = await makeExport(w);
      await refused(w, /unmet condition: .*neither an explicit acknowledgement/);
      w.tick(40 * 86_400); // the age of an export nobody was told about counts for nothing
      await refused(w, /neither an explicit acknowledgement/);
      const notice = await w.signed('POST', record.deletion_notice_url, binding(record), w.owner, w.idemKey());
      assert.equal(notice.status, 200, notice.text);
      const rt = (await w.server.pool.get(w.electionId))!;
      const noticed = rt.edb.publicExport(record.export_id)!.notice_at!;
      w.clock = noticed + EXPORT_DELETE_GRACE_MS - 1;
      await refused(w, /neither an explicit acknowledgement/);
      w.clock = noticed + EXPORT_DELETE_GRACE_MS;
      assert.equal((await remove(w)).status, 202);
      assert.equal(w.server.env.control.election(w.electionId), undefined);
      const rows = deletions(w);
      assert.equal(rows.length, 2, 'the tombstone row and, for the organizer route as for the admin one, who asked');
      assert.ok(rows.some((r) => r.actor !== 'system'));
      assert.equal(JSON.stringify(rows).includes('Annual meeting'), false);
    } finally { await w.stop(); }
  });
}

test('an acknowledgement allows deletion at once, and the retention sweep alone never deletes an election', { timeout: 180_000 }, async () => {
  const w = await ended('delete-ack', 'CANCELLED');
  try {
    w.tick(400 * 86_400);
    await w.server.retention.runOnce();
    assert.ok(w.server.env.control.election(w.electionId), 'retention purges personal data, not elections');
    const record = await makeExport(w);
    assert.equal((await w.signed('POST', record.acknowledgement_url, binding(record), w.owner, w.idemKey())).status, 200);
    assert.equal((await remove(w)).status, 202);
  } finally { await w.stop(); }
});
