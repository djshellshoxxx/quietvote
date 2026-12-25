// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-18-REQ-051 (partial: the close entry is accepted and the aggregate is what waits for the quorum; no waiver
// entry exists, and no lag figure is given while the witness is away)
// A required witness stops answering. Voting goes on, the checkpoints read as unwitnessed, and the steps that QV-18 §9.4
// gates wait until a cosignature arrives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cosignLine } from '@quietvote/board';
import { World } from './helpers/world.ts';

test('a witness outage leaves voting open, marks checkpoints unwitnessed and holds open and tally until quorum', { timeout: 120_000 }, async () => {
  const w = new World({ seed: 'witness-outage', n: 3, t: 2, voters: 3, witnessQuorum: 1 });
  try {
    await w.start();
    await w.setupOrgAndElection();
    const base = `/api/v1/elections/${w.electionId}`;
    const head = async () => (await w.get(`${base}/log/checkpoint`, { accept: 'application/json' })).json;
    const witness = async (): Promise<void> => {
      const { note, tree_size } = await head();
      const key = w.witnesses[0]!;
      const line = cosignLine('w1', key.secretKey, key.publicKey, note.slice(0, note.indexOf('\n\n') + 1), w.nowSec);
      const r = await w.req('POST', `${base}/log/cosignatures`, { checkpoint_size: tree_size, lines: [line] });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.witnessed, true, r.text);
    };
    const types = async () => ((await w.get(`${base}/log/entries?from=0&limit=1000`)).json.entries as { type: string }[]).map((e) => e.type);
    await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201);
    await w.ceremony();

    // Outage before the open: the gated transition is refused.
    const blocked = await w.open();
    assert.equal(blocked.status, 409, blocked.text);
    assert.equal(blocked.json.code, 'WITNESS_QUORUM_REQUIRED');
    await witness();
    assert.equal((await w.open()).status, 201);

    // Outage during voting: ballots are accepted, and every surface says the newest checkpoint is not witnessed.
    for (let i = 0; i < 3; i++) {
      assert.equal((await w.cast(i, { budget: ['yes'], chair: ['ann'] })).status, 201);
      w.tick();
    }
    assert.equal((await head()).witnessed, false);
    const state = (await w.get(`${base}/state`)).json;
    assert.deepEqual([state.witnessed, state.integrity, state.witness_quorum], [false, 'unwitnessed', { required: 1, have: 0 }]);
    const witnesses = (await w.get(`${base}/log/witnesses`)).json;
    assert.deepEqual([witnesses.quorum_met, witnesses.cosigners], [false, []]);

    // Outage at the close: the close is logged, the aggregate is held back.
    assert.equal((await w.close()).status, 201);
    assert.equal((await types()).includes('tally_aggregate'), false, 'no aggregate without a witnessed close');
    await witness();
    assert.equal((await types()).filter((t) => t === 'tally_aggregate').length, 1, 'the quorum releases the aggregate');
    const rt = (await w.server.pool.get(w.electionId))!;
    const events = rt.edb.eventsAfter(0, 1000).filter((e) => e.type === 'witness').map((e) => JSON.parse(e.data) as { lag_seconds?: number });
    assert.ok(events.length === 2 && events.every((e) => typeof e.lag_seconds === 'number'), JSON.stringify(events));
  } finally { await w.stop(); }
});
