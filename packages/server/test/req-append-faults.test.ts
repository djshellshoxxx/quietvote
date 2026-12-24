// @verifies QV-01-REQ-006
// Every log append funnels through one transaction. Fail that transaction at commit for each entry type a whole election
// produces: the caller must see a failure and nothing may change, in memory, on disk or after reopen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeHeader } from '@quietvote/board';
import { signRecord } from '@quietvote/protocol';
import type { ElectionRuntime } from '../src/election.ts';
import { World, type Resp } from './helpers/world.ts';

async function snapshot(w: World): Promise<unknown> {
  const rt = (await w.server.pool.get(w.electionId))!;
  const count = (table: string): number => Number(rt.edb.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!['n']);
  return { size: rt.log.size, root: Buffer.from(rt.log.root()).toString('hex'), state: rt.logState,
    entries: count('log_entry'), checkpoints: count('checkpoint'), events: count('event'), intents: count('append_completion'),
    ballots: count('ballot_ref'), spoilShares: count('spoil_share'),
    projection: rt.edb.db.prepare('SELECT state,tree_size,phase_seq FROM election').get(),
    anchor: w.server.env.control.runtimeAnchor(w.electionId)?.tree_size ?? 0 };
}

/** Makes the next commit that appends an entry of `type` throw after all of its writes. */
function failCommit(rt: ElectionRuntime, type: string): { reached: () => boolean; restore: () => void } {
  const real = rt.edb.tx.bind(rt.edb);
  let reached = false;
  rt.edb.tx = <T>(fn: () => T): T => real(() => {
    const value = fn();
    const last = rt.edb.db.prepare('SELECT type FROM log_entry ORDER BY seq DESC LIMIT 1').get()?.['type'];
    if (!reached && last === type) { reached = true; throw new Error('injected commit failure'); }
    return value;
  });
  return { reached: () => reached, restore: () => { rt.edb.tx = real; } };
}

test('a failing append of any entry type fails the request and changes nothing', { timeout: 120_000 }, async () => {
  const w = new World({ seed: 'append-faults', n: 3, t: 2, voters: 3, witnessQuorum: 0 });
  await w.start();
  const faulted = new Set<string>();
  let aggregate: ReturnType<typeof failCommit> | undefined;
  const submit = w.submit.bind(w);
  w.submit = async (header, body, election = w.electionId): Promise<Resp> => {
    const decoded = decodeHeader(header);
    assert.ok(decoded.ok);
    const type = decoded.value.type;
    if (!faulted.has(type)) {
      const before = await snapshot(w);
      const fault = failCommit((await w.server.pool.get(election))!, type);
      const refused = await submit(header, body, election);
      fault.restore();
      if (fault.reached()) {
        faulted.add(type);
        assert.ok(refused.status >= 500, `${type}: ${refused.status} ${refused.text}`);
        assert.deepEqual(await snapshot(w), before, `${type} left state behind`);
        w.tick(5); // a refused attempt still counts against the per-voter ballot interval
      }
    }
    // The server's own aggregate entry is appended while the close request is still being served.
    if (type === 'election_close') aggregate = failCommit((await w.server.pool.get(election))!, 'tally_aggregate');
    return submit(header, body, election);
  };
  try {
    await w.setupOrgAndElection();
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    assert.equal((await w.open()).status, 201);
    for (let i = 0; i < 3; i++) assert.equal((await w.cast(i, { budget: ['yes'], chair: ['ann'] })).status, 201);
    assert.equal((await w.spoil(2, { budget: ['no'], chair: ['cy'] }, 'publish')).status, 201);
    assert.equal((await w.post('notice', w.coord[0]!, w.control('pause', 'AVAILABILITY'))).status, 201);
    w.tick();
    assert.equal((await w.post('notice', w.coord[1]!, w.control('resume'))).status, 201);
    w.tick();

    const closed = await w.close();
    aggregate!.restore();
    assert.ok(aggregate!.reached(), 'the server appends the aggregate during the close request');
    // The close was committed before the second append started, so the request must report the close, not that failure.
    assert.equal(closed.status, 201, closed.text);
    await w.server.stop();
    await w.start();
    const log = await w.fetchLog();
    assert.equal(log.filter((e) => e.type === 'election_close').length, 1, 'exactly one close');
    assert.equal(log.filter((e) => e.type === 'tally_aggregate').length, 1, 'reopen appends the missing aggregate once');

    for (const j of [1, 3]) { assert.equal((await w.trusteeShares(j)).status, 201); w.tick(); }
    const draft = await w.get(`/api/v1/elections/${w.electionId}/tally/draft?decrypters=1,3`);
    const c0 = w.coord[0]!;
    assert.equal((await w.post('tally_result', c0, signRecord(c0.secretKey, c0.publicKey, w.params.ctx, draft.json.body))).status, 201);
    assert.equal((await w.post('audit_close', c0, w.control('audit-close'))).status, 201);

    const logged = new Set((await w.fetchLog()).map((e) => e.type));
    logged.delete('tally_aggregate'); // faulted above, not through submit
    assert.deepEqual([...logged].filter((type) => !faulted.has(type)), [], 'every entry type in the log was fault injected');
  } finally { await w.stop(); }
});
