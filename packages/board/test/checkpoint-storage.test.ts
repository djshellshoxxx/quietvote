// SPDX-License-Identifier: AGPL-3.0-or-later
// @verifies QV-18-REQ-012 QV-18-REQ-053 QV-18-REQ-054
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoardLog, signCheckpoint } from '../src/index.ts';
import { LOG, NOW, ORIGIN, W1, mk, newLog, resolveAuthorKey } from './helpers.ts';

for (const problem of ['root', 'origin', 'size', 'signature', 'malformed'] as const) {
  test(`stored checkpoint ${problem} mismatch refuses both restart and self-audit`, () => {
    const { log, store } = newLog();
    const entry = mk('manifest');
    assert.ok(log.append(entry.headerBytes, entry.body).ok);
    assert.ok(log.checkpoint().ok);
    assert.equal(log.selfAudit(), true);
    const cp = store.latestCheckpoint()!;
    const root = cp.root.slice();
    if (problem === 'root') root[0] = root[0]! ^ 1;
    const key = problem === 'signature' ? W1 : LOG;
    const note = problem === 'malformed' ? 'invalid checkpoint\n' : signCheckpoint(
      problem === 'origin' ? `${ORIGIN}-other` : ORIGIN,
      problem === 'size' ? cp.size + 1 : cp.size,
      root, key.secretKey, key.publicKey,
    );
    // Keep the indexed size/root correct: only the stored signed note differs.
    store.putCheckpoint({ ...cp, note });
    for (const signing of [false, true]) {
      const reopened = new BoardLog({ origin: ORIGIN, store, publicKey: LOG.publicKey,
        ...(signing ? { secretKey: LOG.secretKey } : {}), clock: () => NOW, resolveAuthorKey });
      assert.equal(reopened.status.state, 'quarantine');
      assert.equal(reopened.checkpoint().ok, false);
      assert.equal(reopened.append(entry.headerBytes, entry.body).ok, false);
    }
    assert.equal(log.selfAudit(), false);
    assert.equal(log.status.state, 'quarantine');
    assert.equal(log.checkpoint().ok, false);
  });
}

test('valid stored checkpoint remains readable with a public key only', () => {
  const { log, store } = newLog();
  const entry = mk('manifest');
  assert.ok(log.append(entry.headerBytes, entry.body).ok);
  assert.ok(log.checkpoint().ok);
  const reopened = new BoardLog({ origin: ORIGIN, store, publicKey: LOG.publicKey,
    clock: () => NOW, resolveAuthorKey });
  assert.equal(reopened.status.state, 'ok');
  assert.equal(reopened.selfAudit(), true);
  assert.deepEqual(reopened.root(), log.root());
});
