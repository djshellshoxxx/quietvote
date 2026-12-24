// @verifies QV-18-REQ-011
// Off-thread ballot verification: whatever a worker does, only its answer about the exact checked bytes can accept a
// ballot, and the accept or refuse result is the same as inline verification.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { makeCast } from '@quietvote/protocol';
import { VerifyPool } from '../src/verify-pool.ts';
import type { ServerOptions } from '../src/config.ts';
import { World, type Resp } from './helpers/world.ts';

/** A worker that runs `script` for every request `m`; it has the pool's digest helpers. */
function fake(script: string): () => Worker {
  const helpers = new URL('../src/ballot-verify.ts', import.meta.url).href;
  return () => new Worker(new URL(`data:text/javascript,${encodeURIComponent(`
    import { parentPort } from 'node:worker_threads';
    import { bodyDigest, paramsDigest } from '${helpers}';
    parentPort.on('message', (m) => { const good = { id: m.id, body: bodyDigest(m.body), params: paramsDigest(m.params), verdict: null }; ${script} });
  `)}`));
}

async function world(seed: string, voters: number, server: Partial<ServerOptions> = {}): Promise<World> {
  const w = new World({ seed, n: 3, t: 2, voters, witnessQuorum: 0, server: { verifyWorkers: 2, ...server } });
  await w.start();
  await w.setupOrgAndElection();
  await w.registerVoters();
  assert.equal((await w.publishManifest()).status, 201);
  await w.ceremony();
  assert.equal((await w.open()).status, 201);
  return w;
}

const ballot = (w: World, i: number, mutate?: (env: Record<string, any>) => void) => {
  const env = makeCast(w.params, w.voters[i]!.secretKey, w.build(i, { budget: ['yes'], chair: ['ann'] })) as unknown as Record<string, any>;
  mutate?.(env);
  return w.entry('ballot', w.voters[i]!, env as never);
};
const send = (w: World, e: ReturnType<typeof ballot>): Promise<Resp> => w.submit(e.headerBytes, e.body);
const size = async (w: World): Promise<number> => (await w.server.pool.get(w.electionId))!.log.size;

/** Replaces the running server's pool. */
async function usePool(w: World, pool: VerifyPool): Promise<void> {
  await w.server.env.verifier!.close();
  w.server.env.verifier = pool;
}

test('a worker that crashes, hangs, answers wrongly or answers for other bytes never gets a ballot accepted', { timeout: 120_000 }, async () => {
  const w = await world('pool-faults', 3);
  try {
    const invalid = ballot(w, 0, (env) => { env['sig'] = '00'.repeat(64); });
    const before = await size(w);
    const faults: [string, string, number?][] = [
      ['crash', 'process.exit(1);'],
      ['throws', "throw new Error('boom');"],
      ['no answer', '', 300],
      ['answer for another request', 'parentPort.postMessage({ ...good, id: m.id + 1 });'],
      ['answer for other bytes', 'parentPort.postMessage({ ...good, body: bodyDigest(new Uint8Array([1])) });'],
      ['answer under other parameters', "parentPort.postMessage({ ...good, params: '00' });"],
      ['no verdict', 'parentPort.postMessage({ id: good.id, body: good.body, params: good.params });'],
      ['truthy verdict', 'parentPort.postMessage({ ...good, verdict: true });'],
      ['checked tampered bytes', 'const t = new Uint8Array(m.body); t[t.length - 2] ^= 1; parentPort.postMessage({ ...good, body: bodyDigest(t) });'],
    ];
    for (const [name, script, timeoutMs] of faults) {
      await usePool(w, new VerifyPool(1, timeoutMs ?? 20_000, fake(script)));
      const r = await send(w, invalid);
      assert.equal(r.status, 503, `${name}: ${r.status} ${r.text}`);
      assert.equal(r.json.code, 'BUSY', name);
      w.tick(30); // each attempt counts against the voter's ballot interval
      assert.equal(await size(w), before, `${name} appended`);
    }
    // A spawn that fails refuses too.
    await usePool(w, new VerifyPool(1, 1000, () => { throw new Error('no threads'); }));
    assert.equal((await send(w, ballot(w, 1))).status, 503);
    assert.equal(await size(w), before);
  } finally { await w.stop(); }
});

