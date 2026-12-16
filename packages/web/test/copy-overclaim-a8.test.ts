import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EN } from '../src/i18n/en.ts';

// A8-12 and A8-21: normal (n()) strings must not overclaim secrecy or checkability, and the
// private-review copy must not contradict the storage-loss copy (en.ts qv.storage.loss).
// Guarantee strings (qv.privacy.g1-g3, qv.receipt.proves, qv.org.trustee.warning) are out of scope until OD-A8-5.

const OVERCLAIM = /nobody can read|everyone can check/i;

test('explainer and home title do not claim nobody can read or everyone can check (A8-12)', () => {
  for (const key of ['qv.how.s2', 'qv.how.s3', 'qv.home.title']) {
    assert.equal(EN[key as keyof typeof EN].sensitivity, 'normal', `${key} must stay a normal string`);
    assert.ok(!OVERCLAIM.test(EN[key as keyof typeof EN].message), `${key} overclaims: ${EN[key as keyof typeof EN].message}`);
  }
});

test('review privacy copy does not promise the choices are hidden from this device (A8-21)', () => {
  const message = EN['qv.ballot.reviewPrivate'].message;
  assert.equal(EN['qv.ballot.reviewPrivate'].sensitivity, 'normal');
  assert.ok(!/hidden .*from this device after you leave/i.test(message), message);
  // Round 2 MAJOR-3: choices live only in the in-memory ballot state (flow/ballot-machine.ts), so the copy
  // states that lifetime and does not promise storage on the device.
  assert.ok(/only while this page is open/i.test(message), message);
  assert.ok(!/may stay|until you clear/i.test(message), message);
});

// Round 2 MAJOR-2: no touched normal string implies a licence ("free software").
test('touched normal strings do not say "free software" (round 2 MAJOR-2)', () => {
  for (const key of ['qv.how.s2', 'qv.how.s3', 'qv.home.title', 'qv.ballot.reviewPrivate', 'qv.err.E-VOT-DUP.body', 'qv.receipt.standing.pin', 'qv.receipt.standing.pinHint'] as const) {
    assert.ok(!/free software/i.test(EN[key].message), `${key}: ${EN[key].message}`);
  }
  assert.match(EN['qv.how.s3'].message, /verifier/i);
});
