// @verifies QV-07-REQ-033
import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyElection, type ElectionBundle } from '../src/index.ts';
import { bundleOf, castBallot, clone, closeElection, defaultContests, publishTally, setup } from './helpers/sim.ts';

test('the report states roll size and superseded ballots, and faults a count above the roll', async () => {
  const contests = defaultContests().filter((c) => c.id === 'budget');
  const sim = await setup({ seed: 'roll-report', n: 3, t: 2, voters: 4, contests });
  castBallot(sim, 0, { budget: ['no'] });
  castBallot(sim, 0, { budget: ['yes'] });
  castBallot(sim, 0, { budget: ['no'] });
  castBallot(sim, 1, { budget: ['yes'] });
  castBallot(sim, 2, { budget: ['yes'] });
  closeElection(sim);
  publishTally(sim, [1, 2]);
  const base = JSON.parse(JSON.stringify(bundleOf(sim))) as ElectionBundle;

  const honest = await verifyElection(base, { allowNoLog: true });
  assert.equal(honest.verdict, 'PASS', JSON.stringify(honest.findings));
  assert.deepEqual(honest.roll, { size: 4, superseded: 2, exceeded: false });
  assert.equal(honest.counts.counted, 3);

  const claimed = clone(base);
  const tally = claimed.log.map((l) => l.entry as { body?: { type?: string; n_counted?: number } }).find((e) => e.body?.type === 'tally')!;
  tally.body!.n_counted = 5;
  const inflated = await verifyElection(claimed, { allowNoLog: true });
  assert.equal(inflated.verdict, 'FAIL');
  assert.equal(inflated.checks['chk.tally.aggregate'], 'fail');
  assert.deepEqual(inflated.roll, { size: 4, superseded: 2, exceeded: true });
  assert.ok(inflated.findings.some((f) => f.code === 'E_COUNTED_ROOT' && /counts 5 ballots but the roll has 4/.test(f.detail)), JSON.stringify(inflated.findings));
});
