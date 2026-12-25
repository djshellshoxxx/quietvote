// @verifies QV-08-REQ-025 (consistency between successive tree heads; no STH exchange between monitors)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BoardLog, MemoryBoardStore, b64u, buildEntry, type EntryType } from '@quietvote/board';
import { bytesToHex, sha256 } from '@quietvote/crypto';
import { logOrigin } from '@quietvote/protocol';
import { fullElection } from '../../server/test/helpers/full.ts';
import { COORD, LOGK, qv, tmp, utf8 } from './helpers.ts';

const ID = 'ab'.repeat(16);
const ORIGIN = logOrigin({ election_id: ID });

function log(bodies: string[]) {
  const store = new MemoryBoardStore();
  const board = new BoardLog({ origin: ORIGIN, store, secretKey: LOGK.secretKey, publicKey: LOGK.publicKey, clock: () => 1_800_000_000, allowUnverifiedSignatures: true });
  const types: EntryType[] = ['manifest', 'ceremony_start', 'joint_key', 'roll_commit', 'election_open'];
  const entries = bodies.map((body, i) => {
    const e = buildEntry({ origin: ORIGIN, type: types[i]!, secretKey: COORD.secretKey, publicKey: COORD.publicKey,
      nonce: sha256(utf8(`mirror-${i}-${body}`)).slice(0, 16), createdAt: 1_800_000_000, body: utf8(body) });
    assert.ok(board.append(e.headerBytes, e.body).ok);
    return { seq: i, header_b64u: b64u(e.headerBytes), body_b64u: b64u(e.body) };
  });
  const note = board.checkpoint();
  assert.ok(note.ok);
  return { note: note.value as string, entries };
}

test('mirror follows append-only growth and refuses rollback, fork, non-extension and altered bodies', async () => {
  const dir = tmp();
  let served = log(['a', 'b']);
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    const from = Number(url.searchParams.get('from'));
    res.setHeader('content-type', 'application/json');
    // one entry per page exercises paging
    res.end(JSON.stringify(url.pathname.endsWith('/checkpoint') ? { note: served.note } : { entries: served.entries.slice(from, from + 1) }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address() as { port: number };
  try {
    const mirror = join(dir, 'm');
    const run = async () => {
      const r = await qv(['mirror', '--server', `http://127.0.0.1:${address.port}`, '--id', ID, '--log-key', bytesToHex(LOGK.publicKey), '--dir', mirror, '--json']);
      return { code: r.code, err: r.err, out: r.out ? JSON.parse(r.out) : undefined };
    };
    const first = await run();
    assert.equal(first.code, 0, first.err);
    assert.equal(first.out.status, 'initialised');
    assert.equal((await run()).out.status, 'unchanged');
    served = log(['a', 'b', 'c']);
    const grown = await run();
    assert.equal(grown.out.status, 'advanced', grown.err);
    assert.equal(grown.out.entries_fetched, 1);
    const head = readFileSync(join(mirror, 'head.note'));

    const refused = async (next: typeof served, reason: string) => {
      served = next;
      const r = await run();
      assert.equal(r.code, 1, reason + r.err);
      assert.equal(r.out?.reason, reason, r.err);
      assert.deepEqual(readFileSync(join(mirror, 'head.note')), head, 'saved head unchanged');
      return r.out.evidence as string;
    };
    await refused(log(['a', 'b']), 'rollback');
    const fork = await refused(log(['a', 'b', 'x']), 'fork');
    const checked = await qv(['equivocation', 'verify', fork, '--log-key', bytesToHex(LOGK.publicKey), '--origin', ORIGIN]);
    assert.equal(checked.code, 0, checked.out + checked.err);
    await refused(log(['z', 'b', 'c', 'd']), 'not_an_extension');
    const tampered = log(['a', 'b', 'c', 'd']);
    tampered.entries[3]!.body_b64u = b64u(utf8('other'));
    await refused(tampered, 'entry_body_mismatch');
    const before = readdirSync(join(mirror, 'evidence')).length;
    await refused(tampered, 'entry_body_mismatch');
    assert.equal(readdirSync(join(mirror, 'evidence')).length, before, 'the same evidence is kept once, never replaced');

    served = log(['a', 'b', 'c', 'd']);
    assert.equal((await run()).out.status, 'advanced');
    // a damaged local copy is not built upon
    writeFileSync(join(mirror, 'entries', '000000000000.json'), '{"entries":[]}');
    assert.equal((await run()).code, 1);
    served = { note: log(['a']).note.replace('\n1\n', '\n9\n'), entries: [] };
    assert.equal((await run()).code, 1, 'unsigned head');
  } finally { server.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('mirror reads a real server log', { timeout: 120_000 }, async () => {
  const w = await fullElection('cli-mirror');
  try {
    const argv = ['mirror', '--server', w.base, '--id', w.electionId, '--log-key', w.logPkHex, '--dir', join(w.dir, 'mirror')];
    const first = await qv(argv);
    assert.equal(first.code, 0, first.out + first.err);
    assert.match(first.out, /MIRROR INITIALISED/);
    assert.match((await qv(argv)).out, /MIRROR UNCHANGED/);
    assert.equal((await qv([...argv.slice(0, -1), join(w.dir, 'other'), '--max-entries', '2'])).code, 1);
  } finally { await w.stop(); }
});
