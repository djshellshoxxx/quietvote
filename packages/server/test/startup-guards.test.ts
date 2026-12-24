// QV-12-REQ-006 (no append under a protocol this build lacks) and QV-12-REQ-004 (fail closed on a clock behind the log).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROTO_ID, manifestHash } from '@quietvote/protocol';
import { fullElection } from './helpers/full.ts';
import { World, type Resp } from './helpers/world.ts';

const entriesPath = (w: World): string => `/api/v1/elections/${w.electionId}/log/entries?from=0&limit=1000`;
const size = async (w: World): Promise<number> => { const r = await w.get(entriesPath(w)); assert.equal(r.status, 200, r.text); return r.json.entries.length; };

async function assertRefused(w: World, send: () => Promise<Resp>): Promise<void> {
  const before = await size(w);
  const refused = await send();
  assert.equal(refused.status, 503, refused.text);
  assert.equal(refused.json.code, 'LOG_UNAVAILABLE');
  assert.equal(refused.json.reason, 'E_VERSION');
  assert.equal(refused.json.retryable, false);
  assert.equal(await size(w), before);
  assert.equal((await w.get(`/api/v1/elections/${w.electionId}`)).status, 200);
}

test('after a restart, an election whose stored manifest names another protocol id refuses appends', { timeout: 600_000 }, async () => {
  const w = new World({ seed: 'proto-guard', n: 3, t: 2, voters: 4, witnessQuorum: 0 });
  try {
    await w.start();
    await w.setupOrgAndElection();
    await w.registerVoters();
    // Stands in for a build with another protocol: its own validator admitted the manifest, so the server's is bypassed here.
    w.manifest = { ...w.buildManifest(), proto: 'qv9-unsupported' };
    w.mh = manifestHash(w.manifest);
    const entry = w.entry('manifest', w.owner, w.multi(w.mh, w.manifest as unknown as { type: string }));
    const appended = (await w.server.pool.get(w.electionId))!.log.append(entry.headerBytes, entry.body);
    assert.ok(appended.ok, JSON.stringify(appended));
    w.tick();
    await w.server.stop();
    await w.start(); // the instance still starts: the refusal is per election
    const marker = w.multi(w.mh, { proto: PROTO_ID, type: 'marker', name: 'dkg-open' } as { type: string });
    await assertRefused(w, () => w.post('ceremony_start', w.coord[0]!, marker));
    const other = await w.signed('POST', `/api/v1/orgs/${w.orgId}/elections`, { title: 'Other' }, w.owner, w.idemKey());
    assert.equal(other.status, 201, other.text);
    assert.equal((await w.get(`/api/v1/elections/${other.json.election_id}`)).status, 200);
  } finally { await w.stop(); }
});

test('an open election under an unsupported protocol id refuses ballots and controls', { timeout: 600_000 }, async () => {
  const w = await fullElection('proto-guard-open', { stopAt: 'OPEN' });
  try {
    const rt = (await w.server.pool.get(w.electionId))!;
    rt.st.manifest = { ...rt.st.manifest!, proto: 'qv9-unsupported' };
    await assertRefused(w, () => w.cast(0, { budget: ['yes'], chair: ['ann'] }));
    await assertRefused(w, () => w.post('notice', w.coord[0]!, w.control('pause')));
  } finally { await w.stop(); }
});

test('appends are refused while the server clock is more than 1 s behind the last entry', { timeout: 600_000 }, async () => {
  const w = await fullElection('clock-guard', { stopAt: 'OPEN' });
  try {
    const c0 = w.coord[0]!;
    await w.ok('notice', c0, w.control('pause'));
    const last = w.clock - 3000; // World.ok ticks 3 s after the accepted append
    const before = await size(w);
    w.clock = last - 2000;
    const refused = await w.post('notice', c0, w.control('resume'));
    assert.equal(refused.status, 503, refused.text);
    assert.equal(refused.json.code, 'LOG_UNAVAILABLE');
    assert.equal(refused.json.reason, 'CLOCK_ROLLBACK');
    assert.equal(await size(w), before);
    assert.equal((await w.get(`/api/v1/elections/${w.electionId}`)).status, 200);
    w.clock = last - 1000; // exactly 1 s is not "more than 1 s"
    const resumed = await w.post('notice', c0, w.control('resume'));
    assert.equal(resumed.status, 201, resumed.text);
    assert.equal(await size(w), before + 1);
  } finally { await w.stop(); }
});
