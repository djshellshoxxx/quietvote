// Input maker for offline-isolated.test.ts: a small election driven over HTTP by the server's own test helper.
import assert from 'node:assert/strict';
import { World } from '../../server/test/helpers/world.ts';

export function fullElectionWorld(seed: string, logId: (origin: string) => string) {
  const w = new World({ seed, n: 3, t: 2, voters: 4, witnessQuorum: 0 });
  w.owner = w.coord[0]!;
  const build = w.buildManifest.bind(w);
  w.buildManifest = () => { const m = build(); m.bb.log_id = logId(w.origin); return m; };
  let stopped = false;
  const stop = w.stop.bind(w);
  return Object.assign(w, {
    async stop(): Promise<void> { if (!stopped) { stopped = true; await stop(); } },
    async run(sign: typeof import('@quietvote/protocol').signRecord): Promise<void> {
      await w.start();
      await w.setupOrgAndElection();
      await w.registerVoters();
      assert.equal((await w.publishManifest()).status, 201);
      await w.ceremony();
      assert.equal((await w.open()).status, 201);
      for (let i = 0; i < 4; i++) assert.equal((await w.cast(i, { budget: ['yes'], chair: ['cy'] })).status, 201);
      assert.equal((await w.close()).status, 201);
      for (const j of [1, 3]) { assert.equal((await w.trusteeShares(j)).status, 201); w.tick(); }
      const draft = await w.get(`/api/v1/elections/${w.electionId}/tally/draft?decrypters=1,3`);
      const c0 = w.coord[0]!;
      const tally = await w.post('tally_result', c0, sign(c0.secretKey, c0.publicKey, w.params.ctx, draft.json.body));
      assert.equal(tally.status, 201, tally.text);
      assert.equal((await w.post('audit_close', c0, w.control('audit-close'))).status, 201);
    },
  });
}
