// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-26-REQ-043
// @verifies QV-28-REQ-005 (partial: process death between the steps of an append; there is no merkle_node table)
// The server process is killed at each step of one ballot append, before any answer. After a restart the ballot is either
// absent and nothing of it remains, or logged once with its checkpoint and events; a receipt is only ever given for the latter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { MerkleTree, b64, b64u, unb64u } from '@quietvote/board';
import { makeCast } from '@quietvote/protocol';
import { DATA_LOCK_NAME } from '../src/data-lock.ts';
import { checkProjections } from '../src/rebuild.ts';
import { CRASH_STEPS } from './helpers/crash-at.ts';
import { World } from './helpers/world.ts';

const helper = fileURLToPath(new URL('./helpers/crash-at.ts', import.meta.url));

test('a process death at any step of an append leaves no accepted but unlogged ballot and no receipt without an entry', { timeout: 120_000 }, async () => {
  const w = new World({ seed: 'crash-steps', n: 3, t: 2, voters: CRASH_STEPS.length, witnessQuorum: 0 });
  try {
    await w.start();
    await w.setupOrgAndElection();
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();
    assert.equal((await w.open()).status, 201);
    const base = `/api/v1/elections/${w.electionId}`;
    for (const [i, step] of CRASH_STEPS.entries()) {
      w.tick(10);
      const voter = w.voters[i]!;
      const entry = w.entry('ballot', voter, makeCast(w.params, voter.secretKey, w.build(i, { budget: ['yes'], chair: ['ann'] })));
      const sizeBefore = (await w.get(`${base}/state`)).json.tree_size as number;
      await w.server.stop();

      const child = spawn(process.execPath, [helper, w.dir, String(w.clock), w.electionId, step], { stdio: ['ignore', 'pipe', 'inherit'] });
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      try {
        const url = (await lines.next()).value as string;
        const exited = once(child, 'exit');
        await assert.rejects(fetch(`${url}${base}/log/entries`, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ header: b64u(entry.headerBytes), body: b64u(entry.body) }) }), `${step}: the request must get no answer`);
        await exited;
        assert.equal((await lines.next()).value, 'dying', `${step}: the step was reached`);
      } finally { child.kill('SIGKILL'); }
      rmdirSync(join(w.dir, DATA_LOCK_NAME)); // the documented operator step after a killed process
      await w.start();

      const logged = step !== 'written-not-committed';
      const state = await w.get(`${base}/state`);
      assert.equal(state.json.integrity, 'ok', `${step}: ${state.text}`);
      assert.equal(state.json.tree_size, sizeBefore + (logged ? 1 : 0), `${step}: tree size after restart`);
      const again = await w.submit(entry.headerBytes, entry.body);
      assert.equal(again.status, logged ? 200 : 201, `${step}: ${again.text}`);
      const receipt = again.json.receipt;
      assert.equal(receipt.seq, sizeBefore, step);
      assert.ok(receipt.inclusion, `${step}: the receipt carries an inclusion proof`);

      const entries = (await w.get(`${base}/log/entries?from=0&limit=1000`)).json.entries as { seq: number; leaf_hash: string }[];
      assert.equal(entries.length, sizeBefore + 1, `${step}: logged exactly once`);
      assert.equal(entries[receipt.seq]!.leaf_hash, receipt.leaf_hash, `${step}: the receipt is for a logged entry`);
      const tree = new MerkleTree();
      for (const e of entries) tree.appendLeafHash(unb64u(e.leaf_hash)!);
      const head = await w.get(`${base}/log/checkpoint`, { accept: 'application/json' });
      assert.equal(head.json.tree_size, entries.length, step);
      assert.equal(head.json.root, b64(tree.root()), `${step}: the checkpoint covers the stored leaves`);
      const rt = (await w.server.pool.get(w.electionId))!;
      const events = rt.edb.db.prepare('SELECT type FROM event WHERE seq=? ORDER BY type').all(receipt.seq).map((r) => r['type']);
      assert.deepEqual(events, ['checkpoint', 'entry'], `${step}: one outbox row of each kind`);
      assert.equal(rt.edb.hasAppendCompletions(), false, step);
      await w.server.stop();
      assert.deepEqual(checkProjections(w.dir).elections.map((e) => e.status), ['match'], `${step}: projections match the log`);
      await w.start();
    }
  } finally { await w.stop(); }
});
