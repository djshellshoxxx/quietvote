// @verifies QV-17-REQ-003
// The server refuses a new election with more than 15 trustees.
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from './helpers/world.ts';

for (const [n, status] of [[15, 201], [16, 422]] as const) {
  test(`a manifest with ${n} trustees gets ${status}`, { timeout: 60_000 }, async () => {
    const w = new World({ seed: `trustees-${n}`, n, t: 9, voters: 3, witnessQuorum: 0 });
    await w.start();
    try {
      await w.setupOrgAndElection();
      await w.registerVoters();
      const r = await w.publishManifest();
      assert.equal(r.status, status, r.text);
      if (status !== 201) {
        assert.equal(r.json.code, 'ENTRY_INVALID');
        assert.equal(r.json.reason, 'E_MANIFEST');
        assert.match(r.text, /at most 15 trustees/);
        assert.equal((await w.server.pool.get(w.electionId))!.log.size, 0, 'nothing was appended');
      }
    } finally { await w.stop(); }
  });
}
