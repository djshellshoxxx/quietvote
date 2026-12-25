// @verifies QV-18-REQ-053
// The witness half of the rollback guard: a restored or forked log quarantines, anything unproven does not, and a witness that
// is down or slow never stops the server for long. The witness is a controlled transport behind the real SSRF checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cosignLine, signCheckpoint } from '@quietvote/board';
import { bytesToHex, ed25519Keypair, sha256, utf8 } from '@quietvote/crypto';
import { open as unseal } from '../src/kek.ts';
import { runDoctor } from '../src/doctor.ts';
import type { ServerOptions } from '../src/config.ts';
import type { WebhookRequest, WebhookResponse } from '../src/ssrf.ts';
import { DatabaseSync } from 'node:sqlite';
import { World } from './helpers/world.ts';

type Answer = (originHash: string) => WebhookResponse | 'hang' | Error;
const text = (body: string, status = 200): WebhookResponse => ({ status, truncated: false, body: Buffer.from(body) });
const admin = ed25519Keypair(sha256(utf8('rollback:admin')));

/** A witness that serves what `notes` holds, keyed by the hex SHA-256 of the origin. */
class Witness {
  readonly notes = new Map<string, string>();
  readonly asked: WebhookRequest[] = [];
  answer: Answer = (hash) => { const note = this.notes.get(hash); return note === undefined ? text('', 404) : text(note); };
  readonly transport = async (r: WebhookRequest): Promise<WebhookResponse> => {
    this.asked.push(r);
    const a = this.answer(r.url.pathname.split('/').at(-2)!);
    if (a === 'hang') return new Promise(() => undefined);
    if (a instanceof Error) throw a;
    return a;
  };
}
const hashOf = (origin: string): string => bytesToHex(sha256(utf8(origin)));

async function world(witness: Witness, seed = 'rollback', extra: Partial<ServerOptions> = {}): Promise<World> {
  const w = new World({ seed, n: 3, t: 2, voters: 2, witnessQuorum: 0 });
  w.o.server = {
    witnesses: [{ name: 'w1', publicKey: bytesToHex(w.witnesses[0]!.publicKey), url: 'https://witness.example/monitor' }],
    adminKeys: [bytesToHex(admin.publicKey)], gossipIntervalMs: 0, gossipTimeoutMs: 100,
    gossipResolver: async () => [{ address: '93.184.216.34', family: 4 }], gossipTransport: witness.transport, ...extra,
  };
  await w.start();
  return w;
}
async function election(w: World): Promise<void> {
  await w.setupOrgAndElection(); await w.registerVoters(); assert.equal((await w.publishManifest()).status, 201);
}
const latest = async (w: World): Promise<string> => (await w.get(`/api/v1/elections/${w.electionId}/log/checkpoint`)).text;
/** What the witness would publish for a note: the same note plus its cosignature. */
function cosigned(w: World, note: string, key = w.witnesses[0]!): string {
  const body = note.slice(0, note.indexOf('\n\n') + 1);
  return note + cosignLine('w1', key.secretKey, key.publicKey, body, w.nowSec);
}
async function append(w: World): Promise<number> {
  w.tick();
  const r = await w.post('ceremony_start', w.coord[0]!, w.marker('dkg-open', w.mh));
  return r.status;
}
async function restart(w: World, swap?: () => void): Promise<void> {
  await w.server.stop(); swap?.(); await w.start();
  await w.server.gossip.idle();
}
/** A checkpoint of this log that our key really signed, at any size and root (what a lost or forked history leaves behind). */
async function signedByLog(w: World, size: number, fill: number): Promise<string> {
  const rt = (await w.server.pool.get(w.electionId))!;
  const env = w.server.env, reg = env.control.election(w.electionId)!;
  const sk = unseal(unseal(env.kek.unsafeExport(), reg.dek_wrapped!, `dek:${w.electionId}`), rt.edb.row().log_sk_enc!, 'log_sk');
  return signCheckpoint(rt.origin, size, new Uint8Array(32).fill(fill), sk, rt.logPk);
}
const status = (w: World): Promise<string> => w.get('/status').then((r) => r.json.rollback_guard);

