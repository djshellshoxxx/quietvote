// SPDX-License-Identifier: AGPL-3.0-or-later
// A8-05 (QV-13-REQ-094, normative): in the final minute the voter is told, politely at 60 s and assertively at 10 s.
// Fake clock: the app's Date.now and its timers read the same virtual time (see helpers/a8-ballot.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EN } from '../src/i18n/en.ts';
import { startVoterBallot } from './helpers/a8-ballot.ts';
import { dom, drain, live, runDueTasks } from './helpers/a8-dom.ts';

const closing = EN['qv.ballot.closingSoon'].message;
// The voter opens the ballot two minutes before the close, so every announcement is still in the future.
const ballot = await startVoterBallot('a8-closing', undefined, { startBeforeCloseMs: 120_000 });
const close = Date.parse(ballot.sim.manifest.voting_close);

async function moveTo(at: number): Promise<void> {
  dom.now = at; runDueTasks(); await drain();
}

test('the final minute is announced politely at 60 seconds and assertively at 10 seconds, and not before', async () => {
  await moveTo(close - 61_000);
  assert.notEqual(live('polite').textContent, closing, 'nothing is announced a minute before the minute starts');
  assert.notEqual(live('urgent').textContent, closing);

  await moveTo(close - 59_000);
  assert.equal(live('polite').textContent, closing, 'at 59 seconds before the close the polite region says it is closing');
  assert.notEqual(live('urgent').textContent, closing, 'the polite minute is not assertive');

  await moveTo(close - 9_000);
  assert.equal(live('urgent').textContent, closing, 'at 9 seconds before the close the assertive region says it is closing');
});
