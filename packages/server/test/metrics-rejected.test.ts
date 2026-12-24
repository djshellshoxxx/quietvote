// @verifies QV-31-REQ-012
// qv_ballots_rejected_total: a closed reason label, and nothing a scrape could tie to one voter (no single count, no timing
// finer than a completed minute).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCast } from '@quietvote/protocol';
import { CoarseCounts, rejectClass } from '../src/metrics.ts';
import { fullElection } from './helpers/full.ts';

test('counts are published only for completed minutes, in steps of five', () => {
  const c = new CoarseCounts(), t = 1_800_000_000_000;
  for (let i = 0; i < 4; i++) c.add('k', t);
  assert.equal(c.read('k', t + 120_000), 0, 'four refusals stay invisible');
  for (let i = 0; i < 8; i++) c.add('k', t + 180_000);
  assert.equal(c.read('k', t + 180_000), 0, 'the running minute is not published');
  assert.equal(c.read('k', t + 240_000), 10, '12 rounds down to 10');
  assert.equal(rejectClass('ENTRY_INVALID', 'E_SUPERSEDES'), 'E_SUPERSEDED');
  assert.equal(rejectClass('ENTRY_INVALID', 'E_CDS'), 'E_PROOF');
  assert.equal(rejectClass('WRONG_PHASE'), 'E_CLOSED');
  assert.equal(rejectClass('QUARANTINED'), undefined, 'a server fault is not a rejected ballot');
});

test('refused ballots appear by reason class only, without election or voter', { timeout: 120_000 }, async () => {
  const w = await fullElection('rejected', { stopAt: 'OPEN', server: { metrics: { port: 0 } } });
  try {
    const read = async (): Promise<Map<string, number>> => new Map([...(await w.server.telemetry!.render())
      .matchAll(/^qv_ballots_rejected_total\{code="(\w+)"\} (\d+)$/gm)].map((m) => [m[1]!, Number(m[2])]));
    assert.deepEqual([...(await read())], ['E_ENCODING', 'E_PROOF', 'E_AUTH', 'E_SUPERSEDED', 'E_CLOSED', 'E_RATE'].map((c) => [c, 0]), 'every class from the start');
    const v = w.voters[0]!;
    for (let i = 0; i < 6; i++) {
      w.tick(10);
      // Signed by a voter, but naming a ballot that does not exist as the one it replaces.
      const bad = w.build(0, { budget: ['yes'], chair: ['ann'] }, 'ab'.repeat(32));
      const r = await w.post('ballot', v, makeCast(w.params, v.secretKey, bad));
      assert.equal(r.json.reason, 'E_SUPERSEDES', r.text);
    }
    // A refused entry that is not a ballot is not counted.
    assert.ok((await w.post('notice', v, { body: { type: 'x' } })).status >= 400);
    w.tick(60);
    const after = await read();
    assert.equal(after.get('E_SUPERSEDED'), 5);
    assert.equal([...after.values()].reduce((a, b) => a + b, 0), 5);
  } finally { await w.stop(); }
});