test('an old data directory restored: the witness holds a larger cosigned size, so the election is quarantined before it signs', { timeout: 180_000 }, async () => {
  const witness = new Witness(), w = await world(witness);
  const copies = mkdtempSync(join(tmpdir(), 'qv-restore-'));
  try {
    await election(w);
    await w.server.stop();
    cpSync(w.dir, join(copies, 'old'), { recursive: true }); // control.sqlite too: the local anchor is rolled back with it
    await w.start();
    assert.equal(await append(w), 201);
    const newNote = await latest(w);
    witness.notes.set(hashOf(w.origin), cosigned(w, newNote));
    await w.server.stop();
    cpSync(w.dir, join(copies, 'new'), { recursive: true });
    const restore = (name: string) => () => { rmSync(w.dir, { recursive: true, force: true }); cpSync(join(copies, name), w.dir, { recursive: true }); };
    restore('old')();
    await w.start();
    assert.equal(await append(w), 503);
    const state = (await w.get(`/api/v1/elections/${w.electionId}/state`)).json;
    assert.equal(state.integrity, 'quarantined');
    const rt = (await w.server.pool.get(w.electionId))!;
    assert.match(rt.quarantineReason()!, /ROLLBACK_SUSPECTED/);
    assert.ok(rt.edb.eventsAfter(0, 200).some((e) => e.type === 'alert'), 'the operator is alerted');
    assert.equal((await w.get(`/api/v1/elections/${w.electionId}/log/entries`)).status, 200, 'reads continue');
    // QV-28 §10.2: clearing is refused while the log is still short; restoring the copy that holds the entries resumes.
    const incident = JSON.parse(rt.quarantineReason()!).incident as string;
    const clear = await w.signed('POST', `/api/v1/admin/elections/${w.electionId}/quarantine/clear`, { ack: incident, verified_against: ['witness:w1'] }, admin, w.idemKey());
    assert.equal(clear.status, 409, clear.text);
    await restart(w, restore('new'));
    w.tick();
    assert.equal((await w.post('notice', w.coord[0]!, w.marker('dkg-r1-open', w.mh))).status, 201, 'the full log resumes');
    assert.equal(await status(w), 'confirmed');
  } finally { await w.stop(); rmSync(copies, { recursive: true, force: true }); }
});

test('the timer path: a cosigned larger size or a different root at a held size quarantines a running election', { timeout: 180_000 }, async () => {
  for (const [kind, code] of [['ahead', 'ROLLBACK_SUSPECTED'], ['fork', 'EQUIVOCATION']] as const) {
    const witness = new Witness(), w = await world(witness, `guard-${kind}`);
    try {
      await election(w);
      const size = (await w.server.pool.get(w.electionId))!.log.size;
      witness.notes.set(hashOf(w.origin), cosigned(w, await signedByLog(w, kind === 'ahead' ? size + 5 : size, 7)));
      await w.server.gossip.runOnce();
      assert.match((await w.server.pool.get(w.electionId))!.quarantineReason() ?? '', new RegExp(code), kind);
      assert.equal(await append(w), 503);
    } finally { await w.stop(); }
  }
});

test('nothing unproven quarantines: 409, unsigned or wrongly signed larger sizes, junk and silence only mean "not confirmed"', { timeout: 180_000 }, async () => {
  const witness = new Witness(), w = await world(witness);
  try {
    await election(w);
    const rt = (await w.server.pool.get(w.electionId))!;
    const ahead = await signedByLog(w, rt.log.size + 50, 9);
    const stranger = ed25519Keypair(sha256(utf8('not the pinned witness')));
    const lines = ahead.split('\n'), forged = `${lines[0]}\n999999\n${lines[2]}\n\n${lines[4]}\n`;
    const cases: [string, Answer][] = [
      ['409 with a larger size', () => text(`${rt.log.size + 50}\n`, 409)],
      ['no cosignature', () => text(ahead)],
      ['cosigned by another key', () => text(cosigned(w, ahead, stranger))],
      ['cosigned but not signed by the log', () => text(cosigned(w, forged))],
      ['future-dated cosignature', () => { const body = ahead.slice(0, ahead.indexOf('\n\n') + 1); const k = w.witnesses[0]!; return text(ahead + cosignLine('w1', k.secretKey, k.publicKey, body, w.nowSec + 3600)); }],
      ['junk', () => text('not a note')],
      ['server error', () => text('', 500)],
      ['down', () => new Error('ECONNREFUSED')],
    ];
    for (const [what, answer] of cases) {
      witness.answer = answer;
      w.tick(120); // past the hold-off after an unreachable witness
      await w.server.gossip.runOnce();
      assert.equal(rt.quarantineReason(), undefined, what);
      assert.equal(await status(w), 'not_confirmed', what);
    }
    assert.ok(w.logs.some((l) => l.includes('WITNESS_409')), 'witness 409 observed');
    assert.equal(await append(w), 201, 'sequencing continues (QV-18-REQ-051)');
    const listed = (await w.signed('GET', '/api/v1/admin/status', undefined, admin)).json.rollback_guard;
    assert.deepEqual(listed, { state: 'not_confirmed', unconfirmed_elections: [w.electionId] });
    const doctor = () => runDoctor({ dataDir: w.dir, now: () => w.clock, ...w.o.server }).checks.find((c) => c.check === 'rollback_guard')!;
    assert.deepEqual(doctor(), { check: 'rollback_guard', status: 'not_run', code: 'ROLLBACK_GUARD_NOT_CONFIRMED' });
    const note = await latest(w);
    witness.answer = () => text(cosigned(w, note));
    w.tick(120);
    await w.server.gossip.runOnce();
    assert.equal(await status(w), 'confirmed');
    assert.equal(doctor().code, 'ROLLBACK_GUARD_CONFIRMED');
    const asked = witness.asked.at(-1)!;
    assert.equal(asked.method, 'GET');
    assert.equal(asked.url.href, `https://witness.example/monitor/${hashOf(w.origin)}/checkpoint`);
    assert.equal(asked.body.length, 0);
  } finally { await w.stop(); }
});

