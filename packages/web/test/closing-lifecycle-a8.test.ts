// SPDX-License-Identifier: AGPL-3.0-or-later
// A8-05 round 2: closing notices fire at most once per threshold, stop when a submission starts or the ballot locks, and
// are not scheduled where no ballot can be cast. The client clock is ADVISORY ONLY (QV-13-REQ-093): board time decides.
// Fake clock: the app's Date.now and its timers read the same virtual time (helpers/a8-ballot.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EN } from '../src/i18n/en.ts';
import { navigate, startVoterBallot } from './helpers/a8-ballot.ts';
import { button, documentEvents, dom, drain, hasButton, live, root, runDueTasks, until } from './helpers/a8-dom.ts';

const closing = EN['qv.ballot.closingSoon'].message;
const writesOf = (region: 'polite' | 'urgent'): number => live(region).writes.filter((text) => text === closing).length;
async function moveTo(at: number): Promise<void> { dom.now = at; runDueTasks(); await drain(); }
const minutes = (n: number): number => n * 60_000;

test('re-entering the ballot never repeats a threshold, and a threshold already passed is not scheduled', async () => {
  const ballot = await startVoterBallot('a8-closing-reentry', undefined, { startBeforeCloseMs: minutes(1.5) });
  const close = Date.parse(ballot.sim.manifest.voting_close);
  await moveTo(close - 59_000);
  assert.equal(writesOf('polite'), 1, 'the 60-second notice fires once');

  await navigate(`/e/${ballot.apiId}/rules`); await navigate(`/e/${ballot.apiId}/vote`);
  await until(() => hasButton('Review my choices'), 'ballot again');
  await moveTo(close - 30_000);
  assert.equal(writesOf('polite'), 1, 're-entering at 30 seconds does not repeat the 60-second notice');

  await moveTo(close - 9_000);
  assert.equal(writesOf('urgent'), 1, 'the 10-second notice still fires, once');
  assert.equal(writesOf('polite'), 1);
});

test('no closing notice fires after a submission has started', async () => {
  const ballot = await startVoterBallot('a8-closing-cast', undefined, { startBeforeCloseMs: minutes(2) });
  const close = Date.parse(ballot.sim.manifest.voting_close);
  button('Review my choices').click(); button('Seal my ballot').click();
  await until(() => root.find((element) => element.id === 'cast-btn' && !element.disabled).length === 1, 'sealed ballot');
  button('Send my vote').click();
  await until(() => root.textContent.includes('Your vote was recorded.') || root.textContent.includes('Here is your receipt'), 'cast');
  const before = writesOf('polite') + writesOf('urgent');

  await moveTo(close - 59_000);
  await moveTo(close - 9_000);
  assert.equal(writesOf('polite') + writesOf('urgent'), before, 'a cast ballot is not told to submit now');
});

test('locking the session cancels pending closing notices', async () => {
  const ballot = await startVoterBallot('a8-closing-lock', undefined, { startBeforeCloseMs: minutes(30) });
  const close = Date.parse(ballot.sim.manifest.voting_close);
  const doc = globalThis.document as unknown as { hidden: boolean };
  // Hide the page, then return after more than the 2-minute hidden limit: the auto-lock runs (visibility path).
  doc.hidden = true; documentEvents.dispatch('visibilitychange'); await drain();
  dom.now += minutes(3);
  doc.hidden = false;
  documentEvents.dispatch('visibilitychange'); await drain();
  assert.ok(live('polite').writes.includes(EN['qv.key.locked'].message), 'the page locked');

  await moveTo(close - 59_000);
  await moveTo(close - 9_000);
  assert.equal(writesOf('polite') + writesOf('urgent'), 0, 'a locked ballot is not told to submit now');
});

test('a client clock behind the board: notices stay advisory, never throw, and stop once the client reads the close time as passed', async () => {
  // The client reads five minutes behind the board (board time = client time + 5 min). Its notices follow its own clock.
  const ballot = await startVoterBallot('a8-closing-skew', undefined, { startBeforeCloseMs: minutes(7) });
  const close = Date.parse(ballot.sim.manifest.voting_close);
  await moveTo(close - 59_000);
  assert.equal(writesOf('polite'), 1, 'the client fires on its own clock (advisory; the board may already be past close)');
  await moveTo(close - 9_000);
  assert.equal(writesOf('urgent'), 1);
  const before = writesOf('polite') + writesOf('urgent');
  await moveTo(close + 1_000);
  assert.equal(writesOf('polite') + writesOf('urgent'), before, 'once the client reads the close as passed, nothing more is said');
});

