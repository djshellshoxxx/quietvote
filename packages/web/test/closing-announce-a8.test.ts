// SPDX-License-Identifier: AGPL-3.0-or-later
// A8-05 (QV-13-REQ-094, normative): in the final minute the voter is told, politely at 60 s and assertively at 10 s.
// Fake clock: the app's Date.now and its timers read the same virtual time (see helpers/a8-ballot.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EN } from '../src/i18n/en.ts';
import { navigate, startVoterBallot } from './helpers/a8-ballot.ts';
import { button, dom, drain, live, root, runDueTasks, until } from './helpers/a8-dom.ts';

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

// The Election ID reminder: docs/10-user-experience.md:208 gives an unconfirmed voter one extra reminder at V6. Here: once per election per page session.
test('an unconfirmed Election ID is reminded once per page session, on the sealed step', async () => {
  const reminder = EN['qv.ballot.unconfirmedReminder'].message;
  const reminders = (): number => root.find((element) => element.tag === 'p' && element.textContent === reminder).length;
  button('Review my choices').click(); button('Seal my ballot').click();
  await until(() => root.find((element) => element.id === 'test-btn' && !element.disabled).length === 1, 'sealed ballot');
  assert.equal(reminders(), 1, 'the first sealed ballot reminds an unconfirmed voter');

  await navigate(`/e/${ballot.apiId}/rules`); await navigate(`/e/${ballot.apiId}/vote`);
  await until(() => root.find((element) => element.tag === 'button' && element.textContent === 'Review my choices').length === 1, 'ballot again');
  button('Review my choices').click(); button('Seal my ballot').click();
  await until(() => root.find((element) => element.id === 'test-btn' && !element.disabled).length === 1, 'second sealed ballot');
  assert.equal(reminders(), 0, 'the reminder is not repeated for the same election in this page session');
});
