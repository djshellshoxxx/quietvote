// QV-02-REQ-061: voter's saved receipt + export -> report -> offline check by someone else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { b64u, bundleToJson, BoardLog, MemoryBoardStore, buildEntry, exportBundle, receiptToJson, signPromise, type EntryType } from '@quietvote/board';
import { bytesToHex, sha256 } from '@quietvote/crypto';
import { COORD, LOGK, qv, tmp, utf8, writeJson } from './helpers.ts';

const ORIGIN = 'quietvote/v1/abcdefghijklmnopqrstuvwxyz';
const NOW = 1_800_000_000;

function board() {
  const store = new MemoryBoardStore();
  const log = new BoardLog({ origin: ORIGIN, store, secretKey: LOGK.secretKey, publicKey: LOGK.publicKey, clock: () => NOW, allowUnverifiedSignatures: true });
  let n = 0;
  for (const type of ['manifest', 'ceremony_start', 'joint_key'] as EntryType[]) {
    const e = buildEntry({ origin: ORIGIN, type, secretKey: COORD.secretKey, publicKey: COORD.publicKey,
      nonce: sha256(utf8(`mb-${n++}`)).slice(0, 16), createdAt: NOW, body: utf8(`b${n}`) });
    assert.ok(log.append(e.headerBytes, e.body).ok);
  }
  assert.ok(log.checkpoint().ok);
  return { log, store };
}
const anchors = ['--log-key', bytesToHex(LOGK.publicKey), '--origin', ORIGIN];
const exportTo = (dir: string, store: MemoryBoardStore) => writeJson(dir, 'export.json', bundleToJson(exportBundle(store, {
  origin: ORIGIN, createdAt: NOW, generator: 'test',
  policy: { logPublicKey: LOGK.publicKey, witnessPolicy: { witnesses: [], quorum: 0, noneAcknowledged: true } },
})));

