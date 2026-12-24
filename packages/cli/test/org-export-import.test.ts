// @verifies QV-12-REQ-002 (export then import into a fresh instance yields the same verifier report)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readTar, unb64u } from '@quietvote/board';
import { bytesToHex } from '@quietvote/crypto';
import { expectedLogId, signRecord } from '@quietvote/protocol';
import { verifyBundle } from '@quietvote/verifier';
import { exportQvb, importAndWait } from '../../server/test/helpers/full.ts';
import { World } from '../../server/test/helpers/world.ts';
import { qv, writePrivateJson } from './helpers.ts';

/** The shared helper's fixture manifest and author are not independently verifiable as written; make them so. */
function verifiableWorld(seed: string): World {
  const w = new World({ seed, n: 3, t: 2, voters: 4, witnessQuorum: 0 });
  w.owner = w.coord[0]!;
  const build = w.buildManifest.bind(w);
  w.buildManifest = () => { const m = build(); m.bb.log_id = expectedLogId(w.origin); return m; };
  return w;
}

/** Registration through ballots on the current election; `finish` also closes and publishes the tally. */
async function run(w: World, finish: boolean): Promise<string> {
  await w.registerVoters();
  assert.equal((await w.publishManifest()).status, 201);
  await w.ceremony();
  const opened = await w.open();
  assert.equal(opened.status, 201, opened.text);
  for (let i = 0; i < 4; i++) {
    const cast = await w.cast(i, { budget: ['yes'], chair: ['cy'] });
    assert.equal(cast.status, 201, cast.text);
  }
  if (finish) {
    assert.equal((await w.close()).status, 201);
    for (const j of [1, 3]) { assert.equal((await w.trusteeShares(j)).status, 201); w.tick(); }
    const draft = await w.get(`/api/v1/elections/${w.electionId}/tally/draft?decrypters=1,3`);
    const c0 = w.coord[0]!;
    const tally = await w.post('tally_result', c0, signRecord(c0.secretKey, c0.publicKey, w.params.ctx, draft.json.body));
    assert.equal(tally.status, 201, tally.text);
  }
  return w.electionId;
}

test('every election in an org export imports into a fresh instance with the identical verdict and report hash', { timeout: 180_000 }, async () => {
  const source = verifiableWorld('cli-org-import-a');
  const target = new World({ seed: 'cli-org-import-b', n: 3, t: 2, voters: 1 });
  const started: World[] = [];
  try {
    await source.start();
    started.push(source);
    await source.setupOrgAndElection();
    const beginning = source.clock;
    const ids = [await run(source, true)];
    const made = await source.signed('POST', `/api/v1/orgs/${source.orgId}/elections`, { title: 'Second meeting' }, source.owner, source.idemKey());
    assert.equal(made.status, 201, made.text);
    Object.assign(source, { electionId: made.json.election_id, origin: made.json.origin, logPkHex: made.json.log_pk_hex, clock: beginning });
    source.last.clear(); // the helper's supersedes chain belongs to the first election
    ids.push(await run(source, false));
    ids.sort();

    source.clock = Date.now(); // the CLI signs requests with the real time
    const key = writePrivateJson(source.dir, 'org-owner.key', { format: 'qv-voter-key/v1',
      public_key: bytesToHex(source.owner.publicKey), seed: bytesToHex(source.owner.secretKey) });
    const dir = join(source.dir, 'org-export');
    const out = await qv(['online', 'org-export', '--server', source.base, '--audience', source.audience, '--key', key,
      '--org', source.orgId, '--out', dir], { rng: source.rng });
    assert.equal(out.code, 0, out.out + out.err);
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    assert.deepEqual(manifest.elections.map((e: { election_id: string }) => e.election_id), ids);

    await target.start();
    started.push(target);
    await target.setupOrgAndElection();
    const verdicts: string[] = [];
    for (const id of ids) {
      const archive = readFileSync(join(dir, `elections/${id}.qvb`));
      // The server signs its own tally-aggregate entry, so verification needs that key as an extra author key. A real
      // checker must obtain it independently; the test reads the copy the archive declares.
      const serverKey = bytesToHex(unb64u((JSON.parse(new TextDecoder().decode(readTar(archive).get('bundle.json')!)) as { server_pk_b64u: string }).server_pk_b64u)!);
      const job = await importAndWait(target, archive);
      assert.equal(job.state, 'done', JSON.stringify(job.error));
      const mirrored = await exportQvb(target, id);
      for (const options of [{}, { extraAuthorKeys: [serverKey] }]) {
        const before = await verifyBundle(archive, options), after = await verifyBundle(mirrored, options);
        assert.equal(after.verdict, before.verdict, id);
        assert.equal(after.reportHash, before.reportHash, id);
      }
      const checked = await verifyBundle(archive, { extraAuthorKeys: [serverKey] });
      assert.notEqual(checked.verdict, 'FAIL', JSON.stringify(checked.findings));
      verdicts.push(checked.verdict);
    }
    console.log(`org export/import verdicts: ${verdicts.join(', ')}`);
  } finally { for (const w of started) await w.stop(); }
});
