// @verifies QV-18-REQ-011
// Ballots offered at 50 per second: each one must be covered by a signed checkpoint when "included" is returned.
// The sustained rate and the p99 limit are asserted only with QV_LOAD=1, because wall-clock limits are unreliable on a shared machine:
//   QV_LOAD=1 node --test test/req-checkpoint-latency.test.ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpus } from 'node:os';
import { parseCheckpoint } from '@quietvote/board';
import { makeCast } from '@quietvote/protocol';
import { World } from './helpers/world.ts';

const load = process.env['QV_LOAD'] === '1';
const COUNT = load ? 500 : 30;
const RATE = 50;

test(`append to checkpoint with ${COUNT} ballots offered at ${RATE}/s`, { timeout: 180_000 }, async (t) => {
  const w = new World({ seed: 'checkpoint-latency', n: 3, t: 2, voters: COUNT, witnessQuorum: 0 });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    assert.equal((await w.open()).status, 201);
    const ballots = w.voters.map((v, i) => w.entry('ballot', v, makeCast(w.params, v.secretKey, w.build(i, { budget: ['yes'], chair: ['ann'] }))));
    const rt = (await w.server.pool.get(w.electionId))!;
    const covered = (seq: number): boolean => {
      const note = parseCheckpoint(rt.edb.store.latestCheckpoint()!.note);
      return note.ok && note.value.size > seq;
    };
    const start = performance.now();
    const latencies = await Promise.all(ballots.map(async (e, i) => {
      await new Promise((r) => setTimeout(r, Math.max(0, start + (i * 1000) / RATE - performance.now())));
      const sent = performance.now();
      const r = await w.submit(e.headerBytes, e.body);
      const ms = performance.now() - sent; // request to response: an upper bound on append to checkpoint
      assert.equal(r.status, 201, r.text);
      assert.equal(r.json.status, 'included');
      assert.ok(covered(r.json.receipt.seq), `seq ${r.json.receipt.seq} has no checkpoint when reported included`);
      return ms;
    }));
    const seconds = (performance.now() - start) / 1000;
    latencies.sort((a, b) => a - b);
    const p99 = latencies[Math.ceil(latencies.length * 0.99) - 1]!;
    t.diagnostic(`appends=${COUNT} seconds=${seconds.toFixed(1)} achieved=${(COUNT / seconds).toFixed(1)}/s p50=${latencies[COUNT >> 1]!.toFixed(0)}ms p99=${p99.toFixed(0)}ms max=${latencies.at(-1)!.toFixed(0)}ms`);
    t.diagnostic(`machine: ${cpus().length} x ${cpus()[0]!.model}, node ${process.version}, ${process.platform}`);
    if (load) {
      assert.ok(COUNT / seconds >= 0.9 * RATE, `only ${(COUNT / seconds).toFixed(1)} appends/s were sustained: not a test at ${RATE}/s`);
      assert.ok(p99 <= 2000, `p99 ${p99.toFixed(0)} ms exceeds 2000 ms`);
    }
  } finally { await w.stop(); }
});
