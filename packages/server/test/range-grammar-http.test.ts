// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { resolveConfig } from '../src/config.ts';
import { ControlDb } from '../src/controldb.ts';
import { createHttpApp, type Route } from '../src/http.ts';
import { Logger } from '../src/logger.ts';
import { FailureCounter, RateLimiter } from '../src/ratelimit.ts';
import { World } from './helpers/world.ts';
import { Secret } from '../src/secret.ts';

function rawHttp(base: string, path: string, headers: [string, string][], method = 'GET'): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const u = new URL(base + path);
    const req = httpRequest({ host: u.hostname, port: u.port, path: u.pathname + u.search, method });
    // Send exact header lines (avoid node's single-string merge hiding duplicate headers)
    for (const [k, v] of headers) {
      const existing = req.getHeader(k);
      if (existing === undefined) req.setHeader(k, v);
      else req.setHeader(k, Array.isArray(existing) ? [...existing, v] : [String(existing), v]);
    }
    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('HTTP Range/If-Range/If-None-Match grammar and precedence on live export routes', async () => {
  const w = new World({ seed: 'range-grammar-http', n: 3, t: 2, voters: 1 });
  await w.start();
  try {
    await w.setupOrgAndElection();
    await w.publishManifest();
    const path = `/api/v1/elections/${w.electionId}/export.qvb`;

    const full = await fetch(w.base + path);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('accept-ranges'), 'bytes');
    const fullBody = Buffer.from(await full.arrayBuffer());
    const etag = full.headers.get('etag')!;
    assert.match(etag, /^"[\x21\x23-\x7e\x80-\xff]*"$/);

    // Valid SP/HTAB OWS around Range
    const ows = await rawHttp(w.base, path, [['Range', ' bytes\t=\t0-15 ']]);
    assert.equal(ows.status, 206);
    assert.equal(ows.headers['accept-ranges'], 'bytes');
    assert.equal(ows.headers['content-range'], `bytes 0-15/${fullBody.length}`);
    assert.equal(ows.headers['content-length'], '16');
    assert.ok(ows.body.equals(fullBody.subarray(0, 16)));

    // Non-bytes valid tokens -> 200 ignore
    for (const r of ['items=0-5', '123=0-5', 'x-custom=a-b']) {
      const res = await rawHttp(w.base, path, [['Range', r]]);
      assert.equal(res.status, 200, r);
      assert.equal(res.headers['accept-ranges'], 'bytes');
      assert.ok(res.body.equals(fullBody));
    }

    // Malformed Range unit, invalid non-bytes set, oversized header, duplicate Range (even starting with items=) -> 416
    const badHeaders: [string, [string, string][]][] = [
      ['empty unit', [['Range', '=0-5']]],
      ['space in unit', [['Range', 'bad unit=0-5']]],
      ['empty non-bytes', [['Range', 'items=']]],
      ['oversized', [['Range', `bytes=0-${'9'.repeat(125)}`]]],
      ['dup items+bytes', [['Range', 'items=0-1'], ['Range', 'bytes=2-3']]],
      ['dup items+items', [['Range', 'items=0-1'], ['Range', 'items=2-3']]],
      ['multi-range', [['Range', 'bytes=0-1, 2-3']]],
    ];
    for (const [label, hdrs] of badHeaders) {
      const res = await rawHttp(w.base, path, hdrs);
      assert.equal(res.status, 416, label);
      assert.equal(res.headers['content-range'], `bytes */${fullBody.length}`, label);
      assert.equal(res.headers['accept-ranges'], 'bytes', label);
    }

    // If-Range: invalid/weak/date/unquoted/duplicate If-Range ignores even a malformed Range and serves 200
    for (const [label, hdrs] of [
      ['weak', [['Range', 'bytes=0-9'], ['If-Range', `W/${etag}`]]],
      ['date', [['Range', 'bytes=0-9'], ['If-Range', 'Wed, 21 Oct 2026 07:28:00 GMT']]],
      ['unquoted', [['Range', 'bytes=0-9'], ['If-Range', etag.slice(1, -1)]]],
      ['mismatch + bad range', [['Range', 'bytes=bad'], ['If-Range', '"other"']]],
      ['duplicate If-Range', [['Range', 'bytes=0-9'], ['If-Range', etag], ['If-Range', etag]]],
    ] as [string, [string, string][]][]) {
      const res = await rawHttp(w.base, path, hdrs);
      assert.equal(res.status, 200, label);
      assert.equal(res.headers['accept-ranges'], 'bytes', label);
      assert.ok(res.body.equals(fullBody), label);
    }

    // If-None-Match precedes Range/If-Range -> 304 even with bad Range
    const inm = await rawHttp(w.base, path, [['If-None-Match', etag], ['If-Range', etag], ['Range', 'bytes=invalid']]);
    assert.equal(inm.status, 304);
    assert.equal(inm.body.length, 0);

    // HEAD with 416 preserves headers and sends no body
    const head416 = await rawHttp(w.base, path, [['Range', 'bytes=5-2']], 'HEAD');
    assert.equal(head416.status, 416);
    assert.equal(head416.headers['content-range'], `bytes */${fullBody.length}`);
    assert.equal(head416.headers['accept-ranges'], 'bytes');
    assert.equal(head416.body.length, 0);
  } finally {
    await w.stop();
  }
});