test('no closing notice is scheduled on a locked vote view', async () => {
  const ballot = await startVoterBallot('a8-closing-locked', undefined, { startBeforeCloseMs: minutes(0.5), unlock: false });
  const close = Date.parse(ballot.sim.manifest.voting_close);
  await moveTo(close - 59_000);
  await moveTo(close - 9_000);
  assert.equal(writesOf('polite') + writesOf('urgent'), 0);
});

// @verifies QV-13-REQ-093
test('a verified receipt an hour ahead of the device warns the voter and moves the closing notices to board time', async () => {
  const ballot = await startVoterBallot('a8-closing-skew', undefined, { startBeforeCloseMs: minutes(120) });
  const close = Date.parse(ballot.sim.manifest.voting_close);
  ballot.board.sequencedAt = () => Math.floor(dom.now / 1000) + 3600;
  button('Review my choices').click(); button('Seal my ballot').click();
  await until(() => root.find((element) => element.id === 'cast-btn' && !element.disabled).length === 1, 'sealed ballot');
  button('Send my vote').click();
  await until(() => root.textContent.includes('Your device clock is'), 'clock warning');
  await navigate(`/e/${ballot.apiId}/rules`); await navigate(`/e/${ballot.apiId}/vote`);
  await until(() => hasButton('Review my choices'), 'ballot again');
  const before = writesOf('polite');
  await moveTo(close - 3_600_000 - 59_000);
  assert.equal(writesOf('polite'), before + 1, '60 seconds before the close by the board, an hour earlier by the device');
});

// @verifies QV-13-REQ-094
test('a ballot opened inside the final minute is told at once, on screen and politely; in the last 10 s only assertively', async () => {
  const half = await startVoterBallot('a8-closing-late', undefined, { startBeforeCloseMs: minutes(0.5) });
  await moveTo(dom.now + 100);
  assert.deepEqual([writesOf('polite'), writesOf('urgent')], [1, 0]);
  assert.ok(root.textContent.includes(closing), 'sighted voters see the notice too');
  await navigate(`/e/${half.apiId}/rules`);
  assert.ok(!root.textContent.includes(closing), 'the notice leaves with the ballot');
  await navigate(`/e/${half.apiId}/vote`); await until(() => hasButton('Review my choices'), 'ballot again');
  await moveTo(dom.now + 100);
  assert.ok(root.textContent.includes(closing), 'shown again, but not announced again');
  assert.deepEqual([writesOf('polite'), writesOf('urgent')], [1, 0]);
  await moveTo(Date.parse(half.sim.manifest.voting_close) + 1);
  assert.ok(!root.textContent.includes(closing), 'nothing claims a minute is left after the close');

  await startVoterBallot('a8-closing-latest', undefined, { startBeforeCloseMs: 8_000 });
  await moveTo(dom.now + 100);
  assert.deepEqual([writesOf('polite'), writesOf('urgent')], [0, 1]);
});

// @verifies QV-13-REQ-094
test('a close weeks away sets no timer a browser would fire at once', async () => {
  const ballot = await startVoterBallot('a8-closing-far', undefined, { startBeforeCloseMs: minutes(60 * 24 * 40) });
  const fake = globalThis.setTimeout, delays: number[] = [];
  globalThis.setTimeout = ((run: () => void, delay = 0) => { delays.push(delay); return fake(run, delay); }) as typeof setTimeout;
  try {
    await navigate(`/e/${ballot.apiId}/rules`); await navigate(`/e/${ballot.apiId}/vote`);
    await until(() => hasButton('Review my choices'), 'ballot again');
  } finally { globalThis.setTimeout = fake; }
  // Browsers hold a delay in a signed 32-bit integer and run anything larger immediately.
  assert.deepEqual(delays.filter((delay) => delay > 2_147_483_647), []);
  assert.ok(delays.includes(2_147_483_647), 'the notices are re-armed instead');
});