test('report then verify a broken promise; the packet holds only allowlisted public fields', async () => {
  const dir = tmp();
  try {
    const { store } = board();
    const bundle = exportTo(dir, store);
    const receipt = receiptToJson(signPromise(LOGK.secretKey, ORIGIN, 1, sha256(utf8('my ballot')), NOW));
    // Saved receipt files may carry extras (ballot code, build, anything); none of them may reach the report.
    const saved = writeJson(dir, 'receipt.json', { receipt, choice: 'SECRET-CHOICE', xi: 'SECRET-RANDOMNESS', key: 'SECRET-KEY' });
    const out = join(dir, 'report.json');
    const made = await qv(['missing-ballot', 'report', saved, ...anchors, '--export', bundle, '--out', out, '--json']);
    assert.equal(made.code, 0, made.err);
    assert.equal(JSON.parse(made.out).outcome, 'promise_broken');
    const text = readFileSync(out, 'utf8');
    assert.doesNotMatch(text, /SECRET/);
    const report = JSON.parse(text);
    assert.deepEqual(Object.keys(report), ['format', 'experimental', 'receipt', 'checkpoint_note', 'failed_inclusion']);

    const checked = await qv(['missing-ballot', 'verify', out, ...anchors]);
    assert.equal(checked.code, 0, checked.err);
    assert.match(checked.out, /PROMISE BROKEN/);
    assert.match(checked.out, /does not prove: /);

    // never overwrite
    const again = await qv(['missing-ballot', 'report', saved, ...anchors, '--export', bundle, '--out', out]);
    assert.equal(again.code, 4);
    assert.equal(readFileSync(out, 'utf8'), text);

    writeFileSync(out, JSON.stringify({ ...report, choice: 'yes' }));
    const extra = await qv(['missing-ballot', 'verify', out, ...anchors]);
    assert.equal(extra.code, 1);
    assert.match(extra.out, /INVALID/);
    writeFileSync(out, '{');
    assert.equal((await qv(['missing-ballot', 'verify', out, ...anchors])).code, 4);
    assert.equal((await qv(['missing-ballot', 'verify', out, '--origin', ORIGIN])).code, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an index beyond the signed head is not-yet-due or insufficient, never broken', async () => {
  const dir = tmp();
  try {
    const { store } = board();
    const bundle = exportTo(dir, store);
    const receipt = receiptToJson(signPromise(LOGK.secretKey, ORIGIN, 9, sha256(utf8('my ballot')), NOW));
    // the web client's saved file shape
    const u = (s: string) => b64u(Buffer.from(s, 'base64'));
    const web = writeJson(dir, 'web.json', { format: 'qv-receipt/1', ballot_code: 'aa', seq: 9, receipt: {
      origin: ORIGIN, seq: 9, leaf_hash: u(receipt.leaf_hash), promise_sig: u(receipt.promise_sig),
      promise: { sequenced_at: receipt.sequenced_at, checkpoint_deadline: receipt.checkpoint_deadline } } });
    for (const [at, outcome] of [[NOW + 5, 'not_yet_due'], [NOW + 500, 'insufficient_evidence']] as const) {
      const out = join(dir, `${outcome}.json`);
      const r = await qv(['missing-ballot', 'report', web, ...anchors, '--export', bundle, '--out', out, '--at', String(at), '--json']);
      assert.equal(r.code, 3, r.err);
      assert.equal(JSON.parse(r.out).outcome, outcome);
      assert.equal('failed_inclusion' in JSON.parse(readFileSync(out, 'utf8')), false);
      assert.equal((await qv(['missing-ballot', 'verify', out, ...anchors, '--at', String(at)])).code, 3);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an included entry is reported as not missing and writes nothing; wrong anchors fail', async () => {
  const dir = tmp();
  try {
    const { log, store } = board();
    const bundle = exportTo(dir, store);
    const included = log.getReceipt(1);
    assert.ok(included.ok);
    const saved = writeJson(dir, 'receipt.json', receiptToJson(included.value));
    const out = join(dir, 'report.json');
    const r = await qv(['missing-ballot', 'report', saved, ...anchors, '--export', bundle, '--out', out]);
    assert.equal(r.code, 1, r.err);
    assert.match(r.out, /NOT MISSING/);
    assert.equal(existsSync(out), false);
    const wrong = await qv(['missing-ballot', 'report', saved, '--log-key', bytesToHex(COORD.publicKey), '--origin', ORIGIN, '--export', bundle, '--out', out]);
    assert.equal(wrong.code, 4);
    assert.equal(existsSync(out), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('junk around the signed promise hides nothing: the report is still made, and a dirty report still says what it proves', async () => {
  const dir = tmp();
  try {
    const { log, store } = board();
    const bundle = exportTo(dir, store), head = log.checkpoint();
    assert.ok(head.ok);
    const wire = receiptToJson(signPromise(LOGK.secretKey, ORIGIN, 1, sha256(utf8('my ballot')), NOW));
    const junk: Record<string, unknown> = {
      'unknown member': { ...wire, note: 'SECRET' },
      'junk inclusion': { ...wire, inclusion: 'SECRET' },
      'broken path': { ...wire, inclusion: { tree_size: 3, path: [wire.leaf_hash], checkpoint_note: head.value } },
      'junk note': { ...wire, inclusion: { tree_size: 3, path: [], checkpoint_note: 'SECRET' } },
    };
    let clean: any;
    for (const [name, receipt] of Object.entries(junk)) {
      const saved = writeJson(dir, 'receipt.json', receipt), out = join(dir, `${name}.json`);
      const made = await qv(['missing-ballot', 'report', saved, ...anchors, '--export', bundle, '--out', out, '--json']);
      assert.equal(made.code, 0, `${name}: ${made.err}`);
      const shown = JSON.parse(made.out);
      assert.deepEqual([shown.outcome, shown.saved_inclusion], ['promise_broken', name === 'unknown member' ? 'ABSENT' : 'FAILED'], name);
      clean = JSON.parse(readFileSync(out, 'utf8'));
      assert.doesNotMatch(JSON.stringify(clean), /SECRET/, name);
      assert.equal('inclusion' in clean.receipt, false);
      assert.equal((await qv(['missing-ballot', 'verify', out, ...anchors])).code, 0, name);
    }
    for (const [name, receipt] of Object.entries(junk)) {
      const dirty = writeJson(dir, 'dirty.json', { ...clean, receipt });
      const text = await qv(['missing-ballot', 'verify', dirty, ...anchors]), json = await qv(['missing-ballot', 'verify', dirty, ...anchors, '--json']);
      assert.deepEqual([text.code, json.code], [1, 1], name);
      assert.match(text.out, /PROMISE BROKEN\npacket: INVALID/, name);
      const v = JSON.parse(json.out);
      assert.deepEqual([v.outcome, v.packet], ['promise_broken', 'invalid'], name);
      assert.doesNotMatch(text.out + json.out, /SECRET/, 'unchecked text is never printed');
    }
    // without a signed promise nothing is proven, with or without junk
    const forged = writeJson(dir, 'forged.json', { ...clean, note: 'x', receipt: { ...clean.receipt, promise_sig: Buffer.alloc(64).toString('base64') } });
    const refused = await qv(['missing-ballot', 'verify', forged, ...anchors, '--json']);
    assert.equal(refused.code, 1);
    assert.equal(JSON.parse(refused.out).outcome, 'invalid');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
