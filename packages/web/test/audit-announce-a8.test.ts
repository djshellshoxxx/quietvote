// SPDX-License-Identifier: AGPL-3.0-or-later
// A8-10 (WCAG 4.1.3): the test-ballot audit result is announced once when the audit completes.
// The full result text stays on screen; the announcement is a short (<= 140 character) key, as QV-13-REQ-021 requires.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EN } from '../src/i18n/en.ts';
import { startVoterBallot } from './helpers/a8-ballot.ts';
import { button, drain, live, root, until } from './helpers/a8-dom.ts';

await startVoterBallot('a8-audit-announce');

test('a completed test-ballot audit is announced once, politely, with a short result', async () => {
  button('Review my choices').click(); button('Seal my ballot').click();
  await until(() => root.find((element) => element.id === 'test-btn' && !element.disabled).length === 1, 'sealed ballot');
  const ok = EN['qv.audit.announceOk'];
  assert.ok(ok, 'a short announcement key exists for a passed audit');
  assert.ok(ok.message.length <= 140, 'the announcement is at most 140 characters');
  const before = live('polite').writes.length;

  button('Double-check this vote').click();
  await until(() => live('polite').textContent === ok.message, 'audit announcement');
  await drain();

  assert.equal(live('polite').textContent, ok.message, 'the passed result is announced in the polite region');
  assert.equal(live('polite').writes.slice(before).filter((text) => text === ok.message).length, 1, 'announced once');
  assert.equal(live('urgent').textContent, '', 'a passed test is not an assertive alert');
});
