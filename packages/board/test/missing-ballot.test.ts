// QV-02-REQ-061: a missing-ballot report holds only receipt + signed tree head + failed-inclusion evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessMissingBallot, buildMissingBallotReport, cosignLine, parseCheckpoint, signCheckpoint, signPromise, MerkleTree, b64,
  MISSING_BALLOT_FORMAT,
} from '../src/index.ts';
import { LOG, NOW, ORIGIN, W1, seedBytes } from './helpers.ts';

const anchors = { logPublicKey: LOG.publicKey, origin: ORIGIN };
const L = seedBytes('promised');
const receipt = () => signPromise(LOG.secretKey, ORIGIN, 1, L, NOW);
const tree = (second: Uint8Array) => MerkleTree.fromLeafHashes([seedBytes('a'), second, seedBytes('c')]);
const note = (t: MerkleTree, size = t.size) => signCheckpoint(ORIGIN, size, t.root(size), LOG.secretKey, LOG.publicKey);
const other = seedBytes('other');
const broken = () => {
  const t = tree(other);
  return buildMissingBallotReport(receipt(), note(t), { leafHash: other, path: t.inclusionProof(1, 3) }, anchors);
};

test('a different leaf at the promised index proves a broken promise', () => {
  const r = broken();
  assert.ok(r.ok, r.ok ? '' : r.error.message);
  assert.equal(r.value.format, MISSING_BALLOT_FORMAT);
  const a = assessMissingBallot(JSON.parse(JSON.stringify(r.value)), anchors, NOW);
  assert.ok(a.ok);
  assert.equal(a.value.outcome, 'promise_broken');
});

test('without failed-inclusion evidence the result is not-yet-due or insufficient, never broken', () => {
  const t = tree(L);
  const r = buildMissingBallotReport(receipt(), note(t, 1), null, anchors);
  assert.ok(r.ok);
  assert.equal('failed_inclusion' in r.value, false);
  const at = (now: number) => { const a = assessMissingBallot(r.value, anchors, now); assert.ok(a.ok); return a.value.outcome; };
  assert.equal(at(NOW + 30), 'not_yet_due');
  assert.equal(at(NOW + 31), 'insufficient_evidence');
  // a covering head without a proof is still not evidence
  const covering = buildMissingBallotReport(receipt(), note(t), null, anchors);
  assert.ok(covering.ok);
  const a = assessMissingBallot(covering.value, anchors, NOW + 1000);
  assert.ok(a.ok && a.value.outcome === 'insufficient_evidence');
});

test('a proof showing the promised leaf contradicts the report', () => {
  const t = tree(L);
  const r = buildMissingBallotReport(receipt(), note(t), { leafHash: L, path: t.inclusionProof(1, 3) }, anchors);
  assert.ok(r.ok);
  const a = assessMissingBallot(r.value, anchors, NOW);
  assert.ok(a.ok && a.value.outcome === 'entry_included');
});

test('the packet is a closed schema: no field or extra signature line can carry other data', () => {
  const t = tree(other);
  const secretLine = cosignLine('choice-is-yes', W1.secretKey, W1.publicKey, note(t).slice(0, note(t).indexOf('\n\n') + 1), 1);
  const built = buildMissingBallotReport(receipt(), note(t) + secretLine, { leafHash: other, path: t.inclusionProof(1, 3) }, anchors);
  assert.ok(built.ok);
  assert.ok(!JSON.stringify(built.value).includes('choice-is-yes'), 'non-log signature lines are dropped');
  const parsed = parseCheckpoint(built.value.checkpoint_note);
  assert.ok(parsed.ok && parsed.value.lines.length === 1);
  assert.deepEqual(Object.keys(built.value), ['format', 'experimental', 'receipt', 'checkpoint_note', 'failed_inclusion']);
  assert.deepEqual(Object.keys(built.value.receipt), ['origin', 'seq', 'leaf_hash', 'sequenced_at', 'checkpoint_deadline', 'promise_sig']);
  assert.deepEqual(Object.keys(built.value.failed_inclusion!), ['leaf_hash', 'path']);
  const bad = (mutate: (x: any) => void) => {
    const x = structuredClone(built.value) as any;
    mutate(x);
    assert.equal(assessMissingBallot(x, anchors, NOW).ok, false);
  };
  for (const key of ['choice', 'key', 'randomness']) {
    bad((x) => { x[key] = 'secret'; });
    bad((x) => { x.receipt[key] = 'secret'; });
    bad((x) => { x.failed_inclusion[key] = 'secret'; });
  }
  bad((x) => { x.checkpoint_note += secretLine; });
  bad((x) => { x.format = 'qv-missing-ballot/v1'; });
  bad((x) => { delete x.experimental; });
  bad((x) => { x.failed_inclusion.path = []; });
  bad((x) => { x.failed_inclusion.leaf_hash = b64(seedBytes('zz')); });
  bad((x) => { x.receipt.seq = -1; });
  bad((x) => { x.receipt.promise_sig = b64(new Uint8Array(64)); });
  for (const x of [null, 1, 'x', [], {}]) assert.equal(assessMissingBallot(x, anchors, NOW).ok, false);
});

test('anchors are the caller\'s: another key or origin is rejected', () => {
  const r = broken();
  assert.ok(r.ok);
  assert.equal(assessMissingBallot(r.value, { ...anchors, logPublicKey: W1.publicKey }, NOW).ok, false);
  assert.equal(assessMissingBallot(r.value, { ...anchors, origin: 'quietvote/v1/x' }, NOW).ok, false);
});

test('a receipt that carries inclusion keeps only the log signature on its note', () => {
  const t = tree(L);
  const rc = receipt();
  rc.inclusion = { treeSize: 3, path: t.inclusionProof(1, 3), checkpointNote: note(t) + cosignLine('w', W1.secretKey, W1.publicKey, 'x\n', 1) };
  const u = tree(other);
  const r = buildMissingBallotReport(rc, note(u), { leafHash: other, path: u.inclusionProof(1, 3) }, anchors);
  assert.ok(r.ok, r.ok ? '' : r.error.message);
  assert.deepEqual(Object.keys(r.value.receipt.inclusion!), ['tree_size', 'path', 'checkpoint_note']);
  assert.ok(!r.value.receipt.inclusion!.checkpoint_note.includes('— w '));
});
