// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-18-REQ-050
// Fault injection: the log signing key is gone, or signing throws. Appends stop with 503 LOG_UNAVAILABLE, nothing is
// added, and what is already logged stays readable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCast } from '@quietvote/protocol';
import { World, type Resp } from './helpers/world.ts';

async function openElection(seed: string): Promise<{ w: World; base: string; ballot: (i: number) => () => Promise<Resp> }> {
  const w = new World({ seed, n: 3, t: 2, voters: 3, witnessQuorum: 0 });
  await w.start();
  await w.setupOrgAndElection();
  await w.registerVoters();
  assert.equal((await w.publishManifest()).status, 201);
  await w.ceremony();
  assert.equal((await w.open()).status, 201);
  assert.equal((await w.cast(0, { budget: ['yes'], chair: ['ann'] })).status, 201);
  w.tick();
  const ballot = (i: number): (() => Promise<Resp>) => {
    const voter = w.voters[i]!;
    const entry = w.entry('ballot', voter, makeCast(w.params, voter.secretKey, w.build(i, { budget: ['no'], chair: ['bob'] })));
    return () => w.submit(entry.headerBytes, entry.body);
  };
  return { w, base: `/api/v1/elections/${w.electionId}`, ballot };
}

async function refusedAndReadable(w: World, base: string, send: () => Promise<Resp>, size: number): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await send();
    assert.equal(r.status, 503, `attempt ${attempt}: ${r.text}`);
    assert.equal(r.json.code, 'LOG_UNAVAILABLE', r.text);
    w.tick();
  }
  for (const path of ['/state', '/log/checkpoint', '/log/entries?from=0&limit=1000', '/roll', '/export.json']) {
    const r = await w.get(base + path);
    assert.equal(r.status, 200, `${path}: ${r.text}`);
  }
  assert.equal((await w.get(`${base}/state`)).json.tree_size, size, 'nothing was appended');
}

test('with the log signing key unavailable after a restart, appends answer 503 and reads continue', { timeout: 120_000 }, async () => {
  const { w, base, ballot } = await openElection('log-key-gone');
  try {
    const size = (await w.get(`${base}/state`)).json.tree_size as number;
    const send = ballot(1);
    (await w.server.pool.get(w.electionId))!.edb.db.exec('UPDATE election SET log_sk_enc=NULL');
    await w.server.stop();
    await w.start();
    await refusedAndReadable(w, base, send, size);
  } finally { await w.stop(); }
});
