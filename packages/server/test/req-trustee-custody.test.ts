// @verifies QV-07-REQ-010 QV-07-REQ-016
// The server holds no trustee secret and no decryption capability, and fewer than t trustees means STALLED with no result.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bytesToHex } from '@quietvote/crypto';
import { signRecord } from '@quietvote/protocol';
import { World } from './helpers/world.ts';

const packages = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/** Functions that take, make or rebuild a secret: they belong to trustee and voter clients, never to the server. */
const SECRET_SIDE = [
  'trusteeDecryptTally', 'trusteeDecryptSpoiled', 'dkgDeal', 'dkgMakeShares', 'dkgReceiveShare', 'dkgFinalShare', 'dkgKeyconf', 'dkgMakeComplaint',
  'decryptShare', 'decryptShareWithDh', 'reconstructSecret', 'elgamalDecryptToPoint', 'scalarRandom', 'scalarRandomNonZero', 'decProve',
];

test('server code cannot reach trustee custody: no trustee package, no secret-side function, no wildcard or computed import', () => {
  // Every file the server process can load from its own package, following relative imports from src/ and bin/.
  const roots = ['server/src', 'server/bin'].flatMap((d) => readdirSync(join(packages, d), { recursive: true }).map((f) => join(packages, d, String(f))))
    .filter((f) => /\.(ts|mjs)$/.test(f));
  const seen = new Set<string>(), queue = [...roots], specifiers = new Set<string>(), protocolClauses: string[] = [];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:'"])\/\/.*$/gm, '$1');
    for (const m of source.matchAll(/(?:^|\n)\s*(import|export)\b([^;'"]*?)\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*([^)]*)\)|(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g)) {
      const clause = m[2] ?? '', dynamic = m[4];
      if (dynamic !== undefined) assert.match(dynamic.trim(), /^'[^']+'$|^"[^"]+"$/, `${file}: computed import`);
      const spec = m[3] ?? m[5] ?? dynamic!.trim().slice(1, -1);
      specifiers.add(spec);
      if (spec === '@quietvote/protocol') protocolClauses.push(clause);
      if (spec.startsWith('.')) { const next = resolve(dirname(file), spec); assert.ok(existsSync(next), `${file}: ${spec}`); queue.push(next); continue; }
      if (spec.startsWith('@quietvote/')) {
        assert.ok(!clause.includes('*'), `${file}: wildcard import of ${spec}`);
        for (const name of SECRET_SIDE) assert.ok(!new RegExp(`\\b${name}\\b`).test(clause), `${file} imports ${name} from ${spec}`);
      }
    }
  }
  // Positive control: a named import spread over several lines is read (election.ts combines PUBLIC spoil shares).
  assert.ok(protocolClauses.some((c) => /\bdecryptSpoiled\b/.test(c)), 'import clauses are being parsed');
  assert.ok(seen.size > 40 && specifiers.has('@quietvote/protocol'), 'the walk saw the server');
  assert.ok(![...seen].some((f) => f.includes(`${join('packages', 'trustee')}`)), 'a relative import reaches packages/trustee');
  // The declared dependency closure has no trustee package.
  const closure = new Set<string>(), deps = ['server'];
  while (deps.length > 0) {
    const name = deps.pop()!;
    const json = JSON.parse(readFileSync(join(packages, name, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    for (const dep of Object.keys(json.dependencies ?? {}).filter((d) => d.startsWith('@quietvote/'))) {
      if (!closure.has(dep)) { closure.add(dep); deps.push(dep.slice('@quietvote/'.length)); }
    }
  }
  assert.ok(!closure.has('@quietvote/trustee'), [...closure].join());
  assert.ok([...specifiers].filter((s) => s.startsWith('@quietvote/')).every((s) => closure.has(s)), 'the server imports only declared packages');
});

async function closedElection(w: World): Promise<void> {
  await w.setupOrgAndElection(); await w.registerVoters();
  assert.equal((await w.publishManifest()).status, 201); await w.ceremony();
  assert.equal((await w.open()).status, 201);
  for (let i = 0; i < 4; i++) assert.equal((await w.cast(i, { budget: ['yes'], chair: ['ann'] })).status, 201);
  assert.equal((await w.close()).status, 201);
}

test('t-1 trustees: the election goes STALLED on the injected clock, publishes no result, and only another trustee moves it', { timeout: 180_000 }, async () => {
  const w = new World({ seed: 'stall', n: 3, t: 2, voters: 4, witnessQuorum: 0, server: { stalledMaxSec: 3600 } });
  await w.start();
  try {
    await closedElection(w);
    const base = `/api/v1/elections/${w.electionId}`;
    const phase = async (): Promise<string> => (await w.get(`${base}/state`)).json.phase;

    // A submission that carries the trustee's secret share is refused whole.
    const post = w.post.bind(w);
    let record: { body: Record<string, unknown> } | undefined;
    w.post = async (_type, _who, rec) => { record = rec as typeof record; return { status: 0, headers: new Headers(), json: {}, text: '' }; };
    await w.trusteeShares(1);
    w.post = post;
    const tk = w.trustees[0]!, secret = bytesToHex(new Uint8Array(32).fill(7));
    const leaking = await w.post('decryption_share', tk, signRecord(tk.secretKey, tk.publicKey, w.params.ctx, { ...record!.body, secret_share: secret } as never));
    assert.equal(leaking.status, 422, leaking.text);
    assert.ok(!(await w.get(`${base}/log/entries?limit=1000`)).text.includes(secret));

    assert.equal((await w.trusteeShares(1)).status, 201);
    assert.notEqual(await phase(), 'STALLED', 'not yet due');
    w.tick(3000);
    assert.notEqual(await phase(), 'STALLED', 'still inside the window');
    w.tick(1000);
    assert.equal(await phase(), 'STALLED');

    const noResult = async (): Promise<void> => {
      for (const decrypters of ['1', '1,1', '1,2', '1,3', '']) {
        const draft = await w.get(`${base}/tally/draft?decrypters=${decrypters}`);
        assert.ok(draft.status >= 400, `draft with ${decrypters}: ${draft.status}`);
      }
      const tally = (await w.get(`${base}/tally`)).json;
      assert.equal(tally.result_seq, null, 'no result');
      assert.ok(!(await w.fetchLog()).some((e) => e.type === 'tally_result'));
    };
    await noResult();
    // Neither the steward key nor a coordinator can supply the missing share for trustee 2.
    const c0 = w.coord[0]!;
    for (const who of [w.owner, c0]) {
      const forged = await w.post('decryption_share', who, signRecord(who.secretKey, who.publicKey, w.params.ctx, { ...record!.body, j: 2 } as never));
      assert.ok(forged.status >= 400, forged.text);
    }
    w.tick(86_400);
    await noResult();
    assert.equal(await phase(), 'STALLED', 'time alone never unlocks a result');

    assert.equal((await w.trusteeShares(3)).status, 201);
    const draft = await w.get(`${base}/tally/draft?decrypters=1,3`);
    assert.equal(draft.status, 200, draft.text);
  } finally { await w.stop(); }
});
