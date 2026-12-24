// QV-02-REQ-061: a missing-ballot report holds only receipt + signed tree head + failed-inclusion evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessMissingBallot, buildMissingBallotReport, cosignLine, judgeReceipt, parseCheckpoint, promiseMessage, receiptToJson,
  signCheckpoint, signPromise, MerkleTree, b64, MISSING_BALLOT_FORMAT,
} from '../src/index.ts';
import { ed25519Sign } from '@quietvote/crypto';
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

/** Everything a relay or a careless client can add to a report without the log key. */
const DIRT: [name: string, add: (x: any) => void][] = [
  ['unknown member of the receipt', (x) => { x.receipt.note = 'x'; }],
  ['unknown member of the report', (x) => { x.note = 'x'; }],
  ['another format name', (x) => { x.format = 'x'; }],
  ['no experimental flag', (x) => { delete x.experimental; }],
  ['unknown member of the proof', (x) => { x.failed_inclusion.note = 'x'; }],
  ['extra signature line', (x) => { x.checkpoint_note += cosignLine('w', W1.secretKey, W1.publicKey, 'x\n', 1); }],
  ['junk inclusion', (x) => { x.receipt.inclusion = 'junk'; }],
  ['null inclusion', (x) => { x.receipt.inclusion = null; }],
  ['inclusion without members', (x) => { x.receipt.inclusion = {}; }],
  ['inclusion with a junk note', (x) => { x.receipt.inclusion = { tree_size: 3, path: [], checkpoint_note: 'junk' }; }],
  ['path that is not a list', (x) => { x.receipt.inclusion = { tree_size: 3, path: 7, checkpoint_note: note(tree(L)) }; }],
  ['broken path', (x) => { x.receipt.inclusion = { tree_size: 3, path: [b64(L), b64(L)], checkpoint_note: note(tree(L)) }; }],
  ['unknown member of a good inclusion', (x) => {
    x.receipt.inclusion = { tree_size: 3, path: tree(L).inclusionProof(1, 3).map(b64), checkpoint_note: note(tree(L)), note: 'x' };
  }],
];

test('what the log key did not sign never hides a broken promise: the packet is refused, the proof is still reported', () => {
  const r = broken();
  assert.ok(r.ok);
  for (const [name, add] of DIRT) {
    const x = structuredClone(r.value) as any;
    add(x);
    const a = assessMissingBallot(x, anchors, NOW);
    assert.equal(a.ok, false, name);
    assert.ok(!a.ok && a.proven, name);
    assert.deepEqual([a.proven.outcome, a.proven.seq, a.proven.treeSize], ['promise_broken', 1, 3], name);
  }
});

test('junk in a report proves nothing by itself: only the signed promise, the signed head and a verifying proof do', () => {
  const t = tree(L), u = tree(other), good = broken();
  assert.ok(good.ok);
  const spoil: [name: string, change: (x: any) => void][] = [
    ['unsigned promise', (x) => { x.receipt.promise_sig = b64(new Uint8Array(64)); }],
    ['promise for another leaf', (x) => { x.receipt.leaf_hash = b64(seedBytes('zz')); }],
    ['promise for another origin', (x) => { x.receipt.origin = `${ORIGIN}x`; }],
    ['unsigned head', (x) => { x.checkpoint_note = signCheckpoint(ORIGIN, 3, u.root(), W1.secretKey, W1.publicKey); }],
    ['head that does not cover the index', (x) => { x.checkpoint_note = note(u, 1); }],
    ['no proof', (x) => { delete x.failed_inclusion; }],
    ['proof that does not verify', (x) => { x.failed_inclusion.path = []; }],
    ['leaf hash of another length', (x) => { x.failed_inclusion.leaf_hash = b64(new Uint8Array(33)); }],
    ['proof of the promised leaf', (x) => {
      x.checkpoint_note = note(t); x.failed_inclusion = { leaf_hash: b64(L), path: t.inclusionProof(1, 3).map(b64) };
    }],
  ];
  for (const [what, change] of spoil) for (const [name, add] of DIRT) {
    const x = structuredClone(good.value) as any;
    change(x);
    if (x.failed_inclusion !== undefined || name !== 'unknown member of the proof') add(x);
    const a = assessMissingBallot(x, anchors, NOW);
    if (a.ok) assert.notEqual(a.value.outcome, 'promise_broken', `${what} / ${name}`);
    else assert.equal(a.proven, undefined, `${what} / ${name}`);
  }
});

test('a report is built from the signed promise; a saved inclusion that does not verify is left out', () => {
  const u = tree(other), proof = { leafHash: other, path: u.inclusionProof(1, 3) };
  const inclusions = [
    { treeSize: 3, path: [L, L], checkpointNote: note(tree(L)) },
    { treeSize: 2, path: tree(L).inclusionProof(1, 3), checkpointNote: note(tree(L)) },
    { treeSize: 3, path: [], checkpointNote: 'choice-is-yes' },
    { treeSize: 3, path: tree(L).inclusionProof(1, 3), checkpointNote: signCheckpoint(ORIGIN, 3, tree(L).root(), W1.secretKey, W1.publicKey) },
  ];
  for (const inclusion of inclusions) {
    const r = buildMissingBallotReport({ ...receipt(), inclusion }, note(u), proof, anchors);
    assert.ok(r.ok, r.ok ? '' : r.error.message);
    assert.equal('inclusion' in r.value.receipt, false);
    const a = assessMissingBallot(r.value, anchors, NOW);
    assert.ok(a.ok && a.value.outcome === 'promise_broken');
  }
  const unsigned = buildMissingBallotReport({ ...receipt(), promiseSig: new Uint8Array(64) }, note(u), proof, anchors);
  assert.equal(unsigned.ok, false);
});

test('judgeReceipt: the promise first, then the inclusion, each with its own result', () => {
  const t = tree(L), wire = receiptToJson(receipt()) as any;
  const good = { tree_size: 3, path: t.inclusionProof(1, 3).map(b64), checkpoint_note: note(t) };
  const judge = (x: unknown): unknown => {
    const r = judgeReceipt(x, LOG.publicKey);
    return r.ok ? [r.value.inclusion, r.value.receipt.inclusion !== undefined, r.value.deadline] : r.error.code;
  };
  assert.deepEqual(judge(wire), ['ABSENT', false, true]);
  assert.deepEqual(judge({ ...wire, inclusion: good, note: 'x' }), ['VERIFIED', true, true]);
  for (const inclusion of ['junk', null, 0, [], {}, { ...good, path: [] }, { ...good, tree_size: 2 }, { ...good, checkpoint_note: 'x' }]) {
    assert.deepEqual(judge({ ...wire, inclusion }), ['FAILED', false, true], JSON.stringify(inclusion));
  }
  const late = { ...receipt(), checkpointDeadline: NOW + 31 };
  late.promiseSig = ed25519Sign(LOG.secretKey, promiseMessage(ORIGIN, 1, L, NOW, NOW + 31));
  assert.deepEqual(judge({ ...receiptToJson(late), inclusion: good }), ['VERIFIED', true, false], 'a signed wrong deadline is still a promise');
  for (const x of [null, {}, { ...wire, promise_sig: b64(new Uint8Array(64)) }, { ...wire, seq: 2 }]) assert.equal(judge(x), 'QV_BOARD_BAD_RECEIPT');
});
