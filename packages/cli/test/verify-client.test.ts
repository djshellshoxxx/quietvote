// @verifies QV-19-REQ-033 (partial: the manifest's signatures are never checked, so no run passes)
// The real built client, served by the real server, and the same bytes served with one thing wrong at a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { jcs } from '@quietvote/crypto';
import { buildSite } from '../../web/src/build/site.ts';
import { buildServer } from '../../server/src/app.ts';
import { checkClient, deploymentBase, pageReferences } from '../src/cmd-verify-client.ts';
import { qv } from './helpers.ts';

const hex = (algo: string, data: Uint8Array | string) => createHash(algo).update(data).digest('hex');

test('the served client is compared byte for byte and never passes; each kind of difference has its own code', { timeout: 300_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-client-'));
  const site = join(dir, 'site');
  await buildSite(site);
  const assets = JSON.parse(readFileSync(join(site, 'asset-manifest.json'), 'utf8')) as { client_assets: { path: string; sha384: string }[]; verifier_page: { sha256: string } };
  const index = readFileSync(join(site, 'index.html'));
  const release = {
    schema: 'qv-release/1', version: '0.0.1', channel: 'nightly', created: '2027-01-15T12:00:00Z',
    git: { repo: 'r', commit: 'a'.repeat(40), tag: 'v0.0.1', tag_signed: false },
    protocol: { versions: ['qv-proto/1'], min_client_protocol: 'qv-proto/1' }, node: { version: '24.0.0', sha256: 'b'.repeat(64) },
    artifacts: [], client_assets: [{ path: 'index.html', sha384: hex('sha384', index) }, ...assets.client_assets.map((a) => ({ path: a.path, sha384: a.sha384 }))],
    verifier_page: { sha256: assets.verifier_page.sha256 }, sbom: [], provenance: [], builds: [],
  };
  const manifestPath = join(dir, 'release-manifest.json');
  writeFileSync(manifestPath, jcs(release));
  const manifest = jcs(release);
  const script = assets.client_assets.find((a) => /^assets\/app\./.test(a.path))!.path;

  await t.test('the real server passes the byte part and is still INCOMPLETE', async () => {
    const server = buildServer({ dataDir: join(dir, 'data'), staticDir: site, logSink: () => {}, minFreeBytes: 0 });
    try {
      const { url } = await server.start();
      const r = await qv(['verify-client', url, '--manifest', manifestPath, '--json']);
      const j = JSON.parse(r.out);
      assert.deepEqual(j.problems, []);
      assert.equal(j.files_matched, release.client_assets.length + 1);
      assert.equal(j.verdict, 'INCOMPLETE');
      assert.equal(r.code, 3);
      const plain = await qv(['verify-client', url, '--manifest', manifestPath]);
      assert.match(plain.out, /signatures: not checked/);
      assert.match(plain.out, /NOT verified/);
      assert.doesNotMatch(plain.out, /\bPASS/);
    } finally { await server.stop(); }
  });

  // A static origin with the genuine bytes, altered per case.
  let change: (path: string, res: ServerResponse) => boolean = () => false;
  const seenHeaders: string[] = [];
  const fake = createServer((req, res) => {
    seenHeaders.push(...Object.keys(req.headers));
    const path = req.url === '/' ? 'index.html' : req.url!.slice(1);
    if (change(path, res)) return;
    try { res.end(readFileSync(join(site, path))); } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const base = deploymentBase(`http://127.0.0.1:${(fake.address() as AddressInfo).port}`);
  try {
    assert.deepEqual((await checkClient(base, manifest)).problems, []);
    assert.ok(!seenHeaders.includes('cookie') && !seenHeaders.includes('authorization'));
    const only = (target: string, act: (res: ServerResponse) => void) => (path: string, res: ServerResponse) => (path === target ? (act(res), true) : false);
    const bytes = readFileSync(join(site, script));
    const flipped = Buffer.from(bytes); flipped[0]! ^= 1;
    const cases: [string, typeof change, [string, string][], { requestMs?: number }?][] = [
      ['one changed byte', only(script, (res) => res.end(flipped)), [[script, 'hash_mismatch']]],
      ['missing asset', only(script, (res) => { res.statusCode = 404; res.end(); }), [[script, 'missing']]],
      ['extra script', only('index.html', (res) => res.end(index.toString().replace('</body>', '<script src="/assets/evil.js"></script></body>'))),
        [['/assets/evil.js', 'unlisted_reference'], ['index.html', 'hash_mismatch']]],
      ['redirect to another origin', only(script, (res) => { res.writeHead(302, { location: 'https://elsewhere.invalid/app.js' }); res.end(); }), [[script, 'redirect_cross_origin']]],
      ['oversized body', only(script, (res) => { res.write(Buffer.alloc(5 * 1024 * 1024)); res.end(Buffer.alloc(4 * 1024 * 1024)); }), [[script, 'too_large']]],
      ['truncated body', only(script, (res) => { res.writeHead(200, { 'content-length': String(bytes.length) }); res.write(bytes.subarray(0, 10), () => res.socket!.destroy()); }), [[script, 'truncated']]],
      ['stalled body', only(script, (res) => { res.write('x'); }), [[script, 'timeout']], { requestMs: 500 }],
    ];
    for (const [name, alter, expected, limits] of cases) {
      change = alter;
      const result = await checkClient(base, manifest, limits);
      assert.equal(result.verdict, 'FAIL', name);
      assert.deepEqual(result.problems.map((p) => [p.path, p.problem]), expected, name);
    }
    change = () => false;
    const unpinned = await checkClient(base, jcs({ ...release, client_assets: release.client_assets.slice(1) }));
    assert.ok(unpinned.problems.some((p) => p.problem === 'entry_unpinned'));
  } finally {
    fake.closeAllConnections();
    fake.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('plain http to another host, credentials, a bad manifest and missing arguments are refused', async () => {
  for (const url of ['http://vote.example/', 'ftp://127.0.0.1/', 'https://a:b@vote.example/', 'https://vote.example/?x=1', 'nonsense']) {
    assert.equal((await qv(['verify-client', url, '--manifest', 'm'])).code, 2, url);
  }
  assert.equal((await qv(['verify-client', 'https://vote.example/'])).code, 2);
  assert.equal((await qv(['verify-client', 'https://vote.example/', '--manifest', '/nonexistent'])).code, 4);
  assert.deepEqual(pageReferences('<script src=/a.js></script><link href=\'b.css\'><link href="data:x">'), ['/a.js', 'b.css']);
});