test('a witness that hangs costs one bounded wait at start-up, not one per election, and only the rolled-back election is stopped', { timeout: 180_000 }, async () => {
  const witness = new Witness(), w = await world(witness);
  try {
    await election(w);
    const first = { id: w.electionId, origin: w.origin };
    const second: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await w.signed('POST', `/api/v1/orgs/${w.orgId}/elections`, { title: `other ${i}` }, w.owner, w.idemKey());
      assert.equal(r.status, 201, r.text);
      second.push(r.json.election_id as string);
    }
    witness.answer = () => 'hang';
    await w.server.stop();
    const started = Date.now();
    await w.start();
    assert.equal(await append(w), 201, 'the witness being silent does not stop signing');
    for (const id of second) assert.equal((await w.server.pool.get(id))!.quarantineReason(), undefined);
    assert.ok(Date.now() - started < 5_000, `bounded: ${Date.now() - started} ms`);
    assert.equal(await status(w), 'not_confirmed');

    // One of two elections is behind what the witness cosigned; the other is not.
    await w.server.gossip.idle(); // the start-up round
    const ahead = cosigned(w, await signedByLog(w, 500, 3));
    witness.answer = (hash) => (hash === hashOf(first.origin) ? text(ahead) : text('', 404));
    w.tick(120);
    await w.server.gossip.runOnce();
    assert.match((await w.server.pool.get(first.id))!.quarantineReason() ?? '', /ROLLBACK_SUSPECTED/);
    assert.equal((await w.server.pool.get(second[0]!))!.quarantineReason(), undefined);
    assert.equal(await append(w), 503);
  } finally { await w.stop(); }
});

test('with no witness URL and no mirror, nothing is asked and nothing is reported', async () => {
  const witness = new Witness();
  const w = await world(witness, 'guard-off', { witnesses: [{ name: 'w1', publicKey: bytesToHex(admin.publicKey) }] });
  try {
    await election(w);
    await w.server.gossip.runOnce();
    assert.equal(witness.asked.length, 0);
    assert.equal(await status(w), undefined);
    assert.equal(runDoctor({ dataDir: w.dir, now: () => w.clock }).checks.find((c) => c.check === 'rollback_guard')!.code, 'ROLLBACK_GUARD_NOT_CONFIGURED');
  } finally { await w.stop(); }
});

test('the sweep does not open an archived election: it holds no signing key', { timeout: 180_000 }, async () => {
  const witness = new Witness(), w = await world(witness, 'rollback-archived');
  try {
    await election(w);
    // Opening asks once (before signing) and the sweep asks again.
    for (const [state, asked, open] of [['OPEN', 2, 1], ['ARCHIVED', 0, 0]] as const) {
      const db = new DatabaseSync(join(w.dir, 'control.sqlite'));
      db.prepare('UPDATE election_registry SET state=?').run(state);
      db.close();
      await w.server.pool.evict(w.electionId);
      const before = witness.asked.length;
      await w.server.gossip.runOnce();
      assert.equal(witness.asked.length - before, asked, state);
      assert.equal(w.server.pool.openCount(), open, state);
    }
  } finally { await w.stop(); }
});

test('a witness URL obeys the outbound policy at start', async () => {
  for (const url of ['http://witness.example/', 'https://127.0.0.1/', 'https://localhost/']) {
    await assert.rejects(world(new Witness(), 'guard-url', { witnesses: [{ name: 'w1', publicKey: bytesToHex(admin.publicKey), url }] }), /witnesses url/, url);
  }
});