test('the pool recovers after a fault, bounds admission, and shutdown refuses pending work', { timeout: 120_000 }, async () => {
  const w = await world('pool-queue', 3, { maxVerifyQueue: 1 });
  try {
    const before = await size(w);
    await usePool(w, new VerifyPool(1, 60_000, fake('')));
    const stuck = send(w, ballot(w, 0));
    while (w.server.env.inflight.n === 0) await new Promise((r) => setTimeout(r, 5));
    const full = await send(w, ballot(w, 1));
    assert.equal(full.status, 503);
    assert.equal(full.json.code, 'BUSY');
    await w.server.env.verifier!.close();
    assert.equal((await stuck).status, 503);
    assert.equal(await size(w), before);
    assert.equal(w.server.env.inflight.n, 0);

    w.tick(30);
    w.server.env.verifier = new VerifyPool(1, 60_000);
    const ok = await send(w, ballot(w, 0));
    assert.equal(ok.status, 201, ok.text);
  } finally { await w.stop(); }
});

const hostile: [string, (env: Record<string, any>) => void][] = [
  ['signature', (e) => { e['sig'] = '00'.repeat(64); }],
  ['range proof', (e) => { const s = e['body'].contests[0].sel; [s[0].c0, s[0].c1] = [s[0].c1, s[0].c0]; }],
  ['point', (e) => { e['body'].contests[0].sel[0].a = 'ff'.repeat(32); }],
  ['context', (e) => { e['body'].ctx = '00'.repeat(32); }],
  ['missing contest', (e) => { e['body'].contests.pop(); }],
  ['extra field', (e) => { e['extra'] = 1; }],
  ['wrong intent', (e) => { e['intent'] = 'spoil'; }],
  ['supersedes', (e) => { e['body'].supersedes = '11'.repeat(32); }],
];

test('the same hostile ballots get the same result with and without the pool', { timeout: 120_000 }, async () => {
  const run = async (verifyWorkers: number): Promise<unknown[]> => {
    const w = await world('pool-parity', hostile.length + 1, { verifyWorkers });
    try {
      const out: unknown[] = [];
      for (const [i, [name, mutate]] of hostile.entries()) {
        const r = await send(w, ballot(w, i, mutate));
        out.push([name, r.status, r.json.code, r.json.reason, r.json.detail]);
      }
      const good = await send(w, ballot(w, hostile.length));
      out.push(['good', good.status, w.server.env.stats.proofVerifications, await size(w)]);
      return out;
    } finally { await w.stop(); }
  };
  const inline = await run(0);
  assert.deepEqual(await run(2), inline);
  assert.ok(inline.slice(0, -1).every((r) => (r as number[])[1]! >= 400), JSON.stringify(inline));
  assert.equal((inline.at(-1) as number[])[1], 201);
});

test('concurrent ballots are all appended once through the pool', { timeout: 120_000 }, async () => {
  const w = await world('pool-many', 12);
  try {
    const before = await size(w);
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => send(w, ballot(w, i))));
    assert.deepEqual(results.map((r) => r.status), Array(12).fill(201));
    assert.equal(await size(w), before + 12);
  } finally { await w.stop(); }
});

test("a voter's replacement ballot stays behind the first one while that is still being verified", { timeout: 120_000 }, async () => {
  const w = await world('pool-order', 3);
  try {
    await usePool(w, new VerifyPool(1, 60_000, fake('setTimeout(() => parentPort.postMessage(good), 1500);')));
    const v = w.voters[0]!;
    const a = w.build(0, { budget: ['yes'], chair: ['ann'] });
    const b = w.build(0, { budget: ['no'], chair: ['ann'] }, Buffer.from(a.code).toString('hex'));
    const entry = (built: typeof a) => w.entry('ballot', v, makeCast(w.params, v.secretKey, built) as never);
    const before = await size(w);
    const first = send(w, entry(a));
    while (w.server.env.inflight.n === 0) await new Promise((r) => setTimeout(r, 5));
    w.tick(30); // past the voter's ballot interval
    const both = await Promise.all([first, send(w, entry(b))]);
    assert.deepEqual(both.map((r) => r.json.reason ?? r.status), [201, 201]);
    assert.equal(await size(w), before + 2);
  } finally { await w.stop(); }
});