test('HTTP empty representation and weak server ETag range edge cases via createHttpApp', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qv-range-edge-'));
  const cfg = resolveConfig({ dataDir: dir, minFreeBytes: 0, logSink: () => {} });
  const control = new ControlDb(dir, () => 1000, 'test');
  const env = {
    cfg,
    control,
    kek: new Secret(Buffer.alloc(32)),
    limiter: new RateLimiter(() => 1000),
    exportLimiter: new RateLimiter(() => 1000),
    failures: new FailureCounter(() => 1000),
    logger: new Logger(() => {}, () => 1000),
    stats: { proofVerifications: 0, requests: 0, appended: 0, importVerifications: 0 },
    inflight: { n: 0 },
    nowMs: () => 1000,
    nowSec: () => 1,
    witnessPolicy: (quorum: number) => ({ witnesses: [], quorum, noneAcknowledged: quorum === 0 }),
  };
  const routes: Route[] = [
    {
      method: 'GET', path: '/empty', cls: 'R', auth: 'none',
      handler: () => ({ status: 200, bytes: new Uint8Array(0), ranges: true, etag: '"empty"' }),
    },
    {
      method: 'GET', path: '/weak', cls: 'R', auth: 'none',
      handler: () => ({ status: 200, bytes: Buffer.from('0123456789'), ranges: true, etag: 'W/"weak"' }),
    },
  ];
  const app = createHttpApp(env, routes);
  try {
    const { port, host } = await app.listen();
    const base = `http://${host}:${port}`;

    const empty200 = await fetch(base + '/empty');
    assert.equal(empty200.status, 200);
    assert.equal(empty200.headers.get('accept-ranges'), 'bytes');
    assert.equal(empty200.headers.get('content-length'), '0');

    const empty416 = await fetch(base + '/empty', { headers: { range: 'bytes=0-0' } });
    assert.equal(empty416.status, 416);
    assert.equal(empty416.headers.get('content-range'), 'bytes */0');
    assert.equal(empty416.headers.get('accept-ranges'), 'bytes');

    const emptyIgnore = await fetch(base + '/empty', { headers: { range: 'items=0-1' } });
    assert.equal(emptyIgnore.status, 200);

    // Weak server ETag never matches If-Range -> 200 full body
    const weakIfRange = await fetch(base + '/weak', { headers: { range: 'bytes=0-3', 'if-range': 'W/"weak"' } });
    assert.equal(weakIfRange.status, 200);
    assert.equal(await weakIfRange.text(), '0123456789');

    // Weak server ETag still allows Range when If-Range is omitted
    const weakNoIfRange = await fetch(base + '/weak', { headers: { range: 'bytes=0-3' } });
    assert.equal(weakNoIfRange.status, 206);
    assert.equal(weakNoIfRange.headers.get('content-range'), 'bytes 0-3/10');
    assert.equal(await weakNoIfRange.text(), '0123');
  } finally {
    await app.close();
    control.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
