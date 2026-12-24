// @verifies QV-01-REQ-006
// A failed tally_aggregate append is retried by the running server, without a restart or another request.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ElectionRuntime } from '../src/election.ts';
import { runDoctor } from '../src/doctor.ts';
import { World } from './helpers/world.ts';

/** Fails the next `times` commits that append a tally_aggregate. */
function failAggregate(rt: ElectionRuntime, times: number): () => number {
  let failed = 0;
  const real = rt.edb.tx.bind(rt.edb);
  rt.edb.tx = <T>(fn: () => T): T => real(() => {
    const value = fn();
    const last = rt.edb.db.prepare('SELECT type FROM log_entry ORDER BY seq DESC LIMIT 1').get()?.['type'];
    if (failed < times && last === 'tally_aggregate') { failed++; throw new Error('injected commit failure'); }
    return value;
  });
  return () => failed;
}

async function until(cond: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('condition not reached');
}

const finding = (dataDir: string): string | undefined => runDoctor({ dataDir }).checks.find((c) => c.check === 'tally_aggregate')?.code;

async function closedWithFailedAggregate(seed: string): Promise<{ w: World; failed: () => number }> {
  const w = new World({ seed, n: 3, t: 2, voters: 3, witnessQuorum: 0 });
  await w.start();
  await w.setupOrgAndElection();
  await w.registerVoters();
  assert.equal((await w.publishManifest()).status, 201);
  await w.ceremony();
  assert.equal((await w.open()).status, 201);
  for (let i = 0; i < 3; i++) assert.equal((await w.cast(i, { budget: ['yes'], chair: ['ann'] })).status, 201);
  const failed = failAggregate((await w.server.pool.get(w.electionId))!, 1);
  assert.equal((await w.close()).status, 201);
  assert.equal(failed(), 1);
  return { w, failed };
}

const aggregates = async (w: World): Promise<number> => (await w.fetchLog()).filter((e) => e.type === 'tally_aggregate').length;

test('the periodic tick appends a failed aggregate exactly once', { timeout: 60_000 }, async () => {
  const { w } = await closedWithFailedAggregate('aggregate-retry-tick');
  try {
    assert.equal(finding(w.server.env.cfg.dataDir), 'TALLY_AGGREGATE_MISSING');
    // No request touches the election: the finding clears only if the server's own tick completes the append.
    await until(async () => finding(w.server.env.cfg.dataDir) === 'TALLY_AGGREGATE_NOT_PENDING');
    await new Promise((r) => setTimeout(r, 2500)); // further ticks must not append again
    assert.equal(await aggregates(w), 1);
  } finally { await w.server.stop(); }
});

test('a restart completes a pending aggregate without any request', { timeout: 60_000 }, async () => {
  const { w } = await closedWithFailedAggregate('aggregate-retry-restart');
  try {
    await w.server.stop();
    assert.equal(finding(w.server.env.cfg.dataDir), 'TALLY_AGGREGATE_MISSING');
    await w.start();
    assert.equal(finding(w.server.env.cfg.dataDir), 'TALLY_AGGREGATE_NOT_PENDING');
    assert.equal(await aggregates(w), 1);
  } finally { await w.server.stop(); }
});

test('retries back off and the delay is bounded', async () => {
  const { AggregateRetries } = await import('../src/aggregate-retry.ts');
  const r = new AggregateRetries();
  let now = 0;
  const delays: number[] = [];
  for (let i = 0; i < 10; i++) {
    r.failed('e', now);
    assert.deepEqual(r.due(now), []);
    let d = 0;
    while (r.due(now + d).length === 0) d += 1000;
    delays.push(d / 1000);
    now += d;
  }
  assert.deepEqual(delays, [1, 2, 4, 8, 16, 32, 60, 60, 60, 60]);
  r.done('e');
  assert.deepEqual(r.due(now + 3_600_000), []);
});
