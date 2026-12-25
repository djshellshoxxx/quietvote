// @verifies QV-07-REQ-032 QV-09-REQ-017
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEntry } from '@quietvote/board';
import { bytesToHex, ed25519Keypair, jcs, sha256, utf8 } from '@quietvote/crypto';
import { makeCast, rollRoot, type ElectionBundle } from '@quietvote/protocol';
import { checkRoll } from '../../web/src/flow/election.ts';
import { keyIdOf } from '../src/auth.ts';
import { World } from './helpers/world.ts';

test('roll check before OPEN: any member can download the whole roll, see its size and find their own key; the export carries every key', { timeout: 180_000 }, async () => {
  const w = new World({ seed: 'roll-check', n: 3, t: 2, voters: 5, witnessQuorum: 0 });
  await w.start();
  try {
    await w.setupOrgAndElection(); await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201); await w.ceremony();
    const base = `/api/v1/elections/${w.electionId}`;
    assert.equal((await w.get(`${base}/state`)).json.phase, 'READY', 'before OPEN');
    const commit = (await w.fetchLog('roll_commit'))[0]!.rec.body as { root: string; size: number };
    assert.equal(commit.size, 5);

    // Unsigned, paginated download, as any member does it.
    const keys: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { json: { items: { pk: string }[]; next_cursor: string | null; roll_size: number } } =
        await w.get(`${base}/roll?limit=2${cursor === null ? '' : `&cursor=${cursor}`}`);
      assert.equal(page.json.roll_size, 5);
      keys.push(...page.json.items.map((i) => bytesToHex(new Uint8Array(Buffer.from(i.pk, 'base64url')))));
      cursor = page.json.next_cursor;
    } while (cursor !== null);
    assert.deepEqual([...keys].sort(), w.voters.map((v) => bytesToHex(v.publicKey)).sort());

    for (const v of w.voters) assert.deepEqual(checkRoll(keys, commit.root, bytesToHex(v.publicKey)), { onRoll: true, rootOk: true });
    const outsider = bytesToHex(ed25519Keypair(sha256(utf8('not a member'))).publicKey);
    assert.deepEqual(checkRoll(keys, commit.root, outsider), { onRoll: false, rootOk: true });
    // A list that was trimmed or padded in transit does not match the committed root, so presence is not reported.
    assert.deepEqual(checkRoll(keys.slice(1), commit.root, keys[1]!), { onRoll: false, rootOk: false });
    assert.deepEqual(checkRoll([...keys, outsider], commit.root, outsider), { onRoll: false, rootOk: false });

    const bundle = JSON.parse((await w.get(`${base}/export.json`)).text) as ElectionBundle;
    assert.deepEqual([...bundle.roll!].sort(), [...keys].sort());
    const rr = rollRoot(bundle.roll!);
    assert.ok(rr.ok && bytesToHex(rr.value) === commit.root);
  } finally { await w.stop(); }
});

test('a skewed voter clock changes nothing: the server clock opens and closes voting and log order decides a revote', { timeout: 180_000 }, async () => {
  const w = new World({ seed: 'skew', n: 3, t: 2, voters: 4, witnessQuorum: 0 });
  await w.start();
  try {
    await w.setupOrgAndElection(); await w.registerVoters();
    assert.equal((await w.publishManifest()).status, 201); await w.ceremony();
    const at = (createdAt: number, voter: number, choice: 'yes' | 'no', supersedes?: string) => {
      const v = w.voters[voter]!, ballot = w.build(voter, { budget: [choice], chair: ['ann'] }, supersedes);
      const e = buildEntry({ origin: w.origin, type: 'ballot', secretKey: v.secretKey, publicKey: v.publicKey,
        nonce: w.rng.bytes(16), createdAt, body: jcs(makeCast(w.params, v.secretKey, ballot)) });
      return { code: bytesToHex(ballot.code), send: () => w.submit(e.headerBytes, e.body) };
    };
    // Before OPEN, a client clock set inside the voting window does not open it.
    const opensAt = Date.parse(w.manifest.voting_open) / 1000;
    const early = await at(opensAt + 60, 0, 'yes').send();
    assert.equal(early.json.code, 'WRONG_PHASE', early.text);
    assert.equal((await w.open()).status, 201);

    const day = 86_400;
    const stamp = w.nowSec - day + 60, slow = at(stamp, 0, 'yes');
    const first = await slow.send();
    assert.equal(first.status, 201, first.text);
    assert.equal((await at(w.nowSec + day - 60, 1, 'yes').send()).status, 201, 'fast clock');
    w.tick(10);
    // The revote is stamped BEFORE the ballot it replaces; the board order still makes it the current one.
    const revote = at(stamp - 30, 0, 'no', slow.code);
    const second = await revote.send();
    assert.equal(second.status, 201, second.text);
    assert.ok(second.json.receipt.seq > first.json.receipt.seq, second.text);
    const current = await w.get(`/api/v1/elections/${w.electionId}/voters/${keyIdOf(w.voters[0]!.publicKey)}/ballots`);
    assert.ok(current.text.includes(String(second.json.receipt.seq)), current.text);
    // Response timestamps are the server's, not an echo of the client's.
    assert.ok(Math.abs(first.json.receipt.promise.sequenced_at - w.nowSec) <= 60, 'not the client\'s stamp, a day away');

    // QV-18 §8 step 8 (advisory time sanity) is the one bound on a voter's clock: beyond 24 h the entry is refused, not reinterpreted.
    for (const skew of [-day - 600, day + 600]) {
      w.tick(10);
      const r = await at(w.nowSec + skew, 2, 'yes').send();
      assert.equal(r.status, 422, r.text);
    }
    // After the server's deadline, a clock set back into the window does not get a ballot in.
    w.clock = Date.parse(w.manifest.voting_close) + (w.manifest.clock_skew_s + 3600) * 1000;
    const late = await at(Date.parse(w.manifest.voting_close) / 1000 - 60, 3, 'yes').send();
    assert.equal(late.json.code, 'WRONG_PHASE', late.text);

    // QV-08-REQ-019 is the other: signed management requests carry a ±120 s replay window.
    const path = `/api/v1/orgs/${w.orgId}`;
    assert.equal((await w.req('GET', path, undefined, { key: w.owner, ts: w.nowSec - 119 })).status, 200);
    const stale = await w.req('GET', path, undefined, { key: w.owner, ts: w.nowSec - 600 });
    assert.equal(stale.status, 401);
    assert.equal(stale.json.reason, 'STALE_TIMESTAMP');
    assert.ok(!stale.text.includes(String(w.nowSec - 600)), 'no client time is reflected');
  } finally { await w.stop(); }
});
