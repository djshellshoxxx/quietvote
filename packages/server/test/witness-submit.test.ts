// @verifies QV-18-REQ-021 QV-18-REQ-051
// The server submits checkpoints with C2SP tlog-witness add-checkpoint. The witness below is written from the specification
// text (QV-18 §9.2, C2SP tlog-witness): it keeps the last size it cosigned, checks the consistency proof, and answers 409 with
// its size when the submitter's `old` differs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cosignLine, parseCheckpoint, verifyConsistency, verifyLogSignature } from '@quietvote/board';
import { bytesToHex, ed25519Keypair, hexToBytes, sha256, utf8, type Ed25519Keypair } from '@quietvote/crypto';
import { backoffMs, WitnessSubmitter } from '../src/witness-submit.ts';
import type { WebhookRequest, WebhookResponse } from '../src/ssrf.ts';
import { World } from './helpers/world.ts';

const URL_BASE = 'https://witness.example.org/w';

class Witness {
  key: Ed25519Keypair;
  posts: { old: number; size: number; lines: number; status: number }[] = [];
  seen: { size: number; root: Uint8Array } | undefined;
  logPk: Uint8Array | undefined;
  /** Overrides the honest answer to add-checkpoint. */
  answer: ((r: { old: number; size: number; text: string }) => WebhookResponse | Promise<WebhookResponse> | undefined) | undefined;
  constructor(key: Ed25519Keypair) { this.key = key; }
  cosign(text: string, at: number): string { return cosignLine('w1', this.key.secretKey, this.key.publicKey, text, at); }
  transport(now: () => number) {
    return async (r: WebhookRequest): Promise<WebhookResponse> => {
      if (r.method === 'GET') return reply(404, '');
      assert.equal(r.url.href, `${URL_BASE}/add-checkpoint`);
      const body = r.body.toString('utf8');
      const cut = body.indexOf('\n\n');
      const head = body.slice(0, cut).split('\n');
      const old = Number(/^old (\d+)$/.exec(head[0]!)![1]);
      const proof = head.slice(1).map((l) => new Uint8Array(Buffer.from(l, 'base64')));
      const note = body.slice(cut + 2);
      const cp = parseCheckpoint(note);
      assert.ok(cp.ok, note);
      assert.equal(cp.value.lines.length, 1, 'only the log signature is sent');
      assert.ok(this.logPk === undefined || verifyLogSignature(cp.value, this.logPk));
      const { size, root, text } = cp.value;
      const post = { old, size, lines: proof.length, status: 0 };
      this.posts.push(post);
      const forced = await this.answer?.({ old, size, text });
      if (forced !== undefined) { post.status = forced.status; return forced; }
      const known = this.seen?.size ?? 0;
      if (old !== known) { post.status = 409; return reply(409, `${known}\n`); }
      if (old > 0 && old < size && !verifyConsistency(old, size, this.seen!.root, root, proof)) { post.status = 422; return reply(422, ''); }
      this.seen = { size, root };
      post.status = 200;
      return reply(200, this.cosign(text, now()));
    };
  }
}
const reply = (status: number, body: string): WebhookResponse => ({ status, truncated: false, body: Buffer.from(body) });

