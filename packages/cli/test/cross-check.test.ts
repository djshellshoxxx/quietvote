// @verifies QV-18-REQ-027
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MerkleTree, b64, checkpointText, cosignLine, signCheckpoint } from '@quietvote/board';
import { bytesToHex, ed25519Keypair, sha256 } from '@quietvote/crypto';
import { logOrigin } from '@quietvote/protocol';
import { openWitness, serveWitness } from '../../server/src/witness.ts';
import { qv, tmp, utf8 } from './helpers.ts';
import { writePrivateFixture } from './private-fixture.ts';

const ID = 'cd'.repeat(16);
const ORIGIN = logOrigin({ election_id: ID });
const LOG = ed25519Keypair(sha256(utf8('cross/log')));
const W = ed25519Keypair(sha256(utf8('cross/witness')));
const KEY = bytesToHex(LOG.publicKey);

function tree(label: string, n: number): MerkleTree {
  const t = new MerkleTree();
  for (let i = 0; i < n; i++) t.appendLeaf(utf8(`${i < 4 ? 'shared' : label}-${i}`));
  return t;
}
const note = (t: MerkleTree, n: number): string => signCheckpoint(ORIGIN, n, t.root(n), LOG.secretKey, LOG.publicKey);
const cosigned = (t: MerkleTree, n: number): string => note(t, n) + cosignLine('w1', W.secretKey, W.publicKey, checkpointText(ORIGIN, n, t.root(n)), 1_800_000_000);

async function serve(handler: (path: string, q: URLSearchParams) => [number, string]) {
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    const [status, body] = handler(url.pathname, url.searchParams);
    res.writeHead(status, status === 302 ? { location: body } : {}); res.end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    close: () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }) };
}
/** The board: what the election server shows. */
const board = (get: () => [MerkleTree, number]) => serve((path, q) => {
  const [t, n] = get();
  if (path.endsWith('/log/checkpoint')) return [200, JSON.stringify({ note: note(t, n) })];
  const from = Number(q.get('old')), to = Number(q.get('new'));
  return to > n ? [400, '{}'] : [200, JSON.stringify({ path: t.consistencyProof(from, to).map((h) => b64(h)) })];
});

test('the server head is compared with witnesses and mirrors; divergence writes a portable proof', async () => {
  const dir = tmp();
  let shown: [MerkleTree, number] = [tree('a', 12), 12];
  let witness: [number, string] = [200, ''];
  let mirror: [number, string] = [200, ''];
  const server = await board(() => shown);
  const w = await serve((path) => (path === `/${bytesToHex(sha256(utf8(ORIGIN)))}/checkpoint` ? witness : [404, '']));
  const m = await serve(() => mirror);
  const spec = `w1,${bytesToHex(W.publicKey)},${w.url}`;
  let n = 0;
  const check = async (...peers: string[]) => {
    const out = join(dir, `evidence-${n++}.json`);
    const r = await qv(['online', 'cross-check', '--server', server.url, '--id', ID, '--log-key', KEY, '--out', out, '--json',
      ...(peers.length ? peers : ['--witness', spec, '--mirror', m.url])]);
    return { ...r, file: out, report: r.out ? JSON.parse(r.out) as { status: string; peers: { result: string }[] } : undefined };
  };
  const set = (wit: [MerkleTree, number], mir: [MerkleTree, number]): void => {
    witness = [200, cosigned(...wit)]; mirror = [200, JSON.stringify({ note: note(...mir) })];
  };
  const proven = async (file: string): Promise<number> => (await qv(['equivocation', 'verify', file, '--log-key', KEY, '--origin', ORIGIN])).code;
  try {
    const a = tree('a', 12), fork = tree('b', 12);
    set([a, 9], [a, 12]);
    const ok = await check();
    assert.equal(ok.code, 0, ok.err + ok.out);
    assert.deepEqual(ok.report!.peers.map((p) => p.result), ['consistent', 'consistent']);
    assert.equal(existsSync(ok.file), false);

    set([fork, 12], [a, 12]);
    const forked = await check();
    assert.equal(forked.code, 1, forked.err);
    assert.equal(forked.report!.status, 'divergence');
    assert.equal(await proven(forked.file), 0, 'proof verifies offline');

    set([a, 12], [fork, 9]);
    const inconsistent = await check();
    assert.equal(inconsistent.code, 1);
    assert.match(readFileSync(inconsistent.file, 'utf8'), /"kind":"inconsistent"/);
    assert.notEqual(await proven(inconsistent.file), 2);

    shown = [a, 8];
    set([a, 12], [a, 8]);
    const rolled = await check();
    assert.equal(rolled.code, 1, 'a witness has seen more than the server shows');
    assert.match(readFileSync(rolled.file, 'utf8'), /"kind":"rollback"/);
    shown = [a, 12];

    // Silence and unverifiable answers are never a pass.
    for (const bad of [[404, ''], [500, ''], [200, 'nonsense'], [200, note(a, 12)], [302, `${m.url}/x`]] as [number, string][]) {
      witness = bad;
      const r = await check('--witness', spec);
      assert.equal(r.code, 3, `${bad}: ${r.out}`);
      assert.equal(r.report!.status, 'not_confirmed');
    }
    set([a, 12], [a, 12]);
    mirror = [404, ''];
    assert.equal((await check()).code, 3, 'one silent peer of two');
    assert.equal((await check('--mirror', 'http://127.0.0.1:1')).code, 3);
    const none = await qv(['online', 'cross-check', '--server', server.url, '--id', ID, '--log-key', KEY]);
    assert.equal(none.code, 2, 'no default outbound peer');
    assert.equal((await check('--mirror', 'http://example.com')).code, 2);
  } finally { await server.close(); await w.close(); await m.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('it accepts the answer of our own witness', { skip: process.platform === 'win32' }, async () => {
  const dir = tmp();
  const a = tree('a', 12);
  const config = join(dir, 'w.json'), key = join(dir, 'w.key');
  writeFileSync(config, JSON.stringify({ name: 'w1', origins: [{ origin: ORIGIN, log_key: KEY }] }), { mode: 0o600 });
  writePrivateFixture(key, JSON.stringify({ format: 'qv-voter-key/v1', public_key: bytesToHex(W.publicKey), seed: bytesToHex(sha256(utf8('cross/witness'))) }));
  const running = await serveWitness(openWitness({ configPath: config, keyPath: key, stateDir: join(dir, 'state'), startAtZero: [ORIGIN] }), '127.0.0.1', 0);
  const server = await board(() => [a, 12]);
  try {
    assert.equal((await fetch(`${running.url}/add-checkpoint`, { method: 'POST', body: `old 0\n\n${note(a, 7)}` })).status, 200);
    const r = await qv(['online', 'cross-check', '--server', server.url, '--id', ID, '--log-key', KEY, '--witness', `w1,${bytesToHex(W.publicKey)},${running.url}`]);
    assert.equal(r.code, 0, r.err + r.out);
  } finally { await running.stop(); await server.close(); rmSync(dir, { recursive: true, force: true }); }
});