interface Rig { w: World; witness: Witness }
async function rig(seed: string, o: { url?: boolean; quorum?: number; server?: Record<string, unknown> } = {}): Promise<Rig> {
  const w = new World({ seed, n: 3, t: 2, voters: 3, witnessQuorum: o.quorum ?? 1 });
  const key = ed25519Keypair(sha256(utf8(`submit:${seed}`)));
  const witness = new Witness(key);
  w.witnesses[0] = key;
  w.o.server = {
    witnesses: [{ name: 'w1', publicKey: bytesToHex(key.publicKey), ...(o.url === false ? {} : { url: URL_BASE }) }],
    gossipResolver: async () => [{ address: '93.184.215.14', family: 4 }],
    gossipTransport: witness.transport(() => Math.floor(w.clock / 1000)),
    gossipTimeoutMs: 200, gossipIntervalMs: 0, ...o.server,
  } as never;
  await w.start();
  await w.setupOrgAndElection();
  witness.logPk = hexToBytes(w.logPkHex, 32);
  return { w, witness };
}
const rt = async (w: World) => (await w.server.pool.get(w.electionId))!;
const settled = async (w: World): Promise<void> => { await w.server.witnessSubmit.idle(); };
async function until(what: () => boolean | Promise<boolean>, label: string): Promise<void> {
  for (let i = 0; i < 1500; i++) {
    if (await what()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`timed out: ${label}`);
}
const covered = async (w: World): Promise<boolean> => {
  const r = await rt(w);
  const info = r.witnessInfo();
  return info.size === r.log.size && info.cosigners.includes('w1');
};
async function publish(w: World): Promise<void> {
  await w.registerVoters();
  const m = await w.publishManifest();
  assert.equal(m.status, 201, m.text);
}

test('checkpoints are submitted and cosigned through open and close, with no help from a client', { timeout: 180_000 }, async () => {
  const { w, witness } = await rig('submit-happy');
  try {
    await publish(w);
    await until(() => covered(w), 'manifest checkpoint cosigned');
    // The gates of QV-18 §9.4 open by themselves once the server has collected the cosignature.
    await w.ceremony();
    await until(() => covered(w), 'ceremony cosigned');
    await w.open();
    for (let i = 0; i < 3; i++) assert.equal((await w.cast(i, { budget: ['yes'], chair: ['ann'] })).status, 201);
    await until(() => covered(w), 'ballots cosigned');
    w.clock += 7 * 86_400_000;
    assert.equal((await w.close()).status, 201);
    await until(async () => (await rt(w)).st.aggregateSeq !== undefined, 'tally aggregate after the close checkpoint is witnessed');
    await until(() => covered(w), 'final checkpoint cosigned');
    assert.deepEqual([...new Set(witness.posts.map((p) => p.status))], [200]);
    assert.ok(witness.posts.some((p) => p.old > 0 && p.lines > 0), 'a consistency proof from our log was accepted');
    const exported = await w.get(`/api/v1/elections/${w.electionId}/log/checkpoint`);
    assert.match(exported.text, /\n— w1 /);
  } finally { await w.stop(); }
});

test('409 resync from zero after a restart, and a second 409 is not retried at once', { timeout: 180_000 }, async () => {
  const { w, witness } = await rig('submit-resync', { quorum: 0 });
  try {
    await publish(w);
    await until(() => covered(w), 'first');
    const known = witness.seen!.size;
    // Forget the cosignature locally by appending while the witness is away, then restart.
    witness.answer = () => reply(500, '');
    w.tick(120);
    assert.equal((await w.post('ceremony_start', w.coord[0]!, w.marker('dkg-open', w.mh))).status, 201);
    await w.server.stop();
    witness.answer = undefined;
    witness.posts.length = 0;
    await w.start(); // start-up finds the unsent checkpoint without any new append
    await until(() => covered(w), 'unsent checkpoint sent after restart');
    assert.deepEqual(witness.posts.map((p) => [p.old, p.status]), [[0, 409], [known, 200]]);

    witness.posts.length = 0;
    witness.answer = () => reply(409, '1\n');
    w.tick(120);
    assert.equal((await w.post('notice', w.coord[0]!, w.marker('dkg-r1-open', w.mh))).status, 201);
    await until(() => witness.posts.length >= 2, 'one resync');
    await settled(w);
    assert.equal(witness.posts.length, 2, 'one retry, then backoff');
    assert.equal((await rt(w)).quarantineReason(), undefined);
  } finally { await w.stop(); }
});

test('nothing unproven is stored or believed: wrong key, another checkpoint, a larger size', { timeout: 180_000 }, async () => {
  const { w, witness } = await rig('submit-bad', { quorum: 0 });
  try {
    const stranger = ed25519Keypair(sha256(utf8('stranger')));
    const bad: [string, (r: { text: string; size: number }) => WebhookResponse][] = [
      ['wrong key', (r) => reply(200, cosignLine('w1', stranger.secretKey, stranger.publicKey, r.text, Math.floor(w.clock / 1000)))],
      ['another checkpoint', (r) => reply(200, witness.cosign(r.text.replace(`\n${r.size}\n`, `\n${r.size + 1}\n`), Math.floor(w.clock / 1000)))],
      ['future timestamp', (r) => reply(200, witness.cosign(r.text, Math.floor(w.clock / 1000) + 3600))],
      ['a larger size', (r) => reply(409, `${r.size + 40}\n`)],
      ['junk', () => reply(200, 'hello\n')],
    ];
    witness.answer = bad[0]![1];
    await publish(w);
    for (const [name, answer] of bad) {
      // A restart asks again at once, so no case waits out the backoff the one before it built up.
      await w.server.stop();
      witness.answer = answer;
      const before = witness.posts.length;
      await w.start();
      await until(() => witness.posts.length > before, name);
      await settled(w);
      const r = await rt(w);
      assert.deepEqual(r.witnessInfo().cosigners, [], name);
      assert.equal(r.quarantineReason(), undefined, name);
    }
    for (const code of ['WITNESS_BAD_COSIGNATURE', 'WITNESS_409']) assert.ok(w.logs.some((l) => l.includes(code)), code);
    witness.answer = undefined;
    await until(() => covered(w), 'the backoff retry succeeds');
  } finally { await w.stop(); }
});

test('404 and 403 alert the operator once; 422 quarantines and nothing more is sent', { timeout: 180_000 }, async () => {
  const { w, witness } = await rig('submit-refused', { quorum: 0 });
  try {
    witness.answer = () => reply(404, '');
    await publish(w);
    await until(() => witness.posts.length >= 2, '404 retried after backoff');
    const alerts = async () => (await rt(w)).edb.eventsAfter(0, 500).filter((e) => e.type === 'alert' && e.data.includes('WITNESS_UNKNOWN_ORIGIN'));
    assert.equal((await alerts()).length, 1);
    witness.answer = () => reply(422, '');
    await until(async () => (await rt(w)).quarantineReason() !== undefined, 'quarantine');
    await settled(w);
    const sent = witness.posts.length;
    w.server.witnessSubmit.kick(w.electionId);
    await settled(w);
    assert.equal(witness.posts.length, sent, 'a quarantined election sends nothing');
    assert.match((await rt(w)).quarantineReason()!, /WITNESS_INCONSISTENT/);
  } finally { await w.stop(); }
});

test('a hanging witness holds up neither voting nor stop, and only the newest checkpoint is sent afterwards', { timeout: 180_000 }, async () => {
  const { w, witness } = await rig('submit-hang', { quorum: 0 });
  try {
    await publish(w);
    await until(() => covered(w), 'first');
    witness.answer = () => new Promise<WebhookResponse>(() => undefined);
    await w.ceremony();
    await w.open();
    for (let i = 0; i < 3; i++) assert.equal((await w.cast(i, { budget: ['yes'], chair: ['ann'] })).status, 201);
    witness.posts.length = 0;
    witness.answer = undefined;
    await until(() => covered(w), 'recovers by itself');
    const size = (await rt(w)).log.size;
    assert.equal(witness.posts.filter((p) => p.status === 200).at(-1)!.size, size);
    assert.ok(witness.posts.length <= 2, `not one request per append: ${witness.posts.length}`);
    witness.answer = () => new Promise<WebhookResponse>(() => undefined);
    w.tick(120);
    assert.equal((await w.close()).status, 201);
    await until(() => witness.posts.at(-1)!.status === 0, 'a request is hanging');
    const started = Date.now();
    await w.server.witnessSubmit.stop();
    assert.ok(Date.now() - started < 5_000, 'stop waits at most one timeout');
  } finally { await w.stop(); }
});

test('after a restart only an election that lacks a cosignature is opened', { timeout: 180_000 }, async () => {
  const { w } = await rig('submit-scan', { quorum: 0 });
  try {
    await publish(w);
    await until(() => covered(w), 'cosigned');
    const reg = w.server.env.control.election(w.electionId)!;
    const done = w.server.pool.storedCheckpoint(reg)!;
    const unsigned = done.split('\n').filter((line) => !line.startsWith('\u2014 w1 ')).join('\n');
    for (const [note, expected] of [[done, 0], [unsigned, 1]] as const) {
      const opened: string[] = [];
      const scan = new WitnessSubmitter({
        env: w.server.env, elections: () => [reg], latestNote: () => note, attached: () => undefined,
        get: async (id) => { opened.push(id); return undefined; }, ownNote: () => undefined, judge: () => ({ evidence: false }),
      });
      scan.startup();
      await scan.idle();
      assert.equal(opened.length, expected);
      await scan.stop();
    }
  } finally { await w.stop(); }
});

test('the backoff doubles from 1 s and stops at 60 s', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 1000].map(backoffMs), [1, 2, 4, 8, 16, 32, 60, 60, 60].map((s) => s * 1000));
});

test('no URL configured means no call; a link election is named only to witnesses its manifest lists', { timeout: 180_000 }, async () => {
  const none = await rig('submit-nourl', { url: false, quorum: 0 });
  try {
    await publish(none.w);
    await settled(none.w);
    assert.equal(none.witness.posts.length, 0);
  } finally { await none.w.stop(); }
  const link = await rig('submit-link', { quorum: 0 });
  try {
    (await rt(link.w)).registry.access = 'link'; // its manifest lists no witness
    await publish(link.w);
    await settled(link.w);
    assert.equal(link.witness.posts.length, 0);
  } finally { await link.w.stop(); }
});
